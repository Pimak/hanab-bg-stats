export const DEFAULT_HANAB_BASE_URL = "https://hanab.live";

export interface HanabVariant {
  readonly name: string;
  readonly maxScore: number;
}

type HanabVariants = Readonly<Record<string, HanabVariant>>;

const VARIANTS_CACHE_TTL_SECONDS = 86_400;
const HISTORY_CACHE_TTL_SECONDS = 300;
const REPLAY_CACHE_TTL_SECONDS = 300;

type CachePolicy = "variants" | "history" | "replay";
const cacheTtlByPolicy: Record<CachePolicy, number> = {
  variants: VARIANTS_CACHE_TTL_SECONDS,
  history: HISTORY_CACHE_TTL_SECONDS,
  replay: REPLAY_CACHE_TTL_SECONDS,
};

interface CachedVariants {
  readonly expiresAt: number;
  readonly promise: Promise<HanabVariants>;
}

const variantsPromises = new Map<string, CachedVariants>();

export interface HanabExport {
  readonly playerNames: readonly string[];
  readonly options?: {
    readonly variantId: number;
    readonly variantName?: string;
    readonly maxScore?: number;
  };
  readonly seed?: string;
}

export interface HanabGameSummary {
  readonly gameId: number;
  readonly options: {
    readonly variantId: number;
    readonly variantName?: string;
    readonly maxScore?: number;
  };
  readonly score: number;
  readonly endCondition: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly playerNames?: readonly string[];
  readonly tags?: readonly string[];
}

interface GamePage {
  readonly games: readonly HanabGameSummary[];
}

export class HanabRequestError extends Error {
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(message: string, status: number, retryAfterSeconds?: number) {
    super(message);
    this.name = "HanabRequestError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

const MAX_429_RETRIES = 3;
const MAX_RETRY_AFTER_MS = 30_000;
const REPLAY_CONCURRENCY = 6;

function retryAfterMs(value: string | null, now = Date.now()): number | undefined {
  if (value === null) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  }
  const date = Date.parse(value);
  if (Number.isNaN(date)) return undefined;
  return Math.min(Math.max(0, date - now), MAX_RETRY_AFTER_MS);
}

function sleep(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function getJson<T>(url: URL, policy: CachePolicy): Promise<T> {
  const ttl = cacheTtlByPolicy[policy];
  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, {
        cf: {
          cacheTtlByStatus: {
            "200-299": ttl,
            "400-599": -1,
          },
        },
      });
    } catch (error) {
      throw new Error(`Unable to reach Hanab Live: ${error instanceof Error ? error.message : "network error"}.`);
    }
    if (response.ok) return (await response.json()) as T;

    const waitMs = retryAfterMs(response.headers.get("retry-after"));
    if (response.status === 429 && attempt < MAX_429_RETRIES) {
      await sleep(waitMs ?? Math.min(250 * 2 ** attempt, MAX_RETRY_AFTER_MS));
      continue;
    }
    throw new HanabRequestError(
      response.status === 429
        ? `Hanab Live rate limit persisted after ${MAX_429_RETRIES + 1} attempts.`
        : `Hanab Live returned HTTP ${response.status}.`,
      response.status,
      waitMs === undefined ? undefined : Math.ceil(waitMs / 1000),
    );
  }
}

async function getHanabReplay(gameId: number, baseUrl: string): Promise<HanabExport> {
  return getJson<HanabExport>(new URL(`/export/${gameId}`, baseUrl), "replay");
}

async function getVariants(baseUrl: string): Promise<HanabVariants> {
  const now = Date.now();
  const cached = variantsPromises.get(baseUrl);
  if (cached !== undefined && cached.expiresAt > now) return cached.promise;

  const variantsPromise = getJson<HanabVariants>(
      new URL("/api/v1/variants-full", baseUrl),
      "variants",
    );
  variantsPromises.set(baseUrl, {
    expiresAt: now + VARIANTS_CACHE_TTL_SECONDS * 1000,
    promise: variantsPromise,
  });
  variantsPromise.catch(() => {
    const current = variantsPromises.get(baseUrl);
    if (current?.promise === variantsPromise) variantsPromises.delete(baseUrl);
  });
  return variantsPromise;
}

async function addVariantName(summary: HanabGameSummary, baseUrl: string): Promise<HanabGameSummary> {
  const variants = await getVariants(baseUrl);
  const variant = variants[String(summary.options.variantId)];
  if (variant === undefined) {
    throw new Error(`Hanab Live returned an unknown variant (${summary.options.variantId}).`);
  }
  return {
    ...summary,
    options: {
      ...summary.options,
      variantName: variant.name,
      maxScore: variant.maxScore,
    },
  };
}

export async function getHanabGame(
  gameId: number,
  baseUrl = DEFAULT_HANAB_BASE_URL,
): Promise<{
  readonly replay: HanabExport;
  readonly summary: HanabGameSummary;
}> {
  const replay = await getHanabReplay(gameId, baseUrl);
  const firstPlayer = replay.playerNames[0];
  if (firstPlayer === undefined) {
    throw new Error("The Hanab Live export has no players.");
  }

  const historyUrl = new URL(
    `/api/v1/history/${encodeURIComponent(firstPlayer)}`,
    baseUrl,
  );
  historyUrl.searchParams.set("start", String(gameId));
  historyUrl.searchParams.set("end", String(gameId));
  historyUrl.searchParams.set("limit", "1");
  const page = await getJson<GamePage>(historyUrl, "history");
  const summary = page.games.find((game) => game.gameId === gameId);
  if (summary === undefined) {
    throw new Error("The game is not available in Hanab Live history.");
  }

  return { replay, summary: await addVariantName(summary, baseUrl) };
}

export async function getHanabGames(
  gameIds: readonly number[],
  summaries: readonly HanabGameSummary[],
  baseUrl = DEFAULT_HANAB_BASE_URL,
): Promise<readonly { readonly gameId: number; readonly replay: HanabExport; readonly summary: HanabGameSummary }[]> {
  const summariesByGameId = new Map(summaries.map((summary) => [summary.gameId, summary]));
  const results: Array<{ readonly gameId: number; readonly replay: HanabExport; readonly summary: HanabGameSummary }> = [];
  let nextIndex = 0;
  const worker = async (): Promise<void> => {
    while (true) {
      const index = nextIndex++;
      const gameId = gameIds[index];
      if (gameId === undefined) return;
      const summary = summariesByGameId.get(gameId);
      if (summary === undefined) {
        throw new Error(`The game ${gameId} is not available in Hanab Live history.`);
      }
      try {
        results[index] = { gameId, replay: await getHanabReplay(gameId, baseUrl), summary };
      } catch (error) {
        if (error instanceof HanabRequestError) {
          throw new HanabRequestError(`Unable to export game ${gameId}: ${error.message}`, error.status, error.retryAfterSeconds);
        }
        throw new Error(`Unable to export game ${gameId}: ${error instanceof Error ? error.message : "unknown error"}.`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(REPLAY_CONCURRENCY, gameIds.length) }, () => worker()));
  return results;
}

export async function getHanabHistory(
  username: string,
  offset = 0,
  limit = 100,
  baseUrl = DEFAULT_HANAB_BASE_URL,
): Promise<readonly HanabGameSummary[]> {
  const historyUrl = new URL(
    `/api/v1/history/${encodeURIComponent(username)}`,
    baseUrl,
  );
  historyUrl.searchParams.set("limit", String(limit));
  historyUrl.searchParams.set("offset", String(offset));
  const page = await getJson<GamePage>(historyUrl, "history");
  return Promise.all(page.games.map((game) => addVariantName(game, baseUrl)));
}

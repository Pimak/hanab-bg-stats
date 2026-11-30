export const DEFAULT_HANAB_BASE_URL = "https://hanab.live";

export interface HanabVariant {
  readonly name: string;
  readonly maxScore: number;
}

type HanabVariants = Readonly<Record<string, HanabVariant>>;

const variantsPromises = new Map<string, Promise<HanabVariants>>();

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

async function getJson<T>(url: URL): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Hanab Live returned HTTP ${response.status}.`);
  }
  return (await response.json()) as T;
}

async function getHanabReplay(gameId: number, baseUrl: string): Promise<HanabExport> {
  return getJson<HanabExport>(new URL(`/export/${gameId}`, baseUrl));
}

async function getVariants(baseUrl: string): Promise<HanabVariants> {
  let variantsPromise = variantsPromises.get(baseUrl);
  if (variantsPromise === undefined) {
    variantsPromise = getJson<HanabVariants>(
      new URL("/api/v1/variants-full", baseUrl),
    );
    variantsPromises.set(baseUrl, variantsPromise);
  }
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
  const page = await getJson<GamePage>(historyUrl);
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
  return Promise.all(gameIds.map(async (gameId) => {
    const summary = summariesByGameId.get(gameId);
    if (summary === undefined) {
      throw new Error(`The game ${gameId} is not available in Hanab Live history.`);
    }
    return {
      gameId,
      replay: await getHanabReplay(gameId, baseUrl),
      summary,
    };
  }));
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
  const page = await getJson<GamePage>(historyUrl);
  return Promise.all(page.games.map((game) => addVariantName(game, baseUrl)));
}

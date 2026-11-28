const HANAB_BASE_URL = "https://hanab.live";

type HanabVariantNames = Readonly<Record<string, string>>;

let variantNamesPromise: Promise<HanabVariantNames> | undefined;

export interface HanabExport {
  readonly playerNames: readonly string[];
  readonly options?: {
    readonly variantId: number;
    readonly variantName?: string;
  };
  readonly seed?: string;
}

export interface HanabGameSummary {
  readonly gameId: number;
  readonly options: {
    readonly variantId: number;
    readonly variantName?: string;
  };
  readonly score: number;
  readonly endCondition: string;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly playerNames?: readonly string[];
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

async function getVariantNames(): Promise<HanabVariantNames> {
  variantNamesPromise ??= getJson<HanabVariantNames>(
    new URL("/api/v1/variants", HANAB_BASE_URL),
  );
  return variantNamesPromise;
}

async function addVariantName(summary: HanabGameSummary): Promise<HanabGameSummary> {
  const variantNames = await getVariantNames();
  const variantName = variantNames[String(summary.options.variantId)];
  if (variantName === undefined) {
    throw new Error(`Hanab Live returned an unknown variant (${summary.options.variantId}).`);
  }
  return {
    ...summary,
    options: { ...summary.options, variantName },
  };
}

export async function getHanabGame(gameId: number): Promise<{
  readonly replay: HanabExport;
  readonly summary: HanabGameSummary;
}> {
  const replayUrl = new URL(`/export/${gameId}`, HANAB_BASE_URL);
  const replay = await getJson<HanabExport>(replayUrl);
  const firstPlayer = replay.playerNames[0];
  if (firstPlayer === undefined) {
    throw new Error("The Hanab Live export has no players.");
  }

  const historyUrl = new URL(
    `/api/v1/history/${encodeURIComponent(firstPlayer)}`,
    HANAB_BASE_URL,
  );
  historyUrl.searchParams.set("start", String(gameId));
  historyUrl.searchParams.set("end", String(gameId));
  historyUrl.searchParams.set("limit", "1");
  const page = await getJson<GamePage>(historyUrl);
  const summary = page.games.find((game) => game.gameId === gameId);
  if (summary === undefined) {
    throw new Error("The game is not available in Hanab Live history.");
  }

  return { replay, summary: await addVariantName(summary) };
}

export async function getHanabHistory(
  username: string,
  offset = 0,
  limit = 100,
): Promise<readonly HanabGameSummary[]> {
  const historyUrl = new URL(
    `/api/v1/history/${encodeURIComponent(username)}`,
    HANAB_BASE_URL,
  );
  historyUrl.searchParams.set("limit", String(limit));
  historyUrl.searchParams.set("offset", String(offset));
  const page = await getJson<GamePage>(historyUrl);
  return Promise.all(page.games.map(addVariantName));
}

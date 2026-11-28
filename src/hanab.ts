const HANAB_BASE_URL = "https://hanab.live";

export interface HanabExport {
  readonly playerNames: readonly string[];
  readonly options?: {
    readonly variantId: number;
  };
  readonly seed?: string;
}

export interface HanabGameSummary {
  readonly gameId: number;
  readonly options: {
    readonly variantId: number;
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

  return { replay, summary };
}

export async function getHanabHistory(
  username: string,
): Promise<readonly HanabGameSummary[]> {
  const historyUrl = new URL(
    `/api/v1/history/${encodeURIComponent(username)}`,
    HANAB_BASE_URL,
  );
  historyUrl.searchParams.set("limit", "100");
  const page = await getJson<GamePage>(historyUrl);
  return page.games.slice(0, 100);
}

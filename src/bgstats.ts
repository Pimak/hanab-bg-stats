import type { HanabExport, HanabGameSummary } from "./hanab.ts";

export const BG_STATS_IMPORT_URL =
  "https://app.bgstatsapp.com/createPlay.html";

interface BgStatsPlayer {
  readonly name: string;
  readonly sourcePlayerId: string;
  readonly startPlayer: boolean;
  readonly winner: boolean;
  readonly score: number;
  readonly rank?: number;
}

export interface BgStatsPlay {
  readonly sourceName: string;
  readonly sourcePlayId: string;
  readonly playDate: string;
  readonly durationMin?: number;
  /** BG Stats calls the board/variant field "board". */
  readonly board: string;
  readonly game: {
    readonly name: string;
    readonly sourceGameId: string;
    readonly highestWins: boolean;
    readonly noPoints: boolean;
  };
  readonly players: readonly BgStatsPlayer[];
}

function formatUtcDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new Error("Hanab Live returned an invalid game date.");
  }

  const pad = (part: number) => String(part).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}:${pad(date.getUTCSeconds())}`;
}

function getDurationMin(summary: HanabGameSummary): number | undefined {
  const durationMs =
    new Date(summary.finishedAt).getTime() -
    new Date(summary.startedAt).getTime();
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return undefined;
  }
  return Math.max(1, Math.round(durationMs / 60_000));
}

export function createBgStatsPlay(
  gameId: number,
  replay: HanabExport,
  summary: HanabGameSummary,
): BgStatsPlay {
  const winner = summary.endCondition === "normal";
  const durationMin = getDurationMin(summary);
  const variantId = replay.options?.variantId ?? summary.options.variantId;
  const play: BgStatsPlay = {
    sourceName: "Hanab Live",
    sourcePlayId: String(gameId),
    playDate: formatUtcDate(summary.startedAt),
    ...(durationMin === undefined ? {} : { durationMin }),
    board: String(variantId),
    game: {
      name: "Hanabi",
      sourceGameId: `hanab-live-variant-${variantId}`,
      highestWins: true,
      noPoints: false,
    },
    players: replay.playerNames.map((name, index) => ({
      name,
      sourcePlayerId: name,
      startPlayer: index === 0,
      winner,
      score: summary.score,
      ...(winner ? { rank: 1 } : {}),
    })),
  };

  return play;
}

export function createBgStatsUrl(
  gameId: number,
  replay: HanabExport,
  summary: HanabGameSummary,
): string {
  const url = new URL(BG_STATS_IMPORT_URL);
  url.searchParams.set("data", JSON.stringify(createBgStatsPlay(gameId, replay, summary)));
  return url.toString();
}

export function createBgStatsBulkUrl(plays: readonly BgStatsPlay[]): string {
  const url = new URL(BG_STATS_IMPORT_URL);
  url.searchParams.set("data", JSON.stringify(plays));
  return url.toString();
}

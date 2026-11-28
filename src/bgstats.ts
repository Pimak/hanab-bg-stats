import type { HanabExport, HanabGameSummary } from "./hanab.ts";

export const BG_STATS_IMPORT_URL =
  "https://app.bgstatsapp.com/createPlay.html";
const BG_STATS_GAME_ID = "hanab-live";
const BG_STATS_LOCATION_ID = 1;
const BG_STATS_LOCATION_NAME = "hanab.live";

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
  readonly location: string;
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
    location: BG_STATS_LOCATION_NAME,
    board: String(variantId),
    game: {
      name: "Hanabi",
      sourceGameId: BG_STATS_GAME_ID,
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

function createUuid(): string {
  return crypto.randomUUID().toUpperCase();
}

export function createBgStatsExportFile(plays: readonly BgStatsPlay[]): string {
  const uniqueGames = [...new Map(plays.map((play) => [play.game.sourceGameId, play])).values()];
  const games = uniqueGames.map((play, index) => ({
    id: index + 1,
    uuid: createUuid(),
    noPoints: play.game.noPoints,
    highestWins: play.game.highestWins,
    cooperative: play.players.every((player) => player.winner),
    modificationDate: play.playDate,
    name: play.game.name,
  }));
  const gameIds = new Map(games.map((game, index) => [uniqueGames[index]!.game.sourceGameId, game.id]));
  const playerNames = [...new Set(plays.flatMap((play) => play.players.map((player) => player.name)))];
  const players = playerNames.map((name, index) => ({
    id: index + 1,
    isAnonymous: false,
    modificationDate: plays[0]?.playDate ?? "",
    name,
    uuid: createUuid(),
  }));
  const playerIds = new Map(players.map((player) => [player.name, player.id]));
  const exportedPlays = plays.map((play, index) => ({
    uuid: createUuid(),
    ignored: false,
    rating: 0,
    scoringSetting: 0,
    playerScores: play.players.map((player, seatOrder) => ({
      winner: player.winner,
      seatOrder,
      score: String(player.score),
      startPlayer: player.startPlayer,
      playerRefId: playerIds.get(player.name)!,
      rank: player.rank ?? 0,
      newPlayer: true,
    })),
    modificationDate: play.playDate,
    playDate: play.playDate,
    entryDate: play.playDate,
    manualWinner: false,
    locationRefId: BG_STATS_LOCATION_ID,
    rounds: 0,
    usesTeams: false,
    bggId: 0,
    playImages: "[]",
    ...(play.durationMin === undefined ? {} : { durationMin: play.durationMin }),
    gameRefId: gameIds.get(play.game.sourceGameId)!,
    sourcePlayId: play.sourcePlayId,
  }));

  return JSON.stringify({
    challenges: [],
    userInfo: { meRefId: 0 },
    games,
    plays: exportedPlays,
    locations: [{
      id: BG_STATS_LOCATION_ID,
      uuid: createUuid(),
      modificationDate: plays[0]?.playDate ?? "",
      name: BG_STATS_LOCATION_NAME,
    }],
    players,
  });
}

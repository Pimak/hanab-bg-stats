import type { HanabExport, HanabGameSummary } from "./hanab.ts";

export const BG_STATS_IMPORT_URL =
  "https://app.bgstatsapp.com/createPlay.html";
const BG_STATS_GAME_ID = "hanab-live";
const HANABI_BGG_ID = 98778;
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
  readonly comments?: string;
  readonly location: string;
  /** BG Stats calls the board/variant field "board". */
  readonly board: string;
  readonly game: {
    readonly name: string;
    readonly sourceGameId: string;
    readonly bggId: number;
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

function getGenericTags(summary: HanabGameSummary): readonly string[] {
  const tags: string[] = [];
  const maxScore = summary.options.maxScore;
  if (Number.isFinite(maxScore) && maxScore !== undefined && maxScore >= 0) {
    if (summary.score === maxScore) {
      tags.push("#Parfait");
    } else {
      if (summary.score === 0) tags.push("#ScoreNul");
      const missing = maxScore - summary.score;
      if (missing > 0) {
        tags.push(`#Manque${missing}`);
        tags.push(missing <= 5 ? "#ManqueFaible" : "#ManqueImportant");
      }
    }
  }

  switch (summary.endCondition) {
    case "normal":
      tags.push("#Normale");
      break;
    case "strikeout":
      tags.push("#Strikeout");
      break;
    case "terminatedByPlayer":
      tags.push("#Abandon");
      break;
    case "terminatedByVote":
      tags.push("#ArrêtParVote");
      break;
  }

  return tags;
}

function getEndConditionLabel(endCondition: string): string {
  switch (endCondition) {
    case "normal":
      return "Normale";
    case "strikeout":
      return "Strikeout";
    case "timeout":
      return "Temps écoulé";
    case "terminatedByPlayer":
      return "Abandon par un joueur";
    case "speedrunFail":
      return "Échec du speedrun";
    case "idleTimeout":
      return "Inactivité";
    case "characterSoftlock":
      return "Blocage de personnage";
    case "allOrNothingFail":
      return "Échec All or Nothing";
    case "allOrNothingSoftlock":
      return "Blocage All or Nothing";
    case "terminatedByVote":
      return "Arrêt par vote";
    default:
      return endCondition;
  }
}

function getComment(summary: HanabGameSummary): string {
  const maxScore = summary.options.maxScore;
  const score = Number.isFinite(maxScore) && maxScore !== undefined
    ? `${summary.score}/${maxScore}`
    : String(summary.score);
  const parts = [
    `Score: ${score}`,
    `Fin: ${getEndConditionLabel(summary.endCondition)}`,
  ];
  if (summary.tags !== undefined && summary.tags.length > 0) {
    parts.push(`Tags Hanab Live: ${summary.tags.join(", ")}`);
  }
  parts.push(...getGenericTags(summary));
  return parts.join(" · ");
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
    playDate: formatUtcDate(summary.finishedAt),
    ...(durationMin === undefined ? {} : { durationMin }),
    comments: getComment(summary),
    location: BG_STATS_LOCATION_NAME,
    board:
      replay.options?.variantName ??
      summary.options.variantName ??
      String(variantId),
    game: {
      name: "Hanabi",
      sourceGameId: BG_STATS_GAME_ID,
      bggId: HANABI_BGG_ID,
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

function stableUuid(value: string): string {
  // BG Stats uses UUIDs to recognise objects across file imports. Keep the
  // UUID deterministic so importing the same Hanab Live data is idempotent.
  let hash = 2166136261;
  const hashes: number[] = [];
  for (let seed = 0; seed < 4; seed += 1) {
    hash = (2166136261 ^ (seed * 0x9e3779b9)) >>> 0;
    for (let index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    hashes.push(hash);
  }

  const hex = hashes.map((part) => part.toString(16).padStart(8, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${(8 | (Number.parseInt(hex.slice(16, 17), 16) & 3)).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`.toUpperCase();
}

export function createBgStatsExportFile(plays: readonly BgStatsPlay[]): string {
  const uniqueGames = [...new Map(plays.map((play) => [play.game.sourceGameId, play])).values()];
  const games = uniqueGames.map((play, index) => ({
    id: index + 1,
    uuid: stableUuid(`game:${play.game.sourceGameId}`),
    noPoints: play.game.noPoints,
    highestWins: play.game.highestWins,
    bggId: play.game.bggId,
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
    uuid: stableUuid(`player:${name.trim().normalize("NFKC").toLocaleLowerCase()}`),
  }));
  const playerIds = new Map(players.map((player) => [player.name, player.id]));
  const exportedPlays = plays.map((play, index) => ({
    uuid: stableUuid(`play:${play.sourceName}:${play.sourcePlayId}`),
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
    board: play.board,
    ...(play.comments === undefined ? {} : { comments: play.comments }),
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
      uuid: stableUuid(`location:${BG_STATS_LOCATION_NAME}`),
      modificationDate: plays[0]?.playDate ?? "",
      name: BG_STATS_LOCATION_NAME,
    }],
    players,
  });
}

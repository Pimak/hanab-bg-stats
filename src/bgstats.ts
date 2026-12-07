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

const MAX_BG_STATS_PLAYS = 1000;
const MAX_BG_STATS_PLAYERS = 5;
const MAX_BG_STATS_TEXT_LENGTH = 1_000;
const PLAY_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/u;

type RecordValue = Record<string, unknown>;

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown, maxLength = MAX_BG_STATS_TEXT_LENGTH): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength && !/[\u0000-\u001f\u007f]/u.test(value);
}

function isIdentifier(value: unknown): value is string {
  return isText(value, 200) && /^[\p{L}\p{N}._:-]+$/u.test(value);
}

function isComment(value: unknown): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= 4_000
    && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
}

function isPlayDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = PLAY_DATE_PATTERN.exec(value);
  if (match === null) return false;
  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 19).replace("T", " ") === value;
}

function isSafeNumber(value: unknown, minimum = 0, maximum = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

export function validateBgStatsPlays(value: unknown): value is readonly BgStatsPlay[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_BG_STATS_PLAYS) return false;
  return value.every((play) => {
    if (!isRecord(play)
      || !isText(play.sourceName)
      || !isIdentifier(play.sourcePlayId)
      || !isPlayDate(play.playDate)
      || !isText(play.location)
      || !isText(play.board)
      || !isRecord(play.game)
      || !isText(play.game.name)
      || !isIdentifier(play.game.sourceGameId)
      || !isSafeNumber(play.game.bggId, 1)
      || typeof play.game.highestWins !== "boolean"
      || typeof play.game.noPoints !== "boolean"
      || !Array.isArray(play.players)
      || play.players.length === 0
      || play.players.length > MAX_BG_STATS_PLAYERS
      || (play.durationMin !== undefined && !isSafeNumber(play.durationMin, 1, 24 * 60))
      || (play.comments !== undefined && !isComment(play.comments))) {
      return false;
    }

    const players = play.players;
    return players.every((player) => isRecord(player)
      && isText(player.name, 200)
      && isIdentifier(player.sourcePlayerId)
      && typeof player.startPlayer === "boolean"
      && typeof player.winner === "boolean"
      && isSafeNumber(player.score, 0, 100)
      && (player.rank === undefined || isSafeNumber(player.rank, 1, players.length)));
  });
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
  const parts = [`Score : ${score}`, `Fin : ${getEndConditionLabel(summary.endCondition)}`];
  if (summary.tags !== undefined && summary.tags.length > 0) {
    parts.push(`Tags : ${summary.tags.join(", ")}`);
  }
  return parts.join("\n");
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

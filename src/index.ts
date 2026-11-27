import { createBgStatsUrl } from "./bgstats.ts";
import { getHanabGame } from "./hanab.ts";

const GAME_PATH = /^\/import\/(\d+)$/u;

function jsonError(message: string, status: number): Response {
  return Response.json({ error: message }, { status });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (request.method !== "GET") {
      return jsonError("Only GET is supported.", 405);
    }
    if (url.pathname === "/health") {
      return Response.json({ ok: true });
    }

    const match = GAME_PATH.exec(url.pathname);
    if (match === null) {
      return jsonError("Use /import/{gameId}.", 404);
    }

    const gameId = Number(match[1]);
    try {
      const { replay, summary } = await getHanabGame(gameId);
      return Response.redirect(createBgStatsUrl(gameId, replay, summary), 302);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed.";
      return jsonError(message, 502);
    }
  },
} satisfies ExportedHandler;

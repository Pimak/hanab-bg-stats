import { afterEach, describe, expect, test, vi } from "vitest";
import { getHanabGame, getHanabGames, getHanabHistory, HanabRequestError } from "../src/hanab.ts";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Hanab Live variant names", () => {
  test("adds the name returned by Hanab Live to the game summary", async () => {
    const fetchMock = vi.fn(async (input: URL) => {
      if (input.pathname === "/export/42") {
        return Response.json({ playerNames: ["Alice"] });
      }
      if (input.pathname === "/api/v1/history/Alice") {
        return Response.json({
          games: [{
            gameId: 42,
            options: { variantId: 2 },
            score: 25,
            endCondition: "normal",
            startedAt: "2026-11-27T12:00:00.000Z",
            finishedAt: "2026-11-27T12:42:00.000Z",
          }],
        });
      }
      if (input.pathname === "/api/v1/variants-full") {
        return Response.json({
          "0": { name: "No Variant", maxScore: 25 },
          "2": { name: "Rainbow (5 Suits)", maxScore: 25 },
        });
      }
      throw new Error(`Unexpected URL: ${input.toString()}`);
    });
    globalThis.fetch = fetchMock as typeof fetch;

    const { summary } = await getHanabGame(42);

    expect(summary.options.variantName).toBe("Rainbow (5 Suits)");
    expect(summary.options.maxScore).toBe(25);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test("uses a configured Hanab-compatible server", async () => {
    const requestedOrigins: string[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        requestedOrigins.push(url.origin);
        if (url.pathname === "/export/7") return Response.json({ playerNames: ["Bob"] });
        if (url.pathname === "/api/v1/history/Bob") {
          return Response.json({ games: [{
            gameId: 7,
            options: { variantId: 0 },
            score: 25,
            endCondition: "normal",
            startedAt: "2026-11-27T12:00:00.000Z",
            finishedAt: "2026-11-27T12:42:00.000Z",
          }] });
        }
        if (url.pathname === "/api/v1/variants-full") {
          return Response.json({ "0": { name: "No Variant", maxScore: 25 } });
        }
        throw new Error(`Unexpected URL: ${url.toString()}`);
      }) as typeof fetch;

    await getHanabGame(7, "https://hanab.example.test");

    expect(requestedOrigins).toEqual([
      "https://hanab.example.test",
      "https://hanab.example.test",
      "https://hanab.example.test",
    ]);
  });
});

describe("Hanab Live history", () => {
  test("uses cautious Cloudflare cache TTLs and never caches upstream errors", async () => {
    const requests: Array<{ init?: RequestInit }> = [];
    globalThis.fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ init });
      return new Response(JSON.stringify({ games: [] }), { status: 503 });
    }) as typeof fetch;

    await expect(getHanabHistory("CacheUser", 0, 100, "https://cache-policy.example.test")).rejects.toThrow("HTTP 503");
    await expect(getHanabHistory("CacheUser", 0, 100, "https://cache-policy.example.test")).rejects.toThrow("HTTP 503");

    expect(requests).toHaveLength(2);
    expect(requests[0]?.init).toMatchObject({
      cf: { cacheTtlByStatus: { "200-299": 300, "400-599": -1 } },
    });
  });

  test("retries a rate-limited request and honors Retry-After", async () => {
    let attempts = 0;
    globalThis.fetch = vi.fn(async () => {
      attempts += 1;
      if (attempts === 1) return new Response(null, { status: 429, headers: { "retry-after": "0" } });
      return Response.json({ games: [] });
    }) as typeof fetch;

    await expect(getHanabHistory("Alice", 0, 100, "https://hanab.example.test")).resolves.toEqual([]);
    expect(attempts).toBe(2);
  });

  test("fails explicitly after repeated rate limits", async () => {
    globalThis.fetch = vi.fn(async () => new Response(null, { status: 429, headers: { "retry-after": "0" } })) as typeof fetch;

    await expect(getHanabHistory("Alice", 0, 100, "https://hanab.example.test")).rejects.toMatchObject<Partial<HanabRequestError>>({
      name: "HanabRequestError",
      status: 429,
    });
  });

  test("limits concurrent replay downloads while preserving order", async () => {
    let active = 0;
    let maxActive = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 0));
      active -= 1;
      const gameId = Number(new URL(String(input)).pathname.split("/").pop());
      return Response.json({ playerNames: [`Player ${gameId}`] });
    }) as typeof fetch;

    const gameIds = Array.from({ length: 13 }, (_, index) => index + 1);
    const summaries = gameIds.map((gameId) => ({
      gameId,
      options: { variantId: 0 },
      score: 25,
      endCondition: "normal",
      startedAt: "2026-11-27T12:00:00.000Z",
      finishedAt: "2026-11-27T12:42:00.000Z",
    }));
    const games = await getHanabGames(gameIds, summaries, "https://hanab.example.test");

    expect(maxActive).toBeLessThanOrEqual(6);
    expect(games.map(({ gameId }) => gameId)).toEqual(gameIds);
  });

  test("loads the requested history page", async () => {
    const requestedUrls: URL[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        requestedUrls.push(url);
        if (url.pathname === "/api/v1/history/Alice") {
          return Response.json({
            games: [{
              gameId: 42,
              options: { variantId: 2 },
              score: 25,
              endCondition: "normal",
              startedAt: "2026-11-27T12:00:00.000Z",
              finishedAt: "2026-11-27T12:42:00.000Z",
            }],
          });
        }
        if (url.pathname === "/api/v1/variants-full") {
          return Response.json({ "2": { name: "Rainbow (5 Suits)", maxScore: 25 } });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as typeof fetch;

    const games = await getHanabHistory("Alice", 100, 100);

    expect(requestedUrls[0]?.searchParams.get("limit")).toBe("100");
    expect(requestedUrls[0]?.searchParams.get("offset")).toBe("100");
    expect(games[0]).toMatchObject({ gameId: 42, options: { variantName: "Rainbow (5 Suits)" } });
  });

  test("loads one replay per game without requesting history again", async () => {
    const requestedUrls: URL[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      requestedUrls.push(url);
      if (url.pathname === "/export/42") return Response.json({ playerNames: ["Alice"] });
      if (url.pathname === "/export/43") return Response.json({ playerNames: ["Bob"] });
      throw new Error(`Unexpected URL: ${url.toString()}`);
    }) as typeof fetch;

    const summaries = [
      { gameId: 42, options: { variantId: 0 }, score: 25, endCondition: "normal", startedAt: "2026-11-27T12:00:00.000Z", finishedAt: "2026-11-27T12:42:00.000Z" },
      { gameId: 43, options: { variantId: 5, variantName: "Rainbow", maxScore: 30 }, score: 30, endCondition: "normal", startedAt: "2026-11-27T13:00:00.000Z", finishedAt: "2026-11-27T13:42:00.000Z" },
    ];

    await getHanabGames([42, 43], summaries);

    expect(requestedUrls.map((url) => url.pathname)).toEqual(["/export/42", "/export/43"]);
    expect(requestedUrls).toHaveLength(2);
  });
});

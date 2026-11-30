import { afterEach, describe, expect, test, vi } from "vitest";
import { getHanabGame, getHanabGames, getHanabHistory } from "../src/hanab.ts";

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

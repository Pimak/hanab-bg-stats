import { afterEach, describe, expect, test, vi } from "vitest";
import { getHanabGame, getHanabHistory } from "../src/hanab.ts";

afterEach(() => {
  vi.unstubAllGlobals();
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
    vi.stubGlobal("fetch", fetchMock);

    const { summary } = await getHanabGame(42);

    expect(summary.options.variantName).toBe("Rainbow (5 Suits)");
    expect(summary.options.maxScore).toBe(25);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test("uses a configured Hanab-compatible server", async () => {
    const requestedOrigins: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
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
      }),
    );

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
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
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
      }),
    );

    const games = await getHanabHistory("Alice", 100, 100);

    expect(requestedUrls[0]?.searchParams.get("limit")).toBe("100");
    expect(requestedUrls[0]?.searchParams.get("offset")).toBe("100");
    expect(games[0]).toMatchObject({ gameId: 42, options: { variantName: "Rainbow (5 Suits)" } });
  });
});

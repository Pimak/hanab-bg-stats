import { afterEach, describe, expect, test, vi } from "vitest";
import { getHanabGame } from "../src/hanab.ts";

describe("Hanab Live variant names", () => {
  afterEach(() => vi.unstubAllGlobals());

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
      if (input.pathname === "/api/v1/variants") {
        return Response.json({ "0": "No Variant", "2": "Rainbow (5 Suits)" });
      }
      throw new Error(`Unexpected URL: ${input.toString()}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    const { summary } = await getHanabGame(42);

    expect(summary.options.variantName).toBe("Rainbow (5 Suits)");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

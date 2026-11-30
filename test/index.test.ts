import { describe, expect, test } from "vitest";
import { createExportFilename, historyPage } from "../src/index.ts";
import type { HanabGameSummary } from "../src/hanab.ts";

describe("export filename", () => {
  test("includes a UTC timestamp", () => {
    expect(createExportFilename(new Date("2026-11-28T14:30:12.000Z"))).toBe(
      "hanab-live-plays-20261128-143012.bgsplay",
    );
  });
});

describe("history page", () => {
  test("shows the score, duration, players, end reason, variant, date and selection", async () => {
    const game: HanabGameSummary = {
      gameId: 42,
      options: { variantId: 1, variantName: "6 Suits", maxScore: 30 },
      score: 29,
      endCondition: "terminatedByVote",
      startedAt: "2026-11-27T12:00:00.000Z",
      finishedAt: "2026-11-27T12:42:00.000Z",
      playerNames: ["Alice", "Bob"],
    };

    const html = await historyPage("Alice", [game]).text();

    expect(html).toContain("6 Suits · 27/11/2026, 12:00");
    expect(html).toContain("Players:</span> Alice · Bob");
    expect(html).toContain("Duration:</span> 42 min");
    expect(html).toContain("End:</span> Terminated by vote");
    expect(html).toContain("Score:</span> 29/30");
    expect(html).toContain('name="gameId" value="42" type="checkbox"');
  });
});

import { describe, expect, test } from "vitest";
import { bulkExportPage, createExportFilename, historyPage, importPage } from "../src/index.ts";
import { createQrSvg } from "../src/qr.ts";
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

describe("local QR codes", () => {
  const importUrl = "bgstats://import?data=%7B%22sourcePlayId%22%3A%2242%22%7D";
  const shareUrl = "https://hanab-bgstats.example/share/01234567-89ab-4cde-8fab-0123456789ab";

  test("renders a local QR container for a single-game import", async () => {
    const html = await importPage(42, importUrl).text();
    expect(html).not.toContain("api.qrserver.com");
    expect(html).toContain("role=\"img\"");
    expect(html).toContain("<svg");
  });

  test("prepares the multiple-game export page for the local QR SVG", async () => {
    const html = await bulkExportPage([42]).text();
    expect(html).not.toContain("api.qrserver.com");
    expect(html).toContain("sharePayload.qrSvg");
    expect(html).toContain('role="img"');
  });

  test("encodes the exact payload in a valid local QR matrix", () => {
    const first = createQrSvg(importUrl);
    const samePayload = createQrSvg(importUrl);
    const differentPayload = createQrSvg(shareUrl);

    expect(first).toBe(samePayload);
    expect(first).toMatch(/^<svg [^>]+viewBox="0 0 \d+ \d+"/u);
    expect(first).toContain("<path");
    expect(first).not.toContain("api.qrserver.com");
    expect(differentPayload).not.toBe(first);
  });
});

import { describe, expect, test } from "vitest";
import worker, { bulkExportPage, createExportFilename, historyPage, importPage } from "../src/index.ts";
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
    expect(html).toContain("gameIds.slice");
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

describe("share payload validation", () => {
  const validPlay = {
    sourceName: "Hanab Live",
    sourcePlayId: "42",
    playDate: "2026-11-27 12:42:00",
    durationMin: 42,
    comments: "Score : 25/30\nFin : Normale",
    location: "hanab.live",
    board: "6 Suits",
    game: {
      name: "Hanabi",
      sourceGameId: "hanab-live",
      bggId: 98778,
      highestWins: true,
      noPoints: false,
    },
    players: [
      { name: "Alice", sourcePlayerId: "Alice", startPlayer: true, winner: true, score: 25, rank: 1 },
      { name: "Bob", sourcePlayerId: "Bob", startPlayer: false, winner: true, score: 25, rank: 1 },
    ],
  };

  function environment() {
    const writes: Array<{ key: string; value: string }> = [];
    return {
      writes,
      env: {
        SHARE_KV: {
          put: async (key: string, value: string) => { writes.push({ key, value }); },
          get: async () => null,
        },
      } as never,
    };
  }

  test("stores a structurally valid export", async () => {
    const { env, writes } = environment();
    const response = await worker.fetch(new Request("https://example.test/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([validPlay]),
    }), env);

    expect(response.status).toBe(200);
    expect(writes).toHaveLength(1);
    expect(JSON.parse(writes[0]!.value).plays).toHaveLength(1);
  });

  test.each([
    ["missing players", { ...validPlay, players: [] }],
    ["invalid score", { ...validPlay, players: [{ ...validPlay.players[0], score: Number.NaN }] }],
    ["invalid date", { ...validPlay, playDate: "not-a-date" }],
    ["invalid identifier", { ...validPlay, sourcePlayId: "<script>alert(1)</script>" }],
  ])("rejects %s before writing to KV", async (_label, play) => {
    const { env, writes } = environment();
    const response = await worker.fetch(new Request("https://example.test/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify([play]),
    }), env);

    expect(response.status).toBe(400);
    expect(writes).toHaveLength(0);
  });

  test("rejects an export with too many games", async () => {
    const { env, writes } = environment();
    const response = await worker.fetch(new Request("https://example.test/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(Array.from({ length: 1001 }, (_, index) => ({ ...validPlay, sourcePlayId: String(index) }))),
    }), env);

    expect(response.status).toBe(400);
    expect(writes).toHaveLength(0);
  });
});

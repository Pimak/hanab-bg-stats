import { describe, expect, test } from "vitest";
import { createBgStatsBulkUrl, createBgStatsExportFile, createBgStatsUrl } from "../src/bgstats.ts";

const replay = {
  playerNames: ["Alice", "Bob"],
} as const;

const summary = {
  gameId: 42,
  options: { variantId: 1, variantName: "6 Suits", maxScore: 30 },
  score: 25,
  endCondition: "normal",
  startedAt: "2026-11-27T12:00:00.000Z",
  finishedAt: "2026-11-27T12:42:00.000Z",
  tags: [],
} as const;

describe("BG Stats export", () => {
  test("creates an import URL from a Hanab Live game", () => {
    const url = createBgStatsUrl(42, replay, summary);
    const data = JSON.parse(new URL(url).searchParams.get("data")!);

    expect(data).toMatchObject({
      sourceName: "Hanab Live",
      sourcePlayId: "42",
      playDate: "2026-11-27 12:42:00",
      durationMin: 42,
      location: "hanab.live",
      board: "6 Suits",
      game: {
        name: "Hanabi",
        sourceGameId: "hanab-live",
        bggId: 98778,
      },
      comments: "Score: 25/30 · Fin: Normale · #Manque5 · #ManqueFaible · #Normale",
    });
    expect(data.players.every((player: { winner: boolean }) => player.winner)).toBe(
      true,
    );
  });

  test.each([
    [30, "Score: 30/30 · Fin: Normale · #Parfait · #Normale"],
    [29, "Score: 29/30 · Fin: Normale · #Manque1 · #ManqueFaible · #Normale"],
    [25, "Score: 25/30 · Fin: Normale · #Manque5 · #ManqueFaible · #Normale"],
    [24, "Score: 24/30 · Fin: Normale · #Manque6 · #ManqueImportant · #Normale"],
    [0, "Score: 0/30 · Fin: Normale · #ScoreNul · #Manque30 · #ManqueImportant · #Normale"],
  ])("creates generic score tags for %s/30", (score, comments) => {
    const data = JSON.parse(
      new URL(
        createBgStatsUrl(42, replay, { ...summary, score: Number(score) }),
      ).searchParams.get("data")!,
    );

    expect(data.comments).toBe(comments);
  });

  test("tags non-normal end conditions without custom Hanab tags", () => {
    const data = JSON.parse(
      new URL(
        createBgStatsUrl(42, replay, {
          ...summary,
          endCondition: "strikeout",
        }),
      ).searchParams.get("data")!,
    );

    expect(data.comments).toBe("Score: 25/30 · Fin: Strikeout · #Manque5 · #ManqueFaible · #Strikeout");
  });

  test("includes the readable end reason and existing Hanab Live tags", () => {
    const taggedSummary = {
      ...summary,
      score: 29,
      endCondition: "terminatedByVote",
      tags: ["H-Group", "reviewed"],
    } as const;
    const play = JSON.parse(
      new URL(createBgStatsUrl(42, replay, taggedSummary)).searchParams.get("data")!,
    );

    expect(play.comments).toBe(
      "Score: 29/30 · Fin: Arrêt par vote · Tags Hanab Live: H-Group, reviewed · #Manque1 · #ManqueFaible · #ArrêtParVote",
    );

    const file = JSON.parse(createBgStatsExportFile([play]));
    expect(file.plays[0].comments).toBe(play.comments);
  });

  test("includes Hanabi's BoardGameGeek id in URL and file exports", () => {
    const play = JSON.parse(
      new URL(createBgStatsUrl(42, replay, summary)).searchParams.get("data")!,
    );
    const data = JSON.parse(createBgStatsExportFile([play]));

    expect(play.game.bggId).toBe(98778);
    expect(data.games[0].bggId).toBe(98778);
    expect(data.plays[0].comments).toBe("Score: 25/30 · Fin: Normale · #Manque5 · #ManqueFaible · #Normale");
  });

  test("creates a multi-play import URL", () => {
    const url = createBgStatsBulkUrl([
      JSON.parse(new URL(createBgStatsUrl(42, replay, summary)).searchParams.get("data")!),
      JSON.parse(new URL(createBgStatsUrl(43, replay, { ...summary, gameId: 43 })).searchParams.get("data")!),
    ]);
    const data = JSON.parse(new URL(url).searchParams.get("data")!);

    expect(data).toHaveLength(2);
    expect(data.map((play: { sourcePlayId: string }) => play.sourcePlayId)).toEqual(["42", "43"]);
  });

  test("shares one game entry for multiple plays of the same game", () => {
    const data = JSON.parse(createBgStatsExportFile([
      JSON.parse(new URL(createBgStatsUrl(42, replay, summary)).searchParams.get("data")!),
      JSON.parse(new URL(createBgStatsUrl(43, replay, { ...summary, gameId: 43 })).searchParams.get("data")!),
    ]));

    expect(data.games).toHaveLength(1);
    expect(data.plays).toHaveLength(2);
    expect(data.plays[0].gameRefId).toBe(data.plays[1].gameRefId);
  });

  test("uses hanab.live as the location for every exported play", () => {
    const data = JSON.parse(createBgStatsExportFile([
      JSON.parse(new URL(createBgStatsUrl(42, replay, summary)).searchParams.get("data")!),
      JSON.parse(new URL(createBgStatsUrl(43, replay, { ...summary, gameId: 43 })).searchParams.get("data")!),
    ]));

    expect(data.locations).toHaveLength(1);
    expect(data.locations[0].name).toBe("hanab.live");
    expect(data.plays.every((play: { locationRefId: number }) => play.locationRefId === data.locations[0].id)).toBe(true);
  });

  test("uses the same game entry for every Hanabi variant", () => {
    const standardPlay = JSON.parse(
      new URL(createBgStatsUrl(42, replay, summary)).searchParams.get("data")!,
    );
    const rainbowPlay = JSON.parse(
      new URL(
        createBgStatsUrl(43, replay, {
          ...summary,
          gameId: 43,
          options: { variantId: 5, variantName: "Rainbow (5 Suits)" },
        }),
      ).searchParams.get("data")!,
    );

    expect(standardPlay.game.sourceGameId).toBe(rainbowPlay.game.sourceGameId);
    expect(standardPlay.board).not.toBe(rainbowPlay.board);
  });

  test("keeps object UUIDs stable across identical exports", () => {
    const play = JSON.parse(
      new URL(createBgStatsUrl(42, replay, summary)).searchParams.get("data")!,
    );
    const first = JSON.parse(createBgStatsExportFile([play]));
    const second = JSON.parse(createBgStatsExportFile([play]));

    expect(second.games[0].uuid).toBe(first.games[0].uuid);
    expect(second.players.map((player: { uuid: string }) => player.uuid)).toEqual(
      first.players.map((player: { uuid: string }) => player.uuid),
    );
    expect(second.plays[0].uuid).toBe(first.plays[0].uuid);
  });

  test("keeps the variant on each play in a file export", () => {
    const variantPlay = JSON.parse(
      new URL(
        createBgStatsUrl(43, replay, {
          ...summary,
          gameId: 43,
          options: { variantId: 5, variantName: "Rainbow (5 Suits)" },
        }),
      ).searchParams.get("data")!,
    );
    const data = JSON.parse(createBgStatsExportFile([variantPlay]));

    expect(data.games).toHaveLength(1);
    expect(data.plays[0].gameRefId).toBe(data.games[0].id);
    expect(data.plays[0].board).toBe("Rainbow (5 Suits)");
  });
});

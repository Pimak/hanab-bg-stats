import { describe, expect, test } from "vitest";
import { createExportFilename } from "../src/index.ts";

describe("export filename", () => {
  test("includes a UTC timestamp", () => {
    expect(createExportFilename(new Date("2026-11-28T14:30:12.000Z"))).toBe(
      "hanab-live-plays-20261128-143012.bgsplay",
    );
  });
});

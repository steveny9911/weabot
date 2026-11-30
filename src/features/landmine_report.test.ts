import { expect, test } from "bun:test";
import { buildLandmineReport, reportRange } from "./landmine_report.ts";

const at = (iso: string) => Date.parse(iso);
const range = { start: at("2026-11-22T00:00:00Z"), end: at("2026-11-29T00:00:00Z") };

test("a week is Sunday to Sunday and a month is the 1st to the 1st, in UTC", () => {
  expect(reportRange("week", "this", at("2026-11-25T20:00:00Z"))).toStrictEqual(range);
  // Sunday 06:00 is when the weekly report posts: it covers the week that just ended.
  expect(reportRange("week", "last", at("2026-11-29T06:00:00Z"))).toStrictEqual(range);
  expect(reportRange("month", "last", at("2027-01-01T06:00:00Z"))).toStrictEqual({
    start: at("2026-12-01T00:00:00Z"),
    end: at("2027-01-01T00:00:00Z"),
  });
});

test("the report lists the most steps first, equal counts share a rank, and shows both totals", () => {
  const { embeds } = buildLandmineReport(
    "week",
    "last",
    range,
    [
      { userId: "1", steps: 7 },
      { userId: "2", steps: 4 },
      { userId: "3", steps: 4 },
      { userId: "4", steps: 2 },
    ],
    98_204,
  );
  expect(embeds).toStrictEqual([
    {
      title: "💥 Weekly Landmine Report",
      description:
        "**Nov 22 – Nov 28 (UTC)**\n\n1. <@1> — 7\n2. <@2> — 4\n2. <@3> — 4\n4. <@4> — 2\n\n" +
        "Stepped on: 17\nLandmines remaining: 98,204",
    },
  ]);
});

test("a monthly report is titled monthly, an empty one says nobody stepped, and this period is so far", () => {
  const [{ title, description }] = buildLandmineReport("month", "this", range, [], 100_000).embeds;
  expect(title).toBe("💥 Monthly Landmine Report");
  expect(description).toContain("Nov 22 – Nov 28 (UTC), so far");
  expect(description).toContain("Nobody stepped on a landmine.");
});

test("only the top 20 are listed, but the total counts everyone", () => {
  const steppers = Array.from({ length: 25 }, (_, i) => ({ userId: `u${i}`, steps: 1 }));
  const [{ description }] = buildLandmineReport("week", "last", range, steppers, 5).embeds;
  expect(description?.split("\n").filter((line) => line.includes("<@"))).toHaveLength(20);
  expect(description).toContain("Stepped on: 25");
});

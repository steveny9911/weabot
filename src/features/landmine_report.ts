/** The weekly and monthly landmine leaderboard: who stepped on the most landmines. */
import type { EmbedMessagePayload } from "./stats.ts";

export type ReportPeriod = "week" | "month";

/** The most people listed, so a long list cannot outgrow a Discord embed. */
const MAX_LISTED = 20;

/** `last` is the calendar week or month that just ended; `this` is the one under way. */
export type ReportWhich = "this" | "last";

/** From `start` up to, but not including, `end` (epoch time). */
export interface ReportRange {
  start: number;
  end: number;
}

/**
 * A calendar week (Sunday 00:00 UTC to the next Sunday) or month (the 1st, 00:00 UTC), not a
 * rolling 7 days or 30 days.
 */
export function reportRange(period: ReportPeriod, which: ReportWhich, now: number): ReportRange {
  const date = new Date(now);
  const [year, month, day] = [date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()];
  // The start of the week or month `n` periods from the current one.
  const boundary = (n: number) =>
    period === "week"
      ? Date.UTC(year, month, day - date.getUTCDay() + 7 * n)
      : Date.UTC(year, month + n, 1);
  const first = which === "this" ? 0 : -1;
  return { start: boundary(first), end: boundary(first + 1) };
}

/** `Nov 22 – Nov 28 (UTC)`: the days a range covers, the last day included. */
function describeRange({ start, end }: ReportRange): string {
  const day = (time: number) =>
    new Date(time).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  return `${day(start)} – ${day(end - 1)} (UTC)`;
}

/** `steppers` is most steps first. Equal counts share a rank, and the next rank skips (1, 2, 2, 4). */
export function buildLandmineReport(
  period: ReportPeriod,
  which: ReportWhich,
  range: ReportRange,
  steppers: Array<{ userId: string; steps: number }>,
  remaining: number,
): EmbedMessagePayload {
  let rank = 0;
  const lines = steppers.slice(0, MAX_LISTED).map(({ userId, steps }, index) => {
    if (steps !== steppers[index - 1]?.steps) rank = index + 1;
    return `${rank}. <@${userId}> — ${steps}`;
  });
  const total = steppers.reduce((sum, { steps }) => sum + steps, 0);
  const description = [
    `**${describeRange(range)}${which === "this" ? ", so far" : ""}**`,
    "",
    lines.length ? lines.join("\n") : "Nobody stepped on a landmine.",
    "",
    ...(total ? [`Stepped on: ${total.toLocaleString("en-US")}`] : []),
    `Landmines remaining: ${remaining.toLocaleString("en-US")}`,
  ].join("\n");
  const title = period === "week" ? "💥 Weekly Landmine Report" : "💥 Monthly Landmine Report";
  return { embeds: [{ title, description }] };
}

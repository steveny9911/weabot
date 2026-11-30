import { expect, test } from "bun:test";
import { testConfig, type ConfigOverrides } from "../../tests/support/config.ts";
import { captureLogs } from "../../tests/support/logs.ts";
import { openDatabase } from "../db/database.ts";
import { createLandmineQueries } from "../db/landmines.ts";
import type { SendResult } from "../discord/client.ts";
import { createLandmineService } from "./landmine.ts";

function setup(
  overrides: NonNullable<ConfigOverrides["landmine"]> = {},
  options: { random?: number; timeoutOk?: boolean; send?: () => Promise<SendResult> } = {},
) {
  const db = openDatabase(":memory:");
  const mines = createLandmineQueries(db);
  const timeouts: unknown[][] = [];
  const sent: string[] = [];
  const service = createLandmineService({
    config: testConfig({ landmine: { enabled: true, chance: 0.5 } }, { landmine: overrides }),
    mines,
    random: () => options.random ?? 0,
    discord: {
      getBotUserId: async () => "haru",
      timeoutMember: async (...args) => {
        timeouts.push(args);
        return options.timeoutOk === false ? { ok: false, error: "403" } : { ok: true };
      },
      sendMessage: async (channelId, content) => {
        sent.push(`${channelId}: ${content}`);
        return options.send ? options.send() : { ok: true };
      },
    },
  });
  return { db, mines, service, timeouts, sent };
}

const message = (extra: Record<string, unknown> = {}) => ({
  guild_id: "guild-1",
  channel_id: "test-channel",
  author: { id: "user-1" },
  ...extra,
});

test("a message that is a landmine times out its author and announces it", async () => {
  const { service, timeouts, sent } = setup();
  await service.step(message());
  expect(timeouts).toStrictEqual([["guild-1", "user-1", 60, "Stepped on a landmine"]]);
  expect(sent).toStrictEqual([
    "test-channel: 💥<@user-1>💥 stepped on a landmine and has been timed out for 1 minute! " +
      "(99,999 landmines remaining)",
  ]);
});

test("with timeouts off a landmine only announces, and the user is not timed out", async () => {
  const { service, timeouts, sent, mines } = setup({ stepPenalty: { enabled: false } });
  await service.step(message());
  expect(timeouts).toHaveLength(0);
  expect(sent).toStrictEqual([
    "test-channel: 💥<@user-1>💥 stepped on a landmine! (99,999 landmines remaining)",
  ]);
  expect(mines.claim()).toBe(99_998);
});

test("the announcement ends with a GIF picked from the list", async () => {
  const gifs = ["https://a.gif", "https://b.gif"];
  const first = setup({ gifs }, { random: 0 });
  await first.service.step(message());
  expect(first.sent[0]).toEndWith("landmines remaining)\nhttps://a.gif");
  // 0.6 is below the 90% chance, and 0.6 * 2 rounds down to the second GIF
  const second = setup({ gifs, chance: 0.9 }, { random: 0.6 });
  await second.service.step(message());
  expect(second.sent[0]).toEndWith("\nhttps://b.gif");
});

test("the announcement uses the configured timeout", async () => {
  const { service, sent } = setup({ stepPenalty: { timeoutSeconds: 30 } });
  await service.step(message());
  expect(sent[0]).toContain("timed out for 30 seconds!");
});

test("a message that rolls at or above the chance is safe", async () => {
  const { service, timeouts, sent } = setup({}, { random: 0.5 });
  await service.step(message());
  expect(timeouts).toHaveLength(0);
  expect(sent).toHaveLength(0);
});

test("nothing happens when landmines are disabled", async () => {
  const { service, timeouts } = setup({ enabled: false });
  await service.step(message());
  expect(timeouts).toHaveLength(0);
});

test("only landmine channels in a server have landmines", async () => {
  const { service, timeouts } = setup({ channelIds: ["other"] });
  await service.step(message());
  await service.step(message({ channel_id: "other", guild_id: undefined }));
  expect(timeouts).toHaveLength(0);
  await service.step(message({ channel_id: "other" }));
  expect(timeouts).toHaveLength(1);
});

const steppers = (db: ReturnType<typeof openDatabase>) =>
  db
    .query<{ user_id: string }, []>("SELECT user_id FROM landmine_steps")
    .all()
    .map((row) => row.user_id);

test("a landmine is recorded against the user who stepped on it, even if the announcement fails", async () => {
  const { db, service } = setup(
    {},
    {
      send: async () => {
        throw new Error("send failed");
      },
    },
  );
  await service.step(message());
  expect(steppers(db)).toStrictEqual(["user-1"]);
  db.close();
});

test("a failed timeout and an empty pool record nothing", async () => {
  const failed = setup({}, { timeoutOk: false });
  await failed.service.step(message());
  const empty = setup();
  empty.db.run("UPDATE landmines SET remaining = 0");
  await empty.service.step(message());
  expect([failed, empty].map(({ db }) => steppers(db))).toStrictEqual([[], []]);
});

test("a failed timeout puts the landmine back and announces nothing", async () => {
  const { service, mines, sent } = setup({}, { timeoutOk: false });
  await service.step(message());
  expect(sent).toHaveLength(0);
  expect(mines.claim()).toBe(99_999);
});

test("only normal messages and replies are landmines, not system messages", async () => {
  const { service, timeouts } = setup();
  for (const type of [7, 6, 8, 18]) await service.step(message({ type }));
  expect(timeouts).toHaveLength(0);
  await service.step(message({ type: 0 }));
  await service.step(message({ type: 19 }));
  expect(timeouts).toHaveLength(2);
});

test("a chance of 0 is never a landmine", async () => {
  const { service, timeouts } = setup({ chance: 0 });
  await service.step(message());
  expect(timeouts).toHaveLength(0);
});

test("a failed announcement does not put the landmine back", async () => {
  const { db, mines, service } = setup(
    {},
    {
      send: async () => {
        throw new Error("send failed");
      },
    },
  );
  await service.step(message());
  expect(mines.claim()).toBe(99_998);
  db.close();
});

test("no timeout happens once the landmines run out", async () => {
  const { db, service, timeouts, sent } = setup();
  db.run("UPDATE landmines SET remaining = 0");
  await service.step(message());
  expect(timeouts).toHaveLength(0);
  expect(sent).toHaveLength(0);
});

test("\\ commands are never landmines", async () => {
  const { service, timeouts } = setup();
  for (const content of ["\\usage", "<@123> \\open https://example.com", "<@123> hi \\reset"]) {
    await service.step(message({ content }));
  }
  expect(timeouts).toHaveLength(0);
  await service.step(message({ content: "an a\\b message" }));
  expect(timeouts).toHaveLength(1);
});

test("a safe roll and a failed announcement are logged", async () => {
  const { lines: logs, restore } = captureLogs("debug");
  try {
    await setup({}, { random: 0.9 }).service.step(message());
    await setup({}, { send: async () => ({ ok: false, error: "403" }) }).service.step(message());
  } finally {
    restore();
  }
  expect(logs.some((l) => l.includes("Safe") && l.includes("user-1") && l.includes("0.9"))).toBe(
    true,
  );
  expect(logs.some((l) => l.includes("Could not announce") && l.includes("403"))).toBe(true);
});

test("every roll logs the roll and the chance, and a hit also logs what is left", async () => {
  const { lines: logs, restore } = captureLogs("debug");
  try {
    await setup({}, { random: 0.9 }).service.step(message());
    await setup({}, { random: 0.123456 }).service.step(message());
  } finally {
    restore();
  }
  expect(logs).toContain(
    'debug landmine: Safe {"userId":"user-1","channelId":"test-channel","roll":0.9,"chance":0.5}',
  );
  expect(logs).toContain(
    'info landmine: Stepped on a landmine {"userId":"user-1","channelId":"test-channel",' +
      '"roll":0.1235,"chance":0.5,"remaining":99999}',
  );
});

test("bot messages are not landmines unless include_bots is on", async () => {
  const off = setup();
  await off.service.step(message({ author: { id: "bot-1", bot: true } }));
  expect(off.sent).toHaveLength(0);
  const on = setup({ includeBots: true });
  await on.service.step(message({ author: { id: "bot-1", bot: true } }));
  expect(on.timeouts).toStrictEqual([["guild-1", "bot-1", 60, "Stepped on a landmine"]]);
  expect(on.sent).toHaveLength(1);
});

test("Haru can step on a landmine, is not timed out, and its announcement never rolls", async () => {
  const off = setup();
  await off.service.step(message({ author: { id: "haru", bot: true } }));
  expect(off.sent).toHaveLength(0);

  const on = setup({ includeBots: true });
  await on.service.step(message({ author: { id: "haru", bot: true } }));
  expect(on.timeouts).toHaveLength(0);
  expect(on.sent).toStrictEqual([
    "test-channel: 💥<@haru>💥 stepped on a landmine! (99,999 landmines remaining)",
  ]);
  const announcement = on.sent[0]!.slice("test-channel: ".length);
  await on.service.step(message({ author: { id: "haru", bot: true }, content: announcement }));
  expect(on.sent).toHaveLength(1);
  // Another bot quoting that text is still a normal message.
  await on.service.step(message({ author: { id: "bot-1", bot: true }, content: announcement }));
  expect(on.sent).toHaveLength(2);
});

test("the report covers the calendar week asked for, and shows the landmines left", () => {
  const { db, service } = setup();
  const add = db.query("INSERT INTO landmine_steps (user_id, stepped_at) VALUES (?, ?)");
  // Sunday 06:00: the week that ended at midnight is Nov 22-28.
  const now = Date.parse("2026-11-29T06:00:00Z");
  add.run("last", Date.parse("2026-11-28T23:59:00Z"));
  add.run("first", Date.parse("2026-11-22T00:00:00Z"));
  add.run("earlier", Date.parse("2026-11-21T23:59:00Z"));
  add.run("now", Date.parse("2026-11-29T01:00:00Z"));
  const last = service.report("week", "last", now).embeds[0].description;
  expect(last).toContain("<@last>");
  expect(last).toContain("<@first>");
  expect(last).not.toContain("<@earlier>");
  expect(last).not.toContain("<@now>");
  expect(last).toContain("100,000");
  const current = service.report("week", "this", now).embeds[0].description;
  expect(current).toContain("<@now>");
  expect(current).not.toContain("<@last>");
  expect(service.report("month", "this", now).embeds[0].description).toContain("<@earlier>");
  db.close();
});

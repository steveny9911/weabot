import { expect, test } from "bun:test";
import { throws } from "../tests/support/assert.ts";
import { loadConfig, type ConfigFile } from "./config.ts";

const SECRETS = [
  "DISCORD_TOKEN",
  "ADMIN_HTTP_TOKEN",
  "OPENAI_API_KEY",
  "GEMINI_API_KEY",
  "OPENROUTER_API_KEY",
  "OPENAI_ADMIN_KEY",
  "BRAVE_SEARCH_API_KEY",
];

/** Runs `fn` with exactly these secrets in the environment. */
function withSecrets(secrets: Record<string, string>, fn: () => void) {
  const saved = Object.fromEntries(SECRETS.map((name) => [name, process.env[name]]));
  for (const name of SECRETS) delete process.env[name];
  Object.assign(process.env, secrets);
  try {
    fn();
  } finally {
    for (const name of SECRETS) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
}

/** Loads `file` with a Discord token and, unless the file sets one, a channel. */
function load(file: ConfigFile = {}, secrets: Record<string, string> = {}) {
  let config!: ReturnType<typeof loadConfig>;
  withSecrets({ DISCORD_TOKEN: "token", ...secrets }, () => {
    // AI needs a provider named; tests that are not about it use OpenAI.
    config = loadConfig({
      discord: { channel_ids: ["chan-1"] },
      ...file,
      ai: { provider: "openai", ...file.ai },
    });
  });
  return config;
}

test("loadConfig needs a Discord token and a channel", () => {
  withSecrets({}, () => {
    throws(
      () => loadConfig({ discord: { channel_ids: ["c"] } }),
      Error,
      "Missing required environment variable: DISCORD_TOKEN",
    );
  });
  withSecrets({ DISCORD_TOKEN: "t" }, () => {
    throws(() => loadConfig({}), Error, "Missing channel: set discord.channel_ids in config.yaml");
  });
});

test("an empty config.yaml gives the defaults", () => {
  const config = load();
  expect(config.channelIds).toStrictEqual(["chan-1"]);
  expect(config.databasePath).toStrictEqual("./data/haru.sqlite3");
  expect(config.httpPort).toStrictEqual(8000);
  expect(config.logLevel).toStrictEqual("info");
  expect(config.timeZone).toStrictEqual("America/Los_Angeles");
  expect(config.moodPoll).toStrictEqual({ enabled: true, channelIds: ["chan-1"] });
  expect(config.wellness).toStrictEqual({
    enabled: true,
    channelIds: ["chan-1"],
    glueAlertThreshold: 7,
  });
  expect(config.weeklyStats).toStrictEqual({ enabled: true, channelIds: ["chan-1"] });
  expect(config.aiEnabled).toStrictEqual(true);
  expect(config.aiChat).toStrictEqual({ enabled: true, channelIds: ["chan-1"] });
  expect(config.aiProvider).toStrictEqual("openai");
  expect(config.aiProviderSettings).toStrictEqual({ adminKey: undefined, projectId: undefined });
  expect(config.aiRateLimitPerUser).toStrictEqual(2);
  expect(config.aiDailyTokenBudget).toStrictEqual(10_000_000);
  expect(config.aiDailyRequestQuota).toBeUndefined();
  expect(config.aiDailyRequestPercent).toStrictEqual(90);
  expect(config.aiMaxInputChars).toStrictEqual(0);
  expect(config.aiEnableUwu).toStrictEqual(true);
  expect(config.aiContextMaxMessages).toStrictEqual(40);
  expect(config.aiContextMaxImages).toStrictEqual(4);
  expect(config.aiContextInactivityMinutes).toStrictEqual(20);
  expect(config.webSearch).toStrictEqual({
    enabled: false,
    channelIds: ["chan-1"],
    apiKey: undefined,
    maxResults: 3,
  });
  expect(config.linkOpen).toStrictEqual({ enabled: true, channelIds: ["chan-1"] });
  expect(config.tweetRead).toStrictEqual({ enabled: true, channelIds: ["chan-1"] });
  expect(config.gacha).toStrictEqual({
    enabled: true,
    channelIds: ["chan-1"],
    cooldownSeconds: 10,
    timeoutSeconds: 30,
    queueSize: 8,
    artLinks: true,
    voiceLines: true,
  });
  expect(config.rng).toStrictEqual({
    enabled: true,
    channelIds: ["chan-1"],
    digits: 6,
    digitDelaySeconds: 1,
  });
  expect(config.discordActions).toStrictEqual({
    enabled: true,
    channelIds: ["chan-1"],
    guildIds: [],
  });
  expect(config.autonomousChat).toStrictEqual({
    enabled: false,
    channelIds: ["chan-1"],
    minHumanMessages: 4,
    activityWindowMinutes: 20,
    cooldownMinutes: 1,
    replyChance: 0.35,
    settleSeconds: 8,
    maxContextMessages: 20,
    requestPercent: 30,
  });
  expect(config.landmine).toStrictEqual({
    enabled: false,
    channelIds: ["chan-1"],
    reportChannelIds: ["chan-1"],
    chance: 0.1,
    includeBots: false,
    stepPenalty: { enabled: true, timeoutSeconds: 60 },
    gifs: [],
  });
});

test("settings come from config.yaml", () => {
  const config = load(
    Bun.YAML.parse(`
discord:
  channel_ids: ["chan-5", "chan-5", "chan-6"]
general: { db_path: /tmp/x.sqlite3, http_port: 9000, log_level: debug, time_zone: America/Vancouver }
ai:
  provider: gemini
  gemini: { models: [model-a, model-b, model-a], system_prompt_file: persona.md, thinking: true }
  uwu: false
  context: { max_messages: 10, max_images: 2 }
  budget: { daily_request_quota: 500, mention_percent: 80 }
ai_chat: { enabled: false, channel_ids: ["chan-4"] }
web_search: { enabled: true, max_results: 5, channel_ids: all }
tweet_read: { enabled: false }
link_open: { channel_ids: ["chan-9"] }
gacha: { enabled: false, channel_ids: ["chan-7"], cooldown_seconds: 5, timeout_seconds: 45, queue_size: 12, art_links: false, voice_lines: false }
rng: { channel_ids: ["chan-8"], digits: 4, digit_delay_seconds: 0 }
discord_actions: { enabled: false, guild_ids: ["guild-1"] }
mood_poll: { enabled: false, channel_ids: ["chan-2"] }
wellness: { channel_ids: ["chan-3"], glue_alert_threshold: 3 }
weekly_stats: { enabled: false }
autonomous_chat:
  enabled: true
  channel_ids: ["chan-7"]
  reply_chance: 0.6
  cooldown_minutes: 5
landmine:
  enabled: true
  channel_ids: ["chan-8"]
  report_channel_ids: ["chan-9"]
  chance: 0.25
  include_bots: true
  gifs: [https://a.example/1.gif]
  step_penalty: { enabled: false, timeout_seconds: 30 }
`) as ConfigFile,
  );
  expect(config.channelIds).toStrictEqual(["chan-5", "chan-6"]);
  expect(config.discordActions).toStrictEqual({
    enabled: false,
    channelIds: ["chan-5", "chan-6"],
    guildIds: ["guild-1"],
  });
  expect(config.databasePath).toStrictEqual("/tmp/x.sqlite3");
  expect(config.httpPort).toStrictEqual(9000);
  expect(config.logLevel).toStrictEqual("debug");
  expect(config.timeZone).toStrictEqual("America/Vancouver");
  expect(config.aiProvider).toStrictEqual("gemini");
  expect(config.aiProviderSettings).toStrictEqual({
    models: ["model-a", "model-b"],
    systemPromptFile: "persona.md",
    thinking: true,
  });
  expect(config.aiEnableUwu).toStrictEqual(false);
  expect(config.aiContextMaxMessages).toStrictEqual(10);
  expect(config.aiContextMaxImages).toStrictEqual(2);
  expect(config.aiDailyRequestQuota).toStrictEqual(500);
  expect(config.aiDailyRequestPercent).toStrictEqual(80);
  expect(config.aiChat).toStrictEqual({ enabled: false, channelIds: ["chan-4"] });
  expect(config.webSearch).toMatchObject({ enabled: true, channelIds: "all", maxResults: 5 });
  expect(config.tweetRead.enabled).toStrictEqual(false);
  expect(config.linkOpen).toStrictEqual({ enabled: true, channelIds: ["chan-9"] });
  expect(config.gacha).toStrictEqual({
    enabled: false,
    channelIds: ["chan-7"],
    cooldownSeconds: 5,
    timeoutSeconds: 45,
    queueSize: 12,
    artLinks: false,
    voiceLines: false,
  });
  expect(config.rng).toStrictEqual({
    enabled: true,
    channelIds: ["chan-8"],
    digits: 4,
    digitDelaySeconds: 0,
  });
  expect(config.moodPoll).toStrictEqual({ enabled: false, channelIds: ["chan-2"] });
  expect(config.wellness).toStrictEqual({
    enabled: true,
    channelIds: ["chan-3"],
    glueAlertThreshold: 3,
  });
  expect(config.weeklyStats).toStrictEqual({ enabled: false, channelIds: ["chan-5", "chan-6"] });
  expect(config.autonomousChat).toMatchObject({
    enabled: true,
    channelIds: ["chan-7"],
    replyChance: 0.6,
    cooldownMinutes: 5,
  });
  expect(config.landmine).toStrictEqual({
    enabled: true,
    channelIds: ["chan-8"],
    reportChannelIds: ["chan-9"],
    chance: 0.25,
    includeBots: true,
    stepPenalty: { enabled: false, timeoutSeconds: 30 },
    gifs: ["https://a.example/1.gif"],
  });
});

test("general.log_level must be a known level", () => {
  throws(
    () => load({ general: { log_level: "loud" } }),
    Error,
    "general.log_level in config.yaml must be one of: debug, info, warn, error",
  );
});

test("null values in config.yaml use the defaults", () => {
  const config = load(
    Bun.YAML.parse("ai: { budget: { daily_request_quota: null } }") as ConfigFile,
  );
  expect(config.aiDailyRequestQuota).toBeUndefined();
});

test("context messages and landmine step penalty timeouts are capped at their limits", () => {
  const config = load({
    ai: { context: { max_messages: 500 } },
    landmine: { step_penalty: { timeout_seconds: 9e9 } },
  });
  expect(config.aiContextMaxMessages).toStrictEqual(100);
  expect(config.landmine.stepPenalty.timeoutSeconds).toStrictEqual(28 * 86_400);
});

/** Loads `ai` without the provider `load` would add. */
const loadAi = (ai: ConfigFile["ai"] | undefined, secrets: Record<string, string> = {}) =>
  load({ ai: { provider: undefined, ...ai } }, secrets);
const loadAiFails = (ai: ConfigFile["ai"] | undefined, message: string) =>
  throws(() => loadAi(ai), Error, message);

test("no provider is assumed: AI on needs ai.provider, and AI off does not", () => {
  loadAiFails(undefined, "ai.provider is required in config.yaml (one of:");
  loadAiFails({ uwu: false }, "ai.provider is required");
  loadAiFails({ provider: "" }, "ai.provider is required");
  const off = loadAi({ enabled: false });
  expect(off.aiProvider).toBeUndefined();
  expect(off.aiProviderSettings).toBeUndefined();
  expect(off.aiApiKey).toBeUndefined();
});

test("a provider that is named must be known and complete, even with AI off", () => {
  loadAiFails({ provider: "claude" }, "Unknown ai.provider: claude (known:");
  loadAiFails({ provider: "constructor" }, "Unknown ai.provider: constructor");
  loadAiFails({ enabled: false, provider: "gemini" }, "ai.gemini.models must be a list");
  loadAiFails({ provider: "openrouter" }, "ai.openrouter.preset is required");
  // Another provider's incomplete section is only checked for key names.
  const ai = { provider: "openai", gemini: { thinking: true } };
  expect(loadAi(ai as never).aiProvider).toStrictEqual("openai");
});

test("each provider reads its own section and key, and no other", () => {
  const openrouter = { provider: "openrouter", openrouter: { preset: "haru" } };
  const config = loadAi(openrouter, { OPENROUTER_API_KEY: "or", OPENAI_API_KEY: "oa" });
  expect(config.aiProviderSettings).toStrictEqual({ preset: "haru" });
  expect(config.aiApiKey).toStrictEqual("or");
  expect(config.aiApiKeyEnv).toStrictEqual("OPENROUTER_API_KEY");
  expect(loadAi(openrouter, { OPENAI_API_KEY: "oa", AI_API_KEY: "any" }).aiApiKey).toBeUndefined();
  const gemini = { provider: "gemini", gemini: { models: ["m"], system_prompt_file: "p.md" } };
  expect(loadAi(gemini, { GEMINI_API_KEY: "g" }).aiApiKey).toStrictEqual("g");
  const openai = { provider: "openai", openai: { usage_project_id: "proj-1" } };
  const secrets = { OPENAI_API_KEY: "oa", OPENAI_ADMIN_KEY: "admin" };
  expect(loadAi(openai, secrets)).toMatchObject({
    aiApiKey: "oa",
    aiProviderSettings: { adminKey: "admin", projectId: "proj-1" },
  });
});

test("a provider section rejects keys it does not know, and settings no longer live under ai", () => {
  fails("ai: { provider: gemini, gemini: { modles: [m] } }", "Unknown setting ai.gemini.modles");
  fails("ai: { provider: gemini, models: [m] }", "Unknown setting ai.models");
  fails("ai: { provider: openai, preset: haru }", "Unknown setting ai.preset");
  fails("usage: { openai_project_id: p }", "Unknown setting usage");
});

test("channel and server IDs must be quoted strings", () => {
  const unquoted = Bun.YAML.parse("channel_ids: [1568100184754360470]") as ConfigFile["discord"];
  withSecrets({ DISCORD_TOKEN: "t" }, () => {
    throws(
      () => loadConfig({ discord: unquoted }),
      Error,
      "discord.channel_ids in config.yaml must be a list of quoted strings",
    );
  });
});

test("secrets come from the environment and empty ones count as unset", () => {
  const config = load({}, { ADMIN_HTTP_TOKEN: "", BRAVE_SEARCH_API_KEY: "" });
  expect(config.adminHttpToken).toBeUndefined();
  expect(config.webSearch.apiKey).toBeUndefined();
  expect(config.webSearch.enabled).toStrictEqual(false);
});

test("web search turns on when a Brave key is set, unless config.yaml says otherwise", () => {
  const secrets = { BRAVE_SEARCH_API_KEY: "key" };
  expect(load({}, secrets).webSearch.enabled).toStrictEqual(true);
  expect(load({ web_search: { enabled: false } }, secrets).webSearch.enabled).toBe(false);
});

/** Loads a YAML snippet next to a channel and expects a startup error containing `message`. */
function fails(yaml: string, message: string) {
  const parsed = Bun.YAML.parse(`discord: { channel_ids: ["c"] }\n${yaml}`) as ConfigFile;
  const file = { ...parsed, ai: parsed.ai ?? { provider: "openai" } };
  withSecrets({ DISCORD_TOKEN: "t" }, () => throws(() => loadConfig(file), Error, message));
}

test("channel_ids can be all, and an empty or null list falls back to the bot's channels", () => {
  expect(load({ landmine: { channel_ids: "all" } }).landmine.channelIds).toStrictEqual("all");
  for (const yaml of ["landmine: { channel_ids: [] }", "landmine: { channel_ids: null }"]) {
    expect(load(Bun.YAML.parse(yaml) as ConfigFile).landmine.channelIds).toStrictEqual(["chan-1"]);
  }
});

test("null sections and settings use the defaults", () => {
  const yaml =
    "landmine: null\nautonomous_chat: { enabled: null }\ndiscord_actions: { guild_ids: null }";
  const config = load(Bun.YAML.parse(yaml) as ConfigFile);
  expect(config.landmine.enabled).toStrictEqual(false);
  expect(config.autonomousChat.enabled).toStrictEqual(false);
  expect(config.discordActions.guildIds).toStrictEqual([]);
});

test("startup stops on a setting it cannot use, and says which", () => {
  fails(
    "autonomous_chat: { channel_ids: all }",
    'autonomous_chat.channel_ids in config.yaml cannot be "all"',
  );
  fails("landmine: { channel_ids: [all] }", "write all without brackets");
  fails(
    "landmine: { channel_ids: chan }",
    "landmine.channel_ids in config.yaml must be a list of quoted strings",
  );
  fails(
    "landmine: { channel_ids: [123] }",
    "landmine.channel_ids in config.yaml must be a list of quoted strings",
  );
  fails(
    "gacha: { cooldown_seconds: 0 }",
    "gacha.cooldown_seconds in config.yaml must be a number above 0",
  );
  fails(
    "gacha: { timeout_seconds: '30' }",
    "gacha.timeout_seconds in config.yaml must be a number above 0",
  );
  fails("gacha: { queue_size: 0 }", "gacha.queue_size in config.yaml must be a number above 0");
  for (const digits of ["0", "13", "2.5"]) {
    fails(
      `rng: { digits: ${digits} }`,
      "rng.digits in config.yaml must be a whole number from 1 to 12",
    );
  }
  for (const delay of ["-1", "11", ".inf"]) {
    fails(
      `rng: { digit_delay_seconds: ${delay} }`,
      "rng.digit_delay_seconds in config.yaml must be a number from 0 to 10",
    );
  }
  fails("landmine: { chanse: 0.5 }", "Unknown setting landmine.chanse");
  fails("landmines: {}", "Unknown setting landmines");
  fails("landmine: true", "landmine in config.yaml must be a section");
  fails(
    "landmine: { step_penalty: { enabled: 1 } }",
    "landmine.step_penalty.enabled in config.yaml must be true or false",
  );
});

test("config.example.yaml loads", async () => {
  const example = Bun.YAML.parse(await Bun.file("config.example.yaml").text()) as ConfigFile;
  const config = load({ ...example, discord: { ...example.discord, channel_ids: ["chan-1"] } });
  expect(config.channelIds).toStrictEqual(["chan-1"]);
});

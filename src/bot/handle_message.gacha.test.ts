import { expect, test } from "bun:test";
import { handleMessage, type BotDependencies } from "./handle_message.ts";
import { isGachaCommand } from "./commands.ts";
import type {
  GachaArt,
  GachaArtLink,
  GachaResult,
  GachaService,
  GachaVoiceLine,
  SixStar,
} from "../features/gacha.ts";
import { testConfig, type ConfigOverrides } from "../../tests/support/config.ts";
import { fakeDiscord } from "../../tests/support/discord.ts";

const image = new Uint8Array([1, 2, 3]);

function setup(
  options: {
    config?: ConfigOverrides;
    result?: GachaResult;
    sendOk?: boolean;
    withService?: boolean;
    /** What `arts` returns. */
    arts?: GachaArt[];
    /** What `artLinks` returns. */
    links?: GachaArtLink[];
    /** What `voiceLines` returns. */
    voices?: GachaVoiceLine[];
    /** The id Discord gives the pull image's message. */
    imageId?: string;
  } = {},
) {
  const sent: string[] = [];
  const images: Array<{ channelId: string; filename: string; altText?: string; replyTo: string }> =
    [];
  const contents: Array<string | undefined> = [];
  const pulls: string[] = [];
  const artRequests: SixStar[][] = [];
  const typing = { count: 0 };
  const replyTos: Array<string | undefined> = [];
  const unexpected = (name: string) => () => Promise.reject(new Error(`unexpected ${name}`));
  const gachaService: GachaService = {
    pull(userId) {
      pulls.push(userId);
      return Promise.resolve(options.result ?? { ok: true, image, altText: "alt", sixStars: [] });
    },
    arts(sixStars) {
      artRequests.push(sixStars);
      return Promise.resolve(options.arts ?? []);
    },
    artLinks(sixStars) {
      artRequests.push(sixStars);
      return Promise.resolve(options.links ?? []);
    },
    voiceLines() {
      return Promise.resolve(options.voices ?? []);
    },
  };
  const deps: BotDependencies = {
    // AI is off: \gacha must not need it.
    config: testConfig({ aiEnabled: false }, options.config ?? {}),
    discord: fakeDiscord({
      sent,
      images,
      imageContents: contents,
      typing,
      replyTos,
      sendOk: options.sendOk,
      imageId: options.imageId,
    }),
    aiService: { generateReply: unexpected("generateReply") },
    rateLimitService: {
      admitRequest: unexpected("admitRequest"),
      recordModelCalls: unexpected("recordModelCalls"),
      recordTokenUsage: unexpected("recordTokenUsage"),
      getUsageStats: unexpected("getUsageStats"),
    },
    linkOpenService: { open: unexpected("open") },
    storageService: {
      setContextReset: unexpected("setContextReset"),
      getContextReset: unexpected("getContextReset"),
    },
    ...(options.withService === false ? {} : { gachaService }),
  };
  return { deps, sent, images, contents, pulls, typing, replyTos, artRequests };
}

function mention(content: string, channelId = "chan-1"): Record<string, unknown> {
  return {
    id: "msg-1",
    channel_id: channelId,
    content,
    author: { id: "user-1", username: "alice", bot: false },
    mentions: [{ id: "12345", username: "Haru" }],
    timestamp: "2026-03-01T12:00:00.000Z",
  };
}

test("isGachaCommand matches only a bare \\gacha, with or without a mention", () => {
  expect(isGachaCommand("<@12345> \\gacha")).toStrictEqual(true);
  expect(isGachaCommand(" <@!12345>  \\GaCha ")).toStrictEqual(true);
  expect(isGachaCommand("\\gacha")).toStrictEqual(true);
  expect(isGachaCommand("<@12345> \\gacha 50")).toStrictEqual(true); // extra text is ignored
  expect(isGachaCommand("<@12345> do a \\gacha")).toStrictEqual(false);
  expect(isGachaCommand("<@12345> \\gachas")).toStrictEqual(false);
});

test("\\gacha replies to the message with the image, with AI off", async () => {
  const state = setup();
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.pulls).toStrictEqual(["user-1"]);
  expect(state.images).toStrictEqual([
    { channelId: "chan-1", filename: "gacha.webp", altText: "alt", replyTo: "msg-1" },
  ]);
  expect(state.sent).toStrictEqual([]);
});

test("\\gacha shows typing while it pulls and threads every refusal under the message", async () => {
  const state = setup({ result: { ok: false, reason: "busy" } });
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.typing.count).toStrictEqual(1);
  expect(state.replyTos).toStrictEqual(["msg-1"]);
});

test("\\gacha says so when it is off here or has no service, and pulls nothing", async () => {
  for (const options of [
    { config: { gacha: { enabled: false } } },
    { config: { gacha: { channelIds: ["elsewhere"] } } },
    { withService: false },
  ]) {
    const state = setup(options);
    await handleMessage(mention("<@12345> \\gacha"), state.deps);
    expect(state.sent).toStrictEqual(["Ehehe~ the gacha is turned off right now."]);
    expect(state.pulls).toStrictEqual([]);
    expect(state.images).toStrictEqual([]);
  }
});

test("\\gacha explains each refusal and sends no image", async () => {
  const cases = [
    [{ ok: false, reason: "cooldown", retryInMs: 12_000 }, "Easy there~ try again in 12 seconds~"],
    [{ ok: false, reason: "busy" }, "Ehehe~ so many pulls waiting! Try again in a moment~"],
    [{ ok: false, reason: "failed" }, "Eep... the gacha machine jammed. Try again in a moment~"],
  ] as const;
  for (const [result, text] of cases) {
    const state = setup({ result });
    await handleMessage(mention("<@12345> \\gacha"), state.deps);
    expect(state.sent).toStrictEqual([text]);
    expect(state.images).toStrictEqual([]);
  }
});

test("\\gacha apologises when the upload is refused", async () => {
  const state = setup({ result: withSixStars([exusiai]), sendOk: false });
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.artRequests).toStrictEqual([]);
  expect(state.images.length).toStrictEqual(1);
  expect(state.sent).toStrictEqual(["Eep... I couldn't send the picture. Try again in a moment~"]);
});

test("\\gacha without a mention is ignored", async () => {
  const state = setup();
  await handleMessage({ ...mention("\\gacha"), mentions: [] }, state.deps);
  expect(state.pulls).toStrictEqual([]);
  expect(state.sent).toStrictEqual([]);
});

const exusiai: SixStar = { id: "char_103_angel", name: "能天使", nameEn: "Exusiai" };
const art = (star: SixStar): GachaArt => ({
  bytes: new Uint8Array([7]),
  filename: `gacha-art-${star.id}.webp`,
  contentType: "image/webp",
  altText: `6★ ${star.name} (${star.nameEn})`,
});
const withSixStars = (sixStars: SixStar[]): GachaResult => ({
  ok: true,
  image,
  altText: "alt",
  sixStars,
});

test("\\gacha replies to the pull image with one message of art link per 6★, in order, and nothing else", async () => {
  const amiya: SixStar = { id: "char_002_amiya", name: "阿米娅", nameEn: "Amiya" };
  const state = setup({
    result: withSixStars([exusiai, amiya]),
    links: [
      { id: exusiai.id, url: "https://art/1.png" },
      { id: amiya.id, url: "https://art/2.png" },
    ],
    config: { gacha: { voiceLines: false } },
    imageId: "pull-msg",
  });
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.artRequests).toStrictEqual([[exusiai, amiya]]);
  expect(state.images.map((i) => i.filename)).toStrictEqual(["gacha.webp"]);
  expect(state.sent).toStrictEqual([
    "[★★★Exusiai★★★](https://art/1.png)",
    "[★★★Amiya★★★](https://art/2.png)",
  ]);
  expect(state.replyTos).toStrictEqual(["pull-msg", "pull-msg"]);
});

test("\\gacha with art_links off uploads the art of each 6★ in its own reply", async () => {
  const amiya: SixStar = { id: "char_002_amiya", name: "阿米娅", nameEn: "Amiya" };
  const state = setup({
    result: withSixStars([exusiai, amiya]),
    arts: [art(exusiai), art(amiya)],
    config: { gacha: { artLinks: false } },
    imageId: "pull-msg",
  });
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.artRequests).toStrictEqual([[exusiai, amiya]]);
  expect(state.images).toStrictEqual([
    { channelId: "chan-1", filename: "gacha.webp", altText: "alt", replyTo: "msg-1" },
    {
      channelId: "chan-1",
      filename: "gacha-art-char_103_angel.webp",
      altText: "6★ 能天使 (Exusiai)",
      replyTo: "pull-msg",
    },
    {
      channelId: "chan-1",
      filename: "gacha-art-char_002_amiya.webp",
      altText: "6★ 阿米娅 (Amiya)",
      replyTo: "pull-msg",
    },
  ]);
  expect(state.sent).toStrictEqual([]);
  // Typing shows while it pulls and again while it fetches the art.
  expect(state.typing.count).toStrictEqual(2);
});

test("\\gacha replies to the user's message when Discord does not give the pull image's id", async () => {
  const state = setup({
    result: withSixStars([exusiai]),
    arts: [art(exusiai)],
    config: { gacha: { artLinks: false } },
  });
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.images.map((i) => i.replyTo)).toStrictEqual(["msg-1", "msg-1"]);
});

test("\\gacha sends no art follow-up when there is no 6★, or no art could be fetched", async () => {
  for (const config of [{}, { gacha: { artLinks: false } }]) {
    const noSixStar = setup({ result: withSixStars([]), config });
    await handleMessage(mention("<@12345> \\gacha"), noSixStar.deps);
    expect(noSixStar.artRequests).toStrictEqual([]);
    expect(noSixStar.sent).toStrictEqual([]);
    expect(noSixStar.images.map((i) => i.filename)).toStrictEqual(["gacha.webp"]);

    const noArt = setup({ result: withSixStars([exusiai]), config });
    await handleMessage(mention("<@12345> \\gacha"), noArt.deps);
    expect(noArt.artRequests).toStrictEqual([[exusiai]]);
    expect(noArt.sent).toStrictEqual([]);
    expect(noArt.images.map((i) => i.filename)).toStrictEqual(["gacha.webp"]);
  }
});

const voice = (star: SixStar, text: string): GachaVoiceLine => ({
  id: star.id,
  text,
  url: `https://voice/${star.id}.mp3`,
});

test("\\gacha puts each 6★'s name, art link, voice link and line in one reply each", async () => {
  const amiya: SixStar = { id: "char_002_amiya", name: "阿米娅", nameEn: "Amiya" };
  const state = setup({
    result: withSixStars([exusiai, amiya]),
    links: [
      { id: exusiai.id, url: "https://art/1.png" },
      { id: amiya.id, url: "https://art/2.png" },
    ],
    // Amiya has no line.
    voices: [voice(exusiai, "Hello")],
  });
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.sent).toStrictEqual([
    '[★★★Exusiai★★★](https://art/1.png) [Voice](https://voice/char_103_angel.mp3)\n*"Hello"*',
    "[★★★Amiya★★★](https://art/2.png)",
  ]);
});

test("\\gacha still sends the voice line when the art could not be fetched", async () => {
  const state = setup({ result: withSixStars([exusiai]), voices: [voice(exusiai, "Hello")] });
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.sent).toStrictEqual([
    '★★★Exusiai★★★ [Voice](https://voice/char_103_angel.mp3)\n*"Hello"*',
  ]);
});

test("\\gacha with art_links off uploads the art with the voice line as its text", async () => {
  const state = setup({
    result: withSixStars([exusiai]),
    arts: [art(exusiai)],
    voices: [voice(exusiai, "Hello")],
    config: { gacha: { artLinks: false } },
  });
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.images.map((i) => i.filename)).toStrictEqual([
    "gacha.webp",
    "gacha-art-char_103_angel.webp",
  ]);
  expect(state.contents).toStrictEqual([
    undefined,
    '★★★Exusiai★★★ [Voice](https://voice/char_103_angel.mp3)\n*"Hello"*',
  ]);
  expect(state.sent).toStrictEqual([]);
});

test("\\gacha with voice_lines off sends no voice line", async () => {
  const state = setup({
    result: withSixStars([exusiai]),
    links: [{ id: exusiai.id, url: "https://art/1.png" }],
    voices: [voice(exusiai, "Hello")],
    config: { gacha: { voiceLines: false } },
  });
  await handleMessage(mention("<@12345> \\gacha"), state.deps);
  expect(state.sent).toStrictEqual(["[★★★Exusiai★★★](https://art/1.png)"]);
});

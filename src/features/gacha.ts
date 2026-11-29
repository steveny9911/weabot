/** The \gacha command: a picture of an Arknights ten-pull, from arknights-gacha-result-generator. */
import type { GachaPityQueries } from "../db/gacha_pity.ts";
import { log } from "../app/log.ts";
import type { ImageUpload } from "../discord/client.ts";

/** The name every pull image is posted under, which is also how a pull is recognised in chat history. */
export const GACHA_FILENAME = "gacha.webp";

/** Every 6★ art is posted as `gacha-art-<operator id>.webp`. */
const ART_PREFIX = "gacha-art-";

/** The name a 6★ operator's full art is posted under. */
export const gachaArtFilename = (operatorId: string) => `${ART_PREFIX}${operatorId}.webp`;

/** Whether a file name is one of the gacha images Haru posts, so chat history can describe it by its alt text. */
export const isGachaFilename = (filename: unknown) =>
  typeof filename === "string" &&
  (filename === GACHA_FILENAME || (filename.startsWith(ART_PREFIX) && filename.endsWith(".webp")));

/** A 6★ operator from a pull; its full art can be fetched with `arts`. */
export interface SixStar {
  id: string;
  name: string;
  nameEn: string;
}

/** A 6★ operator's full art, ready to post. */
export type GachaArt = ImageUpload;

export type GachaResult =
  | { ok: true; image: Uint8Array<ArrayBuffer>; altText: string; sixStars: SixStar[] }
  | { ok: false; reason: "cooldown"; retryInMs: number }
  /** `busy`: too many pulls are already waiting. */
  | { ok: false; reason: "busy" | "failed" };

export interface GachaService {
  /** Draws a ten-pull. Draws queue up and run one at a time, across all users. Never throws. */
  pull(userId: string): Promise<GachaResult>;
  /**
   * The full art of the given 6★s, in the same order. An operator whose art cannot be fetched in
   * time is logged and left out, and the rest are still returned. Never throws.
   */
  arts(sixStars: SixStar[]): Promise<GachaArt[]>;
}

/** The generator's `generateTenPullImage`, as far as this service uses it. */
type GenerateTenPull = (options: {
  cacheDir: string;
  format: "webp";
  startPity: number;
  guaranteeFiveStar: boolean;
}) => Promise<{
  image: Uint8Array;
  pulls: Array<{ id: string; name: string; nameEn: string; rarity: number }>;
  finalPity: number;
}>;

/** The generator's `getOperatorArt`, as far as this service uses it. */
type GetOperatorArt = (
  id: string,
  options: { cacheDir: string; format: "webp"; size: "half" },
) => Promise<{ image: Uint8Array }>;

export interface GachaDependencies {
  /** Where the generator caches the game art it downloads. */
  cacheDir: string;
  /** Each user's pity, kept between pulls. */
  pity: GachaPityQueries;
  generate?: GenerateTenPull;
  getArt?: GetOperatorArt;
  /** How long a user waits between pulls. */
  cooldownMs?: number;
  /** How long a render may take before it is given up on. */
  renderTimeoutMs?: number;
  /** How long fetching one operator's art may take. */
  artTimeoutMs?: number;
  /** How many pulls may wait or draw at once; more are refused as busy. */
  queueSize?: number;
}

/** Loaded on first use, so the image library costs nothing (and cannot break startup) until then. */
const generateWithLibrary: GenerateTenPull = async (options) =>
  (await import("arknights-gacha-result-generator")).generateTenPullImage(options);

const getArtWithLibrary: GetOperatorArt = async (id, options) =>
  (await import("arknights-gacha-result-generator")).getOperatorArt(id, options);

/** Rejects if `work` takes longer than `ms`. Work that outlives the limit is left to finish; its result is dropped. */
async function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

export function createGachaService(deps: GachaDependencies): GachaService {
  const {
    cacheDir,
    pity,
    generate = generateWithLibrary,
    getArt = getArtWithLibrary,
    cooldownMs = 10_000,
    renderTimeoutMs = 30_000,
    artTimeoutMs = 15_000,
    queueSize = 8,
  } = deps;
  const readyAt = new Map<string, number>();
  let waiting = 0;
  let queue: Promise<unknown> = Promise.resolve();

  async function draw(userId: string, cooldownEnd: number): Promise<GachaResult> {
    try {
      // Read here, not in pull(): draws run one at a time, so a user's second queued pull sees the
      // pity their first one left. No saved pity means a first pull, which gets the 5-star guarantee.
      const saved = pity.get(userId);
      // A render that outlives the timeout is left to finish; the queue does not wait for it.
      const { image, pulls, finalPity } = await withTimeout(
        generate({
          cacheDir,
          format: "webp",
          startPity: saved ?? 0,
          guaranteeFiveStar: saved === null,
        }),
        renderTimeoutMs,
        "render timed out",
      );
      // Only a draw that finished in time gets here, so a failure or a late render leaves pity alone.
      pity.save(userId, finalPity);
      const names = pulls.map((p) => `${p.rarity}★ ${p.name} (${p.nameEn})`).join(", ");
      // Discord's alt text limit is 1024 characters.
      const altText = `${finalPity} pulls since last 6★: ${names}`.slice(0, 1024);
      // The same operator can be pulled twice; their art is only sent once.
      const seen = new Set<string>();
      const sixStars = pulls
        .filter((p) => p.rarity === 6 && !seen.has(p.id) && seen.add(p.id))
        .map(({ id, name, nameEn }) => ({ id, name, nameEn }));
      log.info("gacha", "Drew a pull", {
        userId,
        startPity: saved ?? 0,
        finalPity,
        sixStars: sixStars.map((s) => s.id),
      });
      return { ok: true, image: new Uint8Array(image), altText, sixStars };
    } catch (error) {
      log.error("gacha", "Failed to render the pull", { error });
      // A failed draw costs the user nothing, unless a newer pull has set a cooldown since.
      if (readyAt.get(userId) === cooldownEnd) readyAt.delete(userId);
      return { ok: false, reason: "failed" };
    } finally {
      waiting--;
    }
  }

  /** One operator's art, or undefined (and a log line) if it could not be fetched. */
  async function fetchArt(star: SixStar): Promise<GachaArt | undefined> {
    try {
      // A fetch that outlives the limit is left to finish into the cache for the next pull.
      const { image } = await withTimeout(
        getArt(star.id, { cacheDir, format: "webp", size: "half" }),
        artTimeoutMs,
        "art timed out",
      );
      return {
        bytes: new Uint8Array(image),
        filename: gachaArtFilename(star.id),
        contentType: "image/webp",
        altText: `6★ ${star.name} (${star.nameEn})`,
      };
    } catch (error) {
      log.error("gacha", "Failed to fetch the art", { operatorId: star.id, error });
      return undefined;
    }
  }

  return {
    async arts(sixStars) {
      const arts = await Promise.all(sixStars.map(fetchArt));
      return arts.filter((art): art is GachaArt => art !== undefined);
    },

    pull(userId) {
      const wait = (readyAt.get(userId) ?? 0) - Date.now();
      if (wait > 0)
        return Promise.resolve({
          ok: false,
          reason: "cooldown",
          retryInMs: wait,
        });
      if (waiting >= queueSize) return Promise.resolve({ ok: false, reason: "busy" });

      // Both set before the first await, so two quick commands cannot both pass.
      waiting++;
      const cooldownEnd = Date.now() + cooldownMs;
      readyAt.set(userId, cooldownEnd);
      const turn = queue.then(() => draw(userId, cooldownEnd));
      queue = turn;
      return turn;
    },
  };
}

#!/usr/bin/env node
// Pull the full Garbage Rips 585 catalogue from the YouTube Data API and write
// it to data/videos.json + data/playlists.json.
//
//   YT_API_KEY=xxxxx node scripts/sync-youtube.mjs
//   YT_API_KEY=xxxxx node scripts/sync-youtube.mjs --stats-only
//
// --stats-only refreshes the three channel counters (views, subscribers, video
// count) and leaves the catalogue alone. One request instead of ~350. The
// argument for it is beside `channelStats` below.
//
// The key is read from the environment on purpose: it never lands in the repo,
// never ships to the browser, and the deployed site stays a pile of static
// files. Re-run this whenever you want the back catalogue refreshed.
//
// Quota cost is trivial (roughly 25 units of the free 10,000/day for ~300
// videos), so running it often is fine.

import { writeFile, readFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deriveTags, isShort, parseDuration, pullsFromHits } from "../shared/taxonomy.mjs";
import { raritiesIn } from "../shared/rarity.mjs";
import { ripPath } from "../shared/paths.mjs";

import { localDay } from "../shared/today.mjs";

// YYYY-MM-DD in Eastern time for a UTC stamp, "" when there is none.
const EASTERN = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
const easternDay = (stamp) => (stamp ? EASTERN.format(new Date(stamp)) : "");
const CHANNEL_ID = "UCnpEGJ2G_0af1YRyW2euIZQ";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const API = "https://www.googleapis.com/youtube/v3";

const KEY = process.env.YT_API_KEY;
if (!KEY) {
  console.error(`
Missing YT_API_KEY.

  1. https://console.cloud.google.com/ -> create a project (free)
  2. APIs & Services -> Library -> enable "YouTube Data API v3"
  3. APIs & Services -> Credentials -> Create credentials -> API key
  4. Run:  YT_API_KEY=your_key_here node scripts/sync-youtube.mjs

The key stays on your machine. Nothing is committed and nothing is deployed.
`);
  process.exit(1);
}

async function api(path, params) {
  const url = new URL(`${API}/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set("key", KEY);
  const res = await fetch(url);
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`${path} -> HTTP ${res.status}\n${body.slice(0, 500)}`);
  }
  return res.json();
}

// Walk every page of a list endpoint.
//
// THE STOP CONDITIONS ARE LOAD BEARING, 9 November 2026. One playlist began
// answering an EMPTY page that still carried a nextPageToken, forever. `cap`
// counts items, so it never tripped, and the loop spent one quota unit per
// call until the YouTube Data API refused with quotaExceeded: every nightly
// from 4 to 8 November died that way, ten minutes in, and took the price
// refresh with it. Stop on an empty page, on a token seen before, or after
// MAX_PAGES, whichever comes first.
const MAX_PAGES = 200;
async function paginate(path, params, cap = 5000) {
  const items = [];
  const seen = new Set();
  let pageToken;
  let pages = 0;
  do {
    const page = await api(path, { ...params, maxResults: 50, ...(pageToken ? { pageToken } : {}) });
    const got = page.items || [];
    items.push(...got);
    pages++;
    process.stdout.write(`\r  ${path}: ${items.length} items`);
    pageToken = page.nextPageToken;
    if (!got.length || (pageToken && seen.has(pageToken)) || pages >= MAX_PAGES) {
      if (pageToken) process.stdout.write(`\n  ${path}: stopped paging after ${pages} pages (${got.length ? "repeat token or page cap" : "empty page with a next token"})`);
      break;
    }
    if (pageToken) seen.add(pageToken);
  } while (pageToken && items.length < cap);
  process.stdout.write("\n");
  return items;
}

console.log("Fetching channel...");
const channel = (await api("channels", { part: "contentDetails,snippet,statistics", id: CHANNEL_ID })).items?.[0];
if (!channel) throw new Error("Channel not found. Check CHANNEL_ID.");
const uploadsId = channel.contentDetails.relatedPlaylists.uploads;

/**
 * THE CHANNEL'S OWN COUNTERS, WHICH THIS CALL HAS BEEN FETCHING AND THROWING
 * AWAY SINCE THE DAY IT WAS WRITTEN. `part` above already says `statistics`,
 * and the only field anything read off this response was
 * `contentDetails.relatedPlaylists.uploads`. So keeping the three numbers costs
 * NO extra request and no extra quota; it is a field write.
 *
 * WHY THEY HAVE TO LIVE IN THE FILE RATHER THAN ON THE PAGE. The home page
 * prints the view count, and a figure typed into a builder is wrong by the
 * following morning on a channel that uploads daily. Same rule as every other
 * number on this site: nothing is typed, everything is derived at build time
 * from a file a sync wrote.
 *
 * THIS IS NOT THE SUM OF THE `views` FIELDS BELOW AND THE TWO DO NOT AGREE.
 * On 22 August 2026 `statistics.viewCount` was 265,348 and the 320 per-video
 * counts summed to 266,441, a gap of 1,093. Neither is wrong: YouTube
 * aggregates the channel counter on its own schedule and its own rules, and the
 * per-video figures are 320 separately-updated numbers. A page may print one or
 * the other; it must never print both as if they were the same quantity, and it
 * must say which one it took. The home page takes THIS one, because it is the
 * figure YouTube itself publishes on the channel and a reader can check it.
 *
 * `readAt` IS ITS OWN DATE AND IS NOT `syncedAt`. On a full run the two are the
 * same day, but `--stats-only` below refreshes these three without re-reading
 * the catalogue, and stamping the catalogue's date under a counter read hours
 * later claims a freshness the catalogue does not have. Same distinction
 * data/graded.json draws between `checked` and `pricesChecked`.
 *
 * SUBSCRIBERS ARE ROUNDED BY YOUTUBE ABOVE 1,000 and are exact below it, so
 * 336 is 336. If this channel passes a thousand, whatever prints it has to stop
 * calling it exact; the API gives no flag for that, the rounding is documented
 * behaviour, and there is nothing here to detect it with.
 */
const channelStats = {
  views: Number(channel.statistics?.viewCount || 0),
  subscribers: Number(channel.statistics?.subscriberCount || 0),
  videos: Number(channel.statistics?.videoCount || 0),
  readAt: localDay(),
};

/**
 * --stats-only: refresh the three counters above and nothing else.
 *
 * WHY THIS MODE EXISTS. A full run is roughly 350 requests and rewrites all 320
 * catalogue rows, because every one of them carries a view count that moves.
 * The channel counters move too, and faster, but they are three numbers. Before
 * this flag, "the home page's view total is a day old" and "the whole catalogue
 * is a day old" were the same job, so refreshing the first meant putting a
 * 320-row diff into a commit that changes two figures.
 *
 * IT WRITES THROUGH THE SAME SERIALISER AND THE SAME KEY ORDER as the full run
 * at the foot of this file. That is the point: two writers of one file that
 * disagree about its shape is how a data file comes to have two formats and a
 * diff nobody can read. If you change the shape down there, change it here in
 * the same edit.
 *
 * IT IS NOT IN THE NIGHTLY. refresh.yml runs the full sync, which writes these
 * three as well, so the nightly needs no second step. This is for a person who
 * wants the front page's counters current without re-reading the back
 * catalogue.
 */
if (process.argv.includes("--stats-only")) {
  const target = join(ROOT, "public/data/videos.json");
  const doc = JSON.parse(await readFile(target, "utf8"));
  await writeFile(
    target,
    JSON.stringify(
      { channelId: doc.channelId, channel: channelStats, syncedAt: doc.syncedAt, videos: doc.videos },
      null,
      0
    ) + "\n"
  );
  console.log(
    `\nChannel counters refreshed in public/data/videos.json:\n` +
      `  views       ${channelStats.views.toLocaleString("en-US")}\n` +
      `  subscribers ${channelStats.subscribers.toLocaleString("en-US")}\n` +
      `  videos      ${channelStats.videos.toLocaleString("en-US")}\n` +
      `  read        ${channelStats.readAt}\n\n` +
      `The catalogue itself was NOT re-read: syncedAt is still ${doc.syncedAt} and all ` +
      `${(doc.videos || []).length} rows are untouched.\nRun without --stats-only for the full sync.\n`
  );
  process.exit(0);
}

console.log("Fetching every upload...");
const uploads = await paginate("playlistItems", { part: "snippet,contentDetails", playlistId: uploadsId });

// Durations and view counts come from a separate endpoint, 50 ids at a time.
console.log("Fetching durations and view counts...");
const ids = uploads.map((i) => i.contentDetails.videoId).filter(Boolean);
const details = new Map();
for (let i = 0; i < ids.length; i += 50) {
  const batch = ids.slice(i, i + 50);
  const res = await api("videos", { part: "contentDetails,statistics", id: batch.join(",") });
  for (const v of res.items || []) {
    details.set(v.id, {
      duration: parseDuration(v.contentDetails?.duration),
      views: Number(v.statistics?.viewCount || 0),
    });
  }
  process.stdout.write(`\r  videos: ${details.size}/${ids.length}`);
}
process.stdout.write("\n");

console.log("Fetching playlists...");
const rawPlaylists = await paginate("playlists", { part: "snippet,contentDetails", channelId: CHANNEL_ID });

const playlists = [];
for (const p of rawPlaylists) {
  const items = await paginate("playlistItems", { part: "contentDetails", playlistId: p.id });
  // Keep the playlist's own cover. The owner sets these by hand and they show the
  // sealed packaging rather than a pulled card, so unlike a video's poster
  // frame they give nothing away and are better than any wrapper we could
  // substitute. Widest available: maxres is 1280 wide, standard 640, high 480.
  const t = p.snippet.thumbnails || {};
  let cover = t.maxres || t.standard || t.high || t.medium || t.default || null;
  // A playlist with no cover chosen yet answers with i.ytimg.com/img/
  // no_thumbnail.jpg, a 120x90 grey placeholder. Treat that as no cover at all
  // so the site falls back to the set's wrapper instead of shipping the grey.
  if (cover && /no_thumbnail/.test(cover.url || "")) cover = null;

  playlists.push({
    id: p.id,
    title: p.snippet.title,
    description: p.snippet.description || "",
    count: items.length,
    thumb: cover?.url || null,
    thumbW: cover?.width || null,
    thumbH: cover?.height || null,
    videoIds: items.map((i) => i.contentDetails.videoId).filter(Boolean),
  });
  console.log(`  ${p.snippet.title} (${items.length})`);
}

// Duration does not tell you orientation: this channel has vertical rips well
// over 60s. The reliable signal is whether YouTube serves an "original aspect
// ratio" thumbnail, which only exists for vertical uploads.
console.log("Probing orientation...");
const vertical = new Map();
for (let i = 0; i < ids.length; i += 16) {
  await Promise.all(
    ids.slice(i, i + 16).map(async (id) => {
      try {
        const r = await fetch(`https://i.ytimg.com/vi/${id}/oardefault.jpg`, { method: "HEAD" });
        vertical.set(id, r.ok);
      } catch {
        vertical.set(id, true); // network hiccup: assume vertical, it is the norm here
      }
    })
  );
  process.stdout.write(`\r  probed: ${vertical.size}/${ids.length}`);
}
process.stdout.write("\n");

// Playlist titles are a far better tag source than video titles: a video sitting
// in "Perfect Order Booster Bundle Series" is definitively Perfect Order and
// definitively a bundle, even when its own title only says "DID WE GET THE ZARD".
// Used to fill gaps only, never to overwrite a tag the video stated itself.
const fromPlaylist = new Map();
for (const p of playlists) {
  const tags = deriveTags({ title: p.title });
  if (!tags.sets.length && !tags.products.length) continue;
  for (const id of p.videoIds) {
    const prev = fromPlaylist.get(id) || { sets: [], products: [] };
    for (const s of tags.sets) if (!prev.sets.includes(s)) prev.sets.push(s);
    for (const pr of tags.products) if (!prev.products.includes(pr)) prev.products.push(pr);
    fromPlaylist.set(id, prev);
  }
}
console.log(`Playlist titles supply tags for ${fromPlaylist.size} videos.`);

// Whatever the owner filled in on the video log: hit card, rarity, greatest-hit
// flag, affiliate link. Written by scripts/import-sheet.mjs.
let manual_ = {};
try {
  manual_ = JSON.parse(await readFile(join(ROOT, "data/manual.json"), "utf8"));
} catch {
  /* no log imported yet */
}

// Hand corrections always win over the automatic matcher.
let overrides = {};
try {
  overrides = JSON.parse(await readFile(join(ROOT, "data/overrides.json"), "utf8"));
} catch {
  /* no overrides yet, that is fine */
}

// Every card logged for every rip. Read for the tags only; see pullsFromHits.
let hitRows = {};
try {
  hitRows = JSON.parse(await readFile(join(ROOT, "data/hits.json"), "utf8")).videos || {};
} catch {
  /* no hits logged yet */
}


/**
 * "Hit Rarity" from the spreadsheet -> the pull tag ids the site renders.
 *
 * The dropdown stores a human label with a hint in brackets, e.g.
 * "Special Illustration Rare (2 gold stars)", so the bracket is stripped before
 * matching. "No hit" is an explicit answer, not a missing one: it returns an
 * empty list so the tile shows no badge rather than falling back to whatever
 * the title implied.
 */
// ULTRA RARE USED TO MAP ONTO THE SIR BADGE and Mega Hyper Rare onto Hyper
// Rare, because those tiers had no tag of their own. That is not a shorthand,
// it is a two tier promotion printed on the page as fact: a card logged Ultra
// Rare rendered as "Special Illustration Rare". Both have real tags now.
const RARITY_TO_PULL = {
  "mega hyper rare": "mega-hyper",
  "hyper rare": "gold",
  "special illustration rare": "sir",
  "illustration rare": "ir",
  "ultra rare": "ultra",
  "ace spec rare": "ace-spec",
  "super rare": "super",
  "double rare": "double-rare",
  "charizard": "charizard",
};

// The rarity ids shared/rarity.mjs reads out of the free text hit field, mapped
// onto the same tags. Without this a hit typed into Hit Card reached its own
// rip page and nowhere else: seven of the nine logged hits had pulls: [], so
// they were missing from the homepage hit count, the Hall of Fame pool, every
// tile badge and the luck page.
const RARITY_ID_TO_PULL = {
  "mega-hyper": "mega-hyper", gold: "gold", sir: "sir", ir: "ir",
  "ace-spec": "ace-spec", ultra: "ultra", "double-rare": "double-rare",
  charizard: "charizard", rare: null,
  "jp-sar": "sir", "jp-sr": "super", "jp-ar": "ir", "jp-rr": "double-rare",
};
/** Every tier named in the free text hit field, as pull tags. */
function pullsFromHitCard(hitCard) {
  if (!hitCard) return null;
  const ids = raritiesIn(hitCard).map((id) => RARITY_ID_TO_PULL[id]).filter(Boolean);
  return ids.length ? [...new Set(ids)] : null;
}

function rarityToPulls(rarity, hasHit) {
  if (hasHit === false) return [];
  if (!rarity) return null;
  const key = String(rarity).replace(/\s*\([^)]*\)\s*$/, "").trim().toLowerCase();
  if (/^no hit$/.test(key)) return [];
  const tag = RARITY_TO_PULL[key];
  return tag ? [tag] : null;
}

const videos = uploads
  .map((item) => {
    const id = item.contentDetails.videoId;
    const title = item.snippet.title || "";
    const description = item.snippet.description || "";
    const d = details.get(id) || {};
    const auto = deriveTags({ title, description });
    const inherited = fromPlaylist.get(id) || { sets: [], products: [] };
    if (!auto.sets.length) auto.sets = inherited.sets;
    if (!auto.products.length) auto.products = inherited.products.slice(0, 1);
    const manual = overrides[id] || {};
    const log = manual_[id] || {};
    const base = { id, title };
    return {
      id,
      title,
      path: ripPath(base),
      /* THE DAY IN ROCHESTER, NY, NOT THE DAY IN LONDON. The stamp is UTC, and
         slicing it put 11 evening uploads on the next day, the first rip among
         them (8:28pm on 31 January 2026 read as 1 February). The owner, 25 December
         2026, asked whether to fix those dates: "yes". */
      published: easternDay(item.contentDetails.videoPublishedAt || item.snippet.publishedAt),
      /* THE FULL RFC 3339 STAMP, KEPT ALONGSIDE THE DATE. `published` is sliced to
         ten characters because every page on this site prints a date, and that is
         right for display -- but VideoObject.uploadDate is not display, it is a
         datetime, and Search Console rejected all 323 of them on 26 August 2026:
         "Invalid datetime value for uploadDate" and "missing a timezone".
         YouTube hands us a complete, timezone-bearing timestamp and the slice was
         throwing it away. Nothing is invented here: this is the API's own value,
         Z-suffixed, straight through. */
      publishedAt: item.contentDetails.videoPublishedAt || item.snippet.publishedAt || null,
      duration: d.duration ?? 0,
      views: d.views ?? 0,
      vertical: manual.vertical ?? vertical.get(id) ?? true,
      short: isShort(d.duration),
      sets: manual.sets ?? auto.sets,
      products: manual.products ?? auto.products,
      // Hit Rarity from the rip log wins over the tags derived from the title.
      // Without this, filling that column in for 310 videos improved the luck
      // page and nothing else: the badge on every tile and the Hall of Fame
      // ordering both read `pulls`, which was still coming from whatever the
      // title happened to say. A deliberate answer should beat a guess.
      // A HIT BADGE REQUIRES A NAMED CARD, and nothing else counts.
      //
      // This used to fall back to tags derived from the title and description,
      // which is how videos got a "Gold" or "Ultra Rare" badge for saying they
      // were HUNTING a card. The site was claiming pulls that never happened,
      // on the one subject where this site's whole promise is that it does not.
      //
      // The Hit Rarity column is not enough either, because build-sheet.py used
      // to prefill it from those same derived tags and the CSV round trip loses
      // the styling that marked it a guess: 62 of 64 values arrived that way.
      // A card NAME is the one thing only a person types.
      //
      // So: an explicit override wins, then a named card, then nothing. As the
      // log fills in, badges come back one video at a time, each one true.
      pulls: manual.pulls ?? pullsFromHitCard(log.hitCard) ?? pullsFromHits(hitRows[id]) ?? [],
      // A logged hit of any rarity, which is what "Watch every rip that hit"
      // filters on: an Ultra Rare or a promo is a hit with no tile badge.
      ...((hitRows[id] || []).length ? { hit: true } : {}),
      // Everything the spreadsheet can say about a video. This list used to
      // name five fields, so the other eight columns were imported into
      // manual.json and then silently dropped here, which is why nothing ever
      // read openingType, siteTitle, blurb, feature, hide, box or notes.
      ...(log.hitCard ? { hitCard: log.hitCard } : {}),
      ...(log.hitRarity ? { hitRarity: log.hitRarity } : {}),
      /* OVERRIDES CAN ANSWER THIS TOO, and until 7 September 2026 they could
         not, which quietly cost the coverage figure. hasHit is what makes a rip
         COUNTED rather than pending -- build-luck.mjs reads _out off it -- and
         it only ever came from the sheet. A rip with a hit gets there anyway,
         because a row in data/hits.json implies one; a rip with NO hit has
         nothing to imply, so "hit no" told to me directly had no way into the
         file at all. Pack #12 of Phantasmal Flames sat in the unanswered pile
         for three days for exactly that reason, while the page said the
         shortfall was 2 rips. Same precedence as boxNumber above: the typed
         value wins, the sheet stands behind it. */
      ...((manual.hasHit ?? log.hasHit) != null ? { hasHit: manual.hasHit ?? log.hasHit } : {}),
      ...(log.packs ? { packs: log.packs } : {}),
      // HOW MANY PACKS OF EACH SET, carried through so the pack total below can
      // use it. packsStated is set by import-sheet.mjs only where the sheet
      // actually says how many packs were opened; packsOpened without it is the
      // number of set names in a cell wearing the costume of a pack count, and
      // the block at the bottom of this file will not publish one.
      ...(log.packsOpened ? { packsOpened: log.packsOpened } : {}),
      ...(log.packsStated ? { packsStated: true } : {}),
      ...(log.setPacks ? { setPacks: log.setPacks } : {}),
      // HOW MANY PACKS, FROM THE OWNER OUTSIDE THE SHEET, 3 December 2026. The
      // Paradox Rift run: the owner said the first video held two packs, and
      // watching it confirmed two single-pack blisters opened back to back. The
      // workbook could carry that ("Paradox Rift - 2 Packs"), but re-importing
      // it today would strip dozens of hand pins it predates, so the count goes
      // where pack numbers already go when they arrive another way. Same
      // precedence: the override wins, the sheet stands behind it. A one-set
      // cell's per-set count follows it so the two can never disagree.
      ...(manual.packsOpened
        ? {
            packsOpened: manual.packsOpened,
            packsStated: true,
            ...(log.setPacks && log.setPacks.length === 1
              ? { setPacks: [{ ...log.setPacks[0], packs: manual.packsOpened, typed: true }] }
              : {}),
          }
        : {}),
      // WHICH ONE OF THESE, AND WHICH PACK OUT OF IT. Both spread like `packs`
      // above, so a video with neither carries neither KEY, not a null and not
      // a zero. Every reader is written as "show it if it is there", and the
      // absent case is 316 of 316 videos today, so absence has to be the shape
      // that costs nothing and renders nothing.
      //
      // AND AN OVERRIDE BEATS THE SHEET FOR THESE TWO AS WELL, for the same
      // reason it does for blurb below. The pack number can only ever come from
      // the owner -- riplabel.mjs refuses to parse one out of a title, after a
      // regex published eight rips as "Chaos Rising ETB #2" and invented an
      // "ETB #9" box that never existed -- and the ONLY route he had was the
      // spreadsheet. So a number he gives any other way could not be recorded
      // at all: manual.json is rebuilt from the CSV on every import, and
      // packNumber is not in its CARRY_FORWARD list, so an entry typed in there
      // by hand is silently dropped the next time the sheet comes back without
      // it. overrides.json is loaded and mutated rather than rebuilt, which is
      // what makes it the durable half of the pair.
      //
      // This does NOT loosen the typed-only rule. The number still has to be
      // typed by him; it just no longer has to be typed in one particular file.
      ...((manual.boxNumber ?? log.boxNumber) ? { boxNumber: manual.boxNumber ?? log.boxNumber } : {}),
      // WHOSE BOX A CROSS-SET PACK CAME OUT OF, 3 December 2026. The owner asked
      // for every box numbered so /luck.html can say how many of each product
      // were opened. Some boxes hold packs of two sets: the Mega Zygarde ex
      // Premium Collection is six Perfect Order packs then two Phantasmal Flames,
      // a Poke Ball Tin is three sets. `sets` stays the PACK's set (the set
      // guides and pack art read it); boxSet names the set the BOX is counted
      // and labeled under, so packs 7 and 8 join box 1 instead of inventing a
      // Phantasmal Flames box. Overrides only: the sheet has no column for it.
      ...(manual.boxSet ? { boxSet: manual.boxSet } : {}),
      ...((manual.packNumber ?? log.packNumber) ? { packNumber: manual.packNumber ?? log.packNumber } : {}),
      ...(log.greatest ? { greatest: true } : {}),
      ...(log.hofRank != null ? { hofRank: log.hofRank } : {}),
      ...(log.affiliate ? { affiliate: log.affiliate } : {}),
      ...(log.openingType ? { openingType: log.openingType } : {}),
      ...(log.siteTitle ? { siteTitle: log.siteTitle } : {}),
      // AN OVERRIDE BEATS THE SHEET HERE TOO. blurb read only from manual.json,
      // which is spreadsheet-imported, so a correction made by hand was liable
      // to be cleared the next time that column came back empty. overrides.json
      // already outranks the sheet for sets, products and vertical, and its own
      // readme calls it "hand corrections that always beat the automatic
      // tagging". Blurb was the one field that did not honour that.
      ...((manual.blurb ?? log.blurb) ? { blurb: manual.blurb ?? log.blurb } : {}),
      ...(log.box ? { box: log.box } : {}),
      ...(log.notes ? { notes: log.notes } : {}),
      ...(log.feature ? { feature: true } : {}),
      // hide FROM overrides.json AS WELL, 25 September 2026. The owner re-uploaded
      // his 14 September Journey Together Pack #2 rip by mistake (-t8PPmKNYis,
      // same 25 seconds, same Amoonguss ex) and it had to stay off the site.
      // Read from the sheet only, a hide typed by hand would be wiped the next
      // time manual.json is rebuilt from the CSV, which is the same reason
      // packNumber moved here.
      ...((manual.hide ?? log.hide) ? { hide: true } : {}),
    };
  })
  // "Hide" on the sheet means keep it off the site entirely: no page, no tile,
  // no sitemap entry. Dropping it here rather than at each generator means one
  // rule instead of six.
  .filter((v) => v.id && !v.hide)
  /* NEWEST FIRST ON THE FULL TIMESTAMP, NOT ON THE DATE.
   *
   * This sorted on `published`, which is a DATE -- "2026-09-16" -- so two rips
   * uploaded on the same day compared equal and kept whatever order the API
   * handed back. The owner spotted it on the home page, 17 September 2026: "move
   * the 30th celebration rip to be the second video, it was posted after the
   * perfect order video, same day, but different time". He was exactly right.
   * Perfect Order went up at 10:35 and the 30th launch rip at 23:20 the same
   * day, and the rail had them the wrong way round.
   *
   * `publishedAt` is the RFC 3339 instant and already on every record, so this
   * is a one field change rather than a new field. It sorts lexically because
   * the format is fixed-width UTC with a trailing Z; that is the same reason
   * every date comparison on this site is a string compare.
   *
   * IT FIXES MORE THAN THE HOME PAGE. build-pages.mjs asserts this array is
   * newest-first and throws if it is not, /videos.html pages in this order, the
   * "Latest rips" rail reads the front of it, and every "previous rip" link
   * walks it. All of them were a coin flip between two rips sharing a date --
   * which is most days the channel posts twice.
   *
   * The `?? ""` keeps a record with no publishedAt from sorting unpredictably:
   * it falls to the bottom rather than landing somewhere random. */
  .sort((a, b) => String(b.publishedAt ?? "").localeCompare(String(a.publishedAt ?? "")));

// Descriptions are only needed when generating the per-video pages, so they
// live outside public/ rather than bloating the JSON every visitor downloads.
const descriptions = Object.fromEntries(
  uploads.map((i) => [i.contentDetails.videoId, i.snippet.description || ""]).filter(([id]) => id)
);
await mkdir(join(ROOT, "data"), { recursive: true });
await writeFile(join(ROOT, "data/descriptions.json"), JSON.stringify(descriptions, null, 0) + "\n");

// ---------------------------------------------------------------------------
// NO PACK COUNT IS PUBLISHED UNTIL THE OWNER'S SHEET SAYS ONE
// ---------------------------------------------------------------------------
//
// The owner, 18 August 2026: "make sure you aren't tagging any videos with what type
// of product it is and what packs are in the video until you get my execl sheet
// thats filled out with all that exact data, once you have that you can update
// all pages and videos acccordingly".
//
// `packs` reached manual.json from the sheet's Packs column, which build-sheet.py
// PREFILLED from PRODUCT_TO_PACKS: how many packs a product CONTAINS. That is
// not what the column asks, which is how many packs the VIDEO opened, and the
// format here is one pack per Short. Colour does not survive export to CSV, so
// every blue suggestion came back through the importer indistinguishable from a
// typed answer. 21 Chaos Rising ETB rips each carrying 9, summing to 189 where
// 21 were opened, and /luck.html published "232 packs counted" off that total.
//
// EARLIER TODAY I REPLACED THAT GUESS WITH A DIFFERENT GUESS: where the copy
// stated a pack number, the count became 1. More defensible, still inferred,
// and still a number nobody typed being published as fact. The owner's instruction
// rules out both. So neither ships.
//
// A COUNT IS EMITTED ONLY WHEN THE SHEET STATES A PACK NUMBER for that video,
// which is the owner's own answer rather than anybody's reading of his copy. Every
// other video carries NO `packs` key at all, which is the shape the whole
// pipeline already treats as "nobody has said": build-luck.mjs gates its
// sentence on packsKnown and prints nothing without it, and the set and
// openings pages are all written as "show it if it is there". Absence costs
// nothing and renders nothing; a wrong number does not.
//
// WHEN THE FILLED SHEET ARRIVES this block should be deleted, not edited. Every
// row will carry a typed Packs figure and the guessing problem goes with it.
// 20 August 2026: THE SHEET NOW STATES A COUNT ON SOME ROWS, so there is a
// third case above the two this block was written for, and it goes FIRST.
//
// The owner asked for a column beside Sets & Packs saying how many packs of that set
// the video opened, blank meaning one, because his first Japanese row opened
// two packs of one set: tuX1t8p29Ik, Abyss Eye packs #9 and #10, one video.
// The Pack # rule below cannot express that. It publishes 1 for every row with
// a pack number and nothing at all for a row without one, and tuX1t8p29Ik has
// no Pack # precisely BECAUSE two numbers do not fit in that cell. So the video
// that motivated the whole column was the one video the old rule published
// nothing for.
//
// packsStated IS THE GUARD AND IT IS NOT DECORATION. import-sheet.mjs sets it
// where a person actually said how many, and the definition of "said" changed on
// 20 August 2026 -- so read the importer, not this paragraph, for the current
// rule. It is a flag from the importer rather than a test written here on the
// shape of the data, which is the part that has not changed and is the point.
//
// WHAT THIS COMMENT USED TO SAY, AND WHY IT IS WRONG NOW, because it named a
// video as proof and the video no longer behaves that way. It read: "It is
// deliberately NOT set where a cell names several sets and no counts, because
// summing that cell counts the packs the BOX HOLDS rather than the packs the
// VIDEO OPENED. M7NqqhR8V4M is the live example: its cell names the three packs
// inside a First Partner box, the video opens Box #6 and states Pack # 3, and an
// unguarded sum would publish 3."
//
// M7NqqhR8V4M now publishes 3, correctly. The owner was asked directly and answered:
// "First partners boxes do come with 3 overall packs, 1 Pack of first partners
// cards, and then two other sets come in each box so total of 3 packs per first
// partners box", and "I listed out all 3 packs in each of the first partner
// videos". The cell is a list of what he OPENED. The old reasoning was a
// plausible story about what a multi-set cell might mean, written as a
// statement about what this one did mean, and it was refusing his answer on
// exactly the rows it was built to protect.
//
// It is left here rather than deleted because a paragraph asserting the guard
// prevents the number the tree now publishes is the paragraph a future agent
// quotes as grounds to revert a correct figure. The ambiguity the importer still
// refuses is a count that does not line up one-per-set -- "3" against two sets --
// which is a different thing from the owner naming three sets.
//
// The Pack # rule is kept UNDERNEATH rather than replaced. It still covers the
// 100-odd rows where the owner has typed a pack number and not yet touched the new
// column, and where both speak they agree: a single-set cell with a blank count
// is one pack, which is what the Pack # rule already published.
let fromSheet = 0;
let stated = 0;
let dropped = 0;
for (const v of videos) {
  if (v.packsStated && v.packsOpened > 0) { v.packs = v.packsOpened; fromSheet++; continue; }
  if (v.packNumber) { v.packs = 1; stated++; continue; }
  if (v.packs != null) { delete v.packs; dropped++; }
}
console.log(
  `  packs: ${fromSheet} counted from Sets & Packs, ${stated} from a typed Pack #, ` +
    `${dropped} unconfirmed count(s) withheld until the sheet is filled in`
);

await mkdir(join(ROOT, "public/data"), { recursive: true });
// `channel` sits between the id and the sync date because it is a property of
// the channel rather than of this run. See the block beside channelStats above
// for why the three numbers are kept, why the view count is NOT the sum of the
// `views` fields in `videos`, and why `channel.readAt` is a separate date from
// `syncedAt`. THE KEY ORDER HERE AND IN --stats-only MUST MATCH.
await writeFile(
  join(ROOT, "public/data/videos.json"),
  JSON.stringify({ channelId: CHANNEL_ID, channel: channelStats, syncedAt: localDay(), videos }, null, 0) + "\n"
);
// CARRY `path` FORWARD ACROSS A SYNC, BECAUSE THE FIRST BUILD AFTER ONE IS
// OTHERWISE BROKEN AND ONLY THE FIRST.
//
// build-playlists.mjs adds a path to every playlist that gets a page, and
// build-set-pages.mjs reads it to link the "runs of this set" rows. This
// writer does not know about paths, so it replaced the file with 22 playlists
// that had none, and build-all runs build-set-pages 42 builders BEFORE
// build-playlists puts them back. Every run row on every set guide came out as
// href="/undefined".
//
// IT HEALS ITSELF ON THE NEXT BUILD, which is what makes it worth a comment
// rather than a one-line fix. Once build-playlists has run, the file has paths
// again and a second build-all is clean, so the failure only exists in builds
// that follow a sync -- exactly the builds nobody runs twice, and exactly the
// state a nightly refresh publishes from. check-build.py caught it as a broken
// link on public/sets/ascended-heroes.html, 20 August 2026.
//
// A path is DERIVED from the playlist title by build-playlists.mjs, so it is
// not this script's to compute: recomputing it here would be a second copy of a
// slug rule, which is how two builders come to disagree about a URL. Reading
// the previous value and handing it back keeps one author and closes the hole.
// A playlist YouTube has just added has no previous value and gets no path,
// which is correct -- it has no page yet either, and the reader below skips it.
//
// THE COVER IS CARRIED BACK FOR THE SAME REASON AND IT WAS NOT, so this sync
// silently un-designed /playlists.html. `cover` is STAMPED onto this file by
// sync-playlist-covers.mjs: the url, size and alt of a drawn panel showing the
// actual sealed product, an Ascended Heroes Elite Trainer Box with the set logo
// under it. This writer rebuilds every playlist record from YouTube's API
// response, which knows nothing about that key, so every run since 19 August
// dropped all 21 of them. build-proto.mjs falls back to the generic pack
// wrapper when a playlist has no cover, and that fallback is deliberate and
// quiet, so the grid went from 21 different products to 22 copies of the same
// Trubbish pack and NOTHING reported it. The owner spotted it on the page.
//
// The 42 image files were on disk the whole time. Only the pointer was lost,
// which is the worst shape of this bug: nothing 404s and nothing looks broken.
const hiddenIds = new Set(
  [...Object.entries(overrides), ...Object.entries(manual_)].filter(([, v]) => v && v.hide).map(([k]) => k),
);
const prevPlaylistPaths = new Map();
const prevPlaylistCovers = new Map();
try {
  const prev = JSON.parse(await readFile(join(ROOT, "public/data/playlists.json"), "utf8"));
  for (const p of prev.playlists || []) {
    if (p.id && p.path) prevPlaylistPaths.set(p.id, p.path);
    if (p.id && p.cover) prevPlaylistCovers.set(p.id, p.cover);
  }
} catch {}
await writeFile(
  join(ROOT, "public/data/playlists.json"),
  JSON.stringify(
    {
      syncedAt: localDay(),
      playlists: playlists.map((p) => {
        const out = { ...p };
        // A HIDDEN VIDEO LEAVES THE PLAYLISTS TOO. `hide` drops a rip from
        // videos.json, but YouTube's playlist still lists it, so its id stayed
        // in videoIds and in `count`: the duplicate of 25 September 2026 made
        // Hits Only read one more rip than the site has. Only ids with a page
        // are kept, and the count follows them.
        if (out.videoIds.some((id) => hiddenIds.has(id))) {
          out.videoIds = out.videoIds.filter((id) => !hiddenIds.has(id));
          out.count = out.videoIds.length;
        }
        if (prevPlaylistPaths.has(p.id)) out.path = prevPlaylistPaths.get(p.id);
        if (prevPlaylistCovers.has(p.id)) out.cover = prevPlaylistCovers.get(p.id);
        return out;
      }),
    },
    null,
    0
  ) + "\n"
);

const untaggedSet = videos.filter((v) => !v.sets.length).length;
const untaggedProduct = videos.filter((v) => !v.products.length).length;
console.log(`
Wrote data/videos.json     ${videos.length} videos
Wrote data/playlists.json  ${playlists.length} playlists

  vertical (Shorts): ${videos.filter((v) => v.vertical).length}
  no set tag:        ${untaggedSet}
  no product tag:    ${untaggedProduct}

Untagged videos still show up in the library, they just do not match a filter.
Fix any of them by adding an entry to data/overrides.json, for example:

  { "dQw4w9WgXcQ": { "sets": ["pitch-black"], "products": ["etb"] } }
`);

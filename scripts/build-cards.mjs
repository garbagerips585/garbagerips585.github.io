#!/usr/bin/env node
// Generate /cards.html, search across every card on the site.
//
//   node scripts/sync-cards.mjs   (first, writes the data)
//   node scripts/build-cards.mjs  (this)
//
// Reads TWO indexes, and the split is the point:
//   public/data/card-index.json      4,481 cards, 23 English sets, WITH prices
//   public/data/printings/*.json     39,707 printings, 370 sets, no prices
// The first drives the default view and the set filter. The second is what a
// typed query searches, so "Trubbish" returns 30 printings including the
// Japanese ones rather than the 4 we happen to sell. They join on
// name|set|number, which was measured to match all 4,481 priced cards, so an
// English card we rip keeps its price and its thumbnail.
//
// AND IT WRITES A THIRD, since 2 October 2026: public/data/card-numbers/, the
// same printings grouped by collector number, so "113/088" finds the card
// whose corner says 113/088. See the block above NUM_BUCKETS.
//
// SERVER RENDERED FIRST, SEARCH SECOND. The page ships with the 60 most
// valuable cards already in the HTML, so it is a real page to a crawler and to
// anyone with JS off, and so it has something to say before you type. The
// search itself is client side over a 47KB gzipped index, because GitHub Pages
// has no functions and a round trip per keystroke was never on the table.
//
// WHY NOT PAGINATE THE WHOLE INDEX INTO THE HTML. 4,481 rows is about 700KB of
// markup for a page where the median visitor looks at one card. The index is
// fetched once, on demand, and only when somebody actually types.

import { readFile, writeFile, mkdir, rm, access } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE } from "../shared/site.mjs";
import { priceNote, priceFooter, priceRead } from "../shared/card-prices.mjs";
// NEITHER packplayer.js NOR packs.css. Nothing on this page plays a rip where
// it sits, so both attach to nothing: ~11.9KB gzipped and 2 requests for a
// script that finds no tile and a stylesheet whose classes never appear.
// CHECKED BY DRIVING THE PAGE, not by grepping it: packplayer's entry point is
// a delegated click on an <a> to a rip that WRAPS an <img> or a .pack facade,
// which no scan for [data-vcar] or img[data-packsrc] can see. The three
// conditions a page must meet, and why the obvious scan gives the wrong answer,
// are in shared/chrome.mjs beside the two exports. READ THAT BEFORE ADDING A
// VIDEO TILE OR A CAROUSEL HERE: a tile added without putting packplayer.js
// back navigates instead of playing in place, which reads as a design choice
// rather than as a bug.
import {
  BAR, MENU, SPRITE, SKIP, footer, FONTS,
  STYLES_NO_PACKS_CSS as STYLES,
  APP_JS_NO_PACKPLAYER as APP_JS,
} from "../shared/chrome.mjs";
import { esc, longDate, moneyExact, rarityLabel, RARITY_WORDS, RARITY_ALIAS, imgDims, avifPicture, clipMeta, cardNumKey} from "../shared/format.mjs";
import { parseCardNumber, printedForm, numKey, CARD_NUMBER_SRC } from "../shared/card-number-query.mjs";
import { NORM_SRC, norm } from "../shared/search-text.mjs";
import { FUZZY_SRC, assertFuzzy } from "../shared/fuzzy-text.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const index = JSON.parse(await readFile(join(ROOT, "public/data/card-index.json"), "utf8"));
// The wider corpus the search falls through to. Read here so the page's own
// copy quotes the real number rather than a figure typed once and left to rot.
const printings = JSON.parse(await readFile(join(ROOT, "public/data/printings/manifest.json"), "utf8"));
const nAll = printings.total.toLocaleString("en-US");
const nSets = printings.sets.toLocaleString("en-US");
const { sets } = JSON.parse(await readFile(join(ROOT, "public/data/sets.json"), "utf8"));

const setName = index.sets || {};
// One prefix per set; the card's own number and the size complete the url. See
// sync-cards.mjs for why it is not stored per card.
const imgBase = index.imgBase || {};

/* -------------------------------------------- the card with no scan -------
 *
 * A PER SET PREFIX CANNOT KNOW THAT ONE CARD IN THE SET HAS NO PICTURE, and
 * that is the hole this closes. Everywhere else on the site a base that TCGdex
 * does not serve is dropped up front out of data/no-scan.json. card-index.json
 * stores a prefix per SET and the number per CARD, so there is no per card
 * image field for a sync to drop, and the url only exists once the two halves
 * are joined. One of the joins happens HERE and the other happens IN THE
 * READER'S BROWSER, which is why no build check could see it: the string
 * never appears in the built tree.
 *
 * Today that is exactly one card, Mew, Celebrations 25, a Secret Rare priced at
 * 61.30, which is a card people search for by name. Its base 404s and the
 * search rendered it with a live src and no onerror, so the row painted a
 * broken picture. Found by generating every url the browser would build from
 * card-index.json and fetching all 10,362 of them.
 *
 * SHIP NOTHING WHERE THERE IS NO PICTURE. The row keeps its name, its set, its
 * rarity and its price and simply has no thumbnail, which is what the rest of
 * the site already does and is why nothing here needs a placeholder.
 *
 * THE FACT IS SERIALISED INTO THE PAGE RATHER THAN WRITTEN BACK INTO
 * card-index.json, for the reason this file argues at length above RARITY_JS:
 * rewriting a sync's output from a page builder is undone by the next sync.
 * Both url constructors read the same set, so they cannot disagree.
 */
const noScanBases = new Set(
  JSON.parse(await readFile(join(ROOT, "data/no-scan.json"), "utf8")).bases || [],
);
const noScanKeys = [];
for (const r of index.cards || []) {
  const b = imgBase[r[1]];
  if (b && r[2] && noScanBases.has(`${b}/${r[2]}`)) noScanKeys.push(`${r[1]}/${r[2]}`);
}
const noScan = new Set(noScanKeys);
const thumb = (slug, n) =>
  imgBase[slug] && n && !noScan.has(`${slug}/${n}`) ? `${imgBase[slug]}/${n}/low.webp` : "";
const rows = index.cards || [];
const priced = rows.filter((r) => typeof r[4] === "number");
const top = priced.slice().sort((a, b) => b[4] - a[4]).slice(0, 60);

// EVERY PRINTING IN EXACTLY ONE BUCKET, AND THE BUCKETS HAVE TO ADD UP.
//
// The price note used to read "4,468 of 4,481 cards from the sets we rip have a
// price. The other 35,226 printings do not", which is two true numbers arranged
// into a false statement. 35,226 is 39,707 minus 4,481, so it is everything
// OUTSIDE our sets, not everything unpriced: the 13 cards inside our sets that
// carry no price were counted in neither half and simply vanished. A reader
// adding the page up got 39,694 against a total of 39,707 printed three times
// on the same page.
//
// The 13 are real and they are all English. TCGdex returns them with
// `pricing.tcgplayer: null` while carrying a Cardmarket price in euros for each
// one: Moltres and Zacian in Phantasmal Flames, Dudunsparce ex in Journey
// Together, Ledian, Grimmsnarl, Raging Bolt and Area Zero Underdepths in
// Stellar Crown, Hisuian Arcanine in Twilight Masquerade, Iron Treads,
// Dudunsparce, Drampa and Ancient Booster Energy Capsule in Temporal Forces,
// and Palafin in Obsidian Flames. So they are not a lookup miss on our side and
// they are not Japanese, which are the only two explanations the old sentence
// offered. They get their own clause.
const unpricedOurs = rows.length - priced.length;
const outside = printings.total - rows.length;
// The reason the other 35,226 have no price is NOT one reason. Roughly half are
// Japanese or Chinese, where there is no US market price to quote at all; the
// rest are English printings from the 347 sets we do not rip and therefore
// never priced. Counted here rather than asserted, because "most of them are
// Japanese" was the tempting phrasing and it is false.
let foreign = 0;
let shardRows = 0;
// Every distinct rarity string the page can ever show, from BOTH datasets. The
// server renders from card-index and the search renders from these shards, so
// the guard below has to see both or it only proves half the page.
const rarities = new Set();
// Every printing, kept for the number index below, which needs them grouped by
// collector number rather than by the first letter of the name.
const corpus = [];
for (const r of rows) if (r[3]) rarities.add(r[3]);
for (const [k] of Object.entries(printings.shards || {})) {
  const shard = JSON.parse(await readFile(join(ROOT, `public/data/printings/${k}.json`), "utf8"));
  shardRows += shard.length;
  for (const c of shard) {
    corpus.push(c);
    if (c.l && c.l !== "en") foreign += 1;
    if (c.r) rarities.add(c.r);
  }
}
const otherEnglish = outside - foreign;

/* PRICED SETS THE CORPUS DOES NOT HOLD YET. The all-sets name search reads only
   the printings shards, which come from TCGdex, so a set TCGdex has not
   published (Delta Reign, 7 November 2026) was findable only by picking it in
   the dropdown: "mega rayquaza" said "Nothing matched" over the most valuable
   card on the site (QA, 7 November 2026). The search now blends in these sets'
   rows from card-index.json, which is already in memory. Empty once TCGdex
   catches up, with no other edit. */
const corpusSetNames = new Set(corpus.map((c) => c.s));
const INDEX_ONLY = Object.keys(setName).filter((slug) => !corpusSetNames.has(setName[slug]));

/* AND THE NUMBER SEARCH HAS TO SEE THEM TOO (11 November 2026). The blend above
   reached the NAME search only. The number index further down was built from
   `corpus` alone, so in the newest set, the one people are opening this week,
   "raikou 136" answered "No card we hold is numbered 136 with those words
   beside it" and "136/103" answered "None is from a set we know prints 103",
   over Raikou ex 136/103 at the top of the Delta Reign guide.
   Fixed at the source rather than in the page: these are the same card-index
   rows, reshaped to the corpus row's fields, and they join `corpus` ONLY for
   the three loops that build the number index (the subset totals, the set
   facts and the buckets), through numCorpus. They are deliberately NOT pushed
   into `corpus` itself: shardRows, foreign and the count identity above
   describe the printings shards and must keep describing only them.
   No dex id (`d`) and no category: card-index.json carries neither. The rows
   need neither, because every one of them is in a set with a guide and links
   there. Empty once TCGdex catches up, with no other edit, exactly like the
   blend above. */
const indexOnlyRows = rows
  .filter((r) => INDEX_ONLY.includes(r[1]))
  .map((r) => ({ n: r[0], s: setName[r[1]], i: String(r[2]), r: r[3] || "", l: "en" }));
const numCorpus = indexOnlyRows.length ? corpus.concat(indexOnlyRows) : corpus;

// THE OLD CHECK HERE COULD NOT FAIL, AND IT READ AS THE MOST IMPORTANT ONE.
//
// It was `parts = priced + unpricedOurs + foreign + otherEnglish`, compared
// against `printings.total`, under a comment saying "a build that cannot make
// the parts equal the whole must not publish the whole. This is the check the
// old copy needed and did not have." Substitute the definitions above:
//
//   unpricedOurs  = rows.length - priced.length
//   outside       = printings.total - rows.length
//   otherEnglish  = outside - foreign
//   parts         = priced + (rows - priced) + foreign + (total - rows - foreign)
//                 = printings.total,  identically, for every possible input
//
// Both `priced` and `foreign` cancel out. It is an algebraic identity dressed as
// arithmetic, so `parts !== printings.total` was unreachable and the page's four
// bucket figures have never actually been verified against anything. A guard
// that cannot fire is worse than no guard: it is the reason nobody wrote a real
// one.
//
// The three things below CAN be false, and each one corresponds to a way the
// sentence on the page goes wrong:
//
//  1. The manifest's `total` is what the page prints as the size of the corpus,
//     three times. It is written by sync-all-printings.mjs and the shard files
//     are written in the same run, so a partial write leaves them disagreeing
//     and every derived figure is wrong by the difference.
//  2. `foreign` is counted from the shards while `outside` is arithmetic on the
//     manifest, so nothing stops foreign exceeding it. When it does,
//     `otherEnglish` goes NEGATIVE and the page prints a negative count of
//     English cards in plain prose.
//  3. Our own priced rows have to be a subset of the corpus. If card-index has
//     more rows than the printings corpus, `outside` is negative and the whole
//     paragraph inverts.
if (shardRows !== printings.total) {
  throw new Error(
    `printings manifest disagrees with its own shards: manifest.total is ${printings.total} but ` +
      `the ${Object.keys(printings.shards || {}).length} shard files hold ${shardRows} rows. ` +
      `cards.html prints manifest.total three times as the size of the corpus. ` +
      `Re-run node scripts/sync-all-printings.mjs.`
  );
}
if (rows.length > printings.total) {
  throw new Error(
    `card-index.json holds ${rows.length} cards, more than the ${printings.total} in the ` +
      `printings corpus that is supposed to contain them. Every "outside our sets" figure on ` +
      `cards.html is negative. One of the two files is from a different run.`
  );
}
// Kept only for the summary line at the bottom of this file. It is the identity
// described above, so it is a restatement of the four buckets and never a check;
// the three throws around it are the checks.
const parts = priced.length + unpricedOurs + foreign + otherEnglish;
if (foreign > outside) {
  throw new Error(
    `cards.html would print a negative count: ${foreign} non-English cards counted in the shards ` +
      `against only ${outside} cards outside our sets, so "other English" comes out at ` +
      `${otherEnglish}. Either the shards carry a language tag on cards inside our sets, or the ` +
      `manifest and the shards are from different runs.`
  );
}
const n = (v) => v.toLocaleString("en-US");

/* ------------------------------------------- search by card number --------
 *
 * ADDED 2 October 2026. The owner: "have the site match the cards exactly as
 * thats how people will look things up". Typing "113" or "113/088" for a
 * Perfect Order card answered "Nothing matched", because a query was only ever
 * compared with the card's NAME, inside the one shard its first letter picks.
 * A number does not pick a shard: #113 exists in 135 printings spread across
 * every letter, so the name shards cannot answer it without fetching all 5.9MB.
 *
 * SO THE SAME PRINTINGS ARE WRITTEN A SECOND TIME, GROUPED BY NUMBER, and that
 * is the whole cost. public/data/card-numbers/<n>.json holds every printing
 * whose number's digits leave remainder n when divided by NUM_BUCKETS, keyed
 * by cardNumKey, so one query fetches one bucket and reads one key. The rows
 * carry only what the result row renders (name, set, number, rarity, printed
 * name, the untranslated flag, language), with the set and rarity strings
 * stored once per bucket; no image url, because the search draws thumbnails
 * from card-index.json's per-set prefix and never from the corpus.
 *
 * DERIVED HERE AND NOT IN sync-all-printings.mjs, and that is the opposite of
 * the argument above RARITY_JS, so it needs saying. That argument is about a
 * page builder REWRITING a sync's output, which the next sync silently undoes.
 * This writes a NEW file from the shards on every build and rewrites nothing,
 * so a sync followed by build-all regenerates it and cannot strand it.
 *
 * THE SET FACTS COME FROM COMMITTED FILES ONLY: the printed total (the "088"
 * in 113/088) and the release date (newest sets first) for each set name in
 * the corpus. The corpus itself carries neither, and the TCGdex clone that
 * does lives in .cache/, which CI does not have, so reading it here would make
 * the nightly build and a local one write different files. Three sources, the
 * first to know a set wins:
 *   public/data/sets.json         the sets with guides, the freshest figures
 *   public/data/intl-guides.json  the 13 Japanese, Korean and Chinese guides,
 *                                 joined on their printed (native) set name
 *   public/data/expansions.json   174 English sets from api.pokemontcg.io,
 *                                 joined by name, or by data/ptcg-scans.json's
 *                                 corpus-name -> api id map where names differ
 * A set none of them knows is still searched in full; it just carries no date
 * (it sorts after the dated ones) and no total (a typed total cannot select
 * it, and its number is shown exactly as the feed holds it).
 *
 * SUBSET TOTALS ARE COUNTED, NOT LOOKED UP. "SV107/SV122", "GG44/GG70",
 * "TG05/TG30": the total after a prefixed number is the size of that subset,
 * which no file records, and is the highest number carrying that prefix in
 * that set. Promo sets take none, because a promo prints no total at all.
 */
const NUM_BUCKETS = 20;
const LANGS = ["en", "ja", "zh"];
const NUM_DIR = join(ROOT, "public/data/card-numbers");

const fold = (s) =>
  norm(String(s || "").replace(/^HS\s*[\u2014-]\s*/i, "")).replace(/\band\b/g, " ").replace(/\s+/g, " ").trim();
// Two corpus names no join can see: TCGdex's "Base Set" is api.pokemontcg.io's
// "Base", and the "HS" sets are prefixed there and bare here (fold handles those).
const FOLD_ALIAS = { "base set": "base" };

const expansions = JSON.parse(await readFile(join(ROOT, "public/data/expansions.json"), "utf8")).sets || [];
const intlGuides = JSON.parse(await readFile(join(ROOT, "public/data/intl-guides.json"), "utf8")).sets || {};
const ptcgIds = JSON.parse(await readFile(join(ROOT, "data/ptcg-scans.json"), "utf8")).sets || {};
const expByFold = new Map(expansions.map((x) => [fold(x.name), x]));
const expById = new Map(expansions.map((x) => [x.apiId, x]));
const guideByName = new Map(sets.map((x) => [x.name, x]));
const intlByNative = new Map(
  Object.values(intlGuides).filter((g) => g.native).map((g) => [g.native, g]),
);

// A set whose cards are reprints that keep the ORIGINAL card's number. TCGdex
// files Celebrations' Classic Collection as CC001 to CC025, and the cards
// themselves print "4/102" and "15/132", so a "CC004/CC025" would be a number
// no card carries. Searchable by CC004 all the same; just never completed.
const REPRINT_NUMBERS = new Set(["Celebrations Classic Collection"]);
// [released, printedTotal, promo, subsetTotals] per corpus set name.
const setMeta = {};
const subsetMax = new Map();
for (const c of numCorpus) {
  const m = /^([A-Za-z]+)(\d+)$/.exec(String(c.i));
  if (!m) continue;
  const k = `${c.s}\u0000${m[1].toUpperCase()}`;
  subsetMax.set(k, Math.max(subsetMax.get(k) || 0, Number(m[2])));
}
let metaFrom = { guide: 0, intl: 0, expansions: 0, none: 0 };
for (const name of [...new Set(numCorpus.map((c) => c.s))].sort()) {
  const g = guideByName.get(name);
  const ig = intlByNative.get(name);
  const f = fold(name);
  const ex = expByFold.get(FOLD_ALIAS[f] || f) || expById.get(ptcgIds[name]);
  const released = g?.released || ig?.released || ex?.released || "";
  const total = g?.printedTotal || ig?.cardCount?.official || ex?.printedTotal || 0;
  const promo = /promo|black star|プロモ/i.test(name) || ex?.promo === true ? 1 : 0;
  metaFrom[g ? "guide" : ig ? "intl" : ex ? "expansions" : "none"] += 1;
  const sub = {};
  if (!promo && !REPRINT_NUMBERS.has(name)) {
    for (const [k, v] of subsetMax) {
      const [s, pre] = k.split("\u0000");
      if (s === name) sub[pre] = v;
    }
  }
  if (!released && !total && !Object.keys(sub).length) continue;
  setMeta[name] = [released, total, promo, Object.keys(sub).length ? sub : 0];
}

// THE BROWSER'S KEY HAS TO BE THE BUILD'S KEY, row by row. numKey() is what
// the page computes from a typed number and cardNumKey() is what groups the
// rows here; if they ever disagree on one number, that card is unfindable by
// it and nothing looks wrong. parseCardNumber is checked the same way on every
// number it can parse, because that is the path a typed query takes.
let keyChecked = 0;
for (const c of numCorpus) {
  const want = cardNumKey(c.i);
  if (numKey(c.i) !== want) {
    throw new Error(`numKey("${c.i}") is "${numKey(c.i)}" but cardNumKey gives "${want}" (${c.n}, ${c.s})`);
  }
  const p = parseCardNumber(String(c.i));
  if (p && p.text === "" && p.key !== want) {
    throw new Error(`a reader typing "${c.i}" gets key "${p.key}" but ${c.n} (${c.s}) is filed under "${want}"`);
  }
  keyChecked += 1;
}

/* A ROW WITH NO SET GUIDE LINKS TO ITS POKEMON INSTEAD (11 November 2026).
 *
 * Measured before this: "umbreon vmax" returned 4 rows and none was a link;
 * "charizard" returned 134 and 12 were. A card from a set we do not rip rendered
 * as plain text, a dead end, while /pokemon/umbreon.html, which lists every one
 * of those printings with a picture, sat one click away and unoffered.
 *
 * THE JOIN IS THE ONE build-pokemon.mjs ALREADY USES, NOT A SECOND MATCHER.
 * Every Pokemon row in the printings shards carries `d`, the National Pokedex
 * number sync-all-printings.mjs resolved for it, and build-pokemon.mjs files a
 * printing under a species by exactly that field (`printings.get(c.d)`). The
 * slug for a number comes from data/pokedex.json, which is where
 * build-pokemon.mjs takes its file names from too, so nothing here parses a
 * card name. `c.c` is the category: a Trainer or an Energy gets 0 and stays
 * plain text.
 *
 * NEVER A LINK TO A PAGE THAT IS NOT THERE. This builder runs BEFORE
 * build-pokemon.mjs, so on a tree that already has public/pokemon/ each slug
 * is checked against the file and dropped if it is missing. On a fresh clone
 * the directory does not exist yet and the list is trusted as written, which
 * is safe because build-pokemon.mjs writes one page per pokedex.json entry;
 * check-build.py's link check does not see these urls (they are assembled in
 * the browser), which is why the test is made here.
 */
const dexOf = (c) => (c.c === "Pokemon" && Number.isInteger(c.d) && c.d > 0 ? c.d : 0);
const POKEDEX = JSON.parse(await readFile(join(ROOT, "data/pokedex.json"), "utf8")).pokemon || [];
const exists = (p) => access(p).then(() => true, () => false);
const pokemonDirBuilt = await exists(join(ROOT, "public/pokemon/index.html"));
const SPECIES = [];
let speciesDropped = 0;
for (const p of POKEDEX) {
  let slug = p.slug || "";
  if (slug && pokemonDirBuilt && !(await exists(join(ROOT, "public/pokemon", `${slug}.html`)))) {
    slug = "";
    speciesDropped += 1;
  }
  SPECIES[p.id] = slug;
}
for (let k = 0; k < SPECIES.length; k++) SPECIES[k] ||= "";

const buckets = Array.from({ length: NUM_BUCKETS }, () => ({ s: [], r: [], k: {} }));
const sIdx = buckets.map(() => new Map());
const rIdx = buckets.map(() => new Map());
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
let numRows = 0;
for (const c of [...numCorpus].sort((a, b) => cmp(cardNumKey(a.i), cardNumKey(b.i)) || cmp(a.s, b.s) || cmp(a.n, b.n) || cmp(String(a.i), String(b.i)))) {
  const key = cardNumKey(c.i);
  const run = /(\d+)\D*$/.exec(key);
  // "LIG", "ONE", "!": a handful of Energy numbered with no digit at all. No
  // typed number can reach them, and the name search still does.
  if (!run) continue;
  const b = Number(run[1]) % NUM_BUCKETS;
  const B = buckets[b];
  if (!sIdx[b].has(c.s)) { sIdx[b].set(c.s, B.s.length); B.s.push(c.s); }
  if (!rIdx[b].has(c.r || "")) { rIdx[b].set(c.r || "", B.r.length); B.r.push(c.r || ""); }
  const li = LANGS.indexOf(c.l);
  if (li < 0) throw new Error(`card-numbers: unknown language "${c.l}" on ${c.n} (${c.s}); add it to LANGS here and in the page`);
  // Trailing defaults are dropped: an English Trainer with no printed name is
  // [name, set, number, rarity] and the page reads the missing tail as 0.
  // FIELD 4 IS THE POKEDEX NUMBER, added 11 November 2026 so a row from a set
  // with no guide can link to its /pokemon/ page (see SPECIES below). It sits
  // BEFORE the printed name rather than at the end because nearly every row is
  // an English Pokemon: there it costs the digits and one comma, where a
  // trailing field would also un-trim three zeros on 30,000 rows. 0 for a
  // Trainer or an Energy, which have no species page to go to.
  const row = [c.n, sIdx[b].get(c.s), String(c.i), rIdx[b].get(c.r || ""), dexOf(c), c.p || 0, c.u ? 1 : 0, li];
  while (row.length > 4 && !row[row.length - 1]) row.pop();
  (B.k[key] ||= []).push(row);
  numRows += 1;
}
await rm(NUM_DIR, { recursive: true, force: true });
await mkdir(NUM_DIR, { recursive: true });
let numBytes = 0;
for (let b = 0; b < NUM_BUCKETS; b++) {
  const body = JSON.stringify(buckets[b]);
  numBytes += body.length;
  await writeFile(join(NUM_DIR, `${b}.json`), body);
}
// `species` rides in this file rather than in one of its own: the page already
// fetches it beside card-index.json, and 1,025 slugs is about 5KB gzipped.
const metaBody = JSON.stringify({ buckets: NUM_BUCKETS, sets: setMeta, species: SPECIES });
await writeFile(join(NUM_DIR, "sets.json"), metaBody);
numBytes += metaBody.length;

// THE BUG THIS BUILDER SHIPPED FOR FOUR DAYS, as a check: every set that reaches
// the name search through INDEX_ONLY must be in the number index with its
// printed total, or its cards cannot be found by the number on their corner.
for (const slug of INDEX_ONLY) {
  const name = setName[slug];
  const g = guideByName.get(name);
  if (g?.printedTotal && (setMeta[name] || [])[1] !== g.printedTotal) {
    throw new Error(`card-numbers: ${name} prints ${g.printedTotal} in sets.json but the number index holds ${(setMeta[name] || [])[1]}`);
  }
  const one = rows.find((r) => r[1] === slug && /\d/.test(String(r[2])));
  if (one) {
    const key = cardNumKey(one[2]);
    const b = Number(/(\d+)\D*$/.exec(key)[1]) % NUM_BUCKETS;
    const B = buckets[b];
    if (!(B.k[key] || []).some((x) => x[0] === one[0] && B.s[x[1]] === name)) {
      throw new Error(`card-numbers: ${one[0]} (${name} ${one[2]}) is in card-index.json but not in the number index`);
    }
  }
}
// The typo matcher ships as source too.
assertFuzzy();

// The two number functions ship as source, like rarityLabel. Prove the
// shipped copies behave like the imported ones on the forms the owner's
// readers type, so a closure dependency added later fails the build.
const shippedNum = new Function(`${CARD_NUMBER_SRC}\n return { parseCardNumber, printedForm, numKey };`)();
for (const q of ["113", "113/088", "#113", "018/072", "18/72", "SV107", "SV107/SV122", "GG44/GG70", "TG05", "perfect order 113", "pikachu 25", "4/102", "79a", "pikachu"]) {
  if (JSON.stringify(shippedNum.parseCardNumber(q)) !== JSON.stringify(parseCardNumber(q))) {
    throw new Error(`the parseCardNumber serialized into cards.html disagrees with the module on "${q}"`);
  }
}
for (const [name, m] of Object.entries(setMeta)) {
  if (shippedNum.printedForm("113", m) !== printedForm("113", m)) {
    throw new Error(`the printedForm serialized into cards.html disagrees with the module for ${name}`);
  }
}
// What the server rendered rows print, from the same table the browser reads.
const shownNo = (slug, num) => printedForm(num, setMeta[setName[slug]]);

// TWO DATASETS, TWO DATES. The count comes from the printings corpus and the
// prices come from the card index, and they are not read on the same day. This
// used to date the whole sentence with index.checked, which put the price date
// against the printings figure. Date the page by the later of the two, and let
// the price note below carry the price date, which is the one a reader is
// actually judging a number against.
const newest = [index.checked, printings.checked].filter(Boolean).sort().pop();
// AND IT NAMED THE WRONG FEED UNTIL 19 AUGUST 2026. This sentence said
// "TCGplayer market price" while the price note twelve inches down the same
// page said "pricecharting.com's price guide value for an ungraded copy", which
// is what the numbers actually are. That is the ten-chances-to-miss-one failure
// shared/card-prices.mjs was written for, and it landed in the worst place it
// could: the meta and og descriptions are the copy Google shows, so the wrong
// source was the version most people read. The source name comes from the same
// default that module uses rather than being typed twice.
const priceSourceName = index.priceSource || "TCGplayer market price";
const desc =
  `Search ${printings.total.toLocaleString("en-US")} Pokemon card printings across ${printings.sets} sets by name or card number, ` +
  `with rarity and the current ${priceSourceName} for an ungraded copy. ` +
  `Updated ${longDate(newest) || newest}.`;

// DESKTOP LAYOUT, and it lives here rather than in assets-source/ui.css on
// purpose: it is the only page that wants these rules, and ui.css is already
// render blocking on 426 pages.
//
// WHAT WAS WRONG, MEASURED. .cq-list is one column at every width. A result row
// is a 60px thumbnail, a name, a set label and a price, and nothing else, so at
// 1440 each row was 1,392px wide with roughly 900px of empty band between the
// name and the price, 48 of them stacked, and the page ran 8,293px. That is the
// phone layout served unchanged to a desktop: correct at 390, absurd at 1440.
//
// EVERY RULE IS min-width ONLY, so a phone and a tablet render exactly what
// they rendered before. 1080 is the first width where two rows fit without the
// name and price colliding (a row needs ~440px before the name starts to wrap),
// and 1600 is where three do.
//
// The reading order is still the DOM order: a CSS grid fills row by row, so a
// list sorted by price descending still reads left to right, top to bottom.
//
// The search form is capped in the same block. It is `1fr 260px`, so at 1440
// the input was 1,130px wide and the set picker sat 1,160px away from the thing
// it filters. Nothing is gained by a search box wider than the query anybody
// types into it.
const DESKTOP_CSS = `<style>
/* TWO COLUMNS FROM 700, WHICH IS WHERE A TABLET STARTS. Until 20 August 2026
   the first column rule here was the 1080 one below, so everything under it got
   ONE column: an iPad in portrait is 768 CSS px and was showing sixty 720px-wide
   rows, each holding a card name, a set, a rarity and a price, about seventy
   characters in total. That is a phone layout at double width and nothing else.
   700 is measured rather than picked: the wrap is 660px inside a 700px viewport,
   which is two 329px rows and the 2px gap, and at 390 the wrap is 350px where
   one column is still the only fit.
   THIS ALSO MOVES 1024, ON PURPOSE. An iPad in landscape was the same single
   column at 976px wide, and the 1080 rule right below already says two columns
   is right for these rows, so the old behaviour was a cliff between 1024 and
   1080 rather than a decision. The 1080 rule is now redundant and is kept
   because it is the one that carries the .cardsearch cap with it.
   NOT auto-fit: only floors between 325 and 329px give two columns at BOTH the
   660px wrap of a 700 window and the 976px wrap of a 1024 one, and a rule that
   survives on a four-pixel window is not a rule, it is a coincidence waiting
   for the next gutter change. The 1600 rule below still takes it to three. */
@media(min-width:700px){
  .cq-list{grid-template-columns:repeat(2,minmax(0,1fr));gap:2px}
}
@media(min-width:1080px){
  .cq-list{grid-template-columns:repeat(2,minmax(0,1fr));gap:2px}
  .cardsearch{max-width:860px}
}
@media(min-width:1600px){
  .cq-list{grid-template-columns:repeat(3,minmax(0,1fr))}
}
/* THE STATUS LINE AS A SENTENCE. .cq-status is 11px uppercase mono, right for
   "134 MATCHES" and wrong for a line quoting the reader: uppercased,
   "charzard" is no longer what they typed. The script adds cq-plain when the
   line names a corrected spelling and removes it otherwise. --ink on --page
   is the body text pair. Same rule, same reason, as sq-plain on /search.html. */
.cq-status.cq-plain{font:400 var(--t-sm)/1.5 var(--body);letter-spacing:0;text-transform:none;color:var(--ink)}
</style>`;

const ld = [
  {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: SITE + "/" },
      { "@type": "ListItem", position: 2, name: "Card search" },
    ],
  },
];
// NO ItemList FOR THE TOP 20, and do not add one back without a target.
// It used to ship one, with a `name` and a `position` on every entry and
// nothing else. A ListItem with no `url` and no `item` names a thing that
// cannot be reached, so Google drops the whole block: it was twenty lines of
// markup doing nothing. The honest fix is a per-card page to point at, and
// this site does not have one. The visible row links to the card's SET page,
// which is a page about two hundred other cards as well, and several of the
// twenty share a set, so half the list would resolve to the same URL. That is
// a worse claim than making none.

// ONE RARITY MAPPING, SERIALISED INTO THE PAGE, NOT TWO COPIES OF IT.
//
// TCGdex is mixed case at source inside a single file, so the two halves of
// this page disagreed with each other: the 60 server rendered rows showed
// "Special illustration rare" next to "Mega Hyper Rare", and the moment you
// typed anything the client rendered rows showed the same mixture again. Title
// casing only the server half would have made the disagreement WORSE, because
// the page would then change its own casing as soon as somebody searched.
//
// The two other routes and why they lose:
//   - Normalise the JSON. The browser fetches /data/card-index.json and
//     /data/printings/*.json directly at runtime, and those files are written
//     by sync-cards.mjs and sync-all-printings.mjs and read by four other
//     builders. Rewriting them from a page builder means a page builder owning
//     another script's output, and the next sync run silently undoes it.
//   - Hand write the mapping in the inline script. That is the drift this
//     whole file already warns about above `money()`.
//
// So the function itself is serialised. `rarityLabel.toString()` ships the one
// definition in shared/format.mjs, and its free variables are RARITY_WORDS and
// RARITY_ALIAS, which are serialised next to it. There is no second copy to
// keep in step, and the assertion below proves the shipped copy still behaves
// like the imported one against every rarity string in both datasets, so a
// future edit that adds a closure dependency fails the build instead of quietly
// breaking the search.
//
// RARITY_ALIAS ARRIVED SECOND AND IS WHY THAT ASSERTION EARNS ITS KEEP. Adding
// a whole-string alias map to rarityLabel without adding it here would have
// left the shipped copy throwing a ReferenceError on the first keystroke: the
// server rendered rows would read "Holo Rare V" and the search would render
// nothing at all.
const RARITY_JS =
  `var RARITY_WORDS=${JSON.stringify(RARITY_WORDS)};\n  ` +
  `var RARITY_ALIAS=${JSON.stringify(RARITY_ALIAS)};\n  ` +
  rarityLabel.toString().replace(/\n/g, "\n  ");

const shippedRarityLabel = new Function(`${RARITY_JS}\n  return rarityLabel;`)();
for (const r of rarities) {
  if (shippedRarityLabel(r) !== rarityLabel(r)) {
    throw new Error(
      `the rarityLabel serialised into cards.html no longer matches shared/format.mjs: ` +
        `"${r}" renders as "${shippedRarityLabel(r)}" in the browser and "${rarityLabel(r)}" in the build`,
    );
  }
}

/* ---------------------------------------------- the 60 thumbnails ---------
 *
 * MEASURED 16 August 2026, 390x844 DPR2, gzipped text, cache off: 367.1KB on
 * load and 1,251.0KB fully scrolled, of which 1,127.6KB is card art. That made
 * this the heaviest page on the site to read all the way down. The shape is the
 * opposite of /wanted.html's: `loading="lazy"` works properly here, 46 of the
 * 60 rows are genuinely deferred, so the on-load figure is fine and the
 * scrolled one is the problem. QUOTE THE PAIR OR QUOTE NEITHER.
 *
 * .cq-img IS 60px WIDE AT EVERY VIEWPORT FROM 320 TO 1920, driven with CDP and
 * checked at 18 of them; ui.css pins it at `width:60px;height:82.5px`. So a
 * phone needs 120 device pixels at DPR2 and 180 at DPR3, and each of these rows
 * was fetching TCGdex's 245w file, an oversample of 4.2x in area, sixty times.
 *
 * THE HOST WAS FINE AND SO WAS THE FORMAT. All 60 are TCGdex and all 60 already
 * take the AVIF through avifPicture; the largest is 33KB. There is simply no
 * rendition between 245w and nothing, so sync-card-thumbs.mjs mirrors 120w and
 * 180w of them, the same trick it already plays for /grading.html's 32px boxes
 * at BOX=72. Its header carries the encode measurements.
 *
 * ONLY THE SERVER RENDERED ROWS. The search below renders from a 39,707 row
 * corpus and keeps hotlinking low.webp, because mirroring the whole corpus is
 * four thousand cards times four files and the search is an interaction rather
 * than a page load. Nothing looks worse for it: the remote 245w file is SHARPER
 * than the mirror, not softer, so a reader who types sees the same picture or a
 * better one.
 *
 * `sizes` IS A FLAT 60px AND THAT IS NOT A SHORTCUT, it is the measurement
 * above. Without it the browser assumes 100vw, asks for 780 device pixels and
 * takes the largest candidate on the list, which would make the mirror worse
 * than useless. See build-wanted.mjs for the same trap costing 40 files there.
 */
const REND = JSON.parse(await readFile(join(ROOT, "data/card-thumbs.json"), "utf8")).renditions?.cards || {
  widths: [],
  dir: "/assets/cards/",
  cards: {},
};
const CQ_SIZES = "60px";

/**
 * The thumbnail for one row: the mirrored 120w and 180w files if we hold them,
 * with TCGdex's own 245w kept as the top rung so nothing is ever upscaled, and
 * a bare hotlink if we do not. A card can be missing because the price table
 * moved it into the top 60 after the last sync, and then this row looks exactly
 * as it did before any of this existed.
 */
/*
 * `eager` IS THE TWO ROWS IN THE FIRST SCREEN. Measured over CDP at 390x844
 * DPR 2, reading each img's own border box at scroll 0: rows one and two sit at
 * y=661 and y=768, inside the 844px viewport, and row three does not. Those two
 * were being fetched at first paint regardless, because `loading="lazy"` is a
 * vertical heuristic and they are not below the fold; the attribute only cost
 * them the preload scanner. The other 58 keep it, which is the whole point of
 * the paragraph above: this page's problem is the scrolled figure, not the
 * on-load one, and nothing here moves a byte onto the load path.
 */
const cqImg = (src, eager = false) => {
  const LAZY = eager ? "" : ' loading="lazy"';
  const base = src.replace(/\/low\.webp$/, "");
  const m = REND.cards?.[base];
  if (!m || !/^https:\/\/assets\.tcgdex\.net\//.test(src)) {
    return avifPicture(
      `<img class="cq-img" src="${esc(src)}" onerror="this.remove()" alt=""${LAZY}${imgDims(src)}>`
    );
  }
  const set = (ext) =>
    [...REND.widths.map((w) => `${REND.dir}${m.stem}-${w}.${ext} ${w}w`), `${base}/low.${ext} 245w`].join(", ");
  return (
    `<picture><source type="image/avif" srcset="${esc(set("avif"))}" sizes="${CQ_SIZES}">` +
    `<img class="cq-img" src="${esc(src)}" srcset="${esc(set("webp"))}" sizes="${CQ_SIZES}"` +
    ` onerror="this.remove()" alt=""${LAZY}${imgDims(src)}></picture>`
  );
};

// One row per line at 390, two of them inside an 844px viewport.
const EAGER_ROWS = 2;
const row = (r, i) => {
  const [name, slug, n, rarity, price] = r;
  const src = thumb(slug, n);
  return `<li class="cq${src ? " has-thumb" : ""}">
        ${src ? cqImg(src, i < EAGER_ROWS) : ""}
        <a class="cq-name" href="/sets/${esc(slug)}.html">${esc(name)}</a>
        <span class="cq-set">${esc(setName[slug] || slug)} &bull; ${esc(shownNo(slug, n || ""))}</span>
        ${rarity ? `<span class="cq-rr">${esc(rarityLabel(rarity))}</span>` : ""}
        ${typeof price === "number" ? `<span class="cq-pr">${moneyExact(price)}</span>` : ""}
      </li>`;
};

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Pokemon Card Search: Every Printing of Every Card</title>
<meta name="description" content="${esc(clipMeta(desc))}">
<link rel="canonical" href="${SITE}/cards.html">
<meta property="og:title" content="Search every Pokemon card we cover">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${SITE}/cards.html">
<meta property="og:site_name" content="Garbage Rips 585">
<meta property="og:image" content="${SITE}/assets/og-cards.jpg?v=2">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${SITE}/assets/og-cards.jpg?v=2">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#192D22">
${FONTS}
${STYLES}
${DESKTOP_CSS}
${ld.map((o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`).join("\n")}
</head>
<body>
${SPRITE}
${SKIP}
${BAR}
${MENU}
<main id="main" tabindex="-1">

<header class="set-hero">
  <div class="wrap">
    <span class="kicker">Pokemon TCG &bull; Card Pokedex</span>
    <h1>Card <span class="hl">search</span></h1>
    <p class="lede" style="max-width:36em">Every printing we could source, ${nAll} of them across ${nSets} sets,
      English, Japanese and Chinese alike. Type a Pokemon name and you get all of them, not just the English ones,
      or type the number off the card's corner, like 113/088 or TG05.
      The ${n(priced.length)} from the sets we rip that have a US market price also carry what they are going for.</p>
  </div>
</header>

<section class="tight">
  <div class="wrap">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / Card search</nav>

    <form class="cardsearch" role="search" onsubmit="return false">
      <label class="sr-only" for="cq">Search cards by name or card number</label>
      <input id="cq" type="search" placeholder="Umbreon, Charizard, 113/088..." autocomplete="off" enterkeyhint="search">
      <select id="cset" aria-label="Limit to one set">
        <option value="">Every set</option>
        ${sets
          .filter((s) => setName[s.id])
          .map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`)
          .join("\n        ")}
      </select>
    </form>
    <p class="cq-status" id="cqStatus" aria-live="polite"></p>

    <ol class="cq-list" id="cqList">
      ${top.map((r, k) => row(r, k)).join("\n      ")}
    </ol>
    <p class="cq-head" id="cqHead">The 60 most valuable cards across every set we rip. Type above to search all ${nAll} printings.</p>

    <p class="price-note">${esc(priceNote(index))}
      Where a card comes as a normal, holo and reverse holo at different prices, the figure is the priciest of them.
      ${/* THE GAP CLOSED AND THE SENTENCE ABOUT IT DID NOT. PriceCharting took
            this from a shortfall to 5,181 of 5,181, and the clause explaining
            the shortfall stayed behind, so the page read "0 do not, and they
            are English: TCGdex lists them with no TCGplayer entry at all" and
            then explained at length why an empty set of cards shows no price.
            It is written as a branch rather than deleted because the shortfall
            can come back on any sync, and the reason it gives is the site's
            actual policy on euro prices, which is worth keeping the moment
            there is a card it applies to. */ ""}${
        unpricedOurs
          ? `${n(priced.length)} of the ${n(rows.length)} cards from the sets we rip have a price.
      ${n(unpricedOurs)} do not, and they are English: TCGdex lists them with no TCGplayer entry at all, so they
      show nothing rather than a euro price converted into a guess.`
          : `Every one of the ${n(rows.length)} cards from the sets we rip has a price.`
      } The remaining ${n(outside)} printings sit
      outside the ${Object.keys(setName).length} sets we price. ${n(foreign)} of those are Japanese or Chinese, which have no US market
      price to quote in the first place, and ${n(otherEnglish)} are English cards from sets we do not rip. Where a Japanese
      card could not be matched to a Pokedex number we show the name as printed and say so, because we do not
      invent translations.
      Singles move fast, so treat these as a ballpark and not a quote. We do not sell cards.</p>

    ${/* THE INDEX BEHIND THIS BOX HOLDS POKEMON TCG CARDS AND NOTHING ELSE, and
          the paragraph above already spends six sentences on which cards are and
          are not in it. This is the one category that is missing for a different
          reason: a Topps card is not a Pokemon TCG card at all, so it will never
          be in this index however many sets get added, and somebody who types
          "Charizard" while holding one gets a page of results none of which is
          the thing in their hand. Nothing else on this page tells them why. */ ""}
    <p class="price-note"><b>Searching for a card that is not here at all?</b> Topps printed its own Pokemon
      cards from 1999 to 2004, trading cards rather than game cards, and they are in no set this box searches
      because they are not Pokemon TCG cards. <a href="/topps.html">What they are and how to spot one</a>, and
      <a href="/topps-card-values.html">the standout cards, set by set</a>.</p>
  </div>
</section>

</main>
${footer(priceFooter("Fan made, not official."))}
<script>
(function(){
  var input=document.getElementById('cq'), sel=document.getElementById('cset');
  var list=document.getElementById('cqList'), status=document.getElementById('cqStatus');
  var head=document.getElementById('cqHead');
  var DATA=null, LOADING=false, WAITING=[], MAX=200;
  var INDEX_ONLY=${JSON.stringify(INDEX_ONLY)};
  var initial=list.innerHTML;

  // The browser cannot import shared/format.mjs, so this is the one copy of
  // moneyExact that has to be duplicated. Keep the two in step.
  function money(n){
    return typeof n==='number' ? '$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}) : '';
  }
  // NOT hand written: the next few lines are shared/format.mjs's rarityLabel and
  // the two maps it closes over, serialised in by build-cards.mjs so the search
  // renders rarities with exactly the names and casing the server rendered them
  // in. Edit shared/format.mjs.
  ${RARITY_JS}
  // Cards in our own sets that TCGdex serves no picture for, as slug/number.
  // Derived from data/no-scan.json at build time, never hand written.
  var NOSCAN=${JSON.stringify(Object.fromEntries(noScanKeys.map((k) => [k, 1])))};
  function esc(s){ return String(s).replace(/[&<>"]/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]; }); }

  // NOT hand written either: shared/card-number-query.mjs's parser, key and
  // printed form, and shared/search-text.mjs's norm(), serialized in by
  // build-cards.mjs, which checks the shipped copies against the modules.
  ${CARD_NUMBER_SRC}
  ${NORM_SRC}
  // The typo matcher, from shared/fuzzy-text.mjs. Read the rules there.
  ${FUZZY_SRC}
  // norm() remembers its answers: the name match below folds every row of a
  // shard on every keystroke, and the rows do not change between keystrokes.
  var normRaw=norm, NORMED=new Map();
  norm=function(str){
    var k=String(str==null?'':str), v=NORMED.get(k);
    if(v===undefined){ v=normRaw(k); NORMED.set(k,v); }
    return v;
  };
  // Pokedex number -> the slug of its /pokemon/ page, '' where there is none.
  // From /data/card-numbers/sets.json; see SPECIES in build-cards.mjs.
  var SPECIES=[];
  // [released, printedTotal, promo, subsetTotals] per set name, from
  // /data/card-numbers/sets.json. Loaded beside card-index.json; empty if it
  // fails, which only costs the "/088" on each row and the newest-first order.
  var SETMETA={};
  var NUM_BUCKETS=${NUM_BUCKETS}, LANGS=${JSON.stringify(LANGS)};

  ${/* EVERY WRITE TO THE STATUS LINE GOES THROUGH HERE, AND IT IS A LIVE
        REGION, WHICH IS THE WHOLE REASON. Measured typing "charizard" at
        110ms a key: 9 keystrokes mutated this aria-live="polite" paragraph
        TEN times, and the LAST FOUR wrote the identical string, "134
        matches", because the shard is loaded by the fourth letter and every
        later letter narrows nothing. A polite region re-announces on every
        mutation, so one search read out ten counts, the last four of them
        the same sentence four times over.

        THIS IS THE packplayer.js syncCarousel BUG, SECOND SIGHTING. The note
        there says it in one line: assigning textContent replaces the node
        even when the value is identical. That fix never travelled, so it is
        written here as a helper rather than as a rule somebody has to
        remember at four call sites.

        BOTH HALVES ARE LOAD BEARING AND THEY FIX DIFFERENT THINGS.
        - The IDENTICAL-VALUE GUARD kills the re-announcement of a count that
          did not change. It cannot fix the other nine, because "2,435
          matches" and "781 matches" ARE different strings.
        - The DEBOUNCE is what collapses a burst of real, different counts
          into the one that was true when the typist stopped. 400ms is chosen
          against the 50ms the RESULTS are debounced by below: the list still
          repaints on the measured 50ms cadence, so nothing about the sighted
          page gets slower, and only the sentence that gets SPOKEN waits for
          the typing to stop. Do not merge the two timers.

        stPending rather than the element's own textContent is what the guard
        compares, so a value superseded before it was ever painted is dropped
        rather than queued, and the second test inside the timer makes sure a
        value already on screen is never rewritten with itself. */ ""}
  var stTimer=null, stPending='';
  function setStatus(s, plain){
    if(s===stPending) return;
    stPending=s;
    clearTimeout(stTimer);
    stTimer=setTimeout(function(){
      // The class changes in the same tick as the words it styles.
      if(plain) status.classList.add('cq-plain'); else status.classList.remove('cq-plain');
      if(status.textContent!==s) status.textContent=s;
    },400);
  }

  /* ONE WRONG LETTER USED TO BE "Nothing matched" (11 November 2026).
     "charzard" found nothing over 134 Charizards. When a search comes back
     empty, each word that is in no card name we know is swapped for the
     nearest word that is, by the rules in shared/fuzzy-text.mjs, and the
     search runs once more with the status line saying what was searched
     instead. Only ever after the query as typed found nothing, and only once
     per query: FIX remembers the typed text it was worked out for, so a
     correction that also finds nothing ends at "Nothing matched" rather than
     looping.

     THE WORDS IT CAN CORRECT TO: every species (the slugs in SPECIES), every
     card and set name in the priced index, every set name in SETMETA, and
     the names in whichever printings shards have been fetched so far, which
     always includes the one the typed first letter picked. So "gust of wnid"
     is corrected from the "g" shard it has just searched.

     A word is left alone when any known word CONTAINS it, because this search
     matches on parts of names and "char" is a search, not a typo. Numbers are
     never touched ("136/103" stays whole: the query is split on spaces, not
     folded, so the slash survives into the number reader). */
  var VOCAB=new Map(), VOCAB_SRC={}, FIX={from:null, to:''}, fixT=null;
  function vocab(){
    var i, k;
    if(!VOCAB_SRC.species && SPECIES.length){
      VOCAB_SRC.species=1;
      for(i=0;i<SPECIES.length;i++) if(SPECIES[i]) vocabAdd(VOCAB, norm(SPECIES[i]));
    }
    if(!VOCAB_SRC.index){
      VOCAB_SRC.index=1;
      for(i=0;i<DATA.cards.length;i++) vocabAdd(VOCAB, norm(DATA.cards[i][0]));
      for(k in DATA.sets) vocabAdd(VOCAB, norm(DATA.sets[k]));
      for(k in SETMETA) vocabAdd(VOCAB, norm(k));
    }
    for(k in SHARD){
      if(VOCAB_SRC['shard '+k]) continue;
      VOCAB_SRC['shard '+k]=1;
      for(i=0;i<SHARD[k].length;i++) vocabAdd(VOCAB, norm(SHARD[k][i].n));
    }
    return VOCAB;
  }
  function fixQuery(q){
    var v=vocab(), parts=q.split(' '), changed=false, i, w, known, alts;
    for(i=0;i<parts.length;i++){
      w=norm(parts[i]);
      if(!fuzzyBudget(w)) continue;
      known=false;
      v.forEach(function(f,t){ if(!known && t.indexOf(w)!==-1) known=true; });
      if(known) continue;
      alts=fuzzyAlts(w, v, 1);
      if(alts.length){ parts[i]=alts[0].w; changed=true; }
    }
    return changed ? parts.join(' ') : '';
  }
  function typedQuery(){ return input.value.trim().toLowerCase(); }
  // The query run() searches: the corrected one, while the box still holds
  // the text it was corrected from.
  function liveQuery(){
    var raw=typedQuery();
    return FIX.from===raw && FIX.to ? FIX.to : raw;
  }

  /* A NAME MATCHES WHEN EVERY TYPED WORD IS IN IT, in any order, folded the
     way /search.html folds: accents, apostrophes and punctuation gone. The old
     test was one raw substring, so "erikas invitation" missed "Erika's
     Invitation" and "vmax umbreon" missed "Umbreon VMAX". The raw substring
     is still tried FIRST and still wins on its own, so nothing that matched
     before can stop matching. A word of one or two letters has to START a
     word of the name: "pikachu v" means Pikachu V, not Detective Pikachu. */
  function nameHit(name, q, tk){
    if(name.toLowerCase().indexOf(q)!==-1) return true;
    if(!tk.length) return false;
    var nm=' '+norm(name), i;
    for(i=0;i<tk.length;i++){
      if(nm.indexOf(tk[i].length<3 ? ' '+tk[i] : tk[i])===-1) return false;
    }
    return true;
  }
  function tokens(q){ return norm(q).split(' ').filter(function(w){ return w; }); }

  // note and emptyNote replace the default status sentence when a search has
  // something more exact to say, which today is only the card number search.
  function render(hits, total, note, emptyNote){
    var raw=typedQuery(), fixed=FIX.from===raw && FIX.to ? FIX.to : '';
    if(!hits.length){
      // Nothing as typed: try once more with the spelling corrected, BUT ONLY
      // ONCE THE TYPING HAS STOPPED. A half typed word is not a typo: on the
      // way to "charzard" the box holds "charz", one edit from "charm", and
      // correcting that flashed 129 Charmanders mid-word. So the list clears
      // now and the correction is worked out 300ms later, if the box still
      // holds the same text. run() then comes back through here with FIX set
      // for this text, which is what makes it once and not a loop.
      if(raw && FIX.from!==raw){
        list.innerHTML=''; head.hidden=true;
        // Blank, not "Nothing matched" yet and not the last search's count.
        setStatus('');
        fixT=setTimeout(function(){
          if(typedQuery()!==raw) return;
          FIX={from:raw, to:fixQuery(raw)};
          run();
        },300);
        return;
      }
      list.innerHTML='';
      setStatus(emptyNote || 'Nothing matched. Check the spelling, or try just the Pokemon name.');
      head.hidden=true;
      return;
    }
    list.innerHTML=hits.map(function(r){
      // The url is built into a variable and then interpolated, so the markup
      // string never contains an href attribute followed by a literal path.
      // Inline, the build's broken-link check reads that prefix as a real link,
      // captures the JS concatenation as the target, and fails the nightly on a
      // page that was never meant to exist.
      // Only cards from a set we rip have a guide to link to. The other 35,000
      // printings used to render as plain text, which made most of every result
      // list a dead end: "charizard" was 134 rows and 12 links. A Pokemon from a
      // set with no guide now links to its /pokemon/ page, which lists that
      // very printing among all the others. A Trainer or an Energy has no such
      // page and stays plain text rather than a link to a 404; so does any
      // species build-cards.mjs found no page for.
      var sp=!r.slug && r.dex ? SPECIES[r.dex] : '';
      var href=r.slug ? '/sets/'+esc(r.slug)+'.html' : sp ? '/pokemon/'+esc(sp)+'.html' : '';
      // Same thumbnail the server renders into the default list. Without this
      // the images existed only on the view nobody arrives at with intent: they
      // vanished the moment anybody typed or picked a set.
      // No thumbnail outside our own sets: the corpus carries no image url, and
      // guessing one from the set id gives a broken image on every miss.
      var base=r.slug && DATA.imgBase && DATA.imgBase[r.slug];
      // Cards in the priced index whose base TCGdex does not serve. See the note
      // beside noScanKeys in build-cards.mjs: the url is only ever assembled
      // here, so this is the only place the browser can be told, and dropping
      // the base is what leaves the row with no img at all rather than a
      // broken one. The count lives in NOSCAN and is deliberately not written
      // down in this comment.
      if(base && NOSCAN[r.slug+'/'+r.n]) base='';
      // Same <picture> the server renders, and for the same reason: TCGdex
      // serves an AVIF off every path it serves a WebP off, 29.7% smaller at
      // low.*. This is avifPicture() from shared/format.mjs restated in the
      // browser rather than imported, because the search renders client side.
      // BOTH copies apply the SAME host test. Do not shorten it to "the search
      // corpus is all TCGdex": it is today, and an <img> whose only source is
      // an AVIF that 404s paints a broken card rather than falling back.
      var thumbUrl=base&&r.n ? base+'/'+r.n+'/low.webp' : '';
      var avifSrc=thumbUrl.indexOf('https://assets.tcgdex.net/')===0
        ? '<source type="image/avif" srcset="'+esc(thumbUrl.slice(0,-5)+'.avif')+'">'
        : '';
      var img=thumbUrl
        ? '<picture>'+avifSrc+'<img class="cq-img" src="'+esc(thumbUrl)+'" alt="" loading="lazy" width="245" height="337"></picture>'
        : '';
      var nameCell=href
        ? '<a class="cq-name" href="'+href+'">'+esc(r.name)+'</a>'
        : '<span class="cq-name">'+esc(r.name)+'</span>';
      // The printed name, when it differs. On a Japanese card the searchable
      // name is the English species; showing ヤブクロン next to Trubbish is what
      // makes it obvious which printing this actually is.
      var printed=r.printed ? '<span class="cq-native" lang="'+(r.lang==='ja'?'ja':'zh')+'">'+esc(r.printed)+'</span>' : '';
      // A card with no dex number could not be translated, so the name shown IS
      // the printed one. Say so rather than letting it read as an English name.
      var flag=r.untranslated ? '<span class="cq-lang is-native">Japanese name</span>'
        : (r.lang!=='en' ? '<span class="cq-lang">'+(r.lang==='ja'?'Japanese':'Chinese')+'</span>' : '');
      return '<li class="cq'+(img?' has-thumb':'')+'">'
        + img
        + nameCell
        + printed
        // The number as the card prints it, "113/088", from the same table and
        // the same function the server rendered rows above were built with.
        + '<span class="cq-set">'+esc(r.set)+' • '+esc(printedForm(r.n||'', SETMETA[r.set]))+'</span>'
        + (r.rarity?'<span class="cq-rr">'+esc(rarityLabel(r.rarity))+'</span>':'')
        + flag
        + (typeof r.price==='number'?'<span class="cq-pr">'+money(r.price)+'</span>':'')
        + '</li>';
    }).join('');
    head.hidden=true;
    var said=note || (total>hits.length
      ? total.toLocaleString('en-US')+' matches, showing the '+hits.length+' priciest'
      : total.toLocaleString('en-US')+(total===1?' match':' matches'));
    if(fixed) setStatus('No exact match for "'+input.value.trim()+'". Showing results for "'+fixed+'": '+said+'.', true);
    else setStatus(said);
  }

  // ---- every printing, in every language -------------------------------
  // The priced index above is 4,481 cards from the 23 English sets we rip. The
  // shards under /data/printings are all 39,707 printings across 370 sets,
  // including the Japanese and Chinese ones, so "Trubbish" finds 30 printings
  // rather than 4. They are separate on purpose: only the 23 have prices.
  //
  // SHARDED BY FIRST LETTER because the whole corpus is 4.5MB. Typing pulls the
  // one shard the query starts with, so a search costs ~200KB, not 4.5MB.
  var SHARD={}, SHARD_WAIT={};
  function shardKey(q){
    var c=q.charAt(0).toLowerCase();
    return (c>='a'&&c<='z') ? c : '0';
  }
  function loadShard(k, then){
    if(SHARD[k]){ then(); return; }
    if(SHARD_WAIT[k]){ SHARD_WAIT[k].push(then); return; }
    SHARD_WAIT[k]=[then];
    var url='/data/printings/'+k+'.json';
    fetch(url).then(function(r){ return r.ok ? r.json() : []; }).then(function(j){
      SHARD[k]=j;
      var w=SHARD_WAIT[k]; SHARD_WAIT[k]=null;
      w.forEach(function(fn){ fn(); });
    }).catch(function(){
      // An unreachable shard must not wedge the search. Fall back to the priced
      // index, which is already in memory, rather than showing nothing.
      SHARD[k]=[];
      var w=SHARD_WAIT[k]; SHARD_WAIT[k]=null;
      w.forEach(function(fn){ fn(); });
    });
  }

  // Price lookup for the printings rows. Keyed on name|set|number with leading
  // zeros stripped, which was measured to join all 4,481 priced cards onto the
  // corpus, so an English card we rip keeps its price and its thumbnail.
  var PRICEMAP=null;
  function priceMap(){
    if(PRICEMAP) return PRICEMAP;
    PRICEMAP={};
    for(var i=0;i<DATA.cards.length;i++){
      var r=DATA.cards[i], setName=DATA.sets[r[1]]||r[1];
      PRICEMAP[key3(r[0],setName,r[2])]={price:r[4], slug:r[1], n:r[2]};
    }
    return PRICEMAP;
  }
  // The lookahead is \\d DOUBLED because this script lives in a template
  // literal, where a single backslash is eaten and the page received /^0+(?=d)/,
  // which strips nothing (14 October 2026). Harmless only because both sides
  // of the join happened to write numbers the same way.
  function key3(name,set,num){
    return String(name).toLowerCase()+'|'+String(set).toLowerCase()+'|'+String(num).replace(/^0+(?=\\d)/,'');
  }

  function run(){
    clearTimeout(fixT);
    var q=liveQuery(), set=sel.value, tk=tokens(q);
    if(!q && !set){ list.innerHTML=initial; setStatus(''); head.hidden=false; return; }
    if(!DATA){ load(run); return; }
    // A set filter names one of our 23 English sets, so it stays on the priced
    // index: the corpus has no notion of our slugs and every hit would be a
    // set the dropdown cannot express.
    // A number inside one set ("113" with Perfect Order picked) matches the
    // card's own number, and any words beside it must be in the name. The
    // name match is still tried first, unchanged.
    var num=parseCardNumber(q);
    if(set){
      var sw=num&&num.text ? norm(num.text).split(' ') : [];
      var only=DATA.cards.filter(function(r){
        if(r[1]!==set) return false;
        if(!q || nameHit(r[0], q, tk)) return true;
        if(!num || numKey(r[2])!==num.key) return false;
        var nm=norm(r[0]);
        for(var i=0;i<sw.length;i++) if(sw[i] && nm.indexOf(sw[i])===-1) return false;
        return true;
      });
      only.sort(function(a,b){ return (b[4]||0)-(a[4]||0); });
      render(only.map(fromPriced).slice(0,MAX), only.length);
      return;
    }
    if(num){ numberRun(q, num); return; }
    // The shard the query's first letter picks, as always. Where that finds
    // nothing and the query has other words, the shards THEY pick are tried in
    // turn: a name is filed under its own first letter, so "vmax umbreon"
    // looked in "v" and never saw Umbreon VMAX in "u".
    var keys=[shardKey(q)], ki, kk, pm=priceMap(), hits=[];
    // Capped at three shards and at words of three letters or more: a shard is
    // 60KB to 870KB, and a sentence of nonsense must not fetch one per word.
    for(ki=0;ki<tk.length && keys.length<3;ki++){
      if(tk[ki].length<3) continue;
      kk=shardKey(tk[ki]); if(keys.indexOf(kk)===-1) keys.push(kk);
    }
    function inShard(c){ return nameHit(c.n, q, tk); }
    function shaped(c){ return fromShard(c, pm); }
    for(ki=0; ki<keys.length && !hits.length; ki++){
      var k=keys[ki];
      if(!SHARD[k]){ setStatus('Searching every set...'); loadShard(k, run); return; }
      hits=SHARD[k].filter(inShard).map(shaped);
    }
    // A NAME AND ITS SET, "charizard obsidian flames". No card is NAMED that, so
    // the pass above finds nothing. Every word must be in the name or the set
    // name, and at least one in the name.
    if(!hits.length && tk.length>1){
      var nameAndSet=function(c){
        return tk.some(function(w){ return w.length>2 && nameHit(c.n, w, [w]); }) && nameHit(c.n+' '+c.s, q, tk);
      };
      for(ki=0; ki<keys.length; ki++) hits=hits.concat(SHARD[keys[ki]].filter(nameAndSet).map(shaped));
    }
    if(INDEX_ONLY.length) DATA.cards.forEach(function(r){
      if(INDEX_ONLY.indexOf(r[1])!==-1 && nameHit(r[0], q, tk)) hits.push(fromPriced(r));
    });
    // Priced first and priciest first within that, because those are the cards we
    // can actually tell you something about. Everything else follows grouped by
    // set, rather than being buried at the bottom in database order.
    hits.sort(function(a,b){
      var ap=typeof a.price==='number', bp=typeof b.price==='number';
      if(ap!==bp) return ap?-1:1;
      if(ap) return b.price-a.price;
      return String(a.set).localeCompare(String(b.set));
    });
    render(hits.slice(0,MAX), hits.length);
  }

  // ---- the number off the card's corner ----------------------------------
  // "113", "#113", "113/088", "18/72", "SV107/SV122", "TG05", and a number
  // beside a name or a set: "pikachu 25", "perfect order 113". See the block
  // above NUM_BUCKETS in build-cards.mjs for the data and why it is shaped so.
  //
  // THREE WAYS IN, ONE LIST, EACH CARD ONCE, ranked in this order:
  //   0  the card's number is the typed number, and every other word is in
  //      its name, printed name or set name. This is the search.
  //   1  the card's NAME contains the whole query, which is exactly the match
  //      this page made before numbers existed. Kept so a name with a number
  //      in it can never stop finding itself ("Energy Removal 2", "Alakazam
  //      E4", "Fire Cube 01": 49 printings, counted 2 October 2026, and every
  //      one has a word in front of its number). So it is skipped when the
  //      query is a number and nothing else: no name is only a number, and a
  //      bare "TG05" would otherwise fetch the 400KB "t" shard to find none.
  //   2  the typed number is a word of the SET's name and the other words are
  //      in the card's name, so "charizard 151" finds the Charizards of 151.
  //      A bare "151" takes the whole of that set from the priced index, which
  //      is already in memory, after the cards that are numbered 151.
  // Inside a tier: English first, then the newest set, then set and name.
  //
  // A TYPED TOTAL NARROWS, IT DOES NOT HIDE. "113/088" keeps the cards whose
  // set prints 88 as its total (or, for "SV107/SV122", whose SV run ends at
  // 122). Where no set we hold a total for matches, every card with that
  // number is shown and the status says why, rather than "Nothing matched"
  // for a number that plainly exists.
  var NUMB={}, NUMB_WAIT={};
  function loadBucket(b, then){
    if(NUMB[b]){ then(); return; }
    if(NUMB_WAIT[b]){ NUMB_WAIT[b].push(then); return; }
    NUMB_WAIT[b]=[then];
    function done(j){
      NUMB[b]=j&&j.k ? j : {s:[],r:[],k:{}};
      var w=NUMB_WAIT[b]; NUMB_WAIT[b]=null;
      w.forEach(function(fn){ fn(); });
    }
    fetch('/data/card-numbers/'+b+'.json').then(function(r){ return r.ok ? r.json() : null; })
      .then(done).catch(function(){ done(null); });
  }
  function fromShard(c, pm){
    var m=pm[key3(c.n,c.s,c.i)];
    return { name:c.n, printed:c.p, set:c.s, n:c.i, rarity:c.r, lang:c.l,
             untranslated:c.u, price:m?m.price:null, slug:m?m.slug:null,
             dex:c.c==='Pokemon' && c.d ? c.d : 0 };
  }
  function numberRun(q, num){
    var b=num.n % NUM_BUCKETS;
    var words=num.text ? norm(num.text).split(' ').filter(function(w){ return w; }) : [];
    var k0=words.length && /^[a-z]/.test(q) ? shardKey(q) : '';
    var k1=words.length && /^[a-z]/.test(words[0]) && !num.pre && !num.den ? words[0].charAt(0) : '';
    if(!NUMB[b]){ setStatus('Searching every set...'); loadBucket(b, run); return; }
    if(k0 && !SHARD[k0]){ setStatus('Searching every set...'); loadShard(k0, run); return; }
    if(k1 && !SHARD[k1]){ setStatus('Searching every set...'); loadShard(k1, run); return; }
    var pm=priceMap(), seen={}, out=[], i, j, c, ok;
    function add(h, tier){
      var id=h.name+'|'+h.set+'|'+numKey(h.n);
      if(seen[id]) return;
      seen[id]=1; h.tier=tier; out.push(h);
    }
    var B=NUMB[b], grp=B.k[num.key]||[];
    for(i=0;i<grp.length;i++){
      var r=grp[i];
      var setN=B.s[r[1]];
      if(words.length){
        var hay=norm(r[0]+' '+(r[5]||'')+' '+setN);
        for(ok=true,j=0;j<words.length;j++) if(hay.indexOf(words[j])===-1){ ok=false; break; }
        if(!ok) continue;
      }
      var m=pm[key3(r[0],setN,r[2])];
      // [name, set, number, rarity, dex, printed, untranslated, language],
      // trailing zeros dropped. See the row note in build-cards.mjs.
      add({ name:r[0], printed:r[5]||null, set:setN, n:r[2], rarity:B.r[r[3]]||'',
            lang:LANGS[r[7]||0], untranslated:r[6]||0, price:m?m.price:null, slug:m?m.slug:null,
            dex:r[4]||0 }, 0);
    }
    if(k0){
      var S0=SHARD[k0];
      for(i=0;i<S0.length;i++) if(S0[i].n.toLowerCase().indexOf(q)!==-1) add(fromShard(S0[i], pm), 1);
    }
    if(k1){
      var S1=SHARD[k1], w=' '+num.word+' ';
      for(i=0;i<S1.length;i++){
        c=S1[i];
        if((' '+norm(c.s)+' ').indexOf(w)===-1) continue;
        var nm=norm(c.n);
        for(ok=true,j=0;j<words.length;j++) if(nm.indexOf(words[j])===-1){ ok=false; break; }
        if(ok) add(fromShard(c, pm), 2);
      }
    }
    if(!words.length && !num.pre && !num.den){
      var named={}, w2=' '+num.word+' ';
      for(var sk in DATA.sets) if((' '+norm(DATA.sets[sk])+' ').indexOf(w2)!==-1) named[sk]=1;
      for(i=0;i<DATA.cards.length;i++) if(named[DATA.cards[i][1]]) add(fromPriced(DATA.cards[i]), 2);
    }
    var typed=num.word.toUpperCase(), note='', denText='';
    if(num.den){
      denText=num.denWord.toUpperCase();
      var hit=out.filter(function(h){
        var m=SETMETA[h.set];
        if(h.tier!==0 || !m) return false;
        if(num.denPre) return num.pre===num.denPre && !!m[3] && m[3][num.denPre]===num.den;
        return !num.pre && m[1]===num.den;
      });
      if(hit.length){
        var rest=out.length-hit.length;
        note=hit.length.toLocaleString('en-US')+(hit.length===1?' match':' matches')+' for '+typed+'/'+denText
          +(rest ? '. '+rest.toLocaleString('en-US')+' more '+(rest===1?'card is':'cards are')+' numbered '+typed+' in sets with another total; search '+typed+' on its own for those.' : '');
        out=hit;
      } else if(out.length){
        note=out.length.toLocaleString('en-US')+(out.length===1?' match':' matches')+' for '+typed
          +'. None is from a set we know prints '+denText+' as its total, so this is every '+typed+'.';
      }
    }
    out.sort(function(a,b){
      if(a.tier!==b.tier) return a.tier-b.tier;
      var ae=a.lang==='en'?0:1, be=b.lang==='en'?0:1;
      if(ae!==be) return ae-be;
      var ad=(SETMETA[a.set]||[''])[0]||'', bd=(SETMETA[b.set]||[''])[0]||'';
      if(ad!==bd) return ad<bd?1:-1;
      if(a.set!==b.set) return a.set<b.set?-1:1;
      return a.name<b.name?-1:a.name>b.name?1:0;
    });
    if(!note && out.length>MAX){
      note=out.length.toLocaleString('en-US')+' matches, showing the '+MAX+' from the newest sets';
    }
    render(out.slice(0,MAX), out.length, note,
      'No card we hold is numbered '+typed+(denText?'/'+denText:'')+(words.length?' with those words beside it':'')+'. Check the number, or try the Pokemon name.');
  }

  // The priced index is a positional array; the corpus is objects. One shape
  // reaches render() so it does not have to know which index a row came from.
  function fromPriced(r){
    return { name:r[0], printed:null, set:DATA.sets[r[1]]||r[1], n:r[2],
             rarity:r[3], lang:'en', untranslated:0, price:r[4], slug:r[1] };
  }

  function load(then){
    // Queue the callback instead of dropping it. The focus handler warms the
    // index with load() and no callback; if you then typed before the fetch
    // resolved, run() called load(run), hit the LOADING guard, returned, and
    // its callback was lost forever. The status sat on "Loading..." until you
    // pressed another key.
    if(then) WAITING.push(then);
    if(LOADING) return;
    LOADING=true;
    setStatus('Loading the card list...');
    // The set table rides beside the index, in parallel, and can fail on its
    // own: rows then print the number as the feed holds it and a typed total
    // narrows nothing, which is a worse page and still a working one.
    Promise.all([
      fetch('/data/card-index.json').then(function(r){ return r.json(); }),
      fetch('/data/card-numbers/sets.json').then(function(r){ return r.ok ? r.json() : null; })
        .catch(function(){ return null; })
    ]).then(function(res){
      var j=res[0];
      SETMETA=(res[1]&&res[1].sets)||{};
      SPECIES=(res[1]&&res[1].species)||[];
      DATA=j; LOADING=false;
      var q=WAITING; WAITING=[];
      // NOTHING WAITING MEANS NOTHING WILL CLEAR THE STATUS, and it sat on
      // "Loading the card list..." for ever. The focus handler warms the index
      // with load() and NO callback, so on the common path -- tab into the box,
      // do not type yet -- the queue drained empty and the line above stayed.
      // Measured on the live page with real Tab presses: focus reached the
      // input at t=14.4s, card-index.json completed at t=9.75s, and the region
      // still read "Loading the card list..." at t=26.4s. It is a VISIBLE
      // 580x18 element as well as a polite live region, so a sighted reader and
      // a screen reader were both told the page was still loading.
      // A callback sets its own status, so this only speaks when none will.
      if(!q.length) setStatus('');
      q.forEach(function(fn){ fn(); });
    }).catch(function(){
      LOADING=false; WAITING=[];
      setStatus('Could not load the card list. Reload the page and try again.');
    });
  }

  var t;
  // 50ms, DOWN FROM 120, AND THE NUMBER WAS THE LATENCY. At 390x844 under 4x
  // CPU throttling a warm keystroke painted in 120ms, and in 25ms with the
  // debounce removed entirely, so the timer was nearly all of it. It also pulls
  // the printings shard forward: parsing a 372KB shard is a 97-106ms task that
  // used to start after the typist had stopped, and the first keystroke needing
  // a cold shard went 188ms -> 60ms. Cost: typing "charizard" at 70ms went
  // 0 -> 2.1% dropped frames, worst frame 35ms. Re-measure before raising it.
  input.addEventListener('input',function(){ clearTimeout(t); t=setTimeout(run,50); });
  sel.addEventListener('change',run);
  // Warm the index on first focus so the first keystroke feels instant.
  input.addEventListener('focus',function(){ if(!DATA) load(); },{once:true});

  // Deep links: /cards.html?q=umbreon and the "search this set" link on every
  // set guide, /cards.html?set=pitch-black.
  var p=new URLSearchParams(location.search);
  if(p.get('q')||p.get('set')){
    if(p.get('q')) input.value=p.get('q');
    if(p.get('set')) sel.value=p.get('set');
    load(run);
  }
})();
</script>
${APP_JS}
</body>
</html>
`;

await writeFile(join(ROOT, "public/cards.html"), page);
console.log(`Wrote public/cards.html
  ${rows.length} cards searchable across ${Object.keys(setName).length} sets
  ${priced.length} priced, ${top.length} rendered into the HTML
  buckets: ${priced.length} priced + ${unpricedOurs} ours with no TCGplayer entry
           + ${foreign} non-English + ${otherEnglish} other English = ${parts} of ${printings.total}
  priciest: ${top[0]?.[0]} ${top[0]?.[2]} (${setName[top[0]?.[1]]}) ${moneyExact(top[0]?.[4])}
Wrote public/data/card-numbers/ (search by card number)
  ${numRows} printings in ${NUM_BUCKETS} buckets, ${(numBytes / 1024).toFixed(1)}KB raw; ${keyChecked} numbers key-checked against cardNumKey
  set facts for ${Object.keys(setMeta).length} of ${printings.sets} sets: ${metaFrom.guide} from guides, ${metaFrom.intl} intl guides, ${metaFrom.expansions} expansions.json, ${metaFrom.none} unknown`);

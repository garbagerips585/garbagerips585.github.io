#!/usr/bin/env node
// Build /openings/: one page per kind of sealed product, plus an index.
//
//   node scripts/build-openings.mjs
//
// Reads public/data/videos.json (what was opened), public/data/products.json
// (what each one costs), shared/taxonomy.mjs (the product vocabulary) and
// shared/riplabel.mjs (how a rip is named).
//
// THE GAP THIS FILLS IS STRUCTURAL, NOT EDITORIAL. /videos.html can already
// filter the catalogue by product type, and that filter is a JavaScript state,
// not a url. So "elite trainer box" and "booster bundle", which are among the
// most asked questions in the hobby, had no page on a site holding 62 filmed
// ETB openings. Thirteen product types, zero indexable homes.
//
// WHAT MAKES THESE PAGES DEFENSIBLE rather than another thin category stub:
// nobody else can put the price of the product across every set NEXT TO
// dozens of that exact product being opened on camera. The price half is
// commodity. The footage half is not, and it is already in the repo.
//
// ============================================================================
// THE BLURB TRAP, and it nearly went out as fact.
//
// products.json carries a `blurb` per product, and it reads like a per-set
// contents description: "9 packs plus sleeves and dice". It is not. It is a
// CONSTANT PER KIND, written once and repeated across every set: all 23 Elite
// Trainer Box entries carry that identical string, and real ETB pack counts
// have varied by era. Printing it as a fact about a named set would have been
// this site stating an unsourced number, which is the one thing it does not do.
//
// So the contents line is presented as what the kind USUALLY holds, once, in
// the page's own voice, and never per set. The numbers that ARE stated per
// set come from somewhere the site can actually stand behind: the packs
// counted in its own videos. "549 packs across 62 openings" is a fact about
// this channel's catalogue, and this channel is the source.
//
// Where the count is not in the data, the pages say so rather than estimate,
// which is why several read "count not in our data".
// ============================================================================
//
// PRODUCTS WITH NO FOOTAGE DO NOT GET A PAGE. Booster Box and Build & Battle
// Box are priced in products.json but have never been opened on camera here.
// A page for them would be a price table with the unique half missing, which
// is the thin category stub this is trying not to build.

import { setGuideHref } from "../shared/paths.mjs";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE } from "../shared/site.mjs";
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
import { esc, longDate, shortDate, moneyExact, imgDims, productSrcsetAttr, plural, count, noWidowEmoji, heapMark, HEAP_CSS, clipMeta} from "../shared/format.mjs";
import { PRODUCT_TYPES, CARD_SETS } from "../shared/taxonomy.mjs";
import { ripLabel } from "../shared/riplabel.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public/openings");
const { videos } = JSON.parse(await readFile(join(ROOT, "public/data/videos.json"), "utf8"));
const prod = JSON.parse(await readFile(join(ROOT, "public/data/products.json"), "utf8"));

// The 4 TCGplayer urls that answer 403, from the fetch of every image url the
// site emits. Skipped up front rather than emitted behind an onerror that hides
// the gap while every page load still pays for a request that fails.
const DEAD = new Set(
  JSON.parse(await readFile(join(ROOT, "data/no-scan.json"), "utf8")).deadUrls || []
);

const SET_NAME = new Map(CARD_SETS.map((s) => [s.id, s.label]));

// The products pinned by hand for their photographs, for the kinds the per-set
// pull cannot reach. See scripts/sync-extra-products.mjs.
const EXTRA = JSON.parse(await readFile(join(ROOT, "data/extra-products.json"), "utf8")).products;

// --------------------------------------------------------------- ETB promos
//
// The promo card sealed in an Elite Trainer Box, keyed on SET. Read by
// promoBand() below, which renders on /openings/etb.html and nowhere else.
//
// THE UNIT IS THE SET AND THAT IS THE WHOLE POINT OF THE FEATURE. The owner asked for
// it as "one promo card should be added for every ETB we open, not every ETB
// Video but each full set". A nine pack box is ripped across nine videos and
// held one card, so a per video row would print one promo nine times; and the
// channel has opened THREE Chaos Rising boxes, which are three copies of one
// product holding three copies of one card, so a per box row would print it
// three times. This map is keyed on set id and carries no per box or per video
// field, so neither mistake is expressible.
//
// AND IT IS A PRODUCT FACT, NOT A PULL, WHICH IS THE LINE THIS FILE MUST NOT
// CROSS. An ETB promo does not come out of a pack: it is in the tray under the
// sleeves before anybody opens anything. data/hits.json is the other kind of
// claim, the record of what came out of a pack ON CAMERA, and /hall.html's own
// lede promises "this is the whole list of what was pulled on camera". Nothing
// here goes near either. The band below says so in visible text rather than
// leaving a reader to infer it, because the two facts look identical once they
// are both a Pokemon name next to a set name.
const ETB_PROMOS = new Map(
  JSON.parse(await readFile(join(ROOT, "data/etb-promos.json"), "utf8")).promos.map((p) => [p.set, p])
);

// The Japanese, Korean and Chinese sets, and which English set each one is.
// Read for one reason: TCGdex publishes no logo or symbol art for ANY
// non-English set, so a row for "Abyss Eye (JP)" has nothing of its own to
// show. `equivalent` is what /sets/ja-abyss-eye.html already draws in that
// spot, labelled as the English set rather than passed off as the Japanese
// one, and the same labelling is repeated here in visible text.
const INTL = JSON.parse(await readFile(join(ROOT, "public/data/intl-guides.json"), "utf8")).sets;

// ------------------------------------------------------------------ set logos
//
// WHAT A SET LOGO IS DOING ON THESE PAGES. The stat row says "5 different
// sets" and stopped there, so the one genuinely unique thing these pages hold,
// this channel's own record of what it opened, was three digits. The band below
// spends those digits: which sets, how many of each, how many packs came out.
//
// Dimensions are read off the FILES rather than out of data/logo-dims.json,
// which is 23 entries against 28 logos on disk. The five it misses are exactly
// the older sets that turn up on /openings/single-pack.html (Celebrations,
// Chilling Reign, Crown Zenith, Rebel Clash, Shining Fates), so reading the
// json would have dropped five logos with no error anywhere. Same webp header
// parse build-proto.mjs uses.
const logosOnDisk = new Set(
  (await readdir(join(ROOT, "public/assets/logos")).catch(() => []))
    .map((f) => /^(.+)-pokemon-tcg-set-logo\.webp$/.exec(f)?.[1])
    .filter(Boolean)
);

function webpSize(buf) {
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") return null;
  const fourcc = buf.toString("ascii", 12, 16);
  if (fourcc === "VP8X") return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
  if (fourcc === "VP8 ") return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  if (fourcc === "VP8L") {
    const b = buf.readUInt32LE(21);
    return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
  }
  return null;
}

const logoSize = async (file) => {
  try {
    return webpSize(await readFile(join(ROOT, "public/assets/logos", file)));
  } catch {
    return null;
  }
};

// Measured once per build, not once per row: Chaos Rising appears on six of
// these pages and Mega Evolution twice on one of them.
//
// THE PLATE IS TWO SIZES AND THE `sizes` ATTRIBUTE ONLY KNEW ABOUT ONE OF THEM,
// which is what the LOGO_PHONE pair below is for. Fixed 21 August 2026. The
// @media(max-width:560px) block near .op-sw drops the plate from 116x42 to
// 88x34 so the row can go to two columns, and `drawnW` was computed against the
// DESKTOP plate and then written flat. A phone was being told the logo would be
// painted up to 1.32x wider than it is, on the density where that costs the
// most, so at DPR 3 nine logos reached past a candidate that already covered
// them: 116 x 3 = 348 asks for the 955w, 892w, 806w and 483w masters where the
// real 86px box wants 258 and the -sm.webp beside them is 318, 303, 269 or 300.
//
// BOTH NUMBERS ARE THE CONTENT BOX, NOT THE DECLARED ONE. ui.css puts every
// element on border-box and .op-sw carries a 1px border, so the img inside the
// 88px plate measures 86 and inside the 116px plate 114. Read off the page with
// getBoundingClientRect rather than off these constants, which is how the 2px
// showed up at all.
const LOGO_BOX_W = 116;
const LOGO_BOX_H = 42;
// The .op-sw override inside @media(max-width:560px). Keep the breakpoint here
// and the one in the stylesheet in step: they are the same rule written twice
// and nothing checks that they agree.
const LOGO_PHONE_MQ = "(max-width:560px)";
const LOGO_PHONE_W = 88;
const LOGO_PHONE_H = 34;
const LOGO_BORDER = 1; // .op-sw's border, both sides, on border-box
const logoCache = new Map();
async function setLogoTag(setId) {
  if (!logosOnDisk.has(setId)) return "";
  if (!logoCache.has(setId)) {
    const base = `/assets/logos/${setId}-pokemon-tcg-set-logo`;
    const sm = await logoSize(`${setId}-pokemon-tcg-set-logo-sm.webp`);
    const big = await logoSize(`${setId}-pokemon-tcg-set-logo.webp`);
    if (!sm || !big) {
      logoCache.set(setId, "");
    } else {
      // sizes IS THE DRAWN WIDTH, WHICH object-fit:contain DECIDES, NOT THE BOX.
      // Written flat as "116px" this asks for 232 device px at DPR2, which no
      // -sm.webp is wide enough to satisfy, and Chrome correctly reaches past it
      // for the 300px-tall master on every logo. Same arithmetic and the same
      // trap build-playlists.mjs and build-intl-pages.mjs already record.
      // contain scales by min(boxW/w, boxH/h), so the drawn width is the smaller
      // of the box width and the height-limited width.
      const drawn = (bw, bh) =>
        Math.round(Math.min(bw - LOGO_BORDER * 2, ((bh - LOGO_BORDER * 2) * big.w) / big.h));
      const sizes =
        `${LOGO_PHONE_MQ} ${drawn(LOGO_PHONE_W, LOGO_PHONE_H)}px, ` +
        `${drawn(LOGO_BOX_W, LOGO_BOX_H)}px`;
      logoCache.set(
        setId,
        `<img class="op-sl" src="${base}-sm.webp" srcset="${base}-sm.webp ${sm.w}w, ${base}.webp ${big.w}w"` +
          ` sizes="${sizes}" width="${sm.w}" height="${sm.h}" alt="" loading="lazy" decoding="async">`
      );
    }
  }
  return logoCache.get(setId);
}

// taxonomy id -> the `kind` string products.json uses. Only the ones that
// genuinely match; a wrong join here would price the wrong box.
const KIND = {
  etb: "Elite Trainer Box",
  "single-pack": "Single Pack",
  bundle: "Booster Bundle",
  blister: "Blister Pack",
  tin: "Tin",
  "collection-box": "Collection Box",
};

// ---------------------------------------------------------------- photography
//
// A PAGE ASKING "WHAT IS IN AN ELITE TRAINER BOX?" HAD NO PICTURE OF ONE. All
// thirteen of these pages were prose, a stat row and a table, which is the one
// place on this site where a photograph does work a sentence cannot: the reader
// asking the question does not yet know what the object looks like on a shelf.
//
// THE ONLY PRODUCT PHOTOGRAPHY THIS SITE HAS IS TCGPLAYER'S AND IT IS PER SET,
// never per type, which is the same constraint /how-many-packs.html hit and the
// rule it set is followed here exactly: the shot is one specific set's product
// standing in for the type, so the caption NAMES THE SET IT ACTUALLY IS and the
// line beside it says out loud that it is one example of the kind. Anything
// looser would be a picture quietly claiming to be a category.
//
// The set choices deliberately match /how-many-packs.html's where the two pages
// show the same kind, so a reader moving between them sees the same box.
//
// SIX OF THE THIRTEEN KINDS USED TO GET NOTHING, and the reason was real: the
// per-set pull in products.json carries no `kind` matching ex Premium
// Collection, Knock Out Collection or Poke Ball Tin, and no Japanese, Korean or
// Chinese product at all. Substituting a nearby box would caption a photo with a
// claim that is not true of that file, so those pages stayed prose.
//
// FOUR OF THE SIX ARE FILLED NOW, AND NOT BY RELAXING THAT. They come from
// data/extra-products.json, where each is a TCGplayer product pinned by id and
// checked by name, chosen because it IS the object the page describes rather
// than something near it. The per-set pull could never see them: three are
// filed under "Miscellaneous Cards & Products" because they belong to no
// expansion, and the Japanese pack is under TCGplayer's own Japanese product
// line. Same caption rule, same 88px box.
//
// TWO STILL GET NOTHING AND PROBABLY ALWAYS WILL. There is no photograph of a
// Korean or a Chinese booster pack anywhere this repo can reach: TCGplayer
// carries no Korean or Chinese Pokemon product under any product line, and
// TCGdex has no Korean card images (its Korean sets borrow the Japanese scans,
// which public/data/intl-guides.json records as `borrowed`) and none at all for
// Simplified Chinese. Those two pages stay prose, and that is a sourcing fact
// rather than a decision to revisit.
//
// [set id, products.json kind, the name we expect to find there]
const PHOTOS = {
  etb: ["pitch-black", "Elite Trainer Box", "Pitch Black Elite Trainer Box", 692947],
  "single-pack": ["pitch-black", "Single Pack", "Pitch Black Booster Pack", 692944],
  bundle: ["pitch-black", "Booster Bundle", "Pitch Black Booster Bundle", 692942],
  blister: ["pitch-black", "Blister Pack", "Pitch Black Single Pack Blister [Slowpoke]", 692955],
  tin: ["prismatic-evolutions", "Tin", "Prismatic Evolutions Mini Tin [Jolteon]", 593456],
  // Not the cheapest Collection Box in the data, and chosen rather than left to
  // the sync. sync-products.mjs picks the cheapest per set, which on most sets
  // is a Poster Collection: a poster and some packs, which is not what the lede
  // above describes. The Kingambit Illustration Collection is a themed box built
  // around one character, which is.
  "collection-box": ["shrouded-fable", "Collection Box", "Kingambit Illustration Collection", 553000],
  upc: ["151", "Ultra-Premium Collection", "151 Ultra-Premium Collection", 502005],
};

/**
 * The photo for a product type, or null.
 *
 * Matched on set id AND kind, then checked against the NAME expected there,
 * exactly as build-how-many-packs.mjs does and for the same reason:
 * sync-products.mjs picks the cheapest variant per kind, so the product behind
 * "prismatic-evolutions / Tin" can change under us. If it does, the caption
 * would name a product that is not in the picture. Drop the photo instead.
 */
function photoFor(id) {
  const spec = PHOTOS[id];
  if (spec) {
    // BY PRODUCT ID SINCE 22 DECEMBER 2026, not by whatever is cheapest today.
    // See the header of shared/product-photos.mjs: the feed reshuffles nightly,
    // and the photo used to vanish from the page whenever it did.
    const [, , productName, id] = spec;
    const src = `https://tcgplayer-cdn.tcgplayer.com/product/${id}_200w.jpg`;
    if (DEAD.has(src)) return null;
    // perSet: the box is one set's, so the caption can say every set sells its
    // own. That sentence is FALSE of the pinned products below, which belong to
    // no expansion at all, so the flag decides the caption rather than a guess.
    return { src, large: `https://tcgplayer-cdn.tcgplayer.com/product/${id}_in_1000x1000.jpg`, name: productName, perSet: true };
  }
  const extra = Object.values(EXTRA).find((p) => p.kind === id);
  if (!extra || !extra.thumb || DEAD.has(extra.thumb)) return null;
  return { src: extra.thumb, large: extra.image, name: extra.name, perSet: false };
}

// NO WIDTH OR HEIGHT. imgDims() returns nothing for tcgplayer-cdn on purpose:
// those files run 200x268 to 200x417 and a declaration would be wrong by up to
// 34%. sizes is 88px, not a viewport unit, because .op-shot is a fixed 88x88
// box; that is a measured fix worth 4x the bytes on the set guides and it is
// not a placeholder to be improved.
// NOT LAZY, AND THAT IS MEASURED RATHER THAN ASSUMED. There is exactly one of
// these per page and it sits under the lede: driven at 390x844 DPR2 on all
// twelve pages that carry one, it lands between y=335 and y=446, so it is ON
// SCREEN at first paint on every one of them. `loading="lazy"` was deferring
// the page's own subject. An image already in the viewport gains nothing from
// lazy and can lose a little. Same call build-what-to-buy.mjs makes for the
// first card on that page. The index cards below are a separate decision.
const shot = (e) => {
  const p = photoFor(e.id);
  if (!p) return "";
  return `      <figure class="op-shot">
        <img src="${esc(p.src)}"${productSrcsetAttr(p.src, 88)}
             sizes="88px" alt="${esc(p.name)}, sealed" decoding="async"${imgDims(p.src)}
             referrerpolicy="no-referrer" onerror="this.closest('figure').remove()">
        <figcaption>One example: the <b>${esc(p.name)}</b>. Photo TCGplayer's. ${
          p.perSet
            ? // "the art on the box" for the same reason as the op-note below:
              // this branch also serves /openings/single-pack.html and
              // /openings/blister.html, where the thing in the picture is a
              // wrapper and a peg card and not a box at all.
              "Every set sells its own, and the artwork changes with the set."
            : "This kind is a general release rather than a set's own product, so the one in the picture is a specific release and the next one looks different."
        }</figcaption>
      </figure>`;
};

/**
 * The 88px thumbnail on an index card, or the hatched box that means there is
 * no photograph of this on purpose.
 *
 * THE INDEX WAS THIRTEEN TEXT CARDS ON A PAGE HEADED "EVERY KIND OF SEALED
 * PRODUCT", so somebody browsing the kinds saw no product at all. It is the
 * same complaint the per-page shots answered one level down.
 *
 * A CARD IS NOT A FIGURE AND HAS NO FIGCAPTION, so the rule that a caption names
 * the exact file is kept two other ways: the alt text names the product, and the
 * card prints "Pictured:" and the product's own name in small type. Without one
 * of those, a thumbnail on a card headed "Poke Ball Tin" is a picture quietly
 * claiming to be a category, which is the thing the header comment above is
 * about.
 *
 * The hatch is the same 45 degree one .set-noart uses on /sets/ for a set with
 * no logo and .hp-noshot uses on /how-many-packs.html. A plain empty box at this
 * size reads as an image that failed to load, which is the one thing it must not
 * look like when eleven of its neighbours are real photographs.
 */
const cardShot = (e, { eager = false } = {}) => {
  const p = photoFor(e.id);
  if (!p) return `<span class="op-ci op-cn" aria-hidden="true"></span>`;
  return `<img class="op-ci" src="${esc(p.src)}"${productSrcsetAttr(p.src, 88)}
            sizes="88px" alt="One example of ${article(e.id)} ${esc(e.label)}: the ${esc(p.name)}, sealed"${
              eager ? "" : ' loading="lazy"'
            } decoding="async" referrerpolicy="no-referrer">`;
};

/** The product actually in that card's picture, or nothing. */
const cardShotName = (e) => {
  const p = photoFor(e.id);
  return p ? `<span class="op-ex">Pictured: ${esc(p.name)}</span>` : "";
};

// What each kind usually contains, in our own words, stated ONCE and never as
// a fact about a particular set. See the blurb trap above.
const USUALLY = {
  etb: "An Elite Trainer Box is the big one: a stack of packs, a card box to keep them in, sleeves, dice, damage counters and a status marker. The pack count has changed over the years, so check the box you are actually buying.",
  // ^ That sentence stays exactly as it is. It was written when nothing in the
  // repo held a sourced count and it is still true. What changed is that
  // /how-many-packs.html now holds the sourced version, so the note under the
  // lede sends people there rather than leaving them with a warning and no
  // number. See THE BLURB TRAP above: this page still states nothing per set.
  "single-pack": "One booster pack, bought loose off a shelf or a peg.",
  bundle: "A Booster Bundle is a sleeve of packs and nothing else. No sleeves, no dice, no promo. It is usually the cheapest way to buy several packs at once.",
  "ex-premium": "A collection box built around one ex card, with a promo, an oversize card and a few packs.",
  "ex-box": "A smaller box built around one ex card, with a promo and a couple of packs.",
  upc: "An Ultra Premium Collection is the largest sealed product of a set: a big box with a lot of packs, a metal or oversize card and usually a full art promo.",
  tin: "A metal tin with a promo card and a few packs. The tin outlives the cards and is the reason a lot of people buy them.",
  // THIS USED TO SAY "usually with one or two packs and a coin or promo", and
  // data/pack-counts-current.json holds the Poke Ball Tin at 3 packs and 2
  // sticker sheets, off pokemon.com AND Pokemon Center, read 15 August 2026. The
  // product page now opens with that sourced answer (see ANSWERS below), so the
  // old sentence would have put "one or two" on the index card and "3" on the
  // page it links to. Reworded 30 September 2026 to claim no number at all.
  "poke-ball-tin": "A ball-shaped tin holding a few packs and a couple of sticker sheets.",
  blister: "A hanging card with one to three packs and a promo, sold on a peg rather than a shelf.",
  // The old card said "a playmat or a set of dice" and "They turn up at Target
  // and Walmart more than anywhere else". Neither had a source: the contents in
  // data/pack-counts-current.json list no playmat and no dice, and no retailer
  // publishes where a product sells most. Reworded 30 September 2026 to match
  // the sourced answer the product page now opens with.
  "knock-out": "A small box built around one foil card, a choice of two characters, with a couple of packs, a sticker sheet and a code card.",
  "collection-box": "A themed box built around a character or a pair of them, with promo cards, sometimes an oversize card, and a few packs. The contents vary more than any other product here.",
  // THE THREE IMPORTED PACKS ANSWERED THEIR OWN H1 WITH ITSELF. The lede sits
  // directly under "What is in a Japanese booster pack?" and read "A Japanese
  // booster pack." Same on the Korean and the Chinese page. The second sentence
  // of each was doing all the work and the first was a restatement, which is
  // the shape a reader reads as an unfinished page. They open with what the
  // thing IS now, in the same voice as "single-pack" above, and nothing is
  // claimed about how many cards are in one: no source in this repo states a
  // per-language pack count, and /how-many-packs.html is where a sourced one
  // would go if we ever had it.
  "japanese-pack": "One booster pack out of a Japanese set, bought loose. Japanese sets are smaller and print differently from the English ones.",
  "korean-pack": "One booster pack out of a Korean set, bought loose. Korea gets its own print run and its own set numbering, so a Korean card is not just an English card in another language.",
  "chinese-pack": "One booster pack out of a Simplified Chinese set, bought loose. Those sets run on their own schedule and are the hardest of the languages here to find in the US.",
};

// The question somebody types, which becomes the H1.
const ASKS = {
  etb: "What is in an Elite Trainer Box?",
  "single-pack": "What is in a single booster pack?",
  bundle: "What is in a Booster Bundle?",
  "ex-premium": "What is in an ex Premium Collection?",
  "ex-box": "What is in an ex Box?",
  upc: "What is in an Ultra Premium Collection?",
  tin: "What is in a Pokemon tin?",
  "poke-ball-tin": "What is in a Poke Ball Tin?",
  blister: "What is in a blister pack?",
  "knock-out": "What is in a Knock Out Collection?",
  "collection-box": "What is in a collection box?",
  "japanese-pack": "What is in a Japanese booster pack?",
  "korean-pack": "What is in a Korean booster pack?",
  "chinese-pack": "What is in a Chinese booster pack?",
};

// ------------------------------------------------ the answer, before anything
//
// QUESTION FIRST, ANSWER FIRST, AND WHY A LATER EDITOR SHOULD NOT UNDO IT.
// Bing's AI Performance report, read 30 September 2026, showed
// /openings/single-pack.html as the site's MOST cited page in Copilot answers,
// 9 of 20 citations. Its title is the literal question a searcher types and
// the page answers it at once; the other cited pages share that shape
// (/retailers/meijer.html, "Does Meijer Sell Pokemon Cards?", and
// /expansions.html). Every page here already had the question as its title and
// h1. What they did not have was the ANSWER: each lede opened with a
// description ("A metal tin with a promo card and a few packs") and the meta
// description repeated the question and promised "what it holds" instead of
// saying it. An answer engine quotes the first sentence that answers, and on
// these pages no sentence near the top carried a number.
//
// SO THE LEDE'S FIRST SENTENCE, THE META DESCRIPTION AND og:description ALL
// LEAD WITH THE ANSWER: the sourced pack count and contents from
// data/pack-counts-current.json, the file /how-many-packs.html prints with a
// source on every number. Each sentence is BUILT FROM THE RECORD'S OWN FIELDS
// and checks that every extra it names is in that record's alsoIncludes. A
// record that disappears or loses its number drops the answer, the build says
// so, and the page falls back to its old lede rather than printing a figure
// nobody can trace.
//
// THE BLURB TRAP ABOVE STILL HOLDS. These are counts for CURRENT English
// releases, which is the data file's own scope, and the note under the lede
// says so and names the source and the read date. None of it is a claim about a
// particular set on the page. Where the file says a count varies (tins, UPCs,
// collection boxes, the two products under the ex-premium tag) the sentence
// gives the range or names the product, following that file's own traps. No
// pull rates: CLAUDE.md's rule is "confirmed or nothing", and nothing here is a
// rate.
//
// THREE PAGES HAVE NO ANSWER, ON PURPOSE. The Japanese, Korean and Chinese
// packs have no sourced per-language count anywhere in the repo (see the note
// inside USUALLY), so they keep their descriptive lede. single-pack was a
// fourth, held back because it was the page that earned the citations, and it
// was the weakest lede of them all: "One booster pack, bought loose off a shelf
// or a peg" never said what is IN a pack. The owner said to give it the answer
// on 30 September 2026. Its two facts are both first-party: 10 cards, 1 Basic
// Energy and a code card from Pokemon Center's own listing (the Booster Bundle
// record's cardsPerPack), and the 30th Celebration pack from TPCi's June 1,
// 2026 press release (data/30th.json, set.packContents).
const PACK_COUNTS = JSON.parse(await readFile(join(ROOT, "data/pack-counts-current.json"), "utf8"));
const pc = (prefix) =>
  (PACK_COUNTS.products || []).find((p) => String(p.productName || "").startsWith(prefix)) || null;
const num = (x) => (typeof x === "number" && x > 0 ? x : null);
// True only when the record itself lists this extra. A sentence that names
// "65 card sleeves" must be standing on a record that says 65 card sleeves.
const lists = (rec, ...bits) =>
  bits.every((b) => (rec?.alsoIncludes || []).some((s) => String(s).toLowerCase().includes(b.toLowerCase())));
const COLLECTION_PATTERN = PRODUCT_TYPES.find((p) => p.id === "collection-box")?.pattern;

// Each returns { text, tail, recs, caveat } or null. "text" is the answer and
// must stay under about 158 characters, because clipMeta keeps whole sentences
// and the answer is the sentence the search result has to carry. "tail" is the
// existing lede's remaining point, kept where it still says something the
// answer does not.
const T30 = JSON.parse(await readFile(join(ROOT, "data/30th.json"), "utf8"));
const ANSWERS = {
  "single-pack": () => {
    const b = pc("Booster Bundle");
    const note = String(b?.cardsPerPackNote || "");
    const t30 = String(T30?.set?.packContents || "");
    // Every figure in the sentence has to be standing in the record it came
    // from, so a reworded note or press line drops the answer rather than
    // leaving a number nobody can trace.
    if (num(b?.cardsPerPack) !== 10 || !/1 Basic Energy/.test(note) || !/code card/.test(note)) return null;
    if (!/^Five foil cards, one foil basic Energy/.test(t30)) return null;
    return {
      recs: [b],
      text:
        `A current English booster pack holds ${b.cardsPerPack} cards, 1 Basic Energy and a code card; ` +
        `a 30th Celebration pack holds 5 foil cards and a foil Energy.`,
      tail: "This page is about buying one loose, off a shelf or a peg.",
      caveat: "The 30th Celebration contents are from The Pokemon Company's June 1, 2026 press release",
    };
  },
  etb: () => {
    const std = pc("Elite Trainer Box");
    const pcb = pc("Pokemon Center Elite Trainer Box");
    if (!num(std?.packs) || !num(pcb?.packs)) return null;
    if (!lists(std, "promo", "65 card sleeves", "energy", "dice", "collector's box")) return null;
    return {
      recs: [std, pcb],
      text:
        `A current Elite Trainer Box holds ${std.packs} booster packs, a foil promo card, 65 sleeves, ` +
        `Energy cards, dice and a collector's box; Pokemon Center's edition holds ${pcb.packs}.`,
      // The second sentence of USUALLY.etb, which that entry's own comment says
      // stays. It is still true: the answer is scoped to current boxes.
      tail: "The pack count has changed over the years, so check the box you are actually buying.",
    };
  },
  bundle: () => {
    const b = pc("Booster Bundle");
    if (!num(b?.packs) || (b.alsoIncludes || []).length) return null;
    return {
      recs: [b],
      text: `A Booster Bundle holds ${b.packs} booster packs and nothing else: no sleeves, no dice, no promo card.`,
      tail: "It is usually the cheapest way to buy several packs at once.",
    };
  },
  blister: () => {
    const three = pc("Three-Booster Blister");
    const one = pc("Checklane Blister");
    if (!num(three?.packs) || !num(one?.packs)) return null;
    if (!lists(three, "promo", "coin") || !lists(one, "promo", "coin")) return null;
    return {
      recs: [three, one],
      text:
        `A Pokemon blister holds ${one.packs} or ${three.packs} booster packs with a foil promo card and a coin: ` +
        `${three.packs} in a Three-Booster Blister, ${one.packs} in a checklane blister.`,
      tail: "It hangs on a peg rather than sitting on a shelf.",
      // The disagreement recorded on the blister entry, said out loud rather
      // than resolved by picking the retailer that agrees with the sentence.
      caveat:
        "Blisters have no pokemon.com page, and the two listings disagree on one point: GameStop's " +
        "three-pack blister names the promo and the coin, Target's names only the packs",
    };
  },
  tin: () => {
    const std = pc("Standard collector tin");
    const mini = pc("Mini Tin");
    const stack = pc("Stacking Tin");
    if (!num(std?.packs) || !num(mini?.packs) || !num(stack?.packs) || !lists(std, "promo")) return null;
    // The count CHANGED between years, and the data file's instruction is to
    // state the current one and date it. Both years come off packsByProduct.
    const byYear = new Map();
    for (const p of std.packsByProduct || []) {
      const y = String(p.released || "").slice(0, 4);
      if (y && num(p.packs)) byYear.set(y, p.packs);
    }
    const nowYear = [...byYear.entries()].filter(([, n]) => n === std.packs).map(([y]) => y).sort().pop();
    const was = [...byYear.entries()].filter(([, n]) => n !== std.packs).sort().pop();
    if (!nowYear) return null;
    const all = [mini.packs, stack.packs, std.packs, ...(was ? [was[1]] : [])];
    return {
      recs: [std, mini, stack],
      text:
        `A Pokemon tin holds ${Math.min(...all)} to ${Math.max(...all)} booster packs: a Mini Tin has ${mini.packs}, ` +
        `a Stacking Tin ${stack.packs}, and a standard tin ${std.packs} in ${nowYear}${
          was ? ` (${was[1]} in ${was[0]})` : ""
        } plus a foil promo card.`,
      tail: "The tin outlives the cards and is the reason a lot of people buy them.",
    };
  },
  "poke-ball-tin": () => {
    const t = pc("Poke Ball Tin");
    if (!num(t?.packs) || !lists(t, "2 sticker sheets")) return null;
    return {
      recs: [t],
      text: `A current Poke Ball Tin holds ${t.packs} booster packs and 2 sticker sheets.`,
      // Pokemon Center's own wording on that record: "These tins carry
      // mixed-expansion packs", and the packs "vary by product".
      tail: "The packs inside can come from different sets.",
    };
  },
  "knock-out": () => {
    const k = pc("Knock Out Collection");
    if (!num(k?.packs) || !lists(k, "foil card", "sticker sheet", "code card")) return null;
    // The data file asks for "as of the January 2025 release" rather than
    // implying a live line, and names that release in its source title.
    if (!(k.sources || []).some((s) => /Jan 2025/.test(s.title || ""))) return null;
    // NOT "THE NEWEST EDITION" ANY MORE. (14 October 2026.) The tail said the
    // January 2025 release "was the newest edition on pokemon.com when the count
    // was read", which was true on August 15, 2026 and read as a present-tense
    // claim on a page that lists the channel opening the 30th Celebration
    // Knock Out Collection in October. That edition is in data/30th.json, from
    // TPCi's own product lineup, so it is named off that record and its
    // different contents said, rather than the old line left to contradict the
    // rip list below it. No record, no sentence.
    const ko30 = (T30?.products || []).find((p) => p.name === "Knock Out Collection");
    const ko30Line =
      ko30 && num(ko30.packs) && ko30.note
        ? `The 30th Celebration edition that followed in ${new Date(`${ko30.date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" })} ` +
          `also holds ${ko30.packs} packs, and lists ${String(ko30.note).replace(/^A /, "a ").replace(/\.$/, "")} with them.`
        : "";
    return {
      recs: [k],
      text:
        `A Knock Out Collection holds ${k.packs} booster packs, a foil card (a choice of two characters), ` +
        `a sticker sheet and a code card, as of the January 2025 release.`,
      // Kept from USUALLY. It is the owner's line, not the data file's, and is
      // flagged for him rather than dropped.
      tail: [ko30Line, "They turn up at Target and Walmart more than anywhere else."].filter(Boolean).join(" "),
    };
  },
  "ex-premium": () => {
    const prem = pc("ex Premium Collection");
    const box = pc("ex Box");
    if (!num(prem?.packs) || !num(box?.packs) || !lists(prem, "promo", "lenticular", "tech sticker")) return null;
    return {
      recs: [prem, box],
      // "also filed here" because shared/taxonomy.mjs folds the ex Box into
      // this tag on purpose, and the two differ by four packs. Saying one
      // number for both is the trap the data file names first.
      text:
        `A current ex Premium Collection holds ${prem.packs} booster packs, a foil promo, an oversize lenticular ` +
        `card and a tech sticker; an ex Box, also filed here, holds ${box.packs}.`,
      tail: "Both are built around one ex card.",
    };
  },
  upc: () => {
    const u = pc("Ultra-Premium Collection");
    const rows = (u?.packsByProduct || []).filter((p) => num(p.packs));
    if (rows.length < 2 || !lists(u, "promo", "playmat", "deck box", "coin", "dice")) return null;
    const lo = Math.min(...rows.map((p) => p.packs));
    const hi = Math.max(...rows.map((p) => p.packs));
    const top = rows.find((p) => p.packs === hi);
    const rest = [...new Set(rows.filter((p) => p !== top).map((p) => p.packs))].sort((a, b) => a - b);
    return {
      recs: [u],
      text:
        `An Ultra Premium Collection holds ${lo} to ${hi} booster packs depending on which one it is, plus ` +
        `2 to 3 foil promo cards, a playmat, a deck box, a coin and dice.`,
      // "dated", not "due" or "released": the 30th Celebration box is dated
      // after the day the file was read, and this word is true on both sides
      // of that date, so the build needs no clock.
      tail: `The ${hi}-pack one is the ${String(top.product).replace(/\s*\(.*\)\s*$/, "")}, dated ${longDate(
        top.released
      )}; the others hold ${rest.join(" or ")}. There is no single count, so buy one by its full name.`,
    };
  },
  "collection-box": () => {
    const c = pc("Collection boxes");
    // ONLY PRODUCTS THIS PAGE'S OWN TAG WOULD CATCH. The data file's
    // collection-box family also holds a Surprise Box, a Collector Chest and a
    // Binder Collection, and shared/taxonomy.mjs files none of those here, so
    // quoting them would describe products this page never lists.
    const mine = (c?.packsByProduct || []).filter(
      (p) => num(p.packs) && COLLECTION_PATTERN && COLLECTION_PATTERN.test(p.product || "")
    );
    if (!mine.length) return null;
    const ex = mine[0];
    return {
      recs: [c],
      text:
        `A Pokemon collection box holds a few booster packs plus promos, and the count changes by box: ` +
        `the ${ex.product} holds ${ex.packs}.`,
      tail: "The contents vary more than any other product here.",
    };
  },
};

const ANSWER_MISSES = [];
const answerFor = (id) => {
  const f = ANSWERS[id];
  if (!f) return null;
  const a = f();
  if (!a) ANSWER_MISSES.push(id);
  return a;
};

// Where the counts in an answer came from, for the note under the lede. Read
// off the sources that back the fields the sentence used, never typed.
const joinAnd = (xs) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const answerSource = (a) => {
  const srcs = a.recs.flatMap((r) =>
    (r.sources || []).filter((s) =>
      (s.supports || []).some((k) => k === "packs" || k === "packsByProduct" || k === "alsoIncludes")
    )
  );
  // THE MANUFACTURER WINS WHERE IT SPEAKS. The ETB count is on four pokemon.com
  // pages AND a Target listing; crediting Target there would name the weaker
  // source for a number the stronger one states. Retailers are named only where
  // no official page backs the count at all, which is the blister.
  const official = (p) => /^(pokemon\.com|Pokemon Center)$/.test(p);
  const pubs = [...new Set(srcs.map((s) => String(s.publisher || "").replace(/\s*\(.*\)\s*$/, "")))];
  const date = srcs.map((s) => s.readAt).filter(Boolean).sort().pop() || PACK_COUNTS.readAt;
  const from = pubs.some(official)
    ? "The Pokemon Company's own product pages"
    : `the ${joinAnd(pubs)} listings`;
  return { from, date };
};

// THE PRICE HALF OF THE ANSWER, off the table on the same page. The title says
// "Price", and the answer to it sat a screen below the fold in a 29 row table.
// A range with its read date is the table's own first and last rows, so it
// cannot disagree with anything under it.
const priceSentence = (e) => {
  if (!e.prices.length) return "";
  const ms = e.prices.map((r) => r.market);
  return `Sealed, it sells for ${moneyExact(Math.min(...ms))} to ${moneyExact(
    Math.max(...ms)
  )} on TCGplayer depending on the set, at market price read ${longDate(prod.checked)}.`;
};

// "Pokemon" in the question where it fits, because it is in the question as
// typed ("what is in a pokemon elite trainer box"). Kept under the ~580px cut
// the titles section of CLAUDE.md measures: 61 characters is where these
// titles reach about 568px at 20px Arial, so a longer one keeps the old
// wording. single-pack, tin and poke-ball-tin are not in this map: the first is
// the cited page, the second already says Pokemon, the third already says Poke.
const ASKS_POKEMON = {
  etb: "What is in a Pokemon Elite Trainer Box?",
  bundle: "What is in a Pokemon Booster Bundle?",
  blister: "What is in a Pokemon blister pack?",
  "collection-box": "What is in a Pokemon collection box?",
  "ex-premium": "What is in a Pokemon ex Premium Collection?",
  upc: "What is in a Pokemon Ultra Premium Collection?",
  "knock-out": "What is in a Pokemon Knock Out Collection?",
  "japanese-pack": "What is in a Japanese Pokemon booster pack?",
  "korean-pack": "What is in a Korean Pokemon booster pack?",
  "chinese-pack": "What is in a Chinese Pokemon booster pack?",
};
const TITLE_MAX_CHARS = 61;
// "Price and" ONLY WHERE THE PAGE HAS A PRICE. Seven of these titles read
// "Price and N Openings" over a body saying "No price table here", which is the
// same false promise the description comment in the per-product loop removed
// from the snippet in August. The title is the bigger promise of the two.
const titleTail = (e) =>
  `${e.prices.length ? "Price and " : ""}${e.vids.length} Opening${e.vids.length === 1 ? "" : "s"}`;
const askFor = (e) => {
  const plain = ASKS[e.id] || `What is in a ${e.label}?`;
  const pk = ASKS_POKEMON[e.id];
  return pk && `${pk} ${titleTail(e)}`.length <= TITLE_MAX_CHARS ? pk : plain;
};

// TITLE CASE FOR THE <title> AND og:title, AND ONLY THERE (11 November 2026).
// Every other root page's title is title case; these fourteen read "What is in
// a Pokemon blister pack? Price and 16 Openings", half and half in one line.
// The h1 and the search index keep askFor() as the question it is. Short
// joining words stay lower case, and so does "ex", which Pokemon writes that
// way on the box. A word that already has a capital is left exactly as typed.
const TITLE_SMALL = new Set(["a", "an", "and", "in", "of", "the", "ex"]);
const titleCaseAsk = (s) =>
  s
    .split(" ")
    .map((w, i) => (i > 0 && TITLE_SMALL.has(w) ? w : /^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");

const LABEL =new Map(PRODUCT_TYPES.map((p) => [p.id, p.label]));

// THE CODE CARD LINE, and the reason it is not on every page here.
//
// Every pack counted on this site also produced a code card, which is the one
// thing in a booster these pages never mention. It is one sentence and a link,
// deliberately: a reader on an ETB page is mid-question and does not need a
// second pitch.
//
// IT IS ONLY ON THE ENGLISH PRODUCT PAGES. data/tcg-live.json records that
// nothing was found in either direction on whether a Japanese, Korean or Chinese
// pack carries a code the English client takes, so the three foreign pack pages
// get nothing rather than a hedge. The index says "English booster pack" out
// loud for the same reason, because its total covers all of them.
//
// IT AGREES WITH ITS OWN PACK COUNT. Written as a fixed string it read "Every
// one of THOSE PACKS had a code card in it as well" on /openings/etb.html, above
// a lede saying one pack was counted. A count that is derived can be 1, and the
// day the 244 inferred pack counts were withheld it became 1 on every page that
// still had one.
const FOREIGN_PACKS = new Set(["japanese-pack", "korean-pack", "chinese-pack"]);
const codeLine = (packs) =>
  packs === 1
    ? ' That pack had a code card in it as well: <a href="/tcg-live.html">what the code' +
      " card actually gets you</a>."
    : ' Every one of those packs had a code card in it as well: <a href="/tcg-live.html">what the code' +
      " card actually gets you</a>.";

// Splitting on ". " returns the WHOLE string when there is only one sentence,
// full stop included, so appending another gave ten cards a doubled period.
const firstSentence = (t) => {
  const i = t.indexOf(". ");
  return i === -1 ? t : `${t.slice(0, i)}.`;
};

// Which product ids take "an". Deliberately a list and not a first-letter
// test: "UPC" begins with a vowel and takes "a", because it is read out as
// letters. Thirteen labels is few enough to just be right about.
//
// IT WAS ONLY BEING ASKED IN ONE OF THE TWO PLACES THAT NEEDED IT. The index
// card's alt text hard coded "a" and shipped "One example of a Elite Trainer
// Box" and "One example of a ex Premium Collection" on /openings/index.html,
// where nothing but a screen reader ever met it. cardShot calls this now. If a
// third emitter grows a label in a sentence, call this rather than typing "a".
const AN = new Set(["etb", "ex-premium", "ex-box"]);
const article = (id) => (AN.has(id) ? "an" : "a");

// ---------------------------------------------------------------- gather
const byProduct = new Map();
for (const v of videos) {
  for (const p of v.products || []) {
    if (!byProduct.has(p)) byProduct.set(p, []);
    byProduct.get(p).push(v);
  }
}

// Prices for a kind, one row per set that sells it.
//
// THE SET COLUMN SAYS WHAT THIS SITE CALLS THE SET, NOT WHAT TCGPLAYER CALLS IT.
//
// `s.tcgSet` is TCGplayer's own catalogue string and it exists for exactly one
// reason: shared/tcgplayer.mjs maps our ids onto it so the sync can find the
// right products, because their fuzzy search is confidently wrong (the comment
// at the top of that file has the details). It is a lookup key. It was never
// meant to be printed, and printing it put "SV: Scarlet & Violet 151",
// "SV01: Scarlet & Violet Base Set", "ME05: Pitch Black" and "Pokemon GO" into
// a table sitting a few hundred pixels above a rip list on the SAME PAGE that
// says "151", "Scarlet & Violet", "Pitch Black" and "Pokémon GO". /pack-prices
// and /expansions.html both name the same sets the site's way off sets.json.
//
// SET_NAME is the same taxonomy label the rip list below already uses, so the
// two halves of this page cannot drift. Note that it carries "Pokémon GO" with
// the accent: that is the official proper name and is deliberate, and the
// accent is dropped only in the site's own prose. Do not flatten it.
//
// `s.tcgSet` remains the fallback because a set present in products.json but
// absent from the taxonomy still has to render as something, and TCGplayer's
// string is at least a name rather than a slug.
const pricesFor = (id) => {
  const kind = KIND[id];
  if (!kind) return [];
  const rows = [];
  for (const [sid, s] of Object.entries(prod.sets || {})) {
    const hit = (s.products || []).find((x) => x.kind === kind);
    if (hit && typeof hit.market === "number") {
      rows.push({
        sid,
        name: SET_NAME.get(sid) || s.tcgSet || sid,
        market: hit.market, low: hit.low, listings: hit.listings, url: hit.url,
        // The photo of the exact product this row prices. DEAD is checked here
        // rather than behind an onerror: 4 TCGplayer urls answer 403 and the
        // page paid for the round trip to find that out.
        thumb: hit.thumb && !DEAD.has(hit.thumb) ? hit.thumb : "",
        large: hit.image || "",
        product: hit.name || "",
      });
    }
  }
  return rows.sort((a, b) => b.market - a.market);
};

// Which sets a kind was opened from, and how much of each.
//
// A RIP TAGGED WITH TWO SETS COUNTS UNDER BOTH, and a rip tagged with NO set is
// in the opening count and in none of these rows. Both are why the column and
// the stat tile above it differ, in opposite directions, and which one wins is
// different on every product. setBandSum() below derives the sentence that says
// so; do not replace it with a fixed one, and read its comment before touching
// either. THIS COMMENT USED TO NAME ONLY THE FIRST EFFECT and the band's copy
// was written off it, which is how ten of thirteen pages came to assert that
// their own column adds up to more than it does.
//
// Packs are summed the same way, and are 0 for whole kinds: nothing in
// videos.json records a pack count for an ex Premium Collection, so those rows
// print openings only rather than a zero that reads as "no packs in it".
// EVERY SET ON A MULTI-SET RIP WAS CHARGED THE WHOLE VIDEO'S PACK COUNT, and
// that is 31 wrong figures across seven of these pages. `row.packs += v.packs`
// is right for a rip that opened one set and is a straight multiplication for a
// rip that opened five: kj7532tb0_I is an 18-pack UPC across five expansions,
// so the set column on /openings/upc.html summed to NINETY against that page's
// own tile reading "18 Packs counted, across 1 opening". The page even carries
// a reconciliation note, and it reconciles the OPENINGS column only, so the
// figure it does not mention is the one that was wrong.
//
// THE CORRECT SPLIT WAS ALREADY IN THE FILE AND NOTHING HERE ASKED FOR IT.
// videos.json carries `setPacks`, which is what the sheet's own "Set - N Packs"
// cells parse into, and build-luck.mjs has been using it all along. All 24
// multi-set rips carry one. That UPC splits 4/4/4/4/2.
//
// A `{set: null}` ENTRY IS SKIPPED ON PURPOSE. setPacks records the promo pack
// inside a First Partner box with no set id, because it genuinely belongs to no
// expansion; it counts toward the video's own total and cannot be charged to a
// set row. The same null is why the set column may sum to slightly less than
// the page tile, which is now a real fact about the products rather than an
// error, and the run prints it.
//
// FALLBACK, AND WHY IT IS NOT `v.packs`: where a rip names several sets and
// carries no split, nothing here can say which pack came from where, so it adds
// nothing and is reported. Charging the full count to each was the bug.
const setRowsFor = (vids) => {
  const by = new Map();
  let unattributed = 0;
  for (const v of vids) {
    const split = new Map();
    for (const sp of v.setPacks || []) {
      if (!sp.set) continue;
      split.set(sp.set, (split.get(sp.set) || 0) + (Number(sp.packs) || 0));
    }
    const sids = v.sets || [];
    for (const sid of sids) {
      const row = by.get(sid) || { sid, openings: 0, packs: 0 };
      row.openings += 1;
      if (split.has(sid)) row.packs += split.get(sid);
      else if (sids.length === 1) row.packs += v.packs || 0;
      else unattributed += 1;
      by.set(sid, row);
    }
  }
  if (unattributed) {
    console.log(`  ${unattributed} set row(s) on a multi-set rip carry no per-set pack count and add nothing to the packs column`);
  }
  const rows = [...by.values()].sort((a, b) => b.openings - a.openings || b.packs - a.packs);
  const top = Math.max(1, ...rows.map((r) => r.openings));
  return rows.map((r) => {
    const intl = INTL[r.sid];
    return {
      ...r,
      // The taxonomy label, which is what the rip list on this same page uses,
      // so the two halves cannot drift. It carries the "(JP)" and "(KR)" tails.
      name: SET_NAME.get(r.sid) || r.sid,
      // The set whose LOGO is drawn. For an English set that is itself; for a
      // Japanese or Korean one it is the English set it corresponds to, because
      // no non-English set has logo art anywhere this repo can reach.
      logoSet: intl ? intl.equivalent : r.sid,
      enName: intl && intl.equivalent ? SET_NAME.get(intl.equivalent) || intl.equivalent : "",
      exclusive: Boolean(intl && !intl.equivalent),
      pct: Math.round((r.openings / top) * 100),
    };
  });
};

const entries = [...byProduct.entries()]
  .map(([id, vids]) => {
    const packs = vids.reduce((n, v) => n + (v.packs || 0), 0);
    const withPacks = vids.filter((v) => v.packs).length;
    const sets = new Set(vids.flatMap((v) => v.sets || []));
    return {
      id, vids, packs, withPacks, sets, setRows: setRowsFor(vids),
      prices: pricesFor(id), label: LABEL.get(id) || id,
    };
  })
  .filter((e) => e.vids.length)
  .sort((a, b) => b.vids.length - a.vids.length);

// ---------------------------------------------------------------- render
// EVERY LINK ON A PAGE HAS TO SAY WHERE IT GOES ON ITS OWN. ripLabel numbers a
// rip only when the title or description happens to carry a "#n", so on a page
// listing 62 Elite Trainer Boxes a lot of them come out as the same string.
// Sixty identical "Chaos Rising ETB" links is bad for a reader scanning and
// worse for anybody tabbing through with a screen reader, which announces link
// text with no surrounding context.
//
// So: take the derived label, and where two rips share one, add the date. Where
// that STILL collides, which happens when two of the same product from the same
// set went up on one day, fall back to the video's own full title, which is
// unique by construction. Same escalation build-playlists.mjs uses.
// `v.description` DOES NOT EXIST AND HAS NEVER EXISTED ON A VIDEO RECORD.
//
// This line used to read `ripLabel(v, SET_NAME, v.description)`. None of the 313
// records in public/data/videos.json carries a `description` key: the
// descriptions live in data/descriptions.json, which this builder does not open.
// So the third argument was `undefined` on every call, and `undefined` is
// exactly what ripLabel treats as "no description available". Same shape as the
// no-scan `.tcgdex` read: a key that is not there, a fallback that looks like a
// legitimate empty, and a silence.
//
// It cost real text. The pack number in a label comes from the title OR the
// description, and 41 of the 286 stamped labels get their #N from the
// description alone. Those 41 rips read "Pitch Black ETB #7" on the home page,
// /videos.html and their playlist page, all of which use the stamped `v.label`,
// and "Pitch Black ETB" here. One rip, two names, on one site.
//
// It also made the page worse in a second way. labelsFor escalates to a date
// and then to the full YouTube title whenever two rips share a label, so losing
// the numbers created collisions that were not there: 95 colliding rows became
// 124.
//
// stamp-labels.mjs is the ONE writer of `v.label` and it runs before every page
// builder in build-all.mjs, which is why it exists. Read the stamp, the way
// build-playlists.mjs and build-proto.mjs already do, rather than re-deriving it
// here from an argument this file cannot supply.
function labelsFor(vids) {
  const base = new Map(vids.map((v) => [v.id, v.label || v.siteTitle || v.title]));
  // A rip with a set and a product tag always gets a stamped label. If none of
  // them has one, stamp-labels.mjs did not run, and every tile on these pages is
  // about to fall back to its YouTube title: "This ETB is BREAKING me! 🌑💀" on a
  // grid of twenty, which is the thing ripLabel exists to prevent.
  if (vids.length && !vids.some((v) => v.label)) {
    throw new Error(
      `build-openings: not one of ${vids.length} rips carries a stamped \`label\`, so every ` +
        `tile would fall back to its raw YouTube title. Run node scripts/stamp-labels.mjs ` +
        `first; build-all.mjs runs it before every page builder for this reason.`
    );
  }
  const seen = new Map();
  for (const l of base.values()) seen.set(l, (seen.get(l) || 0) + 1);

  const dated = new Map(
    vids.map((v) => {
      const l = base.get(v.id);
      return [v.id, seen.get(l) > 1 && v.published ? `${l}, ${shortDate(v.published)}` : l];
    })
  );
  const after = new Map();
  for (const l of dated.values()) after.set(l, (after.get(l) || 0) + 1);

  return new Map(
    vids.map((v) => [v.id, after.get(dated.get(v.id)) > 1 ? v.siteTitle || v.title : dated.get(v.id)])
  );
}

const ripRow = (labels) => (v) => {
  const label = labels.get(v.id);
  const dateInLabel = Boolean(v.published && label.includes(shortDate(v.published)));
  const bits = [
    dateInLabel ? "" : v.published ? esc(shortDate(v.published)) : "",
    v.packs ? `${v.packs} pack${v.packs === 1 ? "" : "s"}` : "",
  ].filter(Boolean);
  return `        <li><a href="/${esc(v.path)}">${esc(label)}</a>${
    bits.length ? `\n          <span>${bits.join(" &bull; ")}</span>` : ""
  }</li>`;
};

// Which sets have a guide to link to. Every set tagged on a video has one
// today, including all thirteen Japanese, Korean and Chinese ones, but a link
// emitted for a page that is not there is a 404 the check catches late, so it
// is read rather than assumed. A row with no guide still renders, unlinked.
const setPages = new Set(
  (await readdir(join(ROOT, "public/sets")).catch(() => []))
    .filter((f) => f.endsWith(".html") && f !== "index.html")
    .map((f) => f.slice(0, -5))
);

// ------------------------------------------------------ the runs of this kind
//
// A VISUAL QA PASS ASKED FOR THUMBNAILS ON THE RIP LIST ABOVE. THEY ARE THE
// WRONG PICTURE AND THE ARITHMETIC IS WHAT SAYS SO, 21 August 2026.
//
// THE PREMISE WAS "every other list of rips on this site shows the video's
// thumbnail", AND NO LIST ON THIS SITE SHOWS THE VIDEO'S THUMBNAIL. The only
// i.ytimg.com string in the tree is the poster behind the pack on a rip page
// and the VideoObject schema beside it (see build-pages.mjs). Every LIST shows
// PACK WRAPPER ART, which is keyed to the SET and not to the video, and
// ui.css says beside .art-none, in as many words, that the YouTube poster frame
// is never used because it is usually the pulled card and spoils the video
// before you press play. That rule is site wide and this page does not get to
// break it.
//
// SO THE THUMBNAIL ON OFFER IS THE SET'S WRAPPER, AND ON THESE PAGES IT
// REPEATS. Counted off videos.json with tileSet()'s own rule from
// build-pages.mjs, rips against DISTINCT wrapper files:
//
//       single-pack   93 rips  15 files    etb          57 rips   5 files
//       bundle        54 rips   5 files    ex-premium   48 rips   6 files
//       japanese-pack 15 rips   1 file     collection-box 13 rips 4 files
//
// So /openings/etb.html would draw twenty-one identical Chaos Rising wrappers
// in one column, and /openings/japanese-pack.html fifteen identical copies of
// the generic default wrapper. That is the "eleven identical Trubbishes" the
// pictureless block below refuses, at five times the scale. build-pages.mjs hit
// the same wall in "More from BOX" and its answer is written there: the tiles
// are NUMBERED, not titled, because a band about one box in sequence is the one
// place where an identical wrapper on every tile is the point. A hub page about
// a KIND across fifteen sets is the opposite of that.
//
// AND IT WOULD COST TWO RENDER BLOCKING REQUESTS THIS FILE DELIBERATELY DROPPED.
// The wrappers are CSS backgrounds, so a wrapper tile needs packs.css back, and
// a tile that does not play in place needs packplayer.js: about 11.9KB gzipped
// on all fourteen pages, which is the note at the top of this file read
// backwards.
//
// WHAT THE REVIEWER ACTUALLY SAW IS REAL, AND THE OWNER NAMED IT FIRST. Looking at
// twelve rows of this same shape on /sets/pitch-black.html on 20 August: "right
// now its just a list of text, looks pretty big and boring". The rip list here
// is that at scale, 57 rows differing in one digit on the ETB page and 93 on
// single packs, and the fix that shipped for it is .ripcount and .runrows in
// build-set-pages.mjs: a route with a picture on it, above the list.
//
// THE OPENINGS PAGES NEVER GOT THAT FIX, AND THE JOIN IT NEEDS ALREADY EXISTS.
// build-set-pages.mjs asks which playlists are a run OF ONE SET. The same file
// answers which are a run OF ONE PRODUCT, which nobody had asked, and 5 of the
// 22 playlists are an ETB run, 4 a bundle run, 4 a single pack run and 1 a
// blister run: 51 of the 57 ETB rips and 48 of the 54 bundle rips sit inside
// one. The picture is data/playlist-covers.json, the sealed product photograph
// /playlists.html and 22 set guides already draw at this same 60x45.
//
// THE LIST STAYS. On a set guide the count was already on the page twice, so
// twelve rows could go. Here the list of every opening of a kind IS the thing
// this page has that nobody else does (see the header of this file), so the
// band is ADDED ABOVE IT and nothing is removed.
//
// FOUR PAGES GAIN IT AND TEN DO NOT, WHICH IS THE POINT OF ASKING RATHER THAN
// DECIDING BY LENGTH. ex Premium Collections are the third longest list here
// and every playlist touching them is mixed, so that page has no run and gets
// no band. /openings/chinese-pack.html has one rip and no run, so the Trubbish
// empty state below is untouched; runBand is in the pictureless test anyway, so
// the day a pictureless page gains a run the mascot leaves on its own.
//
// EVERY RULE BELOW IS build-set-pages.mjs's, mirrored deliberately: n is
// RESOLVED videos and never the playlist's own count, which includes private
// and deleted entries; sec is printed only where the playlist page itself
// prints it, more than one video and every one timed; no path means no page to
// link to, which shipped as href="/undefined" once already.
const PLAYLISTS =
  JSON.parse(
    await readFile(join(ROOT, "public/data/playlists.json"), "utf8").catch(() => '{"playlists":[]}')
  ).playlists || [];
const PL_COVERS =
  JSON.parse(await readFile(join(ROOT, "data/playlist-covers.json"), "utf8").catch(() => "{}"))
    .covers || {};
const videoById = new Map(videos.map((v) => [v.id, v]));

const runsByKind = new Map();
for (const p of PLAYLISTS) {
  if (!p.path) continue;
  const vids = (p.videoIds || []).map((id) => videoById.get(id)).filter(Boolean);
  if (!vids.length) continue;
  const kinds = new Set();
  for (const v of vids) for (const k of v.products || []) kinds.add(k);
  if (kinds.size !== 1) continue;
  const sets = new Set();
  for (const v of vids) for (const s of v.sets || []) sets.add(s);
  const one = sets.size === 1 ? [...sets][0] : null;
  const cover = PL_COVERS[p.id] || null;
  const kind = [...kinds][0];
  if (!runsByKind.has(kind)) runsByKind.set(kind, []);
  runsByKind.get(kind).push({
    title: p.title,
    path: p.path,
    n: vids.length,
    ids: new Set(vids.map((v) => v.id)),
    sec: vids.reduce((a, v) => a + (v.duration || 0), 0),
    timed: vids.length > 1 && vids.every((v) => v.duration),
    img: cover && cover.webp ? cover.webp : null,
    // cover.alt IS DELIBERATELY NOT READ. See the alt="" note in runBand.
    // The English set whose logo stands in when a run has no cover photograph,
    // which is one run in the tree today. It is the same substitution the set
    // band above makes for a Japanese or Korean row, and on these pages it is
    // free: the set band has already fetched that exact -sm.webp url.
    logoSet: one ? (INTL[one] ? INTL[one].equivalent : one) : null,
  });
}
for (const list of runsByKind.values()) list.sort((a, b) => b.n - a.n || b.sec - a.sec);

// m:ss, copied from build-set-pages.mjs and build-playlists.mjs so all three
// spell a runtime the same way. Deliberately not rounded to "8 min": it is the
// sum of the chips printed on the page it points at, in those chips' notation,
// so a reader can check it.
const clockMS = (sec) => (sec ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` : "");

// THE BRAND TAIL COMES OFF, THE SET NAME DOES NOT, AND THAT SPLIT IS THE POINT.
//
// Eight of the owner's playlist titles end "| Garbage Rips 585", and this site's own
// rule is that no page title carries that suffix (see the head() comment in the
// per-product loop, and build-set-pages.mjs's runTitle, whose regex this is).
// Three ETB runs would otherwise read "...Pack Series | Garbage Rips 585" on a
// page whose masthead says Garbage Rips 585 two inches above them.
//
// runTitle ALSO strips the SET name, and copying that here would be wrong. On a
// set guide every run is the same set, so the set is the repeated word and the
// product is what varies; on a product page it is exactly the other way round,
// and "ETB Opening Series" five times over says nothing. Same inversion the
// one-rip-per-kind list on the index already documents: whichever half the
// heading has already said is the half that goes.
//
// THE EMOJI STAY. They are the owner's, /playlists.html and the 22 set guides print
// them, and noWidowEmoji is the shared fix for the one thing they do wrong,
// which is stranding a lone diamond on a line of its own in a 288px row.
const runTitle = (t) => String(t).replace(/\s*\|\s*Garbage Rips 585\s*$/i, "").trim();

/**
 * The runs of one kind of product, or "" where there are none.
 *
 * ONE LINK PER ROW wrapping the picture and both lines of text, the same rule
 * .op-sr and .op-c on this page already follow: two links to one destination in
 * one row is two tab stops and two announcements of the same thing.
 *
 * THE HEADER LINE IS COUNTED, NEVER TYPED. It says how many of the openings
 * listed under it are inside a run, because on the ETB page that is 51 of 57
 * and on the blister page it is 2 of 13, and a line reading "one run of these,
 * and it plays here in order" over a thirteen row list implies the run is the
 * list. Same discipline as setBandSum above, for the same reason.
 *
 * NO .ripcount HERE, and that is the one thing this band does NOT copy from the
 * set guides. The count is already on this page as the first .op-f tile, and the
 * set guide's own comment is that a third recital of a number the page prints
 * twice was that section's whole content.
 */
function runBand(e) {
  const runs = runsByKind.get(e.id) || [];
  if (!runs.length) return "";
  const inRun = e.vids.filter((v) => runs.some((r) => r.ids.has(v.id))).length;
  const rows = runs
    .map((r) => {
      // alt="" AND NOT THE COVER'S OWN ALT, WHICH IS WHERE THIS PARTS COMPANY
      // WITH build-set-pages.mjs. That file writes the cover's alt into the
      // row; this page has already argued the opposite case for the logo in
      // setBand above, and the argument is the same one: the picture sits
      // inside a link whose visible text names the destination, so an alt makes
      // a screen reader read "Sealed Pitch Black Elite Trainer Box" and then
      // "Pitch Black ETB Opening Marathon" as one accessible name. The blister
      // page is the sharpest case, where the cover /playlists.html resolved is
      // a booster pack photograph: describing it would put a product the row is
      // not about into the link's name.
      const pic = r.img
        ? `<img class="rr-img" src="${esc(r.img)}" width="60" height="45" loading="lazy" decoding="async" alt="">`
        : r.logoSet && logosOnDisk.has(r.logoSet)
          ? `<img class="rr-img rr-fall" src="/assets/logos/${esc(r.logoSet)}-pokemon-tcg-set-logo-sm.webp" width="60" height="45" loading="lazy" decoding="async" alt="">`
          : `<span class="rr-img rr-fall" aria-hidden="true"></span>`;
      return `        <li><a class="runrow" href="/${esc(r.path)}">
          ${pic}
          <span class="rr-x"><span class="rr-t">${noWidowEmoji(esc(runTitle(r.title)))}</span><span class="rr-m">${count(
            r.n,
            "video"
          )}${r.timed ? ` &bull; ${clockMS(r.sec)}` : ""}</span></span>
        </a></li>`;
    })
    .join("\n");
  return `      <p class="run-h">${
    inRun === e.vids.length ? "All" : inRun
  } of the ${count(e.vids.length, "opening")} below sit in ${
    runs.length === 1 ? "a run" : `${count(runs.length, "run")}`
  }, and a run plays here in order rather than on YouTube.</p>
      <ul class="runrows">
${rows}
      </ul>`;
}

/**
 * The band that answers "which sets, and how many of each".
 *
 * ONE LINK PER ROW, wrapping the logo, the name, the bar and the counts, the
 * way .op-c does on the index. Two links to one destination in one row is two
 * tab stops and two announcements of the same thing.
 *
 * THE LOGO IS DECORATIVE HERE and carries alt="". It sits inside a link whose
 * visible text already names the set, so an alt would be the third time a
 * screen reader says "Chaos Rising" in one row. On a Japanese or Korean row it
 * is the ENGLISH set's logo, and that is stated in visible text under the name
 * rather than buried in an alt, because it is a fact about the picture that a
 * sighted reader needs just as much.
 *
 * The bar is aria-hidden: it is the counts beside it, drawn.
 */
async function setBand(e) {
  if (!e.setRows.length) return "";
  const rows = [];
  for (const r of e.setRows) {
    const logo = r.logoSet ? await setLogoTag(r.logoSet) : "";
    const inner =
      `${logo ? `<span class="op-sw">${logo}</span>` : ""}
          <span class="op-sm">
            <b>${esc(r.name)}</b>${
              r.enName
                ? `<span class="op-se">Logo shown is the English ${esc(r.enName)}</span>`
                : r.exclusive
                  ? `<span class="op-se">No English release, and no logo art anywhere we can reach</span>`
                  : ""
            }
            <span class="op-sb" aria-hidden="true"><i style="width:${r.pct}%"></i></span>
          </span>
          <span class="op-sn"><b>${r.openings}</b> ${plural(r.openings, "opening")}${
            r.packs ? `<span>${count(r.packs, "pack")}</span>` : ""
          }</span>`;
    rows.push(
      `        <li class="op-sr${logo ? "" : " op-sr-nologo"}">${
        setPages.has(r.sid)
          ? `<a href="${esc(setGuideHref(r.sid))}">
          ${inner}
        </a>`
          : `<div>
          ${inner}
        </div>`
      }</li>`
    );
  }
  return `      <ul class="op-sets">
${rows.join("\n")}
      </ul>
      <p class="op-note">Openings and packs counted here, in our own videos, which is the only place
        these numbers come from. ${setBandSum(e)} Each row opens that set's guide.</p>`;
}

/**
 * THE PROMO CARD THAT COMES IN THE BOX. /openings/etb.html only.
 *
 * ONE ROW PER SET, WHICH IS THE FEATURE AND NOT AN IMPLEMENTATION DETAIL. See
 * the ETB_PROMOS comment at the top of this file for the ask and for why a per
 * video or per box row would be wrong. The rows are driven off e.setRows, the
 * same array the set band above draws, so this list can never name a set the
 * page has not just said it opened, and it shrinks by itself if a tag changes.
 *
 * A SET WITH NO SOURCED PROMO SIMPLY HAS NO ROW. data/etb-promos.json only
 * holds a set whose promo is on The Pokemon Company's own product gallery page
 * for that exact box, so the join is a filter rather than a lookup with a
 * fallback: there is no "not known" row and no empty cell, because a blank
 * beside four filled ones reads as a data failure rather than as a limit we
 * chose. The build prints any set it dropped, so the gap is visible to whoever
 * runs it instead of only to a reader.
 *
 * THIS BAND IS NOT A LIST OF PULLS AND ITS COPY HAS TO SAY SO IN WORDS. A
 * Pokemon name beside a set name is exactly what the hits page and the Hall of
 * Fame print, so the two claims are visually identical and only the sentence
 * around them can separate them. The note below states that these come sealed
 * in the box, that nobody pulled them, and that this is why they are on this
 * page and not on the hits page. Do not shorten it to fit: the whole risk of
 * the feature is a reader coming away thinking the owner pulled a Fennekin.
 *
 * NO PICTURE, DELIBERATELY. The obvious illustration is the species sprite in
 * public/assets/species, which this file already uses for the empty-state
 * mascot. It is the wrong picture twice over: it is not the promo's artwork, so
 * a reader would take a sprite for a card scan, and it would put five more
 * requests on a page whose own header counts the bytes a build note costs. The
 * card scans we DO hold are the set checklists, and a box promo is not on one.
 *
 * NO OUTBOUND LINK, AND THAT IS THE SITE'S OWN TEST APPLIED RATHER THAN AN
 * OVERSIGHT. CLAUDE.md: "Does the READER need the destination, or does the
 * SOURCE deserve a credit? The first earns a link. The second earns a name in
 * plain text and nothing more." A price earns a link because it moves and the
 * reader has to check whether it still holds. The contents of a sealed box do
 * not move, and the row hands over the entire fact, so this is the decklist
 * case: credit in plain text, urls in the data file for an editor to re-read.
 * data/upcoming.json is the precedent and it is exact -- it carries pokemon.com
 * and PokeBeach urls in a sources array, and /upcoming.html names PokeBeach in
 * prose and links neither.
 */
function promoBand(e) {
  if (e.id !== "etb") return "";
  const rows = e.setRows.filter((r) => ETB_PROMOS.has(r.sid));
  if (!rows.length) return "";

  // Named so the build can be read rather than trusted, the same way the set
  // band's own dropped-row reporting works.
  const missing = e.setRows.filter((r) => !ETB_PROMOS.has(r.sid));
  if (missing.length) {
    console.log(
      `  etb promos: no sourced promo for ${missing.length} of ${e.setRows.length} sets, ` +
        `no row emitted: ${missing.map((r) => r.sid).join(", ")}`
    );
  }

  // THE MULTI BOX SENTENCE IS COMPUTED, NEVER TYPED. It is the one line that
  // demonstrates the per-set rule actually holding, so it has to come off the
  // same data as the rows: if Chaos Rising's tagging changes, or another set
  // overtakes it, the example follows without anybody editing a string. Nine is
  // the pack count pokemon.com states for every box in this file, so more than
  // nine openings of one set cannot have come out of a single box. The clause
  // says "more than one box" and never a box COUNT: three of the Chaos Rising
  // videos are a box still in progress, so 21 openings is not 21 divided by 9,
  // and a number here would be arithmetic the data does not support.
  const top = rows.reduce((a, b) => (b.openings > a.openings ? b : a), rows[0]);
  const multi =
    top.openings > 9
      ? ` ${esc(top.name)} is the clearest case: ${count(top.openings, "opening")} of it on this page,
        across more than one box, and the same single card in every one of them.`
      : "";

  const items = rows
    .map((r) => {
      const p = ETB_PROMOS.get(r.sid);
      return `        <li class="op-pr">
          <b>${esc(r.name)}</b>
          <span class="op-prc">${esc(p.promo)}</span>
          <span class="op-prf">${esc(p.finish)}</span>
        </li>`;
    })
    .join("\n");

  return `      <h2 class="op-sh">The promo card sealed in each of those boxes</h2>
      <p class="op-note">Every Elite Trainer Box comes with one promo card, sitting in the tray under the
        sleeves rather than inside any of the packs. It is part of the product, so it is the same card in
        every copy of that set's box: one card per set below, listed once however many boxes of it we
        opened.${multi}</p>
      <ul class="op-promos">
${items}
      </ul>
      <p class="op-note"><b>Nobody pulled these.</b> This is what the box holds before it is opened, read off
        The Pokemon Company's own product page for each one, and that is why it is on this page instead of
        with the pulls. <a href="/hall.html">The Hall of Fame</a> and every hit we list are only ever a record
        of what came out of a <em>pack</em> on camera, and an Elite Trainer Box promo never does. The card
        each row names is the standard Elite Trainer Box's; the Pokemon Center edition of all of these carries
        its own version stamped with the Pokemon Center logo, and we do not list it, because our product tag
        cannot tell the two boxes apart and we will not guess which one was on the desk.</p>`;
}

/**
 * WHY THIS IS DERIVED PER PAGE AND NOT ONE SENTENCE REUSED THIRTEEN TIMES.
 *
 * It used to read, on every product page: "A rip tagged with two sets is counted
 * under both, so the column adds up to MORE THAN the N above it." Ten of the
 * thirteen pages disproved their own sentence, in a table the reader could add
 * up on the same screen. Measured 18 August 2026, openings against the column:
 *
 *     collection-box 12 -> 5     ex-premium 48 -> 42    blister 13 -> 11
 *     tin            13 -> 11    single-pack 90 -> 89
 *     bundle, etb, japanese-pack, korean-pack, chinese-pack   EQUAL
 *     knock-out, poke-ball-tin, upc                           genuinely MORE
 *
 * THE STATED CAUSE WAS ALSO THE WRONG ONE, and backwards. Multi-set tags do push
 * the column up, but the dominant term is the opposite: a rip carrying NO set tag
 * is in the opening count above and in no row below, so it pulls the column down.
 * ex Premium Collections have 11 of those against 5 multi-tagged rips, which is
 * how 48 openings become 42 rows. The old sentence named the smaller effect and
 * hid the larger one, so a reader who did the arithmetic concluded the page was
 * broken rather than that seven collection boxes are untagged.
 *
 * So the sentence states BOTH terms, only when each is non-zero, and then says
 * what the column actually comes to and whether that is more, fewer or the same.
 * Every number in it is counted off the same arrays the rows are drawn from, so
 * it cannot go stale when the tagging changes. UNTAGGED.md is the worklist for
 * closing the remainder; the page's job until then is to name it.
 */
function setBandSum(e) {
  const rips = e.vids.length;
  const pairs = e.setRows.reduce((n, r) => n + r.openings, 0);
  const untagged = e.vids.filter((v) => !(v.sets || []).length).length;
  const multi = e.vids.filter((v) => (v.sets || []).length > 1).length;

  // One opening gets its own phrasing throughout: "Of the 1 openings above" is
  // the same bug this whole fix is about, one level down.
  const solo = rips === 1;
  const lead = solo ? "The single opening above" : `Of the ${rips} openings above,`;

  if (!untagged && !multi) {
    return solo
      ? `${lead} carries one set tag, so the column adds up to ${pairs}.`
      : `${lead} every one carries exactly one set tag, so the column adds up to the same ${pairs}.`;
  }

  const clauses = [];
  if (multi) {
    clauses.push(
      solo
        ? "is tagged with more than one set and is counted under each of them"
        : `${multi} ${multi === 1 ? "is" : "are"} tagged with more than one set and ${
            multi === 1 ? "is" : "are"
          } counted under each of them`
    );
  }
  if (untagged) {
    clauses.push(
      solo
        ? "carries no set tag at all, so it appears in no row below"
        : `${untagged} carr${untagged === 1 ? "ies" : "y"} no set tag at all, so ${
            untagged === 1 ? "it appears" : "they appear"
          } in no row below`
    );
  }
  const rel = pairs > rips ? `, more than the ${rips}` : pairs < rips ? `, fewer than the ${rips}` : "";
  return `${lead} ${clauses.join(", and ")}. The column therefore adds up to ${pairs}${rel}.`;
}

// THE LEDE'S CAPTION MAKES A CLAIM THE PAGE COULD NOT SHOW: "every set sells
// its own, and the artwork changes with the set", printed under ONE
// photograph. The price table below it already lists every set that sells the
// thing, one row each, so the photo of that row's exact product goes in the row
// and the sentence becomes checkable instead of asserted.
//
// 48px, so 96 device px at DPR2 and 144 at DPR3, and TCGplayer's 150w rendition
// covers both. THE REST OF THE SITE ASKS FOR 200w AND HERE THAT IS 37% OF THE
// BYTES WASTED: the shots on the set guides, on /how-many-packs.html and in the
// lede above sit in an 88px box, which wants 176 device px at DPR2 and genuinely
// needs the 200. A 48px box does not, and the ETB table draws 28 of them.
//
// _150w IS DERIVED FROM _200w BY STRING SWAP AND THAT WAS CHECKED, not assumed.
// The CDN serves a fixed set of widths and answers 403 for the rest: 50w, 100w
// and 120w are all 403, so a srcset candidate that does not exist is a broken
// image and not a fallback, because the browser has already committed to it. On
// 2026-08-16 all 121 product thumbs these six tables emit were fetched at both
// widths: 121 of 121 answered 200 at 150w, 2,462.8KB of 200w against 1,550.9KB
// of 150w. `onerror` still removes the picture if a later product breaks that.
//
// "THE 1000w STAYS IN THE SRCSET FOR ANYTHING DENSER" WAS THE END OF THAT
// SENTENCE AND IT IS THE ONE PLACE ON THIS PAGE IT WAS HARMLESS, which is worth
// saying rather than deleting quietly, because the identical sentence in
// build-msrp.mjs was that page's whole weight problem. 48 x 3 = 144 and 144
// clears nothing: these 28 thumbs took the 150w file at DPR 1, 2 AND 3 and
// still do. The top rung is _400w now rather than the 547x1000 file, so what
// changed here is only what a screen denser than DPR 3.13 falls to. Confirmed
// off currentSrc at all three densities: 0 changes at DPR 1 and 2, and of the
// 35 pictures on /openings/etb.html exactly ONE moved at DPR 3, the 88px lede
// figure. See productSrcset() in shared/format.mjs.
//
// No width/height, because tcgplayer-cdn files run 200x268 to 200x417 and
// imgDims() returns nothing for them on purpose; the 48px box is fixed in CSS
// so nothing reflows anyway.
//
// ALT NAMES THE PRODUCT, NOT THE SET. The row header already says "151"; the
// picture is of the "151 Elite Trainer Box", which is the thing the alt can add.
const small = (u) => u.replace(/_200w\.jpg$/, "_150w.jpg");
const priceShot = (r) =>
  r.thumb
    ? `<img class="op-pt" src="${esc(small(r.thumb))}"${
        productSrcsetAttr(small(r.thumb), 48)
      } sizes="48px" alt="${esc(r.product || r.name)}, sealed" loading="lazy" decoding="async"
             referrerpolicy="no-referrer" onerror="this.remove()">`
    : `<span class="op-pt op-px" aria-hidden="true"></span>`;

const priceTable = (e) => {
  if (!e.prices.length) return "";
  const cap = `What ${article(e.id)} ${e.label} costs, by set. TCGplayer market price, read ${longDate(prod.checked)}`;
  // Same reasoning as build-expansions.mjs: a 520px table in a 360px box with
  // no focusable content is unreachable without a mouse.
  /* THE CAPTION WRAPPED TO THE TABLE, NOT TO THE PHONE, AND 168px OF IT SAT OFF
     SCREEN. A <caption> is laid out at its TABLE's width, and .op-t carries
     min-width:520px inside a 352px .op-tw scroller, so at 390x844 the first
     line read "WHAT AN ELITE TRAINER BOX COSTS, BY SET. TCGPLAY" with a hard
     cut and the last line held nothing but "READ AUGUST 16, 2026". Measured:
     caption 520 wide, box 352, 168 hidden on all six product pages. It was
     reachable only by dragging the table sideways, which is a thing nobody does
     to read a heading.
     The fix is the one /first-partner-illustration-collection.html already
     uses and the only table on the site that never had this: the VISIBLE line
     moves OUT of the scroller, where it wraps to the viewport, and the <caption>
     stays as .sr-only so the table keeps its accessible name. Do not shorten
     the text instead: it names the source and the read date, which is the whole
     reason the figures are quotable. */
  return `      <p class="op-tcap">${esc(cap)}</p>
      <div class="op-tw" tabindex="0" role="region" aria-label="${esc(cap)}, scrollable table">
        <table class="op-t">
          <caption class="sr-only">${esc(cap)}</caption>
          <thead><tr><th scope="col">Set</th><th scope="col">Market</th><th scope="col">Lowest</th><th scope="col">Listings</th></tr></thead>
          <tbody>
${/* THE ROW LINK'S ACCESSIBLE NAME WAS THE SET AND NOTHING ELSE.
      122 of these across the six tables read "Celebrations" or "151": a list
      of links that says nothing about what is being bought or that it leaves
      the site, which is the shape half of the outbound rule. The label adds
      the product and the host, in the site's own ", opens on <host>" wording.
      r.product is the full TCGplayer product name and falls back to the set
      exactly as the picture's alt does eight lines up. */ ""}${e.prices.map((r) => `            <tr><th scope="row"><span class="op-ps">${priceShot(r)}${
    r.url
      ? // THE SET NAME LEADS, BECAUSE THE SET NAME IS WHAT THE LINK SHOWS.
        // WCAG 2.5.3 Label in Name. The visible text is the SET ("Rebel
        // Clash") and the label was the PRODUCT ("Legends of Galar Tin [Zacian
        // V]"), which share no word, so speech input could not reach it. The
        // product is the more useful half and is kept -- it just no longer
        // replaces the visible half. Reads as "Rebel Clash, Legends of Galar
        // Tin [Zacian V], opens on tcgplayer.com".
        `<a href="${esc(r.url)}" rel="noopener" target="_blank" aria-label="${esc(r.name)}${
          r.product ? `, ${esc(r.product)}` : ` ${esc(e.label)}`
        }, opens on tcgplayer.com">${esc(r.name)}</a>`
      : esc(r.name)
  }</span></th><td>${esc(moneyExact(r.market))}</td><td>${
    // Under 40% of market is an empty box or a loose accessory filed under the
    // sealed product ($4.99 against $129.14), so it is not printed as a price
    // for one. Same threshold as the set guides' "Cheapest listing" line.
    typeof r.low === "number" && (!r.market || r.low / r.market >= 0.4)
      ? esc(moneyExact(r.low))
      : `<span class="op-no">${typeof r.low === "number" ? "unclear" : "not listed"}</span>`
  }</td><td>${typeof r.listings === "number" ? r.listings : `<span class="op-no">not listed</span>`}</td></tr>`).join("\n")}
          </tbody>
        </table>
      </div>`;
};

// COMMENTS OUT OF THE SHIPPED PAGE, ARGUMENT KEPT IN THIS FILE. Same trade
// build-css.mjs makes for ui.css and miniCSS makes in build-set-pages.mjs, and
// the same regex: comments, plus the indentation between rules. Nothing else.
//
// It is here because this block is inline in a render blocking <head> and the
// desktop rules added on 16 August 2026 came with the measurements that justify
// them written alongside. Measured on this page set, those comments were 17.1KB
// raw and 7.1KB gzipped across eight pages, up to 13% of one of them. Stripped,
// every one of these pages is smaller than it was before the rules were added.
const miniCSS = (css) =>
  css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/[ \t]*\n[ \t\n]*/g, "\n").trim();

const STYLE = `
.op-lede{max-width:46em;margin-bottom:var(--s5)}
/* The product shot is a HORIZONTAL strip under the lede, not a column beside it.
   Both alternatives were built and looked wrong. Beside the lede, the caption is
   stuck in an 88px column and sets as eleven lines of mono running far below a
   three line paragraph. Above the lede, an 88px box pushes the sentence that
   answers the h1 down the screen on a phone. As a strip it keeps the question
   and its answer adjacent and gives the caption a readable measure, and the
   caption has real work to do here: it names the set the box actually is, which
   is the condition of using one set's product to illustrate a type at all. */
/* 14 October 2026: 36em and fit-content rather than 46em, and a top margin.
   At 1024 the box was 786px wide holding an 88px photo and a caption that
   stopped near 480, so most of a bordered card was empty, and it sat 6px under
   the lede (349 against 343) with no space at all. It now hugs its caption up
   to the shared prose measure and stands var(--s4) clear of the lede. */
.op-shot{display:flex;gap:var(--s4);align-items:center;margin:var(--s4) 0 var(--s5);
  width:fit-content;max-width:36em;border:3px solid var(--keyline);border-radius:12px;background:var(--card);
  box-shadow:var(--hard-lg);padding:var(--s3) var(--s4)}
/* Product photography arrives on a white background, so the tile is white
   rather than the page cream. Same reasoning and the same 88px box as
   .prod-shot on the set guides and .hp-shot on /how-many-packs.html, because
   sizes="88px" is measured against exactly this box. */
.op-shot img{flex:none;width:88px;height:88px;object-fit:contain;display:block;background:#fff;
  border:1px solid var(--hair);border-radius:6px}
.op-shot figcaption{font-size:var(--t-sm);line-height:1.5;color:var(--ink-2);min-width:0}
.op-shot figcaption b{font-weight:700;color:var(--ink)}
.op-facts{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--s3);margin:var(--s5) 0}
@media(max-width:700px){.op-facts{grid-template-columns:1fr}}
.op-f{border:3px solid var(--keyline);border-radius:12px;background:var(--card);box-shadow:var(--hard-lg);
  padding:var(--s4);text-align:center}
.op-f .n{font:400 var(--t-xl)/1 var(--display);color:var(--ketchup)}
.op-f .l{font:700 var(--t-micro)/1.3 var(--mono);letter-spacing:.06em;text-transform:uppercase;
  color:var(--ink-2);margin-top:var(--s2);display:block}
/* Same "there is more to the right" affordance ui.css gives .cc-scroll and
   friends. .op-t is min-width:520px inside a 360px box, so measured at 390x844
   on /openings/etb.html the wrapper is clientWidth 360, scrollWidth 520: 160px
   of the table off screen with nothing saying so, and 230px at 320x568.
   Covers ride the content (attachment:local), shadows stay on the box, so it
   turns itself off the moment the table fits.
   background-COLOR, not the shorthand, which would reset background-image and
   wipe all four layers. */
.op-tw{overflow-x:auto;border:3px solid var(--keyline);border-radius:12px;box-shadow:var(--hard-lg);
  background-color:var(--card);margin:0 0 var(--s4);
  background-image:
    linear-gradient(to right,var(--card) 40%,rgba(255,255,255,0)),
    linear-gradient(to left,var(--card) 40%,rgba(255,255,255,0)),
    /* WAS rgba(17,17,17,.30): a near-black shadow, which is the "there is more
       to the right" cue and which is invisible on a dark card. Same geometry,
       opaque black, so the cue survives the repaint. */
    radial-gradient(farthest-side at 0 50%,rgba(0,0,0,.55),rgba(0,0,0,0)),
    radial-gradient(farthest-side at 100% 50%,rgba(0,0,0,.55),rgba(0,0,0,0));
  background-position:left center,right center,left center,right center;
  background-repeat:no-repeat;
  background-size:44px 100%,44px 100%,15px 100%,15px 100%;
  background-attachment:local,local,scroll,scroll}
.op-t{border-collapse:collapse;width:100%;min-width:520px;font-size:var(--t-sm)}
/* THE TABLE'S TITLE, OUTSIDE THE SCROLLER. It was a <caption> until 20 August
   2026 and a caption is sized by its TABLE, so 168px of it hung past the right
   edge of the 352px box on a phone. Same type as the old caption, so nothing
   about the page reads differently at 1440 where the table always fit; the only
   change a wide screen sees is that the line now sits above the box's border
   rather than inside it. max-width is the measure, so the line breaks on the
   reader's screen and not on the table's width. */
.op-tcap{margin:var(--s4) 0 var(--s2);font:700 var(--t-label)/1.35 var(--body);
  letter-spacing:.04em;text-transform:uppercase;color:var(--ink-2);max-width:56ch}
.op-t th,.op-t td{padding:10px var(--s3);text-align:left;border-bottom:1px solid var(--hair)}
.op-t thead th{font:700 var(--t-label)/1 var(--mono);letter-spacing:.06em;text-transform:uppercase;
  background:var(--band-bg);color:var(--chrome-ink);border-bottom:none}
.op-t tbody th{font-weight:700}
/* The product photo in the row header. Same 1px hairline and white plate as
   .op-shot: product photography arrives on white, so a cream tile reads as a
   halo round the box. flex:none or the picture squashes as the set name wraps. */
.op-ps{display:flex;gap:var(--s3);align-items:center}
/* THE THIRD PLACE THIS EXACT BUG LIVES. A flex parent makes its anchor a flex
   item, the anchor sizes to its text, and a product whose name is "151" ends up
   an 18px wide tap target. Same cause and same fix as .vg-cite a on
   /video-games.html and .ws-set a on /what-set.html. Found by
   scripts/qa-sweep.mjs at 390px across five openings pages. */
.op-ps a{display:inline-flex;align-items:center;justify-content:flex-start;
  min-height:24px;min-width:24px}
.op-pt{flex:none;width:48px;height:48px;object-fit:contain;display:block;background:#fff;
  border:1px solid var(--hair);border-radius:5px}
/* No usable photo for this row: TCGplayer answers 403 for four of them. Same
   45 degree hatch as .op-cn, so the gap reads as deliberate rather than as an
   image that failed, which matters most when 27 of its neighbours are real. */
.op-px{background:repeating-linear-gradient(45deg,var(--paper-3) 0 6px,var(--paper-2) 6px 12px)}
.op-no{font:400 var(--t-micro)/1 var(--mono);color:var(--ink-2);opacity:.7}
/* WHICH SETS THESE CAME FROM. A row is one link: logo plate, name and bar, then
   the counts. auto on the last column so "18 openings / 72 packs" sets on one
   line and the bar takes what is left. */
.op-sh{font:400 var(--t-m)/1.2 var(--display);margin:var(--s5) 0 var(--s3)}
.op-sets{list-style:none;margin:var(--s4) 0 var(--s4);padding:0;display:grid;gap:var(--s2);max-width:46em}
.op-sr>a,.op-sr>div{display:grid;grid-template-columns:${LOGO_BOX_W}px minmax(0,1fr) auto;
  gap:var(--s3);align-items:center;border:2px solid var(--hair);border-radius:10px;
  background:var(--card);padding:var(--s2) var(--s3);color:inherit;text-decoration:none}
.op-sr>a:hover,.op-sr>a:focus-visible{border-color:var(--navy)}
/* The logo plate is white for the same reason .op-shot is: these are
   transparent WebPs drawn for a light background. */
.op-sw{display:flex;align-items:center;justify-content:center;width:${LOGO_BOX_W}px;height:${LOGO_BOX_H}px;
  background:#fff;border:1px solid var(--hair);border-radius:5px;flex:none}
.op-sl{width:100%;height:100%;object-fit:contain;display:block}
/* NO PLATE AT ALL WHEN THERE IS NO LOGO, and this replaced an .op-sx that
   painted a 45 degree hatch into the empty box. The owner, 19 August 2026: "I don't
   want any blank or any coming soon images". A hatch is a picture of a missing
   picture: it draws the eye to a hole and tells a reader something is still
   loading or still to come, when the truth is that the art does not exist.
   It rendered in exactly ONE row on the whole site, Gem Pack Vol. 2 (CN) on
   /openings/chinese-pack.html, whose own caption already says "No English
   release, and no logo art anywhere we can reach - so the row said the true
   thing in words and drew the false one beside it.
   The row loses the column rather than keeping an empty one, because an empty
   plate reads as a failed image just as much as a hatched one does. It is the
   only row in its list, so nothing is left misaligned; if a list ever mixes
   the two, a logo-less row starting flush left is still the honest shape. */
.op-sr-nologo>a,.op-sr-nologo>div{grid-template-columns:minmax(0,1fr) auto}
.op-sm{min-width:0}
.op-sm b{display:block;font-weight:700;font-size:var(--t-sm);line-height:1.3}
.op-se{display:block;font:400 var(--t-micro)/1.35 var(--mono);color:var(--ink-2);margin-top:2px}
.op-sb{display:block;height:8px;margin-top:6px;border-radius:4px;background:var(--paper-3);overflow:hidden}
.op-sb i{display:block;height:100%;background:var(--gold);border-radius:4px}
.op-sn{text-align:right;font:400 var(--t-micro)/1.5 var(--mono);color:var(--ink-2);white-space:nowrap}
/* Inline, not block. As a block the count set as three stacked lines, "20",
   "openings", "180 packs", which reads as three facts rather than one. */
/* --ketchup-deep, not --ketchup. --t-m is 1.15rem = 18.4px at weight 400, so
   WCAG's large-text threshold (24px, or 18.66px bold) is NOT met and the gate
   is 4.5. The big pink measures 3.45:1 there; the small pink is the one the
   palette derived for exactly this gate on exactly this ground. */
.op-sn b{font:400 var(--t-m)/1 var(--display);color:var(--ketchup-deep);margin-right:.3em}
.op-sn span{display:block}
/* 390px: the three columns are 116 + bar + counts and the middle one collapses
   to nothing once a set name like "Prismatic Evolutions" is in it. Drop to two,
   with the logo spanning both rows and the counts under the name. */
@media(max-width:560px){
  .op-sr>a,.op-sr>div{grid-template-columns:88px minmax(0,1fr);gap:var(--s2) var(--s3)}
  .op-sw{width:88px;height:34px;grid-row:span 2;align-self:start}
  .op-sr-nologo>a,.op-sr-nologo>div{grid-template-columns:minmax(0,1fr)}
  .op-sn{text-align:left}
  .op-sn b{font-size:var(--t-sm)}
  .op-sn span{display:inline;margin-left:.4em}
  .op-sn span::before{content:"\\2022 ";margin-right:.2em}
}
.op-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:var(--s4)}
@media(max-width:900px){.op-grid{grid-template-columns:repeat(2,1fr)}}
@media(max-width:560px){.op-grid{grid-template-columns:1fr}}
.op-c{border:3px solid var(--keyline);border-radius:12px;background:var(--card);box-shadow:var(--hard-lg);
  padding:var(--s4);display:block;color:inherit;text-decoration:none}
/* The whole card is the link, so it answers the pointer like every other
   whole-card link on the site: a lift and a teal edge. */
@media(hover:hover){.op-c:hover{border-color:var(--sky)}}
@media(hover:hover) and (prefers-reduced-motion:no-preference){.op-c{transition:transform .15s ease}.op-c:hover{transform:translateY(-2px)}}
.op-c h2,.op-c h3{font:400 var(--t-m)/1.2 var(--display);margin-bottom:var(--s2)}
.op-c p{font-size:var(--t-sm);line-height:1.5;color:var(--ink-2)}
.op-c .op-n{font:700 var(--t-micro)/1 var(--mono);letter-spacing:.06em;text-transform:uppercase;
  color:var(--ink-2);display:block;margin-top:var(--s3)}
/* The card header is a row so the picture and the question sit together. The
   thumb is the same 88px box as .op-shot, .hp-shot and .prod-shot, which is what
   sizes="88px" is measured against; do not change one without the others. */
.op-ch{display:flex;gap:var(--s3);align-items:center;margin-bottom:var(--s3)}
.op-ch h2,.op-ch h3{margin-bottom:0}
.op-ci{flex:none;width:88px;height:88px;object-fit:contain;display:block;background:#fff;
  border:1px solid var(--hair);border-radius:6px}
/* No photograph of this exists that we can publish. Same hatch as .set-noart. */
.op-cn{background:repeating-linear-gradient(45deg,var(--paper-3) 0 6px,var(--paper-2) 6px 12px)}
.op-ex{display:block;margin-top:var(--s3);font:400 var(--t-micro)/1.4 var(--mono);color:var(--ink-2)}
.op-note{color:var(--ink-2);font-size:var(--t-body);line-height:1.6;max-width:42em}

/* THE ETB PROMO ROWS. /openings/etb.html only, so this costs the other
   thirteen pages the bytes of the rules and nothing else.

   DELIBERATELY NOT SHAPED LIKE .op-sr ABOVE. That row is a LINK, with a border,
   a hover and a logo plate, and it goes to a set guide. These rows go nowhere,
   so giving them the same box would draw a card a reader can click and then not
   move when they do. They are a definition list drawn as rows: set, then the
   card, then the finish.

   THE CARD NAME IS THE PINK AND THE SET NAME IS NOT, which is the accent rule
   in CLAUDE.md read straight off: pink is the mark that goes nowhere and the
   card name is the thing this band exists to say. --ketchup-deep and not
   --ketchup, for the same reason .op-sn b takes it: --t-sm is under the 24px
   line where the big pink's 3.45:1 would apply, so the small pink is the one
   the palette derived for this gate on this ground.

   NO GRID AND NO NOWRAP. A card name and a set name are both free text and both
   wrap, and the set band's own 560px media query exists because a three column
   grid collapsed its middle column on a phone. This is flex with wrapping
   allowed, so it needs no breakpoint of its own and cannot produce the
   hanging-off-the-right-edge fault the .op-kindrips note above describes. */
.op-promos{list-style:none;margin:var(--s3) 0 var(--s4);padding:0;display:grid;gap:var(--s2);max-width:46em}
.op-pr{display:flex;flex-wrap:wrap;align-items:baseline;gap:.35em var(--s3);
  padding:var(--s2) var(--s3);border:2px solid var(--hair);border-radius:10px;background:var(--card)}
.op-pr b{font-weight:700;font-size:var(--t-sm);line-height:1.3;margin-right:auto}
.op-prc{font:400 var(--t-sm)/1.3 var(--body);font-weight:700;color:var(--ketchup-deep)}
.op-prf{font:400 var(--t-micro)/1.4 var(--mono);color:var(--ink-2)}
/* margin-right:auto pushes the card and its finish to the right on a wide row
   and does nothing once the row wraps, so a phone gets set name, then card and
   finish on the line under it, with no media query. */
@media(max-width:560px){.op-pr b{margin-right:0;flex:0 0 100%}}

/* THE ONE-RIP-PER-KIND LIST ON THE INDEX, AND THE OVERRIDE IS NOT COSMETIC.
   ui.css gives .riplist span white-space:nowrap, which is right on a product
   page where the caption is "18 Aug 2026 &bull; 3 packs" and wrong here, where
   it is a whole video title: measured at 390x844 DPR2 before this rule, one
   caption ran 505px wide and pushed documentElement.scrollWidth to 594 against
   a clientWidth of 390. The document still did not scroll sideways and scrollX
   was 0, which is exactly the false pass the Topps note in CLAUDE.md warns
   about, so the fault was 204px of title hanging off the right edge with
   nothing to scroll to it.

   The row also stacks, because a kind and a title on one baseline row would
   squeeze the title into a 100px column on a phone. Column, no gap, so the
   title sits directly under the kind the way every other two-line row on this
   site does.

   THE ANCHOR KEEPS ui.css's 44px min-height. It is the tap target and stacking
   the row is no reason to shrink it.

   THE TWO LINES ABOVE WERE OUTSIDE THE COMMENT AND THE RULE BELOW WAS DEAD,
   fixed 21 August 2026. The block closed at "site does. *SLASH", then those two
   sentences sat in the stylesheet as bare text with a second closing marker
   after them, and miniCSS strips comments rather than validating what is left,
   so all fourteen pages shipped that prose inside their inline STYLE element.
   CSS error recovery is what made it expensive: an unexpected token at the top
   level is consumed as a selector until the next block, so the garbage became
   the PRELUDE of the very next rule and took the whole declaration with it. The
   stacking rule below never applied on /openings/index.html. Its neighbour
   survived, because it is a separate rule, which is why the 204px overflow the
   comment above describes stayed fixed and only the layout half was lost, and
   why nothing ever looked broken enough to chase. Verified by finding the text
   in the built html rather than by reading the source. */
.op-kindrips li{flex-direction:column;align-items:flex-start;gap:0}
.op-kindrips span{white-space:normal;min-width:0}

/* DESKTOP. min-width only, so a phone and a tablet render what they rendered
   before: measured identical at 390 before and after.

   MEASURED AT 1440 AND 1920. The card grid stopped growing at three columns at
   900px and stayed there, so at 1920 the thirteen product cards were 484px wide
   holding a two line description each. Four columns at 1500 keeps the 88px
   thumbnail and the heading on the same row, which is what .op-ch needs and the
   reason this does not go wider still.

   The lede measured 90 characters a line against a 65 to 75 target. 46em is a
   cap on the font SIZE, not on the character count, and this page sets its lede
   in the larger --t-lede, so the same 46em buys it more characters than it buys
   the body text elsewhere. ch is the width of a "0" in the element's own font,
   which is the unit that tracks the count.

   50ch AND NOT 70ch. This page is where the trap was caught: .op-note was
   capped at 70ch on a first pass and came out 643px wide setting 101.7
   characters, WORSE than the 44em it replaced. ch is one DIGIT wide and a digit
   is one of the widest glyphs in Outfit, so a character averages about 0.7 of a
   ch. 50ch sets around 70. The full measurement is in build-buying.mjs. */
@media(min-width:1000px){
  .op-lede{max-width:50ch}
  .op-note{max-width:50ch}
  /* The 46em cap is a MEASURE cap and it is right for prose. On a row of logos
     and numbers it is a hole: at 1280 the set band stopped at 790px directly
     above a price table filling all 1,232 of the wrap, which is the same "the
     top of the page reads as a different site from the bottom" the home page's
     desktop pass was about. Two columns instead, so the band ends where the
     table does. */
  .op-sets{max-width:none;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s3)}
  /* THE PROMO BAND TAKES THE SAME TREATMENT FOR THE SAME REASON, AND IT WAS
     MEASURED RATHER THAN ASSUMED. Left at its 46em it rendered 782px at 1440
     directly between the set band at 1,392 and the price table at 1,386: a
     narrow strip sandwiched between two full-width neighbours, which is the
     hole the paragraph above is about, made worse here because the band it sits
     under lists the SAME FIVE SETS and the eye reads the two as one table. Two
     columns, so the rows line up with the set rows above them. */
  .op-promos{max-width:none;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s3)}
}
@media(min-width:1500px){
  .op-grid{grid-template-columns:repeat(4,1fr)}
}

/* The heap mark that closes the index grid. The rule and the whole argument for
   it are above heapMark() in shared/format.mjs; this is only the interpolation,
   for the same reason PLATE_CSS is interpolated rather than living in ui.css. */
${HEAP_CSS}

/* THE TRUBBISH ALREADY ON THIS FAMILY GETS THE SAME PRESS RESPONSE, so the two
   mascots on these fourteen pages behave as one hand rather than as one that
   answers and one that does not. .empty-mascot's box, drop shadow and centring
   all still come from ui.css and nothing here touches them: this adds a
   transform on a state change and nothing else.

   SCOPED TO .empty-mascot ON THIS PAGE FAMILY ONLY because ui.css is off the
   table and a page-level rule cannot reach the other four Trubbishes anyway.

   SAFE AGAINST THE ARMING RULE IN ui.css, checked rather than assumed.
   ".empty.is-armed .empty-mascot" sets a persistent opacity:0 and its own
   transition, and it is armed by app.js only on a state app.js itself wrote.
   The Trubbish here is SERVER RENDERED into the document, exactly like the one
   on /404.html, so it is never armed and there is no opacity to fight over. */
.empty-mascot{transform-origin:50% 92%;transition:transform .2s cubic-bezier(.2,.7,.3,1)}
.empty-mascot:active{transform:scale(.94) rotate(-3deg);transition-duration:.09s}
@media(prefers-reduced-motion:reduce){.empty-mascot:active{transform:none}}
`;

const head = (title, desc, path, extraLd = null) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(clipMeta(desc))}">
<link rel="canonical" href="${SITE}${path}">
<meta property="og:title" content="${esc(title.split(" | ")[0])}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${SITE}${path}">
<meta property="og:site_name" content="Garbage Rips 585">
<meta property="og:image" content="${SITE}/assets/og-image.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${SITE}/assets/og-image.jpg">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#192D22">
${FONTS}
${STYLES}
<style>${miniCSS(STYLE)}</style>
${extraLd ? `<script type="application/ld+json">${JSON.stringify(extraLd)}</script>` : ""}
</head>
<body>
${SPRITE}
${SKIP}
${BAR}
${MENU}
<main id="main" tabindex="-1">`;

// The pictures on these pages are not ours and the footer says whose they are.
// Set logos are The Pokemon Company's, product photography is TCGplayer's, and
// both are here to identify a thing this site is writing about rather than to
// sell it. Nothing on this site is for sale.
//
// THE POKEAPI LINE IS NEW AND IT WAS ALREADY OWED, 22 August 2026. This family
// has drawn a species sprite since the Trubbish empty state was added: the
// mascot on /openings/chinese-pack.html is official artwork mirrored from the
// PokeAPI sprite repository by scripts/sync-species-art.mjs, and the licence
// this site holds for that imagery is that its source is named. /lore.html,
// /evolution.html, /search.html and all 1,026 Pokemon pages carry the line;
// these did not, because the footer was written before the mascot arrived and
// nobody re-read it. The Garbodor added to the index today would have been a
// second uncredited sprite rather than the first.
//
// PER PAGE RATHER THAN BLANKET, which is the one place this differs from
// build-search.mjs. That file argues for an unconditional line because its
// mascot is CLIENT rendered and appears only when a search fails, so a
// conditional credit would usually be absent. Both sprites here are SERVER
// rendered, so the build knows exactly which of the fourteen pages draw one:
// the index always does, and a product page does when it is pictureless. The
// other twelve are not charged for a credit to a picture they never show.
const tail = (art = false) => `</main>
${footer(
  "Set logos are The Pokemon Company's. Product photos are TCGplayer's. Both are used to identify " +
    "the sets and the products written about here." +
    (art ? " Pokemon artwork from pokeapi.co." : "")
)}
${APP_JS}
</body>
</html>
`;

await mkdir(OUT, { recursive: true });

// Pages that render no picture at all and therefore carry the Trubbish empty
// state instead of a bare "no price table" line. See the block beside
// `pictureless` below; the run prints this so a second one cannot appear
// quietly.
const picturelessPages = [];

// ---------------------------------------------------------------- per product
for (const e of entries) {
  const path = `/openings/${e.id}.html`;
  const ask = askFor(e);
  const nSets = e.sets.size;
  // The sourced answer, or null. See ANSWERS: null on single-pack and the three
  // imported packs by design, and on any page whose data record went missing.
  const answer = answerFor(e.id);
  const price = priceSentence(e);
  // THE DESCRIPTION USED TO PROMISE A PRICE THE PAGE THEN REFUSES TO GIVE.
  // `e.prices.length || nSets` fell back to the set count for every product we
  // do not track prices for, so seven pages advertised "what it costs across N
  // sets" in the search result while their body says "no price table here,
  // this product is not one of the kinds we track prices for". The snippet IS
  // the promise, so it now describes what the page actually has.
  //
  // WITH AN ANSWER, THE DESCRIPTION IS THE ANSWER. The question is already the
  // title directly above it in a result, so repeating it spent the first 40
  // characters of the snippet on words the reader had just read. The answer
  // leads, and what the page adds follows. Not sliced to 158 here: head() runs
  // clipMeta, which keeps whole sentences, and og:description gets all of it.
  // WITHOUT ONE (single-pack and the imported packs) it is the old sentence,
  // byte for byte, slice and all.
  const desc = answer
    ? `${answer.text} ${
        e.prices.length
          ? `TCGplayer prices across ${e.prices.length} set${e.prices.length === 1 ? "" : "s"}, and ${
              e.vids.length
            } of them opened on camera.`
          : `We opened ${e.vids.length} of them on camera${nSets ? `, across ${nSets} set${nSets === 1 ? "" : "s"}` : ""}.`
      }`
    : (
    e.prices.length
      ? `${ask} What it holds, what it costs across ${e.prices.length} set${
          e.prices.length === 1 ? "" : "s"
        }, and ${e.vids.length} of them opened on camera.`
      : `${ask} What it holds, and ${e.vids.length} of them opened on camera${
          nSets ? `, across ${nSets} set${nSets === 1 ? "" : "s"}` : ""
        }.`
  ).slice(0, 158);

  /* THE THREE THINGS THAT CAN PUT A PICTURE ON ONE OF THESE PAGES ARE BUILT
     FIRST, SO THE PAGE CAN BE ASKED WHETHER IT HAS ONE.

     WHY IT IS ASKED RATHER THAN HARDCODED. /openings/chinese-pack.html is the
     only one of the fourteen with NO picture at all in main: no product
     photograph, because photoFor() holds no pin for it and shot() returns
     nothing; no set logo, because its one set has no logo art anywhere we can
     reach; and no price table, because it is not a kind we track prices for.
     Measured in headless Chrome at 390x844 DPR 2, visible elements 24px or
     larger inside main, on the seven pages with no price table:

           chinese-pack    0        korean-pack     4
           knock-out       3        poke-ball-tin   4
           upc             5        japanese-pack   8
           ex-premium      7

     So the state this mascot belongs to is not "no prices", which is seven
     pages, it is "no prices AND nothing to look at", which is one. Writing
     e.id === "chinese-pack" would have got today right and said nothing about
     why, and it would go stale silently in both directions: the day somebody
     pins a photograph for this product the mascot should leave, and if another
     product loses its art it should arrive. The test reads the built strings,
     so it cannot drift from what the page actually renders.

     THE COUNT IS PRINTED AT THE END OF THE RUN rather than asserted, because a
     second page qualifying is a real editorial event and not a build failure.
     If it ever reads more than one, look at the page before shipping it: the
     mascot earns his place by being the only thing in an empty room, and eleven
     identical Trubbishes is the repetition this whole pass exists to avoid. */
  const shotHtml = shot(e);
  const setBandHtml = await setBand(e);
  // Empty on thirteen of the fourteen pages. It is NOT in the pictureless test
  // below, and that is deliberate rather than an omission: the band renders no
  // <img> by design (see promoBand's own note on why a species sprite is the
  // wrong picture), so counting it there would let a page lose its mascot to a
  // band that put nothing in the empty room.
  const promoBandHtml = promoBand(e);
  const priceTableHtml = priceTable(e);
  // runBandHtml IS IN THIS TEST DELIBERATELY. It renders no picture on any page
  // that qualifies today, so it changes nothing now; it is here so that the day
  // a pictureless product gains a run with a cover on it, the mascot leaves by
  // itself rather than sitting in a room that is no longer empty.
  const runBandHtml = runBand(e);
  const pictureless = ![shotHtml, setBandHtml, priceTableHtml, runBandHtml].some((h) =>
    h.includes("<img")
  );
  if (pictureless) picturelessPages.push(path);

  const page =
    // No " | Garbage Rips 585": measured 17 August 2026 at 20px Arial, all 14 of
    // these ran 610-730px with it against Google's ~580px cut, so the brand only
    // ever truncated. Without it they are 476-551px. og:site_name still has it.
    // "Opening" pluralises here the way the sentence above already pluralises
    // "set": one product had a single video and read "Price and 1 Openings".
    // titleTail drops "Price and" where the page prints no price table.
    head(`${titleCaseAsk(ask)} ${titleTail(e)}`, desc, path, {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: "Openings", item: `${SITE}/openings/` },
        { "@type": "ListItem", position: 3, name: e.label },
      ],
    }) +
    `
  <section class="tight">
    <div class="wrap">
      <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/openings/">Openings</a> / <span>${esc(e.label)}</span></nav>
      <h1>${esc(ask.replace(/\?$/, ""))}<span class="hl">?</span></h1>
      <p class="lede op-lede">${esc(
        answer
          ? [answer.text, answer.tail, price].filter(Boolean).join(" ")
          : USUALLY[e.id] || `A sealed ${e.label}.`
      )}</p>
${shotHtml}${/* "THIS KIND OF BOX" WAS WRONG ON SIX OF THE THIRTEEN PAGES IT PRINTS
           ON. Seven of these products are boxes and six are not: a single
           booster pack, a peg blister, a metal tin, a Poke Ball tin and the
           Japanese, Korean and Chinese packs. /openings/single-pack.html read
           "One booster pack, bought loose off a shelf or a peg. That is what
           this kind of box usually holds." One word, and the sentence is true
           on all thirteen. "Product" is the word the rest of the page and the
           index already use for the category. */ ""}${/* WITH AN ANSWER, THE
           NOTE NAMES ITS SOURCE. The lede now carries numbers, so the sentence
           under it says whose they are and when they were read, off the same
           records, and keeps the old note's point that none of it is stated per
           set. Without one it is the old note unchanged. */ ""}
${answer
        ? (() => {
            const s = answerSource(answer);
            return `      <p class="op-note">Those counts come from ${esc(s.from)}, read ${esc(longDate(s.date))}, and
        describe current English releases${answer.caveat ? `. ${esc(answer.caveat)}` : ""}.
        <a href="/how-many-packs.html">How many packs each kind of product holds</a> has every one with its
        source. They are deliberately not stated per set, because the contents have changed between releases;
        what we can stand behind for a set is what came out of the ones opened here, counted below.</p>`;
          })()
        : `      <p class="op-note">That is what this kind of product usually holds. It is deliberately not stated per set,
        because the contents have changed between releases and we do not have a per set count we can stand
        behind. What we do have is what came out of the ones opened here, counted below, and
        <a href="/how-many-packs.html">how many packs each kind of product holds</a>, which is read off the
        manufacturer's and the sellers' own pages with the source on every number.</p>`}

      <div class="op-facts">
        <div class="op-f"><span class="n">${e.vids.length}</span><span class="l">Opened on camera</span></div>
        <div class="op-f"><span class="n">${e.packs || "&mdash;"}</span><span class="l">${
          e.packs
            ? `${plural(e.packs, "Pack", "Packs")} counted, across ${count(e.withPacks, "opening")}`
            : "Pack count not in our data"
        }</span></div>
        <div class="op-f"><span class="n">${nSets || "&mdash;"}</span><span class="l">${
          nSets ? `Different ${plural(nSets, "set")}` : "Set not tagged"
        }</span></div>
      </div>

      <!-- h2, not h3, and the class is what makes that free. This was an h3
           sitting between the page's h1 and the h2 below it, so all 13 openings
           pages jumped h1 -> h3 -> h2: the only skipped heading level on the
           site outside the playlist pages. .op-sh sets font, size, line-height
           and margin itself and ui.css has no bare h2 or h3 rule, so the tag
           swap is semantic only and the page renders to the pixel as before.
           Verified by screenshot rather than assumed. -->
      <h2 class="op-sh">Which sets we opened these from</h2>
${setBandHtml}${/* Directly under the set band and above the price table. It is
           about the same five sets the band has just listed, in the same order,
           so it reads as a second column of that list rather than as a new
           subject; and it stays above the price table because what is IN the
           box is the question a reader asks before what it costs. Empty string
           on the other thirteen pages, interpolated with no newline of its own
           so none of them gains a blank line: the same one-byte-a-page argument
           runBand's call site makes below. */ ""}${promoBandHtml ? `\n${promoBandHtml}` : ""}
${priceTableHtml}
${e.prices.length
        ? `      <p class="op-note">Prices are TCGplayer market and lowest listing, read ${esc(longDate(prod.checked))},
        the same figures the rest of this site quotes. They move. <a href="/pack-prices.html">Pack prices</a>
        works out what that comes to per pack, and <a href="/msrp.html">what it should cost</a> has the
        retail figure to measure any of it against. Each photograph is TCGplayer's, and it is that row's own
        product rather than a stand-in, which is why the art is different in every one of them.</p>`
        : pictureless
          ? `      <div class="empty">
        <img class="empty-mascot" src="/assets/species/568.webp" alt=""
             width="256" height="256" loading="lazy" decoding="async" onerror="this.remove()">
        <p class="big">No price table here.</p>
        <p>This product is not one of the kinds we track prices for, so there is nothing sourced to show.
        <a href="/pack-prices.html">Pack prices</a> covers the ones we do,
        and <a href="/msrp.html">what it should cost</a> has the retail figure for the kinds it could source.</p>
      </div>`
          : `      <p class="op-note">No price table here: this product is not one of the kinds we track prices for,
        so there is nothing sourced to show. <a href="/pack-prices.html">Pack prices</a> covers the ones we do,
        and <a href="/msrp.html">what it should cost</a> has the retail figure for the kinds it could source.</p>`}
    </div>
  </section>

  <section class="band tight">
    <div class="wrap">
      <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>On the channel</p>
      <h2>Every ${esc(e.label)} <span class="hl">opened</span> here</h2>
      <p class="lede" style="max-width:38em">${e.vids.length} of them${
        e.packs ? `, ${count(e.packs, "pack")} counted` : ""
      }. Each one plays on its own page.${
        e.packs && !FOREIGN_PACKS.has(e.id) ? codeLine(e.packs) : ""
      }</p>${/* NOT A BARE ${runBandHtml} ON ITS OWN LINE. Ten of the fourteen
             pages have no run, and an empty interpolation there left each of
             them a blank line: one byte a page for nothing, on a file whose
             own header counts the bytes a build note costs a reader. */ ""}${
        runBandHtml ? `\n${runBandHtml}` : ""
      }
      <ul class="riplist">
${e.vids
  .slice()
  .sort((a, b) => String(b.published || "").localeCompare(String(a.published || "")))
  .map(ripRow(labelsFor(e.vids)))
  .join("\n")}
      </ul>
      <p class="op-note" style="margin-top:var(--s4)">Other kinds of sealed product are on the
        <a href="/openings/">openings index</a>, and the whole catalog is on
        <a href="/videos.html">every rip</a>.</p>
    </div>
  </section>
` +
    tail(pictureless);

  await writeFile(join(OUT, `${e.id}.html`), page);
}

// ---------------------------------------------------------------- index
const totalRips = new Set(entries.flatMap((e) => e.vids.map((v) => v.id))).size;
const totalPacks = videos.reduce((n, v) => n + (v.packs || 0), 0);

/* ------------------------------------------------------- one rip per kind
 *
 * ALL THIRTEEN PRODUCT PAGES CARRY A RIP LIST AND THE INDEX ABOVE THEM CARRIED
 * NONE. A reader landing on /openings/ from a search for "what is in a Pokemon
 * Elite Trainer Box" saw thirteen cards saying "54 opened" and no way to watch
 * one without a second tap, on a hub whose whole subject is products this
 * channel has opened on camera.
 *
 * ONE PER KIND, NEWEST FIRST, WHICH IS `setRipsFor`'s ROUND ROBIN IN
 * build-pokemon.mjs AND FOR ITS REASON. A straight newest-first slice off the
 * pooled list would be six single packs and a bundle, because single packs are
 * 90 of the 316 videos: a band on a page about the VARIETY of sealed product
 * that shows one kind of it, over and over. Taking the newest of each kind
 * makes every row a different product, which is both a truer picture of the
 * channel and the thing this page is actually about.
 *
 * THE KIND IS THE LINK TEXT AND THE TITLE IS THE CAPTION, which is the reverse
 * of the product pages. There the kind is the h2 and does not need repeating on
 * every row; here it is the only thing distinguishing one row from the next.
 */
const kindRips = entries
  .map((e) => {
    const newest = e.vids
      .slice()
      .sort((a, b) => String(b.published || "").localeCompare(String(a.published || "")))[0];
    return newest ? { e, v: newest } : null;
  })
  .filter(Boolean)
  .sort((a, b) => String(b.v.published || "").localeCompare(String(a.v.published || "")));

const idx =
  head(
    // 612px with the brand against the ~580px cut, 433px without it.
    "Every Kind of Pokemon Sealed Product, Opened",
    `Elite Trainer Boxes, Booster Bundles, blisters, tins and more: what each one holds, what it costs, and ${totalRips} of them opened on camera.`,
    "/openings/",
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${SITE}/` },
        { "@type": "ListItem", position: 2, name: "Openings" },
      ],
    }
  ) +
  `
  <section class="tight">
    <div class="wrap">
      <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <span>Openings</span></nav>
      <h1>Every kind of <span class="hl">sealed</span> product</h1>
      <p class="lede op-lede">What is actually inside each kind of box, what it costs across the sets that
        sell it, and every one of them opened on this channel. ${count(entries.length, "kind")}, ${count(
    totalRips,
    "opening"
  )}, ${count(totalPacks, "pack")} counted.</p>
      <div class="op-grid">
${entries
  .map(
    // THE FIRST TWO CARDS ARE EAGER. Measured on the built index at 390x844
    // DPR2: card 1's thumbnail is at y=393 and card 2's at y=619, both inside
    // the 844px fold, and everything from card 3 down is off screen. Two is the
    // count the measurement gives; do not raise it without re-measuring, and
    // note the grid is wider on a desktop, where more of them are visible.
    (e, i) => `        <a class="op-c" href="/openings/${esc(e.id)}.html">
          <div class="op-ch">
            ${cardShot(e, { eager: i < 2 })}
            <h2>${esc(e.label)}</h2>
          </div>
          <p>${esc(firstSentence(USUALLY[e.id] || ""))}</p>
          <span class="op-n">${e.vids.length} opened${
            e.packs ? ` &bull; ${count(e.packs, "pack")} counted in ${e.withPacks} of them` : ""
          }</span>
          ${cardShotName(e)}
        </a>`
  )
  .join("\n")}
      </div>
${/* THE HEAP MARK, AND THIS IS THE SITE'S FIRST GARBODOR THAT IS NOT A FAILURE
      STATE. What he means here, in one sentence: that is every kind of sealed
      product there is to open, and you have just been shown all of them.

      HE PASSES THE ONE CONDITION heapMark IMPOSES, which is that he may only
      restate a completeness claim the page already makes in its own copy and
      its own numbers. The h1 twelve lines above reads "Every kind of sealed
      product" and the lede ends "13 kinds, 319 openings, 358 packs counted",
      both of them counted off the same entries array this grid was built from.
      The mark adds no claim: it repeats the lede's own count, from the same
      variable, so the two cannot drift apart the day a fourteenth kind is
      tagged. That is why the line is count(entries.length) and not a literal.

      HERE AND NOT AT THE END OF main, which is where the first draft put him
      and where he was wrong. main ends at y=5,724 on this page and the footer
      starts at 5,724, so a mark at the end of main lands about 200px above the
      footer's own drawn medallion and the "Garbage Rips Only! Let's Go!" sign-off:
      two closers in one screen, and the weaker one first. He belongs where the
      thing he is closing actually stops, which is the last card of the grid.

      THE PARAGRAPH UNDER HIM IS A SOURCE NOTE ABOUT THE COUNTS RATHER THAN
      MORE LIST, so he is not splitting a run in half. */ ""}      ${heapMark(
        `That is all ${count(entries.length, "kind")}.`
      )}
      <p class="op-note" style="margin-top:var(--s5)">Pack counts are what we counted in our own videos, not a
        figure off a box. Where a product's contents are not in our data, the page says so rather than guess.
        The counts printed on the products themselves, biggest box to smallest blister with a source on each,
        are on <a href="/how-many-packs.html">how many packs are in it</a>.
        What each kind is SUPPOSED to cost, which is a different question from what it sells for, is on
        <a href="/msrp.html">what sealed product should cost</a>.
        One product has a guide of its own, because almost nothing is written about it anywhere:
        the 2026 <a href="/first-partner-illustration-collection.html">First Partner Illustration
        Collection</a>, all 27 promos with a price on each.
        Prices come from TCGplayer, read ${esc(longDate(prod.checked))}, and so do the product photos: each
        one is a specific product standing in for its kind, named on the card and named again on the page.
        Two kinds have no photograph here, because no picture of a Korean or a Chinese booster pack is
        available to this site at all.
        ${/* THIS SENTENCE PROMISED A NUMBER THE PAGE IT LINKS TO REFUSES TO PRINT.
              It read "Every English booster pack in that count also held a code
              card, and what the code card gets you COUNTS THEM". /tcg-live.html
              stopped printing a code card total on 18 August 2026: its `COUNTED`
              gate is false while the pack counts are withheld pending the owner's
              filled sheet, so that section now says "we are not printing a total
              yet". A reader sent there for a figure was told there is not one.

              Code cards are one per pack, so this was the withheld figure
              promised at one remove, which is worse than not mentioning it.

              THE FIX IS THE SHAPE build-how-many-packs.mjs ALREADY USES and says
              so in its own comment: one sentence, one link, NO NUMBER and no
              promise of one. It is then correct in both states, so nobody has to
              remember to come back here when the sheet lands. */ ""}Every English
        booster pack also holds one more card that nobody keeps, and it is the only
        thing in the wrapper these pages never mention.
        <a href="/tcg-live.html">What the code card actually gets you.</a></p>
    </div>
  </section>
${
  kindRips.length
    ? `
  <section class="band tight">
    <div class="wrap">
      <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>On the channel</p>
      <h2>The newest of <span class="hl">each kind</span>, opened</h2>
      <p class="lede" style="max-width:38em">One video per kind of sealed product, newest first, so every row
        is a different thing coming open. Each one plays on its own page.</p>
      <ul class="riplist op-kindrips">
${kindRips
  .map(
    ({ e, v }) => `        <li><a href="/${esc(v.path)}">${esc(e.label)}</a>
          <span>${[
            esc(v.title),
            v.published ? esc(shortDate(v.published)) : "",
          ]
            .filter(Boolean)
            .join(" &bull; ")}</span></li>`,
  )
  .join("\n")}
      </ul>
      <p class="op-note" style="margin-top:var(--s4)">Every rip of one kind is on that kind's own page above, and
        the whole catalog is on <a href="/videos.html">every rip</a>.</p>
    </div>
  </section>
`
    : ""
}` +
  tail(true);

await writeFile(join(OUT, "index.html"), idx);

/* AN INDEX FOR THE SITE SEARCH, written here rather than hand-listed there.
 *
 * All thirteen of these pages were invisible to /search.html until 24 August
 * 2026. Every one is titled "What is in a ...?", which is the exact question
 * people type, and typing "elite trainer box" into the site's own search
 * returned TWO results while /videos.html answered 58 for the same string.
 * "booster box", "ultra premium collection" and "japanese pack" returned none.
 *
 * build-search.mjs's own comment predicted this in as many words: its guard
 * walks only the TOP LEVEL of public/, "so a subdirectory is exactly where that
 * mistake would happen again unnoticed". /retailers/ escaped only because
 * build-retailers.mjs writes retailers-index.json. Same pattern, same reason:
 * adding a product kind is a data edit, not a line to remember elsewhere.
 *
 * THE TITLE IS THE QUESTION, not the product name, because the question is what
 * gets typed. ASKS already holds it for every kind and the page's own <h1> uses
 * it, so the search result and the page agree.
 */
await writeFile(
  join(ROOT, "public/data/openings-index.json"),
  JSON.stringify(
    {
      _readme: [
        "Sealed product pages, for the site search. Written by build-openings.mjs.",
        "Do not hand-edit: the next build overwrites it.",
      ],
      // askFor, so the search result, the <title> and the h1 are one string.
      // "what it costs" only where the page has a price table, for the same
      // reason titleTail drops "Price and".
      pages: entries.map((e) => [
        askFor(e),
        `/openings/${e.id}.html`,
        `${e.label}: what is inside, ${e.prices.length ? "what it costs, " : ""}and every one opened on this channel.`,
      ]),
    },
    null,
    1
  ) + "\n"
);

console.log(`Wrote public/openings/ with ${entries.length + 1} pages
  ${entries.length} product types, ${totalRips} openings, ${totalPacks} packs counted
  ${entries.filter((e) => e.prices.length).length} have a price table
  ${entries.filter((e) => ANSWERS[e.id]).length - ANSWER_MISSES.length} open with a sourced answer${
    ANSWER_MISSES.length
      ? `; ${ANSWER_MISSES.length} fell back to the old lede because data/pack-counts-current.json no longer supports the sentence: ${ANSWER_MISSES.join(", ")}`
      : ""
  }
  ${entries.filter((e) => runsByKind.has(e.id)).length} carry a run band: ${
    entries
      .filter((e) => runsByKind.has(e.id))
      .map((e) => `${e.id} ${runsByKind.get(e.id).length}`)
      .join(", ") || "none"
  }
  ${
    picturelessPages.length
      ? `${picturelessPages.length} page${
          picturelessPages.length === 1 ? "" : "s"
        } render no picture and take the Trubbish empty state: ${picturelessPages.join(", ")}`
      : "every page renders at least one picture, so no page takes the Trubbish empty state"
  }`);

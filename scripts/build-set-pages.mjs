#!/usr/bin/env node
// Generate a "Card Pokedex" page per card set, plus the /sets/ index.
//
//   node scripts/build-set-pages.mjs
//
// Reads public/data/sets.json (written by sync-sets.mjs) and videos.json.
// Everything on these pages is either a fact from the API or something a
// human wrote in data/set-notes.json. Nothing is invented: a set with no
// price data says so rather than showing zeros, and the "fun facts" are
// derived from the checklist, never from pull odds we do not have.

import { readFile, writeFile, mkdir, rm, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE } from "../shared/site.mjs";
import { priceNote, priceFooter, priceRead , readSpan } from "../shared/card-prices.mjs";
import { loadGradedPrices, psaCreditText } from "../shared/graded-price.mjs";
// NO packplayer.js, BUT packs.css STAYS. These pages wear a .pack facade as
// decoration, so the stylesheet is doing real work; the script is not.
// THE "On the channel" LIST IS PLAIN TEXT LINKS, which is the whole reason this
// is safe and is the opposite of what shared/chrome.mjs's note assumed: it says
// every set guide plays a tile in place. Driven in headless Chrome with a real
// dispatched click, no set guide ever did. packplayer only claims an <a> to a
// rip that WRAPS an <img> or a .pack facade, and a bare <li><a>title</a> has
// neither, so those links navigated before this change and navigate after it.
// If a set guide ever grows a picture tile, put APP_JS back in the same edit.
import { BAR, MENU, SPRITE, SKIP, STYLES, footer, FONTS, dropUnusedPacksCSS,
  APP_JS_NO_PACKPLAYER as APP_JS } from "../shared/chrome.mjs";
import { labelFor, CARD_SETS } from "../shared/taxonomy.mjs";
import { parseHits, rarityLabelOf, rarityMark, RARITY_CSS } from "../shared/rarity.mjs";
import { esc, shortDate, longDate, moneyCompact, moneyExact, rarityLabel, RARITY_ORDER, cardNumKey, imgDims, productSrcsetAttr, avifPicture, plural, count, clipMeta, plainDashesAll, nat, printedNo } from "../shared/format.mjs";
// WHAT A CARD SLOT SHOWS WHEN THERE IS NO SCAN. One panel for /hall.html, the
// rip pages and both set-guide builders, so four grids cannot answer the same
// question four ways. corpusScan is the other half of that module and this file
// does not call it: it is an intl lookup, and the rows that reach the panel
// here are English cards whose NAME is not on the checklist, which is a
// spreadsheet fix rather than a missing file.
import { noScanBox, NOSCAN_CSS, pinnedShot } from "../shared/card-scan.mjs";

/* THE CHASE GRID'S CARD PICTURE, NOT ITS CELL, 6 October 2026. The old
   "(min-width:1500px) 327px, (min-width:900px) calc((100vw - 88px) / 4),
   (min-width:620px) 31vw, 46vw" was a cell's width, and the card inside is
   26px narrower (10px padding and a 3px border each side); it also still
   described ui.css's three columns to 899 after this file moved four across to
   700. So a 1024 laptop declared 317 for a 208px card and took the 600w scan
   where 245w covers it, on all 44 set pages. The grid is the wrap (100vw less
   two 20px gutters, at most 1452) in 2, 3 then 4 columns with 14px gaps, so the
   card is ((wrap - gaps) / columns) - 26. Read off the DOM: 107 at 320, 227 at
   560, 158 at 620, 128.5 at 700, 207.5 at 1024, 326.5 from 1492. */
const CHASE_SIZES = "(max-width:619px) calc(50vw - 53px), (max-width:699px) calc(33.34vw - 48px), " +
  "(max-width:1491px) calc(25vw - 46px), 327px";

/* ------------------------------------------- the .mine tiles get a 600w rung
 *
 * THE SAME CARD WAS SHARP ON ITS RIP PAGE AND SOFT HERE, and the two grids are
 * the same geometry to the pixel. `hitcardImg` in build-pages.mjs gave the rip
 * pages a 245w/600w ladder on 21 August 2026 and scoped the decision to hit
 * cards; these tiles carried a bare `src` and nothing else, so a reader who
 * followed "Watch the rip" from this band saw a crisper copy of the card they
 * had just tapped.
 *
 * THE BOX IS MEASURED AND IT IS NOT COPIED FROM THE STYLESHEET. Driven at 22
 * widths from 320 to 1920, reading offsetWidth (getBoundingClientRect is the
 * TRANSFORMED box and would have been the wrong number if anything ever put a
 * scale() on these): `calc(50vw - 52px)` holds exactly to 520, and 194px flat
 * from 521 up. 108 at 320, 143 at 390, 208 at 520, 194 everywhere above. That
 * is HITCARD_SIZES' curve to the pixel, arrived at independently, which is the
 * reason this is the same fix rather than a similar one.
 *
 * WHAT IT WAS SERVING. 245w against a box that asks 429 device pixels at 390
 * DPR 3 is 0.57x, 286 at 390 DPR 2 is 0.86x and 388 at 1440 DPR 2 is 0.63x.
 * Read off `currentSrc` at all three densities, never naturalWidth, which is
 * density-corrected with `w` descriptors and hands back the `sizes` value.
 *
 * AND IT IS VISIBLE, settled on rendered pixels rather than on the ratio.
 * Screenshotted element-exact at the real 143px box at DPR 3, 245w against
 * 600w over three cards: mean absolute Laplacian 8.98 -> 23.26, 11.43 -> 29.24
 * and 14.47 -> 42.80, so 2.6 to 3.0x, at PSNR 24.29, 23.44 and 22.00 dB
 * between the two. That is a BIGGER picture difference than the 24.9 to 28.5 dB
 * /msrp.html's entry calls "a real picture change". On Espeon ex the card's own
 * rules text is mush at 245w and legible at 600w.
 *
 * WHAT IT COSTS, and quote the pair or quote neither. TCGdex publishes 245 and
 * 600 and nothing between, so `high` is the only rung there is. Measured by
 * fetching both renditions of all 131 distinct files on the 16 English guides:
 *
 *      low.avif    16.3KB mean      2,135.8KB over the 16 pages
 *      high.avif   56.3KB mean      7,381.4KB over the 16 pages
 *
 * so +40.0KB a card, +296.8KB on the MEDIAN guide, +784.1KB on Ascended
 * Heroes' twenty-one, and +5,245.6KB over the family. Nothing at DPR 1 at any
 * width, and nothing at 320 DPR 2 (216 device px still clears 245); 390 DPR 2,
 * 390 DPR 3, 1440 DPR 2 and 320 DPR 3 all move.
 *
 * THAT IS 8x THE HIT-CARD FIX PER PAGE AND THE PER-CARD PRICE IS IDENTICAL
 * (16.7 -> 58.0KB there against 16.3 -> 56.3 here). A guide holds a median of
 * eight of these where a rip page holds one, so the only thing that changed is
 * the count. Do not re-derive this as a new finding.
 *
 * IT IS ALL OFF THE LOAD PATH AND THAT WAS MEASURED. `.mine-grid` sits at
 * y=4,766 of a 19,168px page on Ascended Heroes at 390 and y=4,657 of 15,907 on
 * Pitch Black, far outside Chrome's 1,250px lazy window, and every tile is
 * `loading="lazy"`. On-load weight does not move; fully scrolled at 390 DPR 2
 * is 1,215.0 -> 1,999.1KB and 952.2 -> 1,249.0KB on those two.
 *
 * NEITHER OF THE TWO THINGS THAT PAID FOR THE HIT-CARD FIX IS HERE, and saying
 * so is the point. There is no lightbox on a .mine tile, so nobody was fetching
 * `high` for this card anyway; and only 6 of the 131 are also drawn large
 * elsewhere on their own page, checked url by url against every `/high.` on
 * each built guide, so the cache-hit argument is worth almost nothing. This is
 * paid for by the picture alone.
 *
 * THE LOCAL MIRROR WAS NOT RE-OPENED. build-pages.mjs costed it at 126 files
 * and refused; this is 131 of the same files and the arithmetic has not moved.
 *
 * ONLY TCGDEX HAS THE SECOND RUNG, same guard and same reason as `hitcardImg`:
 * `high.webp` is a sibling of `low.webp` on that host and nowhere else, and
 * emitting one url under two descriptors would let the browser pick the wrong
 * one on purpose. All 137 slots in the built tree are TCGdex low.webp today,
 * which is exactly why it is guarded rather than assumed.
 *
 * THE FOUR /sets/ja-*.html GUIDES ARE NOT FIXED BY THIS. Their six tiles come
 * from build-intl-pages.mjs, which carries its own copy of this grid the way it
 * carries its own copy of the lede. Same fix, same shape, that file's call.
 */
/* 2 October 2026: the grid now fills the band (.mine-cols in PAGE_CSS), so the
   box is no longer 194px flat above 520. Measured at 1440 it is 193px with six
   across; between 521 and 1199 it runs about 126 to 190px, so 194 OVER-states
   it there, which can only pick the same or a larger file, never a softer one.
   Left as is rather than re-derived per column count. */
const MINE_SIZES = "(max-width:520px) calc(50vw - 52px), 194px";
/* A TCGPLAYER SCAN GETS A TWO RUNG LADDER TOO. tcgplayer-cdn serves the same
   product at _200w and _400w (both 200, checked 7 November 2026), and a set
   TCGdex has not published yet (Delta Reign) draws EVERY picture from there. With
   only the 200w file its chase grid was upscaled 1.5 to 3x beside Ascended
   Heroes' 600w scans (QA, 7 November 2026). Returns "" for anything else. */
function tpLadder(url, sizes) {
  const m = /^(https:\/\/tcgplayer-cdn\.tcgplayer\.com\/product\/\d+)_200w\.jpg$/.exec(url || "");
  return m ? ` srcset="${m[1]}_200w.jpg 200w, ${m[1]}_400w.jpg 400w" sizes="${sizes}"` : "";
}
function mineImg(url) {
  const two = /^https:\/\/assets\.tcgdex\.net\/.+\/low\.webp$/.test(url);
  const ladder = two
    ? ` srcset="${esc(url)} 245w, ${esc(url.replace(/low\.webp$/, "high.webp"))} 600w" sizes="${MINE_SIZES}"`
    /* 210, not 194: at 1600 the tile is 203px, and 200w against 194 let the browser
       keep the soft file there (browser sweep, 24 December 2026). */
    : tpLadder(url, MINE_SIZES.replace("194px", "210px"));
  return avifPicture(
    `<img class="mine-img" src="${esc(url)}"${ladder} alt="" loading="lazy" onerror="this.remove()" decoding="async"${imgDims(url)}>`,
  );
}
import { ripLabel, ownLineProduct } from "../shared/riplabel.mjs";
// The one loader of dated shop listings, shared with /msrp.html, /retailers.html
// and /what-to-buy.html (2 October 2026, the sealed band's shelf prices).
import { loadListings, multStr } from "../shared/listings.mjs";
import { daysSince } from "../shared/today.mjs";
import { channelPitch, PITCH_DAILY } from "../shared/channel-pitch.mjs";
import { loadSpeciesLinks } from "../shared/species-link.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/* A CARD NAME -> ITS /pokemon/ PAGE, 11 November 2026.
 *
 * A guide names every card in its set and linked none of them, so 143 of the
 * 851 indexable species pages had one inbound link and 507 had three or fewer.
 * /sets/pitch-black.html prints "Mega Darkrai ex" five times and
 * /pokemon/darkrai.html was linked from one page on the whole site.
 *
 * shared/species-link.mjs is build-pokemon.mjs's own join and says what it
 * will not link (a Trainer, an Energy, a noindex species). Four places on a
 * guide use it and each is a real <a> that is a SIBLING of the pop-up's
 * button, never a child of it:
 *   - under each chase tile and each no-scan chase row
 *   - on each "what we have hit" tile and text row
 *   - in the pop-up, for whichever card is open (data-sp on the opener)
 *   - "Every Pokemon in <set>", a collapsed A to Z list under the card list.
 *     That list is how the card list's species get a crawlable link: a link
 *     in each of up to 245 rows would need a 44px target per row, and the
 *     row's name cell is read as a text node by the card list script.
 * spMore() is the tile link; spOf() is the slug the pop-up reads. */
const speciesLink = await loadSpeciesLinks(ROOT);
const spMore = (name) => {
  const sp = speciesLink(name);
  return sp ? `<a class="sp-more" href="${sp.href}">All ${esc(sp.name)} cards</a>` : "";
};
const spData = (name, cat) => {
  const sp = cat && cat !== "Pokemon" ? null : speciesLink(name);
  return sp ? ` data-sp="${esc(sp.slug)}"` : "";
};

// Intrinsic size of each set logo, measured from the files themselves. These
// are lazy and sit below the fold, so without a reserved box the section
// reflows as each one lands.
let LOGO_DIMS = {};
try {
  LOGO_DIMS = JSON.parse(await readFile(join(ROOT, "data/logo-dims.json"), "utf8"));
} catch {
  /* written by scripts/build-logos.py, which measures as it resizes.
     There is no measure-logos.py: it was named in five comments and had
     never been in the tree, which is how five logos came to have no
     dimensions and therefore no srcset at all. */
}
const logoAttrs = (setId) => {
  const d = LOGO_DIMS[`${setId}-pokemon-tcg-set-logo.webp`];
  return d ? ` width="${d[0]}" height="${d[1]}"` : "";
};

// Which sets actually have a logo file, the same guard build-pages.mjs already
// applies for the same reason. This file emitted its two logos unconditionally
// behind `onerror="this.remove()"`, which held only while every set in
// sets.json happened to have art sitting next to it. Adding the five Sword &
// Shield sets broke that assumption immediately and produced five broken links
// across /sets/index.html and three guide pages.
//
// `onerror` hides the gap in a browser and that is the trap: nothing looks
// wrong while every page load still pays for a request that 404s, which is the
// case CLAUDE.md already records about the missing card scans. Not emitting the
// img is the fix, and both places degrade cleanly without it because the set
// name is already written beside the logo as an <h1> or a .ttl span.
//
// Drop artwork named <set-id>.png into assets-source/logos/, run
// build-logos.py, which writes both the renditions and data/logo-dims.json,
// and the logo appears with no edit here.
const logosOnDisk = new Set(
  (await readdir(join(ROOT, "public/assets/logos")).catch(() => []))
    .map((f) => /^(.+)-pokemon-tcg-set-logo\.webp$/.exec(f)?.[1])
    .filter(Boolean)
);
const hasLogo = (setId) => Boolean(setId) && logosOnDisk.has(setId);

/**
 * THE 110px LOGO BOX. `.set-card img` is `height:42px; max-width:110px` and
 * measures 110px wide at every viewport from 360 to 1920, but the file it
 * loaded is the 300px-tall master: 480 to 1489px across and 19 to 69KB each.
 * /sets/ shows 23 of them, so it transferred 937KB of logo at 1440x900 to fill
 * boxes 110 CSS px wide. That was the worst intrinsic-to-box ratio measured
 * anywhere on the site, between 7x and 13.5x.
 *
 * **110 IS THE CAP, NOT THE WIDTH, AND WRITING IT AS A FLAT `sizes` COST A
 * RETINA PHONE MOST OF THE WIN ABOVE.** The rule is `height:42px` with
 * `width:auto`, so a card's real width is 42 x its own aspect and only the
 * WIDE logos ever reach the 110px cap. Measured over CDP at 390x844 DPR 2,
 * reading each img's own border box: pitch-black, chaos-rising, stellar-crown
 * and six others do sit at exactly 110, but 151 paints 55.3, black-bolt 67.19,
 * pokemon-go 67.05, white-flare 69, paldean-fates 76.86 and ascended-heroes
 * 82.88. Declaring 110 for those over-states the box by up to 1.99x.
 *
 * That is not a rounding detail, it changes WHICH FILE IS FETCHED. `sizes`
 * times DPR is what the browser compares the `w` descriptors against, so a
 * declared 110 asks a DPR 2 phone for 220px, every `-sm` here is 132 to 197px
 * wide, and six logos therefore skipped the small file and pulled the master:
 * 151 took 18KB instead of 5KB, paldean-fates 39KB instead of 9KB. Roughly
 * 130KB on /sets/ alone, and this rail is on all 29 set pages.
 *
 * So the declaration is now computed per logo, and it is the SAME arithmetic
 * the layout does rather than a second guess at it: 42 x aspect, capped at the
 * 110 the CSS caps at. Verified against the measured boxes above, exactly, to
 * two decimal places on all 22 that had loaded. This is the same fix, and the
 * same reasoning, as `logoAttrs` in build-proto.mjs: one flat number cannot
 * describe 28 different aspect ratios, which is what CLAUDE.md means by two
 * individually correct declarations making one regression.
 *
 * build-logos.py now writes a -sm.webp beside each master at 100px tall
 * (5-17KB), which covers the 42px box at 2.4x, and this offers both so a denser
 * screen can still take the big one. The width descriptors are the real widths
 * from data/logo-dims.json rather than a guess, because the logos are
 * normalised by HEIGHT and every one is a different width.
 *
 * Only the .set-card grids use this. `.logo-big` on a set page renders at 296px
 * and `.rip-setlogo` at up to 197px, and both should keep taking the master.
 */
const SM_H = 100;
const MD_H = 150;

/**
 * THE HERO LOGO WAS THE LARGEST RESOURCE ON THIS WHOLE TEMPLATE AND IT HAD NO
 * `srcset` AT ALL.
 *
 * `.logo-big` hardcoded the 300px-tall master. Measured over CDP at 390x844
 * DPR 2 with the network throttled to a mid-range phone on 4G, on 19 August
 * 2026: /sets/pitch-black.html painted it into a 241.3 x 66.3 CSS box, so a
 * DPR 2 screen wanted 483 x 133 device px and was handed 1092 x 300. 51.2KB,
 * 2.26x oversized in each direction, ABOVE THE FOLD, and the single biggest
 * request on a 332KB page. Every other logo on the site had been given a
 * srcset months ago; this one was missed because it is the only logo on the
 * site that is neither a card tile nor a rail thumbnail.
 *
 * Two things fix it and they are independent:
 *   - a `-md` rendition at 150px tall (build-logos.py), because -sm at 100 and
 *     the master at 300 straddle the 133 this box actually wants;
 *   - AVIF in front of the WebP, which is 23-39% smaller on these files.
 *
 * `sizes` IS COMPUTED PER LOGO AND IT IS THE SAME ARITHMETIC THE LAYOUT DOES,
 * which is the lesson `setCardLogo` above already paid for once: one flat
 * number cannot describe 28 aspect ratios, and over-declaring the box is what
 * makes a browser skip the small file. ui.css says
 * `.set-hero img.logo-big{height:clamp(56px,17vw,110px);width:auto}`, so the
 * WIDTH is the height times this logo's own aspect. 17vw crosses 56px at
 * 329px of viewport and 110px at 647px, so the clamp is three plain media
 * conditions rather than a `clamp()` in a sizes attribute, which not every
 * browser parses there.
 *
 * Verified against the real box: pitch-black is 3.64:1, so 17 x 3.64 = 61.9vw,
 * and 390 x 0.619 = 241.4 against the 241.3 measured off the element.
 *
 * THE `<picture>` IS ONLY EMITTED WHEN EVERY CANDIDATE HAS AN AVIF ON DISK.
 * build-logos.py deliberately does not write an AVIF that came out larger than
 * its WebP (it loses on eleven of the small renditions), and a <picture> takes
 * the first source it can decode rather than the smallest file, so a source
 * listing a rendition that has no AVIF would either 404 or hand a desktop the
 * phone's file. Reading the directory is the check; there is no manifest to go
 * stale.
 */
const logoFiles = new Set(await readdir(join(ROOT, "public/assets/logos")).catch(() => []));
function heroLogo(setId) {
  if (!hasLogo(setId)) return "";
  const base = `/assets/logos/${setId}-pokemon-tcg-set-logo`;
  const d = LOGO_DIMS[`${setId}-pokemon-tcg-set-logo.webp`];
  if (!d) return `<img class="logo-big" src="${base}.webp" alt="" onerror="this.remove()">`;
  const [mw, mh] = d;
  const aspect = mw / mh;
  // The renditions build-logos.py actually wrote for this logo. A master that
  // was already shorter than a step has no file for it.
  const cands = [
    [SM_H, "-sm"], [MD_H, "-md"], [mh, ""],
  ]
    .filter(([h, sfx]) => sfx === "" || logoFiles.has(`${setId}-pokemon-tcg-set-logo${sfx}.webp`))
    .map(([h, sfx]) => ({ w: Math.max(1, Math.round((mw * h) / mh)), sfx }))
    .filter((c, i, a) => a.findIndex((x) => x.w === c.w) === i);
  const px = (n) => Math.round(n * 10) / 10;
  const sizes =
    `(max-width:329px) ${px(56 * aspect)}px, ` +
    `(max-width:647px) ${px(17 * aspect)}vw, ${px(110 * aspect)}px`;
  const srcset = cands.map((c) => `${base}${c.sfx}.webp ${c.w}w`).join(", ");
  const img =
    `<img class="logo-big"${logoAttrs(setId)} src="${base}.webp"` +
    ` srcset="${srcset}" sizes="${sizes}" alt="" onerror="this.remove()">`;
  const allAvif = cands.every((c) => logoFiles.has(`${setId}-pokemon-tcg-set-logo${c.sfx}.avif`));
  if (!allAvif) return img;
  const avifSet = cands.map((c) => `${base}${c.sfx}.avif ${c.w}w`).join(", ");
  return `<picture><source type="image/avif" srcset="${avifSet}" sizes="${sizes}">${img}</picture>`;
}
// `.set-card img{height:42px;width:auto;max-width:110px}` in assets-source/ui.css.
// Both numbers are read from there; if that rule moves, these move with it.
const CARD_H = 42, CARD_MAX_W = 110;
// One column at 390, four cards inside an 844px viewport.
const EAGER_SET_CARDS = 4;
/*
 * `eager` IS THE FIRST FOUR CARDS OF THE /sets/ GRID AND NOTHING ELSE.
 *
 * Measured over CDP at 390x844 DPR 2, reading each img's own border box at
 * scroll 0: the index is one column on a phone and cards one to four sit at
 * y=445, 572, 699 and 826, all inside the 844px viewport. `loading="lazy"` is a
 * VERTICAL heuristic, so those four were fetched immediately anyway; the
 * attribute only cost them the preload scanner, which is the one chance the
 * fetch had to start during the HTML parse instead of after layout. Nothing
 * moves onto the load path, because those four were always on it.
 *
 * Everything past the fourth keeps the attribute, and the "Other sets" grid at
 * the foot of a set guide is entirely lazy: it is six cards several screens
 * down and not one of them is ever in the first viewport.
 */
const setCardLogo = (setId, alt, { eager = false } = {}) => {
  if (!hasLogo(setId)) return "";
  const base = `/assets/logos/${setId}-pokemon-tcg-set-logo`;
  const d = LOGO_DIMS[`${setId}-pokemon-tcg-set-logo.webp`];
  // 42 x aspect, capped at the CSS cap. See the note above: this is the box the
  // layout actually paints, not the 110px cap that only the widest logos reach.
  const boxW = d ? Math.min(CARD_MAX_W, Math.round(CARD_H * (d[0] / d[1]))) : CARD_MAX_W;
  // THE -md CANDIDATE IS FOR DPR 3 AND IT DOES NOTHING AT DPR 2. THAT WAS
  // MEASURED BOTH WAYS RATHER THAN ARGUED, because the first version of this
  // comment claimed a DPR 2 win and there is none: the note above already fixed
  // that half by declaring the real 42 x aspect box, so every -sm here is
  // wide enough for a DPR 2 phone and the ladder never reaches the master.
  // /sets/index.html measured 272.3KB against 272.4KB with and without it,
  // which is the extra srcset text in the gzipped HTML and nothing else.
  //
  // At DPR 3 the same box wants up to 330px and the ladder jumped 100px
  // straight to 300px, so 19 of the 28 logos took the master. Measured over CDP
  // at 390x844 DPR 3, cache off, gzipped, filenames read off the request log:
  // /sets/index.html went 601.5 -> 350.6KB on load and 1,045.5 -> 647.2KB fully
  // scrolled. QUOTE THE PAIR OR QUOTE NEITHER, and quote the DENSITY too: this
  // is the rare change that is worth 41% to one phone and 0.0% to another.
  //
  // Only emitted when build-logos.py wrote one; a logo whose master is already
  // under 150px tall has no -md file and keeps the two-candidate ladder.
  const hasMd = logoFiles.has(`${setId}-pokemon-tcg-set-logo-md.webp`);
  /* -sm IS GUARDED THE SAME WAY -md IS, and it was not. build-logos.py skips any
     rung whose master is ALREADY shorter than it, so a short logo can have
     neither: Abyss Eye's master is 269x91 and got no -md and no -sm. Naming a
     file that was never written puts a 404 in the card. Same fault, same fix, as
     setLogoImg() in build-pages.mjs -- the two are siblings and both now read
     every rung off the directory rather than assuming the ladder. */
  const hasSm = logoFiles.has(`${setId}-pokemon-tcg-set-logo-sm.webp`);
  const cand = d
    ? [
        ...(hasSm ? [`${base}-sm.webp ${Math.round((d[0] * SM_H) / d[1])}w`] : []),
        ...(hasMd ? [`${base}-md.webp ${Math.round((d[0] * MD_H) / d[1])}w`] : []),
        `${base}.webp ${d[0]}w`,
      ]
    : [];
  const srcset = d ? ` srcset="${cand.join(", ")}" sizes="${boxW}px"` : "";
  return `<img${logoAttrs(setId)} src="${base}${d && hasSm ? "-sm" : ""}.webp"${srcset} alt="${alt}"${eager ? "" : ` loading="lazy"`} onerror="this.remove()">`;
};

/**
 * THE SET SYMBOL, which is the one picture that answers "is this card from this
 * set?" and which these guides did not carry anywhere.
 *
 * A guide names the set, dates it, counts it and prices it, and never showed the
 * mark a reader has to match against the card in their hand. That is a picture
 * doing a job prose cannot: the symbols are shapes, and describing one ("a
 * stylised M with a swoosh") is worse than showing it at any length.
 *
 * Mirrored locally by scripts/sync-symbols.mjs, which fits every one inside a
 * 48px box as lossless WebP and records its REAL shape in data/symbol-dims.json.
 * The files are not all square (base1 comes out 48x25), so the dimensions come
 * from the manifest rather than being assumed, exactly as build-expansions.mjs
 * and build-what-set.mjs already do.
 *
 * NO REMOTE FALLBACK HERE, unlike those two pages. They were showing a symbol
 * already and degrading to the API url preserved that; this element is new, so a
 * set with no mirrored file simply does not get one rather than reaching for a
 * 500x500 png to paint a 40px box. All 28 English sets are in the manifest
 * today, so nothing is currently skipped.
 */
let SYMBOL_DIMS = {};
try {
  SYMBOL_DIMS = JSON.parse(await readFile(join(ROOT, "data/symbol-dims.json"), "utf8")).symbols || {};
} catch {
  /* run: node scripts/sync-symbols.mjs */
}
/** Drawn at 40 CSS px, so the 48px master covers it at 1.2x and DPR2 at 0.83x. */
const SYMBOL_BOX = 40;
const symbolFor = (s) => {
  const d = SYMBOL_DIMS[s.apiId];
  if (!d) return "";
  // Scale the manifest's real size into the 40px box the CSS paints, so the
  // attributes reserve the right SHAPE. Declaring 40x40 for base1 would reserve
  // a square for a file that is nearly 2:1.
  const k = Math.min(SYMBOL_BOX / d[0], SYMBOL_BOX / d[1], 1);
  return `<img class="setsym-i" src="/assets/symbols/${esc(s.apiId)}-pokemon-tcg-set-symbol.webp"
        width="${Math.round(d[0] * k)}" height="${Math.round(d[1] * k)}"
        alt="The ${esc(s.name)} set symbol" decoding="async">`;
};

const OUT = join(ROOT, "public/sets");

/**
 * Product photos the CDN will not serve.
 *
 * Two TCGplayer products answer 403 at both sizes, while the other 275 images
 * from the same host are fine, so it is those products rather than a bot
 * block. They carried onerror="this.remove()" like everything else, so the
 * photo vanished and left an empty 88x88 box beside the name and price, and
 * the page paid for a refused request to get there.
 *
 * Recorded in data/no-scan.json beside the 101 missing card scans, since it is
 * the same fact about a different host.
 */
let deadUrls = new Set();
try {
  deadUrls = new Set(
    JSON.parse(await readFile(join(ROOT, "data/no-scan.json"), "utf8")).deadUrls || [],
  );
} catch {
  /* optional: without it those two render an empty box, as before */
}
const deadImg = (u) => !!u && deadUrls.has(u);



const { sets, rarityOrder, syncedAt } = JSON.parse(
  await readFile(join(ROOT, "public/data/sets.json"), "utf8")
);
// PSA 10 prices are hand-checked and live in one file, because no free price
// feed carries graded sales. A card with no entry shows its raw price alone.
// Which sets have wrapper art. Five have neither art nor a color skin, and
// naming them rendered the base Garbage Rips green: a green booster pack as
// the hero of a page titled "Black Bolt". Fall back to the generic wrapper.
const packsOnDisk = new Set(
  (await readdir(join(ROOT, "public/assets/packs")))
    .filter((f) => f.endsWith(".webp"))
    .map((f) => f.replace(/-garbage-rips-585-booster-pack\.webp$/, ""))
);
const packClass = (id) => (packsOnDisk.has(id) ? id : "default");

/**
 * THE PACKSHOT WAS TAKING THE 810x1440 MASTER TO PAINT A 172x262 BOX.
 *
 * `.packshot .pack-art` measured 172x262 CSS px at 390 AND at 1440, because the
 * box is fixed. That is 344x524 at DPR2, and packs.css was handing it
 * `<set>-garbage-rips-585-booster-pack.webp`, 810x1440 and 122 to 154KB, on
 * every one of the 42 guides. A 4.7x linear oversample and the single heaviest
 * image on most of these pages, for the one picture on them that is decoration.
 *
 * build-packs.py already writes a `-tile.webp` beside each master at 400x711
 * and 43 to 50KB, which covers the box at 1.16x on a retina phone. packs.css
 * offers it behind `.pack--tile`, but that class also carries
 * `position:absolute;inset:0` in ui.css, which is right for a video tile and
 * would tear this element out of its row. So the FILE is taken without the
 * layout, as an inline background-image on the element itself.
 *
 * INLINE RATHER THAN A STYLESHEET RULE for two reasons. It beats
 * `.pack--<set> .pack-art` without a specificity contest, and the url is
 * absolute: packs.css writes `url('packs/...')` relative to /assets/packs.css,
 * and the same string inside a /sets/ page would resolve to /sets/packs/.
 *
 * Skipped, leaving the master in place, if the tile is not on disk.
 */
const packTile = (id) => {
  const cls = packClass(id);
  const f = `${cls}-garbage-rips-585-booster-pack-tile.webp`;
  return packsOnDisk.has(f)
    ? ` style="background-image:url('/assets/packs/${f}')"`
    : "";
};

// Which sets have their own share card, for the Article schema's image.
const ogCards = new Set(
  (await readdir(join(ROOT, "public/assets")))
    .map((f) => /^og-(.+)\.jpg$/.exec(f)?.[1])
    .filter(Boolean)
);

// THREE SOURCES NOW, AND THE CHAIN IS SHARED RATHER THAN WRITTEN HERE.
//
// A person still wins first: `prices` in data/psa10.json is what the owner typed
// through the spreadsheet and a sync must never overwrite a number he checked
// himself. PriceCharting (data/graded.json) is second, which is the site's
// source for every other figure since 18 August 2026. pokemonpricetracker's
// `auto` is the automated fallback and keeps its ten-sale floor, because
// Volcarona came back at 15x its raw price off six recorded sales, which is an
// anecdote and not a market.
//
// THE MIDDLE TIER IS NEW HERE AND IT IS WHY THIS BLOCK MOVED. build-hall.mjs
// gained it on 18 August 2026 and these guides did not, so the chase grid on
// /sets/chaos-rising.html printed $838 for Mega Greninja ex #122 while
// /hall.html printed $906 for the same printing off the same instruction.
//
// THE OBJECTION THIS FILE ALREADY RECORDS IS ANSWERED RATHER THAN IGNORED. The
// note under gradedSource below says data/graded.json "covers 83 cards and not
// the 99 these guides print. Moving the guides onto it would strand most of
// them." That is true of MOVING and false of LAYERING: `auto` is still behind
// it, so no row that had a figure loses one, and rows it does reach gain a
// PriceCharting number with PriceCharting's own date and name carried beside
// it. The date and the source move WITH the figure, through the same resolver,
// so a guide can no longer credit one feed for another feed's number.
//
// The join is on the card's NAME and its SET's name rather than on a set-id
// key, because data/graded.json carries neither. Every call site below passes
// both. See shared/graded-price.mjs.
const gradedFor = await loadGradedPrices();
/* THE SUBSET CARDS ANSWER FROM THEIR OWN ROW, 2 October 2026, behind a
   hand-entered override and in front of everything else. Their PSA 10 is the
   PSA 10 column of the same PriceCharting row their raw price came off, which
   is exactly what tier 3 of the chain is for a checklist card, and it carries
   that row's read date. The shared resolver cannot be asked: it joins tier 3
   on (set, number), and the Classic Collection's Charizard is "#4" on a
   Celebrations console whose own #4 is Palkia. The subset keys (SV107, GG44,
   CC002) collide with no checklist number, so nothing a checklist card
   resolves to can move. COMP_BY_KEY is filled further down, once NO_SCAN
   exists; every call here happens at render time, after that. */
const COMP_BY_KEY = new Map();
const compAt = (setId, number) => COMP_BY_KEY.get(`${setId}|${cardNumKey(number)}`) || null;
const gradedResolve = (setId, number, name, setName) => {
  const r = gradedFor.resolve(setId, number, { name, setName });
  if (r?.from === "manual") return r;
  const c = compAt(setId, number);
  if (c) return c.psa10 ? { price: c.psa10, from: "pricecharting", source: c.source, asOf: c.read } : null;
  return r;
};
const gradedPrice = (setId, number, name, setName) =>
  gradedResolve(setId, number, name, setName)?.price ?? null;
const gradedAsOf = (setId, number, name, setName) =>
  gradedResolve(setId, number, name, setName)?.asOf || null;

/**
 * WHO SAID SO ABOUT THE GRADED FIGURES. 14 GUIDES PRINTED 99 OF THEM AND NAMED
 * NOBODY.
 *
 * The only sourcing sentence anywhere near them is the one under the chase
 * grid, and that sentence credits pricecharting.com for the UNGRADED price. So
 * a reader met "PSA 10 $2,200" sitting directly above a line naming a feed that
 * publishes a different number for that card, and the honest reading of the
 * page was that PriceCharting had said $2,200. It had not. Every other page on
 * this site that publishes a graded price names its feed: /wanted.html prints
 * "PSA 10 PRICES COME FROM ..." off each card's own psa10Source, and
 * /index.html and /hall.html do the same off data/graded.json.
 *
 * THE NAME AND THE DATE ARE READ OFF WHOEVER SUPPLIED THE FIGURE rather than
 * being typed here, for the reason shared/card-prices.mjs exists at all: a feed
 * swap must not be a second chance to leave a page crediting a source it no
 * longer reads. Both come back from the same resolver call that produced the
 * number, so they cannot describe a different reading from the one on the page.
 *
 * THE GRADED COLUMN NOW MIXES TWO FEEDS AND THE NOTE SAYS SO WHEN IT DOES.
 * This paragraph used to end "Moving the guides onto it would strand most of
 * them", about data/graded.json covering 83 cards against the 99 these guides
 * print. That is true of MOVING and false of LAYERING, which is what changed on
 * 21 August 2026: PriceCharting sits in FRONT of pokemonpricetracker rather
 * than instead of it, so no row that had a figure lost one. Where a guide ends
 * up printing both feeds gradedWho below returns "a separate graded sales
 * feed", which is the existing behaviour for a mixed page and is why it exists.
 */
const gradedSource = (setId, number, name, setName) =>
  gradedResolve(setId, number, name, setName)?.source || null;
/** Every chase row on this page that actually renders a graded figure. */
const gradedRows = (s) => (s.chase || []).filter((c) => gradedPrice(s.id, c.number, c.name, s.name));
/** Every distinct feed credited for a graded figure on this page. */
const gradedFeeds = (s, rows = gradedRows(s)) => [
  ...new Set(rows.map((c) => gradedSource(s.id, c.number, c.name, s.name)).filter(Boolean)),
];
/**
 * WHO TO CREDIT, AND SINCE 21 AUGUST 2026 IT CAN BE TWO OF THEM.
 *
 * This returned the generic "a separate graded sales feed" for anything that
 * was not exactly one name, which was right while a mixed page was a
 * theoretical case. It is not one any more: PriceCharting went in front of
 * pokemonpricetracker on that date and 14 of these guides now print rows from
 * both. Naming NEITHER of two known feeds is strictly worse than naming both,
 * and on the footer line it produced "PSA 10 prices from a separate graded
 * sales feed", which tells a reader nothing they can check.
 *
 * The generic survives for the case it was actually written for: a figure whose
 * source the data does not record at all. That is a page that genuinely cannot
 * name its feed, which is a different thing from one that has two.
 */
const gradedWho = (s, rows = gradedRows(s)) => {
  const names = gradedFeeds(s, rows);
  if (!names.length) return "a separate graded sales feed";
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
};

/**
 * Hand written set notes, merged straight from data/set-notes.json.
 *
 * sync-sets.mjs also folds these into sets.json, but that script pulls the full
 * checklist for every set from an API that rate-limits hard, so requiring a run
 * of it to publish a one-line fun fact meant the note either waited for the
 * next sync or never appeared. Read here as well, so the loop is import then
 * build, and whatever the file says wins over whatever sets.json was carrying.
 */
let setNotes = {};
try {
  setNotes = JSON.parse(await readFile(join(ROOT, "data/set-notes.json"), "utf8"));
} catch {
  /* optional */
}
for (const st of sets) {
  const n = setNotes[st.id];
  if (!n) continue;
  st.notes = { ...(st.notes || {}), ...n };
}

/**
 * The foreign set an English release came from, for the "Also known as" panel.
 *
 * Worth a panel rather than a footnote because the relationship is not one to
 * one and almost nobody knows it: Mega Evolution is TWO Japanese sets merged,
 * and every English set trails its Japanese parent by weeks, which is why the
 * cards turn up in Japanese first and why people ask about them.
 */
let intlSets = {};
try {
  intlSets = JSON.parse(await readFile(join(ROOT, "public/data/intl-sets.json"), "utf8")).sets || {};
} catch {
  /* run: node scripts/sync-intl.mjs */
}

// The non-English sets that have a guide of their own, keyed by the English set
// they map to. The panel above names the foreign set a guide is built from;
// where we have also opened packs of it, that name should be a link rather than
// a dead end. Written by sync-intl-guides.mjs.
let intlGuides = {};
const guideForForeign = new Map(); // tcgdex id + language -> our page id
try {
  intlGuides = JSON.parse(await readFile(join(ROOT, "public/data/intl-guides.json"), "utf8")).sets || {};
  for (const [id, g] of Object.entries(intlGuides)) guideForForeign.set(`${g.lang}:${g.tcgdexId}`, { id, ...g });
} catch {
  /* run: node scripts/sync-intl-guides.mjs */
}

// The full card list per set, written by sync-cards.mjs. Until this existed the
// English guides showed rarity totals and eight chase cards and nothing else,
// while the imported guides listed every card, which was exactly backwards: the
// sets the owner actually rips had less detail than the ones he does not.
let checklists = {};
try {
  const dir = join(ROOT, "public/data/cards");
  for (const f of await readdir(dir)) {
    if (!f.endsWith(".json")) continue;
    const doc = JSON.parse(await readFile(join(dir, f), "utf8"));
    checklists[doc.set] = doc;
  }
} catch {
  /* run: node scripts/sync-cards.mjs */
}

/**
 * THE SET THAT COMES OUT OF THIS SET'S PACKS AND IS NOT ON THIS SET'S PAGE.
 *
 * Three guides were answering a different question from the one a reader asks.
 * Shining Fates is 73 cards here and the page named Skyla at $11.35 as the
 * chase card, in the hero lede, in the meta description, at the top of the
 * chase grid and again in Quick facts. All four are true of the 73 cards this
 * site holds. None of them describes the product: the Shiny Vault is 122 more
 * cards out of the same packs, and it is the reason anyone opens Shining Fates
 * at all. Crown Zenith and Celebrations have the same shape.
 *
 * data/set-notes.json used to carry the correction as a hand written fun fact,
 * which put it in the LAST band of the page, under every claim it qualifies.
 * A reader who has read "the chase card is Skyla" three times by then has
 * already decided. So it is emitted from data now, beside each claim, and the
 * fun facts that said it were removed rather than left to say it twice.
 *
 * PRICED SINCE 2 October 2026. The owner: "yes price the shining fates, crown
 * zenith and celebrations subsets". Until then this block said the repo held
 * not one figure for these 217 cards, which was true, and the pages named
 * what was missing and printed no number. PriceCharting had them all along,
 * on the same console pages the checklists are priced from, and
 * scripts/sync-pricecharting-cards.mjs now writes them to
 * data/companion-prices.json. See the PRICED SINCE block in
 * data/companion-sets.json for why that file and not the checklists.
 */
let companions = {};
try {
  companions = JSON.parse(await readFile(join(ROOT, "data/companion-sets.json"), "utf8")).sets || {};
} catch {
  /* optional, but see the check below: an unreadable file is not a silent one */
}
// LOCAL RE-ENCODES OF THE SUBSET SCANS, 2 October 2026. images.pokemontcg.io
// serves these as 183KB PNGs (1.2MB "_hires"), which put 550KB of PNG in the
// hero of /sets/shining-fates.html and /sets/crown-zenith.html. The manifest
// maps a scan base to a 245w .webp (+ .avif) and a 600w .avif for the pop-up;
// a base it does not hold keeps the remote PNG. scripts/sync-subset-scans.py.
let SUBSET_SCANS = {};
try {
  SUBSET_SCANS = JSON.parse(await readFile(join(ROOT, "data/subset-scans.json"), "utf8")).scans || {};
} catch {
  /* run: python3 scripts/sync-subset-scans.py */
}
let compPrices = { sets: {} };
try {
  compPrices = JSON.parse(await readFile(join(ROOT, "data/companion-prices.json"), "utf8"));
} catch {
  /* run: node scripts/sync-pricecharting-cards.mjs --companions. The check
     below fails the build on any subset marked priced while this is missing. */
}
// The subsets' own card rows, out of the printings corpus (TCGdex via
// sync-all-printings.mjs), filtered to the three corpus set names
// companion-sets.json carries. Name, number, rarity and a scan; no money.
const compCorpus = new Map();
{
  const want = new Map(Object.entries(companions).map(([id, c]) => [c.corpusSet, id]));
  if (want.size) {
    const dir = join(ROOT, "public/data/printings");
    for (const f of await readdir(dir)) {
      if (!/^[a-z0-9]\.json$/.test(f)) continue;
      for (const c of JSON.parse(await readFile(join(dir, f), "utf8"))) {
        const id = c.l === "en" && want.get(c.s);
        if (!id) continue;
        if (!compCorpus.has(id)) compCorpus.set(id, []);
        compCorpus.get(id).push(c);
      }
    }
    for (const list of compCorpus.values()) list.sort((a, b) => String(a.i).localeCompare(String(b.i), "en", { numeric: true }));
  }
}
{
  // THE COUNT IS RE-CHECKED AGAINST expansions.json ON EVERY BUILD, the same
  // contract checkSetMap keeps in shared/decks.mjs and for the same reason.
  // These pages print "122 cards" inside the sentence that says the 122 are
  // not counted, so a stale count makes the correction itself a wrong number,
  // and nothing about the page would look broken.
  let expansions = [];
  try {
    expansions = JSON.parse(
      await readFile(join(ROOT, "public/data/expansions.json"), "utf8")
    ).sets || [];
  } catch {
    /* run: node scripts/sync-expansions.mjs */
  }
  const byApi = new Map(expansions.map((x) => [x.apiId, x]));
  const bad = [];
  for (const [setId, c] of Object.entries(companions)) {
    if (!sets.some((s) => s.id === setId)) {
      bad.push(`${setId} is not a set in public/data/sets.json`);
      continue;
    }
    const e = byApi.get(c.apiId);
    if (!e) {
      bad.push(`${setId}: ${c.apiId} is not in public/data/expansions.json`);
      continue;
    }
    if (e.total !== c.cards) {
      bad.push(`${setId}: companion-sets.json says ${c.cards} cards, expansions.json says ${e.total}`);
    }
    // "none of them is counted here" has to stay TRUE. It is only true while
    // the parent's own checklist is the parent's own total.
    const doc = checklists[setId];
    const own = sets.find((s) => s.id === setId);
    if (doc?.cards?.length && own?.total && doc.cards.length !== own.total) {
      bad.push(
        `${setId}: the checklist holds ${doc.cards.length} cards where sets.json says ${own.total}, ` +
          `so the page cannot claim the companion is absent from it`
      );
    }
    // PRICED IS A PROMISE THE PAGE MAKES, so it is held to the data, both
    // ways round (2 October 2026). A subset marked priced with no prices on
    // file would print "priced here" over nothing; prices on file for a subset
    // still marked unpriced would sit unread while the page said none exist.
    const cp = compPrices.sets?.[setId];
    if (c.priced && !cp) {
      bad.push(`${setId}: priced is true, but data/companion-prices.json has no entry. Run node scripts/sync-pricecharting-cards.mjs --companions.`);
    }
    if (!c.priced && cp) {
      bad.push(`${setId}: data/companion-prices.json prices it, but companion-sets.json still says priced: false.`);
    }
    // The subset's own rows, which the price join and every printed number
    // are keyed on. Same count as above, from the other source.
    const rows = compCorpus.get(setId) || [];
    if (c.priced && rows.length !== c.cards) {
      bad.push(`${setId}: the printings corpus holds ${rows.length} "${c.corpusSet}" cards, companion-sets.json says ${c.cards}`);
    }
    if (cp) {
      for (const n of Object.keys(cp.cards || {})) {
        if (!rows.some((r) => r.i === n)) bad.push(`${setId}: companion-prices.json prices ${n}, which is not a "${c.corpusSet}" card`);
      }
    }
    // THE CLASSIC COLLECTION'S PRINTED NUMBERS ARE HAND KEPT AND RE-CHECKED
    // HERE. Each reprint prints its ORIGINAL's number, "4/102", which no API
    // this site reads carries against the reprint (TCGdex says CC002). The map
    // in companion-sets.json names the original set by apiId, and its printed
    // total in public/data/expansions.json has to be the denominator. A typo
    // in the map fails the build rather than printing a number no card has.
    for (const [cc, p] of Object.entries(c.printed || {})) {
      if (!rows.some((r) => r.i === cc)) bad.push(`${setId}: printed lists ${cc}, which is not a "${c.corpusSet}" card`);
      const from = byApi.get(p.from);
      const [, tot] = String(p.no).split("/");
      if (!from) bad.push(`${setId}: ${cc} says it reprints ${p.from}, which is not in public/data/expansions.json`);
      else if (tot && Number(tot) !== from.printedTotal) bad.push(`${setId}: ${cc} prints ${p.no}, but ${from.name} (${p.from}) has a printed total of ${from.printedTotal}`);
    }
    if (c.printed && rows.some((r) => !c.printed[r.i])) {
      bad.push(`${setId}: ${rows.filter((r) => !c.printed[r.i]).map((r) => r.i).join(", ")} have no printed number in companion-sets.json`);
    }
  }
  if (bad.length) {
    throw new Error(
      "data/companion-sets.json disagrees with the data it is checked against, and every " +
        "line it writes is a correction, so a wrong one is worse than none:\n  " +
        bad.join("\n  ")
    );
  }
}
const companionOf = (setId) => companions[setId] || null;

/**
 * THE SAME CORRECTION, IN FIVE PLACES, WRITTEN ONCE.
 *
 * The wrong belief is not formed in one spot, so it cannot be undone in one
 * spot: the lede promises the chase cards, the meta description names one in
 * search results before the page is even opened, the chase grid shows eight,
 * the value band sums a checklist, and Quick facts names the chase card again.
 * Each of the five gets the shortest true clause that fits it, and all five
 * come out of these helpers so they cannot drift apart into five slightly
 * different claims about the same 122 cards.
 *
 * WHAT EACH CLAUSE MAY SAY IS BOUNDED BY WHAT THIS REPO HOLDS. The count, the
 * release date and "filed as a separate set" are public/data/expansions.json.
 * The numbering and the rarity shape are public/data/printings. There is no
 * price for any of it anywhere in the tree, so no clause names a figure, and
 * the ones that qualify a figure say which cards that figure covers instead.
 */
const compClause = (c) => `${c.cards} more cards in a separate list`;
const compChaseNote = (s, c) =>
  `The ${c.cards} cards of ${c.fullName} are not on it, and this site holds no price for any of them, ` +
  `so there is no honest way for this page to tell you whether one of those beats it.`;
/* THE SAME BAND ONCE THE SUBSET IS PRICED, 2 October 2026. What it has to
   correct changed: the count tile above it is still the checklist's and still
   leaves the subset out, which is right (the printed totals are what the card
   in a reader's hand says), but the money no longer does. So it says which
   parts of the page now count the subset and which still do not, and points
   at the list. `sub` is compOf(s.id); the unpriced wording below it is kept
   for a subset that loses its prices, which the build check above makes a
   loud event rather than a quiet one. */
const compUnpricedBand = (s, c) => `<p class="lede comp"><b>There is a second ${esc(s.name)} set and we have no prices for it.</b>
      ${esc(c.name[0].toUpperCase() + c.name.slice(1))} is ${c.cards} cards numbered ${esc(c.numbering)},
      released the same day: ${esc(c.what)}. The card databases this site reads file it as a set of its
      own, so none of it is in the chase cards, on the checklist, or in any total on this page.${
        compListOf(s.id) ? ` Its cards are named in <a href="#subset">their own list</a>.` : ""} The prices and
      totals here cover the ${s.total} card checklist only.</p>`;
const compBand = (s, c) => {
  const sub = compOf(s.id);
  if (!sub) return compUnpricedBand(s, c);
  const Name = esc(c.name[0].toUpperCase() + c.name.slice(1));
  const all = sub.priced.length === sub.rows.length;
  // The example of a reprint's number is the subset's dearest card, so the
  // one number named here is the one a reader is most likely to be holding.
  const ex = sub.priced.slice().sort((a, b) => b.price - a.price)[0] || sub.rows[0];
  return `<p class="lede comp"><b>There is a second ${esc(s.name)} set, and its prices are on this page.</b>
      ${Name} is ${c.cards} cards ${c.printed ? `printed with the numbers of the cards they reprint, so ${esc(ex.name)} reads ${esc(ex.printed)}` : `numbered ${esc(c.numbering)}`}, out of the same packs and released the same day: ${esc(c.what)}.
      The card databases this site reads file it as a set of its own, so it is not in the ${s.total} counted above,
      the rarity breakdown or the checklist. It is in the most valuable cards and in where the money is, each of
      its cards labeled ${esc(sub.rows[0].label)}, and ${all ? `all ${c.cards}` : `${sub.priced.length} of the ${c.cards}`}
      are priced in <a href="#subset">their own list</a>.</p>`;
};
/* "SHINY VAULT SV107/SV122". The label and the printed number together, which
   is how every place that names a subset card names it, so a reader can never
   take SV107 for a number on the main checklist. */
const compName = (r) => `${r.label} ${r.printed}`;

/**
 * EVERY RARITY THIS BUILD CAN PRINT HAS A RUNG, OR THERE IS NO BUILD.
 *
 * The ladder sort below used to give an unknown name index 99. That is not a
 * fallback, it is a silent demotion: it sorted the name BELOW Common and took
 * its chase highlight away, and it did that to 9 of the 28 guides at once.
 * Black Bolt filed its two Black White Rares, the $604 and $602 cards that are
 * the entire reason anybody opens the set, underneath 39 commons. Paldean Fates
 * did the same to its 120 Shiny Rares, which is half the set. Crown Zenith
 * dropped five tiers down there and read Common 42, then Rare Holo V 17.
 *
 * Nobody noticed for as long as the page rendered, because a wrong ORDER still
 * renders. So the check is here rather than in review, it covers both feeds a
 * guide reads, and it fails the build.
 *
 * IT REPORTS RATHER THAN GUESSES. A name it does not know is not sorted into a
 * plausible slot: the answer to "what is a Futuristic Rare worth chasing next
 * to" is a decision about the card, not something a build script can infer, and
 * a guessed rung is a claim this site made up. Give it a rung in RARITY_ORDER,
 * or an entry in RARITY_ALIAS pointing at a rung that already exists, and say
 * which in the commit.
 */
{
  const seen = new Map();
  const note = (raw, where) => {
    const name = rarityLabel(raw);
    if (!name) return;
    if (!seen.has(name)) seen.set(name, new Set());
    seen.get(name).add(where);
  };
  for (const s of sets) {
    for (const r of Object.keys(s.rarities || {})) note(r, `sets.json ${s.id} ladder`);
    for (const c of s.chase || []) note(c.rarity, `sets.json ${s.id} chase`);
  }
  for (const [id, doc] of Object.entries(checklists)) {
    for (const c of doc.cards || []) note(c.rarity, `cards/${id}.json`);
  }
  const orphans = [...seen].filter(([name]) => !RARITY_ORDER.includes(name));
  if (orphans.length) {
    throw new Error(
      `${orphans.length} rarity name${orphans.length === 1 ? "" : "s"} with no rung in RARITY_ORDER, so ` +
        `${orphans.length === 1 ? "it would sort" : "they would sort"} below Common on every guide that prints ` +
        `${orphans.length === 1 ? "it" : "them"}:\n` +
        orphans
          .map(([name, where]) => `  "${name}"  from ${[...where].sort().slice(0, 4).join(", ")}`)
          .join("\n") +
        `\nAdd a rung in RARITY_ORDER or an alias in RARITY_ALIAS, both in shared/format.mjs, then re-run ` +
        `node scripts/sync-sets.mjs so public/data/sets.json carries the same ladder.`
    );
  }
  // sets.json ships its own copy of the ladder for anything reading the data
  // file directly. This builder uses the imported one, so the two cannot drift
  // into disagreeing about where a tier sits, but a stale copy on disk would
  // still mislead the next reader.
  if ((rarityOrder || []).join("|") !== RARITY_ORDER.join("|")) {
    throw new Error(
      `public/data/sets.json carries a different rarityOrder than shared/format.mjs. ` +
        `Re-run node scripts/sync-sets.mjs.`
    );
  }
}

/**
 * ONE CARD, ONE NAME. The chase list and the checklist come from two APIs and
 * they do not always spell a card the same way.
 *
 * pokemontcg.io, which fills `chase`, calls Rebel Clash #189 and #200 "Boss's
 * Orders". TCGdex, which fills the checklist, calls both of them "Boss's Orders
 * (Giovanni)". So /complete-a-set.html said "Boss's Orders (Giovanni)" while
 * /sets/rebel-clash.html said "Boss's Orders" about the identical card, and
 * rebel-clash.html disagreed with ITSELF: the chase grid said one thing, and
 * the checklist band, the top-card sentence and the three "in a rip" credits
 * further down the same page all said the other.
 *
 * The checklist wins, because it is what /cards.html, /pokemon/ and every
 * checklist band on the site already print, so it is the name with four pages
 * behind it rather than one. It is also the more useful of the two: Rebel Clash
 * carries three Boss's Orders printings and the subtitle is how a reader tells
 * a search result apart.
 *
 * Matched on NUMBER, never on name, for the obvious reason that the names are
 * the thing in dispute. Only `name` is taken. The prices, the rarity and the
 * images on a chase entry stay exactly where they were: this is a spelling
 * reconciliation and nothing else. Measured at the time of writing it renames
 * two cards site-wide, and both of them are this one.
 *
 * THE MATCH IS PADDING-BLIND, and it was not. `chase` numbers come from
 * api.pokemontcg.io, which never pads; the checklist comes from TCGdex, which
 * pads to three digits in 24 of the 28 English sets. Comparing them as strings
 * meant this reconciliation was a no-op for every card numbered 1 to 99 in
 * those 24 sets, so it only ever ran on the four unpadded ones. It happens to
 * rename the same two Rebel Clash cards either way today, because Rebel Clash
 * is one of the unpadded four, but the join was dead everywhere else and would
 * have stayed dead on the next set that needed it. Same fix, same reasoning,
 * as the rarity join in sync-sets.mjs.
 */
for (const s of sets) {
  const doc = checklists[s.id];
  if (!doc || !s.chase) continue;
  for (const c of s.chase) {
    const m = doc.cards?.find((x) => cardNumKey(x.n) === cardNumKey(c.number));
    if (m?.name && m.name !== c.name) c.name = m.name;
  }
}

/**
 * WHERE A SET'S VALUE ACTUALLY SITS, from the checklist and nothing else.
 *
 * The guides could already tell you the eight priciest cards and the total card
 * count and never the relationship between them, which is the thing a person
 * deciding whether to open a set is actually asking. It is pure arithmetic over
 * prices this page already prints, so it costs no new source and can be checked
 * by hand against the checklist band directly below it.
 *
 * Everything here is a sum, a sort or a count. NONE of it is a pull rate, an
 * expected value or a claim about what is in a pack: it is what buying one copy
 * of every card would cost and how that total is distributed, which is a
 * different question and the only one the data can answer.
 *
 * Returns null rather than a half-filled object when there is not enough priced
 * data to say anything, and THROWS when the arithmetic does not close, because
 * a concentration figure that does not add up is worse than no band at all.
 */
function setValue(s) {
  const doc = checklists[s.id];
  if (!doc?.cards?.length) return null;

  /* THE SUBSET IS IN THE SUM, 2 October 2026, on the three guides that have
     one priced. This band answers "what would one of everything cost and where
     does that money sit", and on Shining Fates the answer without the Shiny
     Vault was a question about a checklist nobody buys on its own: Charizard
     VMAX is the whole reason the set's value is concentrated, and it was not
     in the arithmetic. Same feed, same console page, so the sum is still one
     source; the note under the band names both read dates when they differ.
     The rarity ladder and the checklist stay checklist-only, because those are
     about the printed set. */
  const sub = compOf(s.id);
  const prices = [...doc.cards, ...(sub?.rows || [])]
    .filter((c) => typeof c.price === "number" && c.price > 0)
    .map((c) => c.price)
    .sort((a, b) => b - a);
  // Under twenty priced cards there is no distribution to describe: "half the
  // value is in 2 cards" out of 9 is a sentence about a rounding error.
  if (prices.length < 20) return null;

  const sum = prices.reduce((a, b) => a + b, 0);
  // Smallest number of cards from the top whose prices reach half the total.
  let acc = 0;
  let half = 0;
  for (const p of prices) {
    acc += p;
    half += 1;
    if (acc >= sum / 2) break;
  }
  const topN = Math.min(10, prices.length);
  const topSum = prices.slice(0, topN).reduce((a, b) => a + b, 0);
  const median = prices[Math.floor(prices.length / 2)];
  const rest = sum - acc;
  const restCount = prices.length - half;
  const topShare = Math.round((topSum / sum) * 100);

  const bad = [];
  if (!(sum > 0) || !Number.isFinite(sum)) bad.push(`total is ${sum}`);
  if (acc < sum / 2 - 0.005) bad.push(`top ${half} cards sum to ${acc}, under half of ${sum}`);
  if (acc > sum + 0.005) bad.push(`top ${half} cards sum to ${acc}, over the total ${sum}`);
  if (half < 1 || half > prices.length) bad.push(`half-of-value count is ${half} of ${prices.length}`);
  if (restCount < 0 || half + restCount !== prices.length) bad.push(`${half} + ${restCount} is not ${prices.length}`);
  if (rest < -0.005) bad.push(`remainder is ${rest}`);
  if (topSum > sum + 0.005) bad.push(`top ${topN} sum ${topSum} exceeds total ${sum}`);
  if (topShare < 0 || topShare > 100) bad.push(`top ${topN} share is ${topShare}%`);
  if (median > prices[0] || median < prices[prices.length - 1]) bad.push(`middle price ${median} is outside the range`);
  if (bad.length) {
    throw new Error(
      `setValue(${s.id}): the checklist arithmetic does not close, so the band would print a wrong figure.\n  ` +
        bad.join("\n  ") +
        `\nCheck public/data/cards/${s.id}.json, then re-run scripts/sync-cards.mjs.`
    );
  }

  return {
    // THE VALUE BAND'S DATE IS THE PRICE DATE. It sums 207 dollar figures and
    // stamps one date under them, so it has to be the day those figures were
    // read (PriceCharting's crawl) and not the day the checklist was read.
    checked: doc.pricesChecked || doc.checked,
    priceStamps: {
      priceSource: doc.priceSource,
      pricesChecked: doc.pricesChecked,
      checked: doc.checked,
      pricedBy: doc.pricedBy,
    tcgplayerSet: doc.tcgplayerSet, // the pending path: priceNote drops "via TCGdex"
      tcgplayerSet: doc.tcgplayerSet, // the pending path: priceNote drops "via TCGdex"
    },
    counted: prices.length,
    total: doc.cards.length + (sub?.rows.length || 0),
    listCounted: doc.cards.filter((c) => typeof c.price === "number" && c.price > 0).length,
    listTotal: doc.cards.length,
    sub,
    sum,
    half,
    rest,
    restCount,
    restEach: restCount > 0 ? rest / restCount : null,
    topN,
    topShare,
    median,
  };
}

/**
 * "Where the money is": the concentration band.
 *
 * Sits above the Quick Facts because it reframes everything under it. The
 * rarity ladder and the checklist both read differently once you know that four
 * cards hold half the set.
 */
/**
 * THE CONCENTRATION, DRAWN. Two bars, one over the other, on one scale.
 *
 * The band's whole claim is that a handful of cards carry a set, and it made
 * that claim in a sentence, four fact tiles and a pull quote: five ways of
 * saying one thing, none of which you can see. Two bars say it at a glance,
 * because the point is a COMPARISON of two shares, and the eye does that for
 * free where the sentence asks a reader to hold 8, 207, $1,084 and $932 in
 * their head at once.
 *
 * DRAWN, NOT FETCHED, so it costs a few hundred bytes of markup and nothing at
 * all over the wire, which is the whole argument for putting it on 28 pages.
 *
 * IT ADDS NO CLAIM. Both numbers are already printed in the paragraph directly
 * above it and both come out of setValue(), which throws rather than renders
 * when its arithmetic does not close. It is emphatically not a pull rate: a
 * share of a checklist's VALUE says nothing whatever about what is in a pack,
 * and the note under the band already says so out loud.
 *
 * REAL ASPECT RATIO, not preserveAspectRatio="none", so the rounded ends stay
 * round at every width. No text inside the SVG either: type in a scaled SVG
 * scales with the box and stops matching the rest of the page.
 */
function valueChart(v) {
  const W = 300;
  const priced = v.half + v.restCount;
  const cardShare = v.half / priced;
  const bar = (share) => {
    // A 2px floor, because on a 245 card set the top 8 are 3% and a rect
    // rounded to 9px wide with rx=8 draws as a lozenge rather than a bar.
    const w = Math.max(6, Math.round(share * W));
    return `<svg class="svc-bar" viewBox="0 0 ${W} 16" width="${W}" height="16" aria-hidden="true" focusable="false">
          <rect x="0" y="0" width="${W}" height="16" rx="8" class="svc-track"/>
          <rect x="0" y="0" width="${w}" height="16" rx="8" class="svc-fill"/>
        </svg>`;
  };
  const pct = (x) => (x < 1 ? "under 1%" : `${Math.round(x)}%`);
  // data-figure MARKS A FIGURE DRAWN IN MARKUP RATHER THAN FETCHED, and it is
  // read by check-build.py's image-coverage report, which counted <img> and
  // <svg> only and so scored a page's charts at zero. It selects nothing: no
  // rule in ui.css or in this file's <style> touches it, and no script reads it.
  // Put it on the OUTER element of a chart, once per chart.
  return `<div class="svc" data-figure="chart">
      ${/* ONE IS A REAL VALUE HERE AND THESE LABELS DID NOT SURVIVE IT.
            `v.half` is how many cards hold half the set's value, so on a small
            or flat set it is legitimately 1: Celebrations (25 cards) and
            Phantasmal Flames both sit there. The chart then read "The 1 priciest
            card", "What those 1 ARE worth" and, in the tile below, "1 / Cards
            holding half the value". The PROSE in the lede above was already
            correct, because it carries a hand-written `v.half === 1` branch, so
            the page contradicted itself between the paragraph and the picture.
            Bare numerals also read badly at 1 in a label: "The priciest card"
            beats "The 1 priciest card" even where the digit is not wrong. */ ""}
      <div class="svc-row">
        <p class="svc-k">${v.half === 1 ? "The priciest card" : `The ${v.half} priciest cards`}</p>
        ${bar(cardShare)}
        <p class="svc-v">${pct(cardShare * 100)} of the ${priced} cards with a price</p>
      </div>
      <div class="svc-row">
        <p class="svc-k">${v.half === 1 ? "What that one is worth" : `What those ${v.half} are worth`}</p>
        ${bar(0.5)}
        <p class="svc-v">half of the ${moneyCompact(v.sum)} the whole checklist comes to</p>
      </div>
    </div>`;
}

function valueBand(s, cls) {
  const v = setValue(s);
  if (!v) return "";
  // "Buy one copy of EVERY CARD" is the strongest claim on the page and it is
  // a sum, so it cannot be hedged in the note underneath and left alone in the
  // sentence. Where a companion set exists, "every card" is not what was
  // summed, and the phrase names the checklist instead. The figure itself does
  // not move: nothing here has ever counted those cards, which is the point.
  const comp = companionOf(s.id);
  const sub = v.sub;
  const some = v.counted === v.total ? "every card" : `each of the ${v.counted} cards that has a price`;
  // WHICH CARDS, IN THE SENTENCE, NOT ONLY IN THE NOTE UNDER IT. The obvious
  // edit was to swap "every card" for "every card on the 73 card checklist",
  // and it produced "one copy of every card on the 73 card checklist in
  // Shining Fates", which is the qualifier fighting the "in <set>" that was
  // already there. Naming the set once, as the checklist's owner, fixes both.
  // AND ONCE THE SUBSET IS IN THE SUM, the sentence names both parts, so
  // "every card" is never claimed for a total that is two lists added up.
  const opening = sub
    ? `Buy one copy of each of the ${v.listTotal} cards on this guide's ${esc(s.name)} checklist and the ${sub.priced.length} priced cards of ${esc(comp.name)} at its TCGplayer market price and you would spend`
    : comp
    ? `Buy one copy of each of the ${v.total} cards on this guide's ${esc(s.name)} checklist at its TCGplayer market price and you would spend`
    : `Buy one copy of ${some} in ${esc(s.name)} at its TCGplayer market price and you would spend`;
  // Both read dates where the subset's differs from the checklist's.
  const span = sub ? readSpan([priceRead(v.priceStamps || {}), sub.read]) : null;
  return `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>Where the value sits</p>
    <h2>Where the <span class="hl">money</span> is</h2>
    <p class="lede w42">${opening}
      ${moneyExact(v.sum)}. ${
        v.half === 1
          ? `More than half of that is a single card.`
          : `Half of it sits in ${v.half} cards.`
      } The other ${v.restCount} come to ${moneyExact(v.rest)} between them${
        v.restEach ? `, which is ${moneyExact(v.restEach)} a card` : ""
      }.</p>
    ${valueChart(v)}
    <div class="facts">
      ${/* THE TILE LABEL IS A CLAIM TOO, and it is the one a reader photographs.
            "One of every card" is false on the three guides with a companion
            set, in four words, directly under a dollar figure. */ ""}<div class="fact"><div class="n">${moneyCompact(v.sum)}</div><div class="l">One of every card${comp && !(sub && sub.priced.length === sub.rows.length && v.counted === v.total) ? " listed" : ""}</div></div>
      <div class="fact"><div class="n">${v.half}</div><div class="l">${plural(
        v.half,
        "Card"
      )} holding half the value</div></div>
      <div class="fact"><div class="n">${v.topShare}%</div><div class="l">Held by the ${v.topN} priciest</div></div>
      <div class="fact"><div class="n">${moneyExact(v.median)}</div><div class="l">The middle card</div></div>
    </div>
    <p class="lede sv-say">In plain terms: a handful of cards carry the set and everything else is bulk. That is normal,
      it is true of nearly every modern set, and it is worth knowing before you buy a box hoping to "get your money
      back".</p>
    <p class="price-note">${
      sub
        ? `Added up from the ${v.listCounted} prices in the checklist below and the ${sub.priced.length} in the ${esc(sub.rows[0].label)} list, ${v.counted} in all.${
            sub.priced.length < sub.rows.length ? ` ${sub.rows.length - sub.priced.length} ${esc(sub.rows[0].label)} cards have no price we could match exactly, so they are not in it.` : ""
          }`
        : `Added up from the ${v.counted} prices in the checklist below.${
            comp ? ` It does not include ${esc(comp.fullName)}, which is ${comp.cards} more cards filed as a separate set and unpriced anywhere in this site's data, so the real cost of one of everything with a ${esc(s.name)} symbol on it is higher than this and we cannot say by how much.` : ""
          }`
    }
      ${esc(priceNote(v.priceStamps || {}, span && /between/.test(span) ? { readPhrase: span } : {}))} This is what buying one of each card would cost. It is not what a booster
      box is worth, and it is not the chance of pulling anything. This site only prints a pull rate The Pokemon
      Company itself has confirmed, and it has not published one for this set.</p>
  </div>
</section>`;
}

/**
 * Median and top price per rarity, keyed by the Title Case rarity label.
 *
 * ONLY returned for a rarity where the checklist and the set's own rarity
 * counts agree AND every card at that rarity carries a price, because the line
 * says "half are worth more, half less" and that is only true of a complete
 * set of prices. Four sets disagree with their own checklists on at least one
 * tier (sets.json calls seven Ascended Heroes cards "Mega Attack Rare" where
 * the checklist calls them Ultra Rare, and Pokemon GO uses an entirely
 * different vocabulary), so those tiers get no price line rather than a figure
 * describing a different number of cards than the one printed next to it.
 */
function rarityPrices(s) {
  const out = new Map();
  const doc = checklists[s.id];
  if (!doc?.cards?.length) return out;

  const by = new Map();
  for (const c of doc.cards) {
    const k = rarityLabel(c.rarity);
    if (!k) continue;
    if (!by.has(k)) by.set(k, { n: 0, prices: [] });
    const e = by.get(k);
    e.n += 1;
    if (typeof c.price === "number" && c.price > 0) e.prices.push(c.price);
  }

  for (const [r, n] of Object.entries(s.rarities || {})) {
    const key = rarityLabel(r) || r;
    // THE WORD ORDER IS ALREADY RECONCILED, one step earlier than it used to be.
    // This line held a regex swapping a leading "Rare Holo" for "Holo Rare",
    // because sets.json and the checklists come from different APIs and one says
    // "Rare Holo VSTAR" where the other says "Holo Rare VSTAR". rarityLabel now
    // maps whole strings through RARITY_ALIAS, so both sides of this join have
    // already been through it and the special case has nothing left to do. It
    // also only ever covered the Holo family, which is why "Rare Ultra" and
    // "Rare Secret" still missed and showed a count with no money beside it.
    //
    // It deliberately does NOT reconcile the cases where the two sources
    // genuinely carve the set up differently: Ascended Heroes lists 14 Ultra
    // Rares plus 7 Mega Attack Rares where the checklist lists 21 Ultra Rares
    // and no Mega Attack Rare. 14 + 7 = 21, so nothing is missing, but merging
    // them would attach one tier's prices to another tier's name. Those stay
    // suppressed, which is why some ladders show a count and no money.
    const e = by.get(key);
    if (!e || e.n !== n || e.prices.length !== n) continue;
    const asc = e.prices.slice().sort((a, b) => a - b);
    const mid = asc[Math.floor(asc.length / 2)];
    const top = asc[asc.length - 1];
    if (!(mid > 0) || !(top > 0) || mid > top) {
      throw new Error(
        `rarityPrices(${s.id}): ${key} produced mid ${mid} and top ${top} from ${asc.length} prices, ` +
          `which cannot both be right. Check public/data/cards/${s.id}.json.`
      );
    }
    out.set(key, { n, mid, top });
  }
  return out;
}

/* THE CARD LIST, ROUND TWO, 2 October 2026. A collector finishing a set had
   180 plain text rows to read on Prismatic Evolutions, with nothing to scan by
   but a rarity word. This borrows the 30th Celebration checklist's working
   parts (build-30th.mjs: the :has() filter chips, the price sort with a DOM
   reorder behind it, the sticky filter bar and the scroll back on a change)
   and adds a picture to every row that opens the guide's own pop-up, stepping
   through the rows that are showing.

   STILL COLLAPSED BY DEFAULT, AND THAT IS THE WEIGHT DECISION. Measured at
   390x844 DPR 3, gzipped, cache off: a TCGdex low.avif averages 15.9KB over a
   spread of nine Prismatic Evolutions cards, so a pictured list opened by
   default and scrolled to the end adds roughly 2.8MB to that guide and more
   on 151 (207 cards) and Paldean Fates (245). The opened list is also about
   73px a row on a phone, so 13,000px of scroll sits between the rarity band
   and everything under it for a reader who did not come for the list. Closed,
   a lazy picture is never in the render tree and is never fetched, so on-load
   and fully scrolled stay where they were for every reader who does not ask,
   and a reader who opens it pays a screen at a time.

   THE PICTURES ARE BUILT BY THE SCRIPT WHEN THE LIST IS FIRST OPENED, not
   written into the HTML, because the HTML is the one cost every reader pays.
   A server-written <picture> plus the pop-up's data-* is about 600 bytes a row,
   108KB raw on Prismatic Evolutions. What a row carries instead is its tier
   index (data-r), its price rank (--k, for the no-script sort) and its
   illustrator; the script reads the name, number, rarity and price off the
   row's own text, so the pop-up cannot print a figure the row does not.
   Without a script the list is the text list it always was, and the filter
   chips and the price sort still work, because they are CSS.

   ONE SIZE OF FILE AT EVERY DENSITY, checked at DPR 3. The picture box is
   44px on a phone, 52px from 760 and 56px from 1200, so the widest ask is
   56 x 3 = 168 device pixels, under the 245px low rendition with room. With
   only one candidate there is no srcset for a sizes to steer, so none is
   written; high.webp loads only in the pop-up. */
function checklistBand(s, cls, pulled = new Map()) {
  const doc = checklists[s.id];
  if (!doc?.cards?.length) return "";
  const priced = doc.cards.filter((c) => c.price != null);
  const priciest = priced.slice().sort((a, b) => b.price - a.price)[0];

  // THE TIERS ON THIS CHECKLIST, in ladder order, each with a page-local
  // index. The index is what a row carries (data-r="3" rather than the whole
  // slug, 180 times) and what the filter CSS below matches.
  const tiers = [...new Set(doc.cards.map((c) => rarityLabel(c.rarity)).filter(Boolean))]
    .sort((a, b) => RARITY_ORDER.indexOf(a) - RARITY_ORDER.indexOf(b));
  const tierIx = new Map(tiers.map((t, i) => [t, i]));
  const tierN = (t) => doc.cards.filter((c) => rarityLabel(c.rarity) === t).length;
  const nChase = doc.cards.filter((c) => CHASE.has(rarityLabel(c.rarity))).length;
  // Price rank, dearest first, for the sort. Unpriced rows go last in number
  // order, the 30th's 9999.
  const rank = new Map(priced.slice().sort((a, b) => b.price - a.price || String(a.n).localeCompare(String(b.n), "en", { numeric: true })).map((c, i) => [c, i + 1]));
  // Every row's picture is base + its own number, verified across all 5,554
  // checklist rows on 2 October 2026 (one row in the whole tree has no image at
  // all). A row whose scan is missing or on data/no-scan.json carries data-x
  // and gets a worded "No scan" cell, never an empty box.
  const firstImg = doc.cards.find((c) => c.img)?.img || "";
  const base = firstImg ? firstImg.slice(0, firstImg.lastIndexOf("/") + 1) : "";
  const hasScan = (c) => Boolean(c.img) && !NO_SCAN.has(c.img) && c.img === `${base}${c.n}`;
  // THE TCGPLAYER LINK ONLY WHERE THE CHASE GRID ALREADY OFFERS IT: the eight
  // chase cards. data/chase-tcg.json holds a link for nearly every card, and
  // emitting all of them put a 100-byte url on every row (+1.5KB gzipped on
  // Prismatic Evolutions, measured) and an outbound link into 180 pop-ups where
  // the page has argued for eight. "Every click stays on the site."
  const chaseNos = new Set((s.chase || []).map((x) => cardNumKey(x.number)));
  // Which HOST the link goes to is cardPriceLink()'s business since 14 October
  // 2026 (the price's own source); which ROWS get one is still this filter.
  const urls = new Map([...chaseNos].map((n) => [n, cardPriceLink(s.id, n)]).filter(([, u]) => u));
  // THE PSA 10 SOURCE SENTENCE, ONCE. Nearly every row has a graded figure
  // (177 of 180 on Prismatic Evolutions) and nearly all of them share one feed
  // and one read date, so writing the sentence on each row was 4KB gzipped of
  // repetition. The commonest sentence goes on the list; a row whose feed or
  // date differs carries its own. The script joins them exactly as zoomData()
  // writes them, raw sentence first.
  const psaSentence = (c) => {
    const k = cardNumKey(c.n);
    if (!gradedPrice(s.id, k, c.name, s.name)) return null;
    const who = gradedSource(s.id, k, c.name, s.name), rd = gradedAsOf(s.id, k, c.name, s.name);
    return `PSA 10: graded sales data from ${who || "a separate graded sales feed"}${rd ? `, read ${longDate(rd) || rd}` : ""}.`;
  };
  const psaCount = new Map();
  for (const c of doc.cards) { const t = psaSentence(c); if (t) psaCount.set(t, (psaCount.get(t) || 0) + 1); }
  const psaShared = [...psaCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || "";
  const ofTot = s.printedTotal ? (setPads(s) ? String(s.printedTotal).padStart(3, "0") : String(s.printedTotal)) : "";
  const rawRead = longDate(priceRead(doc)) || priceRead(doc);
  const rawSrc = `Raw price: ${doc.priceSource || "TCGplayer market price"} for an ungraded copy${rawRead ? `, read ${rawRead}` : ""}.`;
  const showChase = nChase > 0 && nChase < doc.cards.length;

  return `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>Every card</p>
    ${/* "<set> card list" IS THE QUERY, 2 October 2026, so it is the heading,
          with the count in it because "how many cards" is the question asked
          next. "Most valuable" in the lede, not "most expensive": it is the
          word /most-valuable-cards.html and the chase grid's own h2 use, so
          the page's value language reads as one cluster. */ ""}<h2>${esc(s.name)} card list: <span class="hl">all ${doc.cards.length} cards</span></h2>
    <p class="lede">All ${doc.cards.length} cards in ${esc(s.name)}, with what each one is worth.${
      // "IN THE SET" STOPPED BEING TRUE ON THREE GUIDES, 2 October 2026, once
      // their subsets were priced: Skyla is the dearest card on this list and
      // not the dearest card in Shining Fates.
      priciest
        ? compListOf(s.id)
          ? ` The most valuable card on this list is ${esc(priciest.name)} at ${moneyExact(priciest.price)}; ${esc(compListOf(s.id).rows[0].label)} cards are listed separately.`
          : ` The most valuable card in the set is ${esc(priciest.name)} at ${moneyExact(priciest.price)}.`
        : ""
    } Open the list for a picture of every card: filter it by rarity${showChase ? " or to the chase tiers" : ""}, sort it by price, and tap a card to see it larger.</p>
    ${/* THE SUMMARY SAID "Show the full checklist" WHILE THE LIST WAS OPEN,
          2 October 2026. Two labels now, one per state, swapped by [open] in
          PAGE_CSS, so the control always says what pressing it will do. */ ""}<details class="ig-list cl-det">
      <summary><span class="cl-show">Show all ${doc.cards.length} cards, with pictures</span><span class="cl-hide">Hide the card list</span></summary>
      ${/* THE FILTERS ARE INPUTS AND CSS, the 30th's no-script pattern: a
            radio per view, and :has() on the section hides the other rows
            (the per-tier rules are generated beside the page, see
            checklistCSS). "All" is checked so a browser without :has() shows
            every row, which is the list this replaced. Chips only appear when
            they would change something: no tier chips for a one-tier list, no
            chase chip where every row or no row is chase. */ ""}<form class="cl-f" onsubmit="return false" aria-label="Filter and sort the card list">
        ${tiers.length > 1 || showChase ? `<fieldset><legend>Show</legend>
          <input type="radio" name="clf" id="clf-all" checked><label for="clf-all">All <i>${doc.cards.length}</i></label>${
            showChase ? `\n          <input type="radio" name="clf" id="clf-chase"><label for="clf-chase">Chase tiers <i>${nChase}</i></label>` : ""}${
            tiers.length > 1 ? tiers.map((t, i) => `\n          <input type="radio" name="clf" id="clf-r${i}"><label for="clf-r${i}">${esc(t)} <i>${tierN(t)}</i></label>`).join("") : ""}
        </fieldset>` : ""}
        ${priced.length > 1 ? `<fieldset><legend>Sort</legend>
          <input type="radio" name="clo" id="clo-num" checked><label for="clo-num">Number</label>
          <input type="radio" name="clo" id="clo-price"><label for="clo-price">Price</label>
        </fieldset>` : ""}
      </form>
      <ol class="ig-cards en cl-list" data-zg="checklist"${base ? ` data-base="${esc(base)}"` : ""}${ofTot ? ` data-of="${esc(ofTot)}"` : ""} data-src="${esc(rawSrc)}"${psaShared ? ` data-src10="${esc(psaShared)}"` : ""}>
        ${doc.cards
          .map((c) => {
            /**
             * THE WALL OF ROWS, GIVEN TWO THINGS TO SCAN BY.
             *
             * 207 rows on /sets/151.html is roughly 17,000px of identical
             * three-line entries on a 390px phone, and a reader scrolling it had
             * no way to see where the part of the set they came for begins. Both
             * marks below are drawn, so they cost markup and not one byte over
             * the wire, which is the whole reason they are affordable on 28
             * pages and 4,900 rows.
             *
             * THE STARS ARE THE SAME WHITELIST THE LADDER USES, and they are not
             * a repeat of the word beside them. The word is the tier's NAME; the
             * stars are the mark PRINTED ON THE CARD the reader is holding, and
             * matching a card to a row is the job this page does in a shop.
             * BOOKLET_MARK covers the eight tiers the set booklet actually
             * shows, so Common and Uncommon get nothing rather than an invented
             * glyph, exactly as the ladder above argues.
             *
             * THE CHASE ROWS ARE `CHASE`, the same set of tiers the ladder
             * highlights and the quick facts count, so the three cannot disagree
             * about what counts as worth chasing. It adds no claim: every one of
             * those rows already prints its own rarity and its own price.
             *
             * ON PALDEAN FATES THAT IS 154 ROWS OF 245 AND THAT IS NOT A BUG.
             * Counted across the 28 guides the highlight covers 4 to 154 rows,
             * and the two extremes are both the set telling the truth about
             * itself: Celebrations has 4 chase cards, Paldean Fates is a Shiny
             * set and is 63% chase, which is exactly the sentence its own quick
             * facts already print. A narrower rule just for this list was the
             * obvious alternative and was rejected: three parts of one page
             * quietly disagreeing about the word "chase" is the failure this
             * codebase has already fixed twice.
             *
             * Measured cost of both marks together, gzipped: 0.08KB on
             * Celebrations, 0.35KB on 151, 0.75KB on Ascended Heroes.
             */
            const r = rarityLabel(c.rarity);
            const chase = Boolean(r) && CHASE.has(r);
            const k = cardNumKey(c.n);
            // THE POP-UP'S PER-CARD EXTRAS, only where a card has one, so the
            // common row pays nothing for them: a PSA 10 figure (with its own
            // source sentence, because the list's shared one names only the raw
            // feed), the rip that pulled it, and the TCGplayer link the chase
            // grid's pop-up already offers (to the price's own source since 14
            // October 2026, see cardPriceLink). Same calls zoomData() makes.
            const psa = gradedPrice(s.id, k, c.name, s.name);
            const psaSrc = psa ? psaSentence(c) : null;
            const rips = pulled.get(k) || [];
            const rip = [...rips].sort((a, b) => String(a.published || "").localeCompare(String(b.published || "")))[0] || null;
            const url = urls.get(k);
            const extra =
              (c.ill ? ` data-ill="${esc(c.ill)}"` : "") +
              (psa ? ` data-psa10="${esc(moneyCompact(psa))}"${psaSrc !== psaShared ? ` data-src="${esc(`${rawSrc} ${psaSrc}`)}"` : ""}` : "") +
              (rip ? ` data-rip="/${esc(rip.path)}" data-rip-when="${esc(longDate(rip.published) || "")}"${rips.length > 1 ? ` data-rip-n="${rips.length}"` : ""}` : "") +
              (url ? ` data-url="${esc(affLink(url))}"` : "") +
              (chase && c.pcUrl ? ` data-pc="${esc(c.pcUrl)}"` : "") +
              spData(c.name, c.cat) +
              (hasScan(c) || c.tcgplayerId ? "" : " data-x") +
              // The picture's address uses the catalog's own number. Four sets
              // file theirs unpadded, so "001" off the row was a 404 and 295
              // cards said "No scan" (24 December 2026).
              (hasScan(c) && printedNo(c.n) !== String(c.n) ? ` data-no="${esc(String(c.n))}"` : "");
            // THE TINT WAS THE ONLY MARK AND IT STOPPED BEING GOLD, 2 October
            // 2026. The copy under the list said "the gold rows" months after
            // the palette swap made them a dark teal wash, and a mark carried by
            // color alone is lost to anyone who cannot tell that wash from the
            // card. Each chase row now carries the same small CHASE tag the
            // rarity ladder does, and the note names the tag, not a color.
            return `<li class="cl-row${chase ? " is-chase" : ""}"${r ? ` data-r="${tierIx.get(r)}"` : ""} style="--k:${rank.get(c) || 9999}"${extra}${!c.img && c.tcgplayerId ? ` data-tp="${esc(String(c.tcgplayerId))}"` : ""}><span class="ig-no">${esc(printedNo(c.n))}</span>
          <span class="ig-nm">${esc(c.name)}${chase ? ` <b class="ch-tag">Chase</b>` : ""}</span>
          ${c.price != null ? `<span class="ig-pr">${moneyExact(c.price)}</span>` : ""}
          ${c.rarity ? `<span class="ig-rr2">${BOOKLET_MARK[r] ? rarityMark(BOOKLET_MARK[r]) : ""}${esc(r)}</span>` : ""}</li>`;
          })
          .join("\n        ")}
      </ol>
    </details>
    <p class="price-note">${
      /**
       * THE TWO CLAUSES ARE GATED SEPARATELY BECAUSE THE TWO MARKS DO NOT ALWAYS
       * BOTH APPEAR. Pokemon GO prints 24 gold rows and only 8 star rows, because
       * its rarity vocabulary is its own and BOOKLET_MARK is a whitelist of the
       * eight tiers the set booklet actually shows. A sentence promising stars on
       * a page that has almost none is the sort of small wrongness a reference
       * page cannot afford.
       */
      [
        doc.cards.some((c) => CHASE.has(rarityLabel(c.rarity)))
          ? `Rows tagged CHASE are the chase tiers, the same tiers the rarity breakdown above tags.`
          : "",
        doc.cards.some((c) => BOOKLET_MARK[rarityLabel(c.rarity)])
          ? `The stars beside a rarity are the ones printed on that card.`
          : "",
      ].filter(Boolean).join(" ")
    } ${esc(priceNote(doc))}
      Where a card exists as a normal, holo and reverse holo at different prices, the figure shown is the priciest of
      them, because that is the one people mean. ${priced.length} of ${doc.cards.length} cards have a price.
      ${doc.tcgdexId ? "Card pictures are TCGdex's scans." : "Card pictures and the card list are TCGplayer's, because TCGdex has not published this set yet."}
      Looking for one card in particular? <a href="/cards.html?set=${esc(s.id)}">Search every card on the site</a>.</p>
  </div>
</section>`;
}

/* THE CARD LIST'S PER-TIER FILTER RULES, one per tier on THIS checklist, so a
   guide ships the rules for the chips it draws and nothing else (2 October
   2026). The tier index matches checklistBand's data-r. The chase and sort
   rules are the same on every guide and live in PAGE_CSS. */
function checklistCSS(s) {
  const doc = checklists[s.id];
  if (!doc?.cards?.length) return "";
  const tiers = [...new Set(doc.cards.map((c) => rarityLabel(c.rarity)).filter(Boolean))];
  if (tiers.length < 2) return "";
  return tiers.map((_, i) => `#checklist:has(#clf-r${i}:checked) .cl-row:not([data-r="${i}"]){display:none}`).join("\n");
}

/* THE SUBSET'S OWN LIST, 2 October 2026: the Shiny Vault, the Galarian
   Gallery or the Classic Collection, every card with its printed number and
   its price, on the guide whose packs it comes out of.

   ITS OWN SECTION, NOT ROWS IN THE CHECKLIST, for companion-sets.json's
   reasons: the checklist is the printed set, its count is the count on the
   card, and ten other pages read the file it is built from.

   TEXT ROWS, AND THE PICTURE ON A TAP. These cards' only scans are
   images.pokemontcg.io's 245x342 PNGs, about 183KB each (see the note on
   compRowsBySet), so a pictured row the way the checklist draws one would be
   22MB scrolled to the end of the Shiny Vault. The name is a button instead,
   and the pop-up loads the one card asked for. A row with no scan at all (all
   25 Classic Collection cards) prints its name as text and opens nothing,
   rather than a button that promises a picture it cannot show.

   COLLAPSED, like the checklist, and for the same reason: 122 rows is a long
   scroll between the reader and everything under it. The chase grid above
   already carries the subset's dearest cards with pictures. */
function subsetBand(s, cls, pulled = new Map()) {
  const sub = compListOf(s.id);
  if (!sub) return "";
  const c = sub.meta;
  const label = sub.rows[0].label;
  const n = sub.rows.length;
  const top = sub.priced.slice().sort((a, b) => b.price - a.price)[0] || null;
  const read = longDate(sub.read) || sub.read;
  const src = sub.rows[0].source || "TCGplayer market price";
  // ONE SOURCE SENTENCE FOR THE LIST, carried on the <ol> the pop-up reads it
  // from (grp.dataset.src), because every row shares one feed and one day.
  const rawSrc = sub.priced.length ? `${label}. Raw price: ${src} for an ungraded copy, read ${read}.` : `${label}.`;
  return `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>Filed separately</p>
    <h2>${esc(s.name)} ${esc(label)} card list: <span class="hl">all ${n} cards</span></h2>
    <p class="lede">${esc(c.name[0].toUpperCase() + c.name.slice(1))} comes out of the same ${esc(s.name)} packs and is
      ${n} cards ${c.printed ? "printed with the numbers of the cards they reprint" : `numbered ${esc(c.numbering)}`}. The card
      databases file it as a set of its own, which is why it is listed here rather than in the checklist.${
        top ? ` The most valuable is ${esc(top.name)}, ${esc(top.printed)}, at ${moneyExact(top.price)}.` : ""
      }${sub.rows.some((r) => r.image) ? " Tap a card's name to see it larger." : ""}</p>
    <details class="ig-list cl-det">
      <summary><span class="cl-show">Show all ${n} ${esc(label)} cards</span><span class="cl-hide">Hide the ${esc(label)} list</span></summary>
      <ol class="ig-cards en cs-list" data-zg="subset" data-src="${esc(rawSrc)}">
        ${sub.rows
          .map((r) => {
            const rl = rarityLabel(r.rarity);
            const rips = pulled.get(cardNumKey(r.key)) || [];
            const rip = [...rips].sort((a, b) => String(a.published || "").localeCompare(String(b.published || "")))[0] || null;
            const price = r.price != null ? moneyCompact(r.price) : "No price";
            // The pop-up's data, on the button that opens it. zoomData() is
            // not called: its alts and source walk the whole checklist per
            // card, and 122 rows of that is the weight the checklist's own
            // script exists to avoid. These are the same figures the row
            // prints, so the pop-up cannot disagree with the row.
            const nm = r.image
              // data-avif, 14 October 2026: the local 600w AVIF the chase
              // grid's buttons already carry. Without it a tap here downloaded
              // the 1.2MB remote PNG for all 192 rows, which is the download
              // sync-subset-scans.py exists to remove.
              ? `<button class="cl-zm cs-zm" type="button" data-img="${esc(r.imageLarge || r.image)}"${r.imageAvif ? ` data-avif="${esc(r.imageAvif)}"` : ""} data-name="${esc(r.name)}" data-rarity="${esc([label, rl].filter((x, i, a) => x && a.indexOf(x) === i).join(", "))}" data-number="${esc(r.printed)}" data-price="${esc(price)}"${spData(r.name)}${
                  r.psa10 ? ` data-psa10="${esc(moneyCompact(r.psa10))}"` : ""}${
                  rip ? ` data-rip="/${esc(rip.path)}" data-rip-when="${esc(longDate(rip.published) || "")}"${rips.length > 1 ? ` data-rip-n="${rips.length}"` : ""}` : ""
                } aria-label="Enlarge ${esc(r.name)} ${esc(r.printed)}">${esc(r.name)}</button>`
              : esc(r.name);
            return `<li class="cl-row"><span class="ig-no">${esc(r.printed)}</span>
          <span class="ig-nm">${nm}</span>
          ${r.price != null ? `<span class="ig-pr">${moneyExact(r.price)}</span>` : ""}
          ${rl ? `<span class="ig-rr2">${BOOKLET_MARK[rl] ? rarityMark(BOOKLET_MARK[rl]) : ""}${esc(rl)}${r.psa10 ? ` &bull; <span class="cs-p10">PSA 10 ${moneyCompact(r.psa10)}</span>` : ""}</span>` : ""}</li>`;
          })
          .join("\n        ")}
      </ol>
    </details>
    <p class="price-note">${
      sub.priced.length
        ? `${esc(priceNote({ priceSource: src, pricesChecked: sub.read }))} ${sub.priced.length} of ${n} cards have a price.`
        : `No prices are shown for ${esc(label)} cards: the free price feed this site reads for the checklist does not cover them.`
    }${
        sub.rows.some((r) => r.image)
          ? ` Card pictures are images.pokemontcg.io's scans; TCGdex, which supplies the checklist's, has none for ${esc(label)} cards.`
          : ` Neither card database this site reads has a picture of any ${esc(label)} card, so none is shown.`
      }</p>
  </div>
</section>`;
}

/** "8 weeks earlier", from two ISO dates. */
function leadTime(earlier, later) {
  if (!earlier || !later) return null;
  const days = Math.round((new Date(later) - new Date(earlier)) / 86400000);
  if (days < 7) return null;
  if (days < 60) return `${Math.round(days / 7)} weeks earlier`;
  return `${Math.round(days / 30.44)} months earlier`;
}

function intlBand(s, cls) {
  const e = intlSets[s.id];
  if (!e?.sources?.length) return "";
  const many = e.sources.length > 1;
  const rows = e.sources
    .map((src) => {
      const lead = leadTime(src.released, s.released);
      // Where we have opened packs of this exact set, it has a guide here and
      // the link should stay on the site. Sending someone to TCGdex when we
      // have our own page for it is the one thing this panel should not do.
      const own = guideForForeign.get(`${src.lang}:${src.id}`);
      return `      <li class="intl">
        <p class="intl-lang">${esc(src.langName)}${src.id ? ` &bull; ${esc(src.id)}` : ""}</p>
        <h3 lang="${src.lang}">${esc(src.name)}</h3>
        ${(() => {
          const en = (own && own.english) || src.romaji || null;
          return en && en.toLowerCase() !== String(src.name).toLowerCase()
            ? `<p class="intl-romaji">${esc(en)}</p>`
            : "";
        })()}
        <p class="intl-meta">${[
          src.total ? `${src.total} cards` : null,
          src.released ? longDate(src.released) : null,
        ].filter(Boolean).map(esc).join(" &bull; ")}</p>
        ${lead ? `<p class="intl-lead">Out ${esc(lead)} than the English set</p>` : ""}
        ${own
          ? `<a class="intl-link" href="/sets/${esc(own.id)}.html">Read the ${esc(own.english)} guide &rarr;</a>`
          : // The fallback used to link to www.tcgdex.net/<lang>/sets/<id>, which
            // 404s: TCGdex publishes api., assets. and tcgdex.dev and has no
            // consumer site. Rather than send people to a dead page, the card
            // says plainly that we have not written this one up.
            `<p class="intl-lead is-none">No guide for this one yet</p>`}
      </li>`;
    })
    .join("\n");

  return `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>Same set, other language</p>
    ${(() => {
      // The heading printed the native name only, so "Chaos Rising is also
      // ニンジャスピナー" told an English reader nothing they could hold on to,
      // and the words that would have ("Ninja Spinner") sat below in small
      // italics inside a card. Both names go in the heading now, at the same
      // size, native first because that is what is printed on the pack.
      const named = e.sources.map((x) => {
        const own = guideForForeign.get(`${x.lang}:${x.id}`);
        const en = (own && own.english) || x.romaji || null;
        return { native: x.name, en: en && en.toLowerCase() !== x.name.toLowerCase() ? en : null };
      });
      const native = named.map((n) => esc(n.native)).join(" + ");
      const eng = named.map((n) => n.en).filter(Boolean);
      return `<h2>${esc(s.name)} is also <span class="hl" lang="ja">${native}</span>${
        eng.length ? `<span class="intl-en">${eng.map(esc).join(" + ")}</span>` : ""
      }</h2>`;
    })()}
    <p class="lede intl-lede">${
      many
        ? `Two Japanese sets were merged into one English release, which is why ${esc(s.name)} is bigger than either of them.`
        : `The Japanese release came first. Same cards, different printing and a different set symbol.`
    }${e.note ? ` ${esc(e.note)}` : ""}</p>
    <ul class="intl-grid">
      <li class="intl is-en">
        <p class="intl-lang">English${s.apiId ? ` &bull; ${esc(String(s.apiId).toUpperCase())}` : ""}</p>
        <h3>${esc(s.name)}</h3>
        <p class="intl-meta">${[
          s.total ? `${s.total} cards` : null,
          s.released ? longDate(s.released) : null,
        ].filter(Boolean).map(esc).join(" &bull; ")}</p>
        <p class="intl-lead">The one on this page</p>
      </li>
${rows}
    </ul>
    ${
      e.confidence !== "confirmed"
        ? `<p class="intl-warn">Matched on set numbering and card counts rather than an official statement. If that is wrong, say so on any of the socials.</p>`
        : ""
    }
  </div>
</section>`;
}

/**
 * TOP CHASE CARDS, READ OUT OF THE SAME CHECKLIST AS THE REST OF THE PAGE.
 *
 * ONE SOURCE OF TRUTH PER PAGE. This list used to come from sets.json, which
 * sync-sets.mjs fills from api.pokemontcg.io, while the rarity ladder, the
 * "where the money is" band and the full checklist under it all came from
 * public/data/cards/<id>.json (TCGdex, prices from TCGplayer). Two vendors
 * reading a moving market on two different days, so 22 of 28 set guides priced
 * their own chase card twice and disagreed with themselves a few hundred pixels
 * apart: Umbreon ex read $1,495 in the grid and $1,470.58 in the checklist,
 * Mega Charizard X ex read $712.54 against $715.98. Both reads were honest. A
 * page showing both without reconciling them is not.
 *
 * The checklist wins for the same reason it already won the rarity counts a few
 * hundred lines up: it is the list this page renders card by card, so a reader
 * can check the figure against the page it is printed on. A number they cannot
 * check is worse than no number.
 *
 * IT ALSO FIXES A WRONG CARD, not just a wrong price. api.pokemontcg.io carries
 * no prices at all for the four newest sets, so sets.json held `chase: []` for
 * them and this fell back to data/chase-tcg.json, an eight card list that for
 * Ascended Heroes is missing every Special Illustration Rare. The fallback
 * therefore named Psyduck at $69.94 as that set's chase card while
 * /complete-a-set.html, /cards.html, /pokemon/gengar.html and /rarity.html all
 * named Mega Gengar ex at $1,118.76, which the 295 priced cards in the
 * checklist agree with and which is sixteen times bigger. It looked like a
 * one-set bug only because the same incomplete fallback happened to pick
 * correctly for the other three. A missing chase card is much better than a
 * wrong one, so an incomplete list is no longer allowed to publish one: with no
 * checklist prices the band prints "No prices yet" and says so.
 *
 * TCGplayer product links are the one thing the checklist does not carry, so
 * they come from data/chase-tcg.json, matched on card number. That file is now
 * link-only and covers every set with a checklist, which is why this no longer
 * also reads sets.json's `chase` array for a url.
 *
 * READING BOTH WAS THE PROBLEM. chase-tcg.json only ever held the handful of
 * sets api.pokemontcg.io had no prices for, so the other 24 sets fell through
 * to sets.json's `url`, a prices.pokemontcg.io address that has to be followed
 * through a redirect while the page is being built. A build that depends on a
 * third party answering a redirect breaks when they do not, and that host has
 * been 502ing. One source, no redirect, and a card with no link simply gets no
 * buy button, which the lightbox already handles.
 *
 * NUMBERS ARE UNPADDED here and padded in the checklist ("20" against "020").
 * That is deliberate: unpadded is what data/psa10.json is keyed on and what
 * every other page uses, so padding these would silently drop the PSA 10 line
 * off eight cards.
 */
// The 101 TCGdex image bases that 404 and the 4 TCGplayer urls that 403, so no
// builder emits a dead round trip. Read up here rather than beside the hit
// grid because the chase list below is the first thing that needs it.
const NO_SCAN = new Set(
  (JSON.parse(await readFile(join(ROOT, "data/no-scan.json"), "utf8").catch(() => "{}")).bases || [])
  // THE KEY IS `bases`, AND THIS ASKED FOR `tcgdex`, WHICH DOES NOT EXIST.
  // A missing JSON key is undefined, `|| []` turns that into an empty list, and
  // an empty NO_SCAN excludes nothing, so every one of the 101 scans this file
  // exists to suppress was emitted anyway. The failure mode of a lookup table
  // that silently comes back empty is that everything looks fine: the images
  // just 404 one at a time in the background. The sibling read twelve lines up
  // uses `deadUrls` and was always correct, which is why only half of this
  // feature worked.
);

/* THE SUBSET CARDS AS ROWS, ONE SHAPE FOR EVERY PLACE THAT PRINTS ONE, 2
   October 2026: the hero, the chase grid, the value band, the pop-up and the
   subset's own list all read these, so none of them can print a different
   number, name or date for the same card.

   THE NUMBER IS WHAT THE CARD PRINTS. "SV107/SV122" and "GG44/GG70" are the
   subset's own numbering over its own last card, which is how both subsets
   print it. The Classic Collection prints its ORIGINAL's number ("4/102" on
   Charizard, a bare "24" on the Birthday Pikachu, which was a promo), out of
   the hand-kept map in companion-sets.json that the check above holds to
   public/data/expansions.json. printedNo() is NOT used on any of them: it pads
   a bare one or two digit number to three ("4" to "004"), which is right for
   a modern checklist and wrong on a 1999 Charizard.

   THE PICTURE. TCGdex has no scan for any of the 217 (every subset row in the
   corpus has no `g`); sync-all-printings.mjs found 192 of them on
   images.pokemontcg.io and probed each one, which is `gp`. That host serves a
   245x342 PNG of about 183KB (Charizard VMAX SV107, 183,442 bytes, measured 2
   October 2026) against TCGdex's 16KB AVIF, and nothing smaller, so these go
   where a reader has asked for a card (the chase grid, the hero's three, the
   pop-up) and NOT on every row of a 122 card list. data/no-scan.json is
   honored like everywhere else, and a data/card-shots.json pin is the fallback
   where there is no `gp`. The 25 Classic Collection cards have neither, so
   they are named and priced as rows with no picture. */
const compRowsBySet = new Map();
for (const [setId, c] of Object.entries(companions)) {
  const cp = c.priced ? compPrices.sets?.[setId] : null;
  if (!cp) continue;
  const rows = compCorpus.get(setId) || [];
  const last = rows[rows.length - 1]?.i || "";
  const label = String(c.name).replace(/^the\s+/i, "");
  const out = rows.map((r) => {
    const p = cp.cards?.[r.i] || null;
    let image = null, imageLarge = null;
    let imageAvif = null;
    if (r.gp && !NO_SCAN.has(r.gp)) {
      const loc = SUBSET_SCANS[r.gp];
      image = loc ? loc.src : `${r.gp}.png`;
      // The pop-up takes the local 600w AVIF where there is one and keeps the
      // remote PNG underneath as the fallback for a browser without AVIF.
      imageLarge = `${r.gp}_hires.png`;
      imageAvif = loc ? loc.large : null;
    } else {
      const pin = pinnedShot(c.corpusSet, r.i);
      if (pin) { image = pin.thumb; imageLarge = pin.image; }
    }
    const row = {
      key: r.i,
      name: r.n,
      rarity: r.r,
      printed: c.printed ? c.printed[r.i]?.no || r.i : `${r.i}/${last}`,
      price: typeof p?.price === "number" ? p.price : null,
      psa10: typeof p?.psa10 === "number" ? p.psa10 : null,
      image,
      imageLarge,
      imageAvif,
      read: cp.checked,
      source: compPrices.source || "TCGplayer market price",
      label,
      missing: (cp.missing || []).find((m) => m.n === r.i)?.why || null,
    };
    COMP_BY_KEY.set(`${setId}|${cardNumKey(r.i)}`, row);
    return row;
  });
  compRowsBySet.set(setId, { meta: c, rows: out, read: cp.checked, priced: out.filter((x) => x.price != null) });
}
// compOf() ANSWERS ONLY FOR A SUBSET THAT HAS PRICES. All three lost theirs on
// 13 November 2026 and the pages went on saying "the 0 priced cards of the
// Classic Collection". The card list itself needs no price: compListOf().
const compListOf = (setId) => compRowsBySet.get(setId) || null;
const compOf = (setId) => { const c = compListOf(setId); return c && c.priced.length ? c : null; };

let chaseLinks = {};
try {
  chaseLinks = JSON.parse(await readFile(join(ROOT, "data/chase-tcg.json"), "utf8")).sets || {};
} catch {
  /* run: node scripts/sync-chase.mjs */
}
/* THE LINK FOLLOWS THE PRICE, 14 October 2026. Every card's "Check current
   price" link (the pop-up's button, a no-scan row's link) used to come from
   data/chase-tcg.json and go to TCGplayer, while the figure printed beside it
   is PriceCharting's ungraded guide value (5,552 of the 5,554 checklist rows,
   and every subset row). That is the citation-to-the-wrong-page CLAUDE.md's
   sixth exception calls worse than no link, and a QA sweep found it on all 29
   guides. The link now goes where the price came from: the row's own `pcUrl`
   (written by the PriceCharting sync, the exact product page the figure was
   read off), or for a subset card companion-prices.json's `url`. TCGplayer is
   kept ONLY for a row TCGdex priced (`src: "tcgdex"`, whose prices are
   TCGplayer's), which is two Energy cards today. The "eight chase cards only"
   rule above is unchanged: this picks the host, not which cards get a link. */
const pcRowIx = new Map();
function cardPriceLink(setId, n) {
  if (!pcRowIx.has(setId)) pcRowIx.set(setId, new Map((checklists[setId]?.cards || []).map((c) => [cardNumKey(c.n), c])));
  const row = pcRowIx.get(setId).get(n);
  if (!row) return null;
  // 13 NOVEMBER 2026: every price is TCGplayer's again, so the price link goes
  // to TCGplayer where data/chase-tcg.json has the product. Elsewhere the button
  // becomes "Graded prices on PriceCharting" (the pop-up script reads the host).
  return chaseLinks[setId]?.links?.[n] || null;
}
/** The subset card's PriceCharting page, off the same reading as its price. */
const compPriceLink = (setId, key) => compPrices.sets?.[setId]?.cards?.[key]?.url || null;
/** "pricecharting.com" for an aria-label's "opens on", from the link itself. */
const linkHost = (u) => (/pricecharting\.com/.test(u) ? "pricecharting.com" : /tcgplayer\./.test(u) ? "tcgplayer.com" : new URL(u).hostname.replace(/^www\./, ""));
for (const st of sets) {

  const doc = checklists[st.id];
  const priced = (doc?.cards || []).filter((c) => typeof c.price === "number" && c.price > 0);

  if (!priced.length) {
    // Nothing this page can show its working for, so it shows nothing.
    st.chase = [];
    st.chasePricesAsOf = null;
    st.pricesAsOf = null;
    continue;
  }

  /* THE SUBSET COMPETES FOR THE EIGHT, 2 October 2026. The Shiny Vault is the
     reason anyone opens Shining Fates and its Charizard VMAX is the card, so a
     "most valuable" grid that could not hold it was answering about a
     checklist while the reader asked about a product. Each subset card keeps
     `comp`, which is how every later step knows to print its own number, its
     own read date and its own label rather than a checklist row's. The sort is
     on the figure alone: both columns are PriceCharting's ungraded guide value
     off the same console pages, so ranking one against the other is ranking
     like with like. */
  const comp = compOf(st.id);
  const fromList = priced.map((c) => {
    const n = cardNumKey(c.n);
    const base = c.img && !NO_SCAN.has(c.img) ? c.img : null;
    // A CHECKLIST CARD TCGdex HAS NO SCAN FOR falls back to a data/card-shots
    // .json pin, 2 October 2026: Celebrations' Mew #025/025, its one Secret Rare
    // and its most valuable main-set card, was the last "No scan" in that hero.
    const pin = base ? null : pinnedShot(st.name, c.n);
    return {
      name: c.name,
      number: n,
      rarity: c.rarity,
      price: c.price,
      image: base ? `${base}/low.webp` : pin ? pin.thumb : null,
      imageLarge: base ? `${base}/high.webp` : pin ? pin.image : null,
      url: cardPriceLink(st.id, n),
    };
  });
  const fromComp = (comp?.priced || []).map((r) => ({
    name: r.name,
    number: cardNumKey(r.key),
    rarity: r.rarity,
    price: r.price,
    image: r.image,
    imageLarge: r.imageLarge,
    imageAvif: r.imageAvif,
    // A subset card in the eight gets the same link a checklist card does,
    // to the PriceCharting page its price was read off. 14 October 2026.
    url: compPriceLink(st.id, r.key),
    comp: r,
  }));
  // The whole ranked list is kept for the hero's three, which want the top
  // three WITH A SCAN. On Celebrations the eight dearest are seven Classic
  // Collection cards and Mew, none with a picture, so a fan drawn from the
  // eight alone vanished the day the subset was priced.
  st.chaseAll = [...fromList, ...fromComp].sort((a, b) => b.price - a.price);
  st.chase = st.chaseAll.slice(0, 8);
  // PRICECHARTING, AND THE DATE IS THE PRICE DATE. `doc.checked` is the day
  // TCGdex was read for the CHECKLIST and it moves nightly; `doc.pricesChecked`
  // is the day PriceCharting was read for the money. Stamping the first one
  // against a column of dollars claimed a freshness the figures do not have.
  st.chasePriceSource = "TCGplayer";
  st.priceStamps = {
    priceSource: doc.priceSource,
    pricesChecked: doc.pricesChecked,
    checked: doc.checked,
    pricedBy: doc.pricedBy,
    tcgplayerSet: doc.tcgplayerSet, // the pending path: priceNote drops "via TCGdex"
  };
  // Both stamps, because the price note reads pricesAsOf first and that date
  // described a read this list no longer uses.
  st.chasePricesAsOf = doc.pricesChecked || doc.checked;
  st.pricesAsOf = doc.pricesChecked || doc.checked;
}

const { videos } = JSON.parse(await readFile(join(ROOT, "public/data/videos.json"), "utf8"));

// CARDS WE ACTUALLY PULLED FROM THIS SET, which is a different question from
// the chase list above it. The chase list is what the set is worth hunting;
// this is what came out of the packs on camera, so it is the only part of a set
// guide that no other site can write.
//
// Prices are looked up from the set's own card data, never stored here, so a
// nightly refresh moves this section like everything else. A promo carries its
// own price because it is not in any set checklist.
const HITS = JSON.parse(await readFile(join(ROOT, "data/hits.json"), "utf8")).videos || {};

// SET NAME -> SET ID, for reading hits out of the free text Hit Card field.
// Registered twice: as written, and with the region suffix stripped, because
// the label is "Cyber Judge (JP)" and nobody types the bracket when logging a
// pull. Without the alias every Japanese and Korean hit went unmatched.
const SET_BY_NAME = new Map();
for (const cs of CARD_SETS) {
  const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  SET_BY_NAME.set(norm(cs.label), cs.id);
  SET_BY_NAME.set(norm(String(cs.label).replace(/\s*\((?:JP|KR|CN|TW)\)\s*$/i, "")), cs.id);
}

// Hits typed as prose, grouped by set. The My Hits tab gives a card a number
// and a price; this gives the ones that only ever got a sentence. Both are
// real pulls and a set page should show both.
// RESOLVE A TYPED CARD NAME TO A REAL CARD, so a hit logged as a sentence can
// still show its scan. card-index.json holds every card in every set with its
// number, rarity, price and an image base, which is the same source the grid
// above already uses.
//
// Matching is by name WITHIN THE SET the hit already names, which is a much
// smaller haystack than the whole catalogue and is why this is safe enough to
// do at all. Where a name appears more than once in a set, usually the same
// Pokemon at several rarities, the rarity the owner typed breaks the tie. If it
// cannot, the card stays unresolved and is listed as text rather than shown as
// the wrong scan.
const CARD_INDEX = JSON.parse(await readFile(join(ROOT, "public/data/card-index.json"), "utf8"));
const cardsBySetName = new Map();
{
  const [fName, fSet, fNum, fRar, fPrice] = [0, 1, 2, 3, 4];
  const norm = (x) =>
    String(x || "").toLowerCase().replace(/\b(trainer|supporter|item|stadium)\b/g, " ")
      .replace(/[^a-z0-9]+/g, " ").trim();
  for (const c of CARD_INDEX.cards || []) {
    const k = `${c[fSet]}::${norm(c[fName])}`;
    if (!cardsBySetName.has(k)) cardsBySetName.set(k, []);
    cardsBySetName.get(k).push({
      name: c[fName], set: c[fSet], number: c[fNum], rarity: c[fRar], price: c[fPrice],
    });
  }
}

function resolveCard(setId, cardName, rarityId) {
  const norm = (x) =>
    String(x || "").toLowerCase().replace(/\b(trainer|supporter|item|stadium)\b/g, " ")
      .replace(/[^a-z0-9]+/g, " ").trim();
  const hits = cardsBySetName.get(`${setId}::${norm(cardName)}`) || [];
  if (!hits.length) return null;

  // AN AMBIGUOUS NAME WITH NO RARITY IS NOT RESOLVED, and the comment above
  // this function already promised that. It used to take hits[0], which is the
  // base print, so a name that exists at several rarities in one set silently
  // rendered the cheap one with its scan and its price as though it were the
  // card that was pulled. 985 names in card-index.json are ambiguous inside
  // their own set: the worst is a Prismatic Evolutions Umbreon ex at $7.45
  // against one at $1,470.58, and two of the logged hits already carry a null
  // rarity. Showing the wrong card confidently is worse than showing text.
  if (hits.length === 1) return withImg(hits[0], setId);
  if (!rarityId) return null;

  const want = rarityLabelOf(rarityId).toLowerCase();
  const byRarity = hits.filter((h) => String(h.rarity || "").toLowerCase() === want);
  // Still ambiguous after the rarity narrows it, so still not resolved.
  if (byRarity.length !== 1) return null;
  const pick = byRarity[0];
  return withImg(pick, setId);
}

function withImg(pick, setId) {
  const base = (CARD_INDEX.imgBase || {})[setId];
  const imgBase = base && pick.number ? `${base}/${pick.number}` : null;
  return {
    ...pick,
    img: imgBase && !NO_SCAN.has(imgBase) ? `${imgBase}/low.webp` : null,
  };
}

{
  const homeless = [];
  for (const [vid, list] of Object.entries(HITS)) {
    for (const h of list) if (h.promo && !h.forSet) homeless.push(`${vid}: ${h.card}`);
  }
  if (homeless.length) {
    console.log(`  ${homeless.length} promo(s) have no forSet, so they are on no set page:`);
    for (const x of homeless) console.log(`    ${x}`);
  }
}

const PROSE_HITS = new Map();
{
  const unmatchedAll = [];
  for (const v of videos) {
    if (!v.hitCard) continue;
    const { hits, unmatched } = parseHits(v.hitCard, SET_BY_NAME);
    for (const u of unmatched) unmatchedAll.push(`${v.id}: ${u}`);
    for (const h of hits) {
      if (!PROSE_HITS.has(h.set)) PROSE_HITS.set(h.set, []);
      // `published` rides along so a card pulled in two rips can date each
      // link (2 October 2026, see ripLinks below).
      PROSE_HITS.get(h.set).push({ ...h, path: v.path, label: v.siteTitle || v.title, published: v.published });
    }
  }
  if (unmatchedAll.length) {
    console.log(`  ${unmatchedAll.length} hit fragment(s) named no set we know, so they are not on any set page:`);
    for (const u of unmatchedAll) console.log(`    ${u}`);
  }
}
const hitsBySet = new Map();
for (const [vid, list] of Object.entries(HITS)) {
  for (const h of list) {
    if (!h.set) continue;
    if (!hitsBySet.has(h.set)) hitsBySet.set(h.set, []);
    hitsBySet.get(h.set).push({ ...h, vid });
  }
}
const videoById = new Map(videos.map((v) => [v.id, v]));
const setNameById = new Map(sets.map((x) => [x.id, x.name]));
// Every rip of this set, newest first. The guide previously linked only to
// /videos.html?set=<id>, which is a static file: every variant serves a
// canonical pointing at the bare url, so 888 internal links across the site
// funnelled into one page and not one of the rips was reachable from a guide.
// 115 rip pages sat more than three clicks from the home page as a result.
const ripsList = new Map();
for (const v of videos) {
  for (const id of v.sets || []) {
    if (!ripsList.has(id)) ripsList.set(id, []);
    ripsList.get(id).push(v);
  }
}
for (const list of ripsList.values()) {
  list.sort((a, b) => String(b.published).localeCompare(String(a.published)));
}

// EVERY RUN OF THIS SET, WHICH IS THE FACT THIS PAGE HAD NOWHERE TO PUT.
//
// A run is a YouTube playlist every one of whose videos carries the same single
// set tag. That rule is NOT invented here: scripts/build-playlists.mjs resolves
// its own setId exactly this way, and a playlist spanning several sets, which
// today means Hits Only and only Hits Only, is a sibling of no set at all.
// Mirroring it is the entire point. A count printed beside a link has to be the
// number the page at the far end of that link prints about itself, and the only
// way to guarantee that is to compute it the same way from the same file.
//
// THREE FIGURES, AND WHERE EACH ONE IS ALLOWED TO COME FROM:
//   n      resolved videos, NEVER playlists.json's own count. YouTube's figure
//          counts private and deleted entries that never reach a tile, so it is
//          the wrong number to put next to a link into this tree. That builder
//          says so in as many words; this is the second reader of the same file
//          and it would have been the second place to get it wrong.
//   sec    the sum of the durations, printed ONLY under the condition the
//          playlist page itself prints it under: more than one video, and every
//          one of them timed. A single video run shows no total there, because
//          it would repeat that video's own chip, so it shows none here.
//   cover  the sealed product photograph /playlists.html already carries, from
//          data/playlist-covers.json. One of the 22 has no cover, so a set
//          without one falls back to the set logo rather than to a hole.
//
// Sorted biggest first: the run with the most in it is the one worth offering.
const PLAYLISTS = JSON.parse(
  await readFile(join(ROOT, "public/data/playlists.json"), "utf8").catch(() => '{"playlists":[]}'),
).playlists || [];
const PL_COVERS = JSON.parse(
  await readFile(join(ROOT, "data/playlist-covers.json"), "utf8").catch(() => "{}"),
).covers || {};
const runsBySet = new Map();
for (const p of PLAYLISTS) {
  const vids = (p.videoIds || []).map((id) => videoById.get(id)).filter(Boolean);
  if (!vids.length) continue;
  // NO PATH MEANS NO PAGE TO LINK TO, SO THERE IS NOTHING TO OFFER.
  //
  // build-playlists.mjs sets path only on the playlists that get a page, and
  // sync-youtube.mjs writes a freshly discovered playlist with none. Without
  // this test that playlist renders href="/undefined": a link to a page that
  // cannot exist, on every set guide it touches. It is not hypothetical -- it
  // shipped through a whole build on 20 August 2026 and check-build.py failed
  // it on public/sets/ascended-heroes.html.
  //
  // Skipping is the right answer rather than falling back to the set's video
  // list, because this section's promise is "these runs play in order" and a
  // filtered grid is not a run. A set whose only playlist is skipped falls to
  // the newest-rip row below, which is the same shape as a set with no runs.
  if (!p.path) continue;
  const seen = new Set();
  for (const v of vids) for (const id of v.sets || []) seen.add(id);
  if (seen.size !== 1) continue;
  const setId = [...seen][0];
  const cover = PL_COVERS[p.id] || null;
  if (!runsBySet.has(setId)) runsBySet.set(setId, []);
  runsBySet.get(setId).push({
    title: p.title,
    path: p.path,
    n: vids.length,
    sec: vids.reduce((a, v) => a + (v.duration || 0), 0),
    timed: vids.length > 1 && vids.every((v) => v.duration),
    img: cover && cover.webp ? cover.webp : null,
    alt: (cover && cover.alt) || "",
  });
}
for (const list of runsBySet.values()) list.sort((a, b) => b.n - a.n || b.sec - a.sec);

// m:ss, copied from build-playlists.mjs so the two pages spell a runtime the
// same way. It is deliberately not rounded to "3 min": the figure is the sum of
// the durations printed on the tiles of the page it points at, in the notation
// those tiles use, so a reader can check it.
const clockMS = (sec) => (sec ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` : "");

// The run title with the set name taken off the front, because the heading
// three lines above it has already said the set name and the guide is not a
// list of playlists, it is the Pitch Black page. "Pokemon Chaos Rising ETB
// Opening Series" becomes "ETB Opening Series", which is the half of the title
// that tells two runs apart. The optional Pokemon prefix is there because the owner
// names some playlists "Pokemon <set>" and some "<set>", and the trailing
// channel name is there because he adds it to some and not others.
// FALLS BACK TO THE WHOLE TITLE rather than to a stub: if the trim leaves fewer
// than six characters the title did not have the shape this expects and the
// safe answer is to print what YouTube says.
const runTitle = (title, setName) => {
  const t = String(title).replace(/\s*\|\s*Garbage Rips 585\s*$/i, "").trim();
  const rx = new RegExp(`^(?:Pok[eé]mon\\s+)?${setName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+`, "i");
  const cut = t.replace(rx, "").trim();
  return cut.length >= 6 ? cut : t;
};

const descriptions = plainDashesAll(JSON.parse(await readFile(join(ROOT, "data/descriptions.json"), "utf8").catch(() => "{}")));

function yearsSince(iso) {
  if (!iso) return null;
  // LOCAL DAYS. This was `Date.now() - new Date(iso)`, an absolute instant
  // minus a UTC-midnight parse, so every set guide aged a week at 8pm Eastern:
  // Pitch Black read "4 weeks ago" at 19:44 and "5 weeks ago" at 20:04 on the
  // same evening. See shared/today.mjs.
  const days = daysSince(iso) ?? 0;
  if (days < 0) return "not out yet";
  if (days < 1) return "today";
  if (days < 14) return `${days} day${days === 1 ? "" : "s"} ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  const months = Math.floor(days / 30.44);
  if (months < 24) return `${months} months ago`;
  return `${Math.floor(months / 12)} years ago`;
}

// Sealed product prices keep their cents at every size. moneyCompact() rounds above
// $100, which is right for a card worth "about $400" and wrong for a shelf
// price: it turned a $149.76 Elite Trainer Box into "$150", which is a number
// that appears on no listing anywhere.
const priceUSD = (n) =>
  `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Rarities worth chasing. ONE definition, read off RARITY_ORDER, used by both
 * the highlight in the rarity breakdown and the count in the quick facts, so
 * the two halves of the page cannot say different things.
 *
 * THIS USED TO BE A HAND-KEPT LIST AND IT WENT STALE THE MOMENT THE LADDER
 * GREW. It named ten tiers and the sentence above the count read "N of the M
 * cards are Ultra Rare or better". Four tiers were then added to RARITY_ORDER
 * and not to this list, so seven guides highlighted Ultra Rare and left four
 * neighbouring rows unmarked:
 *
 *   paldean-fates   Shiny Rare 120 and Shiny Ultra Rare 12, unhighlighted,
 *                   sitting ABOVE Ultra Rare on the ladder
 *   crown-zenith, pokemon-go, celebrations, chilling-reign, shining-fates,
 *   rebel-clash     Holo Rare VSTAR and Holo Rare VMAX, unhighlighted
 *
 * BE PRECISE ABOUT WHICH ARGUMENT APPLIES TO WHICH PAIR, because they are not
 * the same argument and this comment said they were. The Shiny pair sorts above
 * Ultra Rare in RARITY_ORDER, so leaving it out contradicted the ladder outright.
 * VSTAR and VMAX sort just BELOW Ultra Rare; what puts them in is the price
 * evidence recorded in shared/format.mjs, medians of $4.17 and $3.30 across the
 * six Sword and Shield sets against Ultra Rare's $2.53. That is an average over
 * sets and it does not hold in every set: on Pokemon GO the guide prints VSTAR
 * $4.17 and VMAX $7.95 against Ultra Rare $2.35 and the highlight reads
 * correctly, while on Crown Zenith it prints VSTAR $1.81 and VMAX $3.20 against
 * Ultra Rare $4.28 and two newly highlighted rows are cheaper than the
 * highlighted row above them. The highlight is a claim about the TIER, which is
 * what a ladder is; the money column beside it is per set and is free to
 * disagree. If that pairing ever needs settling, settle it in RARITY_ORDER,
 * where the ladder is, rather than by keeping a second opinion here.
 *
 * The note that stood here recorded the reason those four were left out and it
 * was a good one: adding Shiny Rare takes Paldean Fates from 22 of 245 to 154 of
 * 245, and "154 of the 245 cards are Ultra Rare or better" is a true count of
 * something the sentence does not describe. So the SENTENCE went first, in
 * derivedFacts below, and the list follows it.
 *
 * THE SHAPE IS A CUT PLUS TWO NAMED EXCEPTIONS, not a list of names, because a
 * list of names is the thing that just went stale. The cut is everything down
 * to and including Holo Rare VMAX, so a tier added to the top of the ladder is
 * chase the day it lands and nobody has to remember this file.
 *
 * WHAT THE CUT DELIBERATELY LEAVES OUT, and it is the rung immediately under
 * it: Holo Rare V, at a $0.99 median, and Double Rare, which replaced it in the
 * Scarlet and Violet era. Both are the workhorse tier of their era rather than
 * a chase, and Double Rare has sat outside this set since it existed.
 *
 * THE TWO EXCEPTIONS ARE BELOW THE CUT AND ARE NAMED ANYWAY. ACE SPEC Rare and
 * Radiant Rare sort under Double Rare on price, which is where RARITY_ORDER
 * puts them, but each is a one-off mechanic printed a handful of times per set
 * that has it (33 ACE SPEC across 6 sets, 6 Radiant across 2) and both were
 * already highlighted before this change. Keeping them is the status quo, not a
 * new claim; they are listed out loud rather than smuggled in by moving the cut
 * down past Double Rare, which would drag 317 Double Rares in with them.
 */
const CHASE_FLOOR = "Holo Rare VMAX";
const CHASE_EXTRA = ["ACE SPEC Rare", "Radiant Rare"];
{
  // Same principle as the orphan check above: a name that is not on the ladder
  // is a silent miscount here rather than a visible failure, so fail loudly.
  const missing = [CHASE_FLOOR, ...CHASE_EXTRA].filter((r) => !RARITY_ORDER.includes(r));
  if (missing.length) {
    throw new Error(
      `CHASE names with no rung in RARITY_ORDER: ${missing.join(", ")}. The chase highlight and the ` +
        `"N of the M cards" count are both derived from RARITY_ORDER, so a renamed tier silently drops ` +
        `out of both. Fix the name here or in shared/format.mjs.`
    );
  }
}
const CHASE = new Set([
  ...RARITY_ORDER.slice(0, RARITY_ORDER.indexOf(CHASE_FLOOR) + 1),
  ...CHASE_EXTRA,
]);

/**
 * THE PRINTED STAR ROW FOR A RARITY NAME, and it is a whitelist on purpose.
 *
 * The rarity ladder is the band a reader scans to find out what is worth
 * chasing, and it was a column of words. The stars are what is actually printed
 * on the card, so drawing them beside the name is the picture that lets somebody
 * hold a card up to the screen. They are inline SVG out of shared/rarity.mjs, so
 * they cost a request and a byte of transfer each: nothing.
 *
 * WHY A HAND-WRITTEN MAP RATHER THAN raritiesIn(). Two reasons, both of which
 * produce a wrong mark rather than no mark.
 *
 *   - raritiesIn("Common") returns "jp-c" and raritiesIn("Uncommon") returns
 *     "jp-u", because the English key in shared/rarity.mjs has no rung for
 *     either. Those two would have painted a JAPANESE letter badge onto every
 *     English guide, on the two most numerous rows of every ladder.
 *   - The key is a photograph of ONE booklet, and RARITY_ORDER carries 21 names
 *     spanning 2020 to 2026. Rainbow Rare, Secret Rare, Shiny Rare, Black White
 *     Rare, Radiant, Amazing and the whole Holo Rare V family are not on that
 *     page, and inventing a star count for them is exactly the confident error
 *     a reference page must not make.
 *
 * So eight names get a mark, they are the eight the booklet actually shows, and
 * every other rung renders as it always did. The caption under the ladder says
 * as much rather than leaving a reader to wonder why some rows have stars.
 *
 * Every id here is checked against RARITY_KEY at build time below, because a
 * typo would silently drop the mark rather than fail.
 */
const BOOKLET_MARK = {
  "Mega Hyper Rare": "mega-hyper",
  "Hyper Rare": "gold",
  "Special Illustration Rare": "sir",
  "Illustration Rare": "ir",
  "ACE SPEC Rare": "ace-spec",
  "Ultra Rare": "ultra",
  "Double Rare": "double-rare",
  "Rare": "rare",
};
{
  const bad = [];
  for (const [name, id] of Object.entries(BOOKLET_MARK)) {
    if (!RARITY_ORDER.includes(name)) bad.push(`"${name}" is not a rung in RARITY_ORDER`);
    if (!rarityMark(id)) bad.push(`"${name}" points at mark id "${id}", which RARITY_KEY does not define`);
  }
  if (bad.length) {
    throw new Error(
      `BOOKLET_MARK does not line up with the rarity key, so a ladder would quietly lose its stars:\n  ` +
        bad.join("\n  ") +
        `\nFix the name here, in RARITY_ORDER (shared/format.mjs) or in RARITY_KEY (shared/rarity.mjs).`
    );
  }
}

// Affiliate config. Off by default; flip enabled in data/affiliate.json once
// the Impact application is approved and every TCGplayer link is rewritten.
let aff = { tcgplayer: { enabled: false } };
try {
  aff = JSON.parse(await readFile(join(ROOT, "data/affiliate.json"), "utf8"));
} catch {
  /* optional */
}
const affOn = Boolean(aff.tcgplayer?.enabled && aff.tcgplayer?.linkTemplate);
/**
 * A set guide's <title>, brand appended only when it fits.
 *
 * The fixed part was "Set Guide: Cards, Rarities & Chase Card Values | Garbage
 * Rips 585", which is 65 characters BEFORE the set name. Every one of the 23
 * guides therefore blew past the ~60 characters Google shows, and the two
 * longest reached 90: the brand and half the description were cut off in the
 * result, on the pages doing most of the site's SEO work.
 *
 * The descriptor is shorter now, and the brand is appended only if the whole
 * thing still fits. Dropping the brand on a long set name is the better trade:
 * the set name is what somebody searched for, and a truncated brand helps
 * nobody. Short names keep it.
 */
const MAX_TITLE = 60;
const setTitle = (name, { chase = true } = {}) => {
  // REWRITTEN 11 NOVEMBER 2026, AND IT REVERSES THE DECISION THAT STOOD HERE.
  // The title was "<Set> Set Guide: Cards & Values | Garbage Rips 585", with
  // the brand "kept in EVERY case" and the descriptor giving way on the five
  // long names, which left those five reading "<Set> Set Guide | Garbage Rips
  // 585": no word in the title for the three things the page actually holds.
  // An SEO audit of the built tree asked for the queries people type instead,
  // "<set> card list", "<set> prices" and "<set> chase cards", and those do not
  // fit beside a 19 character brand: the shortest set name would run 63.
  // So the brand goes, as it already has from the 851 /pokemon/ pages, the rip
  // pages and /sets/ itself for the same width reason. "Set guide" is not
  // lost: it is the Article headline, the breadcrumb and the first words of
  // the meta description, and the site name still reaches a result through
  // og:site_name and the WebSite node.
  //
  // The descriptor still gives way before the set name does. Every name today
  // fits the full pattern (the longest, Prismatic Evolutions, is 54), so the
  // shorter forms are for a name that has not been printed yet. A set with no
  // chase list does not promise chase cards.
  const forms = chase
    ? [`${name} Card List, Prices and Chase Cards`, `${name} Card List and Prices`, `${name} Card List`]
    : [`${name} Card List and Prices`, `${name} Card List`];
  return forms.find((t) => t.length <= MAX_TITLE) || forms[forms.length - 1];
};

// TCGplayer urls only, 14 October 2026: card links can now be PriceCharting
// pages (cardPriceLink), and wrapping one in TCGplayer's affiliate redirect
// would send the reader to the wrong site.
const affLink = (url) =>
  affOn && /^https:\/\/(www\.)?tcgplayer\.com\//.test(url) ? aff.tcgplayer.linkTemplate.replace("{url}", encodeURIComponent(url)) : url;

const ripsBySet = {};
for (const v of videos) for (const s of v.sets || []) ripsBySet[s] = (ripsBySet[s] || 0) + 1;

// HOW MUCH SEALED PRODUCT THIS SET HAS COST US, which is a different question
// from how many videos there are and the guides could not answer it at all.
//
// Asked for by name: "we should be able to see I have opened 3 Chaos Rising
// ETBs ... on the set stats we should show Opened ETB number, Open Booster
// Bundle Number and Single Booster Pack numbers". The obvious answer, counting
// videos, is wrong by a factor of nine: 21 Chaos Rising ETB rips came out of
// THREE ETBs, one pack per video, and every one of those 21 rows says
// "Packs Opened 9" because that is what an ETB holds. Nothing in the catalogue
// distinguished the box from the pack until the sheet gained a Box # column.
//
// SO A BOX IS COUNTED ONLY WHERE A HUMAN NUMBERED IT. `boxNumber` comes from
// the sheet and nowhere else; there is no rule that could derive it, because
// the fact lives in the prose of a description that often carries two different
// numbers in one sentence ("Pack #2 of our third Chaos Rising ETB"). A set
// nobody has numbered yet gets NO count rather than a guess or a zero.
//
// THE COUNT IS THE HIGHEST NUMBER RECORDED, NOT HOW MANY WERE RECORDED, and
// that is the one judgement call in here. "Chaos Rising ETB #3" is a statement
// that there was a first and a second, made by the person who opened them, and
// a box opened off camera is still a box opened. Publishing "1 ETB" on a page
// whose own video list says ETB #3 would be the site arguing with itself.
// The cost is that one mis-key publishes a wrong total, so the gaps are
// reported at build time below rather than left to be noticed.
//
// LOOSE PACKS HAVE NO BOX, so they are counted per video: an id ending in
// "-pack" is single-pack, japanese-pack, korean-pack or chinese-pack and
// nothing else in shared/taxonomy.mjs. Derived from the id rather than listed,
// because every hand-kept product list in this project has gone stale at least
// once. Where such a row states a pack count and the video opened only one set,
// that count is used, so a video opening three loose packs counts three.
//
// AND A BOX THAT IS NOT THIS SET'S BOX IS NOT COUNTED HERE AT ALL. The heading
// on this block is "What we have opened OF THIS SET", so every row is a claim
// that the sealed product it names was this set's sealed product. That is true
// of an ETB, a bundle, an ex Premium Collection and a loose pack. It is not
// true of a First Partner Illustration Collection, which holds one promo pack
// plus TWO ASSORTED boosters: this site's own First Partner guide says "The two
// boosters are assorted rather than a named set: The owner's Series 1 box held one
// Phantasmal Flames and one Mega Evolution pack."
//
// WHAT THAT SHIPPED AS: the two First Partner rips are tagged with the sets
// whose packs were INSIDE them, phantasmal-flames and mega-evolution, and the
// highest box number on them is 6. So this loop credited SIX Collection Boxes
// to Phantasmal Flames and the same six again to Mega Evolution: twelve boxes
// published off six real ones, on two guides, each telling a reader that the
// channel had been through six boxes of THAT set. Six boxes of the First
// Partner line yielded six First Partner promo packs, six Phantasmal Flames
// PACKS and six Mega Evolution PACKS, and not one box of either set.
//
// THE HONEST NUMBER IS NO NUMBER, and it is worth saying why the alternatives
// were rejected rather than just dropping the row. Counting the box as a box of
// this set is the bug. Counting it as a fraction of a box invents a unit
// nobody sells. Counting it as loose packs is the closest to true but files
// six packs that came out of a box under a row headed by a product that is
// bought loose, and the pack count is not recorded for the four boxes that were
// never filmed anyway. What is left is the rule this whole band already runs
// on, stated in the price note on the page: "Anything we have not written a
// number against is not counted here, so these are a floor rather than a
// total." A cross-line box is one more thing this band does not count, and the
// page already tells the reader it is reading a floor. The rips themselves are
// not hidden: both still appear in this set's rip list and rip count above,
// where the claim being made is only that the set turned up in the video.
//
// SAME QUESTION, SAME ANSWER, ONE PLACE. ownLineProduct() is shared/riplabel
// .mjs's list of products that are nobody's set's, and it is the same call the
// tile label makes to keep a set name off the front of one. A second copy of
// that list here is a second thing to go stale.
const LOOSE_PACK = /-pack$/;
const openedBySet = new Map();
for (const v of videos) {
  const prod = (v.products || [])[0];
  if (!prod) continue;
  if (ownLineProduct(v)) continue;
  for (const sid of v.sets || []) {
    if (!openedBySet.has(sid)) openedBySet.set(sid, new Map());
    const per = openedBySet.get(sid);
    if (!per.has(prod)) per.set(prod, { numbered: [], loose: 0 });
    const rec = per.get(prod);
    // ONLY UNDER THE BOX'S OWN SET. A box is numbered within its own set
    // (boxSet when a pack crossed sets, else the first set tag), so a
    // Twilight Masquerade pack out of Surging Sparks ex Premium Collection 2
    // must not tell the Twilight Masquerade guide it opened two of them, and a
    // multi-set whole-box video is one set's box, not every set's.
    if (v.boxNumber && (v.boxSet || (v.sets || [])[0]) === sid) rec.numbered.push({ n: v.boxNumber, published: v.published });
    if (LOOSE_PACK.test(prod)) {
      rec.loose += (v.sets || []).length === 1 && v.packs > 0 ? v.packs : 1;
    }
  }
}

/** The rows a set's "what we have opened" block prints, biggest count first. */
function openedRows(setId) {
  const per = openedBySet.get(setId);
  if (!per) return [];
  const rows = [];
  for (const [prod, rec] of per) {
    const highest = rec.numbered.length ? Math.max(...rec.numbered.map((x) => x.n)) : 0;
    const n = highest || rec.loose;
    if (n > 0) rows.push({ prod, n, counted: highest ? "boxes" : "packs" });
  }
  // BOXES BEFORE LOOSE PACKS, then biggest first. Sorting on the count alone
  // put "13 Single Packs" ahead of "3 Elite Trainer Boxes" on Chaos Rising,
  // which buries the only number on the block that took a human to record
  // behind the one that did not.
  return rows.sort(
    (a, b) =>
      (b.counted === "boxes") - (a.counted === "boxes") || b.n - a.n || a.prod.localeCompare(b.prod)
  );
}

// WHERE THE TYPED NUMBER AND THE LOG DISAGREE, SAY SO AT BUILD TIME.
//
// The typed number wins on the page, for the reason argued above, and the price
// of that is that nothing would ever notice a 33 typed for a 3. So the same
// numbers are ALSO derived the only way they can be, by counting the distinct
// boxes the log has actually seen in publish order, and every disagreement is
// printed. A box numbered 3 that is the first one on record is either a typo or
// two videos that were never numbered, and both are worth knowing about.
//
// It is deliberately NOT printed on the page. A public set guide is not the
// place for a note about the completeness of a spreadsheet, and the person who
// can fix it is the person running this build.
{
  const gaps = [];
  for (const [sid, per] of openedBySet) {
    for (const [prod, rec] of per) {
      if (!rec.numbered.length) continue;
      const order = [];
      for (const x of [...rec.numbered].sort((a, b) => String(a.published).localeCompare(String(b.published)))) {
        if (!order.includes(x.n)) order.push(x.n);
      }
      order.forEach((n, i) => {
        if (n !== i + 1) {
          gaps.push(
            `${sid} / ${prod}: #${n} came ${i + 1} of ${order.length} in the order this log saw them, ` +
              `so the numbering has a gap. Either the earlier ones were never numbered in the sheet, ` +
              `or the number is a typo.`
          );
        }
      });
    }
  }
  if (gaps.length) {
    console.log(`  ${gaps.length} box number(s) do not line up with what the log has seen:`);
    for (const g of gaps.slice(0, 12)) console.log(`    ${g}`);
    if (gaps.length > 12) console.log(`    ...and ${gaps.length - 12} more`);
    console.log(`    The pages print the number you typed, because you are the one who opened them.`);
  }
}

// Sealed products and their TCGplayer market prices, from sync-products.mjs.
// Optional: a set with no entry simply renders no band rather than an empty one.
let productsBySet = {};
try {
  productsBySet = JSON.parse(await readFile(join(ROOT, "public/data/products.json"), "utf8")).sets || {};
} catch {
  /* run: node scripts/sync-products.mjs */
}

/* ===================================== THE SHELF PRICE BESIDE THE MARKET ONE
 *
 * 2 October 2026. The sealed band printed one price per product, TCGplayer's
 * market figure, and its lede told a reader that on some sets "the bigger boxes
 * cost more per pack, not less". That is true at market and false on a shelf:
 * Pokemon Center sells the Perfect Order booster box at $161.64 for 36 packs and
 * the bundle at $26.94 for 6, which is $4.49 a pack either way. A reader in a
 * shop holding a box was being handed the one number on the page that does not
 * describe the shop. So each product now carries, where this repo holds one:
 *
 *   1. THE POKEMON CENTER PRICE for that exact product, out of
 *      data/pokemon-center-prices.json, which this site treats as the
 *      manufacturer's suggested price (data/msrp.json's _readme, and
 *      shared/msrp-basis.mjs's MSRP_FACTS, say why). Read date printed.
 *   2. DATED READINGS FROM PHYSICAL RETAILERS for the same product, each
 *      linking to that retailer's own page on this site (/retailers/<slug>.html,
 *      internal, so teal), never to the shop.
 *   3. THE MULTIPLE, market over the Pokemon Center price, with its band name
 *      from data/over-msrp.json, labeled as the rule of thumb it is.
 *
 * NOTHING IS GUESSED. A product with no reading of its own gets none of the
 * three: in particular the type-level suggested price on /msrp.html (an Elite
 * Trainer Box is $49.99) is NOT stamped onto a set's ETB, because a special set
 * is not obliged to sell at the type's figure and a 2021 box is not priced like
 * a 2026 one. msrp.json's own _readme makes the generational argument at length.
 *
 * ------------------------------------------------------ WHAT IS REUSED, AND WHY
 *
 * build-msrp.mjs's resolvePC is the matcher the brief named, and it is not
 * exported and is not this file's to edit. What it does is the rule kept here:
 * a Pokemon Center figure is joined by an EXACT NAME, the name is looked up in
 * a by-name index that holds EVERY reading under that name, and a name two SKUs
 * share at different prices identifies no price at all. It throws on that,
 * because its names are typed by a human who asserted them; this join derives
 * its names, so the same finding drops the figure and says so in the build log
 * instead of stopping 44 pages over one shop title.
 *
 * The other half is msrp.json's human type check, reused as data rather than
 * re-derived: each row's `pcFrom` lists the readings a person verified ARE that
 * product type ("a display box cannot be priced by multiplying a pack", "Pokemon
 * Center never writes the word blister"). A reading this join lands on that a
 * person filed under a DIFFERENT type is refused. And the retailer readings come
 * through shared/listings.mjs's loadListings(), the one loader /msrp.html,
 * /retailers.html and /what-to-buy.html already share, which is what enforces
 * first-party sellers and throws on anything it cannot attribute.
 *
 * ------------------------------------------------- THE FULL SET PREFIX, ALWAYS
 *
 * The trap the brief named and the one this join is shaped around: "Mega
 * Evolution-Ascended Heroes Mini Tin" contains "Mega Evolution", and Mega
 * Evolution is a set with a guide of its own. Pokemon Center writes a set's
 * products as "<Set> ..." or "<Era>-<Set> ...", so a reading belongs to a set
 * only when the set's whole name sits at the very start or straight after the
 * one era hyphen, followed by a space. "Mega Evolution-Perfect Order" fails both
 * for Mega Evolution, and "Mega Evolution Booster Bundle (6 Packs)" passes.
 * Retailers write "Mega Evolution Ascended Heroes" with no hyphen at all, so a
 * retailer reading names a set when the set's name appears as whole words and is
 * NOT followed straight away by another set's name, which is what an era word
 * looks like. A reading that still names two sets names none.
 */
const PC_FILE = JSON.parse(await readFile(join(ROOT, "data/pokemon-center-prices.json"), "utf8"));
const MSRP_FILE = JSON.parse(await readFile(join(ROOT, "data/msrp.json"), "utf8"));
const OVER_BANDS = (JSON.parse(await readFile(join(ROOT, "data/over-msrp.json"), "utf8")).bands || []);
const { listings: SHOP_LISTINGS } = await loadListings();

// Every reading under a name, never the last one seen: resolvePC's own fix for
// the two "V Heroes Tin (Espeon V)" SKUs at $19.99 and $24.99.
// A READING CAN CARRY ITS OWN DATE, since 12 November 2026. The file's readOn
// is the 17 August pass; products read later (Delta Reign, by the owner's ask)
// say so on the row, and a guide must print the date its own figures were read.
// The OLDEST date among the readings behind a figure is the honest one.
const pcReadOf = (rows) => rows.map((r) => r.readOn || PC_FILE.readOn).sort()[0] || PC_FILE.readOn;
const pcReadSpan = (dates) => {
  const ds = [...new Set(dates.filter(Boolean))].sort();
  if (!ds.length) return esc(longDate(PC_FILE.readOn));
  return ds.length === 1 ? esc(longDate(ds[0])) : `between ${esc(longDate(ds[0]))} and ${esc(longDate(ds[ds.length - 1]))}`;
};
const PC_INDEX = new Map();
for (const p of PC_FILE.products || []) {
  if (!PC_INDEX.has(p.name)) PC_INDEX.set(p.name, []);
  PC_INDEX.get(p.name).push(p);
}
// Which msrp.json type a person filed each Pokemon Center reading under.
const PC_TYPE = new Map();
for (const row of MSRP_FILE.products || []) for (const n of row.pcFrom || []) PC_TYPE.set(n, row.label);

const foldName = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "");
const reLit = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// "<Set> rest" or "<Era>-<Set> rest" for Pokemon Center, and also "<Era>: <Set>"
// for TCGplayer's own titles ("Mega Evolution: Ascended Heroes Collection").
const restAfterSet = (setName, name, seps) => {
  const m = new RegExp(`^(?:[^${seps}]+[${seps}]\\s*)?${reLit(foldName(setName))} (.+)$`, "i").exec(foldName(name));
  return m ? m[1] : null;
};
// The part of a product name that identifies the SKU once the set is known:
// brackets and parentheses agree ("Mini Tin [Flareon]" is "Mini Tin
// (Flareon)"), and the shop's own pack-count tags and "(Exclusive)" go, because
// TCGplayer leaves them off the same box. "Booster Display Box" is Pokemon
// Center's name for a booster box, and msrp.json's booster box row lists twelve
// of them under that type, which is the evidence for the one alias here.
const skuKey = (rest) => String(rest || "")
  .replace(/\[([^\]]+)\]/g, "($1)")
  .replace(/\s*\(exclusive\)/gi, "")
  .replace(/\s*\(\d+\s+(?:packs?|cards)(?:\s*&[^)]*)?\)/gi, "")
  .replace(/\bbooster display box\b/gi, "Booster Box")
  .replace(/\s+/g, " ").trim().toLowerCase();

// THE msrp.json TYPES A products.json ROW CAN BE, by its kind and, where the
// kind is broad, its name. A size word ("Half Booster Box", "Enhanced") is a
// different SKU and is no type here, the same call packsIn() makes below.
function productTypes(p) {
  const nm = String(p.name || "");
  if (/\b(half|enhanced|jumbo|double)\b/i.test(nm)) return [];
  switch (p.kind) {
    case "Booster Box": return ["Booster box"];
    case "Elite Trainer Box": return ["Elite Trainer Box"];
    case "Pokemon Center Elite Trainer Box": return ["Pokemon Center Elite Trainer Box"];
    case "Booster Bundle": return ["Booster Bundle"];
    case "Single Pack": return ["Sleeved booster pack", "Loose booster pack"];
    case "Build & Battle Box": return ["Build and Battle Box"];
    case "Tin": return /\bmini tin\b/i.test(nm) ? ["Mini tin"] : [];
    case "Blister Pack": return /\b(3|three)[- ]?(pk|pack|booster)/i.test(nm) ? ["Three-pack blister"] : [];
    case "Collection Box": return /\bbinder collection\b/i.test(nm) ? ["Binder Collection"] : [];
    default: return [];
  }
}

const pcDropped = [];
/** The Pokemon Center reading for this exact product on this set, or null. */
function pcPriceFor(s, p) {
  const want = restAfterSet(s.name, p.name, ":\\-");
  if (!want) return null;
  const key = skuKey(want);
  const types = productTypes(p);
  const hits = [];
  for (const [name, all] of PC_INDEX) {
    const rest = restAfterSet(s.name, name, "\\-");
    if (!rest || skuKey(rest) !== key) continue;
    hits.push({ name, all });
  }
  if (!hits.length) return null;
  const prices = new Set(hits.flatMap((h) => h.all.map((x) => x.price)));
  if (prices.size !== 1) {
    pcDropped.push(`${s.id} / ${p.name}: ${hits.length} Pokemon Center name(s) match at ${[...prices].join(" and ")}, so no one price`);
    return null;
  }
  const filed = hits.map((h) => PC_TYPE.get(h.name)).filter(Boolean);
  // Only a CONFLICT refuses: a product this file has no type for (a pin
  // collection, an enhanced box) is still that exact SKU by name, and msrp.json
  // filing it somewhere is no evidence against the match.
  if (types.length && filed.some((t) => !types.includes(t))) {
    pcDropped.push(`${s.id} / ${p.name}: msrp.json files "${hits[0].name}" as ${filed.join(", ")}, not as ${types.join(" or ") || "this kind"}`);
    return null;
  }
  const first = hits[0].all[0];
  return { price: first.price, name: first.name, url: `${PC_FILE.base || ""}${first.path}`, readOn: pcReadOf(hits.flatMap((h) => h.all)), n: hits.reduce((a, h) => a + h.all.length, 0) };
}

// Set membership for a retailer's free-text title. Dashes and colons are
// spacing in these titles ("Mega Evolution—Pitch Black", "Card Game: Perfect
// Order"), so they fold to spaces before the whole-word test.
const SET_NAMES = sets.map((x) => ({ id: x.id, re: new RegExp(`(?:^|[^a-z0-9])${reLit(foldName(x.name).toLowerCase())}(?=$|[^a-z0-9])`, "g"), name: foldName(x.name).toLowerCase() }));
function listingSetId(title) {
  const t = foldName(title).toLowerCase().replace(/[‐-―:\-]+/g, " ").replace(/\s+/g, " ");
  const found = new Set();
  for (const s of SET_NAMES) {
    for (const m of t.matchAll(s.re)) {
      const after = t.slice(m.index + m[0].length).replace(/^\s+/, "");
      // An era word: followed straight away by another set's whole name.
      if (SET_NAMES.some((o) => o.id !== s.id && after.startsWith(o.name) && /^($|[^a-z0-9])/.test(after.slice(o.name.length)))) continue;
      found.add(s.id);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}
const LISTINGS_BY_SET = new Map();
for (const l of SHOP_LISTINGS) {
  if (l.seller !== "first-party") continue; // loadListings guarantees it; this page re-asserts it
  const id = listingSetId(l.product);
  if (!id) continue;
  if (!LISTINGS_BY_SET.has(id)) LISTINGS_BY_SET.set(id, []);
  LISTINGS_BY_SET.get(id).push(l);
}
/** This guide's retailer readings, joined to its products by type, each used once. */
function shopReadings(s, items) {
  const out = new Map(items.map((p) => [p, []]));
  for (const l of LISTINGS_BY_SET.get(s.id) || []) {
    const p = items.find((x) => productTypes(x).includes(l.baseLabel));
    if (p) out.get(p).push(l);
  }
  return out;
}
/** data/over-msrp.json's band for a multiple. The edges are judgement; the page says so. */
const overBand = (x) => OVER_BANDS.find((b) => b.upto == null || x <= b.upto) || null;

/* THE SHELF LINES UNDER ONE PRODUCT, 2 October 2026: its Pokemon Center
   price and read date, the market multiple with its band, and the dated shop
   readings grouped by retailer. Prices are pink because they are marks; a
   retailer's name is teal because it is a route to that retailer's page here.
   A shop multiple divides by THIS product's Pokemon Center price and nothing
   else, so a guide with no reading of its own prints the shop's figure and its
   date and no multiple, rather than dividing by a type-level number that may
   not be this box's. Retailers in name order and readings newest first, never
   by the multiple (over-msrp.json's _readme: no league table). */
function shelfLines(s, p, pc, ls) {
  if (!pc && !ls.length) return "";
  const out = [];
  if (pc) {
    const packs = packsIn(p, s.released);
    const x = typeof p.market === "number" && p.market > 0 ? p.market / pc.price : null;
    const band = x ? overBand(x) : null;
    // Each phrase is a no-break run, so a narrow card breaks between "at
    // Pokemon Center", the read date and the per-pack figure, never inside one.
    out.push(`<p class="prod-pc"><b>${priceUSD(pc.price)}</b> <span><span class="nw">at Pokemon Center,</span> <span class="nw">read ${esc(shortDate(pc.readOn))}</span>${
      packs && packs > 1 ? ` <span class="nw">&bull; ${priceUSD(pc.price / packs)} a pack</span>` : ""}</span></p>`);
    if (x) out.push(`<p class="prod-x">Market is ${multStr(x)}x that${band ? `: ${esc(band.label.toLowerCase())}` : ""}</p>`);
  }
  if (ls.length) {
    const by = new Map();
    for (const l of ls) {
      if (!by.has(l.retailerId)) by.set(l.retailerId, { r: l.retailer, rows: [] });
      by.get(l.retailerId).rows.push(l);
    }
    const groups = [...by.values()].sort((a, b) => a.r.name.localeCompare(b.r.name));
    // "Assorted" or "styles may vary" is a different promise from one named
    // design, and a sleeved pack is a different SKU from a loose one, so a
    // reading that is either says so in a word rather than in the shop's own
    // title (which can carry an em dash, and this site prints none).
    const word = (l) => /assorted|styles may vary|blind/i.test(l.product) ? " assorted"
      : /sleeved/i.test(l.baseLabel) && p.kind === "Single Pack" ? " sleeved" : "";
    out.push(`<p class="prod-shops"><span class="prod-k">In shops</span> ${groups.map((g) => {
      const who = g.r.slug ? `<a href="/retailers/${esc(g.r.slug)}.html">${esc(g.r.name)}</a>` : esc(g.r.name);
      const rows = g.rows.slice().sort((a, b) => String(b.read).localeCompare(String(a.read)) || a.amount - b.amount);
      return `<span class="prod-shop">${who} ${rows.map((l) => `<span class="nw"><b>${priceUSD(l.amount)}</b>${word(l)}${
        pc ? ` (${multStr(l.amount / pc.price)}x)` : ""} <i>${esc(shortDate(l.read))}</i></span>`).join(", ")}</span>`;
    }).join(" ")}</p>`);
  }
  return `\n          ${out.join("\n          ")}`;
}

/**
 * "What you can buy": the sealed products for this set, cheapest first.
 *
 * Two prices per product, because they answer different questions and people
 * conflate them constantly. Market is what it actually sells for, which is the
 * honest number for "is this worth it". Low is the cheapest listing right now,
 * which is what you would pay today. Showing only one of them would mislead in
 * one direction or the other, and on some products they are wildly apart: the
 * Phantasmal Flames booster box reads $391 market against an $87 low.
 *
 * Images are hotlinked to TCGplayer's CDN. Every card links back to the
 * listing, and the band says out loud where the numbers came from and when,
 * because these move daily and a stale price presented as current is the one
 * way this section could actually cost somebody money.
 */
/**
 * How many packs are in a sealed product, READ OFF THE BLURB ON THE SAME CARD.
 *
 * Deliberately not a lookup table keyed by product kind. The blurb is printed
 * two lines above the price on the page, so a reader can check the division
 * themselves, and a kind-keyed table is exactly what would have got this wrong:
 * eight of the fifteen "Booster Box" entries are a HALF booster box, which is a
 * different number of packs from the "36 packs" the kind carries. Dividing
 * those by 36 would have published a per-pack price roughly half the real one
 * on a third of the guides.
 *
 * So: a count only when the blurb states one, and never when the product name
 * carries a size word whose real pack count is not in our data. No count means
 * no per-pack figure on that card. Blisters, tins and collection boxes say
 * "packs plus a promo" with no number and are left alone for the same reason.
 */
const SIZE_WORD = /\b(half|enhanced|mini|jumbo|premium|double)\b/i;
/**
 * AND THE BLURB IS ONLY SOURCED FOR THE ERA IT WAS WRITTEN ABOUT.
 *
 * The blurbs are per-KIND constants hardcoded in sync-products.mjs describing
 * current product. "9 packs plus sleeves and dice" is carried by every Elite
 * Trainer Box entry, and nine is right for a main expansion from the Scarlet &
 * Violet era onward: four pokemon.com product pages and three official
 * expansion pages say so, recorded in data/pack-counts-current.json and
 * published on /how-many-packs.html. It is not a fact about the product line.
 * Elite Trainer Boxes have held 7, 8, 9 and 10 packs, the Celebrations one held
 * ten Celebrations packs plus five from other sets, and the Pokemon Center
 * versions have always held more.
 *
 * Six sets in the nightly pull predate that window (Rebel Clash, Shining Fates,
 * Chilling Reign, Celebrations, Pokemon GO, Crown Zenith) and their guides were
 * dividing by the current constants. So the generics stop at the Scarlet &
 * Violet base set release, which is also when the Booster Bundle was invented.
 * "Single Pack" is exempt: one pack is one pack in every era.
 *
 * Same gate, same date and the same reasoning as build-pack-prices.mjs, which
 * prints per-pack figures for the same products. If you change one, change the
 * other: a reader will compare the two pages.
 */
const GENERIC_FROM = "2023-03-31";
function packsIn(p, released) {
  if (SIZE_WORD.test(p.name || "")) return null;
  if (p.kind !== "Single Pack" && String(released || "") < GENERIC_FROM) return null;
  const blurb = String(p.blurb || "");
  const m = /^(\d+)\s+packs?\b/i.exec(blurb);
  const n = m ? Number(m[1]) : /^one pack\b/i.test(blurb) ? 1 : null;
  if (n === null) return null;
  if (!Number.isInteger(n) || n < 1 || n > 40) {
    throw new Error(`packsIn: "${p.name}" parsed ${n} packs out of "${blurb}", which cannot be right.`);
  }
  if (p.kind === "Single Pack" && n !== 1) {
    throw new Error(`packsIn: "${p.name}" is a Single Pack but its blurb says ${n} packs.`);
  }
  return n;
}

/**
 * What to CALL a product, and what to say is inside it.
 *
 * `kind` and `blurb` are per-kind generics written by sync-products.mjs, and on
 * eight of the twenty-three guides they are wrong about the same product:
 * TCGplayer sells a "Half Booster Box" and the card was labelling it "Booster
 * Box" with "36 packs" underneath. The guide was already printing a pack count
 * for a product that does not hold that many; adding a price per pack on top of
 * it would have doubled the error rather than introduced it.
 *
 * Where the product NAME ends in "<size word> <kind>" the size word is real and
 * the generic blurb is not, so the name wins and the blurb is DROPPED rather
 * than corrected. How many packs a half box or an enhanced box holds is not in
 * our data, and a plausible guess in a slot people read as a fact is exactly
 * the thing this site does not do.
 */
function productLabel(p, released) {
  // REQUIRED, NOT OPTIONAL, and this guard exists because the missing argument
  // shipped for one build. Three call sites were left passing only the product,
  // so `released` was undefined, "" sorted before every date, and every product
  // on every guide fell through the era gate below and printed "Pack count not
  // in our data". A silently absent argument here reads as a data problem
  // rather than a code one, which is the worst way for it to fail.
  if (!released) throw new Error(`productLabel("${p.name}") was called without the set's release date`);
  // The blurb is a claim about the contents, printed two lines above the price,
  // so it has to obey the same era gate as the division does. Dropping the
  // per-pack figure for a 2021 Elite Trainer Box while still printing "9 packs
  // plus sleeves and dice" under it would leave the wrong number on the page and
  // only remove the arithmetic that made it checkable.
  const stale = p.kind !== "Single Pack" && String(released || "") < GENERIC_FROM && /^\d+\s+packs?\b/i.test(String(p.blurb || ""));
  const blurb = stale ? "Pack count not in our data" : p.blurb;
  const q = SIZE_WORD.exec(p.name || "")?.[1];
  if (!q) return { kind: p.kind, blurb };
  const full = `${q} ${p.kind}`;
  if (!String(p.name).toLowerCase().endsWith(full.toLowerCase())) return { kind: p.kind, blurb };
  return { kind: full.charAt(0).toUpperCase() + full.slice(1), blurb: "Pack count not in our data" };
}

/** Market price per pack, or null where the pack count is not knowable. */
function perPack(p, released) {
  const packs = packsIn(p, released);
  if (!packs || typeof p.market !== "number" || !(p.market > 0)) return null;
  const each = p.market / packs;
  if (!Number.isFinite(each) || each <= 0 || each > p.market + 0.005) {
    throw new Error(`perPack: "${p.name}" gives ${each} per pack from ${p.market} over ${packs} packs.`);
  }
  return { packs, each };
}

/* THE PRODUCT WORDS FOR THE SEALED BAND'S HEADING, 2 October 2026. At most
   three, in the order people search them, and only kinds that are actually in
   this guide's list: "Perfect Order booster box, ETB and pack prices". Both
   Elite Trainer Box kinds are one "ETB"; a Half Booster Box is filed as kind
   Booster Box and is one. Nothing recognized falls back to "sealed product". */
const PRODUCT_WORD = [
  [/^Booster Box$/, "booster box"],
  [/Elite Trainer Box$/, "ETB"],
  [/^Single Pack$/, "pack"],
  [/^Booster Bundle$/, "booster bundle"],
];
function productWords(items) {
  const have = PRODUCT_WORD.filter(([rx]) => items.some((p) => rx.test(p.kind || ""))).map(([, w]) => w).slice(0, 3);
  if (!have.length) return "sealed product";
  return have.length === 1 ? have[0] : `${have.slice(0, -1).join(", ")} and ${have[have.length - 1]}`;
}

function productBand(s, cls) {
  const entry = productsBySet[s.id];
  if (!entry?.products?.length) return "";

  const items = [...entry.products].sort((a, b) => a.market - b.market);
  const cheapest = items[0];

  // THE QUESTION THE OLD BAND DID NOT ANSWER. It listed six prices for six
  // differently sized things, cheapest total first, which tells you what you can
  // afford and not what anything costs. A booster box at $179 next to a pack at
  // $6.55 is not a comparison until both are per pack.
  const perPacks = items
    .map((p) => ({ p, ...(perPack(p, s.released) || {}) }))
    .filter((x) => x.each)
    .sort((a, b) => a.each - b.each);
  const bestPack = perPacks[0] || null;
  const singly = perPacks.find((x) => x.packs === 1) || null;
  const next = perPacks[1] || null;
  // Two different questions, and the lede answers whichever ones apply without
  // saying the same dollar figure twice. "Cheapest way in" is the smallest
  // amount of money that gets you playing. "Cheapest per pack" is what a pack
  // costs, which is the one that decides between a box and a handful of packs.
  // "Pokemon Center" keeps its capitals: it is a shop's name, and the shelf
  // sentence below puts it in prose for the first time (2 October 2026).
  const name = (x) => esc(productLabel(x, s.released).kind.toLowerCase().replace(/^pokemon center /, "Pokemon Center "));
  // EVERY COMPARISON BELOW IS SCOPED TO MARKET NOW, 2 October 2026. The lede
  // said "on this set the bigger boxes cost more per pack, not less" as a fact
  // about the boxes, and it is a fact about TCGplayer. On Pokemon Center's own
  // shelf a booster box and a bundle both come to $4.49 a pack (Perfect Order,
  // read August 17, 2026), so the same sentence is false at the shelf price on
  // exactly the sets where the reader is most likely to be standing in a shop.
  // The market sentences keep their figures and say "at market"; the shelf
  // sentence after them is printed only from this set's own Pokemon Center
  // readings, so where there are none it says nothing rather than borrowing a
  // type-level figure.
  let lede = `Every sealed ${esc(s.name)} product still being sold, cheapest first at TCGplayer market price.`;
  const cheaperBox = bestPack && singly && bestPack.p !== singly.p;
  const off = cheaperBox ? Math.round(((singly.each - bestPack.each) / singly.each) * 100) : 0;

  if (singly && cheapest === singly.p) {
    // A single pack is both the smallest outlay and, on 13 of the 23 sets, the
    // cheapest pack there is. Saying "$6.55" twice in two sentences is what the
    // first draft did, so the two claims share one figure here.
    lede += cheaperBox
      ? ` At market, the cheapest way in is one pack at ${priceUSD(singly.each)}, but the cheapest pack in the set is inside the
      ${name(bestPack.p)} at ${priceUSD(bestPack.each)}${off >= 1 ? `, which is ${off}% less` : ""}.`
      : ` At market, the cheapest way in is also the cheapest pack: one pack at ${priceUSD(singly.each)}.${
          next ? ` The ${name(next.p)} works out at ${priceUSD(next.each)} a pack, so at market prices the bigger boxes
      cost more per pack on this set, not less.` : ""
        }`;
  } else {
    lede += ` At market, the cheapest way in is ${name(cheapest)} at ${priceUSD(cheapest.market)}.`;
    if (cheaperBox) {
      lede += ` Packs bought one at a time are ${priceUSD(singly.each)} each; the cheapest pack in the set is inside the
      ${name(bestPack.p)} at ${priceUSD(bestPack.each)}${off >= 1 ? `, which is ${off}% less` : ""}.`;
    } else if (bestPack && singly) {
      lede += ` At market, no box here beats a single pack per pack, at ${priceUSD(singly.each)}${
        next ? `: the ${name(next.p)} works out at ${priceUSD(next.each)}` : ""
      }.`;
    } else if (bestPack) {
      lede += ` At market, the cheapest pack here is inside the ${name(bestPack.p)} at ${priceUSD(bestPack.each)}.`;
    }
  }

  // THE SHELF, out of this set's own Pokemon Center readings and the same pack
  // counts the market division uses (packsIn, so the era gate and the size-word
  // guard hold here too). Up to four, cheapest a pack first.
  const shelf = new Map(items.map((p) => [p, pcPriceFor(s, p)]));
  const shops = shopReadings(s, items);
  const shelfPer = items
    .map((p) => ({ p, pc: shelf.get(p), packs: packsIn(p, s.released) }))
    .filter((x) => x.pc && x.packs)
    .map((x) => ({ ...x, each: x.pc.price / x.packs }))
    .sort((a, b) => a.each - b.each);
  if (shelfPer.length) {
    const said = shelfPer.slice(0, 4);
    // Products that come to the same cent share one figure, so a reader sees
    // "the booster box and the booster bundle at $4.49 a pack" as the one fact
    // it is rather than the same number twice in a row.
    const runs = [];
    for (const x of said) {
      const last = runs[runs.length - 1];
      if (last && Math.abs(last.each - x.each) < 0.005) last.items.push(x);
      else runs.push({ each: x.each, items: [x] });
    }
    const and = (xs) => (xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
    const list = and(runs.map((r, i) => `${and(r.items.map((x) => `the ${name(x.p)}`))} at ${priceUSD(r.each)}${
      i === 0 && !(r.items.length === 1 && r.items[0].packs === 1) ? " a pack" : ""}`));
    const flat = said.length > 1 && runs.length === 1;
    lede += ` Pokemon Center's own prices, read ${pcReadSpan(said.map((x) => x.pc.readOn))}, put ${list}.${
      flat ? " On that shelf the size of the box makes no difference to what a pack costs." : ""
    }`;
  }
  const anyShelf = items.some((p) => shelf.get(p));
  const anyShop = items.some((p) => (shops.get(p) || []).length);

  // imgDims(), not a literal, and on TCGplayer's host it deliberately returns
  // NOTHING. These 139 photos carried width="245" height="337", which is a card
  // scan's shape: the real files are 200x268, 200x294, 200x360 and 200x417
  // depending on the product, so the declaration was wrong by up to 34%. It
  // reserved nothing anyway, because .prod-shot is a fixed 88x88 box with
  // object-fit:contain. Use the helper for every remote image so the site
  // cannot drift back into guessing at somebody else's file.
  //
  // SIZES DESCRIBES THE BOX, NOT THE FILE. It said "(max-width:640px) 40vw,
  // 200px", which claims 156 CSS px on a 390px phone. The box is the 88x88
  // .prod-shot above. 156 x DPR2 = 312, so Chrome skipped the 200w candidate
  // and downloaded _in_1000x1000.jpg every time. Measured on one set page,
  // five products: 450.4KB fetched where 103.9KB was needed. 88px x DPR2 =
  // 176, which 200w covers, so this is 4x less data at identical pixels.
  //
  // THAT FIX STOPPED AT DPR 2 AND THE SENTENCE ABOVE IS WHY IT WAS EASY TO MISS.
  // Every line of it is true and every number in it is a DPR 2 number, so the
  // page read as solved. 88 x DPR3 = 264, 264 clears 200, and a DPR 3 phone went
  // on taking _in_1000x1000.jpg for all 225 of these across 41 guides. The
  // ladder is productSrcset() in shared/format.mjs now, which is where the DPR 3
  // arithmetic lives for all seven builders that were writing it by hand.
  const cards = items
    .map(
      (p) => `      <li class="prod">
        ${/*
             A PRODUCT ROW WITH NO PHOTOGRAPH WAS A SOLID WHITE 88x88 SQUARE,
             fixed 22 August 2026. `.prod-shot` in ui.css is `background:#fff`
             because product photography arrives on white and a cream tile reads
             as a halo round the box, so an anchor with no <img> in it painted a
             bright white block on the dark green card, between five correct
             photographs. On the two rows that hit it -- TCGplayer product
             646039, the Surging Sparks Half Booster Box, and 709097, the Mega
             Evolution Ascended Heroes Collection (Larry) -- that reads as a
             broken image rather than as an absence, which is the worst way to
             show a gap and is exactly what the owner asked to be rid of.

             IT IS NOT A DATA GAP AND THAT WAS CHECKED BEFORE ANYTHING CHANGED.
             Both urls are in data/no-scan.json's `deadUrls`: TCGplayer's own
             CDN answers 403 for BOTH rungs of both products while serving the
             other 181 photographs on these pages. No corpus in this repo holds
             either box -- shared/product-photos.mjs is per row-kind and pins
             the same host, data/topps-images.json is Topps, and the sealed
             PriceCharting cache is Topps as well. The photograph is genuinely
             absent, so the branch stays and only what it renders changes.

             THE FALLBACK IS THE SITE'S OWN AND IT IS ALREADY ON THESE PRODUCTS.
             build-openings.mjs draws `.op-px` for the identical 403s: it takes
             the white plate off and lays the same diagonal hatch every other
             missing picture on this site uses. This is that, plus the words,
             because a hatch on its own is the empty placeholder rather than the
             fix for it. The label says "No photo" and not "No scan": these are
             sealed boxes, and the panel's default wording is about a card.

             THE ANCHOR STAYS AND THAT IS NOT THE /hall.html CASE. That rule is
             about a control that cannot do what it offers -- a lightbox with no
             picture in it. This one still opens the product on TCGplayer, which
             is what the other 181 do, and the row's real labelled link is the
             product name beside it. */ ""}${deadImg(p.thumb)
          ? noScanBox("prod-shot is-none", { label: "No photo", tag: "a",
              attrs: ` href="${esc(affLink(p.url))}" rel="noopener" target="_blank" tabindex="-1"` })
          : `<a class="prod-shot" href="${esc(affLink(p.url))}" rel="noopener" target="_blank" tabindex="-1" aria-hidden="true">
          <img src="${esc(p.thumb)}"${productSrcsetAttr(p.thumb, 88)}
               sizes="88px" alt="" loading="lazy" onerror="this.remove()" decoding="async"${imgDims(p.thumb)} referrerpolicy="no-referrer">
        </a>`}
        <div class="prod-body">
          ${/* THE SHAPE REQUIREMENT, which this row met in every respect except
                the label. "Every outbound link carries an aria-label saying it
                leaves the site" is the half of the outbound rule that is
                checkable, and 184 links across the 42 guides did not.

                IT IS ALSO THE WORST ACCESSIBLE NAME ON THE PAGE, which is why
                this one is worth more than the convention. The name was
                "Single Pack": read out of a list of links it says nothing
                about which set, and one guide carries up to seven of these
                differing only in that word. The label names the product, the
                set and the host.

                THE PICTURE ABOVE STAYS UNLABELLED and that is not an
                oversight. It is the same href with aria-hidden and
                tabindex="-1", one target split in two for the eye, so a label
                there would announce the row twice. 192 links in the built tree
                are that pattern and none of them may gain one.

                ", opens on <host>" IS THE SITE'S WORDING, 381 uses against 100
                of the older "(opens TCGplayer)" on the preorder pages. */ ""}<h3><a href="${esc(affLink(p.url))}" rel="noopener" target="_blank"
            aria-label="${esc(productLabel(p, s.released).kind)} for ${esc(s.name)}, opens on tcgplayer.com">${esc(productLabel(p, s.released).kind)}</a></h3>
          <p class="prod-what">${esc(productLabel(p, s.released).blurb)}</p>
          <p class="prod-price"><b>${priceUSD(p.market)}</b> <span>market</span></p>
          ${(() => {
            const e = perPack(p, s.released);
            if (!e || e.packs === 1) return "";
            return `<p class="prod-per">${priceUSD(e.each)} a pack${
              bestPack && bestPack.p === p ? ` <b>cheapest</b>` : ""
            }</p>`;
          })()}
          ${/* A CHEAPEST LISTING FAR UNDER THE MARKET PRICE IS NOT THIS PRODUCT.
                Ascended Heroes' Elite Trainer Box printed "$163.75 market ...
                Cheapest listing $1.00, 224 sellers": a dollar buys the code
                card, the empty box or a damaged one, not the ETB. 36 of the
                site's 170 products were under half their market price and six
                were under 5%, and this is the one number on the page a reader
                acts on with money. Where the gap is that wide the figure is
                dropped rather than qualified, because the site cannot say WHICH
                cheap thing the listing is, and a number it cannot explain is
                one it does not publish. 0.4 is a floor, not a measurement: it
                keeps every genuinely cheap-but-real listing (the lowest kept
                today is 44% of market) and drops the six impossible ones. */ ""}
          ${
            p.low && (!p.market || p.low / p.market >= 0.4)
              ? `<p class="prod-low">Cheapest listing ${priceUSD(p.low)}${
                  p.listings ? ` &bull; ${p.listings} seller${p.listings === 1 ? "" : "s"}` : ""
                }</p>`
              : ""
          }${shelfLines(s, p, shelf.get(p), shops.get(p) || [])}
        </div>
      </li>`
    )
    .join("\n");

  return `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>What you can buy</p>
    ${/* THE HEADING NAMES THE PRODUCTS THAT ARE ON THIS GUIDE, 2 October 2026,
          in the words people search ("booster box", "ETB"), built from the
          kinds in products.json rather than promising a box that is not
          listed. A kind with no short name here does not get a word in the
          heading; it is still a row in the grid. */ ""}<h2>${esc(s.name)} ${productWords(items)} <span class="hl">prices</span></h2>
    <p class="lede prod-lede">${lede}</p>
    <ul class="prod-grid">
${cards}
    </ul>
    <p class="prod-note">Prices are TCGplayer market and lowest-listing prices, read on
      ${esc(longDate(entry.checked))}. They move every day, so treat them as a rough idea and not a quote.
      Product photos are TCGplayer's. We are not a shop and we do not sell any of this.</p>${
      /* WHERE EACH SHELF FIGURE CAME FROM, 2 October 2026, and only the
         clauses for figures this guide actually prints. The band names are
         over-msrp.json's own labels and the page calls them a rule of thumb,
         which is what that file's _readme requires wherever they appear. */
      anyShelf || anyShop ? `
    <p class="prod-note">${anyShelf ? `A Pokemon Center figure is that exact product's price in Pokemon's own shop, read by hand
      ${(() => { const sp = pcReadSpan(items.map((p) => shelf.get(p)).filter(Boolean).map((x) => x.readOn)); return /^between /.test(sp) ? sp : `on ${sp}`; })()}. Pokemon Center is the manufacturer selling its own product, so this site treats
      its price as the suggested retail price: <a href="/msrp.html">what sealed Pokemon should cost</a>. The multiple
      beside it is the market price divided by it, and its name (${OVER_BANDS.map((b, i, a) => `${esc(b.label.toLowerCase())} ${b.upto == null ? `past ${multStr(a[i - 1].upto)}x` : `to ${multStr(b.upto)}x`}`).join(", ")}) is this site's rule of thumb, not a measurement. ` : ""}${
      anyShop ? `A shop figure is one listing of that product on one day at a retailer selling its own stock, dated
      beside it and linked to that retailer's page here. It is an example, not a score for the shop.` : ""}</p>` : ""}
    ${perPacks.length ? `<p class="prod-note">Cost per pack is the market price divided by the pack count printed on
      each card above, so you can check it. Sleeves, dice, decks and promo cards are counted as worth nothing, which
      flatters every box that includes them. Anything whose pack count is not in our data gets no per-pack figure
      rather than a guessed one, which is why blisters, tins and collection boxes have none, and why sets from before
      2023 have none either: our counts are sourced for the current era and were not the same in earlier ones. What
      each product has held, and when it changed, is on <a href="/how-many-packs.html">how many packs are in it</a>.</p>` : ""}
  </div>
</section>`;
}

/** Facts pulled straight out of the checklist. No pull rates: we do not have them. */
function derivedFacts(s) {
  const out = [];
  const rar = s.rarities || {};
  const total = s.cardsSeen || 0;

  if (s.released) {
    out.push(`<b>Released ${longDate(s.released)}</b>, which was ${yearsSince(s.released)}.`);
  }
  if (s.printedTotal && s.secretCount) {
    out.push(
      `The set is <b>${s.printedTotal} cards</b> on paper, but there are <b>${s.total}</b> in total. ` +
      // Crown Zenith and Shining Fates both have exactly one, and both read
      // "The extra 1 are secret rares" until 19 August 2026.
      (s.secretCount === 1
        ? `The extra one is a secret rare numbered past the printed count.`
        : `The extra ${s.secretCount} are secret rares numbered past the printed count.`)
    );
  }
  /**
   * THE COUNT AND THE SENTENCE ARE THE SAME CLAIM, so they are written next to
   * each other. Both come from CHASE, which comes from RARITY_ORDER.
   *
   * IT USED TO READ "N of the M cards are Ultra Rare or better", which was true
   * of the number beside it and not true of the ladder underneath it. Four tiers
   * had been added to RARITY_ORDER that the count did not include, two of them
   * (Shiny Rare, Shiny Ultra Rare) sorting ABOVE Ultra Rare and two of them
   * (Holo Rare VSTAR, Holo Rare VMAX) sorting just below it but out-earning it
   * on price. Adding them to a sentence phrased that way makes it false: Shiny
   * Ultra Rare is not "Ultra Rare or better", it is its own tier, and Paldean
   * Fates would have read "154 of the 245 cards are Ultra Rare or better".
   *
   * So the sentence names the thing the page actually highlights, and it says
   * where to check it. The rarity breakdown is the next band down and every row
   * this number counts is marked there, so a reader can add them up.
   *
   * THE SECOND HALF IS A GUARD, NOT A FLOURISH, and it is the reason 154 of 245
   * on Paldean Fates now reads as a fact instead of a boast. "Worth pulling"
   * invited a reader to hear a big number as good odds, which is the one thing
   * this site never says. A count of how many KINDS of card exist at a rarity is
   * checklist composition, the same reasoning the Japanese wrapper's 種類 counts
   * get in shared/rarity.mjs, and it says nothing whatever about what is in a
   * pack. The sentence now says that out loud rather than relying on the reader
   * not to make the leap.
   */
  const chaseCount = Object.entries(rar)
    .filter(([r]) => CHASE.has(rarityLabel(r)))
    .reduce((a, [, n]) => a + n, 0);
  if (chaseCount && total) {
    out.push(
      // "HIGHLIGHTED" NAMED A COLOR THAT NO LONGER MARKS ANYTHING, 2 October
      // 2026: the tiers carry a CHASE tag now, so the sentence names the tag.
      `<b>${chaseCount} of the ${total} cards</b> sit at a chase rarity, which is every tier ` +
      `tagged CHASE in the rarity breakdown below. That is what the checklist holds, not how ` +
      `often any of it turns up.`
    );
  }
  // THE MARK GOES IN FRONT OF THE TIER IT NAMES, in the two facts that name one.
  // Both of these are sentences about a rarity, and the rarity is a printed
  // symbol before it is a phrase: a reader who has just met the star key in the
  // ladder below can carry it straight into the prose. Inline SVG out of
  // shared/rarity.mjs, so it costs nothing over the wire, and BOOKLET_MARK is a
  // whitelist, so a tier the booklet does not show gets no mark rather than an
  // invented one.
  for (const r of ["Mega Hyper Rare", "Hyper Rare", "Special Illustration Rare"]) {
    if (rar[r]) {
      const n = rar[r];
      out.push(
        `Only <b>${BOOKLET_MARK[r] ? rarityMark(BOOKLET_MARK[r]) : ""}${n} ${r}${n === 1 ? "" : "s"}</b> ` +
        `${n === 1 ? "exists" : "exist"} in the entire set.`
      );
      break;
    }
  }
  if (s.chase?.length) {
    const top = s.chase[0];
    const topR = rarityLabel(top.rarity);
    // "THE CHASE CARD IS SKYLA" WAS THE SHARPEST WRONG SENTENCE ON THE SITE,
    // because it is the one a reader repeats. It is not false, it is answering
    // about a checklist while the reader is asking about a product, and the
    // fix is to say which of the two out loud rather than to drop the fact.
    const comp = companionOf(s.id);
    const sub = compOf(s.id);
    // ONCE THE SUBSET IS PRICED the chase card is the product's, subset
    // included, and it says which subset it is in. The checklist's own top is
    // named after it when the two differ, because "the chase card is Skyla"
    // was true of something and a reader may have read it elsewhere.
    const listTop = sub && top.comp
      ? (checklists[s.id]?.cards || []).filter((c) => typeof c.price === "number" && c.price > 0).sort((a, b) => b.price - a.price)[0]
      : null;
    out.push(
      `The chase card ${comp && !sub ? `of the ${s.total} on this checklist ` : ``}is <b>${esc(top.name)}</b>${
        top.comp
          ? ` (${esc(compName(top.comp))}${topR && topR !== top.comp.label ? `, ${BOOKLET_MARK[topR] ? rarityMark(BOOKLET_MARK[topR]) : ""}${esc(topR)}` : ""})`
          : top.rarity ? ` (${BOOKLET_MARK[topR] ? rarityMark(BOOKLET_MARK[topR]) : ""}${esc(topR)})` : ""
      }, ` +
      `sitting around <b>${moneyCompact(top.price)}</b> raw` +
      (gradedPrice(s.id, top.number, top.name, s.name)
        ? `, and <b>${moneyCompact(gradedPrice(s.id, top.number, top.name, s.name))}</b> in a PSA 10.`
        : `.`) +
      (listTop ? ` On the ${s.total} card checklist alone it is ${esc(listTop.name)}, at ${moneyCompact(listTop.price)}.` : ``) +
      (comp && !sub ? ` ${esc(compChaseNote(s, comp))}` : ``)
    );
  }
  const rips = ripsBySet[s.id];
  if (rips) {
    // "We have ripped 1 video worth of this set" was missing its possessive
    // on all 29 guides; the count is of rips, so it says rips. 14 October 2026.
    out.push(`We have <b>${rips} ${rips === 1 ? "rip" : "rips"}</b> of this set on the channel.`);
  }
  return out;
}

/**
 * The handful of rules only a set guide needs, inlined here rather than added
 * to assets-source/ui.css, which is render blocking on all 426 pages. Same
 * pattern as build-expansions.mjs and build-luck.mjs. Everything else on these
 * pages is a class ui.css already carries.
 */
/* ------------------------------------------------ helpers added 2 October 2026
 *
 * Six small functions the redesign of the guide's top half and its pop-up
 * share. They live together so the chase grid, the hero fan, the hit grid and
 * the pop-up cannot each grow their own idea of how a card number or a rip
 * link is written.
 */

/* THE NUMBER AS THE CARD PRINTS IT, "124/088". The chase grid printed "124"
   and the checklist "124", and neither said out of what; the printed total is
   what tells a reader #124 is past the set. Padding follows the checklist the
   page already prints: 25 of the 29 checklists pad to three digits (TCGdex's
   own form, which is also what modern cards print), and the four that do not
   (Celebrations, Chilling Reign, Shining Fates, Rebel Clash) print "25/25"
   rather than an invented "025/025". The number itself comes off the
   checklist row, so the chase list's unpadded "20" reads "020/088" exactly as
   the checklist row below it does. */
// EVERY GUIDE PADS NOW, 2 October 2026: the four unpadded checklists print
// three digits on the card itself ("018/072"), and the owner asked for the
// card's own form because that is what a reader types. printedNo() does it.
const setPads = () => true;
function rowOf(s, n) {
  const k = cardNumKey(n);
  return (checklists[s.id]?.cards || []).find((c) => cardNumKey(c.n) === k) || null;
}
function numOf(s, n) {
  // A subset card prints its own form, already whole ("SV107/SV122", "4/102").
  // It is not a checklist row and must not take the checklist's total.
  const cr = compAt(s.id, n);
  if (cr) return cr.printed;
  const row = rowOf(s, n);
  const shown = printedNo(row ? row.n : n);
  if (!shown || !s.printedTotal) return shown;
  const tot = setPads(s) ? String(s.printedTotal).padStart(Math.max(3, shown.length), "0") : String(s.printedTotal);
  return `${shown}/${tot}`;
}

/* ONE LINK FOR ONE RIP, A ROW OF DATED CHIPS FOR SEVERAL. A card pulled in
   two rips printed two identical "Watch the rip" links with identical
   aria-labels, pushed to opposite ends of the tile by margin-top:auto, which
   read as a rendering fault and announced as one link twice. Each chip names
   its own date in its label; the visible text is the day when every rip has a
   different one, and "Rip 1", "Rip 2" when two share a day. Oldest first, so
   "Rip 1" is the first time it came out. `name` is already-escaped text. */
function ripLinks(rips, name, { one = "mine-w", many = "mine-rip" } = {}) {
  const list = [...(rips || [])].filter((r) => r && r.path)
    .sort((a, b) => String(a.published || "").localeCompare(String(b.published || "")));
  if (!list.length) return "";
  const when = (r) => (r.published ? `, posted ${esc(longDate(r.published))}` : "");
  if (list.length === 1) {
    const r = list[0];
    return `<a class="${one}" href="/${esc(r.path)}" aria-label="Watch the rip that pulled ${name}${when(r)}">Watch the rip &rarr;</a>`;
  }
  const oneYear = new Set(list.map((r) => String(r.published || "").slice(0, 4))).size === 1;
  const day = (r) => {
    if (!r.published) return "";
    const d = shortDate(r.published);
    return oneYear ? d.replace(/,\s*\d{4}$/, "") : d;
  };
  const days = list.map(day);
  const dated = days.every(Boolean) && new Set(days).size === days.length;
  return `<p class="mine-rips"><span class="mine-rips-k">Watch the rips</span>${list
    .map((r, i) => `<a class="${many}" href="/${esc(r.path)}" aria-label="Watch rip ${i + 1} of ${list.length} that pulled ${name}${when(r)}">${dated ? esc(days[i]) : `Rip ${i + 1}`}</a>`)
    .join("")}</p>`;
}

/* "<SET> HAS N CARDS NUMBERED PAST THE PRINTED SET, #A TO #B", 2 October 2026,
   for the rarity band. The fact tile at the top prints the count and nothing
   says WHICH cards, which is the part a collector checking a binder needs.
   Counted off the checklist rather than taken from sets.json's secretCount,
   then checked against it: the tile and this sentence sit on one page, so if
   they disagree the sentence is dropped and the build says so rather than
   printing two answers.

   CELEBRATIONS IS THE CASE THE TILE'S OWN COMMENT RECORDS ("Numbered past the
   set"): its 25th card is a Secret Rare numbered 25 of 25, so the count past
   the set is 0 while the ladder shows a Secret Rare. The sentence says both,
   because that is exactly where a reader would otherwise think the page is
   wrong.

   "Secret rares" is the collector's word for a card past the printed total, and
   on the Scarlet & Violet sets no card's rarity is spelled Secret Rare at all,
   so the sentence says which sense it means rather than letting the heading
   promise a tier the ladder does not have. */
const secretWarned = new Set();
function secretLine(s) {
  const cards = checklists[s.id]?.cards || [];
  if (!cards.length || !s.printedTotal) return { has: false, html: "" };
  const past = cards
    .filter((c) => /^\d+$/.test(String(c.n)) && Number(c.n) > s.printedTotal)
    .sort((a, b) => Number(a.n) - Number(b.n));
  const tier = cards.filter((c) => rarityLabel(c.rarity) === "Secret Rare");
  if (typeof s.secretCount === "number" && past.length !== s.secretCount) {
    if (!secretWarned.has(s.id)) {
      secretWarned.add(s.id);
      console.log(`  ${s.id}: the checklist has ${past.length} cards numbered past ${s.printedTotal}, sets.json says ${s.secretCount}; the rarity band drops its secret rare sentence until they agree.`);
    }
    return { has: past.length > 0 || tier.length > 0, html: "" };
  }
  const name = esc(s.name);
  if (past.length) {
    const lo = esc(past[0].n), hi = esc(past[past.length - 1].n);
    const allTier = past.every((c) => rarityLabel(c.rarity) === "Secret Rare");
    return {
      has: true,
      html: `<p class="lede w42">${name} has <b>${past.length === 1 ? "one card" : `${past.length} cards`} numbered past the printed set</b>, ${
        past.length === 1 ? `#${hi}` : `#${lo} to #${hi}`
      }, against a printed total of ${s.printedTotal}. That is what collectors mean by a secret rare${
        allTier
          ? `, and here the checklist files ${past.length === 1 ? "it" : `all ${past.length}`} as Secret Rare too.`
          : `: the number runs past the total printed beside it. ${past.length === 1 ? "Its" : "Each one's"} printed rarity is on the ladder below.`
      }</p>`,
    };
  }
  if (tier.length) {
    const names = tier.map((c) => `${esc(c.name)} (#${esc(printedNo(c.n))}/${esc(printedNo(s.printedTotal))})`).join(", ");
    return {
      has: true,
      html: `<p class="lede w42">${name} has <b>no cards numbered past the printed set</b>: all ${cards.length} sit inside its printed total of ${s.printedTotal}. ${
        tier.length === 1 ? "Its one Secret Rare is" : `Its ${tier.length} Secret Rares are`
      } ${names}, which is why the fact tile above reads 0 numbered past the set while the ladder below still shows a Secret Rare.</p>`,
    };
  }
  return { has: false, html: "" };
}

/* A BAND'S ANCHOR AND ITS "On this page" LABEL, set on the function that
   draws it so the band list in setPage stays one list. A null label means the
   band gets an id but no chip. */
const tag = (id, chip, fn) => Object.assign(fn, { id, chip });

/* COLUMNS THAT NEVER LEAVE ONE TILE ALONE ON THE LAST ROW, the 30th
   Celebration page's rule (build-30th.mjs, the hits band) brought over: for
   each width band, the widest count from its list whose last row is not a
   single tile. A count at or above the number of tiles is also fine, it just
   leaves the row short at the tile's natural size. Read by .mine-cols in
   PAGE_CSS. A phone stays at two, where a lone last tile is half a row and
   three would draw 100px cards. */
function mineCols(n) {
  const pick = (cs) => cs.find((c) => n <= c || n % c !== 1) || cs[cs.length - 1];
  return `--mc3:${pick([3, 2])};--mc4:${pick([4, 3])};--mc5:${pick([5, 4])};--mc6:${pick([6, 7, 5])}`;
}

/* EVERYTHING THE POP-UP NEEDS ABOUT ONE CARD, as data-* on the control that
   opens it, so the chase grid and the hero fan carry the same set and the
   script reads one shape. New since 2 October 2026, for parity with the 30th
   Celebration pop-up the owner likes:
     data-number  the printed form, "124/088", see numOf()
     data-ill     the illustrator, off the checklist row's `ill`
     data-alts    the other printings of the same name in this set, each with
                  its number, tier and price, off the same checklist
     data-src     where the price came from and the day it was read, in the
                  pop-up itself, because the pop-up is the one view of this
                  page where no sourcing sentence is anywhere in sight
     data-rip     the rip that pulled it, when the channel did
   Every figure here is the same checklist figure the grid and the checklist
   print, so the pop-up cannot disagree with the page under it. */
function zoomData(s, c, pulled) {
  const doc = checklists[s.id] || {};
  const row = rowOf(s, c.number);
  const psa = gradedPrice(s.id, c.number, c.name, s.name);
  const psaWho = psa ? gradedSource(s.id, c.number, c.name, s.name) : null;
  const psaRead = psa ? gradedAsOf(s.id, c.number, c.name, s.name) : null;
  const k = cardNumKey(c.number);
  // OTHER PRINTINGS INCLUDE THE SUBSET'S, both ways round, 2 October 2026:
  // the Shiny Vault Ditto V is another printing of the checklist's Ditto V,
  // and a reader holding one wants to know the other exists. Each subset entry
  // names its subset, so "SV118/SV122" cannot read as a checklist number.
  const comp = compListOf(s.id);
  const cr = compAt(s.id, c.number);
  const alts = [
    ...(doc.cards || [])
      .filter((x) => x.name === c.name && (cr || cardNumKey(x.n) !== k))
      .map((x) => `#${printedNo(x.n)} ${rarityLabel(x.rarity) || ""} ${typeof x.price === "number" ? moneyCompact(x.price) : "no price"}`),
    ...(comp?.rows || [])
      .filter((x) => x.name === c.name && x !== cr)
      .map((x) => `${x.label} ${x.printed} ${typeof x.price === "number" ? moneyCompact(x.price) : "no price"}`),
  ].map((t) => t.replace(/\s+/g, " ")).join(" • ");
  // A SUBSET CARD'S PRICE WAS READ WITH ITS OWN SUBSET, and that can be a
  // different day from the checklist's (see compPriceNote), so it carries its
  // own date rather than borrowing the checklist file's.
  const rawRead = cr ? longDate(cr.read) || cr.read : longDate(priceRead(doc)) || priceRead(doc);
  const src =
    (cr ? `${cr.label} ${cr.printed}. ` : "") +
    `Raw price: ${(cr ? cr.source : doc.priceSource) || "TCGplayer market price"} for an ungraded copy${rawRead ? `, read ${rawRead}` : ""}.` +
    (psa ? ` PSA 10: graded sales data from ${psaWho || "a separate graded sales feed"}${psaRead ? `, read ${longDate(psaRead) || psaRead}` : ""}.` : "");
  const rips = (pulled && pulled.get(k)) || [];
  const first = [...rips].sort((a, b) => String(a.published || "").localeCompare(String(b.published || "")))[0] || null;
  return ` data-img="${esc(c.imageLarge || c.image || "")}"${c.imageAvif ? ` data-avif="${esc(c.imageAvif)}"` : ""}
        data-name="${esc(c.name)}" data-rarity="${esc([cr ? cr.label : "", rarityLabel(c.rarity) || ""].filter((x, i, a) => x && a.indexOf(x) === i).join(", "))}"
        data-number="${esc(numOf(s, c.number))}" data-price="${esc(moneyCompact(c.price))}"
        data-psa10="${esc(psa ? moneyCompact(psa) : "")}"
        data-url="${esc(c.url ? affLink(c.url) : "")}"${row?.pcUrl ? ` data-pc="${esc(row.pcUrl)}"` : ""}${row?.ill ? ` data-ill="${esc(row.ill)}"` : ""}${alts ? ` data-alts="${esc(alts)}"` : ""}
        data-src="${esc(src)}"${spData(c.name)}${first ? ` data-rip="/${esc(first.path)}" data-rip-when="${esc(longDate(first.published) || "")}"${rips.length > 1 ? ` data-rip-n="${rips.length}"` : ""}` : ""}`;
}

/**
 * "WHAT WE HAVE HIT", LIFTED OUT OF THE BAND LIST, 2 October 2026.
 *
 * This was an IIFE inside setPage's band array. It moved out, unchanged in what
 * it resolves, because a second part of the page now needs its answer: the chase
 * grid flags the tiles the channel actually pulled ("We pulled it") and the
 * pop-up links to the rip. Both read `pulled` off this, so the flag can never
 * claim a card the hit grid does not show, and nothing resolves a logged hit
 * twice in two slightly different ways.
 */
function hitBand(s) {
  const mineRaw = (hitsBySet.get(s.id) || [])
    .map((h) => {
      const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, "");
      const same = ((checklists[s.id] || {}).cards || []).filter((c) => norm(c.name) === norm(h.card));
      const want = h.rarity ? norm(h.rarity).slice(0, 8) : null;
      const m = (want && same.find((c) => norm(c.rarity).includes(want))) || same[0] || null;
      // A SUBSET PULL RESOLVES TO ITS SUBSET ROW, 2 October 2026, on the
      // number the log wrote AND the name, never on the name alone: Paras
      // GG32 is the one today. It gains the subset's price and picture, so
      // the hit grid and the chase grid quote the same figure for it.
      const cr = !m && h.number ? compAt(s.id, h.number) : null;
      const cm = cr && norm(cr.name) === norm(h.card) ? cr : null;
      const v = videoById.get(h.vid);
      return {
        name: h.card,
        n: m ? m.n : h.number || null,
        rarity: (m && m.rarity) || (cm && cm.rarity) || h.rarity || null,
        // A TCGdex-pending set (Delta Reign) has img null and a tcgplayerId on
        // every card; the checklist and chase grid already draw from it, and
        // this tile said "No scan" beside them until 11 November 2026.
        img: m && m.img ? `${m.img}/low.webp` : m && m.tcgplayerId ? `https://tcgplayer-cdn.tcgplayer.com/product/${m.tcgplayerId}_200w.jpg` : cm ? cm.image : null,
        price: m && typeof m.price === "number" ? m.price : cm && cm.price != null ? cm.price : typeof h.price === "number" ? h.price : null,
        path: v ? v.path : null,
        label: v ? ripLabel(v, setNameById, descriptions[v.id]) || v.title : null,
        published: v ? v.published : null,
      };
    })
    .sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
  // THE SAME CARD PULLED TWICE IS ONE CARD AND A COUNT, NOT TWO TILES.
  //
  // The owner: "when we hit the same card more than once, don't show it twice on
  // the pages where we show hits, just show the card and then make a new
  // badge for showing 2x or 3x or however many we have". Chespin appeared
  // twice on the Chaos Rising guide, identical scan, identical price,
  // identical everything, which reads as a rendering fault rather than as
  // a fact about the pulls.
  //
  // GROUPED ON THE RESOLVED CARD, not the typed string, so "Trainer Dawn"
  // and "Dawn" collapse the way they already do for the text-only rows: the
  // catalogue number is the identity when there is one, and the normalised
  // name when there is not.
  //
  // Every rip is kept, not just the first, because "we hit this twice" is
  // only interesting if you can watch both. The badge is hidden at one, per
  // his instruction: "if its only 1 dont show any number".
  const seenCard = new Map();
  for (const h of mineRaw) {
    const k = h.n ? `n:${h.n}` : `x:${String(h.name).toLowerCase().replace(/[^a-z0-9]/g, "")}`;
    const prev = seenCard.get(k);
    if (!prev) { seenCard.set(k, { ...h, count: 1, rips: h.path ? [{ path: h.path, label: h.label, published: h.published }] : [] }); continue; }
    prev.count += 1;
    if (h.path && !prev.rips.some((r) => r.path === h.path)) prev.rips.push({ path: h.path, label: h.label, published: h.published });
  }
  const mine = [...seenCard.values()];
  // Hits that only ever got a sentence in the log, minus any card the My
  // Hits tab already covers properly, so a card with a scan and a price is
  // not also listed as bare text underneath it.
  // MATCHING ON THE EXACT STRING WAS TOO STRICT AND IT SHOWED. The My Hits
  // tab had "Dawn" and the rip log said "Trainer Dawn", so the same card
  // rendered twice on Phantasmal Flames: once with a scan and a price, once
  // as bare text underneath. The log writes a card type in front of a
  // supporter's name and the catalogue does not, so the comparison drops
  // that word and then accepts either string containing the other.
  const key = (x) =>
    String(x || "")
      .toLowerCase()
      .replace(/\b(trainer|supporter|item|stadium)\b/g, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  // PROMOS FROM THE PRODUCTS THAT OPENED THIS SET. A Black Star Promo out
  // of a UPC is not a card in the set, and it is absolutely part of what
  // came out of that rip, so it belongs on the page with its own scan,
  // number and price and a label that says what it is.
  // ONE SET PAGE PER PROMO, named in the data by `forSet`. Matching on
  // "any set this video opened" put the same two promos at the top of four
  // different pages, because the UPC held packs from four sets. A promo is
  // in none of them; it shipped alongside one of them, and that is the only
  // answer that reads true. Anything without forSet appears on no set page
  // rather than being guessed onto one, and is named at build time below.
  const promoHits = [];
  for (const v of videos) {
    for (const h of HITS[v.id] || []) {
      if (!h.promo || h.forSet !== s.id) continue;
      if (promoHits.some((x) => x.card === h.card)) continue;
      promoHits.push({ ...h, path: v.path, label: v.siteTitle || v.title, published: v.published });
    }
  }
  const seen = mine.map((h) => key(h.name)).filter(Boolean)
    .concat(promoHits.map((h) => key(h.card)));
  // A CARD PULLED TWICE IS ONE ROW WITH A COUNT, not two identical rows.
  // Doubles are ordinary across hundreds of packs, and listing the same
  // card again tells the reader nothing except that the page repeats
  // itself. The count is the interesting part, so it goes on the row, and
  // every rip it came out of stays linked.
  const grouped = new Map();
  for (const h of PROSE_HITS.get(s.id) || []) {
    const k = key(h.card);
    if (!k || seen.some((m) => m === k || m.includes(k) || k.includes(m))) continue;
    if (!grouped.has(k)) grouped.set(k, { ...h, count: 0, rips: [] });
    const g = grouped.get(k);
    g.count += 1;
    // Same card from the same video is still one pull for linking purposes.
    if (!g.rips.some((r) => r.path === h.path)) g.rips.push({ path: h.path, label: h.label, published: h.published });
    // Keep the most specific rarity seen for it.
    if (!g.rarity && h.rarity) g.rarity = h.rarity;
  }
  // Resolve what we can to a real card so it shows its scan in the grid
  // with everything else. Anything that will not resolve stays a text row
  // rather than being shown as a guess.
  const proseAll = [...grouped.values()].sort((a, b) => b.count - a.count);
  const proseCards = [];
  const prose = [];
  for (const h of proseAll) {
    // A promo is not in this set's checklist and must never be resolved
    // against it. It still has a scan and a price of its own, carried by
    // the rip log, so it renders as a full card rather than a bare line.
    const c = h.promo ? null : resolveCard(s.id, h.card, h.rarity);
    if (c) proseCards.push({ ...h, resolved: c });
    else prose.push(h);
  }

  // ONE LIST, SORTED BY VALUE. The three kinds of hit used to render as
  // three consecutive blocks, each sorted within itself, so a $38.75 promo
  // sat below a $2.87 card purely because it came from a different file.
  // Nobody reading the page cares which file a card came out of. They care
  // what it is worth, so everything with a picture is normalised to one
  // shape and sorted on price. Anything with no market price sorts last
  // rather than sorting as if it were free.
  const priced = [
    ...mine.map((h) => ({
      kind: "mine", img: h.img, name: esc(h.name), sp: spMore(h.name),
      meta: `${esc(rarityLabel(h.rarity) || "")}${h.n ? ` &bull; ${compAt(s.id, h.n) ? esc(`${compAt(s.id, h.n).label} ${compAt(s.id, h.n).printed}`) : `#${esc(h.n)}`}` : ""}`,
      price: typeof h.price === "number" ? h.price : null, psa10: null,
      // COUNT AND RIPS BOTH COME FROM THE GROUPING ABOVE. This rebuild used
      // to derive rips from a single h.path, which was right when every row
      // was one pull; now a row can be several, and dropping count here was
      // why the first attempt deduplicated Chespin correctly and then
      // rendered it with no badge.
      count: h.count || 1,
      rips: h.rips && h.rips.length ? h.rips : h.path ? [{ path: h.path, label: h.label, published: h.published }] : [],
      num: h.n || null,
    })),
    ...promoHits.map((h) => ({
      kind: "promo", img: h.img ? `${h.img}/low.webp` : null, name: esc(h.card), sp: spMore(h.card),
      meta: `${esc(h.setName || "Black Star Promo")}${h.number ? ` &bull; #${esc(h.number)}` : ""}`,
      // THE FRESHER READ FIRST, the same chain /hall.html and the rip pages use
      // (shared/graded-price.mjs). This printed the hit row's 13 August hand
      // figures, $38.75 and $177 for Mega Charizard X ex MEP 023, while those two
      // pages printed PriceCharting's 13 October $30.18 and $140 (QA, 7 November
      // 2026). The hand figure stays the fallback.
      price: gradedFor.rawForHit(h)?.price ?? (typeof h.price === "number" ? h.price : null),
      psa10: gradedFor.resolve(null, h.number, { name: h.card, setName: h.setName, logged: true })?.price
        ?? (typeof h.psa10 === "number" ? h.psa10 : null),
      psa10Src: psaCreditText(gradedFor.resolve(null, h.number, { name: h.card, setName: h.setName, logged: true })),
      rips: [{ path: h.path, label: h.label, published: h.published }],
    })),
    ...proseCards.map((h) => ({
      kind: "prose", img: h.resolved.img, sp: spMore(h.resolved.name),
      name: `${esc(h.resolved.name)}${h.count > 1 ? ` <span class="mine-x">x${h.count}</span>` : ""}`,
      // rarityLabel, for the same reason the `mine` rows above call it: this
      // is TCGdex's raw field and TCGdex ships "Double rare" and "Ultra Rare"
      // inside ONE checklist. Printed verbatim it put 5 sentence-case entries
      // among 18 title-case ones in a single grid, and /sets/mega-evolution
      // read "Illustration rare" in a component on a page that writes
      // "Illustration Rare" 54 times elsewhere. Only this branch was missing
      // it, which is why the split looked random rather than per-set.
      meta: `${esc(rarityLabel(h.resolved.rarity) || rarityLabelOf(h.rarity) || "")}${h.resolved.number ? ` &bull; #${esc(h.resolved.number)}` : ""}`,
      price: typeof h.resolved.price === "number" ? h.resolved.price : null, psa10: null,
      rips: h.rips,
      num: h.resolved.number || null,
    })),
  ].sort((a, b) => (b.price ?? -1) - (a.price ?? -1));
  if (!mine.length && !proseAll.length && !promoHits.length) return null;
  // WHICH CHECKLIST NUMBERS WE PULLED, 2 October 2026, for the chase grid's
  // "We pulled it" flag and the pop-up's rip link. Read off the tiles this
  // band is about to draw and nothing else: a promo is in no checklist so it
  // cannot match a chase card, and a text-only row has no number to match on.
  // Keyed with cardNumKey because the chase list is unpadded and the
  // checklist is padded, the join this file has got wrong once already.
  const pulled = new Map();
  for (const h of priced) {
    if (h.kind === "promo" || !h.num || !h.rips.length) continue;
    const k = cardNumKey(h.num);
    pulled.set(k, [...(pulled.get(k) || []), ...h.rips.filter((r) => !(pulled.get(k) || []).some((x) => x.path === r.path))]);
  }
  return { pulled, render: (cls) => `<section class="${cls}">
  <div class="wrap">
<p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>Pulled on camera</p>
<h2>What we have <span class="hl">hit</span> from this set</h2>
${/* The SECOND sentence has to agree too, and only the first one did. Four
      guides today have hit exactly one card from a set, and they read
      "1 card out of our own packs. Every one of them is in a video you can
      watch." Same fix in build-intl-pages.mjs, which carries this lede
      word for word. */ ""}<p class="lede w38">${priced.length + prose.length} card${
  priced.length + prose.length === 1 ? "" : "s"
} out of our own packs. ${
  priced.length + prose.length === 1 ? "It is" : "Every one of them is"
} in a video you can watch.</p>
${priced.length ? `<ul class="mine-grid mine-cols" style="${mineCols(priced.length)}">
  ${priced
    .map(
      (h) => `<li class="mine${h.kind === "promo" ? " is-promo" : ""}">
    ${/* A TILE WITH NO SCAN IS NOT AN EMPTY BOX, since 22 August 2026. The owner,
          about the whole site: "there should be no empty place holder
          images anywhere on the site." Every one of these is a row whose
          card NAME matches nothing on this set's checklist, so there is no
          printing to fetch a picture of; the build says which rows and why
          on every run. The box holds the same ratio and the same hatch and
          now carries this set's own symbol and the words "No scan". The
          symbol is honest here because the row is on that set's own guide,
          it is a 40px glyph rather than a card face, and the page header
          has already fetched the same file so it costs no request. The
          three things deliberately NOT in it are argued in
          shared/card-scan.mjs. */ ""}${h.img ? mineImg(h.img) : noScanBox("mine-img is-none", { slug: s.id, name: s.name })}
    <!-- The count rides on the name, not on the picture, because the
         picture is the card and the count is a fact about our pulls.
         Hidden at one: a "x1" badge on every other card would make the
         ordinary case look annotated. -->
    <p class="mine-n">${h.name}${h.count > 1 ? ` <span class="mine-x">&times;${h.count}</span>` : ""}</p>
    <p class="mine-r">${h.meta}</p>
    ${/* moneyCompact, NOT moneyExact, AND THAT IS THE HALL OF FAME'S SHAPE
          RATHER THAN A TASTE CALL. These tiles and the plaques on
          /hall.html are the same cards out of the same data/hits.json, and
          they printed the same card two ways: $175.00 here against $175
          there for Mega Greninja ex, Chaos Rising #122. shared/format.mjs
          says which is which and this band is squarely on the compact side
          of it: a tile in a list, where the cents are noise and the column
          has to stay narrow. The checklist and the rarity ladder further
          down keep moneyExact, because those really are rows where the
          number is the point. */ ""}<p class="mine-p">${typeof h.price === "number" ? moneyCompact(h.price) : "No price"}${
        typeof h.psa10 === "number" ? ` <span class="mine-psa">${moneyCompact(h.psa10)} in a 10</span>` : ""
      }</p>${typeof h.psa10 === "number" && h.psa10Src ? `<span class="psa-src">PSA 10 from ${esc(h.psa10Src)}</span>` : ""}
    ${/* THE CARD IS IN THE LINK'S NAME. Pitch Black printed ten "Watch the rip"
         links to ten different rips; out of context, which is how a screen
         reader's link list reads them, they were ten identical links.
         AND THE DATE IS IN IT NOW, 2 October 2026: a card pulled twice printed
         two identical "Watch the rip" links with identical labels, so the
         same fault came back inside one tile. ripLinks() draws one link for
         one rip and a row of dated chips for several. h.name is already
         escaped markup, so the tags come off rather than escaping it twice. */
      ripLinks(h.rips, String(h.name).replace(/<[^>]*>/g, ""))}${h.sp}
  </li>`
    )
    .join("\n      ")}
</ul>` : ""}
${prose.length ? `<ul class="mine-list">
  ${prose
    .map(
      (h) => `<li><b>${esc(h.card)}</b>${
        h.count > 1 ? ` <span class="mine-x">x${h.count}</span>` : ""
      }${
        h.rarity ? ` <span class="mine-rk">${rarityMark(h.rarity)}${esc(rarityLabelOf(h.rarity))}</span>` : ""
      }
    ${/* Same fix as the tiles above, 2 October 2026: these rows had no
          label at all and a card logged twice printed two identical buttons. */
      ripLinks(h.rips, esc(h.card), { one: "mine-btn", many: "mine-btn" })}${spMore(h.card)}</li>`
    )
    .join("\n      ")}
</ul>
<p class="mine-note">Those came out of the rip log as written. They do not have a card number or a
  price against them yet, so they are listed rather than priced.</p>` : ""}
  </div>
</section>` };
}

/* THE TOP THREE CARDS, IN THE FIRST SCREEN, 2 October 2026. The owner, on the
   30th Celebration page's hero: "I really like how the 30th set page looks at
   the top showing the top 3 chase cards right on the top fold, can we update
   all sets pages across the board to have those". Same three the chase grid
   opens with (s.chase is sorted by price before this runs), same pop-up: each
   is a .chase-card-style button carrying the same data-* the grid's buttons
   carry, and the lightbox script binds .sh-zm alongside .chase-card.

   NO PRICE ON THEM, on purpose, and that is the lede's own rule a few lines
   down: the first sourcing sentence is under the chase grid, so a dollar figure
   up here would be a number with no source in reach. The pop-up prints the
   price, which is the same trade the chase grid's own buttons make.

   ONLY low.webp, NO srcset. high.webp is 600px and 100KB+ apiece; three of them
   above the fold on a retina laptop was 300KB+ for three 130px boxes. The box is
   held to 130px on a desktop and 96px on a phone, so the 245w file covers DPR 2
   on a laptop at 94% and is the same file the chase grid fetches below, a cache
   hit. Lazy, because CLAUDE.md measured eager above-fold pictures costing first
   paint and turning a picture into the LCP element.

   Fewer than three scanned, priced cards and there is no fan, rather than a fan
   of two: the layout and the caption are both about three.

   THE data-* COME FROM zoomData() SINCE 2 October 2026, the same call the chase
   grid makes, so the fan's pop-up gained the illustrator, the printed number,
   the other printings, the price source and the rip link in the same edit as
   the grid's rather than drifting a step behind it. The <ol> is the pop-up's
   group: Previous and Next step through these three and stop there. */
const heroFan = (s, pulled) => {
  const priced = (s.chaseAll || s.chase || []).filter((c) => c.price);
  const three = priced.filter((c) => c.image).slice(0, 3);
  if (three.length < 3) return "";
  // Celebrations' dearest card, Mew, has no scan, so the three drawn are not the
  // top three and the caption must not say they are. It says what they are.
  const exact = three.every((c, i) => c === priced[i]);
  // Says when the subset is among them, 2 October 2026: three cards with no
  // word that one is a Shiny Vault card read as the checklist's top three.
  const sub = three.find((c) => c.comp)?.comp;
  return `    <div class="sh-fan">
      <ol data-zg>
${three.map((c) => `        <li><button class="sh-zm" type="button"${zoomData(s, c, pulled)}
          aria-label="Enlarge ${esc(c.name)}, ${c.comp && c.comp.label !== rarityLabel(c.rarity) ? `${esc(c.comp.label)} ` : ""}${esc(rarityLabel(c.rarity) || "")} ${esc(numOf(s, c.number))}">${avifPicture(`<img src="${c.image}"${tpLadder(c.image, "150px")} alt="" loading="lazy" onerror="this.remove()"${imgDims(c.image)}>`)}</button></li>`).join("\n")}
      </ol>
      <p>${exact ? "The top three by raw price" : "The top three by raw price with a scan"}${
        sub ? (three.every((c) => c.comp) ? `, all ${esc(sub.label)}` : `, ${esc(sub.label)} included`) : ""}</p>
    </div>`;
};

const PAGE_CSS = `
/* The money-per-rarity line under each bar. .rar is a two column grid whose
   .rar-bar already spans both, so this sits between the count and the bar and
   spans the full width too. Mono, because it is a figure. */
.rar-pr{grid-column:1 / -1;font:700 var(--t-micro)/1.4 var(--mono);color:var(--ink-2);
  letter-spacing:.02em}
.rar-pr b{color:var(--ketchup-deep);font-weight:700}
.band-sky .rar-pr{color:var(--ink)}
/* The plain-English read of the value band. Same size as a lede, set apart so
   it does not read as a third paragraph of numbers. */
/* .comp IS THE COMPANION SET NOTE, on the three guides that have one, and it
   SHARES this selector rather than declaring the same six properties again.
   It wants exactly the .sv-say treatment: that rule was in the 39 page contrast
   pass on 18 August 2026 and cleared it, it paints no ground of its own so it
   sits on whatever band it lands in, and a note whose whole job is to be
   believed should not look like an ad. The border is var(--gold), which
   resolves to a teal, and it is the only color either class carries.
   A SECOND BLOCK WOULD HAVE COST 25 PAGES 118 BYTES OF DEAD CSS. This <style>
   is inlined on all 28 guides and only three of them ever emit a .comp, so a
   duplicate rule ships to the other 25 to style nothing. The shared selector is
   six bytes. Measured on the first build, which is how it was caught.
   No emphasis color on the b inside it: this paragraph is the one element here
   that can land on either the page green or a card, so a small accent tuned for
   one of them is the .set-rips bug again. Bold carries it. */
.sv-say,.comp{max-width:42em;margin-top:var(--s5);border-left:4px solid var(--gold);
  padding-left:var(--s4);font-size:var(--t-body)}
.comp a{color:var(--sky-deep);font-weight:600;text-decoration:underline;text-underline-offset:2px}
/* THE SUBSET LIST, 2 October 2026 (subsetBand). Three guides draw it. The
   number column is wider than the checklist's 3.4em because "SV107/SV122" is
   eleven characters and has no break in it; at the checklist's width it ran
   under the name. 5.4em, not the 6.6em first tried: measured at 390 that
   left the column 112px for an 80px number and broke "PSA 10" in two under
   the name. The PSA 10 figure is held to one line for the same reason. The
   button is 28px tall at least: qa-sweep.mjs measured it at 22px, under the
   24px WCAG target, on all 192 rows (the row's own tap handler does not
   count, because a keyboard or switch user reaches the button, not the row). The name is the pop-up's button and keeps the row's type,
   underlined so it reads as something to press. The whole row is the tap
   target, through the pop-up script's .cl-row handler. */
#subset .ig-cards.en li{grid-template-columns:5.4em minmax(0,1fr) auto}
.cs-p10{white-space:nowrap}
.cs-zm{display:inline-flex;align-items:center;min-height:28px;
  font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;text-align:left;cursor:zoom-in;
  text-decoration:underline;text-decoration-color:var(--keyline);text-underline-offset:3px}
.cs-zm:hover{text-decoration-color:currentColor}
#subset .cl-row:has(.cs-zm){cursor:zoom-in}
/* Cost per pack. Sits directly under the total price it is derived from. */
.prod-per{font:700 var(--t-micro)/1.4 var(--mono);color:var(--ink-2);
  letter-spacing:.04em;text-transform:uppercase;margin-top:3px}
.prod-per b{display:inline-block;background:var(--mustard);color:var(--on-accent);
  border-radius:var(--r-pill);padding:1px 7px;margin-left:4px;font-weight:700}

/* DESKTOP. Every rule below is min-width only, so a phone and a tablet render
   what they rendered before: measured identical at 390 on /sets/151.html before
   and after.

   MEASURED AT 1440 ON /sets/151.html. Two long single columns of short items
   sat inside a 1,392px band and neither of them used it.

   Quick facts. ui.css caps .facts-list li at 64em, and the comment above that
   cap in ui.css says out loud what it buys: "roughly 100 characters". That is
   the cap doing its job at the wrong number. Six cards, each 972px wide with
   100 characters a line, stacked, with 420px of empty band beside every one of
   them. Two columns fixes both halves at once: the band is full, the page loses
   about half the height of the section, and the measure drops to roughly 70
   because the column is 684px instead of 972px. The em cap has to be released
   for the second column to exist at all, which is why max-width goes to none
   here and not anywhere narrower.

   Rarity breakdown. .rar is a two column grid, a rarity name on the left and a
   count on the right, with the bar spanning underneath. At 1,392px the name and
   its count were most of a metre apart. Two of them per row halves that and
   halves the section.

   1200 is where two 684px columns still hold the longest item without the
   measure going the other way and getting too short. */
@media(min-width:1200px){
  .facts-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));
    gap:11px;align-items:start}
  .facts-list li{max-width:none}
  .rarity-list{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));
    gap:9px 20px;align-items:start}
}
/* Reading measure for the standalone prose. These are capped in em, which is
   the font SIZE and not the character width, so the same number gives a
   different count in a different face: .lede at 38em measured 78 characters
   here, and .intl-lede on /sets/index.html measured 95.7 at 810px, the widest
   measure on any set page.

   50ch AND NOT 70ch. ch is the advance width of a "0" and a digit is one of the
   widest glyphs in Outfit, so a character averages about 0.7 of a ch: 50ch sets
   around 70 and 70ch would set 100. The measurement, and the first pass that
   used ch as if it meant characters and made a page WORSE, are written out in
   build-buying.mjs.

   Gated at 1000 because below it the wrap is narrower than any of these caps
   and none of them bind.

   .wNN ARE THE INLINE style="max-width:38em" ATTRIBUTES, MOVED TO CLASSES. An
   inline style beats every stylesheet rule that is not !important, so a media
   query could not reach them. The four declarations below reproduce the inline
   values exactly, so every width under the breakpoint renders what it rendered
   before and the media query is the only behaviour change. */
.w34{max-width:34em}
.w38{max-width:38em}
.w40{max-width:40em}
.w42{max-width:42em}
@media(min-width:1000px){
  .lede,.sv-say,.intl-lede,.w34,.w38,.w40,.w42{max-width:50ch}
  .prod-note,.price-note{max-width:64ch}
}

/* THE SET SYMBOL STRIP, under the fact tiles in the hero.
   The BOX is fixed at 40px square with object-fit:contain, and the img carries
   the file's own scaled shape in its attributes. The two do different jobs: the
   attributes stop a reflow before the file decodes, the box stops the row
   changing height between guides. The symbols are not one shape (base1 is
   48x25, sv1 is 40x40), so a guide-to-guide jump is real without it. */
.setsym{display:flex;align-items:center;gap:var(--s4);margin-top:var(--s4);
  padding:var(--s3) var(--s4);border:1px solid var(--hair);border-radius:var(--r);
  background-color:var(--card);box-shadow:var(--lift);max-width:44em}
.setsym-i{flex:0 0 40px;width:40px;height:40px;object-fit:contain}
.setsym p{margin:0;font-size:var(--t-sm);line-height:1.5}

/* THE CHASE CARD WE CANNOT PICTURE. .flat-list and .flat-item are ui.css's
   already, written for exactly this case on the Pokemon pages, and the only
   thing they do not carry is a price, because the rows they were built for have
   none. ".flat-item .flat-pr" rather than a bare ".flat-pr": ".flat-item span"
   is 0,1,1 and would win against a bare class, which is what left the price
   rendering as another line of 0.6rem grey caption on the first attempt.
   The link gets a 44px tap target because it is the only action on the row and
   the row exists precisely because the lightbox is not available to it. */
.flat-item .flat-pr{font:700 var(--t-sm)/1.5 var(--mono);color:var(--ketchup-deep);
  letter-spacing:0;text-transform:none}
.flat-item a{display:inline-flex;align-items:center;min-height:44px;
  font:700 var(--t-micro)/1 var(--body);letter-spacing:.03em;color:var(--ketchup-deep)}

/* THE CHECKLIST'S CHASE ROWS AND ITS STAR MARKS.
   The tint is the same idiom, and the same rgba of --mustard, that the
   card-for-card table on the imported guides already uses to mark the rows that
   matter (.rcmp tr.is-same in build-intl-pages.mjs): gold at 18% leaves the row
   text at its normal contrast rather than tinting it. The negative inline margin
   pulls the tint out past the row's own padding so the highlight reads as a band
   across the row rather than as a box around the middle column; .ig-cards li is
   padded 6px 0, so there is nothing horizontal to eat into.
   THE STARS ARE SMALLER HERE THAN IN THE LADDER, 9px against 11px. .ig-rr2 is
   --t-micro uppercase mono, roughly two thirds the size of the ladder's tier
   name, and an 11px star beside it sat proud of the cap height and made the
   rarity column look like it had a bullet in it. */
/* TINTED DOWN, NOT UP. A teal wash at 18% lifted the row to #3B6156 and took
   the small pink price on it from 4.51:1 to 3.42:1: on a dark palette a
   highlight that LIGHTENS eats the contrast of everything inside it. The
   palette's own dark teal tint marks the row and every ink on it improves. */
.ig-cards li.is-chase{background:var(--sky-tint);border-radius:6px;
  padding-left:7px;padding-right:7px;margin-left:-7px;margin-right:-7px}
.ig-rr2 .rk{margin-right:4px}
.ig-rr2 .rk svg{width:9px;height:9px}

/* THE RARITY LADDER'S STAR ROW. .rar-name holds the tier name and the mark sits
   inline in front of it, so it rides the text's own baseline. RARITY_CSS below
   is the shared key's own stylesheet, appended verbatim rather than copied:
   shared/rarity.mjs keeps the colours next to the shapes precisely so the two
   cannot drift, and this page was already emitting .rk markup in the hits band
   with NO stylesheet behind it, which left the one Japanese letter badge on
   /sets/ja-cyber-judge.html rendering as bare text. */
.rar-name .rk{margin-right:5px}

/* THE VALUE CONCENTRATION CHART. Label, bar, label, stacked on a phone and one
   row from 560px up, so the two bars sit on the same left edge and are directly
   comparable, which is the only reason the chart exists.
   The SVG is width:100%;height:auto against its own 300x16 viewBox, so it
   scales as one piece and the rounded ends stay round. display:block matters:
   an inline SVG sits on the text baseline and leaves a descender gap under it
   that reads as a misaligned bar. */
.svc{margin-top:var(--s5);max-width:42em;display:flex;flex-direction:column;gap:var(--s4)}
.svc-row{display:grid;gap:4px}
.svc-bar{display:block;width:100%;height:auto}
.svc-track{fill:var(--paper-3);stroke:var(--keyline);stroke-width:2}
.svc-fill{fill:var(--gold)}
.band-sky .svc-track{fill:#fff;fill-opacity:.55}
.svc-k{margin:0;font-weight:700;font-size:var(--t-sm)}
.svc-v{margin:0;font:700 var(--t-micro)/1.4 var(--mono);color:var(--ink-2);letter-spacing:.02em}
@media(min-width:560px){
  .svc-row{grid-template-columns:11em minmax(0,1fr);align-items:center;gap:2px var(--s4)}
  .svc-k{grid-row:1;grid-column:1}
  .svc-bar{grid-row:1;grid-column:2}
  .svc-v{grid-row:2;grid-column:2}
}

/* THE "WHAT WE HAVE OPENED" TILE ROW IS .facts WITH ONE RULE TURNED OFF.
   ui.css ends its .facts block with

       .fact:last-child:nth-child(4n + 1){grid-column:1 / -1}

   which spans a LONE tile across the whole row. That rule is right where it
   was written: the orphan there is the Pokemon pages' fifth tile, the only
   tappable thing on the page, and it looked like a mistake sitting in 1,099px
   of space. This block's orphan is a statistic, and it is not tappable, so the
   same rule turned "7 SINGLE PACKS" into a 1,392px bar with two words floating
   in the middle of it. Measured on /sets/pitch-black.html at 1440x900.

   So the tracks are capped at one tile's natural width instead, which leaves a
   single tile the same size as it would be with three beside it, and the span
   is switched back off. Four tiles at 1440 are unchanged to the pixel, because
   4 x 21.2em plus the gaps is the wrap.

   IT LIVES HERE RATHER THAN IN ui.css on purpose, and CLAUDE.md records the
   same call being made for the home page's 545-999px rules: this is one band on
   one page family, and another pass owns that stylesheet. Fold it in when both
   settle. */
@media(min-width:700px){
  .facts.opened{grid-template-columns:repeat(4,minmax(0,21.2em));justify-content:start}
  .facts.opened .fact:last-child:nth-child(4n + 1){grid-column:auto}
}
/* aspect-ratio:auto 5/7 on .sh-zm img, 2 October 2026: a TCGplayer pin (the
   Classic Collection, Celebrations' Mew) carries no width/height because that
   host pads to its own canvas, so the hero's cards were 0px tall until they
   arrived and the hero grew under the reader. "auto" keeps each file's own
   ratio once it loads; 5/7 is only the placeholder. */
/* THE HERO FAN, see heroFan(). .set-hero .wrap is display:flex in ui.css at
   (0,2,0), so these carry a third class or a page rule loses to it silently,
   which is the trap CLAUDE.md records under the Topps hero. */
.set-hero .wrap.sh-has-fan{gap:18px}
.sh-text{display:flex;flex-direction:column;align-items:center;gap:14px}
.sh-fan ol{list-style:none;margin:0;padding:0;display:flex;justify-content:center;gap:10px;align-items:flex-end}
.sh-fan li{width:96px}
.sh-zm{display:block;width:100%;padding:0;border:0;background:none;cursor:zoom-in;border-radius:4.6%/3.3%}
.sh-zm img{display:block;width:100%;height:auto;aspect-ratio:auto 5/7;border-radius:4.6%/3.3%;box-shadow:0 10px 22px rgb(0 0 0 / .45);
  transition:transform .18s ease}
.sh-zm:hover img,.sh-zm:focus-visible img{transform:translateY(-5px)}
.sh-fan li:nth-child(1){transform:rotate(-4deg) translateY(5px)}
.sh-fan li:nth-child(3){transform:rotate(4deg) translateY(5px)}
.sh-fan p{margin:var(--s3,12px) 0 0;text-align:center;font:700 var(--t-micro)/1.3 var(--mono);color:var(--ink-2);
  text-transform:uppercase;letter-spacing:.06em}
@media(min-width:1000px){
  .set-hero .wrap.sh-has-fan{display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;
    gap:var(--s6,48px);text-align:left}
  .sh-has-fan .sh-text{align-items:flex-start}
  .sh-fan li{width:130px}
  .sh-fan ol{gap:14px}
}
@media(prefers-reduced-motion:reduce){.sh-zm img{transition:none}}
/* ON A PHONE THE CARDS COME BEFORE THE CHIPS, 2 October 2026. The answer-first
   lede plus a row of jump chips pushed the three cards to y=560-700 at 375x812,
   which is under the fold on a real phone once the browser's own bars are
   counted, and the cards were the whole point of the owner's ask. Below 1000px
   the text column dissolves into the hero's flex column so the fan can be
   ordered ahead of the chips; at 1000 and up the two-column grid is untouched. */
@media(max-width:999px){
  .set-hero .wrap.sh-has-fan .sh-text{display:contents}
  .set-hero .wrap.sh-has-fan .sh-fan{order:1}
  .set-hero .wrap.sh-has-fan .sh-jump{order:2}
}

/* ============================================ THE 2 October 2026 PASS
   Everything below came in one pass over the guide's top half, its headings,
   the hit grid and the pop-up, most of it borrowed from /30th-celebration.html
   because the owner likes that page. Each rule says which item it serves. */

/* THE H1'S SECOND LINE. The set name stays the big line; "card list and set
   guide" is the same heading at half size, neutral, so the hero still reads as
   the set while the heading's text is the phrase a searcher types. */
.set-hero h1 .sh-h1s{display:block;margin-top:.25em;font-size:max(.46em,1.05rem);line-height:1.2;color:var(--ink-2)}

/* ON THIS PAGE. The 30th's .t30-jump: routes, so teal; 44px chips; one row
   that scrolls sideways on a phone, edge to edge, rather than three rows of
   wrap. Centered under a centered hero, left-aligned once the fan moves the
   text into a left column. align-self:stretch because .sh-text centers its
   children, and a centered child cannot scroll past the gutter. */
.sh-jump{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;max-width:100%;min-width:0}
/* .sh-text is a flex item of the hero's centered column, so it sized itself to
   its widest child, and a no-wrap chip row is 500px wide: the whole hero text
   block went 532px on a 390 phone and pushed the page sideways. Stretched to
   the column instead, three classes against ui.css's (0,2,0) wrap rule. */
.set-hero .wrap .sh-text{align-self:stretch;min-width:0}
.sh-jump a{display:inline-grid;place-items:center;min-height:44px;padding:0 14px;border-radius:999px;
  border:1px solid var(--keyline);background:var(--paper);color:var(--sky-deep);
  font:700 var(--t-sm)/1 var(--body);text-decoration:none;white-space:nowrap}
.sh-jump a:hover,.sh-jump a:focus-visible{border-color:var(--sky);color:var(--sky)}
@media(max-width:599px){
  .sh-jump{flex-wrap:nowrap;justify-content:flex-start;overflow-x:auto;scrollbar-width:none;overscroll-behavior-x:contain;
    align-self:stretch;margin-inline:calc(-1 * var(--gut));padding:2px var(--gut) 6px;scroll-padding-inline:var(--gut)}
  .sh-jump::-webkit-scrollbar{display:none}
  .sh-jump a{flex:none}
}
@media(min-width:1000px){.sh-has-fan .sh-jump{justify-content:flex-start}}

/* THE CHASE TAG. The chase tiers were marked by color alone (a teal bar
   gradient on the ladder, a teal wash on the checklist) and the copy still
   called it gold. A word survives losing color, which is what CLAUDE.md asks
   of every design here. Pink, the small one, because it is a mark that goes
   nowhere and it is micro type: the NEW and #1 HIT flag family. */
.ch-tag{display:inline-block;vertical-align:.12em;margin-left:6px;padding:3px 6px 2px;border-radius:var(--r-pill);
  background:var(--ketchup-deep);color:var(--on-accent);font:700 .625rem/1 var(--mono);letter-spacing:.06em;
  text-transform:uppercase;white-space:nowrap}

/* CHASE GRID: FOUR ACROSS FROM 700px. ui.css draws three from 620 and four
   from 900, so a 768 tablet drew eight cards as three, three and an orphan
   pair. [data-zg] for the second class: same specificity as ui.css would tie,
   and this file must not depend on ending up later. */
@media(min-width:700px){.chase-grid[data-zg]{grid-template-columns:repeat(4,minmax(0,1fr))}}
/* Each tile is a cell holding the button and, when we pulled it, the rip link.
   A SUBGRID OF TWO ROWS, so every card in a visual row is one height and the
   link hangs in a row of its own under the card that has one. Stretching the
   button to the cell instead made the card BESIDE a pulled one grow by the
   link's 44px, which read as two different tile sizes. Row gap is zero and
   the spacing is the button's own margin, so a row with no link in it is
   spaced exactly as before. Without subgrid the cell is a plain column and
   still lays out, just without the cross-tile alignment. */
.chase-grid[data-zg]{row-gap:0}
.chase-grid .cc-cell{display:flex;flex-direction:column;min-width:0}
@supports (grid-template-rows:subgrid){
  .chase-grid .cc-cell{display:grid;grid-row:span 2;grid-template-rows:subgrid;row-gap:0}
}
.cc-cell .chase-card{position:relative;margin-bottom:14px}
.cc-cell .cc-rip{margin:-10px 0 8px}
/* THE LINKS UNDER A CHASE TILE, 11 November 2026: the rip that pulled it and
   "All <species> cards" (.sp-more, ui.css), stacked in the subgrid's second
   row. The wrapper takes the margin a lone .cc-rip used to carry. */
.cc-more{display:flex;flex-direction:column;align-items:flex-start;margin:-10px 0 8px;min-width:0}
.cc-cell .cc-more .cc-rip{margin:0}
.mine .sp-more{align-self:flex-start}
.flat-item a.sp-more{color:var(--sky-deep)}
/* EVERY POKEMON IN THE SET. Columns by auto-fill so 320 gets two and 1440
   gets as many as fit; each link fills its cell and is 44px tall, because
   every one of them is a standalone target. Teal: they all go somewhere. */
.sp-list{list-style:none;margin:0;padding:var(--s2) var(--s4) var(--s3);display:grid;
  grid-template-columns:repeat(auto-fill,minmax(min(132px,100%),1fr));gap:0 var(--s4)}
.sp-list a{display:flex;align-items:center;min-height:44px;font:600 var(--t-sm)/1.3 var(--body);
  color:var(--sky-deep);text-decoration:underline;text-underline-offset:2px;overflow-wrap:anywhere}
.sp-list a:hover,.sp-list a:focus-visible{color:var(--sky)}
.sp-det:not([open]) .cl-hide,.sp-det[open] .cl-show{display:none}
/* The meta line: tighter tracking and a no-break run (see the builder) so
   "Special Illustration Rare &bull; 121/088" is two lines on a phone, not three. */
.chase-grid .chase-card .rr{letter-spacing:.02em}
.chase-card .nw{white-space:nowrap}
/* EXCEPT IN A CARD TOO NARROW FOR THE RUN, 6 October 2026. A companion
   subset's run is long: "Collection &bull; 114/114" measures 139px and a card at
   320 holds 107, so on /sets/celebrations.html, crown-zenith and shining-fates
   the card pushed its column 5 to 12px past the screen (QA sweep, 320 only).
   The card is an inline-size container (its width is already the column's,
   width:100% in ui.css), which also stops its content from widening the
   track, and under 141px the run may break where it has to. Wider cards keep
   the two-line meta exactly as before. */
.chase-grid .chase-card{container-type:inline-size}
@container (max-width:8.75em){.chase-card .nw{white-space:normal}}
/* The PSA 10 read date on a line of its own, so neither the figure nor the date
   breaks in the middle. */
.chase-card .pr10 .pr10-d{display:block;font-weight:400;color:var(--ink-2)}
/* WE PULLED IT. Pink because it is a mark, sitting on the tile's top edge over
   the border and the padding, never on the card's art. */
.cc-flag{position:absolute;top:-10px;left:10px;z-index:1;padding:4px 8px;border-radius:var(--r-pill);
  background:var(--ketchup-deep);color:var(--on-accent);font:700 var(--t-micro)/1 var(--mono);letter-spacing:.05em;
  text-transform:uppercase;white-space:nowrap;box-shadow:0 2px 0 var(--keyline);pointer-events:none}
.cc-flag.is-inline{position:static;display:inline-block;vertical-align:.1em;margin-left:6px;box-shadow:none}
/* ...and the route to the rip under it, teal because it goes somewhere. */
.cc-rip{display:inline-flex;align-items:center;min-height:44px;font:700 var(--t-sm)/1.3 var(--body);
  color:var(--sky-deep);text-decoration:underline;text-underline-offset:2px}
.cc-rip:hover,.cc-rip:focus-visible{color:var(--sky)}

/* WHAT WE HAVE HIT: a row of dated chips where a card came out of more than
   one rip, in place of two identical "Watch the rip" links pushed to opposite
   ends of the tile by .mine-w's margin-top:auto. */
.mine-rips{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0;margin-top:auto;padding-top:6px}
.mine-rips-k{flex-basis:100%;font:700 var(--t-micro)/1.3 var(--mono);color:var(--ink-2);text-transform:uppercase;letter-spacing:.05em}
.mine-rip{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;border:1px solid var(--keyline);
  border-radius:999px;background:var(--paper);color:var(--sky-deep);font:700 var(--t-micro)/1 var(--body);
  text-decoration:none;white-space:nowrap}
.mine-rip:hover,.mine-rip:focus-visible{border-color:var(--sky);color:var(--sky)}
.mine-list .mine-rips{margin-top:0;padding-top:0}
/* THE GRID FILLS THE BAND. ui.css capped tiles at 220px and justified them
   start, which left half a 1440 band empty beside four tiles. Fixed counts per
   width now, chosen per guide by mineCols() so the last row is never a single
   tile (the 30th's --hd/--ht idea), each track 1fr. Two classes, so it beats
   ui.css's .mine-grid at equal weight wherever the rules land. */
.mine-grid.mine-cols{grid-template-columns:repeat(2,minmax(0,1fr));justify-content:stretch}
@media(min-width:521px){.mine-grid.mine-cols{grid-template-columns:repeat(var(--mc3,3),minmax(0,1fr))}}
@media(min-width:700px){.mine-grid.mine-cols{grid-template-columns:repeat(var(--mc4,4),minmax(0,1fr))}}
@media(min-width:900px){.mine-grid.mine-cols{grid-template-columns:repeat(var(--mc5,5),minmax(0,1fr))}}
@media(min-width:1200px){.mine-grid.mine-cols{grid-template-columns:repeat(var(--mc6,6),minmax(0,1fr))}}

/* THE POP-UP. On a phone the card sits above the words, as before; from 760px
   it sits beside them, as on the 30th, so the extra lines (illustrator, source,
   other printings, the rip) never push the price off a laptop screen.
   THE PICTURE HAS A HEIGHT, NOT ONLY A CAP: with a cap alone the box is 0px
   until the file lands, so the panel jumps and a quick second tap on Next lands
   on whatever moved under it (the 30th's own note). 600/825 is TCGdex's high
   rendition. touch-action:pan-y so a phone can still scroll the panel and the
   sideways swipe reaches the script. */
.lbx-fig{touch-action:pan-y;user-select:none;-webkit-user-select:none}
.lbx .lbx-fig img{display:block;margin:0 auto;width:auto;max-width:100%;height:min(46vh,420px);
  aspect-ratio:600/825;object-fit:contain;-webkit-user-drag:none}
.lbx-nav{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:12px}
.lbx-nav[hidden]{display:none}
.lbx-go{appearance:none;min-height:44px;padding:0 14px;border:1px solid var(--keyline);border-radius:999px;
  background:var(--paper);color:var(--sky-deep);font:700 var(--t-sm)/1 var(--body);cursor:pointer;white-space:nowrap}
.lbx-go:hover,.lbx-go:focus-visible{border-color:var(--sky);color:var(--sky)}
.lbx-of{margin:0;font:700 var(--t-micro)/1.2 var(--mono);color:var(--ink-2);letter-spacing:.06em;text-transform:uppercase;text-align:center}
.lbx-ill{margin:4px 0 0;font-size:var(--t-sm);color:var(--ink-2)}
.lbx-src{margin:8px 0 0;font:400 var(--t-micro)/1.5 var(--mono);color:var(--ink-2)}
.lbx-alts{margin:8px 0 0;font-size:var(--t-sm);line-height:1.45}
.lbx-rip{margin:8px 0 0;font:700 var(--t-sm)/1.4 var(--body)}
.lbx-rip a{color:var(--sky-deep)}
.lbx-rip a:hover,.lbx-rip a:focus-visible{color:var(--sky)}
/* The species link is the pop-up's one route into the rest of the site, so it
   gets a full 44px target; the margin gives back what the taller box adds. */
#lbSp{margin:0}
#lbSp a{display:inline-flex;align-items:center;min-height:44px}
@media(min-width:760px){
  .lb .lb-inner.lbx{max-width:860px;display:grid;grid-template-columns:auto minmax(0,1fr);gap:24px;
    align-items:center;text-align:left;padding:24px}
  .lbx .lbx-fig img{height:min(72vh,560px)}
  .lbx .lb-actions{justify-content:flex-start}
  .lbx .lbx-nav{margin:0 0 8px}
}

/* ============================================ THE SECOND 2 October 2026 PASS
   The card list, the rarity breakdown's pictures and the sealed band's shelf
   prices. ui.css is being edited by another pass at the same time, so every
   rule here carries enough classes to win on its own: .rar and .ig-cards li
   are (0,1,0) and (0,2,1) there. */

/* THE RARITY BREAKDOWN'S TIER CARD, the 30th's .t30-rar picture beside this
   ladder's own bar and mid/top line. A column of its own spanning the tier's
   rows, 44px, the card's shape; see rarityPic(). Where there is no scan the
   cell is a well (--paper, the fix CLAUDE.md names for a light surface that
   swallows small type) with the reason in words. */
.rarity-list .rar.has-pic{grid-template-columns:44px minmax(0,1fr) auto;column-gap:12px}
.rarity-list .rar.has-pic .rar-pic{grid-column:1;grid-row:1 / span 3;align-self:center}
.rarity-list .rar.has-pic.no-pr .rar-pic{grid-row:1 / span 2}
.rarity-list .rar.has-pic .rar-name{grid-column:2}
.rarity-list .rar.has-pic .rar-n{grid-column:3}
.rarity-list .rar.has-pic .rar-pr,.rarity-list .rar.has-pic .rar-bar{grid-column:2 / -1}
.rar-pic{display:block;width:44px;aspect-ratio:245/337;padding:0;border:0;border-radius:3px;overflow:hidden;background:var(--paper-3)}
.rar-zm,.cl-zm{cursor:zoom-in}
.rar-zm picture,.rar-zm img,.cl-zm picture,.cl-zm img{display:block;width:100%;height:100%;object-fit:cover}
.rar-zm:focus-visible,.cl-zm:focus-visible{outline:3px solid var(--sky);outline-offset:2px}
.rar-pic.rar-none,.cl-pic.cl-none{display:grid;place-items:center;padding:2px;text-align:center;background:var(--paper);
  border:1px dashed var(--keyline);font:700 .625rem/1.15 var(--mono);letter-spacing:.03em;text-transform:uppercase;color:var(--ink-2)}

/* THE CARD LIST. Two summary labels, one per state. */
.cl-det[open] .cl-show,.cl-det:not([open]) .cl-hide{display:none}
/* THE FILTER BAR, the 30th's .t30-clf: chips are labels for visually hidden
   inputs, 44px tall, teal when checked because a checked filter is a current
   state. Sticky inside the list only, so it lets go when the list ends; one
   row that scrolls sideways below 1280 rather than three rows of chips. */
#checklist .cl-f{position:sticky;top:var(--bar-h,60px);z-index:5;display:flex;flex-wrap:wrap;gap:8px 20px;
  padding:8px var(--s5);background:var(--card);border-bottom:1px solid var(--hair)}
.cl-f fieldset{border:0;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:6px;align-items:center;min-width:0}
.cl-f legend{float:left;margin-right:6px;font:700 var(--t-micro)/44px var(--mono);color:var(--ink-2);
  text-transform:uppercase;letter-spacing:.06em}
.cl-f input{position:absolute;opacity:0;width:1px;height:1px;pointer-events:none}
.cl-f label{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:0 14px;border-radius:999px;cursor:pointer;
  background:var(--paper);border:1px solid var(--keyline);font:700 var(--t-sm)/1 var(--body);color:var(--ink);white-space:nowrap}
.cl-f label i{font:400 var(--t-micro)/1 var(--mono);font-style:normal;color:var(--ink-2)}
.cl-f input:checked+label{border:2px solid var(--sky);background:var(--paper-3)}
.cl-f input:checked+label i{color:var(--ink)}
.cl-f input:focus-visible+label{outline:3px solid var(--sky);outline-offset:2px}
@media(max-width:1279px){
  #checklist .cl-f{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;overscroll-behavior-x:contain;padding:6px var(--s4)}
  #checklist .cl-f::-webkit-scrollbar{display:none}
  #checklist .cl-f fieldset{flex-wrap:nowrap;flex:none}
}
/* A DESKTOP BAR IS TWO ROWS OF CHIPS ON A TEN-TIER SET, and at 44px a chip it
   pinned 160px of every screen at 1440 (Ascended Heroes, measured). A mouse
   does not need a 44px target, so from 1280, the width where the bar stops
   scrolling sideways and starts wrapping, chips are 36px: WCAG 2.2's 24px
   minimum with room, and about 100px of bar. */
@media(min-width:1280px){
  #checklist .cl-f{padding-block:6px;row-gap:4px}
  #checklist .cl-f label{min-height:36px}
  #checklist .cl-f legend{line-height:36px}
}
/* The two filters every guide shares. The per-tier ones are generated beside
   each page by checklistCSS(). Price order is CSS order for a browser with no
   script; the script moves the rows themselves. */
#checklist:has(#clf-chase:checked) .cl-row:not(.is-chase){display:none}
#checklist:has(#clo-price:checked) .cl-row{order:var(--k)}
/* THE PICTURED ROW, only once the script has built the pictures (.cl-on), so
   a reader with no script keeps the text row exactly as it was. Picture,
   then the name and price on one line and the number and rarity under it.
   --rt is the one number, read by the column and the picture. */
.cl-list{--rt:44px}
@media(min-width:760px){.cl-list{--rt:52px}}
@media(min-width:1200px){
  .cl-list{--rt:56px}
  .ig-cards.cl-list.cl-on{grid-template-columns:repeat(3,minmax(0,1fr));column-gap:var(--s5)}
}
.ig-cards.en.cl-on li.cl-row{grid-template-columns:var(--rt) auto minmax(0,1fr) auto;
  grid-template-areas:"p nm nm pr" "p no rr rr";align-items:center;column-gap:10px;row-gap:2px}
.cl-on .cl-row > .cl-pic{grid-area:p;width:var(--rt)}
.cl-on .cl-row > .ig-nm{grid-area:nm;align-self:end}
.cl-on .cl-row > .ig-pr{grid-area:pr;align-self:end}
.cl-on .cl-row > .ig-no{grid-area:no;align-self:start}
.cl-on .cl-row > .ig-rr2{grid-area:rr;align-self:start}
.cl-pic{display:block;aspect-ratio:245/337;padding:0;border:0;border-radius:3px;overflow:hidden;background:var(--paper-3)}
.cl-on .cl-row:has(.cl-zm){cursor:zoom-in}
/* HOVER IS A KEYLINE, NOT A LIGHTER FILL. The 30th lifts the row with 45% of
   --paper-3, and on this card green that takes the small pink price to about
   4.1:1 for as long as the pointer rests there (the hover trap CLAUDE.md
   records under the palette swap). An inset line marks the row and leaves
   every ink on it where it was. */
@media(hover:hover){.cl-on .cl-row:has(.cl-zm):hover{box-shadow:inset 0 0 0 1px var(--keyline);border-radius:6px}}

/* THE SHELF LINES UNDER A PRODUCT. The Pokemon Center price is a mark, so its
   figure is the small pink (ui.css prices the market figure the same way, at
   display size); the multiple and the shop readings are mono figures; a
   retailer's name is a route to its page here, so teal and underlined. */
.prod-pc{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;margin-top:6px}
.prod-pc b{font:700 var(--t-sm)/1.2 var(--mono);color:var(--ketchup-deep)}
.prod-pc span,.prod-x{font:700 var(--t-micro)/1.4 var(--mono);color:var(--ink-2);letter-spacing:.03em}
.prod-x{margin-top:2px}
.prod-pc .nw,.prod-shops .nw{white-space:nowrap}
/* THE PRODUCT CARDS RAN OFF THE SCREEN ON 29 OF 30 SET PAGES, found by the QA
   sweep on 6 October 2026: from 440 to 560 on nearly all of them, 320 and up to
   680 on ascended-heroes and perfect-order, 920 to 960 on two. ui.css's tracks
   are bare 1fr, whose minimum is a card's min-content, and a nowrap reading
   such as "$12.99 assorted (1.3x) Aug 17, 2026" is wider than a card body, so
   the track grew past the wrap (to 360px inside 280 at 320, 241px over at
   440). Three changes, and the reason for each:
   - minmax(0,1fr) holds every track to the wrap whatever is inside it;
   - one column under 640, because two there left a 127px body at 560, which
     is no width for a product name, a price and three shop readings;
   - the body is an inline-size container, so a reading only gives up its
     nowrap when the body really is too narrow for it (260px), instead of at
     a guessed viewport width. That containment zeroes the body's own
     content width, so it takes the row's remaining space with flex:1.
   ul. for the specificity: ui.css's own media rules would otherwise tie. */
ul.prod-grid{grid-template-columns:repeat(3,minmax(0,1fr))}
@media(max-width:900px){ul.prod-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:639px){ul.prod-grid{grid-template-columns:minmax(0,1fr)}}
ul.prod-grid .prod-body{flex:1 1 0;container-type:inline-size}
@container (max-width:16.25em){.prod-pc .nw,.prod-shops .nw{white-space:normal}}
.prod-shops{margin-top:6px;font-size:var(--t-sm);line-height:1.45;color:var(--ink-2)}
.prod-shops .prod-k{display:block;font:700 var(--t-micro)/1.4 var(--mono);text-transform:uppercase;letter-spacing:.05em}
.prod-shops .prod-shop{display:block}
.prod-shops a{color:var(--sky-deep);text-decoration:underline;text-underline-offset:2px;display:inline-block;padding-block:3px}
.prod-shops a:hover,.prod-shops a:focus-visible{color:var(--sky)}
.prod-shops b{font:700 var(--t-sm)/1.2 var(--mono);color:var(--ketchup-deep)}
.prod-shops i{font:400 var(--t-micro)/1.2 var(--mono);font-style:normal}
${RARITY_CSS}`;

/**
 * The same trade build-css.mjs makes for ui.css, for the same reason: the
 * comments are the point of the SOURCE and pure weight in the shipped page, and
 * this block is inline in a render blocking <head>. Comments only, plus the
 * indentation between rules. Nothing else is touched.
 */
const miniCSS = (css) =>
  css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/[ \t]*\n[ \t\n]*/g, "\n").trim();

const head = ({ title, desc, canonical, image, ld, css = "" }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title>
<meta name="description" content="${esc(clipMeta(desc))}">
<link rel="canonical" href="${canonical}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="article">
<meta property="og:url" content="${canonical}">
<meta property="og:site_name" content="Garbage Rips 585">
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${image}">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#192D22">
<link rel="preconnect" href="https://images.pokemontcg.io" crossorigin>
${FONTS}
${STYLES}${css ? `\n<style>${miniCSS(css)}</style>` : ""}
${ld.map((o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`).join("\n")}
</head>
<body>
${SPRITE}
${SKIP}
${BAR}
${MENU}
<main id="main" tabindex="-1">
`;

/* WHEN EACH GUIDE FIRST WENT UP, AND WHEN IT LAST CHANGED, 2 October 2026.

   datePublished MUST NOT MOVE, and nothing in the data files is a stable
   answer: syncedAt, checked and pricesChecked all advance on every refresh,
   and the set's release date is wrong for every set older than this site
   (Rebel Clash is 2020; its guide is August 2026). The honest stable value is
   the day the guide's page first entered this repo, which Pages publishes on
   every push, so it is read once from git and written down here rather than
   asked of git on every build: CI's drift job rebuilds in a scratch copy, and
   a build that shells out to git history is not hermetic. Taken with
     git log --diff-filter=A --format=%ad --date=short -- public/sets/<id>.html
   on 2 October 2026, oldest commit that added each file.

   A SET NOT IN THE MAP (a new guide) falls back to its release date, which for
   a set released after this site existed is the day its guide went up within
   a few days, or to dateModified if the release is still ahead. The build
   names any such set so the line can be added here.

   dateModified is the later of the checklist file's two stamps, `checked`
   (TCGdex, the cards) and `pricesChecked` (PriceCharting, the money), the two
   reads every number on the page comes from. sets.json's syncedAt is
   deliberately not in it: it is older than both on every guide today. */
const GUIDE_FIRST_PUBLISHED = {
  "151": "2026-08-11", "ascended-heroes": "2026-08-11", "black-bolt": "2026-08-11",
  "celebrations": "2026-08-15", "chaos-rising": "2026-08-11", "chilling-reign": "2026-08-15",
  "delta-reign": "2026-11-07",
  "crown-zenith": "2026-08-15", "destined-rivals": "2026-08-11", "journey-together": "2026-08-11",
  "mega-evolution": "2026-08-11", "obsidian-flames": "2026-08-11", "paldea-evolved": "2026-08-11",
  "paldean-fates": "2026-08-11", "paradox-rift": "2026-08-11", "perfect-order": "2026-08-11",
  "phantasmal-flames": "2026-08-11", "pitch-black": "2026-08-11", "pokemon-go": "2026-08-11",
  "prismatic-evolutions": "2026-08-11", "rebel-clash": "2026-08-15", "scarlet-violet": "2026-08-11",
  "shining-fates": "2026-08-15", "shrouded-fable": "2026-08-11", "silver-tempest": "2026-08-31",
  "stellar-crown": "2026-08-11", "surging-sparks": "2026-08-11", "temporal-forces": "2026-08-11",
  "twilight-masquerade": "2026-08-11", "white-flare": "2026-08-11",
};
const guideDatesWarned = new Set();
function guideDates(s) {
  const doc = checklists[s.id] || {};
  // syncedAt only when the checklist file is missing altogether.
  const modified = [doc.checked, doc.pricesChecked]
    .filter(Boolean).map((d) => String(d).slice(0, 10)).sort().pop() || syncedAt;
  let published = GUIDE_FIRST_PUBLISHED[s.id];
  if (!published) {
    const rel = String(s.released || "").replace(/\//g, "-").slice(0, 10);
    published = rel && rel <= modified ? rel : modified;
    if (!guideDatesWarned.has(s.id)) {
      guideDatesWarned.add(s.id);
      console.log(`  ${s.id} has no GUIDE_FIRST_PUBLISHED entry, so its datePublished is ${published}; add the day its guide first went up.`);
    }
  }
  return { published, modified };
}

// ------------------------------------------------------------------ a set
/* WHICH CARD STANDS FOR A TIER IN THE RARITY BREAKDOWN, 2 October 2026.
   The dearest card at that tier on this guide's checklist, the same file and
   the same figure the tier's "top" price prints, so the picture is the card
   that price belongs to. Where no card at the tier is priced, the first one on
   the checklist, as the 30th does. The tier is joined through rarityLabel,
   the join rarityPrices() makes.

   TWO WORDED FALLBACKS, NEVER A BLANK BOX. A tier whose card has no scan (a
   null image, or a base on data/no-scan.json, as Celebrations' Mew is) says
   "No scan". A tier the checklist does not use at all says "Not shown":
   sets.json and the checklists carve Ascended Heroes differently (seven "Mega
   Attack Rare" there are Ultra Rares here, see rarityPrices), so there is no
   card to pick, and "No scan" would claim a missing file that is not missing.

   44px, low.webp only: 44 x 3 = 132 device pixels at DPR 3 against the 245px
   file, so one candidate covers every density and no sizes is needed. Lazy,
   because the band is thousands of pixels down on every guide. Where the
   tier's card is one of the hero fan's three it is the same low.webp url, a
   cache hit. */
function rarityPic(s, key, pulled) {
  const cards = (checklists[s.id]?.cards || []).filter((c) => rarityLabel(c.rarity) === key);
  const none = (w) => `<span class="rar-pic rar-none" aria-hidden="true">${w}</span>`;
  if (!cards.length) return none("Not shown");
  const c = cards.filter((x) => typeof x.price === "number" && x.price > 0).sort((a, b) => b.price - a.price)[0] || cards[0];
  const pin = !c.img || NO_SCAN.has(c.img) ? pinnedShot(s.name, c.n) : null;
  if ((!c.img || NO_SCAN.has(c.img)) && !pin) return none("No scan");
  const n = cardNumKey(c.n);
  const card = {
    name: c.name, number: n, rarity: c.rarity, price: c.price,
    image: pin ? pin.thumb : `${c.img}/low.webp`, imageLarge: pin ? pin.image : `${c.img}/high.webp`,
    url: cardPriceLink(s.id, n),
  };
  return `<button class="rar-pic rar-zm" type="button"${zoomData(s, card, pulled)}
          aria-label="Enlarge ${esc(c.name)} ${esc(numOf(s, n))}, the ${typeof c.price === "number" ? "most valuable" : "first"} ${esc(key)} card">${avifPicture(`<img src="${card.image}" alt="" loading="lazy" decoding="async" onerror="this.remove()"${imgDims(card.image)}>`)}</button>`;
}

function setPage(s) {
  const url = `${SITE}/sets/${s.id}.html`;
  // The hero logo's url is built inside heroLogo(), which needs the whole
  // rendition ladder rather than one filename. The lone `const logo` that used
  // to live here was its only reader.
  const rips = ripsBySet[s.id] || 0;
  const label = labelFor("sets", s.id);
  const top = s.chase?.[0];
  // The hits are resolved once, up here, because three parts of the page read
  // them: the "What we have hit" band, the chase grid's "We pulled it" flag and
  // the pop-up's rip link (2 October 2026, see hitBand()).
  const hit = hitBand(s);
  const pulled = hit ? hit.pulled : new Map();
  const fan = heroFan(s, pulled);
  // THE ONE CLICKABLE FACT WAS BEHIND THE CUT, AND ON 28 GUIDES IT WAS NOT
  // THERE AT ALL. Every description said "the top chase cards with current
  // guide values" and named none of them, so 28 results in a search page read
  // as the same sentence with the set name swapped. The card and its price now
  // sit in the SECOND sentence, ahead of the ~920px cut, which is the CTR idea
  // CLAUDE.md records against the Pokemon pages, applied to the pages where it
  // is one line rather than an 844-page rewrite. The figure is the same
  // checklist value the page prints and sources under the chase grid.
  // THE DESCRIPTION IS THE FIRST PLACE THE WRONG CLAIM LANDS, and on three
  // guides it landed before the page was ever opened. "The priciest card is
  // Skyla at $11.35" is the sentence a reader sees in a search result, and it
  // is the sentence they carry into the shop. Where a companion set exists,
  // the count and the price both say WHICH cards they describe, in the same
  // breath, because there is no room in a description for a second sentence.
  const comp = companionOf(s.id);
  // PRICED SUBSET, 2 October 2026: the count names both parts and the top
  // card names its subset, in the one sentence a search result shows.
  // THE YEAR RATHER THE FULL DATE, on these three only: with the subset named
  // in the count, the full date pushed the priciest card past clipMeta's 158
  // characters and it was dropped, which is the one fact the edit was for.
  // Measured: 148, 156 and 141 characters on the three.
  const sub = compOf(s.id);
  const descRead = top ? (top.comp && top.comp.read) || priceRead(s.priceStamps || {}) || s.pricesAsOf || null : null;
  const desc =
    (sub
      ? `${s.name} Pokemon TCG set guide, ${String(s.released || "").slice(0, 4) || "recently"}: ${s.total || "?"} cards plus the ${comp.cards} card ${sub.rows[0].label}.`
      : `${s.name} Pokemon TCG set guide: ${s.total || "?"} cards, released ` +
        `${longDate(s.released) || "recently"}.`) +
    (top && typeof top.price === "number"
      ? sub
        ? ` The priciest is ${top.name}${top.comp ? ` (${compName(top.comp)})` : ""} at ${moneyCompact(top.price)}.`
        : comp
        ? ` The priciest of those ${s.total} is ${top.name} at ${moneyCompact(top.price)}; ${comp.fullName} is a separate ${comp.cards} cards we hold no prices for.`
        : ` The priciest card is ${top.name} at ${moneyCompact(top.price)}.`
      : ``) +
    // THE PRICE IN A SEARCH RESULT NOW CARRIES ITS READ DATE (11 November
    // 2026), the same date the chase grid prints under the same figure. It is
    // its own sentence so clipMeta drops it whole on the guides where the
    // sentence before it has already used the budget, and it is only written
    // when a price was.
    (top && typeof top.price === "number" && descRead ? ` Prices read ${longDate(descRead)}.` : ``) +
    ` Full rarity breakdown, every card priced` +
    (s.chase?.length ? `, and the cards worth chasing.` : `.`);

  // Keyed through rarityLabel, so a set whose counts came from the API rather
  // than from a checklist sorts by the same names the rest of the page prints.
  // The guard at the top of this file has already proved every one of them has
  // a rung, so there is no -1 to fall back from.
  const ordered = Object.entries(s.rarities || {}).sort(
    (a, b) => RARITY_ORDER.indexOf(rarityLabel(a[0])) - RARITY_ORDER.indexOf(rarityLabel(b[0]))
  );
  const maxN = Math.max(1, ...ordered.map(([, n]) => n));

  const ld = [
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: `${s.name} Pokemon TCG Set Guide`,
      description: desc,
      // Required for the Article rich result. All 23 guides were omitting it,
      // which made every one of them structurally ineligible. Prefer the set's
      // own share card where we generated one.
      image: [ogCards.has(s.id) ? `${SITE}/assets/og-${s.id}.jpg` : `${SITE}/assets/og-image.jpg`],
      about: { "@type": "Thing", name: `${s.name} (Pokemon Trading Card Game)` },
      url,
      // `url` and `mainEntityOfPage` are NOT interchangeable and only the
      // second is the one Google's Article documentation names. `url` says
      // where the Article can be read; mainEntityOfPage says that THIS page is
      // the Article's canonical home rather than a page that merely mentions
      // it. Every guide carried the first and none carried the second.
      mainEntityOfPage: { "@type": "WebPage", "@id": url },
      // TWO DIFFERENT DATES NOW, 2 October 2026. Both were sets.json's
      // syncedAt, which is the day the pokemontcg.io list was last pulled: it
      // moves whenever that sync runs, so every guide claimed to have been
      // first published on the most recent sync day, and it did not move when
      // the prices did, which is the change a reader actually cares about.
      // See guideDates() for where each one now comes from.
      datePublished: guideDates(s).published,
      dateModified: guideDates(s).modified,
      author: { "@type": "Organization", "@id": SITE + "/#org", name: "Garbage Rips 585", url: SITE + "/" },
      publisher: {
        "@type": "Organization",
        "@id": SITE + "/#org",
        name: "Garbage Rips 585",
        url: SITE + "/",
        logo: { "@type": "ImageObject", url: `${SITE}/assets/logo-square.jpg` },
      },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: SITE + "/" },
        { "@type": "ListItem", position: 2, name: "Set guides", item: `${SITE}/sets/` },
        { "@type": "ListItem", position: 3, name: s.name },
      ],
    },
  ];
  // NO "top chase cards" ItemList. Every set page used to push one whose
  // entries carried a `name` and a `position` and nothing else, which names a
  // card the crawler cannot follow, so the whole block was ignored.
  //
  // Nothing on this site can stand in as the target. The chase cards render as
  // `<button class="chase-card">` with no id to anchor to, and their only real
  // link is the TCGplayer url behind the lightbox, which is a shop listing and
  // not a page about the card. The /sets/ index ItemList further down is the
  // one that stays, because a set genuinely has a page of its own.

  const rarPr = rarityPrices(s);

  // ---------------------------------------------------------------- the bands
  //
  // Each section is a function of ONE argument: the class that paints it. They
  // were hard coded, and the result was three identical sky bands stacked on
  // Surging Sparks (rips, pulled on camera, chase cards) and three identical
  // cream ones on Pitch Black (rarity, checklist, also-known-as). A guide read
  // as one long scroll rather than as sections, which is a real cost on a page
  // whose whole job is to be skimmed.
  //
  // It cannot be fixed by hard coding a better order either, because which
  // sections exist varies per set: eight guides have no rips, most have nothing
  // in "pulled on camera", and only some have a foreign twin. The tone has to
  // be assigned after the list of present sections is known.
  const bands = [
    // ORDER: THE PICTURES AND THE MONEY FIRST, THE CHANNEL SECOND.
    //
    // These two bands used to sit third and fourth, under the rip list and the
    // "pulled on camera" grid, and on a 390x844 phone that put the chase cards
    // 1,150px down on the shortest guide and 3,971px down on Phantasmal Flames:
    // 4.7 screens of scrolling before the first card scan on a page whose own
    // hero lede promises "what the chase cards are going for". Measured on all
    // 28 English guides, six of them were past 2,800px.
    //
    // A reader standing in a shop holding a pack is asking what is in it and
    // whether it is worth opening, and the chase grid plus the concentration
    // chart are the two bands that answer that with a picture. The rip list is a
    // list of text links and "pulled on camera" is our own hits, which is the
    // best thing on the page and also the thing somebody who came for the set
    // will happily scroll to. Both keep their sections, one screen lower.
    //
    // This is a judgement about who the page is for and it is reversible in one
    // edit: move these two entries back under the two IIFEs above and nothing
    // else has to change, because the tone alternation is computed from the pin
    // rather than written down.
    //
    // tag() GIVES A BAND ITS id AND, WHERE IT EARNS ONE, ITS "On this page"
    // CHIP (2 October 2026). See the jump row under the hero.
    tag("chase", s.chase?.length ? "Most valuable" : "Chase cards", (cls) => `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>The ones you want</p>
    ${/* IN THE SEARCHER'S WORDS, 2 October 2026. "Top chase cards" is this
          site's phrase; "most valuable <set> cards" is what gets typed into a
          search box, and an h2 is the heading a result can quote. The .hl stays
          on a word and the heading itself stays neutral, per the accent rule. */ ""}<h2><span class="hl">Most valuable</span> ${esc(s.name)} cards</h2>
    ${s.chase?.length ? (() => {
      /**
       * A CHASE CARD WITH NO SCAN IS A ROW, NOT AN EMPTY TILE.
       *
       * data/no-scan.json holds 101 TCGdex bases that answer 404, and one of
       * them is the top chase card of an English set: Celebrations #25 Mew,
       * Secret Rare, $62.22, the priciest card in the set. It rendered as a
       * `<button class="chase-card">` with no picture in it, sized by the 245x342
       * scans on either side, carrying `aria-label="Enlarge Mew"` and a lightbox
       * handler gated on `data-img`, which is empty. So the set's headline card
       * was a card-shaped hole that announced an action it could not perform, and
       * the TCGplayer link it does have was unreachable, because the only way to
       * that link is through the lightbox that never opens.
       *
       * Same split, same classes and the same argument as build-pokemon.mjs and
       * the imported guides: a card with a scan keeps the grid, a card without
       * one becomes a named row sized by its own text, and it says out loud that
       * there is no scan rather than leaving a gap that reads as a slow image.
       * The buy link becomes a real link on the row, which is the one thing this
       * card gained rather than lost.
       *
       * It fires on exactly one card across the 28 English guides today. It is
       * here so that the next one is not found by somebody wondering why a set's
       * best card is a blank rectangle.
       */
      const withScan = s.chase.filter((c) => c.image);
      const noScan = s.chase.filter((c) => !c.image);
      const psa = (c) => gradedPrice(s.id, c.number, c.name, s.name);
      return `
    ${/* EACH TILE IS A CELL NOW, 2 October 2026, holding the button and, when
          the channel pulled that card, a link to the rip. A link cannot live
          inside a button, and the flag on its own would announce a fact with
          no way to check it. The cell is the pop-up's group too: data-zg marks
          the grid, so Previous and Next walk these eight and no others.
          "WE PULLED IT" IS PINK BECAUSE IT GOES NOWHERE (the NEW and #1 HIT
          family); the link under the tile is teal because it does. The flag
          reads off hitBand()'s own tiles, so it cannot claim a card the "What
          we have hit" grid further down does not show. */ ""}${withScan.length ? `<div class="chase-grid" data-zg>
      ${withScan.map((c) => {
        const rips = pulled.get(cardNumKey(c.number)) || [];
        return `<div class="cc-cell${rips.length ? " is-pulled" : ""}"><button class="chase-card" type="button"${zoomData(s, c, pulled)}
        aria-label="Enlarge ${esc(c.name)}${c.comp ? `, ${esc(compName(c.comp))}` : ""}${rips.length ? ", which we pulled on camera" : ""}">
        ${rips.length ? `<span class="cc-flag" aria-hidden="true">We pulled it</span>` : ""}
        ${/* alt="" ON PURPOSE: the button above is aria-labelled "Enlarge <name>"
              and the .nm / .rr lines below print the name, rarity and number in
              full, so an alt here made the AX tree read the card out a second
              time inside a control that had already named it. Chrome does not
              treat button descendants as presentational, so it really was
              announced. `onerror` removes the node, so no broken image is ever
              left nameless. */ ""}${avifPicture(`<img src="${c.image}"${/\/low\.webp$/.test(c.image || "") && /\/high\.webp$/.test(c.imageLarge || "") ? ` srcset="${c.image} 245w, ${c.imageLarge} 600w" sizes="${CHASE_SIZES}"` : tpLadder(c.image, CHASE_SIZES)} alt="" loading="lazy" onerror="this.remove()"${imgDims(c.image)}>`)}
        <div class="nm">${esc(c.name)}</div>
        ${/* THE META LINE WRAPPED TO THREE LINES AT 390, 2 October 2026:
              "Special Illustration" / "Rare &bull;" / "121", because the mono
              letter-spacing let 20 characters to a line and the break fell
              before the bullet. The last word of the tier, the bullet and the
              number are now glued with no-break spaces, so it is two lines at
              worst ("Special Illustration" / "Rare &bull; 121/088"), and the
              number gained its printed total (numOf), which is what says a card
              is past the set. */ ""}<div class="rr">${(() => {
          /* A SUBSET CARD SAYS WHICH SUBSET in the slot the rarity takes,
             2 October 2026: "Shiny Vault &bull; SV107/SV122". The subset is
             the fact a reader needs to find the card in a binder, the rarity
             is in the pop-up, and both together ran to three lines at 390. */
          const r = esc(c.comp ? c.comp.label : rarityLabel(c.rarity) || "");
          const no = esc(numOf(s, c.number));
          const cut = r.lastIndexOf(" ");
          // A PLAIN SPACE BEFORE THE BULLET, NOT &nbsp; (6 October 2026): inside .nw it
          // still never breaks, and in a card too narrow for the run (the @container
          // rule beside .chase-card .nw) it is the one place the run may break.
          return r ? `${cut > 0 ? `${r.slice(0, cut)} ` : ""}<span class="nw">${cut > 0 ? r.slice(cut + 1) : r} &bull;&nbsp;${no}</span>` : no;
        })()}</div>
        <div class="pr">${moneyCompact(c.price)}</div>
        ${psa(c)
          ? `<div class="pr10">PSA 10 ${moneyCompact(psa(c))}${
              // longDate, not the raw ISO string the price file stores. Every other date
              // on this page is long form, including the "last updated" line directly
              // under this grid, so a bare 2026-08-12 here read as a different site.
              // ITS OWN LINE SINCE 2 October 2026: "PSA 10 $5,625 &bull; October 2,
              // 2026" broke mid-date at 768 once the grid went four across. The
              // figure and the read date are each one unbroken line now, and the
              // date says it is a read date rather than leaving that to the bullet.
              // WHO AND WHEN, 13 November 2026: "Pokemon Price Tracker, Aug 12, 2026",
              // the feed named beside its own figure rather than only in the note.
              psaCreditText(gradedResolve(s.id, c.number, c.name, s.name)) ? `<span class="pr10-d">${esc(psaCreditText(gradedResolve(s.id, c.number, c.name, s.name)))}</span>` : ""
            }</div>`
          : ""}
      </button>${(() => {
        /* ROW TWO OF THE CELL'S SUBGRID HOLDS ONE NODE, so the rip link and the
           species link share a wrapper when a tile has either. A cell with
           neither still emits nothing and is spaced as it always was. */
        const more = (rips.length ? ripLinks(rips, esc(c.name), { one: "cc-rip" }).replace("Watch the rip &rarr;", "Watch us pull it &rarr;") : "") + spMore(c.name);
        return more ? `<div class="cc-more">${more}</div>` : "";
      })()}</div>`;
      }).join("\n      ")}
    </div>` : ""}
    ${noScan.length ? `${withScan.length ? `<h3 class="flat-h">No scan for ${noScan.length === 1 ? "this one" : "these"}</h3>` : ""}
    <ul class="flat-list">
      ${noScan.map((c) => `<li class="flat-item">
        <b>${esc(c.name)}</b>${/* The same flag and link as a pictured tile, 2 October 2026. */ (pulled.get(cardNumKey(c.number)) || []).length ? ` <span class="cc-flag is-inline">We pulled it</span>` : ""}
        <span>${[c.comp ? c.comp.label : "", rarityLabel(c.rarity) || ""].filter((x, i, a) => x && a.indexOf(x) === i).map(esc).join(" &bull; ")} &bull; ${esc(numOf(s, c.number))}</span>
        <span class="flat-pr">${moneyCompact(c.price)}${psa(c) ? ` &bull; PSA 10 ${moneyCompact(psa(c))}` : ""}</span>${
          psa(c) && psaCreditText(gradedResolve(s.id, c.number, c.name, s.name)) ? `<span class="psa-src">PSA 10 from ${esc(psaCreditText(gradedResolve(s.id, c.number, c.name, s.name)))}</span>` : ""}
        ${/* "Check current price" names no card, and there can be several of
              these rows on one guide. It fires once in the whole tree today,
              on Celebrations' Mew 25, which is that set's own chase card, so
              the least useful accessible name on the page belongs to its most
              important row. */ ""}${c.url ? `<a href="${esc(affLink(c.url))}" rel="nofollow noopener" target="_blank"
          aria-label="Check the current price of ${esc(c.name)} ${esc(numOf(s, c.number))}, opens on ${linkHost(c.url)}">Check current price</a>` : ""}${
          (pulled.get(cardNumKey(c.number)) || []).length ? ripLinks(pulled.get(cardNumKey(c.number)), esc(c.name), { one: "cc-rip" }).replace("Watch the rip &rarr;", "Watch us pull it &rarr;") : ""}${spMore(c.name)}
      </li>`).join("\n      ")}
    </ul>
    <p class="mine-note">The card database has no scan for ${
      noScan.length === 1 ? `${esc(noScan[0].name)} ${esc(numOf(s, noScan[0].number))}` : `${noScan.length} of these`
    }, so ${noScan.length === 1 ? "it is" : "they are"} named and priced here rather than shown as an empty card.</p>` : ""}
    <p class="price-note">${(() => {
      /* WITH THE SUBSET IN THE EIGHT, 2 October 2026, the sentence says the
         eight came from two lists, and the read date becomes a span when the
         subset's day differs from the checklist's, so no figure in the grid
         is stamped with a day it was not read. */
      const sub = compOf(s.id);
      const inGrid = sub ? s.chase.filter((c) => c.comp).length : 0;
      const stamps = s.priceStamps || { pricesChecked: s.pricesAsOf || s.chasePricesAsOf };
      const span = inGrid ? readSpan([priceRead(stamps), sub.read]) : null;
      return `${esc(priceNote(stamps, span && /between/.test(span) ? { readPhrase: span } : {}))} ${
        sub
          ? `These are the eight priciest of the ${s.total} rows in the checklist further down and the ${sub.rows.length} in the ${esc(sub.rows[0].label)} list, sorted by price, so they agree with both by construction.${
              inGrid
                ? ` ${inGrid === s.chase.length ? `All ${inGrid} are ${esc(sub.rows[0].label)} cards` : `${inGrid === 1 ? "The one" : `The ${inGrid}`} labeled ${esc(sub.rows[0].label)} ${inGrid === 1 ? "is" : "are"} from that subset`}${
                    span && /between/.test(span) ? `, ${esc(readSpan([sub.read]))}` : ""}.`
                : ""
            }`
          : `These are the same eight rows the checklist further down prints, sorted by price, so the two agree by construction.`
      }`;
    })()}${/* "SORTED BY PRICE" IS ONLY REASSURING IF THE READER KNOWS WHAT WAS SORTED.
          On the three guides with a companion set these eight are the top of a
          checklist, not the top of a set, and the band above the grid has
          already said so. This is the one clause that keeps the sentence true
          where somebody has scrolled straight to the pictures. */ ""}${
      comp && !compOf(s.id) ? ` Sorted out of the ${s.total} on that checklist: ${esc(comp.fullName)} is a separate ${comp.cards} cards and none of them can be here, because this site holds no price for any of them.` : ""
    } Singles move fast, so treat them as a ballpark rather than a quote.${affOn ? ` ${esc(aff.tcgplayer.disclosure)}` : ""}</p>
    ${/* THE GRADED FIGURES GET THEIR OWN SENTENCE, BECAUSE THE ONE ABOVE IS NOT
          ABOUT THEM. It credits PriceCharting for an UNGRADED price, and a
          PSA 10 figure standing over it read as PriceCharting's too. The name
          and each date are read out of data/psa10.json, never typed here. */ ""}${(() => {
      const rows = gradedRows(s);
      if (!rows.length) return "";
      const one = rows.length === 1;
      const dated = rows.some((c) => gradedAsOf(s.id, c.number, c.name, s.name));
      // THE POSSESSIVE HAD TO GO WHEN THE COLUMN GAINED A SECOND FEED. It read
      // "are NAME's graded sales data", which turns into "are a separate graded
      // sales feed's graded sales data" the moment two feeds are credited, a
      // sentence that says the same three words twice. "graded sales data from
      // NAME" carries one name or two without changing shape.
      return `<p class="price-note">The PSA 10 ${one ? "figure is" : "figures are"} graded sales data from ${esc(gradedWho(s, rows))}, a different measurement from the guide values above and read separately, so the two are not one reading.${
        dated ? ` The date printed beside a graded figure is the day it was read.` : ""
      } A PSA 10 is a card somebody has paid to have graded and sealed at the top grade, so it is not what the same card is worth loose in your hand.</p>`;
    })()}
    `;
    })() : `
    <div class="no-prices">
      ${/* "further down", not "above": this band moved to the top of the page and
            the rarity breakdown it points at is now below it. A section that
            tells a reader to look the wrong way is worse than one that says
            nothing, and this one is only ever seen on a set we have no prices
            for, which is exactly when somebody is hunting for the rest. */ ""}
      <strong>No prices yet.</strong> ${esc(s.name)} is recent enough that pricing data has not landed in the card database. The card list and rarity counts further down this page are accurate; the values will fill in as the market settles.
    </div>`}
  </div>
</section>`),

    setValue(s) ? tag("value", null, (cls) => valueBand(s, cls)) : null,

    (() => {
      // A COUNT, THE WAYS IN, AND ONE THING TO PRESS PLAY ON. Redesigned
      // 20 August 2026 on the owner's own note, looking at this section on Pitch
      // Black: "right now its just a list of text, looks pretty big and boring,
      // maybe there is a simpler way we can show how many packs / videos we
      // ripped, just by showing a number and linking to the playlist page".
      //
      // WHAT IT USED TO BE AND WHY HE WAS RIGHT. Twelve tiles, each a label and
      // a date, of which the newest twelve on a 23 rip set were "Pitch Black
      // Pack - Pack 9", "Pitch Black ETB 1 - Pack 8", "Pitch Black Pack - Pack
      // 8" and so on down. Every row on the page differed from its neighbour in
      // one digit. That is 1,077px at 390, the tallest thing on the guide that
      // is not the checklist, spent on twelve near identical strings. MEASURED
      // AFTERWARDS: 465px on Pitch Black, so 612px and roughly two thirds of a
      // phone screen came back, on 22 guides.
      //
      // THE TWO FACTS IN IT THAT ARE WORTH A READER'S TIME ARE THE COUNT AND
      // THE ROUTE, and the twelve labels were neither.
      //
      // THE COUNT WAS ALREADY ON THE PAGE, TWICE. The Quick facts band prints
      // it as a stat tile linking to /videos.html?set=<id>, and the "See it
      // opened" band near the foot prints it again in a sentence over the pack
      // art with a button to the same url. So a third recital of "23 videos"
      // above twelve rows was the section's whole content, and the thing this
      // page genuinely could not say anywhere was HOW THE SET GOT OPENED: that
      // there are three Pitch Black runs, that the ETB marathon is two videos
      // and 41 seconds, that the Chaos Rising ETB series is 21 videos and 7:36.
      // The runtime is the reason to press play; a bare count is not, on a
      // channel of Shorts where 21 videos is under eight minutes.
      //
      // ZERO, ONE AND SEVERAL ALL HAD TO WORK, and 16 of the 28 English sets
      // have no run at all. A set with runs shows them. A set with rips but no
      // run shows its NEWEST rip, so there is always one thing to play rather
      // than a number and a link, which would be thin. A set with no rips at
      // all still returns null and renders no section, exactly as before: the
      // Quick facts tile already says "None yet" on those six guides, which is
      // the deliberate empty state, and returning null here also leaves the
      // band tone alternation on those pages untouched.
      const all = ripsList.get(s.id) || [];
      if (!all.length) return null;
      const newest = all[0];
      const runs = runsBySet.get(s.id) || [];
      const nRuns = ["", "One", "Two", "Three", "Four", "Five", "Six"][runs.length] || String(runs.length);
      // The logo the hero on this same page already loaded, so the fallback
      // costs a phone nothing it has not already paid for. Only reached by the
      // one playlist in the tree with no product photograph.
      const fallbackImg = hasLogo(s.id)
        ? `<img class="rr-img rr-fall" src="/assets/logos/${esc(s.id)}-pokemon-tcg-set-logo-sm.webp" width="60" height="45" loading="lazy" decoding="async" alt="">`
        : `<span class="rr-img rr-fall" aria-hidden="true"></span>`;
      const rows = runs.length
        ? runs
            .map(
              (r) => `      <li><a class="runrow" href="/${esc(r.path)}">
        ${
          r.img
            ? `<img class="rr-img" src="${esc(r.img)}" width="60" height="45" loading="lazy" decoding="async" alt="${esc(r.alt)}">`
            : fallbackImg
        }
        <span class="rr-x"><span class="rr-t">${esc(runTitle(r.title, s.name))}</span><span class="rr-m">${r.n} video${
                r.n === 1 ? "" : "s"
              }${r.timed ? ` &bull; ${clockMS(r.sec)}` : ""}</span></span>
      </a></li>`,
            )
            .join("\n")
        : `      <li><a class="runrow" href="/${esc(newest.path)}">
        <span class="rr-x"><span class="rr-k">Newest rip</span><span class="rr-t">${esc(
          newest.label || newest.siteTitle || newest.title,
        )}</span><span class="rr-m">${esc(shortDate(newest.published))}${
            newest.duration ? ` &bull; ${clockMS(newest.duration)}` : ""
          }</span></span>
      </a></li>`;
      return tag("rips", "Our rips", (cls) => `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>On the channel</p>
    <h2>Every ${esc(s.name)} <span class="hl">rip</span></h2>
    <a class="ripcount" href="/videos.html?set=${esc(s.id)}">
      <b>${all.length}</b>
      <span class="rc-t">rip${all.length === 1 ? "" : "s"} of ${esc(s.name)} <i>on the channel&nbsp;&rarr;</i><small>newest ${esc(shortDate(newest.published))}</small></span>
    </a>
    ${/* THE LINE ABOVE THE ROWS EARNS ITS PLACE BY SAYING WHERE THEY PLAY.
          "Three runs" alone would be a caption for something the reader can
          already count. What a reader does not know, and what these pages spent
          months not saying, is that a run plays on this site rather than on
          YouTube, which is the one thing our playlist page does that YouTube's
          does not. Kept to one line at 390 on all 22 guides.
          THE ONE RIP CASE GETS ITS OWN WORDING because "the most recent one"
          promises a second one. Six guides are at one or two rips. */ ""}<p class="run-h">${
      runs.length > 1
        ? `${nRuns} runs of this set, each one plays here in order`
        : runs.length === 1
          ? "One run of this set, and it plays here in order"
          : all.length === 1
            ? "The only one, and it plays here"
            : "The most recent one, and it plays here"
    }</p>
    <ul class="runrows">
${rows}
    </ul>
    ${/* THE REASON TO SUBSCRIBE, WHERE THE READER HAS JUST SEEN THE RIPS, 11
          November 2026 (shared/channel-pitch.mjs). A guide had no Subscribe
          in its body and the only pitch for the channel was in the footer.
          "STILL OPENING" IS CHECKED, NOT ASSUMED: it is only said of a set
          whose newest rip is 30 days old or less. An older set gets the
          footer's claim, a pack every day, which is true whatever we open
          next. This whole band is absent on a set with no rips, so the pitch
          is too. */ ""}${channelPitch(
      (daysSince(newest.published) ?? 999) <= 30
        ? `We are still opening ${esc(s.name)}. Subscribe so you catch the next pack.`
        : `${PITCH_DAILY} Subscribe so you catch the next one.`,
    )}
  </div>
</section>`);
    })(),

    hit ? tag("hits", "Our hits", hit.render) : null,

    (() => {
      // HOW MUCH SEALED PRODUCT THIS SET HAS COST US. Sits directly under
      // "pulled on camera", because the two are the same thought in the two
      // directions a reader cares about: what came out, and what went in.
      //
      // IT IS NOT A FIFTH WAY OF SAYING "we have 21 videos". "See it opened"
      // further down counts VIDEOS and the rip list above counts videos again;
      // this counts BOXES, and on Chaos Rising those are 21 and 3. That is the
      // whole reason the block earns its place: nothing else on the page can
      // tell you how many ETBs a set has taken.
      //
      // NO RATE, NO AVERAGE, NO PACKS PER HIT. This block sits two sections
      // under a grid of the cards we pulled, which makes "3 ETBs" and "6 hits"
      // one division away from a pull rate the site does not have and never
      // states. So it counts product and stops. See "Never state pull rates" in
      // CLAUDE.md and the same refusal on /luck.html.
      //
      // A SET WITH NOTHING RECORDED RENDERS NOTHING. 27 of the 28 English
      // guides are in that state today and the section is simply absent from
      // them, which is the same rule the pulled-on-camera band above and the
      // set notes below already follow.
      const rows = openedRows(s.id);
      if (!rows.length) return null;
      // A BAND THAT SAYS "1 SINGLE PACK" SAYS LESS THAN ITS OWN HEADING.
      //
      // Measured on the first build: 19 of 28 guides rendered the section and
      // 17 of those held one tile reading 1 or 2 loose packs, because a single
      // pack needs no box number and every set with one rip has one. A section
      // label, a heading, a lede and a source note, to print a 1. That is the
      // "five ways of saying one thing" failure this file's own band ordering
      // comment is about.
      //
      // So the floor is two rules, both about whether the block is saying
      // anything the page does not already say, and neither is a magic number:
      //
      //   - one product opened once is less than its own heading
      //   - a single row equal to the set's own rip count is the VIDEO COUNT in
      //     other words, and that number is already in the facts row at the top
      //     of the page, in "See it opened" and in the rip list. Four guides
      //     were doing exactly this: Pokemon GO 12 packs against 12 rips,
      //     Rebel Clash, Shining Fates and Temporal Forces 2 against 2.
      //
      // Both rules are switched off by a box number, because a numbered box is
      // the one fact here that exists nowhere else on the site, and both heal
      // themselves: the day a Pokemon GO ETB is logged the block comes back
      // with something to say.
      if (
        rows.length === 1 &&
        rows[0].counted !== "boxes" &&
        (rows[0].n === 1 || rows[0].n === (ripsBySet[s.id] || 0))
      ) {
        return null;
      }
      // Every plural on this block, derived from the label rather than kept in
      // a list. "Collection Box" needs "es" and "Blister" needs "s", and a
      // hand-written table of eighteen plurals is one more thing to go stale
      // the day a product is added to shared/taxonomy.mjs.
      const plural = (word, n) =>
        n === 1 ? word : /(s|x|z|ch|sh)$/i.test(word) ? `${word}es` : `${word}s`;
      const anyBoxes = rows.some((r) => r.counted === "boxes");
      const anyPacks = rows.some((r) => r.counted === "packs");
      return tag("opened", null, (cls) => `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>Out of our own pocket</p>
    <h2>What we have <span class="hl">opened</span> of this set</h2>
    <p class="lede w38">Sealed product we have been through, counted from the rip log rather than from the video count. A box counts once however many videos it took to get through it.</p>
    <div class="facts opened">
      ${rows
        .map(
          (r) => `<div class="fact"><div class="n">${r.n}</div><div class="l">${esc(
            plural(labelFor("products", r.prod), r.n)
          )}</div></div>`
        )
        .join("\n      ")}
    </div>
    <p class="price-note">${
      anyBoxes
        ? "The box count is the highest number we wrote against a box in the log, so one marked as our third counts as three whether or not the first two were filmed. "
        : ""
    }${anyPacks ? "Loose packs are counted one per opening. " : ""}Anything we have not written a number against is not counted here, so these are a floor rather than a total.</p>
  </div>
</section>`);
    })(),

    // PINNED to the sky gradient, and the tone of everything else is worked out
    // by alternating outward from here. Alternating outward from a fixed point
    // can never produce two neighbours the same; alternating from the top and
    // then forcing one section into place can.
    { pin: true, id: "facts", chip: "Set 101", html: (cls) => `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>Quick facts</p>
    ${/* A QUESTION A SEARCHER ASKS, ANSWERED BY THE LIST UNDER IT, 2 October
          2026. "<set> 101" was the site's phrase; the release date and the size
          are the first two facts below, so the heading asks for exactly those.
          The chip that lands here still says "Set 101". */ ""}<h2>When did ${esc(s.name)} come out, and <span class="hl">how big</span> is it?</h2>
    <ul class="facts-list">
      ${derivedFacts(s).map((f) => `<li>${f}</li>`).join("\n      ")}
      ${(s.notes?.funFacts || []).map((f) => `<li>${esc(f)}</li>`).join("\n      ")}
    </ul>${/* The chase-card fact prints a PSA 10 figure, and this band is a long
              way from the sourcing sentence under the chase grid. A graded
              number has to carry its feed and its date wherever it lands, so
              the one bullet that quotes one gets its own line. Both values are
              read from data/psa10.json rather than written in prose. */ ""}${(() => {
      const top = s.chase?.[0];
      if (!top || !gradedPrice(s.id, top.number, top.name, s.name)) return "";
      const read = gradedAsOf(s.id, top.number, top.name, s.name);
      return `
    <p class="price-note">That PSA 10 figure is graded sales data from ${esc(gradedWho(s, [top]))}${
      read ? `, read ${esc(longDate(read) || read)}` : ""
    }. ${/* "A DIFFERENT FEED" WAS RIGHT WHILE THE GRADED COLUMN WAS
              pokemonpricetracker's AND IS NOT NOW. Both halves of this sentence
              name pricecharting.com on most guides since 21 August 2026, and
              telling a reader they are different companies when they are the
              same one is worse than saying nothing. The true difference is what
              is being measured and when it was read, which is what the sentence
              was always for. Same correction in build-proto.mjs and
              build-wanted.mjs. */ ""}The raw figure beside it is the ${esc(s.priceStamps?.priceSource || "TCGplayer market price")} for an ungraded copy, which is a different measurement${
      /* AND ONLY A DIFFERENT DAY WHEN IT REALLY IS ONE. This said "read on a
         different day" unconditionally, and it stopped being true the moment
         the nightly refresh started moving the raw prices: 23 of the 28 English
         guides now read both figures on the SAME day and said otherwise in the
         same paragraph that had just printed one date twice. The measurement
         difference is the real point and stands on its own; the day is only
         worth claiming when the two dates differ. */
      (() => {
        const rawRead = (top.comp && top.comp.read) || priceRead(s.priceStamps || {}) || s.pricesAsOf || null;
        return read && rawRead && String(read).slice(0, 10) !== String(rawRead).slice(0, 10)
          ? " read on a different day" : "";
      })()
    }.</p>`;
    })()}
  </div>
</section>` },

    tag("rarity", "Rarity", (cls) => `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>What is actually rare</p>
    ${/* "SECRET RARES" IS WHAT GETS SEARCHED, 2 October 2026, so it is in the
          heading wherever the set has one in either sense: a card numbered past
          the printed set, or a tier actually called Secret Rare. The one
          sentence under it says which sense, from the checklist. */ ""}<h2>${
      secretLine(s).has ? `${esc(s.name)} <span class="hl">secret rares</span> and rarity breakdown` : `${esc(s.name)} <span class="hl">rarity</span> breakdown`
    }</h2>
    ${secretLine(s).html}
    ${ordered.length ? `${rarPr.size ? `<p class="lede w42">How many cards sit at each rarity, and what those
      cards are worth. <b>Mid</b> is the middle card at that rarity: half of them cost more than that and half cost
      less, which is a far better guide to what you will actually see than the one famous card at the top.</p>` : ""}
    ${/* data-zg: the tier pictures are one pop-up group, so Previous and
          Next walk the ladder's cards in ladder order (2 October 2026). */ ""}<div class="rarity-list" data-figure="chart" data-zg="rarity">
      ${ordered.map(([r, n]) => {
        const key = rarityLabel(r) || r;
        const pr = rarPr.get(key);
        // THE CHASE TAG, 2 October 2026. These rows were marked by a teal bar
        // gradient alone, which the checklist's note called "gold" and which no
        // reader could name. The tag is a word, pink because it is a mark that
        // goes nowhere, and it is the thing the 101 band and the checklist note
        // now point at.
        // THE TIER'S DEAREST CARD, BESIDE ITS BAR, 2 October 2026: the 30th's
        // .t30-rar tiles brought over, which the owner likes, without giving up
        // this ladder's mid and top figures, which say more than the 30th's
        // bare counts. See rarityPic() for which card, and for the worded
        // fallback where there is no scan to show.
        const pic = rarityPic(s, key, pulled);
        return `<div class="rar${CHASE.has(key) ? " chase" : ""} has-pic${pr ? "" : " no-pr"}">
        ${pic}
        <span class="rar-name">${BOOKLET_MARK[key] ? rarityMark(BOOKLET_MARK[key]) : ""}${esc(key)}${CHASE.has(key) ? ` <b class="ch-tag">Chase</b>` : ""}</span>
        <span class="rar-n">${n}</span>
        ${pr
          ? `<span class="rar-pr">${
              n === 1
                ? `<b>${moneyExact(pr.top)}</b>`
                : `Mid <b>${moneyExact(pr.mid)}</b> &bull; top <b>${moneyExact(pr.top)}</b>`
            }</span>`
          : ""}
        <span class="rar-bar"><i style="width:${Math.max(4, Math.round((n / maxN) * 100))}%"></i></span>
      </div>`;
      }).join("\n      ")}
    </div>${ordered.some(([r]) => BOOKLET_MARK[rarityLabel(r) || r]) ? `
    <p class="price-note">The stars beside a tier are the ones printed on the card, redrawn from the key in the
      booklet that ships inside a modern set. The color carries as much of the meaning as the count: two silver
      stars is Ultra Rare and two black stars is Double Rare. Tiers with no stars are not on that page, so this
      site does not draw one for them. <a href="/rarity.html">The whole rarity key</a>.</p>` : ""}${rarPr.size ? `
    <p class="price-note">Prices worked out from the ${esc(s.name)} checklist below, read ${esc(
      /* priceRead(), not .checked: the checklist is re-read nightly for its CARDS
         and the money has its own stamp, pricesChecked. This line said the
         prices were read on the checklist's date, a day to three days early. */
      longDate(priceRead(checklists[s.id])) || priceRead(checklists[s.id]) || ""
    )}. A rarity only gets a figure where every card at that rarity has a price and the checklist agrees with the set's
      own count, so a few tiers show a count and no money rather than a number covering a different set of cards than
      the one beside it.</p>` : ""}` : `<p class="lede">Card list not available for this set yet.</p>`}
  </div>
</section>`),

    checklists[s.id]?.cards?.length ? tag("checklist", "Card list", (cls) => checklistBand(s, cls, pulled)) : null,
    // Right under the checklist, so the two card lists sit together; the chip
    // names the subset, which is the word a reader came looking for.
    compListOf(s.id) ? tag("subset", compListOf(s.id).rows[0].label, (cls) => subsetBand(s, cls, pulled)) : null,
    (() => {
      // EVERY POKEMON IN THE SET, A TO Z, EACH A LINK TO ITS OWN PAGE, 11
      // November 2026. The card list above is up to 245 rows whose names are
      // not links (see speciesLink at the top of this file for why not), so
      // this is where a crawler, and a reader who came for one Pokemon, gets
      // from the set to every card that Pokemon has. One link per species,
      // however many printings the set gives it, drawn from the same rows the
      // card list, the subset list and the chase grid print.
      //
      // COLLAPSED, like both card lists: 151 names at 44px a row is a long
      // scroll, and the links are in the document either way. The pop-up
      // reads its "All <name> cards" label off these anchors, so the class
      // and the href shape here are that script's contract.
      //
      // A Trainer, an Energy and a species whose page is noindex are left
      // out, so the count in the summary is the count of links, and the lede
      // does not call it the number of Pokemon in the set.
      const seen = new Map();
      for (const c of checklists[s.id]?.cards || []) {
        const sp = c.cat && c.cat !== "Pokemon" ? null : speciesLink(c.name);
        if (sp) seen.set(sp.slug, sp);
      }
      for (const c of [...(compListOf(s.id)?.rows || []), ...(s.chase || [])]) {
        const sp = speciesLink(c.name);
        if (sp) seen.set(sp.slug, sp);
      }
      const list = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));
      if (!list.length) return null;
      return tag("species", null, (cls) => `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>By Pokemon</p>
    <h2>Every Pokemon in <span class="hl">${esc(s.name)}</span></h2>
    <p class="lede">Collecting one Pokemon rather than one set? Each name goes to every card we could find for
      that Pokemon, across every set.</p>
    <details class="ig-list sp-det">
      <summary><span class="cl-show">Show ${list.length === 1 ? "the 1 Pokemon" : `all ${list.length} Pokemon`}</span><span class="cl-hide">Hide the list</span></summary>
      <ul class="sp-list">
        ${list.map((sp) => `<li><a href="${sp.href}">${esc(sp.name)}</a></li>`).join("\n        ")}
      </ul>
    </details>
  </div>
</section>`);
    })(),
    intlSets[s.id]?.sources?.length ? tag("languages", null, (cls) => intlBand(s, cls)) : null,
    productsBySet[s.id]?.products?.length ? tag("products", "Sealed prices", (cls) => productBand(s, cls)) : null,

    rips ? tag("watch", null, (cls) => `<section class="${cls}">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>See it opened</p>
    <h2>We ripped <span class="hl">${rips}</span> of these</h2>
    <div class="set-watch">
      <div class="packshot pack pack--${packClass(s.id)}"><span class="pack-face pack-l"><span class="pack-art"${packTile(s.id)}></span></span></div>
      <div>
        <p class="lede">Want to see what actually comes out of ${esc(s.name)} instead of reading about it? Every ${esc(s.name)} rip on the channel is one tap away.</p>
        ${/* ONE SENTENCE, AND IT DELIBERATELY DOES NOT NAME THIS SET.
              The obvious line to write here is "the codes from these packs give
              you digital packs of ${s.name}". It was not written, and the reason
              is in data/tcg-live.json: the code gives a pack of the same
              expansion, but nothing official says every expansion is still in
              the game, and `expiry.twoRealLimits` records "Live has removed old
              content before. Not verified, so do not assert it." These guides
              cover sets back to 2020, so a promise per set would be a claim
              about a back catalogue nobody has published. The general sentence
              is true of every set page and needs no such claim. */ ""}
        <p style="margin-top:12px;font-size:var(--t-sm);line-height:1.55">There is one more card in each of
          those packs and it is not a Pokemon card: <a href="/tcg-live.html">what the code card actually gets
          you</a>.</p>
        <div class="btn-row" style="margin-top:16px">
          <a class="btn btn-yt" href="/videos.html?set=${s.id}">Watch the ${esc(label)} rips</a>
        </div>
      </div>
    </div>
  </div>
</section>`) : null,

    tag("more-sets", null, (cls) => `<section class="${cls}">
  <div class="wrap">
    <h2>Other <span class="hl">sets</span></h2>
    <div class="set-index">
      ${sets.filter((o) => o.id !== s.id).slice(0, 6).map((o) => `<a class="set-card" href="/sets/${o.id}.html">
        ${setCardLogo(o.id, "")}
        <span><span class="ttl">${esc(o.name)}</span><br><span class="meta">${o.total ?? "?"} cards</span></span>
      </a>`).join("\n      ")}
    </div>
    <div style="text-align:center;margin-top:22px"><a class="btn btn-ghost" href="/sets/">Every set &rarr;</a></div>
  </div>
</section>`),
  ].filter(Boolean);

  const pin = bands.findIndex((b) => b.pin);
  if (pin === -1) throw new Error(`setPage(${s.id}): no pinned band, so the section tones have nothing to alternate from.`);
  const body = bands
    .map((b, i) => {
      const isBand = Math.abs(i - pin) % 2 === 0;
      const cls = b.pin ? "band-sky tight" : isBand ? "band tight" : "tight";
      const html = (b.pin ? b.html : b)(cls);
      // EVERY BAND OPENS WITH <section class=, so the id goes in there rather
      // than through twelve template edits. A band that ever opens with
      // anything else fails here instead of shipping a chip that goes nowhere.
      if (!b.id) return html;
      if (!html.startsWith("<section ")) throw new Error(`setPage(${s.id}): band "${b.id}" does not open with <section, so it cannot take its id.`);
      return html.replace(/^<section /, `<section id="${b.id}" `);
    })
    .join("\n\n");
  // THE "On this page" CHIPS, 2 October 2026, the 30th Celebration page's
  // .t30-jump brought over (build-30th.mjs). One chip per band that exists on
  // THIS guide and was given a label, in page order, so a guide with no rips
  // has no "Our rips" chip pointing at nothing.
  const chips = bands.filter((b) => b.id && b.chip);

  // THE NO-SCAN PANEL'S RULES RIDE WITH THE PANEL. Eight of the 28 guides emit
  // one today, so they are gated rather than added to PAGE_CSS: that block is
  // render-blocking on every guide and 20 of them have nothing for it to style.
  // Read off the drawn body rather than recomputed, so this cannot drift out of
  // step with the condition inside the tile.
  const css = body.includes("noscan") ? `${PAGE_CSS}\n${NOSCAN_CSS}` : PAGE_CSS;
  // The card list's per-tier filter rules ride with the page that draws those
  // chips, 2 October 2026; see checklistCSS().
  const clCss = checklistCSS(s);
  return head({ title: setTitle(s.name, { chase: Boolean(s.chase?.length) }), desc, canonical: url, image: `${SITE}/assets/${ogCards.has(s.id) ? `og-${s.id}` : "og-image"}.jpg?v=2`, ld, css: clCss ? `${css}\n${clCss}` : css }) + `
<header class="set-hero">
  <div class="wrap${fan ? " sh-has-fan" : ""}">
    <div class="sh-text">
    <span class="kicker">Pokemon TCG &bull; Card Pokedex</span>
    ${heroLogo(s.id)}
    ${/* THE H1 SAYS WHAT A SEARCHER TYPES, 2 October 2026: "<set> card list"
          is the query these pages answer, and a bare set name told a results
          page nothing the logo above it had not. The set name stays the big
          line; the descriptor is a smaller second line of the SAME heading, so
          the h1's text is the whole phrase while the hero still reads as the
          set. No .hl: the line is neutral like every heading here, and the set
          name is already the loudest thing in the first screen. */ ""}<h1>${esc(s.name)} <span class="sh-h1s">card list and set guide</span></h1>
    ${/* THIS SENTENCE WAS THE SAME ON ALL 28 ENGLISH GUIDES WITH THE NAME
          SWAPPED, and at 390x844 it held 231px of the only screen most readers
          see: hero logo, set name, and four lines that told a stranger nothing
          they could not read off the h1 above it. A sentence that says nothing
          costs 28 times.

          WHAT IT SAYS NOW IS THE ONE THING THAT DIFFERS PER SET: the year, the
          size, and the name of the card at the top of the money. Somebody who
          has just pulled something wants to know whether it is the card, and
          somebody comparing two guides now learns something different from
          each. NO DOLLAR FIGURE GOES IN HERE deliberately: the first sourcing
          sentence on the page is under the chase grid, 1,178px down, and a
          price above it would be a number with no source in reach. The name is
          not a number.

          s.chase has already been rebuilt from the checklist and sorted by
          price further up this file, which is why chase[0] can be trusted here
          when CLAUDE.md says it cannot be trusted out of sets.json.

          ANSWER FIRST, AND NOW WITH THE FIGURE, 2 October 2026. A searcher
          asking "when did it come out, how many cards, what is the best card
          worth" got the year, a count and a name, and had to scroll for the
          rest. The first sentence now carries the release date and the count
          (printed plus numbered past, the two figures the fact tiles print),
          and the second names the most valuable card WITH its price. The ban
          above was on a number with no source in reach, so the rule is met
          rather than dropped: the SAME sentence names pricecharting.com and the
          day it was read, off the checklist file's own stamps (priceRead), and
          the figure is moneyCompact of the same chase[0] the grid, the meta
          description and the /sets/ index print, so all four agree. */ ""}<p class="lede w34">${(() => {
      const doc = checklists[s.id] || {};
      const future = s.released && (daysSince(s.released) ?? 0) < 0;
      const when = longDate(s.released);
      // "124 cards: 88 in the printed set and 36 numbered past it". The second
      // half only where there is one; Celebrations' 25 of 25 has nothing past
      // its printed count, and its Secret Rare is explained in the rarity band.
      const count = s.total
        ? `${s.total} cards${s.printedTotal && s.secretCount > 0 ? `: ${s.printedTotal} in the printed set and ${s.secretCount} numbered past it` : ""}`
        : "";
      // The companion clause survives unchanged in what it says: on three
      // guides the count is a checklist's rather than a set's, and the lede's
      // job is to stop a reader believing it is the whole story.
      const sub = compOf(s.id);
      const plus = sub
        ? `, plus the ${comp.cards} card ${esc(sub.rows[0].label)}, filed as a set of its own`
        : comp ? `, plus ${compClause(comp)}` : "";
      const first = when && count
        ? `${esc(s.name)} ${future ? "comes out" : "came out"} ${esc(when)} with ${count}${plus}.`
        : when ? `${esc(s.name)} ${future ? "comes out" : "came out"} ${esc(when)}.`
        : count ? `${esc(s.name)} has ${count}${plus}.`
        : "";
      // A subset card's figure was read with its subset, so it carries that day.
      const read = top?.comp ? longDate(top.comp.read) || top.comp.read : longDate(priceRead(doc)) || priceRead(doc);
      const src = (top?.comp ? top.comp.source : doc.priceSource) || "TCGplayer market price";
      const second = top && typeof top.price === "number" && read
        ? sub
          ? `Its most valuable card is ${esc(top.name)}${top.comp ? `, ${esc(compName(top.comp))}` : ""}: ${moneyCompact(top.price)} for an ungraded copy at ${esc(src)}, read ${esc(read)}.`
          : comp
          ? `The most valuable of those ${s.total} is ${esc(top.name)}: ${moneyCompact(top.price)} for an ungraded copy at ${esc(src)}, read ${esc(read)}. ${esc(comp.name[0].toUpperCase() + comp.name.slice(1))} is not priced here.`
          : `Its most valuable card is ${esc(top.name)}: ${moneyCompact(top.price)} for an ungraded copy at ${esc(src)}, read ${esc(read)}.`
        : top
          ? `Its most valuable card is ${esc(top.name)}.`
          : `Prices have not landed for it yet, so the card list and the rarity counts come first.`;
      return [first, second].filter(Boolean).join(" ");
    })()}</p>
    ${/* ON THIS PAGE, 2 October 2026: the 30th Celebration page's .t30-jump,
          which the owner likes, brought to every English guide. Routes, so
          teal per the accent rule; not sticky, for the reason the 30th gives
          (a pinned bar costs a phone a slice of every screen). Built from the
          bands this guide actually has, in page order, so it never offers a
          section that is not there. Each band's id is set in setPage's band
          loop, and ui.css's [id] and :focus scroll-margin rules land the
          heading under the sticky bar. */ ""}<nav class="sh-jump" aria-label="On this page">${chips
      .map((b) => `<a href="#${b.id}">${esc(b.chip)}</a>`)
      .join("")}</nav>
    </div>
${fan}
  </div>
</header>

<section class="tight">
  <div class="wrap">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/sets/">Set guides</a> / ${esc(s.name)}</nav>

    <div class="facts">
      <div class="fact"><div class="n">${s.total ?? "?"}</div><div class="l">Cards total</div></div>
      <div class="fact"><div class="n">${s.printedTotal ?? "?"}</div><div class="l">In the printed set</div></div>
      ${/* THE TILE SAID "Secret rares" AND IT HAS NEVER COUNTED THEM.
            sync-sets.mjs computes secretCount as total minus printedTotal, so
            what it holds is "cards numbered past the printed checklist". On 27
            of the 28 guides nobody notices. On Celebrations the tile read
            "0 Secret rares" eight lines above a rarity ladder reading
            "Secret Rare 1 $61.30", and above a chase line naming Mew (Secret
            Rare) at $61.30: the set's 25th card really is a Secret Rare and it
            really is numbered 25 of 25, which is the one case where the two
            questions give different answers.

            THE NUMBER WAS RIGHT AND THE LABEL WAS THE LIE, so the label moved.
            Counting the rarity ladder instead would have been much worse: the
            22 Scarlet & Violet guides have ZERO cards whose rarity is spelled
            "Secret Rare" (theirs are Illustration, Special Illustration and
            Hyper Rare) while carrying 31 to 154 cards numbered past the
            printed total, so Pitch Black would have gone from 36 to 0.

            "Numbered past the set" is not invented here: build-intl-pages.mjs
            has printed exactly that on the imported guides since they were
            built, off a secretCount of its own. This is the English half
            catching up with it.

            plural() goes with it. It was here for the stat-tile plural bug, and
            the new label has no plural to get wrong. */ ""}<div class="fact"><div class="n">${
        s.secretCount ?? "?"
      }</div><div class="l">Numbered past the set</div></div>
      ${rips
        ? `<a class="fact fact-link" href="/videos.html?set=${s.id}"><div class="n">${rips}</div><div class="l">Rip${rips === 1 ? "" : "s"} on this channel <span aria-hidden="true">&rarr;</span></div></a>`
        : `${/* A BARE HYPHEN IN THE BIG NUMBER SLOT READS AS MISSING DATA, NOT
                 AS ZERO, and it is the only tile on the page that is not a
                 fact. Eight guides wear it. "None yet" says the true thing,
                 which is that we have not opened this set on camera, and it
                 takes the release tile's own font-size override because it is a
                 word in a slot sized for two digits. */ ""}<div class="fact"><div class="n" style="font-size:1.15rem">None yet</div><div class="l">Rips on this channel</div></div>`}
      ${(() => {
  // THESE TWO USED TO BE A SECOND .facts GRID OF THEIR OWN, and a grid of one
  // tile is the one case the orphan rules cannot help. Above 700
  // `.fact:last-child:nth-child(4n + 1)` spans a lone tile across the row,
  // which is right when it is the last tile of a full strip and wrong when it
  // is the ONLY tile: on /sets/151.html it made "$29.58" sit in a 1,232px bar
  // at a 1,280px viewport, under a row of four 298px tiles. Measured at five
  // widths; the bar appeared at every one of them from 768 up.
  //
  // IN THE SAME GRID THEY ARE ORDINARY TILES. The price becomes the fifth
  // child, which lands it on `.fact:nth-child(4n + 1):nth-last-child(2)` --
  // the row-of-two rule -- so it and the release date each take half the row.
  // Below 700 nothing changes: the orphan rules live in a min-width query, and
  // the tile was already a plain half-width cell there.
  //
  // BEFORE THE WIDE TILE, NOT AFTER, so the release date stays last. It is the
  // one tile written to end the strip, and both orphan rules are anchored to
  // where a tile falls in the order.
  const live = (productsBySet[s.id]?.products || []).find((p) => p.kind === "Single Pack");
  const packPrice = s.notes?.packPrice || (typeof live?.market === "number" ? moneyExact(live.market) : null);
  // The two are different claims and the label says which. "Typical" is a
  // person who has stood in a shop; "market price" is TCGplayer.
  //
  // The source and the date are NOT repeated here. This page already carries
  // "Prices are TCGplayer market and lowest-listing prices, read on <date>"
  // under the products band, and spelling it out again in a fact tile ran the
  // label to three lines on a phone for information the reader already has.
  const packFrom = s.notes?.packPrice ? "Single pack, typical" : "Single pack, market price";
  return `${s.notes?.inPrint ? `<div class="fact"><div class="n" style="font-size:1.1rem">${esc(s.notes.inPrint)}</div><div class="l">Still in print?</div></div>\n      ` : ""}${packPrice ? `<div class="fact"><div class="n">${esc(packPrice)}</div><div class="l">${esc(packFrom)}</div></div>\n      ` : ""}`;
})()}
      <div class="fact wide"><div class="n" style="font-size:1.15rem">${longDate(s.released) || "Unknown"}</div><div class="l">Release date${s.released ? ` &bull; ${yearsSince(s.released)}` : ""}</div></div>
    </div>${/* DIRECTLY UNDER THE COUNT IT CORRECTS, AND ABOVE THE CHASE GRID.
          The "Cards total" tile two lines up is the number a reader takes away,
          and on three guides it is the size of a checklist rather than of a
          set. Below the chase grid is after the damage, and inside Quick facts
          is where this already lived and was missed.
          THE NEWLINE IS INSIDE THE TERNARY. Written the obvious way, with the
          interpolation on its own indented line, the 25 guides with no
          companion each gained a line of trailing spaces. */ ""}${
      comp ? `\n    ${compBand(s, comp)}` : ""}

${symbolFor(s) ? `
    <div class="setsym">
      ${symbolFor(s)}
      <p>That is the ${esc(s.name)} set symbol. Every card in the set prints it at the bottom, beside the
        collector number. <a href="/what-set.html">Holding a card and not sure which set it is?</a></p>
    </div>` : ""}
  </div>
</section>

${body}

<dialog class="lb" id="lb" aria-labelledby="lbNm">
  <div class="lb-inner lbx">
    <button class="lb-close" type="button" aria-label="Close">&times;</button>
    <div class="lbx-fig" id="lbFig"><picture><source id="lbAvif" type="image/avif"><img id="lbImg" src="" alt=""></picture></div>
    <div class="lbx-info">
      <div class="lbx-nav" id="lbNav"><button class="lbx-go" type="button" id="lbPrev" aria-label="Previous card">&larr; Prev</button><p class="lbx-of" id="lbOf" aria-live="polite"></p><button class="lbx-go" type="button" id="lbNext" aria-label="Next card">Next &rarr;</button></div>
      <p class="lb-nm" id="lbNm"></p>
      <p class="lb-rr" id="lbRr"></p>
      <p class="lbx-ill" id="lbIll" hidden></p>
      <p class="lb-pr" id="lbPr"></p>
      <p class="lbx-src" id="lbSrc"></p>
      <p class="lbx-alts" id="lbAlts" hidden></p>
      <p class="lbx-rip" id="lbRip" hidden><a id="lbRipA" href="#"></a></p>
      <p class="lbx-rip" id="lbSp" hidden><a id="lbSpA" href="#"></a></p>
      <div class="lb-actions"><a class="btn btn-sky btn-sm" id="lbUrl" href="#" rel="nofollow noopener" target="_blank" aria-label="Check the current price, opens on tcgplayer.com" hidden>Check current price</a><a class="btn btn-ghost btn-sm" id="lbPc" href="#" rel="noopener" target="_blank" aria-label="Graded prices on PriceCharting, opens on pricecharting.com" hidden>Graded prices on PriceCharting</a></div>
    </div>
  </div>
</dialog>

</main>
${/* The stock credit names TCGdex for the card data and PriceCharting for the
      money, and on the 14 guides that also publish graded figures that is an
      incomplete credit rather than a wrong one. The graded feed is named here
      too, from the data, and only on the pages that actually print one. */ ""}
${footer(priceFooter(`${gradedRows(s).length ? `PSA 10 prices from ${gradedWho(s)}. ` : ""}Prices are estimates and move constantly.`))}
<script>
/* THE POP-UP, AT PARITY WITH THE 30th CELEBRATION'S, 2 October 2026.
   Previous and Next, the arrow keys and a sideways swipe step through the
   group the card was opened from (the chase grid, or the three in the hero),
   and never across groups: data-zg marks a group. "Card X of N" says where you
   are. Everything the open card shows comes off its own data-* (zoomData() in
   the builder), so the pop-up adds no figure the tile does not carry.
   What already worked is kept as it was: Escape and the backdrop close, focus
   goes to the close button and back to the card that opened it, the page
   behind does not scroll, and the AVIF source is only set for the host that
   publishes one. */
(function(){
  var lb=document.getElementById('lb'), img=document.getElementById('lbImg'), avif=document.getElementById('lbAvif');
  var $=function(id){return document.getElementById(id);};
  var last=null, list=[], at=0, grp=null;
  // THREE MORE GROUPS, 2 October 2026: the card list's pictures (.cl-zm, built
  // by the card list script when the list is opened), the rarity breakdown's
  // tier cards (.rar-zm) and the original two. A filtered-out row is
  // display:none, so offsetParent is null and it drops out of the walk:
  // Previous and Next step through the rows that are showing, in the order
  // they are showing (the price sort moves the rows, not just their paint).
  var ZM='.chase-card,.sh-zm,.cl-zm,.rar-zm';
  function groupOf(b){
    var g=b.closest('[data-zg]');
    var all=g ? [].slice.call(g.querySelectorAll(ZM)) : [b];
    return all.filter(function(x){return x.dataset.img && (x===b || x.offsetParent!==null);});
  }
  // The lightbox is the one place on this page that loads high.webp, 600x825
  // and 100-135KB, and AVIF is 37% smaller at that size. avifPicture() cannot
  // reach it because the url only becomes an image url on click, so the
  // <source> is filled here, applying the SAME host test avifPicture applies:
  // only assets.tcgdex.net publishes an AVIF beside its WebP, and a <source>
  // pointing at a 404 paints a broken card instead of falling back.
  // srcset FIRST, then src, so the webp is never requested and abandoned.
  // STEPPING SHOWS THE TILE'S OWN SMALL FILE FIRST, then swaps in the big one
  // once it has arrived, so Next never leaves the previous card on screen
  // under the new card's name. The small file is already in the cache.
  function picture(b){
    var big=b.dataset.img, small=b.querySelector('img');
    var isDex=big.indexOf('https://assets.tcgdex.net/')===0 && big.slice(-5)==='.webp';
    // data-avif: a subset card's local 600w AVIF (sync-subset-scans.py), with
    // the remote 1.2MB PNG kept as the fallback in data-img. 2 October 2026.
    var av=b.dataset.avif || (isDex ? big.slice(0,-5)+'.avif' : '');
    var sm=small && (small.currentSrc || small.src);
    if(sm){
      avif.removeAttribute('srcset'); img.src=sm;
      var hi=new Image();
      hi.onload=function(){ if(list[at]!==b) return; if(av) avif.setAttribute('srcset', av); img.src=big; };
      hi.onerror=function(){ if(list[at]!==b) return; avif.removeAttribute('srcset'); img.src=big; };
      hi.src=av || big;
    } else {
      if(av) avif.setAttribute('srcset', av); else avif.removeAttribute('srcset');
      img.src=big;
    }
  }
  function show(i){
    at=(i+list.length)%list.length;
    var b=list[at], d=b.dataset;
    picture(b);
    img.alt=d.name+' '+d.number;
    $('lbNm').textContent=d.name;
    $('lbRr').textContent=[d.rarity,d.number].filter(Boolean).join(' • ');
    var ill=$('lbIll'); ill.hidden=!d.ill; ill.textContent=d.ill ? 'Illustrated by '+d.ill : '';
    $('lbPr').textContent=d.price + (d.psa10 ? '  •  PSA 10 ' + d.psa10 : '');
    // The card list carries its raw price sentence once, on the list, rather
    // than on 180 rows; a row with a PSA 10 figure carries its own.
    $('lbSrc').textContent=d.src || (grp && grp.dataset.src) || '';
    var alts=$('lbAlts'); alts.hidden=!d.alts; alts.textContent=d.alts ? 'Other printings in this set: '+d.alts : '';
    var rip=$('lbRip'); rip.hidden=!d.rip;
    if(d.rip){
      var a=$('lbRipA'); a.href=d.rip;
      a.textContent='We pulled this on camera'+(d.ripWhen ? ', '+d.ripWhen : '')+(d.ripN ? ', the first of '+d.ripN+' rips' : '')+'. Watch the rip →';
    }
    // THE OPEN CARD'S SPECIES PAGE, 11 November 2026. data-sp is the slug and
    // the name is read off the "Every Pokemon in this set" list further down
    // the page, which already prints it once, so 245 rows do not each carry it.
    var sp=$('lbSp'), spA=d.sp && document.querySelector('.sp-list a[href="/pokemon/'+d.sp+'.html"]');
    sp.hidden=!spA;
    if(spA){ $('lbSpA').href=spA.getAttribute('href'); $('lbSpA').textContent='All '+spA.textContent+' cards →'; }
    // THE BUTTON NAMES WHERE IT GOES, 14 October 2026: a new tab and an
    // aria-label ending "opens on <host>", like every other outbound link, and
    // the host read off the link itself (cardPriceLink in the builder):
    // TCGplayer for the price, or the card's graded prices page.
    var u=$('lbUrl');
    if(d.url){
      var pc=d.url.indexOf('tcgplayer')<0;
      u.href=d.url;u.hidden=false;
      u.textContent=pc?'Graded prices on PriceCharting':'Check current price';
      u.setAttribute('aria-label',pc?'Graded prices for '+d.name+' '+d.number+' on PriceCharting, opens on pricecharting.com':'Check the current price of '+d.name+' '+d.number+' on TCGplayer, opens on tcgplayer.com');
    }else{u.hidden=true;}
    var g=$('lbPc');
    if(g){if(d.pc){g.href=d.pc;g.hidden=false;g.setAttribute('aria-label','Graded prices for '+d.name+' '+d.number+' on PriceCharting, opens on pricecharting.com');}else{g.hidden=true;}}
    $('lbNav').hidden=list.length<2;
    $('lbOf').textContent='Card '+(at+1)+' of '+list.length;
  }
  function open(b){
    last=b; list=groupOf(b); grp=b.closest('[data-zg]');
    var i=list.indexOf(b); show(i<0?0:i);
    lb.classList.add('on'); lb.showModal();
    document.body.style.overflow='hidden';
    lb.querySelector('.lb-close').focus();
  }
  function step(n){ if(list.length>1) show(at+n); }
  // done() runs at once from close(), and from the native close event for
  // Escape. That event waits for a frame, so the scroll lock must not rely on it.
  function done(){ if(lb.open) return;
    lb.classList.remove('on'); document.body.style.overflow='';
    if(last) last.focus(); last=null;      // return focus where it came from
  }
  function close(){ lb.close(); done(); }
  lb.addEventListener('close',done);
  // ONE LISTENER FOR EVERY OPENER, 2 October 2026, because the card list's
  // buttons do not exist until the list is first opened. A tap anywhere on a
  // card list row opens its card, the 30th's whole-row target, except on a
  // link inside it.
  document.addEventListener('click',function(e){
    var t=e.target; if(!t.closest || lb.contains(t)) return;
    var b=t.closest(ZM);
    if(!b){ var row=t.closest('.cl-row'); if(row && !t.closest('a')) b=row.querySelector('.cl-zm'); }
    if(b && b.dataset.img) open(b);
  });
  $('lbPrev').addEventListener('click',function(){ step(-1); });
  $('lbNext').addEventListener('click',function(){ step(1); });
  lb.addEventListener('click',function(e){ if(e.target===lb||e.target.closest('.lb-close')) close(); });
  document.addEventListener('keydown',function(e){
    if(!lb.classList.contains('on')) return;
    if(e.key==='ArrowLeft'){ e.preventDefault(); step(-1); }
    else if(e.key==='ArrowRight'){ e.preventDefault(); step(1); }
  });
  // A SIDEWAYS SWIPE ON THE CARD STEPS, as on the 30th. touch-action:pan-y on
  // the picture (PAGE_CSS) leaves vertical scrolling to the browser, which the
  // phone needs because this panel can be taller than the screen, and hands
  // the horizontal gesture to these listeners.
  var sw=null, fig=$('lbFig');
  fig.addEventListener('pointerdown',function(e){ sw={x:e.clientX,y:e.clientY}; });
  fig.addEventListener('pointercancel',function(){ sw=null; });
  fig.addEventListener('pointerup',function(e){
    if(!sw) return;
    var dx=e.clientX-sw.x, dy=e.clientY-sw.y; sw=null;
    if(Math.abs(dx)>50 && Math.abs(dx)>1.5*Math.abs(dy)) step(dx<0?1:-1);
  });
})();
</script>
<script>
/* THE CARD LIST, 2 October 2026 (checklistBand in the builder says why each
   part is shaped as it is).
   1. The pictures are built the first time the list is opened, from the row's
      own number and the list's data-base, each one a button the pop-up opens.
      A row carrying data-x has no scan and gets the words instead.
   2. Every figure the pop-up shows is read off the row's own text, so the two
      cannot disagree. "Other printings" is the other rows of the same name.
   3. The price sort moves the rows, not only their paint (the 30th's fix of
      29 September 2026): CSS order alone left Tab, a screen reader and the
      pop-up's Next in number order while the eye read price order.
   4. A filter change deep in the list brings the list's top back to just
      under the pinned bar, rather than leaving the reader in the section below
      once the list shrinks above them. */
(function(){
  var sec=document.getElementById('checklist'); if(!sec) return;
  var det=sec.querySelector('details.cl-det'), ol=sec.querySelector('ol.cl-list'), f=sec.querySelector('.cl-f');
  if(!det || !ol) return;
  var rows=[].slice.call(ol.children), base=ol.getAttribute('data-base')||'', of=ol.getAttribute('data-of')||'';
  function txt(el){ return el ? el.textContent.replace(/\\s+/g,' ').trim() : ''; }
  function nameOf(li){ var n=li.querySelector('.ig-nm'); return n && n.firstChild ? n.firstChild.nodeValue.trim() : ''; }
  function tierOf(li){ var l=li.hasAttribute('data-r') && document.querySelector('label[for="clf-r'+li.getAttribute('data-r')+'"]');
    return l ? l.firstChild.nodeValue.trim() : txt(li.querySelector('.ig-rr2')); }
  function noScan(li){ var w=document.createElement('span'); w.className='cl-pic cl-none'; w.setAttribute('aria-hidden','true'); w.textContent='No scan'; return w; }
  function build(){
    if(ol.classList.contains('cl-on')) return;
    var byName={};
    rows.forEach(function(li){ var n=nameOf(li); (byName[n]=byName[n]||[]).push(li); });
    rows.forEach(function(li){
      var d=li.dataset, no=txt(li.querySelector('.ig-no')), fn=d.no||no;
      // data-tp: a set TCGdex has not published yet (Delta Reign) carries each
      // card's TCGplayer product id instead of a TCGdex base, the same scan the
      // chase grid and data/card-shots.json pins use (QA, 7 November 2026).
      var tp=d.tp ? 'https://tcgplayer-cdn.tcgplayer.com/product/'+d.tp : '';
      if((!base && !tp) || li.hasAttribute('data-x')){ li.insertBefore(noScan(li), li.firstChild); return; }
      var b=document.createElement('button'), nm=nameOf(li), pr=li.querySelector('.ig-pr');
      b.type='button'; b.className='cl-pic cl-zm';
      b.dataset.img=tp ? tp+'_in_1000x1000.jpg' : base+fn+'/high.webp';
      b.dataset.name=nm; b.dataset.rarity=tierOf(li);
      b.dataset.number=of ? no+'/'+of : no;
      b.dataset.price=pr ? txt(pr) : 'No price yet';
      ['ill','psa10','src','rip','ripWhen','ripN','url','sp'].forEach(function(k){ if(d[k]) b.dataset[k]=d[k]; });
      if(d.psa10 && !d.src) b.dataset.src=(ol.getAttribute('data-src')||'')+' '+(ol.getAttribute('data-src10')||'');
      var alts=(byName[nm]||[]).filter(function(x){return x!==li;}).map(function(x){
        var p=x.querySelector('.ig-pr'); return '#'+txt(x.querySelector('.ig-no'))+' '+tierOf(x)+' '+(p ? txt(p) : 'no price');
      });
      if(alts.length) b.dataset.alts=alts.join(' \\u2022 ');
      b.setAttribute('aria-label','Enlarge '+nm+' '+b.dataset.number);
      var pic=document.createElement('picture'), src=document.createElement('source'), img=document.createElement('img');
      src.type='image/avif'; if(!tp) src.srcset=base+fn+'/low.avif';
      img.src=tp ? tp+'_200w.jpg' : base+fn+'/low.webp'; img.alt=''; img.width=245; img.height=337; img.loading='lazy'; img.decoding='async';
      // A FAILED AVIF IS NOT A MISSING SCAN, 14 October 2026: TCGdex lacks
      // the .avif for a few cards whose .webp exists, and a failed <source>
      // fires error on the img without trying its src. Drop the source and
      // retry the webp first; only a second failure means "No scan".
      img.onerror=function(){ if(src.parentNode){ src.parentNode.removeChild(src); img.src=img.src; return; } if(b.parentNode) b.parentNode.replaceChild(noScan(li), b); };
      if(!tp) pic.appendChild(src); pic.appendChild(img); b.appendChild(pic);
      li.insertBefore(b, li.firstChild);
    });
    ol.classList.add('cl-on');
  }
  det.addEventListener('toggle',function(){ if(det.open) build(); });
  if(det.open) build();
  if(!f) return;
  var rank=function(li){ return parseInt(li.style.getPropertyValue('--k'),10) || 9999; };
  f.addEventListener('change',function(e){
    if(e.target && e.target.name==='clo'){
      var byPrice=document.getElementById('clo-price').checked;
      rows.map(function(li,i){ return {li:li,i:i}; })
        .sort(function(a,b){ return byPrice ? (rank(a.li)-rank(b.li) || a.i-b.i) : a.i-b.i; })
        .forEach(function(x){ ol.appendChild(x.li); });
    }
    var pinned=(parseFloat(getComputedStyle(f).top) || 60)+f.offsetHeight+8;
    var top=ol.getBoundingClientRect().top;
    if(top<pinned) window.scrollBy({ top: top-pinned, behavior: 'instant' });
  });
})();
</script>
${APP_JS}
</body>
</html>
`;
}

// ---------------------------------------------------------------- the index
/* THE GUIDES THAT DO NOT LIVE UNDER /sets/. The owner, 24 September 2026:
   "make sure all sets are on the sets page, i dont see 30th set added on that
   page only on the home page". This index is built from public/data/sets.json,
   which is api.pokemontcg.io's list, and two set guides were built outside it:
   /30th-celebration.html (its own builder, its own checklist, and a set the
   API does not carry yet) and /base-set.html (1999, which the API holds but
   this site guides by hand as a printings page). Neither was reachable from the
   page whose job is to list every set guide. They are listed here with facts
   read out of their own data files, so nothing is typed that can drift. */
const STANDALONE_GUIDES = await (async () => {
  const out = [];
  try {
    const t = JSON.parse(await readFile(join(ROOT, "data/30th.json"), "utf8"));
    const cl = JSON.parse(await readFile(join(ROOT, "data/30th-checklist.json"), "utf8"));
    const pr = JSON.parse(await readFile(join(ROOT, "data/30th-prices.json"), "utf8"));
    const rows = Object.values(pr.cards || {}).filter((c) => c.raw);
    const top = rows.sort((a, b) => b.raw - a.raw)[0];
    out.push({
      id: "30th-celebration",
      href: "/30th-celebration.html",
      name: "30th Celebration",
      // The same sum /30th-celebration.html prints (main, which holds the 30
      // Pikachu, plus secret, Classic Collection and Energy: 199), not the
      // checklist file's length, which leaves out the three RGB Mews and the
      // eight Energy that build-30th.mjs adds.
      total: ["main", "secret", "classic", "energy"].reduce((n, k) => n + (t.structure?.english?.[k] || 0), 0) || (cl.cards || []).length,
      released: t.set?.release || "",
      top: top ? { raw: top.raw, psa10: top.psa10 || null } : null,
    });
  } catch {}
  out.push({ id: "base", href: "/base-set.html", name: "Base Set (1999)", total: 102, released: "1999-01-09", top: null });
  return out;
})();

function indexPage() {
  const url = `${SITE}/sets/`;
  // Every guide, newest first: the API's sets plus the standalone guides above,
  // placed by release date rather than bolted onto either end.
  const indexCards = [
    ...sets.map((s) => ({ s })),
    ...STANDALONE_GUIDES.map((g) => ({ g })),
  ].sort((a, b) => String((b.s || b.g).released || "").localeCompare(String((a.s || a.g).released || "")));
  const desc =
    `Pokemon TCG set guides: card counts, rarity breakdowns and chase card values for ` +
    `${sets.length + STANDALONE_GUIDES.length + Object.keys(intlGuides).length} sets, from Base Set in 1999 to ${(indexCards[0].s || indexCards[0].g).name}.`;
  const ld = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: SITE + "/" },
        { "@type": "ListItem", position: 2, name: "Set guides" },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "ItemList",
      name: "Pokemon TCG set guides",
      itemListElement: indexCards.map((c, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: (c.s || c.g).name,
        url: c.s ? `${SITE}/sets/${c.s.id}.html` : `${SITE}${c.g.href}`,
      })),
    },
  ];
  // PAGE_CSS reaches the index too now. It used to go only to the guides, so
  // the index was the one page in this builder with no desktop rules on it, and
  // it held the widest measure of any of them: .intl-lede ran 810px and set
  // 95.7 characters a line. The rules it does not use, the two column .facts-
  // list and .rarity-list, match nothing here and cost a few hundred bytes.
  // The index carries no brand suffix: with it this ran 706px at 20px Arial
  // against Google's ~580px cut and lost "& Chase Values", bare it is 527px.
  // 11 November 2026: reworded to the same three things the guides' own titles
  // now promise (see setTitle), still with no brand. 57 characters.
  return head({ title: `Pokemon TCG Set Guides: Card Lists, Prices and Chase Cards`, desc, canonical: url, image: `${SITE}/assets/og-image.jpg?v=2`, ld, css: PAGE_CSS }) + `
<header class="set-hero">
  <div class="wrap">
    <span class="kicker">Pokemon TCG &bull; Card Pokedex</span>
    ${/* "Set guides", which is what the nav, the footer and this page's own
          <title> ("Pokemon TCG Set Guides") all call it. "Card sets" was a
          fourth name for the same destination and named the content type
          rather than what is on the page, which is 42 written guides. The
          breadcrumb on every set guide was changed with it; four names for one
          page is how this site's nav drifted the first time. */ ""}
    <h1>Pokemon <span class="hl">set guides</span></h1>
    ${/* "we cover", not "we rip". Eight of the sets listed below have a guide
          and no rip on them, which the "N rips" line on each card says out
          loud, so the lede was contradicted by the grid under it. */ ""}
    <p class="lede w34">Every set we cover, boiled down to the facts that matter. Card counts, what is genuinely rare, and what the chase cards cost.</p>
  </div>
</header>

<section class="tight">
  <div class="wrap">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / Set guides</nav>
    <div class="set-index">
      ${indexCards.map(({ s, g }, i) => g ? `<a class="set-card" href="${g.href}">
        ${setCardLogo(g.id, `${esc(g.name)} logo`, { eager: i < EAGER_SET_CARDS })}
        <span>
          <span class="ttl">${esc(g.name)}</span><br>
          <span class="meta">${g.total} cards${g.released ? ` &bull; ${g.released.slice(0, 4)}` : ""}${ripsBySet[g.id] ? ` &bull; ${ripsBySet[g.id]} rip${ripsBySet[g.id] === 1 ? "" : "s"}` : ""}${g.top?.raw ? ` &bull; top ${moneyCompact(g.top.raw)}${g.top.psa10 ? ` / ${moneyCompact(g.top.psa10)} PSA 10` : ""}` : ""}</span>
        </span>
      </a>` : `<a class="set-card" href="/sets/${s.id}.html">
        ${setCardLogo(s.id, `${esc(s.name)} logo`, { eager: i < EAGER_SET_CARDS })}
        <span>
          <span class="ttl">${esc(s.name)}</span><br>
          <span class="meta">${s.total ?? "?"} cards${s.released ? ` &bull; ${s.released.slice(0, 4)}` : ""}${ripsBySet[s.id] ? ` &bull; ${ripsBySet[s.id]} rip${ripsBySet[s.id] === 1 ? "" : "s"}` : ""}${(s.chase || [])[0]?.price ? ` &bull; top ${moneyCompact(s.chase[0].price)}${gradedPrice(s.id, s.chase[0].number, s.chase[0].name, s.name) ? ` / ${moneyCompact(gradedPrice(s.id, s.chase[0].number, s.chase[0].name, s.name))} PSA 10${
            psaCreditText(gradedResolve(s.id, s.chase[0].number, s.chase[0].name, s.name)) ? ` (${esc(psaCreditText(gradedResolve(s.id, s.chase[0].number, s.chase[0].name, s.name)))})` : ""}` : ""}` : ""}</span>
        </span>
      </a>`).join("\n      ")}
    </div>
    ${/* THIS PAGE PUBLISHED 28 RAW PRICES AND 21 PSA 10 FIGURES AND SOURCED
          NEITHER. It was not in the count of guides that print a graded number
          without naming a feed, because it is the index rather than a guide,
          and its only credit was the footer's "Card prices from PriceCharting",
          which is true of the raw half and not of the graded half.

          The stamps are read off the same per-set price documents the guides
          print from, newest read wins, so this line cannot claim a freshness
          the figures behind it do not have. */ ""}${(() => {
      const priced = sets.filter((s) => (s.chase || [])[0]?.price);
      if (!priced.length) return "";
      const newest = priced
        .map((s) => s.priceStamps)
        .filter((d) => d?.pricesChecked || d?.checked)
        .sort((a, b) => String(priceRead(a)).localeCompare(String(priceRead(b))))
        .pop();
      const graded = priced.filter((s) => gradedPrice(s.id, s.chase[0].number, s.chase[0].name, s.name));
      const who = graded.length
        ? [...new Set(graded.map((s) => gradedSource(s.id, s.chase[0].number, s.chase[0].name, s.name)).filter(Boolean))]
        : [];
      /* .pop() TOOK THE NEWEST AND THE SENTENCE CLAIMED IT FOR ALL 28. Since
         the nightly refresh began moving the checklist, a set whose PSA figure
         comes from the hand-run data/graded.json is older than one that fell
         through to the fresh feed: Destined Rivals' $1,127 was read on 23
         August under a flat "read August 28". Its own set guide dated it
         correctly, so this index disagreed with the page it links to. */
      const gradedRead = readSpan(
        graded.map((s) => gradedAsOf(s.id, s.chase[0].number, s.chase[0].name, s.name))
      );
      return `
    <p class="price-note">Top is the priciest card in that set${
      (() => {
        const subs = [...new Set(priced.filter((s) => s.chase[0].comp).map((s) => `the ${s.chase[0].comp.label}`))];
        if (!subs.length) return "";
        const list = subs.length === 1 ? subs[0] : `${subs.slice(0, -1).join(", ")} and ${subs[subs.length - 1]}`;
        return `, counting the subset${subs.length === 1 ? "" : "s"} filed separately where ${subs.length === 1 ? "it tops" : "they top"} the set (${esc(list)})`;
      })()
    }. ${esc(priceNote(newest || {}, (() => {
      /* THE SAME .pop() PROBLEM AS THE GRADED ONE BELOW, for the raw column,
         2 October 2026: a subset's top card carries its subset's read date,
         which can be older than every checklist's, so the raw date is a span
         over the tops actually printed, not the newest file. */
      const span = readSpan(priced.map((s) => (s.chase[0].comp ? s.chase[0].comp.read : priceRead(s.priceStamps || {}))));
      return span && /between/.test(span) ? { readPhrase: span } : {};
    })()))}${
      graded.length
        ? ` The PSA 10 figures beside ${graded.length === 1 ? "one of them" : `${graded.length} of them`} are ${esc(
            who.length === 1 ? who[0] : "a separate graded sales feed"
          )}'s graded sales data${gradedRead ? `, ${esc(gradedRead)}` : ""}, a different feed and a different measurement. A row with no PSA 10 figure has no graded reading we are willing to publish yet, which is not the same as a card nobody grades.`
        : ""
    }</p>`;
    })()}
  </div>
</section>
${Object.keys(intlGuides).length ? `
<section class="band tight">
  <div class="wrap">
    <p class="sec-label"><svg class="flower" aria-hidden="true"><use href="#fc-flower"/></svg>Imported packs</p>
    <h2>Japanese, Korean and <span class="hl">Chinese</span> sets</h2>
    <p class="lede intl-lede">Most of these are a set you already know under a different name: Abyss Eye is Pitch Black,
      Clay Burst is half of Paldea Evolved. Each guide says which English set it becomes, so you can work out what you
      are actually looking at. Names are in English, with the native name kept alongside.</p>
    <div class="set-index">
      ${Object.entries(intlGuides)
        .sort((a, b) => String(b[1].released || "").localeCompare(String(a[1].released || "")))
        .map(([id, g]) => {
          const en = sets.find((x) => x.id === g.equivalent);
          return `<a class="set-card" href="/sets/${id}.html">
        ${/* THE SAME CALL THE ENGLISH CARDS MAKE, so the two grids cannot drift
              apart. It returns "" for a set with no art, which is still ten of
              the thirteen imported sets, and those cards render exactly as they
              did. Alt is empty on purpose: the .ttl beside it already names the
              set, and a logo that repeats the name is decorative. */ ""}${setCardLogo(id, "")}
        <span>
          <span class="ttl">${esc(g.english)}${g.langFlag ? ` ${g.langFlag}` : ""}</span><br>
          <span class="meta">${[
            g.native ? nat(g.native, g.dataSource?.lang || g.lang) : null,
            g.cardCount?.total ? `${g.cardCount.total} cards` : null,
            g.released ? g.released.slice(0, 4) : null,
            ripsBySet[id] ? `${ripsBySet[id]} rip${ripsBySet[id] === 1 ? "" : "s"}` : null,
            en ? `= ${esc(en.name)}` : g.exclusive ? "no English version" : null,
            /* WAS .map(esc) OVER THE WHOLE ARRAY, which re-escaped the lang span
               nat() returns and printed <span lang="ja"> as visible text on 12
               cards. Every other entry here is a number, a year slice or a
               literal; the only one that ever needed escaping is the English set
               name, so it escapes itself and the markup passes through. */
          ].filter(Boolean).join(" &bull; ")}</span>
        </span>
      </a>`;
        })
        .join("\n      ")}
    </div>
  </div>
</section>` : ""}

</main>
${/* Same incomplete credit as the guides had: this page prints graded figures
      too, so the feed behind them is named here as well, from the data. */ ""}
${footer(priceFooter(`${(() => {
  const who = [...new Set(
    sets
      .filter((s) => (s.chase || [])[0]?.price && gradedPrice(s.id, s.chase[0].number, s.chase[0].name, s.name))
      .map((s) => gradedSource(s.id, s.chase[0].number, s.chase[0].name, s.name))
      .filter(Boolean)
  )];
  return who.length === 1 ? `PSA 10 prices from ${who[0]}. ` : "";
})()}Prices are estimates and move constantly.`))}
${APP_JS}
</body>
</html>
`;
}

// Clears the whole folder so a renamed or dropped set cannot leave a stale page
// behind. NOTE: the 13 non-English guides live in here too and are written by
// scripts/build-intl-pages.mjs, so that ALWAYS runs after this one. Reverse the
// order and they are deleted immediately after being built.
// AND THE COMMENT ABOVE IS NOT A GUARD, WHICH IT LOOKED LIKE FOR MONTHS. It
// tells you the ordering matters and then trusts you to keep it. An agent ran
// this builder on its own on 19 August 2026, deleted all 13 non-English guides,
// and only noticed because it happened to look; a standalone run followed by a
// commit would have removed 13 live pages with every check still green, since
// nothing downstream knows those pages were ever meant to exist.
//
// So the deletion now reports itself. Listing the folder first costs one readdir
// and turns a silent wipe into a printed line naming exactly what this run
// removed and did not put back.
const before = new Set(await readdir(OUT).catch(() => []));
await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });

/**
 * Drop the images.pokemontcg.io preconnect from any page that never asks that
 * host for anything.
 *
 * head() emits it unconditionally, and it has been dead on EVERY page it
 * reaches since sync-symbols.mjs mirrored the set symbols: measured 18 August
 * 2026 off the request log on /sets/ and /sets/ascended-heroes.html at 390x844
 * DPR 2, the hosts actually contacted are this origin, assets.tcgdex.net and
 * tcgplayer-cdn.tcgplayer.com. Not one request goes to images.pokemontcg.io,
 * and grep agrees: zero of the built set pages contain a url on that host.
 *
 * A preconnect is not free and an unused one is pure loss. It spends a DNS
 * lookup, a TCP handshake and a TLS negotiation, and it spends them in the
 * one window where the stylesheet and the fonts are competing for the same
 * link. build-expansions.mjs and build-what-set.mjs already gate theirs on
 * exactly this and say so in a comment; this file was the one that did not.
 *
 * The test is the url form, not the bare host: every real reference carries a
 * path, so the trailing slash distinguishes an image from the hint itself and
 * the hint comes back on its own the day a page starts using one.
 */
const dropUnusedPreconnect = (html) =>
  html.includes("images.pokemontcg.io/")
    ? html
    : html.replace('<link rel="preconnect" href="https://images.pokemontcg.io" crossorigin>\n', "");

// dropUnusedPacksCSS SITS BESIDE dropUnusedPreconnect AND IS THE SAME KIND OF
// CLEANUP: head() emits a link unconditionally and some pages never use what it
// points at. SEVEN of these pages do not. Six guides draw no packshot, because
// the whole "See it opened" band is gated on `rips` and nothing has been ripped
// out of Black Bolt, Paldean Fates, Scarlet & Violet, Shrouded Fable, Stellar
// Crown or White Flare yet, and /sets/index.html never had one. It is a
// PREDICATE ON THE FINISHED HTML rather than a second read of `rips`, so the
// stylesheet returns on its own the first time one of those sets is opened on
// camera. See the note beside it in shared/chrome.mjs.
const finish = (html) => dropUnusedPacksCSS(dropUnusedPreconnect(html));

for (const s of sets) await writeFile(join(OUT, `${s.id}.html`), finish(setPage(s)));
await writeFile(join(OUT, "index.html"), finish(indexPage()));

console.log(`
Wrote ${sets.length} set pages + index to public/sets/

  with prices:  ${sets.filter((s) => s.chase?.length).length}
  no prices:    ${sets.filter((s) => !s.chase?.length).map((s) => s.id).join(", ") || "none"}

Remember to re-run build-pages.mjs so the sitemap picks these up.
`);

// THE SHELF PRICES THIS RUN REFUSED, 2 October 2026: a Pokemon Center name
// two SKUs share at different prices, or a reading msrp.json files under a
// different product type. Printed here rather than on a page, like the box
// number gaps above; the page simply prints no shelf price for that product.
if (pcDropped.length) {
  console.log(`  ${pcDropped.length} Pokemon Center match(es) dropped from the sealed band:`);
  for (const d of [...new Set(pcDropped)]) console.log(`    ${d}`);
}

// What this run deleted and did not put back. On a build-all run the answer is
// always nothing, because build-intl-pages.mjs writes the non-English guides
// immediately after. On a standalone run it is those 13 pages, and saying so is
// the difference between noticing and shipping the deletion.
const after = new Set(await readdir(OUT));
const lost = [...before].filter((f) => !after.has(f));
if (lost.length) {
  console.log(
    `  ${lost.length} page(s) were deleted and NOT rewritten by this builder:\n` +
    `    ${lost.slice(0, 6).join(", ")}${lost.length > 6 ? `, and ${lost.length - 6} more` : ""}\n` +
    `  They belong to another builder. Run node scripts/build-all.mjs before\n` +
    `  committing, or public/sets/ ships without them.`
  );
}

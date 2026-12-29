#!/usr/bin/env node
// Build /collection-sale.html: the owner's personal collection, for vendors.
//
//   node scripts/build-collection-sale.mjs
//
// TEMPORARY AND HIDDEN, BY THE OWNER'S CALL ON 12 DECEMBER 2026. He is selling
// his whole personal collection and sends this link privately to vendors. It is
// noindex,nofollow, linked from nowhere on the site, kept out of the sitemap,
// search and llms.txt, and it comes down when the collection sells. To take it
// down, delete together: this file, scripts/collection-sale.client.js,
// scripts/prep-collection-sale.py, data/collection-sale/, public/collection-sale/,
// public/collection-sale.html, and its line in scripts/build-all.mjs.
//
// PRICECHARTING FIGURES ARE SHOWN HERE AND NOWHERE ELSE. The site-wide rule
// (CLAUDE.md, "NO PRICECHARTING NUMBERS, ANYWHERE") stands for the public site;
// the owner decided this private page may use them because it is not public.
// Do not copy this page's price display onto any indexable page.
//
// Data: data/collection-sale/items.json, written by scripts/prep-collection-sale.py
// from the owner's master workbook and the 12 December 2026 price re-checks.
// This builder only copies it, the spreadsheet and the photos into public/ and
// writes the page shell; the catalog renders in the browser from the JSON
// (scripts/collection-sale.client.js) because 954 items with their sold
// listings is a 1MB page otherwise.

import { readFile, writeFile, mkdir, readdir, copyFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE } from "../shared/site.mjs";
import {
  BAR, MENU, SPRITE, SKIP, footer, FONTS,
  STYLES_NO_PACKS_CSS as STYLES,
  APP_JS_NO_PACKPLAYER as APP_JS,
} from "../shared/chrome.mjs";
import { esc } from "../shared/format.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "data/collection-sale");
const OUT = join(ROOT, "public/collection-sale");
const XLSX = "Garbage-Rips-585-Collection.xlsx";

const data = JSON.parse(await readFile(join(SRC, "items.json"), "utf8"));
const cfg = JSON.parse(await readFile(join(SRC, "config.json"), "utf8"));
const client = await readFile(join(ROOT, "scripts/collection-sale.client.js"), "utf8");
const S = data.summary;

// Only the fields the page draws. The search links are rebuilt in the browser.
const slim = {
  summary: S,
  items: data.items.map(({ ebaySearch, tcgSearch, was, ...it }) => it),
};
const json = JSON.stringify(slim);
const ver = createHash("sha1").update(json).digest("hex").slice(0, 10);

// Write only what changed, so a rebuild does not touch 1,346 photo mtimes.
async function writeIfChanged(path, buf) {
  if (existsSync(path)) {
    const old = await readFile(path);
    if (Buffer.compare(old, Buffer.from(buf)) === 0) return false;
  }
  await writeFile(path, buf);
  return true;
}
await mkdir(join(OUT, "photos"), { recursive: true });
await writeIfChanged(join(OUT, "items.json"), json);
await writeIfChanged(join(OUT, XLSX), await readFile(join(SRC, XLSX)));
let nPhotos = 0;
const want = new Set();
for (const f of await readdir(join(SRC, "photos"))) {
  want.add(f);
  const a = join(SRC, "photos", f), b = join(OUT, "photos", f);
  if (!existsSync(b) || (await stat(a)).size !== (await stat(b)).size) await copyFile(a, b);
  nPhotos++;
}
// With every original photo embedded the file is tens of MB; say so before a
// vendor taps it on a phone plan.
const xlsxBytes = (await stat(join(SRC, XLSX))).size;
const xlsxSize = xlsxBytes > 1024 * 1024 ? `${Math.round(xlsxBytes / 1024 / 1024)} MB, with photos` : `${Math.round(xlsxBytes / 1024)} KB`;

const fm = (n) => n.toLocaleString("en-US", { style: "currency", currency: "USD" });
const fd = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const cats = Object.entries(S.byCat);

// The strongest pieces up front: a vendor deciding whether a $10K+ lot is worth
// their time looks at the top of it first. Rendered at build, not in the browser.
const TOP = [...data.items].sort((a, b) => b.total - a.total).slice(0, 12);
const topHtml = TOP.map((it) => `<li><a href="#item-${esc(it.id)}" data-jump="${esc(it.id)}">
          <img src="/collection-sale/photos/${esc(it.photo.front)}" alt="${esc(it.name)}" loading="lazy" decoding="async" width="120" height="164">
          <span class="cs-tn">${esc(it.name)}</span>
          <span class="cs-ts">${esc([it.set, it.grade || (it.variant || "").split(";")[0]].filter(Boolean).join(", "))}</span>
          <b>${fm(it.total)}</b></a></li>`).join("\n        ");

const TITLE = "The Garbage Rips 585 Collection: vendor catalog";
const DESC = `${S.items} items from the Garbage Rips 585 personal collection, ${fm(S.total)} market value, with photos, sold comps and a source for every price.`;

const style = `
.cs-hero{padding-top:var(--s6)}
.cs-hero h1{font:400 var(--t-xl)/1.05 var(--display);margin:0 0 var(--s3)}
.cs-hero h1 em{font-style:normal;color:var(--ketchup)}
.cs-lede{font-size:var(--t-lede);max-width:62ch;margin:0}
.cs-total{display:flex;flex-wrap:wrap;gap:var(--s3);margin:var(--s5) 0}
.cs-stat{background:var(--card);border:1px solid var(--hair);border-radius:var(--r);padding:var(--s3) var(--s4);min-width:0;flex:1 1 140px}
.cs-stat b{display:block;font:400 clamp(1.4rem,5vw,2rem)/1.1 var(--display);color:var(--ink)}
.cs-stat.big{flex:2 1 260px;border-color:var(--ketchup)}
.cs-stat.big b{color:var(--ketchup);font-size:clamp(2rem,8vw,3rem)}
.cs-stat span{font:700 var(--t-label)/1.3 var(--mono);color:var(--ink-2);text-transform:uppercase;letter-spacing:.04em}
.cs-actions{display:flex;flex-wrap:wrap;gap:var(--s3);margin-bottom:var(--s4)}
.cs-actions .btn{min-height:48px}
.cs-lot{margin:var(--s3) 0 0;max-width:62ch;padding:var(--s3) var(--s4);border-left:4px solid var(--ketchup);background:var(--paper)}
.cs-h2{font:400 var(--t-l)/1.1 var(--display);margin:var(--s5) 0 var(--s3)}
.cs-top12{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s3)}
@media (min-width:600px){.cs-top12{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media (min-width:1000px){.cs-top12{grid-template-columns:repeat(6,minmax(0,1fr))}}
.cs-top12 a{display:grid;gap:2px;text-decoration:none;color:var(--ink);background:var(--card);border:1px solid var(--hair);border-radius:var(--r);padding:var(--s2);height:100%}
.cs-top12 a:hover{border-color:var(--sky)}
.cs-top12 img{width:100%;height:auto;aspect-ratio:120/164;object-fit:cover;border-radius:var(--r-sm);background:var(--navy-deep)}
.cs-tn{font-weight:700;line-height:1.25;margin-top:var(--s1)}
.cs-ts{font-size:var(--t-micro);color:var(--ink-2)}
.cs-top12 b{font:400 1.15rem/1.2 var(--display);color:var(--ketchup)}
.cs-how{background:var(--paper);border:1px solid var(--hair);border-radius:var(--r);padding:var(--s4);margin:var(--s5) 0}
.cs-how h2{font:400 var(--t-m,1.2rem)/1.2 var(--display);margin:0 0 var(--s3);color:var(--ink)}
.cs-how ul{margin:0;padding-left:1.1em;display:grid;gap:var(--s2)}
.cs-how li{max-width:75ch}
.cs-tools{background:var(--page);padding:var(--s3) 0;border-bottom:1px solid var(--hair)}
@media (min-width:760px) and (min-height:700px){.cs-tools{position:sticky;top:var(--bar-h);z-index:5}
  html:has(.cs-tools) .cs-out:focus{scroll-margin-top:calc(var(--bar-h) + 264px)}}
.cs-q{width:100%;min-height:48px;font:500 1rem var(--body);padding:0 var(--s4);border-radius:var(--r-pill);border:2px solid var(--keyline);background:var(--card);color:var(--ink)}
.cs-q::placeholder{color:var(--ink-2)}
.cs-cats{display:flex;gap:var(--s2);overflow-x:auto;padding:var(--s3) 0 var(--s2);scrollbar-width:none}
.cs-filters{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--s2)}
@media (min-width:760px){.cs-filters{grid-template-columns:repeat(5,minmax(0,1fr))}}
.cs-filters label{display:grid;gap:2px;font:700 var(--t-micro)/1.2 var(--mono);text-transform:uppercase;letter-spacing:.04em;color:var(--ink-2);min-width:0}
.cs-filters select{min-height:44px;width:100%;min-width:0;font:500 .95rem var(--body);background:var(--card);color:var(--ink);border:1px solid var(--keyline);border-radius:var(--r-sm);padding:0 var(--s2)}
.cs-checks{display:flex;flex-wrap:wrap;gap:var(--s2) var(--s4);align-items:center;margin-top:var(--s2)}
.cs-checks label{display:inline-flex;align-items:center;gap:6px;min-height:44px;cursor:pointer}
.cs-checks input{width:20px;height:20px;accent-color:var(--sky)}
.cs-linkbtn{background:none;border:0;color:var(--sky-deep);font:700 1rem var(--body);text-decoration:underline;cursor:pointer;min-height:44px;padding:0 var(--s2)}
.cs-count{margin:var(--s4) 0 var(--s3);font-size:1.05rem}
.cs-list{display:grid;gap:var(--s3)}
@media (min-width:900px){.cs-list{grid-template-columns:repeat(2,minmax(0,1fr))}}
.cs-item{display:grid;grid-template-columns:96px minmax(0,1fr);gap:var(--s3);background:var(--card);border:1px solid var(--hair);border-radius:var(--r);padding:var(--s3)}
@media (min-width:480px){.cs-item{grid-template-columns:120px minmax(0,1fr);padding:var(--s4)}}
.cs-ph{position:relative;padding:0;border:0;background:var(--navy-deep);border-radius:var(--r-sm);cursor:zoom-in;align-self:start;overflow:hidden}
.cs-ph img{display:block;width:100%;height:auto;aspect-ratio:120/164;object-fit:cover}
.cs-2{position:absolute;left:0;right:0;bottom:0;font:700 var(--t-micro)/1.6 var(--mono);background:rgba(19,35,27,.85);color:var(--ink);text-align:center}
.cs-body{min-width:0}
.cs-body p{margin:0}
.cs-top{display:flex;justify-content:space-between;gap:var(--s2);font:700 var(--t-micro)/1.4 var(--mono);text-transform:uppercase;letter-spacing:.04em;color:var(--ink-2)}
.cs-name{font:700 1.1rem/1.25 var(--body);margin:2px 0 2px;color:var(--ink)}
.cs-qty{color:var(--ketchup-deep)}
.cs-meta,.cs-desc,.cs-basis,.cs-dim{font-size:var(--t-sm);color:var(--ink-2);overflow-wrap:anywhere}
.cs-price{display:flex;flex-wrap:wrap;align-items:center;gap:var(--s2);margin:var(--s2) 0 2px!important}
.cs-price>b{font:400 1.5rem/1 var(--display);color:var(--ketchup)}
.cs-badge{font:700 var(--t-micro)/1 var(--mono);text-transform:uppercase;letter-spacing:.03em;padding:5px 8px;border-radius:var(--r-pill);white-space:nowrap}
.cs-ok{background:var(--sky);color:var(--on-accent)}
.cs-est{background:transparent;color:var(--ink-2);border:1px solid var(--keyline)}
.cs-sold{font-size:var(--t-sm);margin-top:var(--s2)!important}
.cs-comps{margin-top:var(--s1);font-size:var(--t-sm)}
.cs-comps summary{cursor:pointer;color:var(--sky-deep);font-weight:700;min-height:36px;display:flex;align-items:center}
.cs-comps ul{list-style:none;margin:0;padding:0;display:grid;gap:var(--s2)}
.cs-comps li{border-top:1px solid var(--hair);padding-top:var(--s2)}
.cs-ct{display:block;color:var(--ink-2);font-size:var(--t-micro);overflow-wrap:anywhere}
.cs-out{color:var(--sky-deep);font-weight:700;display:inline-flex;align-items:center;min-height:36px}
.cs-links{display:flex;flex-wrap:wrap;gap:0 var(--s4);font-size:var(--t-sm);margin-top:var(--s1)!important}
.cs-more{display:flex;justify-content:center;margin:var(--s5) 0}
.cs-empty{padding:var(--s6) 0;text-align:center}
.cs-offer{background:var(--paper);border:2px solid var(--ketchup);border-radius:var(--r);padding:var(--s5) var(--s4);margin:var(--s6) 0}
.cs-offer h2{font:400 var(--t-l)/1.1 var(--display);margin:0 0 var(--s2)}
.cs-form{display:grid;gap:var(--s3);margin-top:var(--s4)}
@media (min-width:700px){.cs-form{grid-template-columns:repeat(2,minmax(0,1fr))}.cs-form .wide{grid-column:1/-1}}
.cs-form label{display:grid;gap:4px;font-weight:700;min-width:0}
.cs-form input,.cs-form textarea,.cs-form select{font:500 1rem var(--body);min-height:48px;padding:var(--s2) var(--s3);border-radius:var(--r-sm);border:1px solid var(--keyline);background:var(--card);color:var(--ink);width:100%;min-width:0}
.cs-form textarea{min-height:110px;resize:vertical}
.cs-form small{font-weight:400;color:var(--ink-2)}
.cs-note{min-height:1.5em}
.cs-photo{border:2px solid var(--keyline);border-radius:var(--r);background:var(--navy-deep);color:var(--ink);padding:var(--s4);max-width:min(760px,94vw);width:100%}
.cs-photo::backdrop{background:rgba(0,0,0,.75)}
.cs-photo-head{display:flex;justify-content:space-between;align-items:center;gap:var(--s3);margin-bottom:var(--s3)}
.cs-photo-head h2{font:700 1.05rem/1.3 var(--body);margin:0}
.cs-photo-imgs{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:var(--s3)}
.cs-photo-imgs figure{margin:0}
.cs-photo-imgs img{width:100%;height:auto;border-radius:var(--r-sm);display:block}
.cs-photo-imgs figcaption{font:700 var(--t-micro)/2 var(--mono);text-transform:uppercase;color:var(--ink-2)}
.cs-x{min-width:44px;min-height:44px;border-radius:var(--r-pill);border:1px solid var(--keyline);background:var(--card);color:var(--ink);font:700 1rem var(--body);cursor:pointer}
`;

const page = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(TITLE)}</title>
<meta name="description" content="${esc(DESC)}">
<meta name="robots" content="noindex,nofollow,noarchive">
<meta property="og:title" content="${esc(TITLE)}">
<meta property="og:description" content="${esc(DESC)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Garbage Rips 585">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/favicon-32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#192D22">
${FONTS}
${STYLES}
<style>${style}</style>
</head>
<body>
${SPRITE}
${SKIP}
${BAR}
${MENU}
<main id="main" tabindex="-1">
  <section class="tight cs-hero">
    <div class="wrap">
      <h1>The Garbage Rips 585 <em>collection</em> is for sale</h1>
      <p class="cs-lede">My whole personal collection, from Rochester, NY: vintage Base Set and Japanese holos,
        graded slabs, sealed booster boxes and Elite Trainer Boxes, and a binder of everything else. Every item
        has its own photo, a market value with a link to where that number came from, and real sold listings
        where they exist. Sort it, filter it, download it, then make one offer for the whole lot.</p>
      <p class="cs-lot"><b>Sold as one lot only.</b> The collection is not being split up: offers are for all
        ${S.items.toLocaleString()} items together, and offers on single cards or part of the collection will not be accepted.</p>
      <p class="cs-lot"><b>Local pickup or local delivery.</b> Pick it up in Rochester, NY, or I can pack it up and
        bring it to you anywhere in the Rochester, NY, Syracuse or Buffalo areas. You are welcome to look everything over in
        person before any sale is agreed, and I can send higher-res photos of anything you want a closer look at.</p>
      <div class="cs-total">
        <p class="cs-stat big"><span>Total market value</span><b>${fm(S.total)}</b></p>
        <p class="cs-stat"><span>Items</span><b>${S.items.toLocaleString()}</b></p>
        ${cats.map(([k, v]) => `<p class="cs-stat"><span>${esc(k)}</span><b>${v.units}</b><span>${fm(v.value)}</span></p>`).join("\n        ")}
        <p class="cs-stat"><span>Sets</span><b>${S.sets}</b></p>
      </div>
      <div class="cs-actions">
        <a class="btn btn-sky" href="/collection-sale/${XLSX}" download>Download the spreadsheet (.xlsx, ${xlsxSize})</a>
        <a class="btn btn-ghost" href="#offer">Make an offer on the lot</a>
      </div>
      <h2 class="cs-h2">The top 12</h2>
      <ul class="cs-top12">
        ${topHtml}
      </ul>
      <div class="cs-how">
        <h2>How the prices work</h2>
        <ul>
          <li><b>Market value</b> is the PriceCharting or TCGplayer market price for that exact card, edition, language
            and grade, or the median of recent sales. It is a reference point for your offer, not an asking price.</li>
          <li><b>Updated ${esc(fd(S.updated))}.</b> ${S.repriced.toLocaleString()} items carry the TCGplayer market price from that
            day, including most of the sealed product. The rest keep the value looked up on ${esc(fd(S.built))}: graded slabs,
            items TCGplayer does not price, and cards where it runs well away from the earlier value or recent sales. The date is on every item.</li>
          <li><b>TCGplayer now</b> is its market price on ${esc(fd(S.updated))}, shown next to the older values so you can compare.
            On older cards it often runs higher than recent eBay sales, so those cards keep the lower value.</li>
          <li><b>Estimate</b> marks ${(S.items - S.checked).toLocaleString()} items where the exact printing, finish or set
            could not be confirmed from the photos. Those are priced at the most likely version, usually the cheaper one,
            and the pricing note on each says what would change it.</li>
          <li><b>See source</b> opens the page the price was read from. <b>Sold comps</b> are real completed sales of the
            same item: ${S.comps.toLocaleString()} listings across ${S.withComps.toLocaleString()} items, each with its date and a link.</li>
          <li>Tap any photo for the front and back. The filters and totals are there to help you value the lot;
            the offer is always for everything.</li>
        </ul>
      </div>
    </div>
  </section>

  <section class="tight" aria-labelledby="csCatalogH">
    <div class="wrap">
      <h2 id="csCatalogH" class="visually-hidden" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">Catalog</h2>
      <div class="cs-tools">
        <input id="csQ" class="cs-q" type="search" placeholder="Search a card, set, number or ID" aria-label="Search the collection" autocomplete="off">
        <div class="cs-cats" role="group" aria-label="Category">
          <button type="button" class="chip" data-cat="all" aria-pressed="true">All <span class="n">${S.items}</span></button>
          ${cats.map(([k, v]) => `<button type="button" class="chip" data-cat="${esc(k)}" aria-pressed="false">${esc(k)} <span class="n">${v.units}</span></button>`).join("\n          ")}
        </div>
        <div class="cs-filters">
          <label>Sort by
            <select id="csSort">
              <option value="value-desc">Value, high to low</option>
              <option value="value-asc">Value, low to high</option>
              <option value="name">Name, A to Z</option>
              <option value="set">Set, A to Z</option>
              <option value="year-old">Year, oldest first</option>
              <option value="year-new">Year, newest first</option>
              <option value="comps">Most sold comps</option>
              <option value="sold">Most recently sold</option>
            </select></label>
          <label>Set<select id="csSet"><option value="">All sets</option></select></label>
          <label>Language<select id="csLang"><option value="">All</option></select></label>
          <label>Grader<select id="csGrade"><option value="">Any</option></select></label>
          <label>Price<select id="csStatus"><option value="">All prices</option><option value="checked">Re-checked only</option><option value="estimate">Estimates only</option></select></label>
        </div>
        <div class="cs-checks">
          <label><input type="checkbox" id="csHasComps"> Has sold comps</label>
          <button type="button" class="cs-linkbtn" id="csReset">Clear filters</button>
        </div>
      </div>
      <p class="cs-count" id="csCount" aria-live="polite">Loading the catalog...</p>
      <div class="cs-list" id="csList" aria-busy="true"></div>
      <div class="cs-more"><button type="button" class="btn btn-ghost" id="csMore" hidden>Show more</button></div>
    </div>
  </section>

  <section class="tight">
    <div class="wrap">
      <div class="cs-offer" id="offer">
        <h2>Make an offer on the whole lot</h2>
        <p>One offer for all ${S.items.toLocaleString()} items, ${fm(S.total)} in listed market value. The collection
          sells as a single lot, so there are no offers on individual items. Your offer comes straight to me by email.
          Local pickup in Rochester, NY, or local delivery in the Rochester, NY, Syracuse or Buffalo areas. No shipping.</p>
        <form class="cs-form" id="csForm">
          <label>Your name<input name="name" required autocomplete="name"></label>
          <label>Business name <small>(optional)</small><input name="business" autocomplete="organization"></label>
          <label>Email<input name="email" type="email" required autocomplete="email"></label>
          <label>Phone <small>(optional)</small><input name="phone" type="tel" autocomplete="tel"></label>
          <label>Your offer for the whole lot, in US dollars<input name="offer" inputmode="decimal" required></label>
          <label>Payment method and timing<input name="payment" placeholder="e.g. cash on pickup or delivery"></label>
          <label>Pickup or delivery, and when<input name="pickup" placeholder="e.g. deliver to Syracuse, this Saturday"></label>
          <label class="wide">Anything else<textarea name="message" placeholder="Conditions, inspection, questions"></textarea></label>
          <input type="text" name="_gotcha" style="display:none" tabindex="-1" autocomplete="off" aria-hidden="true">
          <div class="wide"><button type="submit" class="btn btn-sky">Send my offer</button></div>
          <p class="wide cs-note" id="csFormNote" aria-live="polite"></p>
        </form>
      </div>
    </div>
  </section>
</main>
<dialog class="cs-photo" id="csPhoto" aria-labelledby="csPhotoTitle">
  <div class="cs-photo-head"><h2 id="csPhotoTitle">Photos</h2><button type="button" class="cs-x" id="csPhotoClose" aria-label="Close photos">X</button></div>
  <div class="cs-photo-imgs" id="csPhotoImgs"></div>
</dialog>
${footer()}
<script>window.CS_CFG=${JSON.stringify({ formspree: cfg.formspree || null, email: cfg.email, total: S.total, items: S.items, v: ver })};</script>
<script>${client}</script>
${APP_JS}
</body>
</html>
`;

await writeFile(join(ROOT, "public/collection-sale.html"), page);
console.log(`Wrote public/collection-sale.html (hidden, noindex)
  ${S.items} items, ${fm(S.total)}, ${S.checked} re-checked, ${S.withComps} with sold comps, ${nPhotos} photos
  offer form: ${cfg.formspree ? "Formspree " + cfg.formspree : "no Formspree ID yet, falls back to email"}`);

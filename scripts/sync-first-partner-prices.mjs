#!/usr/bin/env node
// TCGplayer market prices for the 27 First Partner promos, and nothing else.
//
//   node scripts/sync-first-partner-prices.mjs
//
// Reads each card's pinned product (`tcgp.pid` in data/first-partner.json) from
// the endpoint TCGplayer's own product page reads, the one sync-top100.mjs uses
// to corroborate. sync-first-partner.mjs is retired with PriceCharting and must
// not be called; this replaces only its price half.
//
// ALL OR NOTHING. The file carries one `checked` date for every price, so a run
// that could not read all of them writes nothing. A price that moves more than
// 4x is refused too: that is a wrong product far more often than a real move.
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { localDay } from "../shared/today.mjs";

const FILE = join(dirname(fileURLToPath(import.meta.url)), "..", "data/first-partner.json");
const HEADERS = {
  origin: "https://www.tcgplayer.com",
  referer: "https://www.tcgplayer.com/",
  "user-agent": "Mozilla/5.0",
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const text = await readFile(FILE, "utf8");
const doc = JSON.parse(text);
const bad = [];
const moves = [];
for (const c of doc.cards) {
  let rows = null;
  for (let a = 1; a <= 3 && !rows; a++) {
    try {
      const res = await fetch(`https://mpapi.tcgplayer.com/v2/product/${c.tcgp.pid}/pricepoints`, { headers: HEADERS });
      if (res.ok) rows = await res.json();
    } catch {
      // retried below
    }
    if (!rows) await sleep(a * 1200);
  }
  const vals = (Array.isArray(rows) ? rows : []).map((r) => Number(r.marketPrice)).filter((n) => n > 0);
  const was = c.tcgp.market;
  // One priced printing, or it is not clear which one the page means.
  if (vals.length !== 1) bad.push(`${c.number} ${c.name}: ${vals.length} market prices`);
  else if (was && (vals[0] > was * 4 || vals[0] < was / 4)) bad.push(`${c.number} ${c.name}: $${was} to $${vals[0]}`);
  else {
    moves.push(`  ${c.number} ${c.name.padEnd(12)} $${was} -> $${vals[0]}`);
    c.tcgp.market = vals[0];
  }
  await sleep(220);
}
console.log(moves.join("\n"));
if (bad.length) {
  console.error(`Wrote nothing, ${bad.length} card(s) need a look:\n  ${bad.join("\n  ")}`);
  process.exit(1);
}
const before = doc.checked;
doc.checked = localDay();
await writeFile(FILE, JSON.stringify(doc, null, 2) + (text.endsWith("\n") ? "\n" : ""));
console.log(`Wrote data/first-partner.json, ${moves.length} prices, ${before} -> ${doc.checked}`);

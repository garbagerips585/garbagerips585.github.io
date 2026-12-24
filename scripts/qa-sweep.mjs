#!/usr/bin/env node
// Drive a real Chrome over every built page and report what only a browser can see.
//
//   node scripts/qa-sweep.mjs                       every root page, three widths
//   node scripts/qa-sweep.mjs --all                 every page in public/ (1,491)
//   node scripts/qa-sweep.mjs --only rarity,decks   just those
//   node scripts/qa-sweep.mjs --widths 390          one width
//   node scripts/qa-sweep.mjs --all --base https://garbagerips.com
//                                                   the DEPLOYED site, not public/
//
// WHY SWEEP THE DEPLOYED SITE AT ALL, when the local tree it was built from has
// already passed. Because they are not the same thing and the difference is
// exactly where this project has been bitten: a Pages deploy that silently
// stopped publishing for twelve days, an asset that 404s only under the real
// host, a ?v= stamp that went out pointing at a file the deploy did not carry.
// The local sweep proves the TREE renders; this proves the SITE does. The page
// list still comes from local public/, which is the right list precisely
// because a file missing from the deploy should show up as a failure here.
//
// BE POLITE WITH IT. Every render is a real request to somebody else's CDN, so
// remote runs settle longer and are worth pointing at a subset (--only) unless
// you actually need the whole tree.
//
// WHY A BROWSER AND NOT ANOTHER STATIC CHECK. check-build.py already reads the
// built HTML well: asset hashes, CSS parity, laundered claims, future dates,
// image coverage. What it cannot see is layout. Overflow, an <img> that 404s,
// a <picture> whose only <source> is dead, a console error, contrast against
// the colour actually painted behind the text: every one of those needs the
// page rendered, and several of them have shipped here before precisely
// because they were invisible to a text scan.
//
// IT MUST BE SERVED OVER HTTP AND NOT OPENED FROM DISK. The stylesheet link is
// root-absolute (/assets/ui.css), so under file:// it 404s, the page renders
// with no CSS at all, and the overflow check then reports about 95 fabricated
// failures on the home page alone. The runner starts .claude/server.js itself
// so this cannot be got wrong by whoever runs it.
//
// THE OVERFLOW TEST IS THE ONE WORTH READING CLOSELY. "right edge past the
// viewport" on its own flags every carousel on the site, because a horizontal
// shelf is SUPPOSED to extend past the fold; it is inside a scroller. So an
// element only counts when nothing between it and the root clips or scrolls.
// That single condition is the difference between a useful report and 300
// lines of noise.
//
// NO DEPENDENCIES ON PURPOSE. There is no node_modules in this repo and adding
// one for a check script would be the largest thing in the tree. Node 24 ships
// a global WebSocket, which is all the Chrome DevTools Protocol needs.

import { spawn } from "node:child_process";
import { readdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { join, dirname, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PUB = join(ROOT, "public");
const PORT = 4599;
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const argv = process.argv.slice(2);
const arg = (n, d) => { const i = argv.indexOf(n); return i === -1 ? d : argv[i + 1]; };
const WIDTHS = (arg("--widths", "390,768,1440")).split(",").map(Number);
const ONLY = arg("--only", "");
const ALL = argv.includes("--all");
// Drive a remote origin instead of the local static server. Trailing slash is
// stripped so callers can pass either form without producing a double slash.
const BASE = arg("--base", "").replace(/\/$/, "");
// --cdp <port>: Chrome's debugging port, 9333 by default. A full sweep is about
// 4,600 renders and outlasts a one hour job, so it is run as parallel batches
// (--only), and two batches on one port kill each other's browser.
const CDP = Number(arg("--cdp", "9333"));
// A --base on this machine is a local copy, not somebody else's CDN, so it gets
// the local settle times.
const REMOTE = !!BASE && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|$)/.test(BASE);
// --tabs <n>: pages open at once in the one Chrome. The waits are mostly idle, so
// four tabs finish in about a quarter of the time. Keep it at 1 for a live site.
const TABS = Math.max(1, Number(arg("--tabs", "1")));
// --out <file>: where the full JSON goes, so parallel batches keep their own.
const OUT = arg("--out", join(ROOT, ".cache/qa-sweep.json"));
const ORIGIN = BASE || `http://127.0.0.1:${PORT}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- page list
async function pages() {
  // THE WHOLE TREE IS ALWAYS WALKED, and --all only decides how much of it to
  // sweep. Walking is a few readdir calls over 1,491 files and costs nothing
  // next to a single render, and having the full list in hand is what lets
  // --only be checked instead of trusted.
  const all = [];
  const walk = async (dir) => {
    for (const e of await readdir(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) { await walk(p); continue; }
      if (!e.name.endsWith(".html")) continue;
      all.push("/" + relative(PUB, p));
    }
  };
  await walk(PUB);
  all.sort();

  if (ONLY) {
    // A --only TOKEN THAT NAMES NO PAGE USED TO SWEEP A 404. The path was built
    // from the token by string surgery and handed straight to Chrome, so
    // `--only 151` asked for /151.html -- which does not exist, because the
    // page a person means by "151" is /sets/151.html. The server answered 404,
    // Chrome rendered the error body, and the audit reported it as a page with
    // no <h1>. That is the good outcome. The bad one is a 404 body that
    // happens to pass every check, which reports a page as CLEAN when it was
    // never loaded, and that is a checker lying about coverage.
    const missing = [];
    const want = ONLY.split(",")
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => {
        const bare = t.replace(/^\/|\.html$/g, "");
        const exact = `/${bare}.html`;
        if (all.includes(exact)) return exact;
        // A bare name matches a page anywhere in the tree, so "151" finds
        // /sets/151.html and the caller gets what they plainly meant.
        const hits = all.filter((p) => p.endsWith(`/${bare}.html`));
        if (hits.length === 1) return hits[0];
        missing.push({ token: t, hits });
        return null;
      })
      .filter(Boolean);

    if (missing.length) {
      for (const m of missing) {
        if (m.hits.length > 1) {
          process.stderr.write(`--only ${m.token}: ambiguous, matches ${m.hits.length} pages\n`);
          for (const h of m.hits.slice(0, 8)) process.stderr.write(`    ${h}\n`);
          if (m.hits.length > 8) process.stderr.write(`    ...and ${m.hits.length - 8} more\n`);
        } else {
          process.stderr.write(`--only ${m.token}: no such page\n`);
        }
      }
      process.exit(2);
    }
    return want;
  }

  // Without --all the sweep stays on the root pages, which is the default it
  // has always had: one page per template, and the templates live at the root.
  return ALL ? all : all.filter((p) => !p.slice(1).includes("/"));
}

// ---------------------------------------------------------------- chrome
let chrome, profile;
async function startChrome() {
  profile = await mkdtemp(join(tmpdir(), "qa-chrome-"));
  chrome = spawn(CHROME, [
    "--headless=new", `--remote-debugging-port=${CDP}`, `--user-data-dir=${profile}`,
    "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--hide-scrollbars", "--force-device-scale-factor=1", "--force-color-profile=srgb",
    "about:blank",
  ], { stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${CDP}/json/version`);
      if (r.ok) return (await r.json()).webSocketDebuggerUrl;
    } catch {}
    await sleep(100);
  }
  throw new Error("Chrome did not open a debugging port");
}

// A minimal CDP client. One socket, one id counter, promises keyed by id.
function cdp(url) {
  const ws = new WebSocket(url);
  const waiting = new Map();
  const api = { onEvent: null };
  let id = 0;
  const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && waiting.has(m.id)) {
      const { res, rej } = waiting.get(m.id); waiting.delete(m.id);
      m.error ? rej(new Error(m.error.message)) : res(m.result);
    } else if (m.method) api.onEvent?.(m);
  };
  return Object.assign(api, {
    ready,
    send(method, params = {}, sessionId) {
      const mid = ++id;
      return new Promise((res, rej) => {
        waiting.set(mid, { res, rej });
        ws.send(JSON.stringify({ id: mid, method, params, sessionId }));
        setTimeout(() => { if (waiting.has(mid)) { waiting.delete(mid); rej(new Error(method + " timed out")); } }, 30000);
      });
    },
    close: () => ws.close(),
  });
}

// An uncaught exception or a console.error, as one line, else null. Until
// 22 December 2026 the handler these reach was an empty function, so the sweep
// said nothing about scripts while its header claimed it did.
function pageError(m) {
  if (m.method === "Runtime.exceptionThrown") {
    const d = m.params.exceptionDetails;
    return String(d.exception?.description || d.text).split("\n").slice(0, 2).join(" ").slice(0, 220);
  }
  // A failed request to our own host is a broken file. Other hosts are left to the
  // image check, since a card scan host answering 404 is handled by a fallback.
  if (m.method === "Network.responseReceived" && m.params.response.status >= 400 && m.params.response.url.startsWith(ORIGIN))
    return `HTTP ${m.params.response.status} ${m.params.response.url.slice(ORIGIN.length)}`;
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
    return "console.error: " + m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 200);
  return null;
}

// ------------------------------------------------------- the in-page audit
// Runs inside the page. Returns plain JSON. Keep it self-contained: it is
// stringified and evaluated, so it closes over nothing from this module.
const AUDIT = `(() => {
  const de = document.documentElement;
  const vw = de.clientWidth;
  const out = { w: vw, overflow: [], images: [], contrast: [], headings: [], tap: [], misc: [] };

  const name = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += '#' + el.id;
    else if (el.className && typeof el.className === 'string') s += '.' + el.className.trim().split(/\\s+/).slice(0,2).join('.');
    return s;
  };

  // OVERFLOW. Only counts when nothing between the element and the root clips
  // or scrolls, which is what separates a real burst-out from a carousel.
  for (const el of document.querySelectorAll('body *')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const over = Math.round(r.right - vw);
    if (over <= 1) continue;
    let p = el.parentElement, clipped = false;
    while (p && p !== de) {
      const s = getComputedStyle(p);
      if (s.overflowX !== 'visible' || s.overflow !== 'visible') { clipped = true; break; }
      p = p.parentElement;
    }
    if (!clipped) out.overflow.push({ el: name(el), over, text: (el.textContent||'').trim().slice(0,60) });
  }

  // SIZES THAT PICK THE WRONG FILE. A sizes attribute is a promise about a
  // box that ui.css actually decides, and when the two drift apart nothing
  // breaks: the page just downloads a bigger rendition than it draws. That is
  // how the home page's trophy and its ten rip slides spent 6 October 2026
  // taking the 560w pack (~60KB) into a 297-364px box at every DPR 1 desktop
  // width, where the 400w one (~41KB) covers it: PageSpeed's "Improve image
  // delivery", and the LCP image among them. Their declarations had been
  // MEASURED, in August; the layout moved later and the numbers stayed.
  // So this reads the declaration the way the browser does and asks the only
  // question that costs anything: at DPR 1 or 2, does it choose a different
  // file than the real box would? Over by a few pixels is not reported, since
  // it lands on the same candidate. Under is reported too, because that one
  // is a blurry picture rather than a heavy one.
  {
    const probe = document.createElement('div');
    probe.style.cssText = 'position:absolute;visibility:hidden;height:0;pointer-events:none';
    document.body.appendChild(probe);
    const declared = (s) => {
      for (const part of s.split(/,(?![^(]*\\))/)) {
        const p = part.trim();
        const m = p.match(/^(\\([^()]*\\)(?:\\s+and\\s+\\([^()]*\\))*)\\s+(.+)$/);
        if (m && !matchMedia(m[1]).matches) continue;
        probe.style.width = m ? m[2] : p;
        return probe.getBoundingClientRect().width;
      }
      return 0;
    };
    for (const img of document.images) {
      const src = img.parentElement && img.parentElement.tagName === 'PICTURE'
        ? img.parentElement.querySelector('source') : null;
      const attr = (el, a) => el && (el.getAttribute(a) || el.getAttribute('data-pack' + a));
      const sizes = attr(src, 'sizes') || attr(img, 'sizes');
      const set = attr(src, 'srcset') || attr(img, 'srcset');
      if (!sizes || !set || /\\bauto\\b/.test(sizes)) continue;
      const box = img.getBoundingClientRect().width;
      if (!box) continue;
      const ws = [...set.matchAll(/(\\d+)w/g)].map((m) => +m[1]).sort((a, b) => a - b);
      if (ws.length < 2) continue;
      // CHROMIUM'S OWN RULE, NOT "THE FIRST ONE BIG ENOUGH". Between two
      // candidates it takes the smaller unless the screen's density reaches
      // their geometric mean (HTMLSrcsetParser's selection logic), so a 279px
      // box at DPR 2 gets the 560w file: 2.0 is under the 2.39 mean of 560 and 810.
      // The naive rule reported that box as taking 810w; Chrome does not.
      const pick = (slot, dpr) => {
        const den = ws.map((w) => w / slot);
        let i = 0;
        for (; i < den.length - 1; i++) {
          if (den[i + 1] < dpr) continue;
          const gm = Math.sqrt(den[i] * den[i + 1]);
          if ((dpr <= 1 && dpr > den[i]) || dpr >= gm) return ws[i + 1];
          break;
        }
        return ws[i];
      };
      const d = declared(sizes);
      for (const dpr of [1, 2]) {
        const want = pick(box, dpr), got = pick(d, dpr);
        if (want === got) continue;
        // ONLY WHEN THE OTHER FILE WOULD ACTUALLY DO, which is what the first
        // run over 392 pages taught. A rip page's hit card is a 188px box with
        // only TCGdex's 245w and 600w behind it: declared 194, Chrome takes
        // 600 at DPR 2, and by its own rule the true box "should" take 245,
        // which is 0.65 of the 376 pixels it needs. That is a softer picture
        // passed off as a saving, 144 times. So over is reported only when
        // the smaller file still covers the box, and two candidates within
        // 10% of each other (a set logo's 264w against 275w) are not a finding.
        const lo = Math.min(want, got), hi = Math.max(want, got);
        if (lo >= hi * 0.9) continue;
        if (got > want && want < box * dpr) continue;
        out.images.push({ kind: got > want ? 'sizes-over' : 'sizes-under', el: name(img),
          dpr, box: Math.round(box), declared: Math.round(d), takes: got, needs: want });
        break;
      }
    }
    probe.remove();
  }

  // IMAGES. A loaded <img> with naturalWidth 0 is a 404 or a decode failure.
  // <picture> is checked separately because it does NOT fall back when a
  // matching <source> is dead: the browser commits to that source and paints
  // an empty box, so the <img> underneath never gets a chance.
  for (const img of document.images) {
    // STILL CARRYING data-packsrc MEANS NOT ASKED FOR YET, NOT BROKEN.
    // Pack art is hydrated by assets/packplayer.js when a slide is actually
    // reachable: it skips anything with no laid-out box, so a hidden slide
    // keeps its data- attributes until the reader scrolls or hits an arrow.
    // At 390px the carousels run 'is-static' and show slide 0 only, so eight
    // of them never load at all, on purpose. Counting those as 404s reported
    // eight failures on the home page that were the performance work doing
    // its job. An image that HAS been given a src and still fails is caught
    // by the same test below, which is the case actually worth knowing about.
    if (img.hasAttribute('data-packsrc')) continue;
    // src="" IS A PLACEHOLDER A SCRIPT FILLS IN, NOT A 404. hall.html's
    // lightbox ships <img id="lbImg" src="" alt=""> inside a display:none
    // dialog and gets its src when a card is clicked. An empty src resolves
    // against the document, so currentSrc reads back as the page's own URL
    // and the naive test called the page a broken image on all three widths.
    // Requiring a real src and a real box removes the whole class.
    const rawSrc = img.getAttribute('src');
    const r = img.getBoundingClientRect();
    const laidOut = r.width > 0 && r.height > 0;
    if (rawSrc && img.complete && img.naturalWidth === 0 && laidOut) {
      out.images.push({ kind: 'broken', src: img.currentSrc || img.src || '(no src)', el: name(img),
        inPicture: !!img.closest('picture') });
    }
    if (!img.hasAttribute('alt')) out.images.push({ kind: 'no-alt', src: img.currentSrc || img.src, el: name(img) });
    // A decorative alt="" is fine; a link whose only content is an alt="" image is not.
    // A LINK REMOVED FROM THE ACCESSIBILITY TREE CANNOT BE AN UNLABELLED LINK.
    // upcoming.html wraps each product shot in a[tabindex=-1][aria-hidden=true]
    // pointing at the same url as the properly labelled text link beside it,
    // which is the correct way to publish a redundant image link. Flagging all
    // fourteen of them as missing a name reported the fix as the fault.
    const a = img.closest('a');
    const hidden = a && (a.getAttribute('aria-hidden') === 'true' || a.closest('[aria-hidden=true]'));
    if (a && !hidden && img.getAttribute('alt') === '' && !a.getAttribute('aria-label') && !a.textContent.trim()) {
      out.images.push({ kind: 'unlabelled-link', href: a.getAttribute('href'), el: name(img) });
    }
  }

  // HEADING ORDER. One h1, and no skipped level on the way down.
  const hs = [...document.querySelectorAll('main h1, main h2, main h3, main h4, main h5, main h6')];
  // THE h1 IS NOT ALWAYS IN <main>. /index.html's h1 is the header brand
  // lockup, which is deliberate: that page has no visible page title of its
  // own, so the element already on screen was promoted rather than a heading
  // invented. Counting only inside <main> reported it as having none, which is
  // the checker being wrong about a correct page. Count h1 over the DOCUMENT
  // and keep the SKIPPED-LEVEL check scoped to <main>, where the outline
  // actually matters.
  const h1s = document.querySelectorAll('h1').length;
  if (h1s !== 1) out.headings.push({ kind: 'h1-count', n: h1s });
  let prev = 0;
  for (const h of hs) {
    const lvl = +h.tagName[1];
    if (prev && lvl > prev + 1) out.headings.push({ kind: 'skip', from: prev, to: lvl, text: h.textContent.trim().slice(0,50) });
    prev = lvl;
  }

  // TAP TARGETS, phone only. 24px is the WCAG 2.2 AA minimum.
  if (vw <= 500) {
    for (const el of document.querySelectorAll('main a, main button, main [role=button], main summary')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (getComputedStyle(el).display === 'inline') continue; // inline links inside prose are exempt
      // WCAG 2.2 target size is 24x24, but a link that is 314px wide and 23px
      // tall is not a target anybody misses, and flagging every decklist row
      // buried the real findings under 200 lines. A target fails only when it
      // is small in one axis AND not generous in the other.
      if ((r.height < 24 && r.width < 44) || (r.width < 24 && r.height < 44)) {
        out.tap.push({ el: name(el), w: Math.round(r.width), h: Math.round(r.height), text: el.textContent.trim().slice(0,40) });
      }
    }
  }
  // CONTRAST, against the colour actually painted behind the text rather than
  // the one the token says. The 18 August repaint broke 21 logos exactly this
  // way: the token name did not change, its value did, and nothing flagged it.
  const lum = (c) => {
    const [r,g,b] = c;
    const f = (v) => { v /= 255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
    return 0.2126*f(r) + 0.7152*f(g) + 0.0722*f(b);
  };
  const parse = (s) => { const m = s.match(/[\d.]+/g); return m ? m.slice(0,3).map(Number).concat(m[3] !== undefined ? +m[3] : 1) : null; };
  const bgOf = (el) => {
    let p = el;
    while (p && p !== de.parentElement) {
      const c = parse(getComputedStyle(p).backgroundColor);
      if (c && c[3] > 0.95) return c;
      p = p.parentElement;
    }
    return [255,255,255,1];
  };
  const seen = new Set();
  for (const el of document.querySelectorAll('main p, main li, main dd, main dt, main span, main b, main a, main h1, main h2, main h3, main h4')) {
    // Only elements holding their own text, so a wrapper is not judged twice.
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim().length > 3);
    if (!own) continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) continue;
    const st = getComputedStyle(el);
    if (st.visibility === 'hidden' || st.opacity === '0') continue;
    const fg = parse(st.color); if (!fg || fg[3] < 0.95) continue;
    const bg = bgOf(el);
    const L1 = lum(fg), L2 = lum(bg);
    const ratio = (Math.max(L1,L2) + 0.05) / (Math.min(L1,L2) + 0.05);
    const px = parseFloat(st.fontSize);
    const bold = (parseInt(st.fontWeight,10) || 400) >= 700;
    const large = px >= 24 || (bold && px >= 18.66);
    const need = large ? 3 : 4.5;
    if (ratio + 0.005 < need) {
      const key = name(el) + '|' + st.color + '|' + Math.round(px);
      if (seen.has(key)) continue;
      seen.add(key);
      out.contrast.push({ el: name(el), ratio: +ratio.toFixed(2), need, px: Math.round(px),
        fg: st.color, bg: 'rgb(' + bg.slice(0,3).join(',') + ')', text: el.textContent.trim().slice(0,50) });
    }
  }

  return out;
})()`;

// ---------------------------------------------------------------- the run
// No local server when a remote origin was named: starting one would bind a
// port for nothing and, worse, make a passing run look like it proved something
// about the deploy when it had quietly served public/ instead.
const server = BASE ? null : spawn("node", [join(ROOT, ".claude/server.js")], {
  cwd: ROOT, stdio: "ignore", env: { ...process.env, PORT: String(PORT) },
});
process.on("exit", () => { try { server?.kill(); chrome?.kill(); } catch {} });

async function main() {
  // Wait for the static server before Chrome, so no page can load half-served.
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(`${ORIGIN}/index.html`)).ok) break; } catch {}
    await sleep(100);
  }
  if (REMOTE) console.log(`sweeping the DEPLOYED site at ${BASE}, not public/`);
  const wsUrl = await startChrome();
  const browser = cdp(wsUrl);
  await browser.ready;

  const list = await pages();
  const results = [];
  let n = 0;
  // Events carry the tab they came from, so an error is charged to its own page.
  const handlers = new Map();
  browser.onEvent = (m) => handlers.get(m.sessionId)?.(m);
  const queue = list.flatMap((path) => WIDTHS.map((width) => ({ path, width })));

  const worker = async () => {
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (m, p) => browser.send(m, p, sessionId);
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");

  // Polls the page instead of sleeping a fixed time: quick pages finish quickly
  // and a slow one is not read half loaded.
  const until = async (expression, max) => {
    for (const end = Date.now() + max; Date.now() < end; await sleep(60)) {
      const v = await send("Runtime.evaluate", { expression, returnByValue: true }).catch(() => null);
      if (v?.result?.value === true) return;
    }
  };

  for (let job; (job = queue.shift()); ) {
      try {
      const { path, width } = job;
      await send("Emulation.setDeviceMetricsOverride", {
        width, height: 900, deviceScaleFactor: 1, mobile: width <= 500,
      });
      const errors = [];
      // Console and network failures are collected per page load.
      handlers.set(sessionId, (m) => {
        const e = pageError(m);
        if (e) errors.push(e);
      });
      await send("Page.navigate", { url: `${ORIGIN}${path}` });
      // Settle: load event, then lazy images near the top, then a paint.
      // A remote origin needs longer: these are real round trips to a CDN, and
      // a short settle reports a half-loaded page as a broken one.
      await until(`document.readyState === "complete" && location.href !== "about:blank"`, 6000);
      await sleep(REMOTE ? 900 : 200);
      // Force every lazy image to commit so a 404 cannot hide below the fold.
      await send("Runtime.evaluate", {
        expression: `document.querySelectorAll('img[loading=lazy]').forEach(i=>i.loading='eager');`,
      });
      await until(`[...document.images].every((i) => i.complete)`, REMOTE ? 6000 : 3000);
      await sleep(150);
      let { result } = await send("Runtime.evaluate", {
        expression: AUDIT, returnByValue: true, awaitPromise: false,
      });

      /* A PAGE THAT DID NOT LOAD IS NOT A PAGE WITH DEFECTS, and told apart the
         two look identical in the report. A remote sweep of garbagerips.com
         came back with three findings on /pokemon/emboar.html at 390 and NONE
         anywhere else: an image with no alt whose src was a base64 data: URI, an
         unlabelled link to "/", and zero h1s. That is Chrome's own network error
         page, measured as if it were the site. The real page fetched 200 with
         exactly one h1 on three consecutive tries.

         EVERY PAGE THIS SITE SERVES LINKS ui.css, so its absence means the
         document in front of us is not ours. Retry once, with a longer settle,
         and only believe the second reading. Local runs effectively never hit
         this; a run over somebody else's CDN will. */
      const loaded = await send("Runtime.evaluate", {
        expression: `!!document.querySelector('link[href*="ui.css"]')`,
        returnByValue: true,
      });
      if (loaded?.result?.value === false) {
        process.stderr.write(`  retrying ${path}@${width}: no stylesheet, the page did not load\n`);
        await send("Page.navigate", { url: `${ORIGIN}${path}` });
        await sleep(2500 + (REMOTE ? 1500 : 0));
        await send("Runtime.evaluate", {
          expression: `document.querySelectorAll('img[loading=lazy]').forEach(i=>i.loading='eager');`,
        });
        await sleep(600);
        ({ result } = await send("Runtime.evaluate", {
          expression: AUDIT, returnByValue: true, awaitPromise: false,
        }));
      }
      if (result?.value) results.push({ path, width, ...result.value, errors: [...new Set(errors)].map((text) => ({ text })) });
      n++;
      if (n % 25 === 0) process.stderr.write(`  ${n}/${list.length * WIDTHS.length}\n`);
      } catch (e) {
        // A busy machine makes a render time out. Two more tries, then it stops the
        // run: a page that was never measured must not be reported as clean.
        job.tries = (job.tries || 0) + 1;
        if (job.tries > 2) throw new Error(`${job.path}@${job.width}: ${e.message}`);
        process.stderr.write(`  retrying ${job.path}@${job.width}: ${e.message}\n`);
        queue.push(job);
      }
  }
  };
  await Promise.all(Array.from({ length: TABS }, worker));
  // Tabs finish out of order; the report reads in page order.
  results.sort((x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : x.width - y.width));

  await writeFile(OUT, JSON.stringify(results, null, 1));
  report(results, list.length);
  browser.close();
  server?.kill();
  // WAIT FOR CHROME TO ACTUALLY BE GONE BEFORE DELETING WHAT IT IS WRITING IN.
  // kill() only delivers the signal; Chrome then flushes Default/ on its way
  // out, and rm racing that flush is what printed
  //   ENOTEMPTY: directory not empty, rmdir '.../qa-chrome-XXXX/Default'
  // at the end of an otherwise clean sweep, and left the profile behind every
  // time. 24 of them had piled up in the temp dir before anyone looked.
  //
  // RACED AGAINST A TIMEOUT so a Chrome that refuses to die cannot hang a
  // sweep that has already printed its report. If that happens the profile
  // leaks, which is the old behaviour and no worse than it.
  chrome.kill();
  await Promise.race([once(chrome, "exit"), sleep(5000)]);
  await rm(profile, { recursive: true, force: true });
}

function report(results, pageCount) {
  const bucket = (k) => {
    const m = new Map();
    for (const r of results) for (const item of r[k] || []) {
      const key = JSON.stringify(item);
      if (!m.has(key)) m.set(key, { item, where: [] });
      m.get(key).where.push(`${r.path}@${r.width}`);
    }
    return [...m.values()];
  };
  const S = [];
  const say = (s) => S.push(s);

  say(`\nQA SWEEP: ${pageCount} pages x ${WIDTHS.join(", ")}px = ${results.length} renders\n`);

  for (const [key, label] of [
    ["overflow", "HORIZONTAL OVERFLOW (nothing clips it before the root)"],
    ["images", "IMAGES"],
    ["contrast", "TEXT CONTRAST BELOW WCAG AA"],
    ["errors", "JAVASCRIPT ERRORS"],
    ["headings", "HEADING STRUCTURE"],
    ["tap", "TAP TARGETS UNDER 24px (390px only)"],
  ]) {
    const rows = bucket(key);
    say(`${label}: ${rows.length === 0 ? "clean" : rows.length + " distinct"}`);
    for (const { item, where } of rows.slice(0, 40)) {
      say(`   ${JSON.stringify(item)}`);
      say(`      ${where.length} render(s): ${where.slice(0, 6).join(" ")}${where.length > 6 ? " ..." : ""}`);
    }
    if (rows.length > 40) say(`   ... and ${rows.length - 40} more, see .cache/qa-sweep.json`);
    say("");
  }
  const clean = ["overflow", "images", "contrast", "errors", "headings", "tap"].every((k) => bucket(k).length === 0);
  say(clean ? "no browser-visible defects found" : "defects above; full detail in .cache/qa-sweep.json");
  console.log(S.join("\n"));
}

main().catch((e) => { console.error(e); server?.kill(); chrome?.kill(); process.exit(1); });

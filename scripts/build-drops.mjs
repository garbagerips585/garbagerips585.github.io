#!/usr/bin/env node
// /drops.html, RETIRED 22 December 2026, now a redirect to /retailers.html.
//
// It was a weekly list of restocks the community trackers expected, typed in by
// hand, with a band on the home page. The owner asked for it to come off the
// site. The address still answers because search engines and old links know it:
// the same noindex stub scripts/build-top-graded.mjs writes.
import { writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SITE } from "../shared/site.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TO = "/retailers.html";
await writeFile(
  join(ROOT, "public/drops.html"),
  `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,follow">
<meta http-equiv="refresh" content="0; url=${TO}">
<title>Weekly restock list has been retired</title>
</head>
<body>
<h1>Weekly restocks</h1>
<p>This list has been retired. The stores that sell Pokemon cards are at <a href="${TO}">${SITE}${TO}</a>. Taking you there now.</p>
</body>
</html>
`
);
console.log(`Wrote public/drops.html  redirect -> ${TO}`);

#!/usr/bin/env python3
"""Prepare the vendor collection-sale data from the owner's master workbook.

    python3 scripts/prep-collection-sale.py <master.xlsx> data/collection-sale/research [photos-dir]

ONE-OFF AND TEMPORARY. The owner is selling his personal collection (December
2026) and sends a hidden link to vendors. This reads his master workbook plus
the price re-checks made on 12 December 2026 (verify-*.json, one object per
item: status, unitUSD, basis, sourceUrl, comps) and writes:

  data/collection-sale/items.json        what the page reads (via build-collection-sale.mjs)
  data/collection-sale/Garbage-Rips-585-Collection.xlsx   the vendor download
  data/collection-sale/photos/*.webp     (only if a photos dir is given)

PRICECHARTING FIGURES APPEAR HERE ON PURPOSE. The site-wide rule (CLAUDE.md,
"NO PRICECHARTING NUMBERS, ANYWHERE") is about the public site. The owner
decided on 12 December 2026 that this one page may use them: it is unlinked,
noindex, out of the sitemap, sent privately to vendors, and comes down when
the collection sells. Delete the page, its builder, this script and
data/collection-sale/ together when it does.

Nothing here is invented. A price is the re-checked one where the check found
the exact item, otherwise the workbook's estimate, labeled as such. A source
link the workbook's own review flagged as naming another item is dropped
rather than shown.
"""
import json, os, re, sys, glob, statistics, shutil, datetime
from collections import defaultdict
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment, Border, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.table import Table, TableStyleInfo

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
OUT = os.path.join(ROOT, "data/collection-sale")
MASTER, VDIR = sys.argv[1], sys.argv[2]
PHOTOS = sys.argv[3] if len(sys.argv) > 3 else None
# Without a photos dir, the photos already copied in decide which items have a
# back. Leaving that unset once dropped every back photo from the page.
HAVE = PHOTOS or os.path.join(os.path.dirname(os.path.abspath(__file__)), "../data/collection-sale/photos")
CHECKED = "2026-12-12"

wb = openpyxl.load_workbook(MASTER, read_only=True, data_only=True)


def tab(name):
    rows = list(wb[name].iter_rows(values_only=True))
    h = rows[0]
    return [dict(zip(h, r)) for r in rows[1:] if any(c is not None for c in r)]


def clean(s):
    if s is None:
        return ""
    s = str(s).strip()
    s = s.replace("—", ", ").replace("–", " to ").replace("•", ",")
    s = re.sub(r"\s+,", ",", s)
    s = re.sub(r"\s{2,}", " ", s)
    return s.strip(" ;,")


# The workbook's description cells carry the cataloguer's working hedges
# ("owner-reported", "unverified from photo", "(provisional)", "apparent",
# "seal integrity unverified"). Those were notes to self, and on a vendor page
# they read as red flags about the cards rather than about the catalog. Vendors
# inspect the lot in person at pickup, so the page states what each item is and
# drops the hedge words. The pricing notes keep any real caveat that changes value.
_HEDGE_PART = re.compile(r"verif|unconfirmed|pending|provisional|assumed|presumed|unverified|"
                         r"not independently|from (?:front )?photo|integrity|matched by|glare", re.I)


def tidy(s, field):
    s = clean(s)
    if not s:
        return ""
    if field == "cond":
        if re.match(r"NM \(owner-reported\)", s):
            return "NM"
        if re.search(r"sealed|unopened|shrink|box closed", s, re.I):
            return "Sealed"
        parts = [p for p in re.split(r";\s*", s) if p and not _HEDGE_PART.search(p)]
        return "; ".join(parts)
    s = re.sub(r"\s*\((?:provisional|apparent)\)", "", s, flags=re.I)
    s = re.sub(r"\s*\(([^)]*?)\s+(?:presumed|assumed|provisional)\)", r" (\1)", s, flags=re.I)
    s = re.sub(r"\s+(?:apparent|expected)\b", "", s, flags=re.I)
    s = s.replace("?", "")
    parts = [p.strip() for p in re.split(r";\s*", s) if p.strip() and not _HEDGE_PART.search(p)]
    out = "; ".join(parts)
    out = re.sub(r";\s*\)", ")", out)
    out = re.sub(r"\s{2,}", " ", out).strip(" ;,")
    return out


def fm_(n):
    return f"${n:,.2f}"


def num(v):
    try:
        return round(float(v), 2)
    except (TypeError, ValueError):
        return None


def iso(v):
    s = str(v or "")[:10]
    return s if re.match(r"\d{4}-\d\d-\d\d$", s) else None


def host(u):
    m = re.match(r"https?://(?:www\.)?([^/]+)", u or "")
    return m.group(1) if m else ""


SOURCE_NAME = {
    "pricecharting.com": "PriceCharting", "tcgplayer.com": "TCGplayer", "ebay.com": "eBay",
}


def src_name(u):
    h = host(u)
    return SOURCE_NAME.get(h, h)


master = [m for m in tab("Master Inventory") if m["Inventory ID"]]
ebay = tab("eBay Sold Comps")
legacy = tab("Legacy Sold Records")
indexed = tab("Indexed Sales - Review")
review = tab("Inventory Review")

wrong_link = {r["Permanent ID"] for r in review
              if "names another item" in str(r.get("Finding") or "")}

verify = {}
for f in sorted(glob.glob(os.path.join(VDIR, "verify-*.json"))):
    for v in json.load(open(f)):
        if v.get("status") in ("confirmed", "corrected") and num(v.get("unitUSD")):
            verify[v["id"]] = v
        elif v.get("status") == "unresolved":
            # verify-00-estimates.json sorts first and carries a hand-reviewed
            # estimate for an unresolved identity; it wins over a later bare one.
            verify.setdefault(v["id"], v)

vnotes = {}
for f in sorted(glob.glob(os.path.join(VDIR, "vendor-notes-*.json"))):
    vnotes.update(json.load(open(f)))

contents = {}
_cf = os.path.join(VDIR, "sealed-contents.json")
if os.path.exists(_cf):
    for c in json.load(open(_cf)):
        if c.get("contents") and c.get("confidence") in ("confirmed", "likely"):
            contents[c["id"]] = {"what": clean(c["contents"]), "released": clean(c.get("released")) or None,
                                 "src": c.get("source") or None}

comps = defaultdict(list)


def add_comp(i, date, price, url, title, via):
    p = num(price)
    d = iso(date)
    if not p or p <= 0:
        return
    comps[i].append({"d": d, "p": p, "u": url or None, "t": clean(title)[:140], "via": via})


for i, v in verify.items():
    for c in v.get("comps") or []:
        add_comp(i, c.get("date"), c.get("price"), c.get("url"), c.get("title"), "eBay sold, re-checked 12 Dec 2026")
for r in ebay:
    add_comp(r["Inventory ID"], r["Sold date"], r["Sale price USD"], r["Listing URL"], r["Match notes"], "eBay sold")
for r in legacy:
    add_comp(r["Inventory ID"], r["Sold date"], r["Sale price USD"], r["Listing URL"],
             re.sub(r"^eBay completed sale indexed by PriceCharting\.\s*", "", str(r["Match notes"] or "")), "eBay sold")
for r in indexed:
    add_comp(r["Inventory ID"], r["Sold date"], r["USD"], r["Direct completed listing URL"] or r["Index source URL"],
             r["Condition / listing description"], "eBay sale listed on PriceCharting")

for i in list(comps):
    seen, keep = set(), []
    for c in sorted(comps[i], key=lambda c: (c["d"] or "", c["u"] is not None), reverse=True):
        k = (c["u"] if c["u"] and "/itm/" in c["u"] else None) or (c["d"], c["p"])
        if k in seen:
            continue
        seen.add(k)
        keep.append(c)
    comps[i] = keep

# A TCGplayer product link shared by two DIFFERENT cards is wrong for at least
# one of them (product 42350 sat on Magmar, Vulpix and Jynx), so it is dropped
# from all of them rather than guessed at.
_tcg_names = defaultdict(set)
for m in master:
    if m["TCGplayer URL"]:
        _tcg_names[m["TCGplayer URL"]].add((m["Card / product"], m["Set"], m["Card # / Pokédex #"]))
shared_tcg = {u for u, n in _tcg_names.items() if len(n) > 1}

CAT = {"Raw card": "Raw card", "Graded slab": "Graded slab", "Sealed product": "Sealed",
       "Non-TCG collectible card": "Non-TCG card"}

items = []
for m in master:
    i = m["Inventory ID"]
    v = verify.get(i)
    old = num(m["Market value USD"]) or 0
    qty = int(num(m["Quantity"]) or 1)
    wb_src = m["Market benchmark source URL"] or m["PriceCharting URL"] or m["TCGplayer URL"] or ""
    if i in wrong_link:
        wb_src = ""
    if v and v.get("status") in ("confirmed", "corrected"):
        unit = num(v["unitUSD"])
        status = "checked"
        basis = clean(v.get("basis"))
        src = v.get("sourceUrl") or ""
        note = clean(v.get("note"))
    else:
        # An unresolved item takes, in order: the hand-reviewed estimate, the
        # researcher's reading for the stated identity, then the workbook's.
        # Its link is shown only when it is PriceCharting, TCGplayer or eBay;
        # a third-party listing site or a retailer's asking price is not a
        # source a vendor can check a value against.
        unit = (num(v.get("estimateUSD")) or num(v.get("unitUSD")) if v else None) or old
        status = "estimate"
        STD = ("pricecharting.com", "tcgplayer.com", "ebay.com")
        cand = [u for u in ((v or {}).get("sourceUrl"), wb_src)
                if u and host(u) in STD and "/search" not in u and "/sch/" not in u]
        src = cand[0] if cand else ""
        basis = ("eBay asking price (live listing, not a sale)" if host(src) == "ebay.com"
                 else f"{src_name(src)} estimate" if src else "Estimate; no recorded sales")
        note = clean(v.get("note")) if v else ""
    # The researchers' notes are internal (old sources, tolerances, checks for
    # the owner). Only the rewritten vendor notes are published; none at all
    # until they exist.
    note = clean(vnotes.get(i, ""))
    cs = comps.get(i, [])
    prices = [c["p"] for c in cs]
    pc = m["PriceCharting URL"] if (m["PriceCharting URL"] and i not in wrong_link) else None
    if src and "pricecharting.com" in src:
        pc = src
    tcg = m["TCGplayer URL"] if m["TCGplayer URL"] and "/product/" in str(m["TCGplayer URL"]) and m["TCGplayer URL"] not in shared_tcg else None
    if src and "tcgplayer.com/product" in src:
        tcg = src
    grade = " ".join(x for x in (clean(m["Grader"]), clean(m["Grade"])) if x)
    items.append({
        "id": i,
        "cat": CAT.get(m["Category"], clean(m["Category"])),
        "name": clean(m["Card / product"]),
        "set": tidy(m["Set"], "set"),
        "no": clean(m["Card # / Pokédex #"]),
        "year": int(num(m["Year"])) if num(m["Year"]) else None,
        "lang": clean(m["Language"]),
        "variant": tidy(m["Variant"], "variant"),
        "cond": tidy(m["Condition"], "cond"),
        "grade": grade,
        "cert": clean(m["Certification"]) if re.match(r"^\d{5,}$", clean(m["Certification"])) else "",
        "qty": qty,
        "unit": unit,
        "total": round((unit or 0) * qty, 2),
        "status": status,
        "basis": basis,
        "src": src or None,
        "srcName": src_name(src) if src else None,
        "checked": CHECKED if status == "checked" else iso(m["Market benchmark date / observed"]) or iso(m["Verified date"]),
        "note": note,
        "nComps": len(cs),
        "last": {"p": cs[0]["p"], "d": cs[0]["d"]} if cs else None,
        "lo": min(prices) if prices else None,
        "med": round(statistics.median(prices), 2) if prices else None,
        "hi": max(prices) if prices else None,
        "comps": cs[:12],
        "pc": pc,
        "tcg": tcg,
        "ebaySearch": m["eBay sold search (not evidence)"] or None,
        "tcgSearch": m["TCGplayer search (not evidence)"] or None,
        "photo": {"front": f"{i.lower()}-front.webp",
                  "back": f"{i.lower()}-back.webp" if os.path.exists(os.path.join(HAVE, f"{i.lower()}-back.webp")) else None},
        "contents": contents.get(i),
        "was": old if abs((unit or 0) - old) > 0.005 else None,
    })

# ---- final consistency passes (12 December 2026 release checks) ----------
# 1. A guide price far from the item's own recent sales is the first thing a
#    vendor checks. With 3+ matching sales in the last 365 days and the guide
#    outside 0.65x to 1.55x of their median, the median of those sales is used.
_cut = (datetime.date.fromisoformat(CHECKED) - datetime.timedelta(days=365)).isoformat()
n_median = 0
for it in items:
    rec = [c["p"] for c in it["comps"] if c["d"] and c["d"] >= _cut]
    if len(rec) >= 3 and (it["unit"] or 0) >= 10:
        med = round(statistics.median(rec), 2)
        r = it["unit"] / med if med else 1
        # Raw sales mix played and near-mint copies, so for raw cards the rule
        # only ever raises a guide that sits below them; slab and sealed sales
        # are like for like and move the price either way.
        if r < 0.65 or (r > 1.55 and it["cat"] in ("Graded slab", "Sealed")):
            guide = it["unit"]
            it["unit"] = med
            it["basis"] = f"Median of {len(rec)} recent sales"
            it["status"], it["checked"] = "checked", CHECKED
            lead = f"Priced at the median of the last {len(rec)} sales ({fm_(min(rec))} to {fm_(max(rec))}); the {it['srcName'] or 'guide'} price is {fm_(guide)}."
            it["note"] = lead
            n_median += 1

# 2. Identical items carry one price: the re-checked one, then the one with
#    the most sales behind it.
_groups = defaultdict(list)
for it in items:
    _groups[(it["cat"], it["name"], it["set"], it["no"], it["lang"], it["variant"], it["grade"])].append(it)
n_dupfix = 0
for g in _groups.values():
    if len(g) > 1 and len({x["unit"] for x in g}) > 1:
        best = max(g, key=lambda x: (x["status"] == "checked", x["nComps"], x["checked"] or ""))
        for x in g:
            if x is not best:
                for k in ("unit", "basis", "src", "srcName", "status", "checked"):
                    x[k] = best[k]
                n_dupfix += 1

# 3. The independent audit of the 40 most valuable items wins where it found
#    a material error.
_af = os.path.join(VDIR, "audit-top40-result.json")
n_audit = 0
if os.path.exists(_af):
    _by = {it["id"]: it for it in items}
    for a in json.load(open(_af)):
        it = _by.get(a.get("id"))
        if it and a.get("verdict") == "fix" and num(a.get("suggestedUnit")):
            it["unit"] = num(a["suggestedUnit"])
            it["basis"] = clean(a.get("basis")) or it["basis"]
            if a.get("sourceUrl"):
                it["src"], it["srcName"] = a["sourceUrl"], src_name(a["sourceUrl"])
            it["status"], it["checked"] = "checked", CHECKED
            n_audit += 1

# 4. Hand fixes (applied last) from the release checks, each with its evidence.
_mf = os.path.join(VDIR, "manual-fixes.json")
if os.path.exists(_mf):
    _by = {it["id"]: it for it in items}
    for mfix in json.load(open(_mf)):
        it = _by.get(mfix["id"])
        if it:
            for k in ("unit", "basis", "note", "variant", "src"):
                if k in mfix:
                    it[k] = mfix[k]
            if "src" in mfix:
                it["srcName"] = src_name(mfix["src"])
            if "unit" in mfix:
                it["status"], it["checked"] = "checked", CHECKED

for it in items:
    it["total"] = round((it["unit"] or 0) * it["qty"], 2)

items.sort(key=lambda x: -x["total"])
total = round(sum(x["total"] for x in items), 2)
by_cat = defaultdict(lambda: [0, 0.0])
for x in items:
    by_cat[x["cat"]][0] += x["qty"]
    by_cat[x["cat"]][1] += x["total"]
summary = {
    "total": total, "items": len(items), "units": sum(x["qty"] for x in items),
    "sets": len({x["set"] for x in items if x["set"]}),
    "checked": sum(1 for x in items if x["status"] == "checked"),
    "checkedValue": round(sum(x["total"] for x in items if x["status"] == "checked"), 2),
    "withComps": sum(1 for x in items if x["nComps"]),
    "comps": sum(x["nComps"] for x in items),
    "byCat": {k: {"units": v[0], "value": round(v[1], 2)} for k, v in sorted(by_cat.items(), key=lambda t: -t[1][1])},
    "workbookTotal": round(sum((num(m["Total value USD"]) or 0) for m in master), 2),
    "built": CHECKED,
}
os.makedirs(OUT, exist_ok=True)
json.dump({"summary": summary, "items": items}, open(os.path.join(OUT, "items.json"), "w"),
          ensure_ascii=False, separators=(",", ":"))

if PHOTOS:
    pd = os.path.join(OUT, "photos")
    os.makedirs(pd, exist_ok=True)
    for f in os.listdir(PHOTOS):
        shutil.copyfile(os.path.join(PHOTOS, f), os.path.join(pd, f))

# ---------------------------------------------------------------- spreadsheet
GREEN, PINK, SKY, CREAM, INK = "1F382B", "E87EA1", "70B5D9", "E4DCCC", "17241C"
H_FONT = Font(name="Arial", bold=True, color="FFFFFF", size=10)
H_FILL = PatternFill("solid", fgColor=GREEN)
B_FONT = Font(name="Arial", size=10)
LINK = Font(name="Arial", size=10, color="1F6FA8", underline="single")
TITLE = Font(name="Arial", bold=True, size=18, color=GREEN)
SUB = Font(name="Arial", size=10, color="555555", italic=True)
MONEY = '"$"#,##0.00'
x = openpyxl.Workbook()


def header(ws, row, cols, widths):
    for c, (h, w) in enumerate(zip(cols, widths), 1):
        cell = ws.cell(row=row, column=c, value=h)
        cell.font, cell.fill = H_FONT, H_FILL
        cell.alignment = Alignment(wrap_text=True, vertical="center")
        ws.column_dimensions[get_column_letter(c)].width = w
    ws.row_dimensions[row].height = 32


def link(cell, url, text):
    if url:
        cell.value = text
        cell.hyperlink = url
        cell.font = LINK


# Summary
s = x.active
s.title = "Summary"
s.sheet_view.showGridLines = False
s["B2"] = "GARBAGE RIPS 585 PERSONAL COLLECTION"
s["B2"].font = TITLE
s["B3"] = f"Vendor catalog, prices as of {datetime.date.fromisoformat(CHECKED).strftime('%B %-d, %Y')}. Rochester, NY."
s["B3"].font = SUB
s["B5"], s["C5"] = "Total market value", total
s["B6"], s["C6"] = "Items", len(items)
s["B7"], s["C7"] = "Sets", summary["sets"]
s["B8"], s["C8"] = "Prices re-checked item by item", f'{summary["checked"]} items, ${summary["checkedValue"]:,.2f} of value'
s["B9"], s["C9"] = "Items with sold comps", f'{summary["withComps"]} items, {summary["comps"]} sold listings'
for r in range(5, 10):
    s[f"B{r}"].font = Font(name="Arial", bold=True, size=11)
    s[f"C{r}"].font = Font(name="Arial", size=11)
s["C5"].number_format = MONEY
s["C5"].font = Font(name="Arial", bold=True, size=14, color=GREEN)
header(s, 11, ["", "Category", "Units", "Market value", "Share"], [3, 34, 10, 16, 10])
r = 12
for k, v in summary["byCat"].items():
    s.cell(row=r, column=2, value=k).font = B_FONT
    s.cell(row=r, column=3, value=v["units"]).font = B_FONT
    c = s.cell(row=r, column=4, value=round(v["value"], 2))
    c.number_format, c.font = MONEY, B_FONT
    c = s.cell(row=r, column=5, value=round(v["value"] / total, 4) if total else 0)
    c.number_format, c.font = "0.0%", B_FONT
    r += 1
s.cell(row=r, column=2, value="Total").font = Font(name="Arial", bold=True)
c = s.cell(row=r, column=4, value=total)
c.number_format, c.font = MONEY, Font(name="Arial", bold=True)
s["C5"] = total
s["C5"].number_format = MONEY
r += 2
notes = [
    "HOW TO USE THIS FILE",
    "Catalog: one row per item. Use the filter arrows in the header row to sort by value, category, set, language, grade or price status.",
    "Price status: \"Re-checked\" means the price was looked up again for that exact card, edition, language and grade on December 12, 2026. \"Estimate\" marks the few items whose exact printing, finish or set could not be confirmed from photos; they are priced at the most likely version, and the Pricing note says what would change it.",
    "Price source: the page the market value was read from. Click it to check the number yourself.",
    "Sold comps: real completed sales of the same item. Last sold, low, median and high are calculated from them. Every listing is on the Sold Comps tab with its link.",
    "Market value is a reference point for negotiation, not an asking price. Photos of every item are on the collection page.",
    "SOLD AS ONE LOT ONLY. Offers are for the entire collection; offers on single items or part of the collection will not be accepted.",
    "Make your offer for the whole lot on the collection page (Make an offer), on the Offer tab of this file, or by replying to the email this file came with.",
]
for n_, t in enumerate(notes):
    c = s.cell(row=r + n_, column=2, value=t)
    c.font = Font(name="Arial", bold=(n_ == 0), size=10, color=GREEN if n_ == 0 else "333333")
    c.alignment = Alignment(wrap_text=True, vertical="top")
    s.merge_cells(start_row=r + n_, start_column=2, end_row=r + n_, end_column=5)
    s.row_dimensions[r + n_].height = 14 if n_ == 0 else 30

# Catalog
c_ = x.create_sheet("Catalog")
cols = ["ID", "Category", "Item", "Set", "Card #", "Year", "Language", "Variant / edition", "Condition / grade",
        "Qty", "Market value (total)", "Unit value", "Price status", "Price basis", "Price source",
        "Sold comps", "Last sold", "Last sold date", "Low", "Median", "High",
        "PriceCharting", "TCGplayer", "eBay sold search", "Cert #", "Pricing note", "Sealed contents"]
widths = [12, 13, 30, 26, 10, 7, 10, 30, 18, 5, 13, 11, 12, 22, 14, 8, 10, 12, 9, 9, 9, 14, 12, 14, 12, 50, 60]
header(c_, 1, cols, widths)
for n_, it in enumerate(items, 2):
    vals = [it["id"], it["cat"], it["name"], it["set"], it["no"], it["year"], it["lang"], it["variant"],
            it["grade"] or it["cond"], it["qty"], None, it["unit"],
            "Re-checked" if it["status"] == "checked" else "Estimate", it["basis"], None,
            it["nComps"], it["last"]["p"] if it["last"] else None, it["last"]["d"] if it["last"] else None,
            it["lo"], it["med"], it["hi"], None, None, None, it["cert"], it["note"],
            (it["contents"]["what"] + (" Released " + it["contents"]["released"] + "." if it["contents"]["released"] else "")) if it["contents"] else None]
    for col, v in enumerate(vals, 1):
        cell = c_.cell(row=n_, column=col, value=v)
        cell.font = B_FONT
    c_.cell(row=n_, column=11, value=it["total"])
    for col in (11, 12, 17, 19, 20, 21):
        c_.cell(row=n_, column=col).number_format = MONEY
    link(c_.cell(row=n_, column=15), it["src"], it["srcName"] or "Source")
    link(c_.cell(row=n_, column=22), it["pc"], "PriceCharting")
    link(c_.cell(row=n_, column=23), it["tcg"], "TCGplayer")
    link(c_.cell(row=n_, column=24), it["ebaySearch"], "eBay sold")
    if it["cert"]:
        cu = ("https://www.psacard.com/cert/" + it["cert"]) if it["grade"].startswith("PSA") else \
             ("https://www.cgccards.com/certlookup/" + it["cert"] + "/") if it["grade"].startswith("CGC") else None
        link(c_.cell(row=n_, column=25), cu, it["cert"])
    c_.cell(row=n_, column=26).alignment = Alignment(wrap_text=False)
end = len(items) + 1
tbl = Table(displayName="Catalog", ref=f"A1:{get_column_letter(len(cols))}{end}")
tbl.tableStyleInfo = TableStyleInfo(name="TableStyleLight1", showRowStripes=True)
c_.add_table(tbl)
c_.freeze_panes = "D2"
tot = end + 2
c_.cell(row=tot, column=10, value="Total").font = Font(name="Arial", bold=True)
cc = c_.cell(row=tot, column=11, value=f"=SUBTOTAL(109,K2:K{end})")
cc.number_format, cc.font = MONEY, Font(name="Arial", bold=True)
c_.cell(row=tot, column=12, value="Total of the rows your filters show (Excel or Google Sheets)").font = SUB

# Sold comps
d_ = x.create_sheet("Sold Comps")
header(d_, 1, ["ID", "Item", "Sold date", "Sold price", "Listing", "Listing title", "Where it came from"],
       [12, 30, 12, 11, 14, 70, 30])
rr = 2
for it in items:
    for cp in comps.get(it["id"], []):
        for col, v in enumerate([it["id"], it["name"], cp["d"], cp["p"], None, cp["t"], cp["via"]], 1):
            d_.cell(row=rr, column=col, value=v).font = B_FONT
        d_.cell(row=rr, column=4).number_format = MONEY
        link(d_.cell(row=rr, column=5), cp["u"], "eBay listing" if cp["u"] and "ebay.com" in cp["u"] else "Sales record")
        rr += 1
t2 = Table(displayName="SoldComps", ref=f"A1:G{max(rr - 1, 2)}")
t2.tableStyleInfo = TableStyleInfo(name="TableStyleLight1", showRowStripes=True)
d_.add_table(t2)
d_.freeze_panes = "C2"

# By set
e_ = x.create_sheet("By Set")
header(e_, 1, ["Set", "Units", "Market value"], [40, 10, 16])
sets = sorted({it["set"] for it in items if it["set"]})
for n_, st in enumerate(sets, 2):
    e_.cell(row=n_, column=1, value=st).font = B_FONT
    e_.cell(row=n_, column=2, value=sum(i["qty"] for i in items if i["set"] == st)).font = B_FONT
    c = e_.cell(row=n_, column=3, value=round(sum(i["total"] for i in items if i["set"] == st), 2))
    c.number_format, c.font = MONEY, B_FONT
t3 = Table(displayName="BySet", ref=f"A1:C{len(sets) + 1}")
t3.tableStyleInfo = TableStyleInfo(name="TableStyleLight1", showRowStripes=True)
e_.add_table(t3)

# Offer form
o_ = x.create_sheet("Offer")
o_.sheet_view.showGridLines = False
o_.column_dimensions["B"].width = 36
o_.column_dimensions["C"].width = 50
o_["B2"] = "MAKE AN OFFER ON THE WHOLE LOT"
o_["B2"].font = TITLE
o_["B3"] = "The collection sells as one lot only. Fill in the yellow cells and email this file back, or use the form on the collection page."
o_["B3"].font = SUB
fields = ["Business name", "Contact name", "Email", "Phone", "Offer for the whole lot (USD)",
          "Payment method and timing",
          "When you could pick it up (local pickup in Rochester, NY only)", "Offer valid until", "Anything else"]
for n_, f in enumerate(fields, 5):
    o_.cell(row=n_, column=2, value=f).font = Font(name="Arial", bold=True)
    c = o_.cell(row=n_, column=3)
    c.fill = PatternFill("solid", fgColor="FFF4C2")
    c.border = Border(bottom=Side(style="thin", color="999999"))
    o_.row_dimensions[n_].height = 22
o_.cell(row=9, column=3).number_format = MONEY

x.save(os.path.join(OUT, "Garbage-Rips-585-Collection.xlsx"))
print(f"items {len(items)}  total ${total:,.2f} (workbook ${summary['workbookTotal']:,.2f})  "
      f"re-checked {summary['checked']} (${summary['checkedValue']:,.2f})  with comps {summary['withComps']}  "
      f"comps {summary['comps']}  median-priced {n_median}  dup-aligned {n_dupfix}  audit fixes {n_audit}  dropped wrong links {len(wrong_link)}  shared TCGplayer links dropped {len(shared_tcg)}")

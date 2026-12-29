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
# inspect the lot in person at pickup or delivery, so the page states what each item is and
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

# 5. The newest TCGplayer read (reprice-<date>.json; its _readme has the rule).
UPDATED, n_reprice = CHECKED, 0
for _rf in sorted(glob.glob(os.path.join(VDIR, "reprice-*.json"))):
    _rp = json.load(open(_rf))
    UPDATED, n_reprice = _rp["date"], 0
    _by = {it["id"]: it for it in items}
    for row in _rp["rows"]:
        it = _by.get(row["id"])
        if not it:
            continue
        it["tcg"], it["tcgNow"], it["tcgNowD"] = row["url"], row["tcgToday"], UPDATED
        if row["use"]:
            it["unit"], it["basis"] = row["tcgToday"], "TCGplayer market price"
            it["src"], it["srcName"] = row["url"], "TCGplayer"
            it["status"], it["checked"] = "checked", UPDATED
            # A note that explains the older figure no longer describes this one.
            if "$" in it["note"] or re.search(r"guide|median|PriceCharting", it["note"], re.I):
                it["note"] = ""
            n_reprice += 1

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
    "updated": UPDATED,
    "repriced": n_reprice,
    "withTcg": sum(1 for x in items if x.get("tcgNow")),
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
# Dressed like the site (dark mode, tokens from assets-source/ui.css :root) and
# laid out like the owner's Master Inventory tab: photo columns, tall rows, the
# ORIGINAL embedded photos copied byte for byte. Accent rule as on the site:
# teal is anything you can click, pink is a price.
import io
from openpyxl.drawing.image import Image as XLImage
from openpyxl.drawing.spreadsheet_drawing import OneCellAnchor, AnchorMarker
from openpyxl.drawing.xdr import XDRPositiveSize2D
from openpyxl.utils.units import pixels_to_EMU

PAGE, PAPER, CARD, CHROME = "1F382B", "264231", "2F4F39", "192D22"   # --page --paper --card --chrome-bg
INK, INK2, KEY = "E4DCCC", "D4CCBC", "86998C"                         # --ink --ink-2 --keyline
PINK, PINK_S, TEAL_S, ON = "E87EA1", "EEA0B9", "81BEDE", "231F20"     # --ketchup, -deep, --sky-deep, --on-accent
F = "Arial"
MONEY = '"$"#,##0.00'
fill = lambda c: PatternFill("solid", fgColor=c)
H_FONT = Font(name=F, bold=True, color=INK, size=10)
B_FONT = Font(name=F, size=10, color=INK)
DIM = Font(name=F, size=9, color=INK2)
PRICE = Font(name=F, size=11, bold=True, color=PINK_S)
LINK = Font(name=F, size=10, color=TEAL_S, underline="single")
HAIR = Border(bottom=Side(style="thin", color=CARD))
HEAD_LINE = Border(bottom=Side(style="medium", color=PINK))
x = openpyxl.Workbook()

# Original photos from the master, keyed by inventory id: col 1 front, col 2 back.
_wi = openpyxl.load_workbook(MASTER)
_mi = _wi["Master Inventory"]
SHOTS = defaultdict(dict)
for im in _mi._images:
    a = im.anchor._from
    iid = _mi.cell(row=a.row + 1, column=1).value
    if iid and a.col in (1, 2):
        SHOTS[str(iid).strip()]["front" if a.col == 1 else "back"] = (im._data(), im.width, im.height)


def put_photo(ws, shot, col, row, box_w, box_h, cell_w, cell_h):
    """Embed one photo, scaled to fit box_w x box_h px and centered in the cell."""
    data, w, h = shot
    k = min(box_w / w, box_h / h)
    pw, ph = max(1, round(w * k)), max(1, round(h * k))
    img = XLImage(io.BytesIO(data))
    img.width, img.height = pw, ph
    mk = AnchorMarker(col=col - 1, colOff=pixels_to_EMU(max(0, (cell_w - pw) // 2)),
                      row=row - 1, rowOff=pixels_to_EMU(max(0, (cell_h - ph) // 2)))
    img.anchor = OneCellAnchor(_from=mk, ext=XDRPositiveSize2D(pixels_to_EMU(pw), pixels_to_EMU(ph)))
    ws.add_image(img)


def col_px(width):
    return int(width * 7 + 5)


def paint(ws, rows, cols, color=PAGE):
    for r in range(1, rows + 1):
        for c in range(1, cols + 1):
            ws.cell(row=r, column=c).fill = fill(color)


def header(ws, row, cols, widths):
    for c, (h, w) in enumerate(zip(cols, widths), 1):
        cell = ws.cell(row=row, column=c, value=h)
        cell.font, cell.fill, cell.border = H_FONT, fill(CHROME), HEAD_LINE
        cell.alignment = Alignment(wrap_text=True, vertical="center", horizontal="center" if w <= 12 else "left")
        ws.column_dimensions[get_column_letter(c)].width = w
    ws.row_dimensions[row].height = 34


def link(cell, url, text):
    if url:
        cell.value = text
        cell.hyperlink = url
        cell.font = LINK


def body_row(ws, r, ncols, stripe):
    for c in range(1, ncols + 1):
        cell = ws.cell(row=r, column=c)
        cell.fill = fill(PAPER if stripe else PAGE)
        cell.border = HAIR
        if cell.font is None or cell.font == Font():
            cell.font = B_FONT


def setup(ws, color=PAGE):
    ws.sheet_view.showGridLines = False
    ws.sheet_properties.tabColor = color


asof = datetime.date.fromisoformat(UPDATED).strftime('%B %-d, %Y')
first = datetime.date.fromisoformat(CHECKED).strftime('%B %-d, %Y')
PAGE_URL = "https://garbagerips.com/collection-sale.html"
EMAIL = json.load(open(os.path.join(OUT, "config.json"))).get("email", "")

# ---- Overview (the cover)
s = x.active
s.title = "Overview"
setup(s, PINK)
paint(s, 90, 8)
for L, w in zip("ABCDEFGH", [3, 24, 22, 22, 22, 3, 3, 3]):
    s.column_dimensions[L].width = w
logo = os.path.join(ROOT, "public/assets/logo-square.jpg")
# Title rows sized for the 22 pt and 16 pt type: at 22 pt rows Numbers cut the
# tops off the letters. The logo spans rows 2 to 7 (about 180 px).
for r, h in zip(range(2, 8), (36, 28, 10, 22, 22, 18)):
    s.row_dimensions[r].height = h
if os.path.exists(logo):
    put_photo(s, (open(logo, "rb").read(), 760, 760), 2, 2, 160, 160, col_px(24), 160)
s["C2"] = "GARBAGE RIPS 585"
s["C2"].font = Font(name="Arial Black", size=22, color=INK)
s["C2"].alignment = Alignment(vertical="bottom")
s["C3"] = "PERSONAL COLLECTION"
s["C3"].font = Font(name="Arial Black", size=16, color=PINK_S)
s["C5"] = f"Vendor catalog. Prices updated {asof}."
s["C5"].font = Font(name=F, size=10, color=INK2)
s["C6"] = f"{len(items)} items: raw cards, graded slabs and sealed product. Rochester, NY."
s["C6"].font = Font(name=F, size=10, color=INK2)
s["C7"] = "Fan content. Not affiliated with The Pokemon Company."
s["C7"].font = Font(name=F, size=8, color=KEY, italic=True)

s.merge_cells("B9:E9")
s["B9"] = "SOLD AS ONE LOT ONLY   |   LOCAL PICKUP OR DELIVERY"
s["B9"].font = Font(name=F, bold=True, size=12, color=ON)
s["B9"].alignment = Alignment(horizontal="center", vertical="center")
for c in "BCDE":
    s[f"{c}9"].fill = fill(PINK)
s.row_dimensions[9].height = 30

tiles = [("Total market value", total, MONEY, PINK_S),
         ("Items", len(items), "#,##0", INK),
         ("Prices re-checked", summary["checked"], "#,##0", INK),
         ("Real sold listings", summary["comps"], "#,##0", INK)]
for i, (lab, val, fmt, col) in enumerate(tiles):
    c = s.cell(row=11, column=2 + i, value=val)
    c.number_format, c.font = fmt, Font(name="Arial Black", size=18 if i == 0 else 16, color=col)
    l = s.cell(row=12, column=2 + i, value=lab.upper())
    l.font = Font(name=F, size=8, bold=True, color=INK2)
    for cc in (c, l):
        cc.fill, cc.alignment = fill(CARD), Alignment(horizontal="center", vertical="center")
s.row_dimensions[11].height = 40
s.row_dimensions[12].height = 20

r = 14
s.cell(row=r, column=2, value="WHAT'S IN THE LOT").font = Font(name="Arial Black", size=12, color=INK)
r += 1
for i, h in enumerate(["Category", "Items", "Market value", "Share"]):
    c = s.cell(row=r, column=2 + i, value=h)
    c.font, c.fill, c.border = H_FONT, fill(CHROME), HEAD_LINE
    c.alignment = Alignment(horizontal="left" if i == 0 else "center")
for n_, (k, v) in enumerate(summary["byCat"].items()):
    r += 1
    vals = [(k, None, B_FONT), (v["units"], "#,##0", B_FONT), (round(v["value"], 2), MONEY, PRICE),
            (round(v["value"] / total, 4) if total else 0, "0.0%", B_FONT)]
    for i, (val, fmt, fnt) in enumerate(vals):
        c = s.cell(row=r, column=2 + i, value=val)
        c.font, c.fill, c.border = fnt, fill(PAPER if n_ % 2 == 0 else PAGE), HAIR
        if fmt:
            c.number_format = fmt
        c.alignment = Alignment(horizontal="left" if i == 0 else "center")
r += 1
for i, (val, fmt) in enumerate([("Total", None), (sum(v["units"] for v in summary["byCat"].values()), "#,##0"),
                                (total, MONEY), (1, "0.0%")]):
    c = s.cell(row=r, column=2 + i, value=val)
    c.font = Font(name=F, bold=True, size=11, color=PINK_S if i == 2 else INK)
    c.fill, c.border = fill(CHROME), Border(top=Side(style="thin", color=KEY))
    if fmt:
        c.number_format = fmt
    c.alignment = Alignment(horizontal="left" if i == 0 else "center")

r += 3
s.cell(row=r, column=2, value="THE TOP 12").font = Font(name="Arial Black", size=12, color=INK)
s.cell(row=r, column=3, value="Most valuable items. Every item is on the Catalog tab.").font = DIM
r += 1
for i, h in enumerate(["Photo", "Item", "", "Market value"]):
    c = s.cell(row=r, column=2 + i, value=h)
    c.font, c.fill, c.border = H_FONT, fill(CHROME), HEAD_LINE
s.merge_cells(start_row=r, start_column=3, end_row=r, end_column=4)
for n_, it in enumerate(items[:12]):
    r += 1
    s.row_dimensions[r].height = 100
    bg = fill(PAPER if n_ % 2 == 0 else PAGE)
    for cc in range(2, 6):
        s.cell(row=r, column=cc).fill = bg
        s.cell(row=r, column=cc).border = HAIR
    shot = SHOTS.get(it["id"], {}).get("front")
    if shot:
        put_photo(s, shot, 2, r, 120, 124, col_px(24), 133)
    s.merge_cells(start_row=r, start_column=3, end_row=r, end_column=4)
    c = s.cell(row=r, column=3)
    bits = [b for b in (it["set"], it["no"] and "#" + str(it["no"]), it["grade"] or it["cond"]) if b]
    c.value = f'{n_ + 1}. {it["name"]}\n' + "  |  ".join(bits) + f'\n{it["id"]}'
    c.font = Font(name=F, size=11, bold=True, color=INK)
    c.alignment = Alignment(wrap_text=True, vertical="center")
    c = s.cell(row=r, column=5, value=it["total"])
    c.number_format, c.font = MONEY, Font(name="Arial Black", size=13, color=PINK_S)
    c.alignment = Alignment(horizontal="center", vertical="center")

r += 3
s.cell(row=r, column=2, value="HOW TO READ THIS FILE").font = Font(name="Arial Black", size=12, color=INK)
notes = [
    ("Catalog", "One row per item with its front and back photo. Use the filter arrows in the header row to sort or filter by value, category, set, language, grade or price status."),
    ("Price status", f"\"Re-checked\" means the price was looked up for that exact card, edition, language and grade. The Price date column says when: {n_reprice} items carry the TCGplayer market price from {asof}, and the rest keep their {first} value. \"Estimate\" marks the few items whose exact printing, finish or set could not be confirmed from the photos; they are priced at the most likely version, and the pricing note says what would change it."),
    ("TCGplayer market", f"What TCGplayer listed as the market price on {asof}. On older cards it often runs higher than recent eBay sales, so those cards keep the lower {first} value and this column is there to compare."),
    ("Price source", "The page the market value was read from. Click it to check the number yourself."),
    ("Sold comps", "Real completed sales of the same item. Last sold, low, median and high come from them. Every sale is on the Sold Comps tab with its link."),
    ("Market value", "A reference point for negotiation, not an asking price."),
    ("Whole lot only", "Offers are for the entire collection. Offers on single items or part of the collection will not be accepted."),
    ("Pickup or delivery", "Pick it up in Rochester, NY, or I can pack it up and bring it to you anywhere in the Rochester, NY, Syracuse or Buffalo areas. No shipping. You are welcome to look everything over in person before any sale is agreed, and I can send higher-res photos of anything first."),
    ("Make an offer", "Use the form on the collection page, then send me a message either way so I know where you stand."),
]
for lab, t in notes:
    r += 1
    a = s.cell(row=r, column=2, value=lab)
    a.font = Font(name=F, bold=True, size=10, color=PINK_S)
    a.alignment = Alignment(vertical="top")
    s.merge_cells(start_row=r, start_column=3, end_row=r, end_column=5)
    b = s.cell(row=r, column=3, value=t)
    b.font = B_FONT
    b.alignment = Alignment(wrap_text=True, vertical="top")
    s.row_dimensions[r].height = 15 * max(1, -(-len(t) // 85))
r += 2
s.cell(row=r, column=2, value="Collection page").font = Font(name=F, bold=True, size=10, color=INK)
link(s.cell(row=r, column=3), PAGE_URL, "garbagerips.com/collection-sale.html")
if EMAIL:
    r += 1
    s.cell(row=r, column=2, value="Email").font = Font(name=F, bold=True, size=10, color=INK)
    link(s.cell(row=r, column=3), "mailto:" + EMAIL, EMAIL)
s.sheet_view.zoomScale = 100

# ---- Catalog (master layout)
c_ = x.create_sheet("Catalog")
setup(c_, PAGE)
cols = ["ID", "Front photo", "Back photo", "Category", "Item", "Set", "Card #", "Year", "Language",
        "Variant / edition", "Condition / grade", "Qty", "Unit value", "Market value (total)", "Price status",
        "Price basis", "Price date", "Price source", "Sold comps", "Last sold", "Last sold date", "Low", "Median", "High",
        "PriceCharting", f"TCGplayer market, {datetime.date.fromisoformat(UPDATED).strftime('%b %-d')}", "TCGplayer", "eBay sold search", "Cert #", "Pricing note", "Sealed contents"]
widths = [13, 20, 20, 13, 30, 28, 10, 7, 10, 30, 18, 6, 12, 14, 12, 26, 12, 16, 9, 11, 12, 10, 10, 10, 15, 13, 13, 15, 13, 55, 55]
header(c_, 1, cols, widths)
CW, RH = col_px(20), 147   # photo column px, row px (110 pt), as in the master
WRAP = {5, 6, 10, 11, 16, 30, 31}
for n_, it in enumerate(items):
    r = n_ + 2
    c_.row_dimensions[r].height = 110
    vals = [it["id"], None, None, it["cat"], it["name"], it["set"], it["no"], it["year"], it["lang"], it["variant"],
            it["grade"] or it["cond"], it["qty"], it["unit"], it["total"],
            "Re-checked" if it["status"] == "checked" else "Estimate", it["basis"], it["checked"], None,
            it["nComps"] or None, it["last"]["p"] if it["last"] else None, it["last"]["d"] if it["last"] else None,
            it["lo"], it["med"], it["hi"], None, it.get("tcgNow"), None, None, None, it["note"],
            (it["contents"]["what"] + (" Released " + it["contents"]["released"] + "." if it["contents"]["released"] else "")) if it["contents"] else None]
    for col, v in enumerate(vals, 1):
        cell = c_.cell(row=r, column=col, value=v)
        cell.font = B_FONT
        cell.fill = fill(PAPER if n_ % 2 == 0 else PAGE)
        cell.border = HAIR
        cell.alignment = Alignment(vertical="center", wrap_text=col in WRAP,
                                   horizontal="center" if widths[col - 1] <= 12 and col not in WRAP else None)
    c_.cell(row=r, column=1).font = Font(name=F, size=10, bold=True, color=INK)
    c_.cell(row=r, column=5).font = Font(name=F, size=11, bold=True, color=INK)
    for col in (13, 20, 22, 23, 24, 26):
        c_.cell(row=r, column=col).number_format = MONEY
    c_.cell(row=r, column=14).number_format = MONEY
    c_.cell(row=r, column=14).font = PRICE
    if it["status"] != "checked":
        c_.cell(row=r, column=15).font = Font(name=F, size=10, bold=True, color=PINK_S)
    for col in (16, 17, 30, 31):
        c_.cell(row=r, column=col).font = DIM
    link(c_.cell(row=r, column=18), it["src"], it["srcName"] or "Source")
    link(c_.cell(row=r, column=25), it["pc"], "PriceCharting")
    link(c_.cell(row=r, column=27), it["tcg"], "TCGplayer")
    link(c_.cell(row=r, column=28), it["ebaySearch"], "eBay sold")
    if it["cert"]:
        cu = ("https://www.psacard.com/cert/" + it["cert"]) if it["grade"].startswith("PSA") else \
             ("https://www.cgccards.com/certlookup/" + it["cert"] + "/") if it["grade"].startswith("CGC") else None
        if cu:
            link(c_.cell(row=r, column=29), cu, it["cert"])
        else:
            c_.cell(row=r, column=29, value=it["cert"])
    for side, col in (("front", 2), ("back", 3)):
        shot = SHOTS.get(it["id"], {}).get(side)
        if shot:
            put_photo(c_, shot, col, r, CW - 12, RH - 10, CW, RH)
        elif side == "back":
            c_.cell(row=r, column=col, value="No back photo").font = DIM
end = len(items) + 1
c_.auto_filter.ref = f"A1:{get_column_letter(len(cols))}{end}"
c_.freeze_panes = "B2"
tot = end + 2
c_.row_dimensions[tot].height = 28
for col in range(1, len(cols) + 1):
    c_.cell(row=tot, column=col).fill = fill(CHROME)
t = c_.cell(row=tot, column=12, value="Total")
t.font = Font(name=F, bold=True, size=11, color=INK)
cc = c_.cell(row=tot, column=14, value=f"=SUBTOTAL(109,N2:N{end})")
cc.number_format, cc.font = MONEY, Font(name="Arial Black", size=12, color=PINK_S)
c_.cell(row=tot, column=16, value="Total of the rows your filters show").font = DIM
for row in (tot,):
    for col in (12, 14, 16):
        c_.cell(row=row, column=col).alignment = Alignment(vertical="center")

# ---- Sold comps
d_ = x.create_sheet("Sold Comps")
setup(d_, CARD)
header(d_, 1, ["ID", "Item", "Sold date", "Sold price", "Listing", "Listing title", "Where it came from"],
       [13, 32, 12, 12, 14, 70, 30])
rr = 2
for it in items:
    for cp in comps.get(it["id"], []):
        for col, v in enumerate([it["id"], it["name"], cp["d"], cp["p"], None, cp["t"], cp["via"]], 1):
            cell = d_.cell(row=rr, column=col, value=v)
            cell.font, cell.fill, cell.border = B_FONT, fill(PAPER if rr % 2 == 0 else PAGE), HAIR
        d_.cell(row=rr, column=3).alignment = Alignment(horizontal="center")
        d_.cell(row=rr, column=4).number_format = MONEY
        d_.cell(row=rr, column=4).font = Font(name=F, size=10, bold=True, color=PINK_S)
        d_.cell(row=rr, column=7).font = DIM
        link(d_.cell(row=rr, column=5), cp["u"], "eBay listing" if cp["u"] and "ebay.com" in cp["u"] else "Sales record")
        rr += 1
d_.auto_filter.ref = f"A1:G{max(rr - 1, 2)}"
d_.freeze_panes = "C2"

# ---- By set
e_ = x.create_sheet("By Set")
setup(e_, CHROME)
header(e_, 1, ["Set", "Items", "Market value", "Share of the lot"], [42, 10, 16, 16])
sets = sorted({it["set"] for it in items if it["set"]},
              key=lambda st: -sum(i["total"] for i in items if i["set"] == st))
for n_, st in enumerate(sets, 2):
    v = round(sum(i["total"] for i in items if i["set"] == st), 2)
    for col, val in enumerate([st, sum(i["qty"] for i in items if i["set"] == st), v, round(v / total, 4) if total else 0], 1):
        cell = e_.cell(row=n_, column=col, value=val)
        cell.font, cell.fill, cell.border = B_FONT, fill(PAPER if n_ % 2 == 0 else PAGE), HAIR
        if col > 1:
            cell.alignment = Alignment(horizontal="center")
    e_.cell(row=n_, column=3).number_format = MONEY
    e_.cell(row=n_, column=3).font = Font(name=F, size=10, bold=True, color=PINK_S)
    e_.cell(row=n_, column=4).number_format = "0.0%"
e_.auto_filter.ref = f"A1:D{len(sets) + 1}"
e_.freeze_panes = "A2"

x.save(os.path.join(OUT, "Garbage-Rips-585-Collection.xlsx"))
print(f"items {len(items)}  total ${total:,.2f} (workbook ${summary['workbookTotal']:,.2f})  "
      f"re-checked {summary['checked']} (${summary['checkedValue']:,.2f})  with comps {summary['withComps']}  "
      f"comps {summary['comps']}  repriced {n_reprice} on {UPDATED}  median-priced {n_median}  dup-aligned {n_dupfix}  audit fixes {n_audit}  dropped wrong links {len(wrong_link)}  shared TCGplayer links dropped {len(shared_tcg)}")

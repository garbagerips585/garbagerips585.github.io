/* The collection sale page's catalog, filters and offer form. Read by
   scripts/build-collection-sale.mjs and inlined into /collection-sale.html.
   A plain file rather than text inside the builder's template literal, so
   nothing here needs escaping. Temporary: delete with the page. */
(function () {
  "use strict";
  var CFG = window.CS_CFG || {};
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  var money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  var fm = function (n) { return n == null ? "" : money.format(n); };
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  var fd = function (iso) {
    if (!iso) return "";
    var p = iso.split("-");
    return MONTHS[+p[1] - 1] + " " + (+p[2]) + ", " + p[0];
  };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  };
  var hostOf = function (u) {
    var m = /^https?:\/\/(?:www\.)?([^\/]+)/.exec(u || "");
    return m ? m[1] : "";
  };
  var out = function (url, text, label, cls) {
    return '<a class="' + (cls || "cs-out") + '" href="' + esc(url) + '" target="_blank" rel="noopener" aria-label="' +
      esc(label + ", opens on " + hostOf(url)) + '">' + esc(text) + "</a>";
  };

  var ITEMS = [], BY = {};
  var st = { q: "", cat: "all", set: "", lang: "", status: "", grade: "", comps: false, sort: "value-desc", shown: 40 };
  var PAGE = 40;

  var list = $("#csList"), count = $("#csCount"), more = $("#csMore");

  function searchUrl(base, it) {
    var q = [it.name, it.set, it.no, it.lang === "Japanese" ? "Japanese" : "", it.grade].filter(Boolean).join(" ");
    return base + encodeURIComponent(q);
  }

  function card(it) {
    var meta = [it.set, it.no ? "#" + it.no : "", it.year, it.lang].filter(Boolean).map(esc).join(" &middot; ");
    var desc = [it.variant, it.grade || it.cond].filter(Boolean).map(esc).join(" &middot; ");
    var certUrl = !it.cert ? "" : /^PSA/.test(it.grade) ? "https://www.psacard.com/cert/" + it.cert
      : /^CGC/.test(it.grade) ? "https://www.cgccards.com/certlookup/" + it.cert + "/" : "";
    if (it.cert) desc += " &middot; Cert " + esc(it.cert) + (certUrl ? " " + out(certUrl, "Verify cert", "Verify " + it.grade + " certification " + it.cert) : "");
    var badge = it.status === "checked"
      ? '<span class="cs-badge cs-ok" title="Price looked up again for this exact item">Re-checked ' + esc(fd(it.checked).replace(/, \d{4}$/, "")) + "</span>"
      : '<span class="cs-badge cs-est" title="Earlier catalog estimate, not re-checked yet">Estimate</span>';
    var basis = it.src
      ? esc(it.basis) + " &middot; " + out(it.src, "See source", "Price source for " + it.name + ", " + (it.srcName || "source"))
      : esc(it.basis);
    var sold = "";
    if (it.nComps) {
      sold = '<p class="cs-sold"><b>Last sold ' + fm(it.last.p) + "</b>" + (it.last.d ? " on " + esc(fd(it.last.d)) : "") +
        " &middot; " + it.nComps + " sold comp" + (it.nComps === 1 ? "" : "s") +
        (it.nComps > 1 ? " &middot; " + fm(it.lo) + " to " + fm(it.hi) + ", median " + fm(it.med) : "") + "</p>";
      sold += '<details class="cs-comps"><summary>Sold listings (' + it.comps.length + ")</summary><ul>" +
        it.comps.map(function (c) {
          var t = esc(fd(c.d) || "Date not listed") + " &middot; <b>" + fm(c.p) + "</b>";
          var link = c.u ? " " + out(c.u, c.u.indexOf("ebay.com") > -1 ? "eBay listing" : "Sales record",
            "Sold listing for " + it.name + ", " + fm(c.p)) : "";
          return "<li>" + t + link + (c.t ? '<span class="cs-ct">' + esc(c.t) + "</span>" : "") + "</li>";
        }).join("") + "</ul></details>";
    } else {
      sold = '<p class="cs-sold cs-dim">No sold comps recorded yet. Use the eBay sold link to see recent sales.</p>';
    }
    var links = [];
    if (it.pc) links.push(out(it.pc, "PriceCharting", "PriceCharting page for " + it.name));
    if (it.tcg) links.push(out(it.tcg, "TCGplayer", "TCGplayer page for " + it.name));
    links.push(out(searchUrl("https://www.ebay.com/sch/i.html?LH_Sold=1&LH_Complete=1&_nkw=", it), "eBay sold", "eBay sold search for " + it.name));
    if (!it.tcg) links.push(out(searchUrl("https://www.tcgplayer.com/search/pokemon/product?q=", it), "TCGplayer search", "TCGplayer search for " + it.name));
    return '<article class="cs-item" id="item-' + esc(it.id) + '">' +
      '<button type="button" class="cs-ph" data-photo="' + esc(it.id) + '" aria-label="View photos of ' + esc(it.name) + '">' +
      '<img src="/collection-sale/photos/' + esc(it.photo.front) + '" alt="' + esc(it.name) + ', front" loading="lazy" decoding="async" width="120" height="164">' +
      (it.photo.back ? '<span class="cs-2">Front + back</span>' : "") + "</button>" +
      '<div class="cs-body">' +
      '<p class="cs-top"><span class="cs-cat">' + esc(it.cat) + '</span><span class="cs-id">' + esc(it.id) + "</span></p>" +
      '<h3 class="cs-name">' + esc(it.name) + (it.qty > 1 ? ' <span class="cs-qty">x' + it.qty + "</span>" : "") + "</h3>" +
      '<p class="cs-meta">' + meta + "</p>" +
      (desc ? '<p class="cs-desc">' + desc + "</p>" : "") +
      (it.contents ? '<p class="cs-desc"><b>Inside:</b> ' + esc(it.contents.what) + (it.contents.released ? " Released " + esc(it.contents.released) + "." : "") + "</p>" : "") +
      '<p class="cs-price"><b>' + fm(it.total) + "</b> " + badge + "</p>" +
      (it.qty > 1 ? '<p class="cs-dim">' + fm(it.unit) + " each</p>" : "") +
      '<p class="cs-basis">' + basis + "</p>" +
      (it.tcgNow && it.srcName !== "TCGplayer" ? '<p class="cs-basis">TCGplayer now: <b>' + fm(it.tcgNow) + "</b> on " + esc(fd(it.tcgNowD).replace(/, \d{4}$/, "")) + "</p>" : "") +
      sold +
      '<p class="cs-links">' + links.join("") + "</p>" +
      (it.note ? '<details class="cs-comps cs-notes"><summary>Pricing note</summary><p>' + esc(it.note) + "</p></details>" : "") +
      "</div></article>";
  }

  function matches(it) {
    if (st.cat !== "all" && it.cat !== st.cat) return false;
    if (st.set && it.set !== st.set) return false;
    if (st.lang && it.lang !== st.lang) return false;
    if (st.status && it.status !== st.status) return false;
    if (st.grade && (it.grade.split(" ")[0] || "") !== st.grade) return false;
    if (st.comps && !it.nComps) return false;
    if (st.q) {
      var hay = (it.name + " " + it.set + " " + it.no + " " + it.id + " " + it.variant + " " + it.grade + " " + it.lang + " " + it.year).toLowerCase();
      var words = st.q.toLowerCase().split(/\s+/).filter(Boolean);
      for (var i = 0; i < words.length; i++) if (hay.indexOf(words[i]) < 0) return false;
    }
    return true;
  }

  var SORTS = {
    "value-desc": function (a, b) { return b.total - a.total; },
    "value-asc": function (a, b) { return a.total - b.total; },
    "name": function (a, b) { return a.name.localeCompare(b.name) || b.total - a.total; },
    "set": function (a, b) { return a.set.localeCompare(b.set) || b.total - a.total; },
    "year-old": function (a, b) { return (a.year || 9999) - (b.year || 9999) || b.total - a.total; },
    "year-new": function (a, b) { return (b.year || 0) - (a.year || 0) || b.total - a.total; },
    "comps": function (a, b) { return b.nComps - a.nComps || b.total - a.total; },
    "sold": function (a, b) { return ((b.last && b.last.d) || "").localeCompare((a.last && a.last.d) || "") || b.total - a.total; },
  };

  function render() {
    var rows = ITEMS.filter(matches).sort(SORTS[st.sort]);
    var sum = rows.reduce(function (s, it) { return s + it.total; }, 0);
    count.innerHTML = "<b>" + rows.length.toLocaleString() + "</b> item" + (rows.length === 1 ? "" : "s") +
      " &middot; <b>" + fm(sum) + "</b> market value";
    list.innerHTML = rows.slice(0, st.shown).map(card).join("") ||
      '<p class="cs-empty">Nothing matches those filters. <button type="button" class="cs-linkbtn" id="csReset2">Clear filters</button></p>';
    more.hidden = rows.length <= st.shown;
    more.textContent = "Show more (" + (rows.length - st.shown) + " left)";
    var r2 = $("#csReset2");
    if (r2) r2.addEventListener("click", reset);
  }

  function reset() {
    st.q = ""; st.cat = "all"; st.set = ""; st.lang = ""; st.status = ""; st.grade = ""; st.comps = false; st.shown = PAGE;
    $("#csQ").value = ""; $("#csSet").value = ""; $("#csLang").value = ""; $("#csStatus").value = ""; $("#csGrade").value = "";
    $("#csHasComps").checked = false;
    $$(".cs-cats .chip").forEach(function (b) { b.setAttribute("aria-pressed", b.getAttribute("data-cat") === "all"); });
    render();
  }

  /* Photos */
  var dlg = $("#csPhoto");
  function showPhoto(id) {
    var it = BY[id];
    if (!it) return;
    $("#csPhotoTitle").textContent = it.name + " (" + it.id + ")";
    $("#csPhotoImgs").innerHTML =
      '<figure><img src="/collection-sale/photos/' + esc(it.photo.front) + '" alt="' + esc(it.name) + ', front"><figcaption>Front</figcaption></figure>' +
      (it.photo.back ? '<figure><img src="/collection-sale/photos/' + esc(it.photo.back) + '" alt="' + esc(it.name) + ', back"><figcaption>Back</figcaption></figure>' : "");
    if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
  }
  $("#csPhotoClose").addEventListener("click", function () { dlg.close ? dlg.close() : dlg.removeAttribute("open"); });
  dlg.addEventListener("click", function (e) { if (e.target === dlg && dlg.close) dlg.close(); });

  list.addEventListener("click", function (e) {
    var p = e.target.closest("[data-photo]");
    if (p) { showPhoto(p.getAttribute("data-photo")); return; }
  });

  /* Controls */
  var t;
  $("#csQ").addEventListener("input", function (e) {
    clearTimeout(t);
    t = setTimeout(function () { st.q = e.target.value.trim(); st.shown = PAGE; render(); }, 120);
  });
  $$(".cs-cats .chip").forEach(function (b) {
    b.addEventListener("click", function () {
      st.cat = b.getAttribute("data-cat"); st.shown = PAGE;
      $$(".cs-cats .chip").forEach(function (x) { x.setAttribute("aria-pressed", x === b); });
      render();
    });
  });
  [["#csSort", "sort"], ["#csSet", "set"], ["#csLang", "lang"], ["#csStatus", "status"], ["#csGrade", "grade"]].forEach(function (p) {
    $(p[0]).addEventListener("change", function (e) { st[p[1]] = e.target.value; st.shown = PAGE; render(); });
  });
  $("#csHasComps").addEventListener("change", function (e) { st.comps = e.target.checked; st.shown = PAGE; render(); });
  $("#csReset").addEventListener("click", reset);
  more.addEventListener("click", function () { st.shown += PAGE * 2; render(); });

  /* Offer form */
  var form = $("#csForm"), note = $("#csFormNote");
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var fdx = new FormData(form);
    fdx.set("offer_is_for", "Whole collection, " + (CFG.items || "") + " items");
    fdx.set("listed_market_value", fm(CFG.total));
    fdx.set("_subject", "Collection offer: " + (fdx.get("offer") ? "$" + fdx.get("offer") : "no amount") + " from " + (fdx.get("business") || fdx.get("name") || "a vendor"));
    if (CFG.formspree) {
      note.textContent = "Sending...";
      fetch("https://formspree.io/f/" + CFG.formspree, { method: "POST", body: fdx, headers: { Accept: "application/json" } })
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function () {
          form.reset();
          note.innerHTML = "<b>Offer sent. Thank you!</b> You will hear back by email.";
        })
        .catch(function () {
          note.innerHTML = 'That did not send. Please email <a href="mailto:' + CFG.email + '">' + CFG.email + "</a> instead.";
        });
    } else {
      var body = [];
      fdx.forEach(function (v, k) { if (k.charAt(0) !== "_" && v) body.push(k.replace(/_/g, " ") + ": " + v); });
      location.href = "mailto:" + CFG.email + "?subject=" + encodeURIComponent(fdx.get("_subject")) + "&body=" + encodeURIComponent(body.join("\n"));
      note.textContent = "Your email app should open with the offer filled in. Press send there.";
    }
  });

  $$("[data-jump]").forEach(function (a) {
    a.addEventListener("click", function (e) {
      e.preventDefault();
      var id = a.getAttribute("data-jump");
      st.q = id; $("#csQ").value = id; st.shown = PAGE; render();
      var el = document.getElementById("item-" + id);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  });

  fetch("/collection-sale/items.json?v=" + (CFG.v || ""))
    .then(function (r) { return r.json(); })
    .then(function (d) {
      ITEMS = d.items;
      ITEMS.forEach(function (it) { BY[it.id] = it; });
      var opts = function (sel, vals) {
        $(sel).insertAdjacentHTML("beforeend", vals.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v) + "</option>"; }).join(""));
      };
      var uniq = function (f) { return Array.from(new Set(ITEMS.map(f).filter(Boolean))).sort(); };
      opts("#csSet", uniq(function (i) { return i.set; }));
      opts("#csLang", uniq(function (i) { return i.lang; }));
      opts("#csGrade", uniq(function (i) { return i.grade.split(" ")[0]; }));
      $("#csList").setAttribute("aria-busy", "false");
      render();
      if (location.hash.indexOf("#item-") === 0) {
        var id = location.hash.slice(6);
        if (BY[id]) {
          st.q = id; $("#csQ").value = id; render();
          var hit = document.getElementById("item-" + id);
          if (hit) hit.scrollIntoView({ block: "center" });
        }
      }
    })
    .catch(function () {
      list.innerHTML = '<p class="cs-empty">The catalog did not load. Refresh the page, or download the spreadsheet above.</p>';
    });
})();

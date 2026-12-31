/* Xyra Hogar: lógica del escáner de facturas (lectura del texto, productos, totales y validaciones). */
(function (root) {
  "use strict";

  var norm = function (s) {
    return String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/ñ/g, "n").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  };

  /* ---------- montos ---------- */
  function toNum(s) {
    s = String(s).replace(/[$\s]/g, "");
    if (/^\d{1,3}([.,]\d{3})+,\d{1,2}$/.test(s)) return parseFloat(s.replace(/[.,](?=\d{3}(\D|$))/g, "").replace(",", "."));
    if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return parseInt(s.replace(/[.,]/g, ""), 10);
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    if (/^\d+[.,]\d{1,2}$/.test(s)) return parseFloat(s.replace(",", "."));
    return NaN;
  }
  // todos los montos tipo "5.243", "2,400", "$3.724,50", "128 673"
  var MONEY = /(?<![\d.,])-?\$?\s?(\d{1,3}(?:[.,]\d{3})+(?:,\d{1,2})?|\d{1,3}(?: \d{3})+|\d{3,7})(?![\d])/g;
  function moneyTokens(line, allowSpaces) {
    var out = [], m;
    MONEY.lastIndex = 0;
    while ((m = MONEY.exec(line))) {
      var raw = m[0], txt = m[1];
      if (/ /.test(txt) && !allowSpaces) continue;
      var neg = raw.trim().charAt(0) === "-";
      var v = toNum(txt.replace(/ /g, ""));
      if (!isNaN(v)) out.push({ v: neg ? -v : v, i: m.index, raw: raw });
    }
    return out;
  }

  /* ---------- reconocimiento de líneas ---------- */
  var SKIP = /\b(nit|cufe|resolucion|vigencia|autoriza|cajero|tarj|recibo|rrn|apro|cambio|cliente|identificacion|direccion|generacion|validacion|medio|impuesto|iva|base|ahorro|promociones|gracias|numeracion|prefijo|facturador|sistema|software|habilita|rango|gran contribuyente|retenedor|renta|track|dian)\b/;
  var END = /(^|[\s*])(total\s*[-:$=]|total\s*$|subtotal|factura\s*=|recargos|valor pagado)/;

  function cleanDesc(words) {
    var up = words.filter(function (w) { return w === w.toUpperCase(); }).length;
    var mostlyUpper = words.length >= 2 && up / words.length >= 0.5;
    return words.filter(function (w) { return w.length >= 3 && (!mostlyUpper || w === w.toUpperCase()); }).join(" ");
  }
  function parseReceipt(text) {
    var lines = String(text || "").split(/\r?\n/).map(function (l) { return l.replace(/\s+/g, " ").trim(); }).filter(Boolean);
    var items = [], totals = [], ended = false, prevText = "", date = null;

    lines.forEach(function (raw) {
      var n = norm(raw);
      var dm = raw.match(/(20\d\d)[-\/](\d\d)[-\/](\d\d)/) || raw.match(/(\d\d)\/(\d\d)\/(20\d\d)/);
      if (dm && !date) date = dm[1].length === 4 ? { y: +dm[1], m: +dm[2], d: +dm[3] } : { y: +dm[3], m: +dm[2], d: +dm[1] };

      // candidatos a total
      if (/(total|factura\s*=|valor pagado|tarj\.?\s*deb)/i.test(raw) && !/(ahorro|impuesto|art\b|base|iva)/i.test(raw)) {
        var tt = moneyTokens(raw, true).filter(function (t) { return t.v > 0; });
        if (tt.length) totals.push(tt[tt.length - 1].v);
      }
      if (END.test(raw.toLowerCase()) && !/\bart\b/.test(n) && items.length) { ended = true; }
      if (ended) return;
      if (/^\W*(promociones)/i.test(raw)) { ended = true; return; }

      var tokens = moneyTokens(raw, false).filter(function (t) { return t.v >= 100; });
      var hasLetters = /[a-zA-ZñÑ]{3,}/.test(raw);

      // tipo B: "1,34 kg x $4.200   0%   $5.628" (el nombre está en la línea de arriba)
      if (/\bx\s*\$?\s*\d/i.test(raw) && /\d\s*[a-zA-Z]{0,4}\s*x\s*\$?\s*\d/i.test(raw) && tokens.length) {
        if (prevText) {
          var qm = raw.match(/(\d+(?:[.,]\d+)?)\s*[a-zA-Z]{0,4}\s*x\s*\$?\s*(\d{1,3}(?:[.,]\d{3})*)/i), calc = 0, unitEnd = 0;
          if (qm) { calc = Math.round(parseFloat(qm[1].replace(",", ".")) * toNum(qm[2])); unitEnd = qm.index + qm[0].length; }
          var after = tokens.filter(function (t) { return t.i >= unitEnd; }), amtB = after.length ? after[after.length - 1].v : 0;
          var it = { desc: prevText, amt: amtB || calc, raw: prevText + " | " + raw, line: raw };
          if (calc > 0 && Math.abs(calc - it.amt) > 1) { it.calc = calc; it.sus = true; }
          if (!amtB) it.sus = true;
          if (it.amt > 0) items.push(it);
          prevText = "";
        }
        return;
      }
      // tipo A: con código de barras
      var bc = raw.match(/\b\d{7,14}\b/);
      if (bc && tokens.length) {
        var after = raw.slice(bc.index + bc[0].length);
        var words = after.replace(/\b\d+([.,]\d+)*\b/g, " ").split(/\s+/).filter(function (w) { return /^[A-Za-zÁÉÍÓÚÑáéíóúñ]{2,}$/.test(w) && !/^(UN|IN|EA|KG|R1|GR)$/i.test(w); });
        var amt = tokens[tokens.length - 1].v;
        var dA = cleanDesc(words); if (dA && amt > 0) items.push({ desc: dA, amt: amt, raw: raw, line: raw });
        prevText = ""; return;
      }
      // tipo C: texto + monto al final
      if (hasLetters && tokens.length && !SKIP.test(n)) {
        var last = tokens[tokens.length - 1];
        if (!/[$.,]/.test(last.raw)) return;
        var w2 = raw.slice(0, last.i).replace(/\b\d+([.,]\d+)*\b/g, " ").split(/\s+/).filter(function (w) { return /^[A-Za-zÁÉÍÓÚÑáéíóúñ]{2,}$/.test(w); });
        var dC = cleanDesc(w2); if (dC && last.v > 0) { items.push({ desc: dC, amt: last.v, raw: raw, line: raw }); prevText = ""; return; }
      }
      // línea solo de texto (puede ser el nombre de un producto de dos líneas)
      if (hasLetters && !tokens.length && !SKIP.test(n) && n.length >= 4) prevText = cleanDesc(raw.replace(/[^A-Za-zÁÉÍÓÚÑáéíóúñ ]+/g, " ").split(/\s+/).filter(Boolean));
    });

    // total más repetido (si hay empate, el mayor)
    var cnt = {}, best = null;
    totals.forEach(function (t) { cnt[t] = (cnt[t] || 0) + 1; });
    Object.keys(cnt).forEach(function (k) {
      var kk = +k;
      if (best === null || cnt[k] > cnt[best] || (cnt[k] === cnt[best] && kk > best)) best = kk;
    });
    return { items: items, total: best, date: date };
  }

  /* ---------- emparejar con los productos de la lista ---------- */
  var ALIAS = {
    "pollo": ["pollo", "pechuga", "muslo", "alita"],
    "carne de res": ["carne molida", "lomo res", "sobrebarriga", "falda", "posta", "bola de res", "carne de res"],
    "carne de cerdo": ["cerdo", "chuleta", "costilla", "tocino", "tocineta", "lomo cerdo"],
    "huevos": ["huevo", "huevos"],
    "pescado basa": ["basa", "pescado", "tilapia", "mojarra"],
    "higado de pollo": ["higado"],
    "tomate": ["tomate"],
    "cebolla cabezona": ["cabezona"],
    "cebolla larga": ["cebolla larga", "larga"],
    "zanahoria": ["zanahoria"],
    "habichuela": ["habichuela", "vainita"],
    "repollo": ["repollo"],
    "lechuga": ["lechuga"],
    "pepino": ["pepino"],
    "ahuyama": ["ahuyama", "zapallo", "calabaza"],
    "pimenton": ["pimenton"],
    "brocoli": ["brocoli"],
    "ajo y cilantro": ["cilantro", "ajo", "perejil"],
    "arroz": ["arroz"],
    "pasta": ["spaguetti", "spagueti", "espagueti", "spaghetti", "pasta", "fideo", "macarron", "tornillo", "coditos"],
    "harina de maiz": ["harina choclo", "harina maiz", "harina pan", "precocida", "harina de maiz"],
    "avena": ["avena"],
    "papa": ["papa", "papas"],
    "yuca": ["yuca"],
    "platano": ["platano"],
    "lentejas": ["lenteja", "lentejas"],
    "frijoles": ["frijol", "frijoles", "fríjol"],
    "aceite": ["aceite", "aceit"],
    "leche": ["leche", "lech"],
    "pan": ["pan"],
    "panela": ["panela"],
    "sal y condimentos": ["sal", "pimienta", "paprika", "ajo granulado", "comino", "oregano", "laurel", "sazon", "caldo", "condimento", "color"],
    "detergente para ropa": ["detergente"],
    "lavaloza": ["lavaloza", "lava loza", "lavavajilla"],
    "blanqueador": ["blanqueador", "cloro"],
    "desinfectante": ["desinfectante", "limpiador"],
    "papel higienico": ["papel higienico", "higienico"],
    "jabon de bano": ["jabon"],
    "crema dental": ["crema dental", "dental"],
    "champu": ["champu", "shampoo"],
    "bolsas de basura": ["bolsa basura", "bolsas basura", "basura"],
    "esponjas": ["esponja"],
    "banano": ["banano"],
    "papaya": ["papaya"],
    "naranja": ["naranja"],
    "guayaba": ["guayaba"],
    "mandarina": ["mandarina"],
    "mango": ["mango"],
    "patilla": ["patilla", "sandia"],
    "pina": ["pina"]
  };
  var NOT = { "leche": ["condens", "condensa", "crema", "arequipe", "achocolat", "polvo"], "pan": ["panela"], "papa": ["pastusa x"] };

  function kwHit(descN, kw) {
    var k = norm(kw), dn = " " + descN + " ";
    if (dn.indexOf(" " + k + " ") >= 0) return k.length + 5;                         // palabra completa
    if (k.length >= 5 && dn.indexOf(" " + k) >= 0) return k.length;                  // inicio de palabra (texto cortado)
    var toks = descN.split(" ");
    for (var i = 0; i < toks.length; i++) if (toks[i].length >= 6 && k.indexOf(toks[i]) === 0 && k.indexOf(" ") < 0) return toks[i].length; // palabra cortada
    return 0;
  }

  // alias: { descripcionNormalizada: idProducto } (lo que ya aprendió la app)
  function matchDesc(desc, items, learned) {
    var dn = norm(desc);
    if (learned && learned[dn]) {
      for (var a = 0; a < items.length; a++) if (items[a].id === learned[dn]) return { id: items[a].id, how: "aprendido" };
    }
    var best = null, bestScore = 0;
    items.forEach(function (it) {
      var key = norm(it.n), kws = (ALIAS[key] || []).slice();
      if (!ALIAS[key]) key.split(" ").forEach(function (w) { if (w.length >= 4 && ["para", "ropa", "bano"].indexOf(w) < 0) kws.push(w); });
      kws.push(key);
      var bad = (NOT[key] || []).some(function (b) { return dn.indexOf(b) >= 0; });
      if (bad) return;
      var s = 0;
      kws.forEach(function (kw) { s = Math.max(s, kwHit(dn, kw)); });
      if (s > bestScore) { bestScore = s; best = it; }
    });
    return best ? { id: best.id, how: "automático" } : null;
  }

  /* ---------- validaciones ---------- */
  function check(items, total, params) {
    var sum = items.reduce(function (a, i) { return a + (+i.amt || 0); }, 0);
    var diff = total ? Math.round(sum - total) : null;
    var tolPesos = total ? Math.max(0, +((params && params.tol) != null ? params.tol : 2)) : 0;
    return { sum: Math.round(sum), total: total, diff: diff, ok: total ? Math.abs(diff) <= tolPesos : false, tolPesos: tolPesos };
  }

  // nitidez: varianza del Laplaciano sobre una imagen en grises (Uint8 array)
  function sharpness(gray, w, h) {
    var sum = 0, sum2 = 0, n = 0;
    for (var y = 1; y < h - 1; y++) for (var x = 1; x < w - 1; x++) {
      var i = y * w + x, l = -4 * gray[i] + gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w];
      sum += l; sum2 += l * l; n++;
    }
    var mean = sum / n; return sum2 / n - mean * mean;
  }

  /* ---------- combinar varias lecturas de la misma foto ---------- */
  function sim(a, b) {
    var A = norm(a).split(" "), B = norm(b).split(" "), n = 0;
    A.forEach(function (w) { if (B.indexOf(w) >= 0) n++; });
    return n / Math.max(A.length, B.length, 1);
  }
  function mergeParses(list) {
    list = list.filter(function (p) { return p && p.items && p.items.length; });
    if (!list.length) return { items: [], total: null, date: null };
    var base = list.slice().sort(function (a, b) {
      if (b.items.length !== a.items.length) return b.items.length - a.items.length;
      return Math.abs(check(a.items, a.total).diff || 1e9) - Math.abs(check(b.items, b.total).diff || 1e9);
    })[0];
    var items = base.items.map(function (it, idx) {
      var cands = [{ v: it.amt, w: 1.2 }];
      if (it.calc) cands.push({ v: it.calc, w: 1 });
      list.forEach(function (p) {
        if (p === base) return;
        var other = null;
        if (p.items.length === base.items.length && sim(p.items[idx].desc, it.desc) >= 0.34) other = p.items[idx];
        else p.items.forEach(function (o) { if (sim(o.desc, it.desc) >= 0.6 && (!other || sim(o.desc, it.desc) > sim(other.desc, it.desc))) other = o; });
        if (other) { cands.push({ v: other.amt, w: 1 }); if (other.calc) cands.push({ v: other.calc, w: 1 }); }
      });
      var sc = {};
      cands.forEach(function (c) { var k = String(c.v); sc[k] = (sc[k] || 0) + c.w; });
      var bestK = Object.keys(sc).sort(function (x, y) { return sc[y] - sc[x]; })[0];
      var out = { desc: it.desc, amt: +bestK, raw: it.raw, line: it.line };
      if (+bestK !== it.amt) out.changed = true;
      out.alts = Object.keys(sc).filter(function (k) { return k !== bestK && +k > 0; }).sort(function (x, y) { return sc[y] - sc[x]; }).slice(0, 2).map(Number);
      var votes = sc[bestK], tot = cands.reduce(function (a, c) { return a + c.w; }, 0);
      out.sure = votes / tot >= 0.6 && !(it.sus && !it.calc);
      if (it.sus) out.sus = true;
      return out;
    });
    var cnt = {}, bt = null;
    list.forEach(function (p) { if (p.total) cnt[p.total] = (cnt[p.total] || 0) + 1; });
    Object.keys(cnt).forEach(function (k) { if (bt === null || cnt[k] > cnt[bt] || (cnt[k] === cnt[bt] && +k > +bt)) bt = k; });
    return { items: items, total: bt === null ? base.total : +bt, date: base.date || (list.find(function (p) { return p.date; }) || {}).date || null };
  }

  /* ---------- corrección automática: confusiones típicas de la lectura (6/8, 3/8...) ---------- */
  var CONF = { "0": "689", "1": "7", "2": "7", "3": "85", "4": "9", "5": "63", "6": "580", "7": "12", "8": "6309", "9": "84" };
  function variantsOf(it) {
    var out = [], seen = {};
    function add(v, why) { if (v > 0 && v !== it.amt && !seen[v]) { seen[v] = 1; out.push({ v: v, why: why }); } }
    if (it.calc) add(it.calc, "calc");
    (it.alts || []).forEach(function (a) { add(a, "alt"); });
    if (it.amt === Math.round(it.amt)) {
      var str = String(it.amt);
      for (var p = 0; p < str.length; p++) {
        (CONF[str.charAt(p)] || "").split("").forEach(function (c) { add(+(str.slice(0, p) + c + str.slice(p + 1)), "dig"); });
        if (str.length > 3) add(+(str.slice(0, p) + str.slice(p + 1)), "del");
      }
    }
    return out;
  }
  // devuelve [{i, v}] si hay UNA sola forma de cuadrar con la suma con hasta 3 cambios; si no, null
  function autofix(items, total, tol) {
    if (!total || !items.length) return null;
    tol = tol == null ? 2 : tol;
    var sum = items.reduce(function (a, i) { return a + (+i.amt || 0); }, 0), need = total - sum;
    if (Math.abs(need) <= tol) return null;
    var singles = [];
    items.forEach(function (it, i) { variantsOf(it).forEach(function (o) { singles.push({ i: i, v: o.v, d: o.v - it.amt }); }); });
    var byD = {}, pairs = {};
    singles.forEach(function (s, k) { (byD[s.d] = byD[s.d] || []).push(k); });
    function near(map, target) { var r = []; for (var t = -tol; t <= tol; t++) if (map[target + t]) r = r.concat(map[target + t]); return r; }
    var sols = [];
    singles.forEach(function (s, k) { if (Math.abs(s.d - need) <= tol) sols.push([k]); });
    if (sols.length === 1) return sols[0].map(function (k) { return { i: singles[k].i, v: singles[k].v }; });
    if (sols.length > 1) return null;
    for (var a = 0; a < singles.length; a++) for (var b = a + 1; b < singles.length; b++) {
      if (singles[b].i <= singles[a].i) continue;
      var d = singles[a].d + singles[b].d;
      (pairs[d] = pairs[d] || []).push([a, b]);
      if (Math.abs(d - need) <= tol) sols.push([a, b]);
    }
    if (sols.length === 1) return sols[0].map(function (k) { return { i: singles[k].i, v: singles[k].v }; });
    if (sols.length > 1) return null;
    singles.forEach(function (s, a) {
      near(pairs, need - s.d).forEach(function (pr) { if (singles[pr[0]].i > s.i) sols.push([a, pr[0], pr[1]]); });
    });
    if (sols.length === 1) return sols[0].map(function (k) { return { i: singles[k].i, v: singles[k].v }; });
    return null;
  }

  var api = { autofix: autofix, mergeParses: mergeParses, norm: norm, toNum: toNum, parseReceipt: parseReceipt, matchDesc: matchDesc, check: check, sharpness: sharpness, ALIAS: ALIAS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.XyraScanCore = api;
})(typeof window !== "undefined" ? window : globalThis);

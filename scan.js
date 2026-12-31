/* Xyra Hogar: escáner de facturas (foto o archivo -> lectura -> revisión -> actualiza la lista de la quincena).
   La lectura se hace en el propio celular con Tesseract (carpeta ocr/). La foto no sale del teléfono. */
(function () {
  "use strict";
  if (typeof CFG === "undefined" || !window.XyraScanCore) return;
  var C = window.XyraScanCore, worker = null, st = null, queue = [], currentQ = 1, busy = false;
  var PASSES = [{ psm: "6", scale: 1 }, { psm: "4", scale: 1 }, { psm: "6", scale: 1.6, sharpen: true }, { psm: "4", scale: 1.6 }];
  var abs = function (p) { return new URL(p, document.baseURI).href; };
  var fmt = function (n) { return typeof m === "function" ? m(n) : "$" + Math.round(n).toLocaleString("es-CO"); };
  var h = function (s) { return typeof esc === "function" ? esc(s) : String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); };

  /* ---------- estilos ---------- */
  var css = document.createElement("style");
  css.textContent =
    "#sc{position:fixed;inset:0;z-index:1500;background:rgba(20,40,34,.55);display:none;align-items:flex-end;justify-content:center}" +
    "#sc .box{background:#fafaf7;width:100%;max-width:560px;max-height:94vh;overflow:auto;border-radius:20px 20px 0 0;padding:16px 16px 22px;box-sizing:border-box}" +
    "@media(min-width:700px){#sc{align-items:center}#sc .box{border-radius:20px}}" +
    "#sc .sc-head{display:flex;justify-content:space-between;align-items:center;margin-bottom:6px}#sc .sc-head b{font-size:18px}" +
    "#sc .sc-btns{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}" +
    "#sc .sc-btn{flex:1;min-width:150px;text-align:center;padding:14px 10px;border-radius:12px;font-size:16px;cursor:pointer;border:1px solid var(--line);box-sizing:border-box}" +
    "#sc .sc-btn.p{background:#255e52;color:#fff;border-color:#255e52}#sc .sc-btn.g{background:#fff}" +
    "#sc h3{margin:14px 0 6px;font-size:14px;color:#285a50}" +
    "#sc .sc-err{background:#fdeceb;border:1px solid #e9b8b4;color:#8a2a22;border-radius:12px;padding:12px;margin:10px 0}" +
    "#sc .sc-warn{background:#fff6dd;border:1px solid #e7d48a;color:#765a00;border-radius:12px;padding:10px 12px;margin:10px 0;font-size:14px}" +
    "#sc .sc-ok{background:#e6f3ea;border:1px solid #b7d8c3;color:#1f6a43;border-radius:12px;padding:10px 12px;margin:10px 0;font-size:14px}" +
    "#sc .sc-prog{height:8px;background:#dfe9e4;border-radius:99px;overflow:hidden;margin:14px 0}#sc .sc-prog i{display:block;height:100%;width:5%;background:#255e52;transition:width .3s}" +
    "#sc .sc-row{display:flex;gap:8px;align-items:flex-start;padding:10px 4px;border-bottom:1px solid var(--line)}" +
    "#sc .sc-row.off{opacity:.45}#sc .sc-row.flag{background:#fff6dd;border-radius:8px}" +
    "#sc .sc-main{flex:1;min-width:0}#sc .sc-desc{font-weight:600;font-size:14px;margin-bottom:4px;word-break:break-word}" +
    "#sc select{width:100%;padding:8px;border:1px solid var(--line);border-radius:8px;font:inherit;font-size:14px;background:#fff;box-sizing:border-box}" +
    "#sc .sc-amt{width:96px;text-align:right;font-weight:600;padding:8px;border:1px solid var(--line);border-radius:8px;font:inherit;box-sizing:border-box}" +
    "#sc .sc-alts{font-size:12px;margin-top:4px;color:var(--muted)}#sc .sc-alts button{margin-left:4px;padding:2px 8px;font-size:12px;border:1px solid var(--line);border-radius:99px;background:#fff;cursor:pointer}" +
    "#sc .sc-foot{position:sticky;bottom:-22px;background:#fafaf7;padding-top:8px}" +
    "#sc .sc-sum{display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:14px;margin:4px 0}" +
    "#sc .sc-sum input{width:120px;text-align:right;padding:6px 8px;border:1px solid var(--line);border-radius:8px;font:inherit;font-weight:600}" +
    "#sc .sc-acts{display:flex;gap:8px;margin-top:10px}#sc .sc-acts button{flex:1;padding:12px;font-size:15px}" +
    "#sc .sc-log{display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:13px;padding:6px 0;border-bottom:1px solid var(--line)}" +
    "[data-scan]{margin-bottom:6px}";
  document.head.appendChild(css);

  function box() {
    var o = document.getElementById("sc");
    if (!o) { o = document.createElement("div"); o.id = "sc"; o.innerHTML = '<div class="box" role="dialog" aria-modal="true"></div>'; document.body.appendChild(o); }
    o.style.display = "flex"; return o.firstChild;
  }
  function close() { var o = document.getElementById("sc"); if (o) o.style.display = "none"; queue = []; busy = false; st = null; }

  /* ---------- pantallas ---------- */
  function home(msg) {
    var b = box(), q = currentQ, log = (S.f || []).map(function (r, i) { return { r: r, i: i }; }).filter(function (x) { return x.r.q === q; });
    b.innerHTML = '<div class="sc-head"><b>📷 Escanear factura</b><button class="ghost" data-sc="close" aria-label="Cerrar">✕</button></div>' +
      '<p class="note">Compras de la <b>Quincena ' + q + '</b>. Pon el papel estirado, completo y con buena luz.</p>' + (msg ? '<div class="sc-ok">' + msg + '</div>' : '') +
      '<div class="sc-btns"><label class="sc-btn p">📷 Tomar foto<input id="sc-cam" type="file" accept="image/*" capture="environment" hidden></label>' +
      '<label class="sc-btn g">🖼 Subir archivo<input id="sc-file" type="file" accept="image/*" multiple hidden></label></div>' +
      '<p class="note">Un recibo por foto. Si el recibo es muy largo, toma la foto desde un poco más lejos pero sin que se vea borrosa.</p>' +
      (log.length ? '<h3>Facturas aplicadas en esta quincena</h3>' + log.map(function (x) {
        return '<div class="sc-log"><span>' + h(x.r.date || "") + ' · ' + x.r.rows.length + ' productos · <b>' + fmt(x.r.rows.reduce(function (a, y) { return a + y.amt; }, 0)) + '</b></span><button class="ghost danger" data-undo="' + x.i + '">Deshacer</button></div>';
      }).join("") : "");
  }
  function progress(text, pct) {
    var b = box();
    b.innerHTML = '<div class="sc-head"><b>📷 Leyendo factura…</b></div><p class="note" id="sc-ptxt">' + h(text) + '</p><div class="sc-prog"><i id="sc-pbar" style="width:' + (pct || 5) + '%"></i></div><p class="note">La lectura se hace en tu celular y puede tardar unos segundos.</p>';
  }
  function setProg(text, pct) { var t = document.getElementById("sc-ptxt"), p = document.getElementById("sc-pbar"); if (t) t.textContent = text; if (p) p.style.width = pct + "%"; }
  function fail(title, why, tips) {
    var b = box();
    b.innerHTML = '<div class="sc-head"><b>📷 Escanear factura</b><button class="ghost" data-sc="close" aria-label="Cerrar">✕</button></div>' +
      '<div class="sc-err"><b>❌ ' + h(title) + '</b><br>' + h(why) + '</div>' +
      (tips ? '<ul class="note">' + tips.map(function (t) { return '<li>' + h(t) + '</li>'; }).join("") + '</ul>' : "") +
      '<div class="sc-acts"><button class="primary" data-sc="again">Tomar otra foto</button><button class="ghost" data-sc="close">Cerrar</button></div>';
    busy = false;
  }

  /* ---------- foto -> canvas ---------- */
  async function prep(file) {
    var bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch (e) { bmp = await createImageBitmap(file); }
    var sc = Math.min(1, 1500 / bmp.width, 2700 / bmp.height), w = Math.round(bmp.width * sc), hh = Math.round(bmp.height * sc);
    // nitidez (sobre la foto reducida a 800 px de ancho)
    var sw = 800, sh = Math.max(3, Math.round(bmp.height * sw / bmp.width)), sv2 = document.createElement("canvas");
    sv2.width = sw; sv2.height = sh;
    var sx = sv2.getContext("2d", { willReadFrequently: true }); sx.drawImage(bmp, 0, 0, sw, sh);
    var sd = sx.getImageData(0, 0, sw, sh).data, sg = new Uint8Array(sw * sh);
    for (var i = 0, j = 0; i < sd.length; i += 4, j++) sg[j] = (0.299 * sd[i] + 0.587 * sd[i + 1] + 0.114 * sd[i + 2]) | 0;
    var sharp = C.sharpness(sg, sw, sh);
    // imagen para leer: grises + contraste automático
    var cv = document.createElement("canvas"); cv.width = w; cv.height = hh;
    var cx = cv.getContext("2d", { willReadFrequently: true }); cx.drawImage(bmp, 0, 0, w, hh);
    var id = cx.getImageData(0, 0, w, hh), d = id.data, g = new Uint8Array(w * hh), hist = new Uint32Array(256);
    for (i = 0, j = 0; i < d.length; i += 4, j++) { g[j] = (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]) | 0; hist[g[j]]++; }
    var n = g.length, acc = 0, lo = 0, hi = 255;
    for (i = 0; i < 256; i++) { acc += hist[i]; if (acc >= n * 0.01) { lo = i; break; } }
    acc = 0; for (i = 255; i >= 0; i--) { acc += hist[i]; if (acc >= n * 0.01) { hi = i; break; } }
    var span = Math.max(1, hi - lo);
    for (i = 0, j = 0; i < d.length; i += 4, j++) { var v = Math.max(0, Math.min(255, ((g[j] - lo) * 255 / span) | 0)); g[j] = v; d[i] = d[i + 1] = d[i + 2] = v; }
    cx.putImageData(id, 0, 0);
    if (bmp.close) bmp.close();
    return { cv: cv, g: g, w: w, h: hh, sharp: sharp };
  }
  function variant(img, pass) {
    if (pass.scale === 1 && !pass.sharpen) return img.cv;
    var w = Math.round(img.w * pass.scale), hh = Math.round(img.h * pass.scale), cv = document.createElement("canvas");
    cv.width = w; cv.height = hh; var cx = cv.getContext("2d", { willReadFrequently: true });
    cx.imageSmoothingEnabled = true; cx.imageSmoothingQuality = "high"; cx.drawImage(img.cv, 0, 0, w, hh);
    if (pass.sharpen) {
      var id = cx.getImageData(0, 0, w, hh), d = id.data, o = new Uint8ClampedArray(d.length);
      for (var y = 1; y < hh - 1; y++) for (var x = 1; x < w - 1; x++) {
        var k = (y * w + x) * 4, v = 5 * d[k] - d[k - 4] - d[k + 4] - d[k - w * 4] - d[k + w * 4];
        o[k] = o[k + 1] = o[k + 2] = v; o[k + 3] = 255;
      }
      id.data.set(o); cx.putImageData(id, 0, 0);
    }
    return cv;
  }

  /* ---------- motor de lectura ---------- */
  function loadScript(src) {
    return new Promise(function (ok, no) { var s = document.createElement("script"); s.src = src; s.onload = ok; s.onerror = function () { no(new Error("No se pudo cargar " + src)); }; document.head.appendChild(s); });
  }
  var onProg = null;
  async function getWorker() {
    if (worker) return worker;
    if (!window.Tesseract) await loadScript(abs("ocr/tesseract.min.js"));
    worker = await Tesseract.createWorker("spa", 1, {
      workerPath: abs("ocr/worker.min.js"), corePath: abs("ocr/"), langPath: abs("ocr/lang/"), gzip: true, workerBlobURL: false,
      logger: function (mm) { if (onProg) onProg(mm); }
    });
    return worker;
  }

  async function processFile(file) {
    var P = CFG.scan;
    if (!/^image\//.test(file.type || "")) return fail("Ese archivo no es una imagen", "Por ahora solo se leen fotos (JPG, PNG). Si es un PDF, tómale una captura de pantalla.", null);
    progress("Preparando la foto…", 5);
    var img;
    try { img = await prep(file); } catch (e) { return fail("No pude abrir la foto", "Intenta con otra foto.", null); }
    if (img.sharp < P.sharp) {
      return fail("La foto está borrosa", "Nitidez " + Math.round(img.sharp) + ", y el mínimo configurado es " + P.sharp + ".", ["Apoya el celular o los codos para que no se mueva.", "Deja que el celular enfoque antes de tomar la foto.", "Usa buena luz, sin sombras sobre el papel."]);
    }
    var w;
    try { setProg("Cargando el lector (la primera vez tarda un poco)…", 10); w = await getWorker(); }
    catch (e) { return fail("No se pudo cargar el lector de texto", "Revisa que la carpeta ocr/ esté subida completa junto a la app.", null); }
    window.XYRA_LAST_OCR = [];
    var parses = [], maxConf = 0, merged = null, chk = null;
    for (var i = 0; i < PASSES.length; i++) {
      var ps = PASSES[i], base = 15 + i * 21;
      setProg("Leyendo la factura… (lectura " + (i + 1) + " de " + PASSES.length + ")", base);
      onProg = function (mm) { if (mm.status === "recognizing text") setProg("Leyendo la factura… (lectura " + (i + 1) + " de " + PASSES.length + ")", Math.round(base + 20 * mm.progress)); };
      try {
        await w.setParameters({ tessedit_pageseg_mode: ps.psm, preserve_interword_spaces: "1" });
        var r = await w.recognize(variant(img, ps));
        maxConf = Math.max(maxConf, r.data.confidence || 0);
        (window.XYRA_LAST_OCR = window.XYRA_LAST_OCR || []).push(r.data.text);
        parses.push(C.parseReceipt(r.data.text));
      } catch (e) { continue; }
      merged = C.mergeParses(parses); chk = C.check(merged.items, merged.total, P);
      if (chk.ok && merged.items.length >= P.minItems) break;
    }
    onProg = null;
    if (!merged || !merged.items.length || merged.items.length < P.minItems) return fail("No encontré productos en la foto", "No pude reconocer líneas de compra con su precio.", ["Que se vea toda la factura, de arriba a abajo.", "Evita arrugas y reflejos sobre el papel.", "Solo facturas impresas de tienda; no sirven las escritas a mano."]);
    if (maxConf < P.conf) return fail("La lectura no es confiable", "Confianza " + Math.round(maxConf) + "% y el mínimo configurado es " + P.conf + "%. El papel puede estar muy arrugado o la letra muy tenue.", ["Estira bien el papel sobre una superficie plana.", "Toma la foto con buena luz y sin sombras.", "Si el recibo está muy gastado, anota los precios a mano en la lista."]);
    startReview(merged, maxConf);
  }

  /* ---------- revisión ---------- */
  function qFromDate(dt) { return dt ? (dt.d <= 15 ? 1 : 2) : currentQ; }
  function autoMatch(q) {
    var its = rows(q);
    st.items.forEach(function (r) {
      if (r.manual) return;
      var mt = C.matchDesc(r.desc, its, CFG.alias);
      r.item = mt ? mt.id : ""; r.how = mt ? mt.how : "";
    });
  }
  function startReview(merged, conf) {
    var dt = merged.date;
    st = { q: qFromDate(dt), total: merged.total || 0, date: dt ? dt.d + "/" + dt.m + "/" + dt.y : "", conf: conf, override: false,
      items: merged.items.map(function (x) { return { desc: x.desc, amt: x.amt, alts: x.alts || [], sure: x.sure !== false && !x.sus, on: true, item: "", manual: false }; }) };
    var fx = C.autofix(merged.items, st.total, CFG.scan.tol);
    if (fx) fx.forEach(function (f) { var it = st.items[f.i]; it.amt = f.v; it.sure = false; it.fixed = true; });
    if (!rows(st.q).length) st.q = currentQ;
    autoMatch(st.q); renderReview();
  }
  function options(sel) {
    var o = '<option value="">— sin asignar —</option>', last = -1, its = rows(st.q);
    its.forEach(function (r) {
      if (r.ci !== last) { if (last !== -1) o += "</optgroup>"; o += '<optgroup label="' + h(CFG.cats[r.ci].n) + '">'; last = r.ci; }
      o += '<option value="' + r.id + '"' + (r.id === sel ? " selected" : "") + ">" + h(r.n) + "</option>";
    });
    return o + (last !== -1 ? "</optgroup>" : "");
  }
  function calc() {
    var on = st.items.filter(function (r) { return r.on; });
    var chk = C.check(on, st.total, CFG.scan);
    var unassigned = on.filter(function (r) { return !r.item; }).reduce(function (a, r) { return a + (+r.amt || 0); }, 0);
    var assigned = on.filter(function (r) { return r.item; }).length;
    return { chk: chk, unassigned: unassigned, assigned: assigned };
  }
  function foot() {
    var c = calc(), k = c.chk, msg;
    if (!st.total) msg = '<div class="sc-warn">⚠ No encontré el total de la factura. Escríbelo para poder comprobar que todo cuadra.</div>';
    else if (k.ok) msg = '<div class="sc-ok">✔ Cuadra con el total de la factura.</div>';
    else msg = '<div class="sc-err">❌ <b>No cuadra:</b> los productos suman ' + fmt(k.sum) + ' y la factura dice ' + fmt(k.total) + ' (diferencia ' + fmt(Math.abs(k.diff)) + '). Corrige los valores marcados en amarillo o desmarca lo que no sea producto.</div>' +
      '<label class="note"><input type="checkbox" data-ov ' + (st.override ? "checked" : "") + '> Aplicar de todas formas</label>';
    var can = c.assigned > 0 && (k.ok || st.override);
    return msg + (c.unassigned ? '<p class="note">Sin asignar a un producto: ' + fmt(c.unassigned) + ' (no se sumará al gasto de la lista).</p>' : "") +
      '<div class="sc-sum"><span>Suma de productos</span><b>' + fmt(k.sum) + '</b></div>' +
      '<div class="sc-sum"><span>Total de la factura</span><input id="sc-total" type="number" inputmode="numeric" value="' + (st.total || "") + '"></div>' +
      '<div class="sc-acts"><button class="primary" data-sc="apply" ' + (can ? "" : 'disabled style="opacity:.5"') + '>Aplicar a Quincena ' + st.q + '</button><button class="ghost" data-sc="skip">Cancelar</button></div>';
  }
  function renderReview() {
    var b = box();
    b.innerHTML = '<div class="sc-head"><b>Revisa la factura</b><button class="ghost" data-sc="close" aria-label="Cerrar">✕</button></div>' +
      '<p class="note">' + (st.date ? "Fecha " + h(st.date) + " · " : "") + 'lectura ' + Math.round(st.conf) + '% · ' + st.items.length + ' líneas' + (queue.length ? " · faltan " + queue.length + " fotos" : "") + '</p>' +
      '<div class="fields" style="margin:6px 0"><div class="field"><label for="sc-q">Aplicar a</label><select id="sc-q"><option value="1"' + (st.q === 1 ? " selected" : "") + '>Quincena 1</option><option value="2"' + (st.q === 2 ? " selected" : "") + '>Quincena 2</option></select></div></div>' +
      '<div id="sc-rows">' + st.items.map(function (r, i) {
        return '<div class="sc-row ' + (r.on ? "" : "off ") + (r.sure ? "" : "flag") + '" data-r="' + i + '"><label><input type="checkbox" data-on="' + i + '" ' + (r.on ? "checked" : "") + ' aria-label="Incluir"></label>' +
          '<div class="sc-main"><div class="sc-desc">' + h(r.desc) + '</div><select data-sel="' + i + '">' + options(r.item) + '</select>' +
          (r.fixed ? '<div class="sc-alts">🛠 Corregido solo para que cuadre con el total. Verifícalo.</div>' : '') + (r.alts.length ? '<div class="sc-alts">¿Era?' + r.alts.map(function (a) { return '<button data-alt="' + i + '|' + a + '">' + fmt(a) + '</button>'; }).join("") + '</div>' : "") + '</div>' +
          '<input class="sc-amt" type="number" inputmode="numeric" data-amt="' + i + '" value="' + r.amt + '" aria-label="Monto"></div>';
      }).join("") + '</div><div class="sc-foot" id="sc-foot">' + foot() + '</div>';
  }
  function updFoot() { var f = document.getElementById("sc-foot"); if (f) f.innerHTML = foot(); }

  function apply() {
    var q = st.q, rec = { q: q, date: st.date, total: st.total, at: Date.now(), rows: [] }, id = [st.total, st.date, st.items.length].join("|");
    if ((S.f || []).some(function (r) { return r.id === id; }) && !confirm("Esta factura parece ya estar aplicada. ¿Aplicarla de nuevo?")) return;
    rec.id = id;
    st.items.forEach(function (r) {
      if (!r.on || !r.item) return;
      var amt = Math.round(+r.amt || 0), s = (S[q][r.item] = S[q][r.item] || {});
      s.p = String((Math.round(+s.p) || 0) + amt); s.c = true; rec.rows.push({ id: r.item, amt: amt });
      if (r.manual) CFG.alias[C.norm(r.desc)] = r.item;
    });
    (S.f = S.f || []).push(rec); sv(); render();
    var tot = rec.rows.reduce(function (a, r) { return a + r.amt; }, 0);
    next("✔ Se aplicaron " + rec.rows.length + " productos (" + fmt(tot) + ") a la Quincena " + q + ".");
  }
  function undo(i) {
    var rec = (S.f || [])[i]; if (!rec || !confirm("¿Deshacer esta factura? Se restan sus montos de la lista.")) return;
    rec.rows.forEach(function (r) {
      var s = S[rec.q][r.id]; if (!s) return;
      var v = (Math.round(+s.p) || 0) - r.amt; if (v > 0) s.p = String(v); else { s.p = ""; s.c = false; }
    });
    S.f.splice(i, 1); sv(); render(); home("Factura deshecha.");
  }
  function next(msg) {
    st = null;
    if (queue.length) { startFile(queue.shift()); } else { busy = false; home(msg); }
  }
  function startFile(f) { busy = true; processFile(f); }

  /* ---------- eventos ---------- */
  document.addEventListener("click", function (e) {
    var t = e.target.closest && e.target.closest("button,[data-scan]"); if (!t) return;
    if (t.dataset.scan) { currentQ = +t.dataset.scan; home(); return; }
    if (t.dataset.sc === "close") { close(); return; }
    if (t.dataset.sc === "again") { home(); return; }
    if (t.dataset.sc === "skip") { next(); return; }
    if (t.dataset.sc === "apply") { apply(); return; }
    if (t.dataset.undo !== undefined) { undo(+t.dataset.undo); return; }
    if (t.dataset.alt) { var p = t.dataset.alt.split("|"), r = st.items[+p[0]]; r.amt = +p[1]; r.sure = true; renderReview(); }
  });
  document.addEventListener("change", function (e) {
    var t = e.target;
    if (t.id === "sc-cam" || t.id === "sc-file") { var fs = Array.prototype.slice.call(t.files || []); t.value = ""; if (!fs.length || busy) return; queue = fs.slice(1); startFile(fs[0]); return; }
    if (!st) return;
    if (t.id === "sc-q") { st.q = +t.value; autoMatch(st.q); renderReview(); return; }
    if (t.dataset.on !== undefined) { st.items[+t.dataset.on].on = t.checked; t.closest(".sc-row").classList.toggle("off", !t.checked); updFoot(); return; }
    if (t.dataset.sel !== undefined) { var r = st.items[+t.dataset.sel]; r.item = t.value; r.manual = true; updFoot(); return; }
    if (t.hasAttribute("data-ov")) { st.override = t.checked; updFoot(); }
  });
  document.addEventListener("input", function (e) {
    var t = e.target; if (!st) return;
    if (t.dataset.amt !== undefined) { var r = st.items[+t.dataset.amt]; r.amt = +t.value || 0; r.sure = true; t.closest(".sc-row").classList.remove("flag"); updFoot(); return; }
    if (t.id === "sc-total") { st.total = +t.value || 0; var ff = document.getElementById("sc-foot"), fo = document.activeElement; var keep = t.value; ff.innerHTML = foot(); var nt = document.getElementById("sc-total"); nt.value = keep; nt.focus(); }
  });
})();

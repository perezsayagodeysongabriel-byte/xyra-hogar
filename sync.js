/* Xyra Hogar: inicio de sesión y sincronización con Supabase.
   Si config.js no tiene url, este archivo no hace nada y la app queda solo local. */
(function () {
  "use strict";
  var C = window.XYRA_CONFIG || {};
  if (!C.url || !C.key || !window.supabase) return;
  window.XYRA_ON = true;

  var T = "hogar_estado", KSY = "mq_sync_v1";
  var sb = window.supabase.createClient(C.url, C.key, { auth: { persistSession: true, autoRefreshToken: true } });

  var dev = (function () {
    try { var d = localStorage.getItem("mq_dev"); if (!d) { d = Math.random().toString(36).slice(2, 10); localStorage.setItem("mq_dev", d); } return d; }
    catch (e) { return "x" + Math.random().toString(36).slice(2, 8); }
  })();
  var meta = { v: "", synced: false };
  try { meta = Object.assign(meta, JSON.parse(localStorage.getItem(KSY) || "{}")); } catch (e) {}
  function saveMeta() { try { localStorage.setItem(KSY, JSON.stringify(meta)); } catch (e) {} }

  var user = null, dirty = false, pushing = false, timer = null, pending = null, channel = null, n = 0;

  /* ---------- estilos e indicador de estado ---------- */
  var css = document.createElement("style");
  css.textContent =
    ".syncst{font-size:12px;color:var(--muted);padding:4px 10px;border-radius:999px;border:1px solid var(--line);background:#fff;white-space:nowrap}" +
    ".syncst.ok{color:#1f7a4d}.syncst.warn{color:#9a5b00}.syncst.err{color:#b3261e}" +
    "#lg{position:fixed;inset:0;z-index:2000;background:#edf2ef;display:none;align-items:center;justify-content:center;padding:20px;overflow:auto}" +
    "#lg form{width:100%;max-width:360px;background:#fff;border:1px solid var(--line);border-radius:18px;padding:26px 22px;text-align:center;display:flex;flex-direction:column;gap:10px}" +
    "#lg img{border-radius:18px;align-self:center}#lg h1{margin:6px 0 0;font-size:24px}#lg p{margin:0;color:var(--muted);font-size:14px}" +
    "#lg input{padding:12px;font-size:16px;border:1px solid var(--line);border-radius:10px;width:100%;box-sizing:border-box}" +
    "#lg button{padding:12px;font-size:16px}#lg #lg-err{color:#b3261e;min-height:18px;font-size:13px}";
  document.head.appendChild(css);

  var chip = document.createElement("span");
  chip.id = "syncst"; chip.className = "syncst";
  var na = document.querySelector(".nav-actions");
  if (na) na.appendChild(chip);
  function status(t, c) { chip.textContent = t; chip.className = "syncst " + (c || ""); }

  /* ---------- pantalla de inicio de sesión ---------- */
  function showLogin(msg) {
    var o = document.getElementById("lg");
    if (!o) {
      o = document.createElement("div"); o.id = "lg";
      o.innerHTML = '<form id="lg-form" autocomplete="on"><img src="icons/icon-192.png" width="72" height="72" alt="">' +
        '<h1>Xyra Hogar</h1><p>Inicia sesión con la cuenta compartida</p>' +
        '<input id="lg-user" type="text" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="Usuario" required>' +
        '<input id="lg-pass" type="password" autocomplete="current-password" placeholder="Contraseña" required>' +
        '<button class="primary" id="lg-go" type="submit">Entrar</button><p id="lg-err" role="alert"></p></form>';
      document.body.appendChild(o);
      o.querySelector("form").addEventListener("submit", function (ev) { ev.preventDefault(); login(); });
    }
    o.style.display = "flex";
    document.getElementById("lg-err").textContent = msg || "";
  }
  function hideLogin() { var o = document.getElementById("lg"); if (o) o.style.display = "none"; }

  async function login() {
    var us = document.getElementById("lg-user").value.trim().toLowerCase(), pw = document.getElementById("lg-pass").value;
    if (/^\d{4}$/.test(pw)) pw += (C.relleno || "");
    var dom = C.dominio || "xyra.local", em = us.indexOf("@") > -1 ? us : us + "@" + dom;
    var b = document.getElementById("lg-go"), er = document.getElementById("lg-err");
    b.disabled = true; b.textContent = "Entrando…"; er.textContent = "";
    try {
      var r = await sb.auth.signInWithPassword({ email: em, password: pw });
      if (r.error) {
        er.textContent = /invalid|credentials/i.test(r.error.message) ? "Usuario o contraseña incorrectos."
          : /fetch|network/i.test(r.error.message) ? "Sin conexión. Revisa tu internet." : "No se pudo entrar: " + r.error.message;
      } else { user = r.data.user; await afterLogin(); }
    } catch (e) { er.textContent = "Sin conexión. Revisa tu internet."; }
    b.disabled = false; b.textContent = "Entrar";
  }

  /* ---------- sincronización ---------- */
  function editing() {
    var a = document.activeElement;
    return !!a && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && !document.getElementById("lg-form")?.contains(a);
  }
  function snapshot() { return { cfg: CFG, state: S, hist: HIST, pay: PAY, v: dev + "-" + Date.now().toString(36) + "-" + (++n) }; }

  function applyRemote(d) {
    if (editing()) { pending = d; return; }
    CFG = d.cfg; S = d.state || { 1: {}, 2: {} };
    HIST = Array.isArray(d.hist) ? d.hist : []; PAY = Array.isArray(d.pay) ? d.pay : [];
    norm();
    try {
      localStorage.setItem(KC, JSON.stringify(CFG)); localStorage.setItem(KS, JSON.stringify(S));
      localStorage.setItem(KH, JSON.stringify(HIST)); localStorage.setItem(KY, JSON.stringify(PAY));
    } catch (e) {}
    meta.v = d.v || ""; meta.synced = true; saveMeta();
    render(); status("Sincronizado", "ok");
  }

  async function pull() {
    if (!user) return;
    var r;
    try { r = await sb.from(T).select("data,updated_at").eq("id", 1).maybeSingle(); } catch (e) { r = { error: e }; }
    if (r.error) { status("Sin conexión", "err"); return; }
    var row = r.data;
    if (!row || !row.data || !row.data.cfg) { await pushNow(); return; }        // la nube está vacía: sube lo de este celular
    if (!meta.synced) { dirty = false; applyRemote(row.data); return; }          // celular nuevo: recibe lo de la nube
    if (dirty) { await pushNow(); return; }
    if (row.data.v !== meta.v) applyRemote(row.data); else status("Sincronizado", "ok");
  }

  async function pushNow() {
    if (!user) return;
    if (pushing) { dirty = true; return; }
    clearTimeout(timer); pending = null; pushing = true; dirty = false; status("Guardando…", "warn");
    var data = snapshot(), prev = meta.v, err = null;
    meta.v = data.v;
    try { var r = await sb.from(T).upsert({ id: 1, data: data, updated_at: new Date().toISOString() }); err = r.error; } catch (e) { err = e; }
    pushing = false;
    if (err) { meta.v = prev; dirty = true; status("Sin conexión: se enviará luego", "err"); return; }
    meta.synced = true; saveMeta();
    if (dirty) window.pushSoon(); else status("Sincronizado", "ok");
  }

  window.pushSoon = function () {            // lo llama sv() cada vez que cambia algo
    if (!user && !meta.synced) return;
    dirty = true; status("Guardando…", "warn");
    clearTimeout(timer); timer = setTimeout(pushNow, 900);
  };

  function listen() {
    if (channel) return;
    channel = sb.channel("hogar-estado").on("postgres_changes", { event: "*", schema: "public", table: T }, function (p) {
      var d = p.new && p.new.data;
      if (!d || !d.cfg || d.v === meta.v || dirty || pushing) return;
      applyRemote(d);
    }).subscribe();
  }

  async function afterLogin() {
    var mail = (user && user.email) || "", sfx = "@" + (C.dominio || "xyra.local");
    window.XYRA_EMAIL = mail.slice(-sfx.length) === sfx ? mail.slice(0, -sfx.length) : mail;
    hideLogin(); status("Sincronizando…", "warn");
    await pull(); listen();
  }

  async function start() {
    var ses = null;
    try { var r = await sb.auth.getSession(); ses = r.data && r.data.session; } catch (e) {}
    if (ses) { user = ses.user; await afterLogin(); return; }
    if (!navigator.onLine && meta.synced) { status("Sin conexión", "err"); return; }   // sin internet: usa lo guardado
    showLogin();
  }

  sb.auth.onAuthStateChange(function (ev) { if (ev === "SIGNED_OUT") { user = null; showLogin(); } });

  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") { if (user) pull(); else start(); }
  });
  window.addEventListener("online", function () { if (user) { if (dirty) pushNow(); else pull(); } else start(); });
  window.addEventListener("offline", function () { status("Sin conexión", "err"); });
  document.addEventListener("focusout", function () {
    if (!pending) return;
    setTimeout(function () {
      if (!pending || editing()) return;
      var d = pending; pending = null;
      if (!dirty && !pushing) applyRemote(d);
    }, 50);
  });
  setInterval(function () { if (user && dirty && !pushing) pushNow(); }, 20000);

  document.addEventListener("click", async function (e) {
    var b = e.target.closest && e.target.closest("#logout");
    if (!b) return;
    if (!confirm("¿Cerrar sesión en este celular?\n\nLos datos de este teléfono se borran y volverán a bajar cuando inicies sesión.")) return;
    if (dirty) await pushNow();
    if (dirty && !confirm("Hay cambios que no se han enviado y se perderán. ¿Cerrar sesión de todos modos?")) return;
    try { await sb.auth.signOut(); } catch (x) {}
    try { [KC, KS, KH, KY, KP, KSY].forEach(function (k) { localStorage.removeItem(k); }); } catch (x) {}
    location.reload();
  });

  status("Conectando…", "warn");
  start();
})();

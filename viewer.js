/* Nathsiv · Gestor de catálogos — modo libro
   Visor de doble página que genera cada página al vuelo con el mismo motor que el PDF final
   (texto vectorial y fotos originales), y la dibuja con pdf.js a la resolución de la pantalla. */
'use strict';
(function () {
  const PW = 595.2756, PH = 841.8898;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DPR = () => Math.min(window.devicePixelRatio || 1, 3);
  const MAX_AREA = 9e6;           // píxeles máximos de un lienzo completo (seguro en iPhone/iPad)
  const MAXZ = 8, MINZ = 0.5;
  let S = null;                   // estado del visor abierto
  let pendingBack = 0;            // retrocesos del historial lanzados por el propio visor
  window.addEventListener('popstate', () => {
    if (pendingBack > 0) { pendingBack--; return; }
    if (S) { S.hist = false; close(); }
  });

  /* ---------- caché LRU ---------- */
  class LRU {
    constructor(n, onDrop) { this.n = n; this.m = new Map(); this.onDrop = onDrop; }
    get(k) { if (!this.m.has(k)) return undefined; const v = this.m.get(k); this.m.delete(k); this.m.set(k, v); return v; }
    set(k, v) { this.m.delete(k); this.m.set(k, v); while (this.m.size > this.n) { const [ok, ov] = this.m.entries().next().value; this.m.delete(ok); if (this.onDrop) this.onDrop(ov); } }
    clear() { if (this.onDrop) for (const v of this.m.values()) this.onDrop(v); this.m.clear(); }
  }

  /* ---------- cola de trabajos (máx. 2 a la vez, prioridad a lo visible) ---------- */
  const Q = { run: 0, list: [] };
  function enqueue(job) { Q.list.push(job); pump(); }
  function pump() {
    while (Q.run < 2 && Q.list.length) {
      Q.list.sort((a, b) => a.pri() - b.pri());
      const j = Q.list.shift();
      if (j.dead()) continue;
      Q.run++;
      Promise.resolve().then(j.fn).catch(e => { if (!/cancel/i.test(String(e && (e.name || e.message)))) console.warn(e); }).finally(() => { Q.run--; pump(); });
    }
  }

  /* ---------- obtención de páginas ---------- */
  function pageBytes(i) {
    let p = S.bytes.get(i);
    if (!p) {
      const key = S.key;
      p = NSEngine.build(key, S.db, S.prods, S.asset, { only: new Set([i]), layout: S.layout }).then(r => r.bytes);
      p.catch(() => S && S.bytes.m.delete(i));
      S.bytes.set(i, p);
    }
    return p;
  }
  async function pdfPage(i) {
    let p = S.docs.get(i);
    if (!p) {
      p = (async () => { const lib = await S.pdfjs(); const bytes = await pageBytes(i); const doc = await lib.getDocument({ data: bytes.slice(0), isEvalSupported: false, disableFontFace: false }).promise; const pg = await doc.getPage(1); return { doc, pg }; })();
      p.catch(() => S && S.docs.m.delete(i));
      S.docs.set(i, p);
    }
    return p;
  }

  /* ---------- interfaz ---------- */
  function build() {
    const root = document.createElement('div'); root.id = 'bk'; root.className = 'bk';
    root.innerHTML = `
    <button class="bk-back" data-a="close" aria-label="Volver al gestor"><svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg><span>Volver al gestor</span></button>
    <div class="bk-bar" id="bkBar">
      <div class="bk-title"><b id="bkName"></b><select id="bkVer" title="Versión"></select></div>
      <div class="bk-grp bk-modes" role="group" aria-label="Vista">
        <button class="bk-b bk-lbl" data-m="single" title="Single Page · una página">Single Page</button>
        <button class="bk-b bk-lbl" data-m="double" title="Double Page · doble página">Double Page</button>
        <button class="bk-b" data-m="scroll" title="Desplazamiento vertical">☰</button>
      </div>
      <div class="bk-grp">
        <button class="bk-b" data-a="prev" title="Anterior (←)">‹</button>
        <input id="bkPg" inputmode="numeric" aria-label="Página"><span class="bk-of" id="bkOf"></span>
        <button class="bk-b" data-a="next" title="Siguiente (→)">›</button>
      </div>
      <div class="bk-grp">
        <button class="bk-b" data-a="zout" title="Alejar (−)">−</button>
        <button class="bk-zl" data-a="zfit" id="bkZ" title="Ajustar (0)">100%</button>
        <button class="bk-b" data-a="zin" title="Ampliar (+)">+</button>
      </div>
      <div class="bk-search"><input id="bkQ" type="search" placeholder="Buscar modelo o referencia" autocomplete="off"><div class="bk-res" id="bkRes" hidden></div></div>
      <div class="bk-grp bk-right">
        <button class="bk-b" data-a="thumbs" title="Miniaturas">▦</button>
        <button class="bk-b bk-fs" data-a="full" title="Pantalla completa (F)"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
      </div>
    </div>
    <div class="bk-pill" id="bkPill" hidden></div>
    <div class="bk-ask" id="bkAsk" hidden><div class="bk-askbox">
      <b>¿Ver el catálogo a pantalla completa?</b>
      <p>Ocupa toda la pantalla. Toca la página para mostrar u ocultar los controles.</p>
      <label><input type="checkbox" id="bkAskMem"> Recordar mi elección</label>
      <div><button class="bk-btn" data-ask="no">Ahora no</button><button class="bk-btn pri" data-ask="yes">Pantalla completa</button></div>
    </div></div>
    <div class="bk-body">
      <aside class="bk-th" id="bkTh" hidden></aside>
      <div class="bk-vp" id="bkVp" tabindex="0"><div class="bk-stage" id="bkStage"></div></div>
    </div>
    <div class="bk-load" id="bkLoad" hidden></div>`;
    document.body.appendChild(root);
    return root;
  }

  async function open(opts) {
    if (S) close();
    const root = build();
    document.documentElement.classList.add('bk-open');
    const vp = $('#bkVp', root), stage = $('#bkStage', root);
    S = {
      root, vp, stage, key: opts.key, db: opts.db, prods: opts.prods, asset: opts.asset, pdfjs: opts.pdfjs,
      layout: NSEngine.paginate(opts.key, opts.db, opts.prods), versions: opts.versions || [], verId: opts.verId, onVersion: opts.onVersion,
      auto: !opts.mode, mode: opts.mode || autoMode(), cur: 0, z: 1, pages: [], barOn: true, fs: false, imm: false,
      bytes: new LRU(48), docs: new LRU(14, v => v.then(o => o.doc.destroy()).catch(() => { })),
      bmp: new LRU(20, c => { if (!c.isConnected) { c.width = c.height = 0; } }), bmpP: new Map(),
      thumbsOn: false, name: opts.title
    };
    S.n = S.layout.length;
    $('#bkName', root).textContent = opts.title;
    const sel = $('#bkVer', root);
    sel.innerHTML = S.versions.map(v => `<option value="${esc(v.id)}" ${v.id === S.verId ? 'selected' : ''}>${esc(v.label)}</option>`).join('');
    sel.hidden = S.versions.length < 2;
    sel.onchange = () => { const v = sel.value; const p = S.cur; S.onVersion && S.onVersion(v, p); };
    $('#bkOf', root).textContent = '/ ' + S.n;
    bindUI();
    S.cur = Math.max(0, Math.min(S.n - 1, opts.page || 0));
    layoutPages();
    goPage(S.cur, true);
    vp.focus({ preventScroll: true });
    // botón Atrás del navegador / gesto de volver del iPad = salir del modo libro
    S.hist = false;
    try { history.pushState({ nsvBook: 1 }, ''); S.hist = true; } catch (e) { }
    S.onFs = () => { if (!S) return; S.fs = !!(document.fullscreenElement || document.webkitFullscreenElement); syncFs(); };
    document.addEventListener('fullscreenchange', S.onFs); document.addEventListener('webkitfullscreenchange', S.onFs);
    // preguntar por la pantalla completa (si no lo ha recordado)
    let pref = null; try { pref = localStorage.getItem('nsvFullscreen'); } catch (e) { }
    if (opts.askFull === false || pref === 'no') hideBarSoon();
    else if (pref === 'yes') { askShown(false); enterFull(); }
    else askShown(true);
  }
  function autoMode() { const w = window.innerWidth, h = window.innerHeight; if (w < 600) return 'single'; return w > h ? 'double' : 'single'; }
  function askShown(on) {
    const a = $('#bkAsk', S.root); a.hidden = !on;
    if (!on) return;
    a.querySelectorAll('[data-ask]').forEach(b => b.onclick = () => {
      const yes = b.dataset.ask === 'yes';
      try { if ($('#bkAskMem', S.root).checked) localStorage.setItem('nsvFullscreen', yes ? 'yes' : 'no'); } catch (e) { }
      a.hidden = true; if (yes) enterFull(); else hideBarSoon();
    });
  }
  /* ---------- pantalla completa / modo inmersivo ---------- */
  function fsSupported() { const el = S.root; return !!(document.fullscreenEnabled || document.webkitFullscreenEnabled) && !!(el.requestFullscreen || el.webkitRequestFullscreen); }
  async function enterFull() {
    const el = S.root;
    if (fsSupported()) {
      try { if (el.requestFullscreen) await el.requestFullscreen({ navigationUI: 'hide' }); else await el.webkitRequestFullscreen(); S.fs = true; }
      catch (e) { S.fs = false; }
    }
    if (!S.fs) S.imm = true;   // iPhone u otros sin pantalla completa nativa: modo inmersivo
    syncFs(); hideBarSoon(1200);
  }
  function exitFull() {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
    else if (document.webkitFullscreenElement) document.webkitExitFullscreen();
    S.fs = false; S.imm = false; syncFs(); showBar();
  }
  function syncFs() {
    if (!S) return;
    const on = S.fs || S.imm;
    S.root.classList.toggle('bk-imm', on);
    const b = S.root.querySelector('[data-a=full]'); if (b) { b.classList.toggle('on', on); b.title = on ? 'Salir de pantalla completa' : 'Pantalla completa (F)'; }
    setTimeout(() => S && S.onResize && S.onResize(), 60);
  }
  /* ---------- barra que se oculta sola ---------- */
  function showBar() {
    if (!S) return; S.barOn = true; S.root.classList.remove('bk-hidebar'); hideBarSoon();
  }
  function hideBar() {
    if (!S) return;
    const q = $('#bkQ', S.root);
    if (document.activeElement === q || !$('#bkRes', S.root).hidden || !$('#bkAsk', S.root).hidden || document.activeElement === $('#bkPg', S.root)) { hideBarSoon(); return; }
    S.barOn = false; S.root.classList.add('bk-hidebar');
  }
  function hideBarSoon(ms) { if (!S) return; clearTimeout(S.barT); S.barT = setTimeout(hideBar, ms || 3500); }
  function toggleBar() { if (S.barOn) hideBar(); else showBar(); }
  function pill() {
    if (!S || S.barOn) return;
    const p = $('#bkPill', S.root); const sp = S.mode === 'double' ? spreads()[spreadOf(S.cur)] : [S.cur];
    p.textContent = (sp.length > 1 ? `${sp[0] + 1}-${sp[1] + 1}` : sp[0] + 1) + ' / ' + S.n; p.hidden = false;
    clearTimeout(S.pillT); S.pillT = setTimeout(() => { p.hidden = true; }, 1400);
  }
  function close() {
    if (!S) return;
    Q.list.length = 0;
    S.docs.clear(); S.bytes.clear(); S.bmp.clear();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', S.onResize);
    document.removeEventListener('fullscreenchange', S.onFs); document.removeEventListener('webkitfullscreenchange', S.onFs);
    document.removeEventListener('click', S.onDocClick, true);
    if (document.webkitFullscreenElement && document.webkitExitFullscreen) try { document.webkitExitFullscreen(); } catch (e) { }
    clearTimeout(S.barT); clearTimeout(S.pillT);
    const hadHist = S.hist;
    S.root.remove(); document.documentElement.classList.remove('bk-open');
    S = null;
    if (hadHist) { try { pendingBack++; history.back(); } catch (e) { pendingBack = Math.max(0, pendingBack - 1); } }
  }

  /* ---------- geometría ---------- */
  function spreads() {
    if (S.mode === 'double') { const out = [[0]]; for (let i = 1; i < S.n; i += 2) out.push(i + 1 < S.n ? [i, i + 1] : [i]); return out; }
    return Array.from({ length: S.n }, (_, i) => [i]);
  }
  function spreadOf(i) { const sp = spreads(); return sp.findIndex(s => s.includes(i)); }
  function avail() { const pad = S.mode === 'scroll' ? 24 : (window.innerWidth < 900 ? 12 : 28); return { w: S.vp.clientWidth - pad, h: S.vp.clientHeight - (S.mode === 'scroll' ? 0 : pad) }; }
  function baseScale() {
    const a = avail();
    if (S.mode === 'scroll') return Math.min(a.w, 1100) / PW;
    const cols = S.mode === 'double' ? 2 : 1;
    return Math.max(0.1, Math.min(a.w / (PW * cols), a.h / PH));
  }

  function layoutPages() {
    const st = S.stage; st.innerHTML = ''; S.pages = [];
    st.className = 'bk-stage ' + S.mode;
    const s = baseScale() * S.z, w = Math.round(PW * s), h = Math.round(PH * s);
    S.pw = w; S.ph = h;
    if (S.mode === 'scroll') {
      st.style.padding = `calc(64px + env(safe-area-inset-top)) 12px calc(24px + env(safe-area-inset-bottom))`;
      for (let i = 0; i < S.n; i++) st.appendChild(pageEl(i, w, h));
    } else {
      const sp = spreads()[spreadOf(S.cur)] || [0];
      S.stage.style.padding = (window.innerWidth < 900 ? 6 : 14) + 'px';
      const wrap = document.createElement('div'); wrap.className = 'bk-spread';
      const gap = () => { const g = document.createElement('div'); g.className = 'bk-gap'; g.style.width = w + 'px'; g.style.height = h + 'px'; return g; };
      if (S.mode === 'double' && sp.length === 1) { wrap.classList.add('solo'); if (sp[0] === 0) wrap.appendChild(gap()); }
      for (const i of sp) wrap.appendChild(pageEl(i, w, h));
      if (S.mode === 'double' && sp.length === 1 && sp[0] !== 0) wrap.appendChild(gap());
      S.wrap = wrap;
      st.appendChild(wrap);
    }
    updateZoomLabel();
    schedule(0);
  }
  function pageEl(i, w, h) {
    const d = document.createElement('div'); d.className = 'bk-pg'; d.style.width = w + 'px'; d.style.height = h + 'px'; d.dataset.i = i;
    d.innerHTML = `<canvas class="base"></canvas><canvas class="det"></canvas><div class="bk-spin"></div><span class="bk-no">${i + 1}</span>`;
    const o = { i, el: d, base: d.querySelector('.base'), det: d.querySelector('.det'), rs: 0, task: null, dtask: null, w, h };
    S.pages.push(o);
    const sc = scaleFor(w), c = S.bmp.get(bkey(i, sc)); if (c) place(o, c, sc);
    return d;
  }

  /* ---------- renderizado ---------- */
  let tmr = null;
  function schedule(ms) { clearTimeout(tmr); tmr = setTimeout(update, ms == null ? 90 : ms); }
  function visible(o) {
    const r = o.el.getBoundingClientRect(), v = S.vp.getBoundingClientRect();
    return r.bottom > v.top - v.height * 0.8 && r.top < v.bottom + v.height * 0.8 && r.right > v.left - 50 && r.left < v.right + 50;
  }
  function onScreen(o) { const r = o.el.getBoundingClientRect(), v = S.vp.getBoundingClientRect(); return r.bottom > v.top && r.top < v.bottom && r.right > v.left && r.left < v.right; }
  function update() {
    if (!S) return;
    const v = S.vp.getBoundingClientRect();
    for (const o of S.pages) {
      const near = visible(o);
      if (near) { renderBase(o); }
      else if (S.mode === 'scroll' && o.rs) { // liberar memoria de páginas lejanas
        const r = o.el.getBoundingClientRect();
        if (r.bottom < v.top - v.height * 3 || r.top > v.bottom + v.height * 3) { if (o.task) o.task.cancel(); if (o.base._k) S.bmp.m.delete(o.base._k); o.base.width = o.base.height = 0; o.det.width = o.det.height = 0; o.rs = 0; o.pending = 0; o.el.classList.remove('ok'); }
      }
      if (onScreen(o)) renderDetail(o); else if (o.det.width) { o.det.width = o.det.height = 0; o.det.style.display = 'none'; }
    }
    // precarga de las páginas siguientes y anteriores
    const ids = S.pages.filter(onScreen).map(o => o.i);
    const lo = Math.min(...ids, S.cur), hi = Math.max(...ids, S.cur);
    for (const i of [hi + 1, hi + 2, lo - 1, hi + 3, lo - 2, hi + 4, hi + 5, lo - 3]) if (i >= 0 && i < S.n) pageBytes(i);
    if (S.mode !== 'scroll' && S.z <= 1.01 && S.pw) {
      // precarga en el sentido en que se está leyendo: primero las hojas siguientes, luego una hacia atrás
      const sc = scaleFor(S.pw), fw = S.dir < 0 ? -1 : 1, per = S.mode === 'double' ? 2 : 1, ahead = per * 4, a = fw > 0 ? hi : lo, b = fw > 0 ? lo : hi;
      const want = []; for (let j = 1; j <= ahead; j++) want.push(a + fw * j); for (let j = 1; j <= per * 2; j++) want.push(b - fw * j);
      // anular la precarga que ya no sirve (páginas que quedan lejos)
      Q.list = Q.list.filter(jb => { if (jb.page == null || want.includes(jb.page) || ids.includes(jb.page)) return true; if (jb.rej) jb.rej(new Error('cancel')); return false; });
      want.forEach((i, k) => { if (i >= 0 && i < S.n) getBmp(i, sc, 2 + k * 0.01); });
    }
    updateHeader(ids);
  }
  function wantScale(o) { return (o.w / PW) * DPR(); }
  function scaleFor(w) { let sc = (w / PW) * DPR(); if (PW * sc * PH * sc > MAX_AREA) sc = Math.sqrt(MAX_AREA / (PW * PH)); return Math.round(sc * 1000) / 1000; }
  const bkey = (i, sc) => i + '@' + sc.toFixed(3);
  // página dibujada (lienzo) a una escala; se guarda para reutilizarla al pasar página sin parpadeos
  function getBmp(i, sc, pri) {
    const k = bkey(i, sc); const c = S.bmp.get(k); if (c) return Promise.resolve(c);
    if (S.bmpP.has(k)) return S.bmpP.get(k);
    const my = S;
    const pr = new Promise((res, rej) => enqueue({
      page: pri >= 2 ? i : null, rej: e => { my.bmpP.delete(k); rej(e); },
      pri: () => (pri != null ? pri : 1) + Math.abs(i - (S ? S.cur : 0)) / 1000, dead: () => S !== my,
      fn: async () => {
        try {
          const { pg } = await pdfPage(i); if (S !== my) return rej(new Error('cancel'));
          const vpt = pg.getViewport({ scale: sc });
          const cv = document.createElement('canvas'); cv.width = Math.ceil(vpt.width); cv.height = Math.ceil(vpt.height);
          const ctx = cv.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
          await pg.render({ canvasContext: ctx, viewport: vpt, intent: 'display', annotationMode: 0 }).promise;
          if (S !== my) return rej(new Error('cancel'));
          cv._k = k; S.bmp.set(k, cv); res(cv);
        } catch (e) { rej(e); } finally { my.bmpP.delete(k); }
      }
    }));
    S.bmpP.set(k, pr); pr.catch(() => { }); return pr;
  }
  function place(o, c, sc) {
    if (o.base === c) return;
    c.className = 'base'; if (c.parentNode && c.parentNode !== o.el) c.parentNode.removeChild(c);
    o.el.replaceChild(c, o.base); o.base = c; o.rs = sc; o.pending = 0; o.el.classList.add('ok');
  }
  function renderBase(o) {
    const sc = scaleFor(o.w);
    if (o.rs && Math.abs(o.rs - sc) / sc < 0.08) return;
    if (o.pending === sc) return;
    const ready = S.bmp.get(bkey(o.i, sc)); if (ready) { place(o, ready, sc); return; }
    o.pending = sc; const myW = o.w;
    getBmp(o.i, sc, onScreen(o) ? 0 : 1).then(c => {
      if (!S || !o.el.isConnected || o.w !== myW) return;
      place(o, c, sc); if (onScreen(o)) renderDetail(o);   // intercambio sin parpadeo
    }).catch(() => { o.pending = 0; });
  }
  // detalle a resolución completa de la parte visible cuando la página ampliada supera el lienzo base
  function renderDetail(o) {
    const want = wantScale(o);
    if (!o.rs || o.rs >= want * 0.97) { if (o.det.width) { o.det.width = o.det.height = 0; o.det.style.display = 'none'; } return; }
    const r = o.el.getBoundingClientRect(), v = S.vp.getBoundingClientRect();
    const x0 = Math.max(r.left, v.left) - r.left, y0 = Math.max(r.top, v.top) - r.top;
    const x1 = Math.min(r.right, v.right) - r.left, y1 = Math.min(r.bottom, v.bottom) - r.top;
    if (x1 - x0 < 4 || y1 - y0 < 4) return;
    const key = [x0, y0, x1, y1, o.w].map(Math.round).join(',');
    if (o.dkey === key) return;
    o.dkey = key;
    const myW = o.w;
    enqueue({
      pri: () => 0.5,
      dead: () => !S || !o.el.isConnected || o.dkey !== key || o.w !== myW,
      fn: async () => {
        const { pg } = await pdfPage(o.i);
        const d = DPR(), sc = want;
        const vpt = pg.getViewport({ scale: sc });
        const c = document.createElement('canvas');
        c.width = Math.ceil((x1 - x0) * d); c.height = Math.ceil((y1 - y0) * d);
        const ctx = c.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        o.dtask = pg.render({ canvasContext: ctx, viewport: vpt, transform: [1, 0, 0, 1, -x0 * d, -y0 * d], intent: 'display', annotationMode: 0 });
        await o.dtask.promise; o.dtask = null;
        if (!S || o.dkey !== key || !o.el.isConnected) return;
        c.className = 'det'; c.style.cssText = `display:block;left:${x0}px;top:${y0}px;width:${x1 - x0}px;height:${y1 - y0}px`;
        o.el.replaceChild(c, o.det); o.det = c;
      }
    });
  }

  /* ---------- navegación ---------- */
  function updateHeader(ids) {
    if (!S) return;
    if (S.mode === 'scroll') {
      const v = S.vp.getBoundingClientRect(); let best = S.cur, bd = 1e9;
      for (const o of S.pages) { const r = o.el.getBoundingClientRect(); const d = Math.abs(r.top - v.top - 10); if (r.bottom > v.top + 40 && d < bd) { bd = d; best = o.i; } }
      S.cur = best;
    }
    const sp = S.mode === 'double' ? spreads()[spreadOf(S.cur)] : [S.cur];
    const pg = $('#bkPg', S.root); if (document.activeElement !== pg) pg.value = sp.length > 1 ? `${sp[0] + 1}-${sp[1] + 1}` : String(sp[0] + 1);
    markThumb();
  }
  function goPage(i, instant) {
    if (!S) return;
    i = Math.max(0, Math.min(S.n - 1, i));
    S.cur = i;
    if (S.mode === 'scroll') {
      const o = S.pages[i]; if (o) S.vp.scrollTo({ top: o.el.offsetTop - 12, behavior: instant ? 'auto' : 'smooth' });
      schedule(instant ? 0 : 200);
    } else { layoutPages(); S.vp.scrollTo(0, 0); }
    updateHeader();
  }
  function step(d) {
    if (S.mode === 'scroll') { const o = S.pages[Math.max(0, Math.min(S.n - 1, S.cur + d))]; S.vp.scrollTo({ top: o.el.offsetTop - 12, behavior: 'smooth' }); return; }
    const sp = spreads(); const k = spreadOf(S.cur) + d; if (k < 0 || k >= sp.length) return;
    S.dir = d; S.cur = sp[k][0]; layoutPages(); S.vp.scrollTo(0, 0); updateHeader(); pill();
  }

  function setMode(m, isAuto) {
    if (!isAuto) S.auto = false;
    const keep = S.cur; S.mode = m; S.z = 1;
    S.root.querySelectorAll('[data-m]').forEach(b => b.classList.toggle('on', b.dataset.m === m));
    layoutPages(); goPage(keep, true);
  }

  /* ---------- zoom con punto focal ---------- */
  function zoomTo(z, fx, fy) {
    z = Math.max(MINZ, Math.min(MAXZ, z)); if (!S || Math.abs(z - S.z) < 0.001) return;
    const vp = S.vp, vr = vp.getBoundingClientRect();
    if (fx == null) { fx = vr.width / 2; fy = vr.height / 2; }
    const cw = S.stage.scrollWidth || 1, ch = S.stage.scrollHeight || 1;
    const rx = (vp.scrollLeft + fx) / cw, ry = (vp.scrollTop + fy) / ch;
    const keepCur = S.cur;
    S.z = z;
    const s = baseScale() * S.z, w = Math.round(PW * s), h = Math.round(PH * s);
    S.pw = w; S.ph = h;
    for (const o of S.pages) {
      o.w = w; o.h = h; o.el.style.width = w + 'px'; o.el.style.height = h + 'px';
      o.dkey = null; if (o.det.width) { o.det.style.display = 'none'; }
    }
    const ncw = S.stage.scrollWidth, nch = S.stage.scrollHeight;
    vp.scrollLeft = rx * ncw - fx; vp.scrollTop = ry * nch - fy;
    S.cur = keepCur;
    updateZoomLabel(); schedule(140);
  }
  function updateZoomLabel() {
    const b = $('#bkZ', S.root); if (b) b.textContent = Math.round(S.z * 100) + '%';
    // sin ampliar en modo página: gestos propios (deslizar); ampliado o vertical: desplazamiento nativo
    S.vp.style.touchAction = (S.mode !== 'scroll' && S.z <= 1.01) ? 'none' : 'pan-x pan-y';
  }

  /* ---------- miniaturas ---------- */
  function buildThumbs() {
    const th = $('#bkTh', S.root); th.innerHTML = '';
    const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { renderThumb(e.target); io.unobserve(e.target); } }), { root: th, rootMargin: '300px' });
    for (let i = 0; i < S.n; i++) {
      const t = document.createElement('button'); t.className = 'bk-t'; t.dataset.i = i;
      t.innerHTML = `<canvas width="1" height="1"></canvas><span>${i + 1}</span>`;
      t.onclick = () => { goPage(i); if (window.innerWidth < 760) toggleThumbs(false); };
      th.appendChild(t); io.observe(t);
    }
    S.thIO = io; markThumb();
  }
  function renderThumb(t) {
    const i = +t.dataset.i;
    enqueue({
      pri: () => 2 + Math.abs(i - S.cur) / 1000, dead: () => !S || !t.isConnected,
      fn: async () => {
        const { pg } = await pdfPage(i); const sc = (120 * DPR()) / PW; const vpt = pg.getViewport({ scale: sc });
        const c = document.createElement('canvas'); c.width = Math.ceil(vpt.width); c.height = Math.ceil(vpt.height);
        const ctx = c.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: ctx, viewport: vpt, annotationMode: 0 }).promise;
        if (t.isConnected) t.replaceChild(c, t.querySelector('canvas'));
      }
    });
  }
  function markThumb() {
    if (!S || !S.thumbsOn) return;
    const sp = S.mode === 'double' ? spreads()[spreadOf(S.cur)] : [S.cur];
    S.root.querySelectorAll('.bk-t.on').forEach(t => t.classList.remove('on'));
    sp.forEach(i => { const t = S.root.querySelector(`.bk-t[data-i="${i}"]`); if (t) { t.classList.add('on'); } });
    const t = S.root.querySelector(`.bk-t[data-i="${sp[0]}"]`);
    if (t) { const th = $('#bkTh', S.root); const r = t.getBoundingClientRect(), R = th.getBoundingClientRect(); if (r.top < R.top || r.bottom > R.bottom) th.scrollTop += r.top - R.top - R.height / 2 + r.height / 2; }
  }
  function toggleThumbs(on) {
    S.thumbsOn = on == null ? !S.thumbsOn : on;
    const th = $('#bkTh', S.root); th.hidden = !S.thumbsOn;
    if (S.thumbsOn && !th.children.length) buildThumbs();
    S.root.querySelector('[data-a=thumbs]').classList.toggle('on', S.thumbsOn);
    setTimeout(() => { if (S.mode !== 'scroll') layoutPages(); else zoomTo(S.z + 1e-6); markThumb(); }, 30);
  }

  /* ---------- búsqueda ---------- */
  function norm(s) { return String(s || '').toUpperCase().replace(/[^A-Z0-9Ñ]/g, ''); }
  function search(q) {
    const res = $('#bkRes', S.root); q = q.trim();
    if (q.length < 2) { res.hidden = true; return; }
    const nq = norm(q), words = q.toUpperCase().split(/\s+/).filter(Boolean);
    const out = [];
    S.layout.forEach((L, i) => (L.items || []).forEach(it => {
      const p = it.p; if (!p) return;
      const codes = (p.codes || []).map(c => c.t), hay = [p.n, ...codes, p.alias, ...(p.ean || []), ...(p.desc || []).map(d => d.t), p.brand].join(' ').toUpperCase();
      let sc = 0;
      if (String(p.n) === q.trim()) sc = 100;
      else if (codes.some(c => norm(c) === nq) || (p.ean || []).includes(q.trim())) sc = 90;
      else if (codes.some(c => norm(c).includes(nq)) || norm(p.alias).includes(nq)) sc = 70;
      else if (words.every(w => hay.includes(w))) sc = 40;
      if (sc) out.push({ sc, i, it, p });
    }));
    out.sort((a, b) => b.sc - a.sc || a.i - b.i);
    res.innerHTML = out.length ? out.slice(0, 40).map((r, k) => `<button data-k="${k}"><b class="bk-n">${r.p.n}</b> ${esc((r.p.codes[0] || {}).t || '')} <span>${esc((r.p.desc || []).map(d => d.t).join(' ').slice(0, 48))}</span><em>pág. ${r.i + 1}</em></button>`).join('') : '<div class="bk-none">Sin resultados en este catálogo</div>';
    res.hidden = false;
    res.querySelectorAll('button').forEach(b => b.onclick = () => { const r = out[+b.dataset.k]; res.hidden = true; $('#bkQ', S.root).blur(); S.vp.focus({ preventScroll: true }); goPage(r.i); setTimeout(() => flash(r), 250); });
  }
  function flash(r) {
    const o = S.pages.find(o => o.i === r.i); if (!o) return;
    const s = o.w / PW, it = r.it, h = it.hh || NSEngine.rowH(r.p);
    const x = (S.key === 'N' ? 6 : it.x) * s, w = (S.key === 'N' ? 588 : (r.p.tpl === 'half' ? 270 : 569)) * s;
    const m = document.createElement('div'); m.className = 'bk-hit';
    m.style.cssText = `left:${x}px;top:${it.y * s}px;width:${w}px;height:${h * s}px`;
    o.el.appendChild(m); setTimeout(() => m.remove(), 2600);
    if (S.z > 1.01 || S.mode === 'scroll') { const er = o.el.getBoundingClientRect(), vr = S.vp.getBoundingClientRect(); S.vp.scrollBy({ top: er.top - vr.top + it.y * s - vr.height / 3, behavior: 'smooth' }); }
  }

  /* ---------- eventos ---------- */
  function onKey(e) {
    if (!S) return;
    const t = e.target; const typing = t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA');
    if (e.key === 'Escape') { if (typing) { t.blur(); return; } if (document.fullscreenElement || document.webkitFullscreenElement) return; e.preventDefault(); if (S.imm) { exitFull(); return; } close(); return; }
    showBar();
    if (typing) return;
    const k = e.key;
    if (k === 'ArrowRight' || k === 'PageDown' || (k === ' ' && S.mode !== 'scroll')) { if (S.z > 1.01 && k === 'ArrowRight' && S.vp.scrollLeft + S.vp.clientWidth < S.vp.scrollWidth - 2) return; e.preventDefault(); step(1); }
    else if (k === 'ArrowLeft' || k === 'PageUp') { if (S.z > 1.01 && k === 'ArrowLeft' && S.vp.scrollLeft > 2) return; e.preventDefault(); step(-1); }
    else if ((k === 'ArrowDown' || k === 'ArrowUp') && S.mode !== 'scroll' && S.z <= 1.01) { e.preventDefault(); step(k === 'ArrowDown' ? 1 : -1); }
    else if (k === 'Home') { e.preventDefault(); goPage(0); }
    else if (k === 'End') { e.preventDefault(); goPage(S.n - 1); }
    else if (k === '+' || k === '=') { e.preventDefault(); zoomTo(S.z * 1.25); }
    else if (k === '-' || k === '_') { e.preventDefault(); zoomTo(S.z / 1.25); }
    else if (k === '0') { e.preventDefault(); zoomTo(1); }
    else if (k === 'f' || k === 'F') { e.preventDefault(); fullscreen(); }
  }
  function fullscreen() { if (S.fs || S.imm) exitFull(); else enterFull(); }
  function bindUI() {
    const R = S.root, vp = S.vp;
    R.querySelectorAll('[data-m]').forEach(b => { b.classList.toggle('on', b.dataset.m === S.mode); b.onclick = () => setMode(b.dataset.m); });
    R.querySelector('[data-a=close]').onclick = close;
    R.querySelector('[data-a=prev]').onclick = () => step(-1);
    R.querySelector('[data-a=next]').onclick = () => step(1);
    R.querySelector('[data-a=zin]').onclick = () => zoomTo(S.z * 1.25);
    R.querySelector('[data-a=zout]').onclick = () => zoomTo(S.z / 1.25);
    R.querySelector('[data-a=zfit]').onclick = () => zoomTo(1);
    R.querySelector('[data-a=full]').onclick = fullscreen;
    R.querySelector('[data-a=thumbs]').onclick = () => toggleThumbs();
    const pg = $('#bkPg', R);
    pg.onfocus = () => pg.select();
    pg.onkeydown = e => { if (e.key === 'Enter') { const n = parseInt(pg.value, 10); if (n) goPage(n - 1); pg.blur(); } };
    pg.onchange = () => { const n = parseInt(pg.value, 10); if (n) goPage(n - 1); };
    const q = $('#bkQ', R); let qt;
    q.oninput = () => { clearTimeout(qt); qt = setTimeout(() => search(q.value), 160); };
    q.onkeydown = e => { if (e.key === 'Enter') { const b = R.querySelector('#bkRes button'); if (b) b.click(); } };
    S.onDocClick = e => { if (S && !e.target.closest('.bk-search')) $('#bkRes', S.root).hidden = true; };
    document.addEventListener('click', S.onDocClick, true);
    // la barra se mantiene visible mientras se usa
    $('#bkBar', R).addEventListener('pointerdown', () => { clearTimeout(S.barT); }, true);
    $('#bkBar', R).addEventListener('pointerup', () => hideBarSoon(), true);
    R.querySelector('.bk-back').addEventListener('pointerdown', e => e.stopPropagation());
    window.addEventListener('keydown', onKey, true);
    R.addEventListener('mousemove', e => { if (S && e.clientY < 90) showBar(); }, { passive: true });
    S.onResize = () => { if (!S) return; clearTimeout(S.rz); S.rz = setTimeout(() => {
      if (!S) return;
      if (S.auto && S.mode !== 'scroll') { const m = autoMode(); if (m !== S.mode) { setMode(m, true); return; } }
      if (S.mode === 'scroll') { const k = S.cur; layoutPages(); goPage(k, true); } else { S.z = 1; layoutPages(); }
    }, 140); };
    window.addEventListener('orientationchange', S.onResize);
    window.addEventListener('resize', S.onResize);
    vp.addEventListener('scroll', () => schedule(), { passive: true });
    // rueda: ctrl/⌘ + rueda (o pellizco del trackpad) = zoom; sin zoom en modo página = pasar página
    let wheelLock = 0;
    vp.addEventListener('wheel', e => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); const r = vp.getBoundingClientRect(); zoomTo(S.z * Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top); return; }
      if (S.mode !== 'scroll' && S.z <= 1.01) { e.preventDefault(); const now = Date.now(); if (now - wheelLock < 420 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 8) return; wheelLock = now; step((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? 1 : -1); }
    }, { passive: false });
    // gestos: deslizar (la página sigue al dedo) para pasar, pellizcar con dos dedos para ampliar y mover,
    // doble toque para ampliar, toque simple para mostrar u ocultar la barra
    const pts = new Map(); let pinch = null, drag = null, lastTap = 0, tapT = null;
    const canSwipe = () => S.mode !== 'scroll' && S.z <= 1.01;
    vp.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest('.bk-bar,.bk-back,.bk-ask')) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const [a, b] = [...pts.values()]; const r = vp.getBoundingClientRect();
        drag = null; clearTimeout(tapT);
        pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y) || 1, z0: S.z, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top, mx: 0, my: 0, sc: 1 };
        S.stage.style.transition = '';
        S.stage.style.transformOrigin = `${vp.scrollLeft + pinch.cx}px ${vp.scrollTop + pinch.cy}px`;
      } else if (pts.size === 1) {
        drag = { x: e.clientX, y: e.clientY, t: Date.now(), sl: vp.scrollLeft, st: vp.scrollTop, mouse: e.pointerType === 'mouse', moved: false, horiz: null };
      }
    });
    vp.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()]; const r = vp.getBoundingClientRect();
        const sc = Math.max(MINZ / pinch.z0, Math.min(MAXZ / pinch.z0, Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0));
        pinch.sc = sc; pinch.mx = (a.x + b.x) / 2 - r.left - pinch.cx; pinch.my = (a.y + b.y) / 2 - r.top - pinch.cy;
        S.stage.style.transform = `translate(${pinch.mx}px,${pinch.my}px) scale(${sc})`;
        return;
      }
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) > 8) { drag.moved = true; drag.horiz = Math.abs(dx) > Math.abs(dy); clearTimeout(tapT); }
      if (!drag.moved) return;
      if (canSwipe() && drag.horiz) {
        // página siguiente / anterior al instante, sin animación
        if (!drag.done && Math.abs(dx) > 30) { drag.done = true; step(dx < 0 ? 1 : -1); }
      } else if (drag.mouse && S.z > 1.01) {
        vp.scrollLeft = drag.sl - dx; vp.scrollTop = drag.st - dy; vp.classList.add('grab');
      }
    });
    const end = e => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pinch) {
        if (pts.size < 2) {
          const z = pinch.z0 * pinch.sc, { cx, cy, mx, my } = pinch; pinch = null;
          S.stage.style.transform = ''; S.stage.style.transformOrigin = '';
          zoomTo(z < 1.06 && z > 0.94 ? 1 : z, cx, cy);
          vp.scrollLeft -= mx; vp.scrollTop -= my;
          drag = null; lastTap = 0;
        }
        return;
      }
      vp.classList.remove('grab');
      if (!drag || pts.size) return;
      const d = drag; drag = null;
      const dx = e.clientX - d.x, dy = e.clientY - d.y, dt = Math.max(1, Date.now() - d.t);
      if (d.moved && canSwipe() && d.horiz) { if (!d.done && Math.abs(dx) > 12 && Math.abs(dx) / dt > 0.3) step(dx < 0 ? 1 : -1); return; }
      if (!d.moved) {
        const now = Date.now(), r = vp.getBoundingClientRect();
        if (now - lastTap < 320) { clearTimeout(tapT); lastTap = 0; zoomTo(S.z > 1.01 ? 1 : 2.2, e.clientX - r.left, e.clientY - r.top); }
        else { lastTap = now; tapT = setTimeout(() => { if (S) toggleBar(); }, 330); }
      }
    };
    vp.addEventListener('pointerup', end); vp.addEventListener('pointercancel', end);
    vp.addEventListener('scroll', () => { if (S && S.barOn && S.mode === 'scroll') hideBarSoon(1500); }, { passive: true });
    // Safari (gesturestart) — evitar el zoom de la página entera
    ['gesturestart', 'gesturechange'].forEach(t => vp.addEventListener(t, e => e.preventDefault(), { passive: false }));
  }

  window.NSViewer = { open, close, go: i => goPage(i, true), mode: m => setMode(m), zoom: (z, x, y) => zoomTo(z, x, y), step, get state() { return S; } };
})();

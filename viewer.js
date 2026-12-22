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
    <div class="bk-bar">
      <button class="bk-b" data-a="close" title="Cerrar (Esc)">✕</button>
      <div class="bk-title"><b id="bkName"></b><select id="bkVer" title="Versión"></select></div>
      <div class="bk-grp bk-modes" role="group" aria-label="Vista">
        <button class="bk-b" data-m="single" title="Página individual">▯</button>
        <button class="bk-b" data-m="double" title="Doble página">▯▯</button>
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
        <button class="bk-b" data-a="full" title="Pantalla completa (F)">⛶</button>
      </div>
    </div>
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
      mode: opts.mode || (window.innerWidth < 760 ? 'single' : 'double'), cur: 0, z: 1, pages: [],
      bytes: new LRU(48), docs: new LRU(14, v => v.then(o => o.doc.destroy()).catch(() => { })),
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
  }
  function close() {
    if (!S) return;
    Q.list.length = 0;
    S.docs.clear(); S.bytes.clear();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => { });
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('resize', S.onResize);
    S.root.remove(); document.documentElement.classList.remove('bk-open');
    S = null;
  }

  /* ---------- geometría ---------- */
  function spreads() {
    if (S.mode === 'double') { const out = [[0]]; for (let i = 1; i < S.n; i += 2) out.push(i + 1 < S.n ? [i, i + 1] : [i]); return out; }
    return Array.from({ length: S.n }, (_, i) => [i]);
  }
  function spreadOf(i) { const sp = spreads(); return sp.findIndex(s => s.includes(i)); }
  function avail() { return { w: S.vp.clientWidth - (S.mode === 'scroll' ? 24 : 32), h: S.vp.clientHeight - (S.mode === 'scroll' ? 0 : 32) }; }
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
      for (let i = 0; i < S.n; i++) st.appendChild(pageEl(i, w, h));
    } else {
      const sp = spreads()[spreadOf(S.cur)] || [0];
      const wrap = document.createElement('div'); wrap.className = 'bk-spread';
      for (const i of sp) wrap.appendChild(pageEl(i, w, h));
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
        if (r.bottom < v.top - v.height * 3 || r.top > v.bottom + v.height * 3) { if (o.task) o.task.cancel(); o.base.width = o.base.height = 0; o.det.width = o.det.height = 0; o.rs = 0; o.el.classList.remove('ok'); }
      }
      if (onScreen(o)) renderDetail(o); else if (o.det.width) { o.det.width = o.det.height = 0; o.det.style.display = 'none'; }
    }
    // precarga de las páginas siguientes y anteriores
    const ids = S.pages.filter(onScreen).map(o => o.i);
    const lo = Math.min(...ids, S.cur), hi = Math.max(...ids, S.cur);
    for (const i of [hi + 1, hi + 2, lo - 1, hi + 3, lo - 2]) if (i >= 0 && i < S.n) pageBytes(i);
    updateHeader(ids);
  }
  function wantScale(o) { return (o.w / PW) * DPR(); }
  function renderBase(o) {
    const want = wantScale(o);
    let sc = want; const area = PW * sc * PH * sc;
    if (area > MAX_AREA) sc = Math.sqrt(MAX_AREA / (PW * PH));
    if (o.rs && Math.abs(o.rs - sc) / sc < 0.08) return;
    if (o.pending === sc) return;
    o.pending = sc;
    const myW = o.w;
    enqueue({
      pri: () => (onScreen(o) ? 0 : 1) + Math.abs(o.i - S.cur) / 1000,
      dead: () => !S || !o.el.isConnected || o.w !== myW,
      fn: async () => {
        const { pg } = await pdfPage(o.i);
        if (!S || !o.el.isConnected) return;
        const vpt = pg.getViewport({ scale: sc });
        const c = document.createElement('canvas'); c.width = Math.ceil(vpt.width); c.height = Math.ceil(vpt.height);
        const ctx = c.getContext('2d', { alpha: false }); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        o.task = pg.render({ canvasContext: ctx, viewport: vpt, intent: 'display', annotationMode: 0 });
        await o.task.promise; o.task = null;
        if (!S || !o.el.isConnected) return;
        // intercambio sin parpadeo
        c.className = 'base'; o.el.replaceChild(c, o.base); o.base = c; o.rs = sc; o.pending = 0;
        o.el.classList.add('ok');
        if (onScreen(o)) renderDetail(o);
      }
    });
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
    S.cur = sp[k][0]; layoutPages(); S.vp.scrollTo(0, 0); updateHeader();
  }
  function setMode(m) {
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
    if (e.key === 'Escape') { if (typing) { t.blur(); return; } if (!document.fullscreenElement) { e.preventDefault(); close(); } return; }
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
  function fullscreen() {
    const el = S.root;
    if (document.fullscreenElement) { document.exitFullscreen().catch(() => { }); return; }
    if (el.requestFullscreen) el.requestFullscreen().catch(() => el.classList.toggle('bk-immersive'));
    else if (el.webkitRequestFullscreen) el.webkitRequestFullscreen();
    else el.classList.toggle('bk-immersive');   // iPhone: modo inmersivo
  }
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
    document.addEventListener('click', e => { if (S && !e.target.closest('.bk-search')) $('#bkRes', S.root).hidden = true; }, true);
    window.addEventListener('keydown', onKey, true);
    S.onResize = () => { if (!S) return; clearTimeout(S.rz); S.rz = setTimeout(() => { if (S.mode === 'scroll') { const k = S.cur; layoutPages(); goPage(k, true); } else layoutPages(); }, 120); };
    window.addEventListener('resize', S.onResize);
    vp.addEventListener('scroll', () => schedule(), { passive: true });
    // rueda: ctrl/⌘ + rueda (o pellizco del trackpad) = zoom; sin zoom en modo página = pasar página
    let wheelLock = 0;
    vp.addEventListener('wheel', e => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); const r = vp.getBoundingClientRect(); zoomTo(S.z * Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top); return; }
      if (S.mode !== 'scroll' && S.z <= 1.01) { e.preventDefault(); const now = Date.now(); if (now - wheelLock < 420 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 8) return; wheelLock = now; step((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? 1 : -1); }
    }, { passive: false });
    // gestos táctiles: deslizar para pasar página, pellizcar para ampliar, doble toque para ampliar
    const pts = new Map(); let pinch = null, swipe = null, lastTap = 0;
    vp.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        const [a, b] = [...pts.values()]; const r = vp.getBoundingClientRect();
        pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y), z0: S.z, cx: (a.x + b.x) / 2 - r.left, cy: (a.y + b.y) / 2 - r.top, sc: 1 };
        S.stage.style.transformOrigin = `${vp.scrollLeft + pinch.cx}px ${vp.scrollTop + pinch.cy}px`; swipe = null;
      } else if (pts.size === 1) {
        swipe = { x: e.clientX, y: e.clientY, t: Date.now(), sl: vp.scrollLeft, st: vp.scrollTop, mouse: e.pointerType === 'mouse' };
      }
    });
    vp.addEventListener('pointermove', e => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const sc = Math.max(MINZ / pinch.z0, Math.min(MAXZ / pinch.z0, Math.hypot(a.x - b.x, a.y - b.y) / pinch.d0));
        pinch.sc = sc; S.stage.style.transform = `scale(${sc})`;
      } else if (swipe && swipe.mouse && S.z > 1.01) { // arrastrar con ratón para mover la página ampliada
        vp.scrollLeft = swipe.sl - (e.clientX - swipe.x); vp.scrollTop = swipe.st - (e.clientY - swipe.y); vp.classList.add('grab');
      }
    });
    const end = e => {
      if (!pts.has(e.pointerId)) return;
      const p0 = pts.get(e.pointerId); pts.delete(e.pointerId);
      if (pinch && pts.size < 2) {
        const z = pinch.z0 * pinch.sc; const { cx, cy } = pinch; pinch = null;
        S.stage.style.transform = ''; S.stage.style.transformOrigin = '';
        zoomTo(z, cx, cy); swipe = null; return;
      }
      vp.classList.remove('grab');
      if (swipe && pts.size === 0) {
        const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y, dt = Date.now() - swipe.t;
        if (!swipe.mouse && S.mode !== 'scroll' && S.z <= 1.01 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 700) step(dx < 0 ? 1 : -1);
        else if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
          const now = Date.now();
          if (now - lastTap < 320) { const r = vp.getBoundingClientRect(); zoomTo(S.z > 1.01 ? 1 : 2.2, e.clientX - r.left, e.clientY - r.top); lastTap = 0; }
          else lastTap = now;
        }
        swipe = null;
      }
    };
    vp.addEventListener('pointerup', end); vp.addEventListener('pointercancel', end);
    // Safari (gesturestart) — evitar el zoom de la página entera
    ['gesturestart', 'gesturechange'].forEach(t => vp.addEventListener(t, e => e.preventDefault(), { passive: false }));
  }

  window.NSViewer = { open, close, go: i => goPage(i, true), mode: m => setMode(m), zoom: (z, x, y) => zoomTo(z, x, y), step, get state() { return S; } };
})();

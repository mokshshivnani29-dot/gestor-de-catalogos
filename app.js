/* Nathsiv · Gestor de catálogos — aplicación */
'use strict';
(function () {
const APP_VER = '1.5.0';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = o => JSON.parse(JSON.stringify(o));
const KEYS = ['C', 'G', 'N'];
const KNAME = { C: 'General + Novedades', G: 'General', N: 'Novedades' };
const INK = { C: 'inC', G: 'inG', N: 'inN' };
const toast = (m, ms = 2600) => { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => t.hidden = true, ms); };
const normCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const fmtDate = d => { const z = n => String(n).padStart(2, '0'); return `${z(d.getDate())}-${z(d.getMonth() + 1)}-${d.getFullYear()}`; };
const fmtDT = ts => { const d = new Date(ts); return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' }) + ' · ' + d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }); };

/* ================= IndexedDB ================= */
const IDB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('nathsiv-catalogos', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('kv'); d.createObjectStore('blobs'); d.createObjectStore('versions', { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => { const d = await open(); return new Promise((res, rej) => { const t = d.transaction(store, mode); const s = t.objectStore(store); const out = fn(s); t.oncomplete = () => res(out instanceof IDBRequest ? out.result : out); t.onerror = () => rej(t.error); }); };
  return {
    get: (st, k) => tx(st, 'readonly', s => s.get(k)),
    put: (st, v, k) => tx(st, 'readwrite', s => k === undefined ? s.put(v) : s.put(v, k)),
    del: (st, k) => tx(st, 'readwrite', s => s.delete(k)),
    all: st => tx(st, 'readonly', s => s.getAll()),
    keys: st => tx(st, 'readonly', s => s.getAllKeys()),
    clear: st => tx(st, 'readwrite', s => s.clear())
  };
})();

/* ================= Recursos (paquetes) ================= */
let ASSETS = null; const packMem = new Map();
async function packBuf(i) {
  if (packMem.has(i)) return packMem.get(i);
  const p = ASSETS.packs[i]; const url = `data/packs/${p.f}?v=${p.h}`;
  const pr = (async () => {
    let r = null, cache = null;
    try { cache = await caches.open('nsv-packs-v1'); r = await cache.match(url); } catch (e) { }
    if (!r) { r = await fetch(url); if (!r.ok) throw new Error('No se pudo descargar ' + p.f); if (cache) try { await cache.put(url, r.clone()); } catch (e) { } }
    return r.arrayBuffer();
  })();
  packMem.set(i, pr);
  pr.catch(() => packMem.delete(i));
  return pr;
}
async function asset(k) {
  if (/^(photos|logos)\/u\//.test(k)) { const b = await IDB.get('blobs', k.replace(/^(photos|logos)\//, '')); return b ? new Uint8Array(b) : null; }
  const e = ASSETS.files[k]; if (!e) return null;
  const buf = await packBuf(e[0]);
  return new Uint8Array(buf.slice(e[1], e[1] + e[2]));
}
const urlCache = new Map();
async function assetURL(k, type) {
  if (urlCache.has(k)) return urlCache.get(k);
  const b = await asset(k); if (!b) return '';
  const t = b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xFF && b[1] === 0xD8 ? 'image/jpeg' : (type || 'image/jpeg');
  const u = URL.createObjectURL(new Blob([b], { type: t })); urlCache.set(k, u); return u;
}
function thumbKey(p) {
  if (p.photoNew) return 'photos/' + p.photoNew;
  return p.photo ? 'thumbs/' + p.photo.replace(/\.[a-z]+$/i, '.jpg') : null;
}
function logoKey(k) { if (!k) return null; if (k.startsWith('u/')) return 'logos/' + k; const e = BASE.logos[k]; return e ? `logos/${k}.${e}` : null; }

/* ================= Estado ================= */
let BASE = null, BASEMAP = null;
let S = null;      // estado confirmado {order:[ids], map:Map}
let D = null;      // borrador
let LOG = [];      // registro del borrador
let VERS = [];     // versiones
let CUR = null;    // id versión actual
let SET = { numMode: 'keep', names: {}, date: '' };

function stateFrom(order, mods) {
  const map = new Map();
  for (const id of order) { const p = mods && mods[id] ? mods[id] : BASEMAP.get(id); if (p) map.set(id, p); }
  return { order: order.slice(), map };
}
function cloneState(st) { return { order: st.order.slice(), map: new Map(st.map) }; }
function prodsOf(st) { return st.order.map(id => st.map.get(id)).filter(Boolean); }
function modsOf(st) { const m = {}; for (const [id, p] of st.map) { if (BASEMAP.get(id) !== p) m[id] = p; } return m; }
function nextNumber(st) { let m = 0; for (const p of st.map.values()) if (p.n < 3000 && p.n > m) m = p.n; for (const p of BASE.products) if (p.n < 3000 && p.n > m) m = p.n; return m + 1; }
function catalogsOf(p) { return KEYS.filter(k => p[INK[k]]); }
function sameProd(a, b) { return JSON.stringify(a) === JSON.stringify(b); }

async function init() {
  $('#verLine').textContent = 'Cargando base maestra…';
  const [db, as] = await Promise.all([fetch('data/db.json').then(r => r.json()), fetch('data/assets.json').then(r => r.json())]);
  BASE = db; ASSETS = as; BASEMAP = new Map(db.products.map(p => [p.id, p]));
  const s = await IDB.get('kv', 'settings'); if (s) SET = Object.assign(SET, s);
  VERS = (await IDB.all('versions')).sort((a, b) => a.ts - b.ts);
  CUR = await IDB.get('kv', 'current');
  const v = VERS.find(v => v.id === CUR) || VERS[VERS.length - 1];
  S = v ? stateFrom(v.order, v.mods) : stateFrom(db.products.map(p => p.id), null);
  if (v) CUR = v.id;
  const dr = await IDB.get('kv', 'draft');
  if (dr && dr.base === (CUR || 'base')) { D = stateFrom(dr.order, dr.mods); LOG = dr.log || []; } else { D = cloneState(S); LOG = []; }
  buildIndex();
  initUI();
  renderAll();
}
async function saveDraft() {
  await IDB.put('kv', { base: CUR || 'base', order: D.order, mods: modsOf(D), log: LOG }, 'draft');
  updRevCount();
}
async function saveSettings() { await IDB.put('kv', SET, 'settings'); }

/* índice de búsqueda / duplicados */
let IDX = null;
function buildIndex(st = D) {
  const codes = new Map(), eans = new Map();
  for (const p of st.map.values()) {
    const toks = new Set((p.codes || []).map(c => normCode(c.t)));
    String(p.alias || '').split(/\s+/).forEach(t => { const n = normCode(t); if (n.length >= 4) toks.add(n); });
    toks.forEach(t => { if (!t) return; if (!codes.has(t)) codes.set(t, new Set()); codes.get(t).add(p.id); });
    (p.ean || []).forEach(e => { const n = String(e).replace(/\D/g, ''); if (n.length >= 7) { if (!eans.has(n)) eans.set(n, new Set()); eans.get(n).add(p.id); } });
  }
  IDX = { codes, eans };
}
function findDups(cand, excludeId) {
  const hit = new Set();
  (cand.codes || []).forEach(c => { const s = IDX.codes.get(normCode(c.t)); if (s) s.forEach(id => hit.add(id)); });
  (cand.ean || []).forEach(e => { const s = IDX.eans.get(String(e).replace(/\D/g, '')); if (s) s.forEach(id => hit.add(id)); });
  if (excludeId) hit.delete(excludeId);
  return Array.from(hit).filter(id => D.map.has(id));
}

/* categorías y secciones en orden */
function structure(st = D) {
  const cats = []; const cm = new Map();
  for (const id of st.order) {
    const p = st.map.get(id); if (!p) continue;
    let c = cm.get(p.cat); if (!c) { c = { t: p.cat, secs: [], sm: new Set() }; cm.set(p.cat, c); cats.push(c); }
    if (!c.sm.has(p.sec)) { c.sm.add(p.sec); c.secs.push(p.sec); }
  }
  return cats;
}
function brandLogos(brand) {
  const cnt = new Map();
  const G = BASE.lgrp || {};
  for (const p of D.map.values()) if (p.logo && (p.brand || '') === (brand || '')) { const g = G[p.logo] || p.logo; cnt.set(g, (cnt.get(g) || 0) + 1); }
  return Array.from(cnt.entries()).sort((a, b) => b[1] - a[1]).map(e => e[0]);
}
function brands() { const s = new Set(); for (const p of D.map.values()) if (p.brand) s.add(p.brand); return Array.from(s).sort(); }

/* colocación: categoría → sección → marca → modelo */
function placeIndex(p, order = D.order, map = D.map) {
  const ids = order.filter(id => { const q = map.get(id); return q && q.id !== p.id && q.cat === p.cat && q.sec === p.sec; });
  if (!ids.length) {
    const inCat = order.filter(id => { const q = map.get(id); return q && q.id !== p.id && q.cat === p.cat; });
    if (inCat.length) return order.indexOf(inCat[inCat.length - 1]) + 1;
    return order.length;
  }
  const code = (p.codes && p.codes[0] && p.codes[0].t) || '';
  const sameB = ids.filter(id => (map.get(id).brand || '') === (p.brand || '') && p.brand);
  if (sameB.length) {
    let after = null;
    for (const id of sameB) { const c = (map.get(id).codes[0] || {}).t || ''; if (c.localeCompare(code, 'es', { numeric: true }) <= 0) after = id; }
    if (after) return order.indexOf(after) + 1;
    return order.indexOf(sameB[0]);
  }
  return order.indexOf(ids[ids.length - 1]) + 1;
}
function suggestPlace(c) {
  // sección del producto más parecido (misma marca y palabras en común)
  const words = new Set((c.desc || []).map(d => d.t).join(' ').toUpperCase().split(/[^A-ZÑ0-9]+/).filter(w => w.length > 2));
  let best = null, bs = -1;
  for (const p of D.map.values()) {
    if (!p.cat) continue;
    let s = 0; const pw = (p.desc || []).map(d => d.t).join(' ').toUpperCase().split(/[^A-ZÑ0-9]+/);
    for (const w of pw) if (words.has(w)) s += 2;
    for (const w of String(p.sec || '').split(/\s+/)) if (words.has(w)) s += 3;
    if (c.brand && p.brand === c.brand) s += 2;
    if (s > bs) { bs = s; best = p; }
  }
  return best ? { cat: best.cat, sec: best.sec } : { cat: structure()[0].t, sec: structure()[0].secs[0] };
}

/* ================= Cambios en el borrador ================= */
function contentChanged(a, b) {
  const f = ['codes', 'desc', 'ean', 'caja', 'prices', 'nov', 'dot', 'logo', 'tpl', 'alias'];
  return f.some(k => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
}
function addProduct(c, targets) {
  const n = nextNumber(D);
  const id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const p = {
    id, n, cat: c.cat, sec: c.sec, tpl: c.tpl || 'full', codes: c.codes.filter(x => x.t), desc: c.desc.filter(x => x.t), ean: (c.ean || []).filter(Boolean),
    caja: c.caja || '', prices: (c.prices || []).filter(Boolean), nov: !!c.nov, dot: !!c.dot, alias: c.alias || autoAlias(c.codes), brand: c.brand || '',
    photo: null, photoNew: c.photoNew || null, ppp: c.ppp || 0, photoOrig: c.photoOrig || null, photoEdit: c.photoEdit || null, logo: c.logo || null, bt: c.bt || [],
    inC: targets.includes('C'), inG: targets.includes('G'), inN: targets.includes('N'), dirty: true
  };
  if (c.pend && c.pend.length) p.pend = c.pend.slice();
  if (p.inN && c.nov == null) p.nov = true;
  const at = placeIndex(p);
  const nb = D.map.get(D.order[at - 1]) || D.map.get(D.order[at]);
  if (!c.tpl && nb && nb.sec === p.sec) p.tpl = nb.tpl || 'full';
  D.order.splice(at, 0, id); D.map.set(id, p);
  LOG.push({ k: 'add', id, t: Date.now(), info: `${p.codes.map(x => x.t).join(' / ')} → ${targets.map(k => KNAME[k]).join(', ')}` });
  return p;
}
function autoAlias(codes) {
  const out = new Set();
  (codes || []).forEach(c => { const t = String(c.t || '').toUpperCase(); if (!t) return; out.add(t); out.add(t.replace(/-/g, '')); const m = t.match(/^[A-Z]{1,3}-(.+)$/); if (m) { out.add(m[1]); out.add(m[1].replace(/-/g, '')); } });
  return Array.from(out).join(' ');
}
// cambios de texto simples (precio, EAN, caja, código) sin rehacer la fila: se conserva el diseño exacto
function exactPatch(old, p) {
  if (!old.L || old.dirty) return false;
  const f = ['desc', 'nov', 'dot', 'logo', 'tpl'];
  if (f.some(k => JSON.stringify(old[k]) !== JSON.stringify(p[k]))) return false;
  const L = clone(old.L); const T = L.T;
  const swap = (oldArr, newArr, pick) => {
    if (JSON.stringify(oldArr) === JSON.stringify(newArr)) return true;
    if ((oldArr || []).length !== (newArr || []).length) return false;
    for (let i = 0; i < oldArr.length; i++) {
      const ov = typeof oldArr[i] === 'string' ? oldArr[i] : oldArr[i].t, nv = typeof newArr[i] === 'string' ? newArr[i] : newArr[i].t;
      if (ov === nv) continue;
      const sp = T.filter(t => !t.inv && t.t.trim() === ov.trim() && pick(t));
      if (sp.length !== 1) return false;
      sp[0].t = nv; sp[0].ctr = 1;
      if (typeof newArr[i] === 'object' && newArr[i].r !== oldArr[i].r) return false;
    }
    return true;
  };
  const W = L.w > 400;
  const col = t => { const cx = t.x + t.w / 2; return W ? (cx < 148 ? 0 : cx < 274 ? 1 : cx < 425 ? 2 : cx < 509 ? 3 : 4) : (cx < 64 ? 0 : cx < 137 ? 1 : cx < 207 ? 2 : cx < 249 ? 3 : 4); };
  if (!swap(old.prices, p.prices, t => col(t) === 4)) return false;
  if (!swap(old.ean, p.ean, t => col(t) === 3)) return false;
  if (!swap(old.codes, p.codes, t => col(t) === 1)) return false;
  if (old.caja !== p.caja) {
    if (!old.caja || !p.caja) return false;
    const sp = T.filter(t => !t.inv && t.t.trim() === old.caja.trim());
    if (sp.length !== 1) return false; sp[0].t = p.caja; sp[0].ctr = 1;
  }
  if (JSON.stringify(old.codes) !== JSON.stringify(p.codes)) { const inv = T.find(t => t.inv); const a = autoAlias(p.codes); if (inv) inv.t = a; p.alias = a; }
  p.L = L; return true;
}
function editProduct(id, patch, why) {
  const old = D.map.get(id); if (!old) return;
  const p = Object.assign(clone(old), patch);
  const base = BASEMAP.get(id);
  if (contentChanged(old, p)) { if (p.NL) p.ndirty = true; if (!exactPatch(old, p)) p.dirty = true; }
  if (base && !contentChanged(base, p)) { delete p.dirty; delete p.ndirty; p.L = base.L; }
  D.map.set(id, p);
  if (patch.cat !== undefined || patch.sec !== undefined) {
    if (old.cat !== p.cat || old.sec !== p.sec) { p.moved = true; D.order.splice(D.order.indexOf(id), 1); D.order.splice(placeIndex(p), 0, id); }
  }
  LOG.push({ k: 'edit', id, t: Date.now(), info: why || 'Editado' });
  return p;
}
function removeFrom(id, targets) {
  const old = D.map.get(id); if (!old) return;
  const p = clone(old); targets.forEach(k => p[INK[k]] = false);
  if (!p.inC && !p.inG && !p.inN) { D.map.delete(id); D.order.splice(D.order.indexOf(id), 1); LOG.push({ k: 'del', id, t: Date.now(), info: `${old.codes.map(x => x.t).join(' / ')} eliminado` }); }
  else { D.map.set(id, p); LOG.push({ k: 'cats', id, t: Date.now(), info: `Quitado de ${targets.map(k => KNAME[k]).join(', ')}` }); }
}

/* ================= Interfaz ================= */
function initUI() {
  $$('#tabs button').forEach(b => b.onclick = () => go(b.dataset.tab));
  $('#q').oninput = debounce(() => { plimit = 60; renderProducts(); }, 160);
  $('#fCat').onchange = () => { plimit = 60; renderProducts(); };
  $('#fIn').onchange = () => { plimit = 60; renderProducts(); };
  $('#moreBtn').onclick = () => { plimit += 80; renderProducts(); };
  $('#newProd').onclick = () => { const a = $('#addPanel'); a.scrollIntoView({ behavior: 'smooth', block: 'start' }); a.classList.add('flash'); setTimeout(() => a.classList.remove('flash'), 900); };
  $('#manualBtn').onclick = () => openEditor(null);
  $('#photoIn').onchange = ev => { const f = ev.target.files[0]; ev.target.value = ''; if (f) newFromPhoto(f); };
  $('#selClear').onclick = () => { SEL.clear(); renderProducts(); };
  $('#selDel').onclick = () => askDelete(Array.from(SEL));
  $('#selCats').onclick = () => askCats(Array.from(SEL));
  $('#selEdit').onclick = () => bulkEdit(Array.from(SEL));
  $('#dlAll').onclick = () => downloadAll();
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(e => drop.addEventListener(e, ev => { ev.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', ev => handleFiles(Array.from(ev.dataTransfer.files)));
  $('#fileIn').onchange = ev => { handleFiles(Array.from(ev.target.files)); ev.target.value = ''; };
  $('#undoBtn').onclick = undo;
  $('#fotoIn').onchange = ev => { addFotos(Array.from(ev.target.files)); ev.target.value = ''; };
  const fd = $('#fdrop');
  ['dragenter', 'dragover'].forEach(e => fd.addEventListener(e, ev => { ev.preventDefault(); fd.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(e => fd.addEventListener(e, ev => { ev.preventDefault(); fd.classList.remove('over'); }));
  fd.addEventListener('drop', ev => addFotos(Array.from(ev.dataTransfer.files)));
  $('#expBtn').onclick = exportBackup;
  $('#impBk').onchange = ev => { if (ev.target.files[0]) importBackup(ev.target.files[0]); ev.target.value = ''; };
  $$('input[name=numMode]').forEach(r => { r.checked = r.value === SET.numMode; r.onchange = () => { SET.numMode = r.value; saveSettings(); }; });
  for (const k of KEYS) { const el = $('#nm' + k); el.value = SET.names[k] || defName(k); el.onchange = () => { SET.names[k] = el.value.trim(); saveSettings(); renderCats(); }; }
  $('#nmDate').value = SET.date || ''; $('#nmDate').onchange = () => { SET.date = $('#nmDate').value.trim(); saveSettings(); renderCats(); };
  $('#preload').onclick = preloadAll;
  $('#askFsReset').onclick = () => { try { localStorage.removeItem('nsvFullscreen'); } catch (e) { } toast('El modo libro volverá a preguntar'); };
  $('#resetAll').onclick = resetAll;
  $('#modal').addEventListener('click', e => { if (e.target.id === 'modal' && !$('#modal').dataset.lock) closeModal(); });
  const fc = $('#fCat'); structure(S).forEach(c => fc.insertAdjacentHTML('beforeend', `<option>${esc(c.t)}</option>`));
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => { });
}
function go(tab) {
  $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  $$('.tab').forEach(t => t.classList.toggle('on', t.id === 'tab-' + tab));
  if (tab === 'rev') renderReview(); if (tab === 'hist') renderHistory(); if (tab === 'prod') renderProducts(); if (tab === 'cat') renderCats(); if (tab === 'set') renderSettings(); if (tab === 'foto') renderFotos();
  window.scrollTo(0, 0);
}
function debounce(f, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; }
function renderAll() { renderCats(); updRevCount(); }
function updRevCount() { const n = diffState().count; const b = $('#revCount'); b.textContent = n; b.hidden = !n; }

function defName(k) { return BASE.names[k] === 'CATALOGO_GENERAL___NOVEDADES' ? 'CATALOGO_GENERAL___NOVEDADES' : BASE.names[k]; }
function fileName(k) { const d = SET.date || fmtDate(new Date()); return `${SET.names[k] || defName(k)}_${d}.pdf`; }

/* ---------- Catálogos ---------- */
function renderCats() {
  const v = VERS.find(v => v.id === CUR);
  $('#verLine').textContent = v ? `Versión del ${fmtDT(v.ts)} · ${v.label}` : `Versión original del ${BASE.date} · ${BASE.products.length} artículos en la base maestra`;
  const box = $('#catCards'); box.innerHTML = '';
  const prods = prodsOf(S);
  for (const k of KEYS) {
    const info = NSEngine.pagesOf(k, BASE, prods);
    const n = prods.filter(p => p[INK[k]]).length;
    const pend = diffState().byCat[k];
    box.insertAdjacentHTML('beforeend', `<div class="card">
      <div class="tag">${k === 'N' ? 'Diseño Novedades · 4 por página' : 'Diseño General'}</div>
      <h3>${KNAME[k]}</h3>
      <div class="meta"><div><b>${info.count}</b>páginas</div><div><b>${n}</b>artículos</div><div><b>${info.changed}</b>páginas regeneradas</div></div>
      <div class="small muted">${esc(fileName(k))}</div>
      ${pend ? `<div class="chip warn">${pend} cambio(s) pendientes de revisión</div>` : ''}
      <div class="acts"><button class="btn bronze" data-book="${k}">Abrir en modo libro</button><button class="btn ghost" data-dl="${k}">Descargar PDF</button></div>
    </div>`);
  }
  $$('[data-dl]', box).forEach(b => b.onclick = () => download([b.dataset.dl]));
  $$('[data-pv]', box).forEach(b => b.onclick = () => previewCat(b.dataset.pv));
  $$('[data-book]', box).forEach(b => b.onclick = () => openBook(b.dataset.book));
}
/* ---------- modo libro ---------- */
function bookVersions() {
  const out = [{ id: 'cur', label: CUR ? 'Versión actual' : 'Versión actual (original)' }];
  if (diffState().count) out.push({ id: 'draft', label: 'Con cambios sin guardar' });
  if (CUR) out.push({ id: 'base', label: 'Original ' + BASE.date });
  VERS.slice().reverse().forEach(v => { if (v.id !== CUR) out.push({ id: v.id, label: fmtDT(v.ts) + ' · ' + v.label.slice(0, 40) }); });
  return out;
}
function prodsForVersion(id) {
  if (id === 'draft') return prodsOf(D);
  if (id === 'base') return BASE.products.slice();
  const v = VERS.find(x => x.id === id);
  if (v && id !== 'cur') return prodsOf(stateFrom(v.order, v.mods));
  return prodsOf(S);
}
function openBook(k, verId, page) {
  verId = verId || 'cur';
  NSViewer.open({
    key: k, db: BASE, prods: prodsForVersion(verId), asset, pdfjs, title: KNAME[k], versions: bookVersions(), verId, page: page || 0,
    onVersion: (id, p) => openBook(k, id, p)
  });
}
let busy = false;
async function download(keys) {
  if (busy) return toast('Ya se está generando un PDF…');
  busy = true; const prog = $('#prog'); prog.hidden = false;
  try {
    const prods = prodsOf(S);
    for (const k of keys) {
      $('#progTxt').textContent = `Generando ${KNAME[k]}…`;
      const r = await NSEngine.build(k, BASE, prods, asset, { progress: (i, n) => { $('#pbarI').style.width = (i / n * 100).toFixed(1) + '%'; $('#progTxt').textContent = `${KNAME[k]} · página ${i} de ${n}`; } });
      saveBlob(new Blob([r.bytes], { type: 'application/pdf' }), fileName(k));
      if (r.warn.length) console.warn(r.warn);
      await new Promise(r => setTimeout(r, 700));
    }
    $('#progTxt').textContent = 'Listo. Revisa tu carpeta de descargas.';
  } catch (e) { console.error(e); toast('Error al generar: ' + e.message, 6000); $('#progTxt').textContent = 'Error: ' + e.message; }
  finally { busy = false; packMem.clear(); setTimeout(() => { $('#prog').hidden = true; $('#pbarI').style.width = 0; }, 4000); }
}
function downloadAll() { download(['C', 'G', 'N']); }
function saveBlob(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
}

/* ---------- vista previa con pdf.js ---------- */
let pdfjsReady = null;
function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('No se pudo cargar ' + src)); document.head.appendChild(s); }); }
async function pdfjs() { if (!pdfjsReady) pdfjsReady = loadScript('vendor/pdf.min.js').then(() => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js'; return window.pdfjsLib; }); return pdfjsReady; }
async function renderPdfPages(bytes, box, maxPages = 12, height = 300) {
  const lib = await pdfjs(); const doc = await lib.getDocument({ data: bytes }).promise;
  for (let i = 1; i <= Math.min(doc.numPages, maxPages); i++) {
    const pg = await doc.getPage(i); const vp0 = pg.getViewport({ scale: 1 }); const sc = (height * (window.devicePixelRatio || 1)) / vp0.height;
    const vp = pg.getViewport({ scale: sc }); const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; c.style.height = height + 'px';
    box.appendChild(c); await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
  }
}
async function previewCat(k, prods, onlyIdx, title) {
  prods = prods || prodsOf(S);
  const layout = NSEngine.paginate(k, BASE, prods);
  let only = onlyIdx;
  if (!only) { only = new Set(); for (let i = 0; i < Math.min(layout.length, 8); i++) only.add(i); }
  openModal(`<h2>${esc(title || 'Vista previa · ' + KNAME[k])}</h2><p class="muted small">Páginas ${Array.from(only).map(i => i + 1).join(', ')} de ${layout.length}. Se generan aquí con el mismo motor que el PDF final.</p><div class="prev" id="pvBox"><span class="muted">Generando…</span></div><div class="acts"><button class="btn" data-close>Cerrar</button></div>`);
  try {
    const r = await NSEngine.build(k, BASE, prods, asset, { only, layout });
    const box = $('#pvBox'); box.innerHTML = '';
    // el PDF parcial contiene solo las páginas pedidas
    await renderPdfPages(r.bytes, box, 12, 320);
  } catch (e) { $('#pvBox').textContent = 'Error: ' + e.message; }
}

/* ---------- Productos ---------- */
let plimit = 60; const SEL = new Set();
function matches(p, q) {
  if (!q) return true;
  const hay = [p.n, ...(p.codes || []).map(c => c.t), p.alias, ...(p.desc || []).map(d => d.t), p.brand, ...(p.ean || []), p.sec, p.cat].join(' ').toUpperCase();
  return q.toUpperCase().split(/\s+/).filter(Boolean).every(w => hay.includes(w) || normCode(hay).includes(normCode(w)) && normCode(w).length > 3);
}
function renderProducts() {
  const q = $('#q').value.trim(), fc = $('#fCat').value, fi = $('#fIn').value;
  const list = prodsOf(D).filter(p => (!fc || p.cat === fc) && (!fi || p[INK[fi]]) && matches(p, q));
  const box = $('#plist'); box.innerHTML = '';
  if (!list.length) box.innerHTML = '<div class="empty">No hay artículos que coincidan.</div>';
  const frag = document.createDocumentFragment();
  for (const p of list.slice(0, plimit)) {
    const st = statusOf(p);
    const el = document.createElement('div'); el.className = 'pi' + (SEL.has(p.id) ? ' sel' : ''); el.dataset.id = p.id;
    el.innerHTML = `<input type="checkbox" ${SEL.has(p.id) ? 'checked' : ''} aria-label="Seleccionar">
      <img alt="" loading="lazy">
      <div><div class="t1"><span class="num">${p.n}</span>${esc((p.codes || []).map(c => c.t).join(' · ') || '(sin código)')}</div>
      <div class="t2">${esc((p.desc || []).map(d => d.t).join(' ')).slice(0, 140)}</div>
      <div class="chips">${KEYS.map(k => `<span class="chip ${p[INK[k]] ? 'on' : ''}">${k === 'C' ? 'G+N' : k === 'G' ? 'General' : 'Novedades'}</span>`).join('')}<span class="chip">${esc(p.sec || '')}</span>${p.brand ? `<span class="chip">${esc(p.brand)}</span>` : ''}${st ? `<span class="chip ${st.c}">${st.t}</span>` : ''}${p.pend && p.pend.length ? '<span class="chip warn">Pendiente de confirmar</span>' : ''}</div></div>
      <div class="price">${esc((p.prices || []).join(' / '))}</div>`;
    const img = el.querySelector('img'); const tk = thumbKey(p);
    if (tk) assetURL(tk, 'image/jpeg').then(u => { if (u) img.src = u; });
    el.querySelector('input').onclick = ev => { ev.stopPropagation(); if (ev.target.checked) SEL.add(p.id); else SEL.delete(p.id); el.classList.toggle('sel', ev.target.checked); updSel(); };
    el.onclick = () => openEditor(p.id);
    frag.appendChild(el);
  }
  box.appendChild(frag);
  $('#moreBtn').hidden = list.length <= plimit;
  updSel();
}
function statusOf(p) {
  const s = S.map.get(p.id);
  if (!s) return { t: 'Nuevo (pendiente)', c: 'ok' };
  if (s !== p) return { t: 'Modificado (pendiente)', c: 'warn' };
  return null;
}
function updSel() { $('#selbar').hidden = !SEL.size; $('#selN').textContent = `${SEL.size} seleccionado${SEL.size === 1 ? '' : 's'}`; }

/* ---------- Modal ---------- */
function openModal(html, lock) { const m = $('#modal'); $('#mbox').innerHTML = html; m.hidden = false; m.dataset.lock = lock ? '1' : ''; $$('[data-close]', m).forEach(b => b.onclick = closeModal); document.body.style.overflow = 'hidden'; }
function closeModal() { $('#modal').hidden = true; $('#mbox').innerHTML = ''; document.body.style.overflow = ''; }
function askTargets(title, defaults, extraHtml) {
  return new Promise(res => {
    openModal(`<h2>${esc(title)}</h2><p class="muted">¿En qué catálogos quieres aplicar este cambio?</p>
      <div class="tog">${KEYS.map(k => `<label><input type="checkbox" value="${k}" ${defaults.includes(k) ? 'checked' : ''}> ${KNAME[k]}</label>`).join('')}</div>
      ${extraHtml || ''}
      <div class="acts"><button class="btn" id="tgNo">Cancelar</button><button class="btn bronze" id="tgOk">Aplicar</button></div>`, true);
    $('#tgNo').onclick = () => { closeModal(); res(null); };
    $('#tgOk').onclick = () => { const t = $$('#mbox .tog input:checked').map(i => i.value); if (!t.length) return toast('Elige al menos un catálogo'); const extra = {}; $$('#mbox [data-x]').forEach(i => extra[i.dataset.x] = i.type === 'checkbox' ? i.checked : i.value); closeModal(); res({ targets: t, extra }); };
  });
}

/* ---------- Editor de artículo ---------- */
async function openEditor(id, cand, onSave, auto) {
  const isNew = !id; const p0 = id ? D.map.get(id) : (cand || blankCand());
  const p = clone(p0); delete p._photoBlob; delete p._origBlob; if (p0._photoBlob instanceof Blob) p._photoBlob = p0._photoBlob; if (p0._origBlob instanceof Blob) p._origBlob = p0._origBlob; if (auto && auto.blob) p._photoBlob = auto.blob;
  if (!p.codes.length) p.codes.push({ t: '', r: 0 });
  if (!p.desc.length) p.desc.push({ t: '', r: 0, h: 0 });
  if (!p.prices.length) p.prices.push('');
  if (!p.ean.length) p.ean.push('');
  if (isNew && !p.cat) Object.assign(p, suggestPlace(p));
  const st = structure();
  const cats = st.map(c => c.t);
  const where = !isNew ? catalogsOf(p0) : [];
  openModal(`<h2>${isNew ? 'Nuevo artículo' : `Artículo nº ${p.n}`}</h2>
  <div class="ed">
    <div>
      <div class="phbig" id="edPh" title="Tocar para recortar, ampliar o girar"><span class="muted small">Sin foto</span></div>
      <div class="phbtns"><button class="btn sm" id="edPhEd" type="button">Recortar / girar…</button><label class="btn sm">${isNew ? 'Elegir foto' : 'Cambiar foto'}<input type="file" accept="image/*" id="edPhIn" hidden></label><button class="btn sm ghost" id="edPhOrig" type="button" hidden>Recuperar original</button></div>
      <div class="muted small" id="edPhInfo" style="margin-top:4px">${!isNew && p.ppp ? p.ppp + ' ppp en catálogo' : ''}</div>
      ${!isNew ? `<p class="small muted" style="margin-top:12px">Aparece en: ${where.map(k => KNAME[k]).join(', ') || '—'}</p>` : ''}
    </div>
    <div class="lines">
      <div id="edAf"></div>
      <div class="grid2">
        <label>Categoría<select id="edCat">${cats.map(c => `<option ${c === p.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label>Sección<input id="edSec" list="secList" value="${esc(p.sec || '')}"><datalist id="secList"></datalist></label>
        <label>Marca<input id="edBrand" list="brList" value="${esc(p.brand || '')}"><datalist id="brList">${brands().map(b => `<option>${esc(b)}</option>`).join('')}</datalist></label>
        <label>Caja<input id="edCaja" value="${esc(p.caja || '')}" placeholder="CAJA 24"></label>
      </div>
      <b class="small">Modelo / códigos</b><div id="edCodes" class="lines"></div>
      <b class="small">Descripción (una línea por renglón)</b><div id="edDesc" class="lines"></div>
      <div class="grid2"><div><b class="small">Referencia (EAN)</b><div id="edEan" class="lines"></div></div><div><b class="small">Precio de venta</b><div id="edPr" class="lines"></div></div></div>
      <div class="tog"><label><input type="checkbox" id="edNov" ${p.nov ? 'checked' : ''}> Etiqueta NOVEDAD</label><label><input type="checkbox" id="edDot" ${p.dot ? 'checked' : ''}> Punto verde</label>${!isNew && p.tpl === 'half' ? '<span class="chip">Media fila</span>' : ''}</div>
      <b class="small">Logotipo de marca</b><div class="logos" id="edLogos"></div><label class="btn sm" style="width:max-content">Subir logotipo<input type="file" accept="image/*" id="edLgIn" hidden></label>
    </div>
  </div>
  <div class="acts">${!isNew ? '<button class="btn danger" id="edDel">Eliminar…</button><button class="btn ghost" id="edCats">Catálogos…</button>' : ''}<span style="flex:1"></span><button class="btn" data-close>Cancelar</button><button class="btn bronze" id="edOk">${isNew ? (onSave ? 'Guardar' : 'Añadir…') : 'Guardar cambios…'}</button></div>`, true);
  const secList = () => { const c = st.find(c => c.t === $('#edCat').value); $('#secList').innerHTML = (c ? c.secs : []).map(s => `<option>${esc(s)}</option>`).join(''); };
  secList(); $('#edCat').onchange = secList;
  const lineEd = (box, arr, kind) => {
    box.innerHTML = '';
    arr.forEach((v, i) => {
      const row = document.createElement('div'); row.className = 'ln';
      const val = typeof v === 'string' ? v : v.t;
      row.innerHTML = `<input type="text" value="${esc(val)}">` + (kind === 'code' ? `<label><input type="checkbox" ${v.r ? 'checked' : ''}>rojo</label>` : kind === 'desc' ? `<label><input type="checkbox" data-r ${v.r ? 'checked' : ''}>rojo</label><label><input type="checkbox" data-h ${v.h ? 'checked' : ''}>resaltado</label>` : '') + `<button class="btn sm ghost" title="Quitar">×</button>`;
      row.querySelector('button').onclick = () => { arr.splice(i, 1); if (!arr.length) arr.push(kind === 'desc' ? { t: '', r: 0, h: 0 } : kind === 'code' ? { t: '', r: 0 } : ''); lineEd(box, arr, kind); };
      const inp = row.querySelector('input[type=text]');
      inp.oninput = () => { if (typeof arr[i] === 'string') arr[i] = inp.value; else arr[i].t = inp.value; };
      if (kind === 'code') row.querySelector('input[type=checkbox]').onchange = e => arr[i].r = e.target.checked ? 1 : 0;
      if (kind === 'desc') { row.querySelector('[data-r]').onchange = e => arr[i].r = e.target.checked ? 1 : 0; row.querySelector('[data-h]').onchange = e => arr[i].h = e.target.checked ? 1 : 0; }
      box.appendChild(row);
    });
    const add = document.createElement('button'); add.className = 'btn sm link'; add.textContent = '+ línea'; add.style.width = 'max-content';
    add.onclick = () => { arr.push(kind === 'desc' ? { t: '', r: 0, h: 0 } : kind === 'code' ? { t: '', r: 0 } : ''); lineEd(box, arr, kind); };
    box.appendChild(add);
  };
  lineEd($('#edCodes'), p.codes, 'code'); lineEd($('#edDesc'), p.desc, 'desc'); lineEd($('#edEan'), p.ean, 'plain'); lineEd($('#edPr'), p.prices, 'plain');
  const blobOfKey = async k => { const b = k && await asset(k); return b ? new Blob([b], { type: b[0] === 0x89 ? 'image/png' : 'image/jpeg' }) : null; };
  // foto original (la subida o la del catálogo): cada recorte se hace siempre sobre ella, sin perder calidad
  const origKey = () => p.photoOrig || (p.photoNew ? 'photos/' + p.photoNew : p.photo ? 'photos/' + p.photo : null);
  const photoBlob = async () => { if (p._origBlob) return p._origBlob; const b = await blobOfKey(origKey()); if (b) p._origBlob = b; return b || p._photoBlob || null; };
  const syncOrigBtn = () => { const b = $('#edPhOrig'); if (b) b.hidden = !(p.photoEdit && p.photoOrig); };
  const showPh = async () => {
    const box = $('#edPh'); let u = '';
    if (p._photoURL) u = p._photoURL;
    else if (p.photoNew) u = await assetURL('photos/' + p.photoNew, 'image/jpeg');
    else if (p.photo) u = await assetURL('photos/' + p.photo, p.photo.endsWith('.png') ? 'image/png' : 'image/jpeg');
    box.innerHTML = u ? `<img src="${u}" alt="Foto del artículo">` : '<span class="muted small">Sin foto · toca «Elegir foto»</span>';
    const img = box.querySelector('img'); if (img) img.onload = () => { $('#edPhInfo') && ($('#edPhInfo').textContent = `${img.naturalWidth} × ${img.naturalHeight} px` + (p.ppp ? ` · ${p.ppp} ppp en catálogo` : '')); };
  };
  showPh();
  const setPhoto = async (fileOrBlob, why, keepOrig) => {
    const k = await storeImage(fileOrBlob, 'u/'); p.photoNew = k.key; p.ppp = 0;
    if (!keepOrig) { p.photoOrig = 'photos/' + k.key; p.photoEdit = null; p._origBlob = new Blob([k.bytes], { type: k.bytes[0] === 0x89 ? 'image/png' : 'image/jpeg' }); }
    p._photoBlob = new Blob([k.bytes], { type: k.bytes[0] === 0x89 ? 'image/png' : 'image/jpeg' }); p._photoURL = URL.createObjectURL(p._photoBlob);
    urlCache.set('photos/' + k.key, p._photoURL); await showPh(); syncOrigBtn();
    if (k.info && !k.info.kept && k.info.why) toast('Foto preparada: ' + k.info.why, 4500); else if (why) toast(why);
  };
  const editPh = async () => {
    const b = await photoBlob(); if (!b) return toast('Primero elige una foto');
    if (!p.photoOrig) p.photoOrig = origKey();
    const r = await NSPhoto.edit(b, { state: p.photoEdit || null }); if (!r) return;
    if (r.original) { if (p.photoEdit) await recoverOrig(); return; }
    p.photoEdit = r.state; await setPhoto(r.blob, `Foto recortada · ${r.w} × ${r.h} px`, true);
  };
  const recoverOrig = async () => {
    const k = p.photoOrig; if (!k) return; p.photoEdit = null;
    if (/^photos\/u\//.test(k)) p.photoNew = k.replace(/^photos\//, ''); else p.photoNew = null;
    p._photoBlob = p._origBlob || await blobOfKey(k); p._photoURL = p._photoBlob ? URL.createObjectURL(p._photoBlob) : '';
    await showPh(); syncOrigBtn(); toast('Foto original recuperada');
  };
  $('#edPh').onclick = editPh; $('#edPhEd').onclick = editPh; $('#edPhOrig').onclick = recoverOrig; syncOrigBtn();
  $('#edPhIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; await setPhoto(f); if (isNew) runAuto(p._photoBlob, f.name); };
  /* ---- autorrellenado ---- */
  const CONF = {}; const LAB = { brand: '#edBrand', sec: '#edSec', caja: '#edCaja' };
  const chip = (k, lvl) => { CONF[k] = lvl; const host = { brand: $('#edBrand'), sec: $('#edSec'), caja: $('#edCaja'), cat: $('#edCat') }[k]; let lab = host ? host.closest('label') : k === 'codes' ? $('#edCodes').previousElementSibling : k === 'desc' ? $('#edDesc').previousElementSibling : null; if (!lab) return; let c = lab.querySelector(':scope > .cf'); if (!c) { c = document.createElement('span'); c.className = 'cf'; lab.insertBefore(c, lab.firstChild && lab.firstChild.nodeType === 3 ? lab.firstChild.nextSibling : lab.firstChild); }
    c.className = 'cf ' + lvl; c.textContent = { ok: 'Leído', check: 'Revisar', none: 'Pendiente', conf: 'Confirmado', man: 'A mano' }[lvl]; (host || lab).closest('label, div') && lab.classList.toggle('need', lvl === 'check' || lvl === 'none'); };
  const touched = new Set();
  const markTouch = k => { touched.add(k); if (CONF[k] && CONF[k] !== 'ok') chip(k, 'conf'); };
  ['brand', 'sec', 'caja'].forEach(k => $(LAB[k]).addEventListener('input', () => markTouch(k)));
  $('#edCat').addEventListener('change', () => markTouch('sec'));
  $('#edCodes').addEventListener('input', () => markTouch('codes')); $('#edDesc').addEventListener('input', () => markTouch('desc'));
  async function runAuto(blob, name) {
    if (!blob || !window.NSAuto) return;
    const box = $('#edAf'); if (!box) return;
    box.innerHTML = `<div class="af"><b>Analizando la foto…</b> <span id="afSt">Preparando</span><div class="afbar"><i id="afBar"></i></div></div>`;
    let vis = null; try { if (!window.__VIS) window.__VIS = fetch('data/vis.json').then(r => r.json()).catch(() => null); vis = await window.__VIS; } catch (e) { }
    let r; try { r = await NSAuto.analyze(blob, { prods: prodsOf(D), structure: structure(), vis, fileName: name, onProgress: (t, v) => { const s = $('#afSt'), b = $('#afBar'); if (s) s.textContent = t; if (b) b.style.width = v + '%'; } }); }
    catch (e) { box.innerHTML = `<div class="af">No se pudo analizar la foto: ${esc(e.message || e)}. Rellena los datos a mano.</div>`; return; }
    window.__AFR = r; if (!document.body.contains(box)) return;
    const put = (k, v) => { if (touched.has(k) || !v) return false; return true; };
    if (put('brand', r.brand)) { $('#edBrand').value = r.brand; if (!p.logo) { const lg = brandLogos(r.brand); if (lg[0]) p.logo = lg[0]; } $('#edBrand').dispatchEvent(new Event('change')); }
    if (put('sec', r.sec)) { if (r.cat && cats.includes(r.cat)) { $('#edCat').value = r.cat; secList(); } $('#edSec').value = r.sec; }
    if (put('caja', r.caja)) $('#edCaja').value = r.caja;
    if (put('codes', r.codes.length)) { p.codes.splice(0, p.codes.length, ...r.codes.map(t => ({ t, r: 0 }))); lineEd($('#edCodes'), p.codes, 'code'); }
    if (put('desc', r.desc.length)) { p.desc.splice(0, p.desc.length, ...r.desc.map(t => ({ t, r: 0, h: 0 }))); lineEd($('#edDesc'), p.desc, 'desc'); }
    ['brand', 'codes', 'sec', 'desc', 'caja'].forEach(k => { if (!touched.has(k)) chip(k, r.conf[k]); });
    $$('#edEan input[type=text], #edPr input[type=text]').forEach(i => { i.placeholder = 'Escribir a mano'; });
    const pend = ['brand', 'codes', 'sec', 'desc', 'caja'].filter(k => CONF[k] === 'check' || CONF[k] === 'none');
    const NAME = { brand: 'marca', codes: 'modelo', sec: 'categoría/sección', desc: 'descripción', caja: 'caja' };
    const whereBlk = r.dupId ? whereHtml(r.dupId, 'Ya está en los catálogos:') : r.near ? whereHtml(r.near, 'No está en los catálogos. El más parecido es') : '<div class="where"><b>No está en ningún catálogo.</b> Es un artículo nuevo.</div>';
    box.innerHTML = `<div class="af${r.dupId ? ' dup' : ''}">${whereBlk}<b>${r.dupId ? 'Posible artículo repetido.' : 'Datos rellenados desde la foto.'}</b> ${pend.length ? 'Revisa lo marcado: ' + pend.map(k => NAME[k]).join(', ') + '.' : 'Todo coincide con el catálogo.'} El precio y el EAN se escriben a mano.
      ${r.dupId || r.near ? `<div style="margin-top:6px"><button class="btn sm" id="afOpen" type="button">${r.dupId ? 'Abrir el artículo existente' : 'Abrir el artículo parecido (nº ' + (D.map.get(r.near) || {}).n + ')'}</button></div>` : ''}
      <details><summary>Cómo se ha rellenado</summary><ul>${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}${r.text ? `<li>Texto leído: «${esc(r.text.slice(0, 220))}${r.text.length > 220 ? '…' : ''}»</li>` : ''}</ul></details></div>`;
    if ((r.dupId || r.near) && $('#afOpen')) $('#afOpen').onclick = () => { closeModal(); openEditor(r.dupId || r.near); };
  }
  if (auto && auto.blob) { setTimeout(() => runAuto(auto.blob, auto.name), 0); }
  const showLogos = async () => {
    const box = $('#edLogos'); box.innerHTML = '';
    const ks = brandLogos($('#edBrand').value).slice(0, 6);
    if (p.logo && !ks.includes(p.logo)) ks.unshift(p.logo);
    const none = document.createElement('span'); none.className = 'chip' + (!p.logo ? ' on' : ''); none.textContent = 'Sin logotipo'; none.style.cursor = 'pointer'; none.onclick = () => { p.logo = null; showLogos(); }; box.appendChild(none);
    for (const k of ks) { const img = document.createElement('img'); img.className = k === p.logo ? 'on' : ''; img.onclick = () => { p.logo = k; showLogos(); }; box.appendChild(img); assetURL(logoKey(k), 'image/png').then(u => img.src = u); }
  };
  showLogos(); $('#edBrand').onchange = showLogos;
  $('#edLgIn').onchange = async e => { const f = e.target.files[0]; if (!f) return; const k = await storeImage(f, 'u/lg_'); p.logo = k.key; urlCache.set(logoKey(k.key), URL.createObjectURL(new Blob([k.bytes]))); showLogos(); };
  if (!isNew) {
    $('#edDel').onclick = () => { closeModal(); askDelete([id]); };
    $('#edCats').onclick = () => { closeModal(); askCats([id]); };
  }
  $('#edOk').onclick = async () => {
    const out = {
      cat: $('#edCat').value, sec: $('#edSec').value.trim().toUpperCase() || p.sec, brand: $('#edBrand').value.trim().toUpperCase(), caja: $('#edCaja').value.trim().toUpperCase(),
      codes: p.codes.map(c => ({ t: c.t.trim().toUpperCase(), r: c.r ? 1 : 0 })).filter(c => c.t), desc: p.desc.map(d => ({ t: d.t.trim().toUpperCase(), r: d.r ? 1 : 0, h: d.h ? 1 : 0 })).filter(d => d.t),
      ean: p.ean.map(e => String(e).trim()).filter(Boolean), prices: p.prices.map(normPrice).filter(Boolean), nov: $('#edNov').checked, dot: $('#edDot').checked, logo: p.logo, photoNew: p.photoNew || null, ppp: p.ppp,
      photoOrig: p.photoEdit ? p.photoOrig : null, photoEdit: p.photoEdit || null
    };
    if (!out.photoEdit && !p0.photoEdit) { delete out.photoOrig; delete out.photoEdit; }
    if (out.caja && /^\d+$/.test(out.caja)) out.caja = 'CAJA ' + out.caja;
    if (Object.keys(CONF).length) { const pend = ['brand', 'codes', 'sec', 'desc', 'caja'].filter(k => CONF[k] === 'check' || CONF[k] === 'none'); out.pend = pend.length ? pend : null; }
    if (!isNew && out.photoNew && out.photoNew !== p0.photoNew) { out.phC = null; out.phG = null; out.phN = null; }
    if (!out.codes.length) return toast('Falta el código del modelo');
    if (onSave) { closeModal(); onSave(Object.assign(p0, out)); return; }
    if (isNew) {
      closeModal();
      await addWithChecks(Object.assign(blankCand(), out));
    } else {
      const patch = {};
      for (const k of Object.keys(out)) if (JSON.stringify(out[k]) !== JSON.stringify(p0[k])) patch[k] = out[k];
      if (!Object.keys(patch).length) { closeModal(); return; }
      if (patch.photoNew === null) delete patch.photoNew;
      closeModal();
      const r = await askTargets(`Guardar cambios · nº ${p0.n}`, where, where.length > 1 ? '<p class="small muted">Si desmarcas algún catálogo, el cambio se guarda como una variante solo para los catálogos marcados y el original se mantiene en los demás.</p>' : '');
      if (!r) return;
      const keep = where.filter(k => !r.targets.includes(k));
      if (keep.length && where.length) {
        // variante para los catálogos marcados
        const base = D.map.get(id);
        const v = Object.assign(clone(base), patch, { id: 'u' + Date.now().toString(36), dirty: true });
        KEYS.forEach(k => v[INK[k]] = r.targets.includes(k));
        removeFrom(id, r.targets);
        D.order.splice(D.order.indexOf(id) + 1, 0, v.id); D.map.set(v.id, v);
        LOG.push({ k: 'add', id: v.id, t: Date.now(), info: `Variante de nº ${base.n} para ${r.targets.map(k => KNAME[k]).join(', ')}` });
      } else {
        editProduct(id, patch, describePatch(p0, patch));
        const extra = r.targets.filter(k => !where.includes(k));
        if (extra.length) { const q = clone(D.map.get(id)); extra.forEach(k => q[INK[k]] = true); D.map.set(id, q); LOG.push({ k: 'cats', id, t: Date.now(), info: `Añadido a ${extra.map(k => KNAME[k]).join(', ')}` }); }
      }
      buildIndex(); await saveDraft(); renderProducts(); toast('Cambio preparado. Confírmalo en Revisión.');
    }
  };
}
function whereIs(id) {
  const p = D.map.get(id); if (!p) return null; const prods = prodsOf(D); const out = [];
  for (const k of KEYS) { if (!p[INK[k]]) continue; let pg = null; try { pg = NSEngine.pagesOf(k, BASE, prods).map.get(id) || null; } catch (e) { } out.push({ k, name: KNAME[k], pg }); }
  return { p, out };
}
function whereHtml(id, title) {
  const w = whereIs(id); if (!w) return '';
  const code = (w.p.codes[0] || {}).t || '';
  return `<div class="where"><b>${title}</b> nº ${w.p.n} · ${esc(code)}${w.p.sec ? ' · ' + esc(w.p.sec) : ''}
    <div class="wcats">${KEYS.map(k => { const o = w.out.find(x => x.k === k); return `<span class="chip ${o ? 'ok' : ''}">${o ? '✓' : '✗'} ${KNAME[k]}${o && o.pg ? ' · pág. ' + o.pg : ''}</span>`; }).join('')}</div>
    ${w.out.length ? '' : '<div class="small muted">Existe en la base pero no está en ningún catálogo.</div>'}</div>`;
}
async function newFromPhoto(f) {
  let k; try { k = await storeImage(f, 'u/'); } catch (e) { return toast('No se pudo abrir la foto: ' + (e.message || e), 5000); }
  const blob = new Blob([k.bytes], { type: k.bytes[0] === 0x89 ? 'image/png' : 'image/jpeg' });
  const c = blankCand(); c.photoNew = k.key; c._photoBlob = blob; c._origBlob = blob; c.photoOrig = 'photos/' + k.key; c._photoURL = URL.createObjectURL(blob); urlCache.set('photos/' + k.key, c._photoURL);
  if (k.info && !k.info.kept && k.info.why) toast('Foto preparada: ' + k.info.why, 4500);
  if (window.NSAuto) NSAuto.warm();
  openEditor(null, c, null, { blob, name: f.name });
}
function describePatch(a, patch) {
  const lab = { phC: 'foto G+N', phG: 'foto General', phN: 'foto Novedades', phHist: '', prices: 'precio', desc: 'descripción', codes: 'código', ean: 'EAN', caja: 'caja', nov: 'NOVEDAD', logo: 'logotipo', photoNew: 'foto', cat: 'categoría', sec: 'sección', brand: 'marca', dot: 'punto verde' };
  return Object.keys(patch).filter(k => k !== 'phHist' && k !== 'photoOrig' && k !== 'photoEdit').map(k => {
    if (k === 'prices') return `precio ${(a.prices || []).join('/')} → ${patch.prices.join('/')}`;
    return lab[k] || k;
  }).join(', ');
}
function normPrice(v) { v = String(v || '').trim().replace(/[€\s]/g, '').replace(',', '.'); if (!v) return ''; const n = parseFloat(v); return isNaN(n) ? v : n.toFixed(2); }
function blankCand() { return { codes: [], desc: [], ean: [], prices: [], caja: '', brand: '', nov: null, dot: false, logo: null, cat: null, sec: null, tpl: null }; }
async function storeImage(file, prefix) {
  // NSPhoto.prep: JPEG/PNG normales se guardan sin tocar; HEIC, CMYK, giro EXIF o fotos de más de 16 Mpx
  // (que en el iPad salían en negro) se convierten a resolución completa.
  let bytes, type, info = null;
  try { info = await NSPhoto.prep(file); bytes = info.bytes; type = info.type; }
  catch (e) { bytes = new Uint8Array(await file.arrayBuffer()); type = file.type; if (!(bytes[0] === 0xFF && bytes[1] === 0xD8) && !(bytes[0] === 0x89 && bytes[1] === 0x50)) { bytes = await toPng(file); type = 'image/png'; } }
  const isJpg = bytes[0] === 0xFF && bytes[1] === 0xD8;
  const h = await sha(bytes);
  const key = prefix + h + (isJpg ? '.jpg' : '.png');
  await IDB.put('blobs', bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), key);
  return { key, bytes, type, info };
}
async function sha(bytes) { const d = await crypto.subtle.digest('SHA-1', bytes); return Array.from(new Uint8Array(d)).slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join(''); }
async function toPng(blob) {
  const u = URL.createObjectURL(blob); const bmp = new Image(); bmp.src = u; await bmp.decode(); URL.revokeObjectURL(u);
  const s = Math.min(1, Math.sqrt(16e6 / (bmp.naturalWidth * bmp.naturalHeight)));
  const c = document.createElement('canvas'); c.width = Math.round(bmp.naturalWidth * s); c.height = Math.round(bmp.naturalHeight * s);
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0, c.width, c.height);
  const b = await new Promise(r => c.toBlob(r, 'image/png')); return new Uint8Array(await b.arrayBuffer());
}

/* alta con control de duplicados */
async function addWithChecks(c, presetTargets) {
  const dups = findDups(c);
  if (dups.length) {
    const d = D.map.get(dups[0]);
    const inn = catalogsOf(d);
    const act = await new Promise(res => {
      openModal(`<h2>Este artículo ya existe</h2>
        <p><b>${esc(d.codes.map(x => x.t).join(' / '))}</b> · nº ${d.n} · ${esc(d.sec)}<br><span class="muted">Está en: ${inn.map(k => KNAME[k]).join(', ') || 'ningún catálogo'}</span></p>
        ${dups.length > 1 ? `<p class="small muted">Coincide también con ${dups.length - 1} artículo(s) más.</p>` : ''}
        <div class="lines">
          <label class="radio"><input type="radio" name="da" value="upd" checked> Actualizar el existente con los datos nuevos</label>
          <label class="radio"><input type="radio" name="da" value="cats" ${inn.length === 3 ? 'disabled' : ''}> Añadirlo a los catálogos donde falta (sin cambiar sus datos)</label>
          <label class="radio"><input type="radio" name="da" value="both" ${inn.length === 3 ? 'disabled' : ''}> Actualizar y añadirlo a los que faltan</label>
          <label class="radio"><input type="radio" name="da" value="skip"> No hacer nada</label>
        </div>
        <div class="acts"><button class="btn bronze" id="daOk">Continuar</button></div>`, true);
      $('#daOk').onclick = () => { const v = $('#mbox input[name=da]:checked').value; closeModal(); res(v); };
    });
    if (act === 'skip') return { dup: d.id, action: 'skip' };
    const r = presetTargets ? { targets: presetTargets } : await askTargets(`nº ${d.n} · ${d.codes[0].t}`, act === 'upd' ? inn : KEYS.filter(k => !inn.includes(k)).concat(inn));
    if (!r) return null;
    if (act === 'upd' || act === 'both') {
      const patch = {};
      ['codes', 'desc', 'ean', 'caja', 'prices', 'brand', 'logo', 'photoNew', 'nov'].forEach(k => { const v = c[k]; if (v != null && (Array.isArray(v) ? v.length : v !== '') && JSON.stringify(v) !== JSON.stringify(d[k])) patch[k] = v; });
      if (c.photoNew) patch.photoNew = c.photoNew;
      if (Object.keys(patch).length) editProduct(d.id, patch, 'Actualizado desde importación: ' + describePatch(d, patch));
    }
    if (act === 'cats' || act === 'both') {
      const q = clone(D.map.get(d.id)); const add = r.targets.filter(k => !q[INK[k]]); add.forEach(k => q[INK[k]] = true);
      if (add.includes('N') && !q.nov) { q.nov = true; q.dirty = true; }
      D.map.set(d.id, q); if (add.length) LOG.push({ k: 'cats', id: d.id, t: Date.now(), info: `Añadido a ${add.map(k => KNAME[k]).join(', ')}` });
    }
    LOG.push({ k: 'dup', id: d.id, t: Date.now(), info: `Duplicado detectado: ${c.codes.map(x => x.t).join(' / ')} = nº ${d.n} (${inn.map(k => KNAME[k]).join(', ')}) → ${({ upd: 'actualizado', cats: 'añadido a los que faltan', both: 'actualizado y añadido' })[act]}` });
    buildIndex(); await saveDraft();
    toast('Duplicado resuelto. Revísalo en Revisión.');
    return { dup: d.id, action: act };
  }
  const r = presetTargets ? { targets: presetTargets } : await askTargets('Nuevo artículo · ' + c.codes.map(x => x.t).join(' / '), ['C', 'G']);
  if (!r) return null;
  if (!c.cat) Object.assign(c, suggestPlace(c));
  const p = addProduct(c, r.targets);
  buildIndex(); await saveDraft(); renderProducts();
  toast(`Añadido nº ${p.n} en ${p.sec}. Confírmalo en Revisión.`);
  return { id: p.id };
}

async function askDelete(ids) {
  if (!ids.length) return;
  const items = ids.map(id => D.map.get(id)).filter(Boolean);
  const def = Array.from(new Set(items.flatMap(catalogsOf)));
  const r = await askTargets(`Eliminar ${items.length} artículo${items.length > 1 ? 's' : ''}`, def, `<p class="small muted">${items.slice(0, 6).map(p => `nº ${p.n} ${esc(p.codes[0] ? p.codes[0].t : '')}`).join(' · ')}${items.length > 6 ? '…' : ''}</p><p class="small">Se quitarán de los catálogos marcados. Si no queda en ninguno, se elimina de la base. Las páginas se reorganizan sin huecos.</p>`);
  if (!r) return;
  ids.forEach(id => removeFrom(id, r.targets));
  SEL.clear(); buildIndex(); await saveDraft(); renderProducts(); toast('Eliminación preparada. Confírmala en Revisión.');
}
async function askCats(ids) {
  const items = ids.map(id => D.map.get(id)).filter(Boolean); if (!items.length) return;
  const cur = KEYS.filter(k => items.every(p => p[INK[k]]));
  const r = await askTargets(`Catálogos de ${items.length} artículo${items.length > 1 ? 's' : ''}`, cur, '<p class="small muted">Marca los catálogos en los que deben aparecer.</p>');
  if (!r) return;
  for (const p of items) {
    const q = clone(p); const was = catalogsOf(p);
    KEYS.forEach(k => q[INK[k]] = r.targets.includes(k));
    if (q.inN && !p.inN && !q.nov) { q.nov = true; q.dirty = true; }
    if (JSON.stringify(was) !== JSON.stringify(catalogsOf(q))) { D.map.set(p.id, q); LOG.push({ k: 'cats', id: p.id, t: Date.now(), info: `Catálogos: ${r.targets.map(k => KNAME[k]).join(', ')}` }); }
  }
  SEL.clear(); buildIndex(); await saveDraft(); renderProducts();
}
async function bulkEdit(ids) {
  const st = structure();
  openModal(`<h2>Editar ${ids.length} artículos</h2>
    <div class="grid2">
      <label>Mover a categoría<select id="beCat"><option value="">(sin cambios)</option>${st.map(c => `<option>${esc(c.t)}</option>`).join('')}</select></label>
      <label>Sección<input id="beSec" placeholder="(sin cambios)" list="beSecs"><datalist id="beSecs"></datalist></label>
      <label>Etiqueta NOVEDAD<select id="beNov"><option value="">(sin cambios)</option><option value="1">Poner</option><option value="0">Quitar</option></select></label>
      <label>Ajustar precio (%)<input id="bePct" type="number" step="0.1" placeholder="p. ej. 5 o -3"></label>
    </div>
    <div class="acts"><button class="btn" data-close>Cancelar</button><button class="btn bronze" id="beOk">Aplicar…</button></div>`, true);
  $('#beCat').onchange = () => { const c = st.find(c => c.t === $('#beCat').value); $('#beSecs').innerHTML = (c ? c.secs : []).map(s => `<option>${esc(s)}</option>`).join(''); };
  $('#beOk').onclick = async () => {
    const cat = $('#beCat').value, sec = $('#beSec').value.trim().toUpperCase(), nov = $('#beNov').value, pct = parseFloat($('#bePct').value);
    closeModal();
    const items = ids.map(id => D.map.get(id)).filter(Boolean);
    const r = await askTargets(`Editar ${items.length} artículos`, Array.from(new Set(items.flatMap(catalogsOf))));
    if (!r) return;
    for (const p of items) {
      const patch = {};
      if (cat) patch.cat = cat; if (sec) patch.sec = sec;
      if (nov) patch.nov = nov === '1';
      if (!isNaN(pct) && pct) patch.prices = (p.prices || []).map(v => { const n = parseFloat(v); return isNaN(n) ? v : (Math.round(n * (1 + pct / 100) * 100) / 100).toFixed(2); });
      if (Object.keys(patch).length) editProduct(p.id, patch, describePatch(p, patch));
    }
    SEL.clear(); buildIndex(); await saveDraft(); renderProducts(); toast('Cambios preparados. Confírmalos en Revisión.');
  };
}

/* ================= Importación ================= */
let STAGE = [];
async function handleFiles(files) {
  if (!files.length) return;
  go('prod'); $('#addPanel').scrollIntoView({ block: 'start' });
  const box = $('#stage');
  box.insertAdjacentHTML('afterbegin', `<div class="panel" id="impWait"><b>Leyendo ${files.length} archivo(s)…</b></div>`);
  const photos = files.filter(f => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name));
  const others = files.filter(f => !photos.includes(f));
  try {
    for (const f of others) {
      let cands = [];
      if (/\.pdf$/i.test(f.name)) cands = await parsePdf(f);
      else if (/\.(xlsx|xls|csv)$/i.test(f.name)) cands = await parseExcel(f);
      else if (/\.docx$/i.test(f.name)) cands = await parseWord(f);
      else { toast('Formato no admitido: ' + f.name); continue; }
      STAGE.push({ name: f.name, kind: 'list', cands });
    }
    if (photos.length) STAGE.push({ name: `${photos.length} foto(s)`, kind: 'photos', cands: await parsePhotos(photos) });
  } catch (e) { console.error(e); toast('No se pudo leer: ' + e.message, 6000); }
  $('#impWait') && $('#impWait').remove();
  renderStage();
}
function candFromRow(o) {
  const c = blankCand();
  c.codes = (o.codes || []).map(t => ({ t: String(t).trim().toUpperCase(), r: 0 })).filter(x => x.t);
  c.desc = splitDesc(o.desc || '').map(t => ({ t, r: 0, h: 0 }));
  c.ean = (o.ean || []).map(String).filter(Boolean);
  c.prices = (o.prices || []).map(normPrice).filter(Boolean);
  c.caja = o.caja ? (/^\d+$/.test(String(o.caja).trim()) ? 'CAJA ' + String(o.caja).trim() : String(o.caja).toUpperCase().trim()) : '';
  c.brand = (o.brand || '').toUpperCase().trim();
  if (o.cat) c.cat = matchCat(o.cat);
  if (o.sec) c.sec = String(o.sec).toUpperCase().trim();
  if (o.nov != null) c.nov = !!o.nov;
  c._img = o.img || null;
  if (!c.brand) c.brand = guessBrand(c.codes);
  const lg = brandLogos(c.brand); c.logo = lg[0] || null;
  if (!c.cat || !c.sec) { const s = suggestPlace(c); c.cat = c.cat || s.cat; c.sec = c.sec || s.sec; }
  return c;
}
function splitDesc(s) {
  s = String(s || '').toUpperCase().replace(/\s+/g, ' ').trim(); if (!s) return [];
  const words = s.split(' '); const out = []; let line = '';
  for (const w of words) { if ((line + ' ' + w).trim().length > 16 && line) { out.push(line); line = w; } else line = (line + ' ' + w).trim(); }
  if (line) out.push(line); return out;
}
function matchCat(v) { v = String(v).toUpperCase(); const c = structure().find(c => c.t === v || c.t.includes(v) || v.includes(c.t)); return c ? c.t : null; }
function guessBrand(codes) {
  const c = codes[0] && codes[0].t; if (!c) return '';
  const pre = c.split('-')[0]; const cnt = new Map();
  for (const p of D.map.values()) { const q = p.codes[0] && p.codes[0].t; if (q && q.split('-')[0] === pre && p.brand) cnt.set(p.brand, (cnt.get(p.brand) || 0) + 1); }
  const b = Array.from(cnt.entries()).sort((a, b) => b[1] - a[1])[0]; return b ? b[0] : '';
}
const RX = { code: /^(?=.*\d)(?=.*[A-Z])[A-Z0-9]{1,6}[-\/]?[A-Z0-9][A-Z0-9\-\/\.]{1,18}$/, price: /^\d{1,4}[.,]\d{2}\s*€?$/, ean: /^\d{7,14}$/, caja: /^CAJA\s*\d+$/i };

/* Excel (con imágenes incrustadas) */
async function parseExcel(f) {
  if (!window.XLSX) await loadScript('vendor/xlsx.full.min.js');
  const buf = await f.arrayBuffer(); const wb = XLSX.read(buf, { type: 'array' });
  const imgsBySheet = /\.xlsx$/i.test(f.name) ? await excelImages(buf, wb) : {};
  const out = [];
  wb.SheetNames.forEach((sn, si) => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: false, defval: '' });
    const syn = { code: /^(c[oó]d(igo)?|ref(erencia)?\.?|modelo|art[ií]culo|sku|model)/i, desc: /^(desc|nombre|producto|concepto|detalle)/i, ean: /^(ean|c[oó]digo de barras|barcode|gtin)/i, caja: /^(caja|uds|unid|embalaje|bulto|pack)/i, price: /^(precio|pvp|p\.?v\.?p|importe|tarifa|venta)/i, brand: /^marca|brand/i, cat: /^categor/i, sec: /^(secci[oó]n|subcategor|familia)/i, nov: /^novedad/i };
    let hr = -1, map = {};
    for (let r = 0; r < Math.min(rows.length, 15); r++) {
      const m = {}; rows[r].forEach((v, i) => { for (const k in syn) if (!(k in m) && syn[k].test(String(v).trim())) m[k] = i; });
      if (Object.keys(m).length >= 2 && ('code' in m || 'desc' in m)) { hr = r; map = m; break; }
    }
    const imgs = imgsBySheet[si] || {};
    for (let r = hr + 1; r < rows.length; r++) {
      const row = rows[r]; if (!row || !row.some(v => String(v).trim())) continue;
      let o;
      if (hr >= 0) {
        const g = k => k in map ? String(row[map[k]] || '').trim() : '';
        o = { codes: g('code').split(/[\n\/;]+|\s{2,}/).map(s => s.trim()).filter(Boolean), desc: g('desc'), ean: g('ean').split(/[\s\/;]+/).filter(Boolean), caja: g('caja'), prices: g('price').split(/[\s\/;]+/).filter(Boolean), brand: g('brand'), cat: g('cat'), sec: g('sec'), nov: g('nov') ? /^(s|si|sí|x|1|yes)/i.test(g('nov')) : null };
      } else o = guessRow(row.map(String));
      if (!o.codes.length) continue;
      o.img = imgs[r] || null;
      out.push(candFromRow(o));
    }
  });
  return out;
}
function guessRow(cells) {
  const o = { codes: [], desc: '', ean: [], prices: [], caja: '' }; const rest = [];
  cells.map(s => s.trim()).filter(Boolean).forEach(s => {
    const u = s.toUpperCase();
    if (RX.caja.test(u)) o.caja = u; else if (RX.price.test(u)) o.prices.push(u); else if (RX.ean.test(u)) o.ean.push(u); else if (RX.code.test(u) && !o.codes.length) o.codes.push(u); else rest.push(s);
  });
  o.desc = rest.join(' '); return o;
}
async function excelImages(buf, wb) {
  if (!window.JSZip) await loadScript('vendor/jszip.min.js');
  const out = {};
  try {
    const zip = await JSZip.loadAsync(buf);
    const rd = async p => { const f = zip.file(p); return f ? f.async('string') : null; };
    const wbRels = await rd('xl/_rels/workbook.xml.rels'); const wbx = await rd('xl/workbook.xml');
    if (!wbRels || !wbx) return out;
    const sheets = Array.from(wbx.matchAll(/<sheet [^>]*r:id="([^"]+)"/g)).map(m => m[1]);
    for (let si = 0; si < sheets.length; si++) {
      const tgt = (wbRels.match(new RegExp(`Id="${sheets[si]}"[^>]*Target="([^"]+)"`)) || wbRels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${sheets[si]}"`)) || [])[1];
      if (!tgt) continue;
      const sp = 'xl/' + tgt.replace(/^\/?xl\//, ''); const sname = sp.split('/').pop();
      const srels = await rd(`xl/worksheets/_rels/${sname}.rels`); if (!srels) continue;
      const dm = srels.match(/Target="([^"]*drawings\/[^"]+)"/); if (!dm) continue;
      const dp = 'xl/drawings/' + dm[1].split('/').pop(); const dx = await rd(dp); const drels = await rd(`xl/drawings/_rels/${dp.split('/').pop()}.rels`);
      if (!dx || !drels) continue;
      const anchors = dx.split(/<(?:\w+:)?(?:twoCellAnchor|oneCellAnchor)[\s>]/).slice(1);
      out[si] = {};
      for (const a of anchors) {
        const row = +(a.match(/<(?:\w+:)?from>[\s\S]*?<(?:\w+:)?row>(\d+)</) || [])[1];
        const rid = (a.match(/r:embed="([^"]+)"/) || [])[1]; if (isNaN(row) || !rid) continue;
        const t = (drels.match(new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`)) || drels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${rid}"`)) || [])[1]; if (!t) continue;
        const mp = 'xl/media/' + t.split('/').pop(); const mf = zip.file(mp); if (!mf) continue;
        const bytes = await mf.async('uint8array');
        if (!out[si][row] || bytes.length > out[si][row].bytes.length) out[si][row] = { bytes, name: mp };
      }
    }
  } catch (e) { console.warn('Imágenes Excel', e); }
  return out;
}

/* Word */
async function parseWord(f) {
  if (!window.mammoth) await loadScript('vendor/mammoth.browser.min.js');
  const res = await mammoth.convertToHtml({ arrayBuffer: await f.arrayBuffer() });
  const doc = new DOMParser().parseFromString(res.value, 'text/html');
  const out = [];
  const imgOf = el => { const im = el.querySelector('img'); if (!im) return null; const m = im.src.match(/^data:([^;]+);base64,(.*)$/); if (!m) return null; const bin = atob(m[2]); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i); return { bytes: b, name: 'word' }; };
  const tables = $$('table', doc);
  if (tables.length) {
    for (const t of tables) {
      const trs = $$('tr', t); let map = null;
      for (const tr of trs) {
        const cells = $$('td,th', tr).map(td => td.textContent.trim());
        if (!map) { const syn = { code: /^(c[oó]d|ref|modelo)/i, desc: /^(desc|nombre|producto)/i, ean: /^(ean|c[oó]digo de barras)/i, caja: /^(caja|uds)/i, price: /^(precio|pvp)/i }; const m = {}; cells.forEach((v, i) => { for (const k in syn) if (!(k in m) && syn[k].test(v)) m[k] = i; }); if (Object.keys(m).length >= 2) { map = m; continue; } }
        let o;
        if (map) { const g = k => k in map ? (cells[map[k]] || '') : ''; o = { codes: g('code').split(/[\n\/;]+/).map(s => s.trim()).filter(Boolean), desc: g('desc'), ean: g('ean').split(/\s+/).filter(Boolean), caja: g('caja'), prices: g('price').split(/\s+/).filter(Boolean) }; }
        else o = guessRow(cells.flatMap(c => c.split(/\n/)));
        if (!o.codes.length) continue;
        o.img = imgOf(tr); out.push(candFromRow(o));
      }
    }
  } else {
    const lines = []; $$('p,li,h1,h2,h3', doc).forEach(el => { const t = el.textContent.trim(); const img = imgOf(el); lines.push({ t, img }); });
    out.push(...segmentLines(lines));
  }
  return out;
}
function segmentLines(lines) {
  const out = []; let cur = null, pendingImg = null;
  for (const l of lines) {
    if (l.img && !l.t) { if (cur && !cur._img) cur._img = l.img; else pendingImg = l.img; continue; }
    const toks = l.t.split(/\s+/);
    const code = toks.find(t => RX.code.test(t.toUpperCase()));
    if (code && toks.length <= 3) { if (cur) out.push(cur); cur = { codes: [code], desc: '', ean: [], prices: [], caja: '', img: pendingImg }; pendingImg = null; continue; }
    if (!cur) continue;
    const u = l.t.toUpperCase();
    if (RX.caja.test(u)) cur.caja = u; else if (RX.price.test(u)) cur.prices.push(u); else if (RX.ean.test(u)) cur.ean.push(u); else cur.desc += ' ' + l.t;
  }
  if (cur) out.push(cur);
  return out.map(o => candFromRow(Object.assign(o, { img: o.img || o._img })));
}

/* PDF (texto + imágenes con posición) */
async function parsePdf(f) {
  const lib = await pdfjs(); const doc = await lib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise;
  const out = [];
  for (let pn = 1; pn <= doc.numPages; pn++) {
    const page = await doc.getPage(pn); const vp = page.getViewport({ scale: 1 });
    const tc = await page.getTextContent();
    const items = tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str.trim(), x: i.transform[4], y: vp.height - i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || 10 }));
    const imgs = await pdfImages(page, vp, lib);
    // separar en palabras con posición aproximada
    const toks = [];
    items.forEach(i => {
      const parts = i.s.split(/(\s+)/); let off = 0; const L = i.s.length || 1;
      for (const w of parts) { if (w.trim()) toks.push({ s: w.trim(), x: i.x + i.w * off / L, w: i.w * w.length / L, y: i.y, h: i.h }); off += w.length; }
    });
    const anchors = toks.filter(t => RX.code.test(t.s.toUpperCase()) && t.s.length >= 4 && !RX.ean.test(t.s) && !RX.price.test(t.s));
    if (!anchors.length) continue;
    const bodyH = (() => { const hs = toks.map(t => t.h).sort((a, b) => a - b); return hs[Math.floor(hs.length / 2)] || 10; })();
    const cands = anchors.map(a => ({ a, codes: [a.s.toUpperCase()], desc: [], ean: [], prices: [], caja: '', img: null }));
    const near = t => { let b = null, bd = 1e9; for (const c of cands) { const dx = (t.x + t.w / 2) - (c.a.x + c.a.w / 2), dy = t.y - c.a.y; const d = Math.hypot(dx * 0.8, dy < -4 ? dy * 2.5 : dy); if (d < bd) { bd = d; b = c; } } return b; };
    // agrupar palabras en segmentos de línea (columnas separadas por huecos grandes)
    const segs = []; const srt = toks.filter(t => !anchors.includes(t)).sort((a, b) => a.y - b.y || a.x - b.x);
    for (const t of srt) { const sg = segs[segs.length - 1]; if (sg && Math.abs(sg.y - t.y) < 2.5 && t.x - (sg.x + sg.w) < Math.max(12, t.h * 1.2)) { sg.w = t.x + t.w - sg.x; sg.t.push(t); } else segs.push({ x: t.x, y: t.y, w: t.w, h: t.h, t: [t] }); }
    const segOf = new Map(); segs.forEach(sg => { const c = near(sg); sg.t.forEach(t => segOf.set(t, c)); });
    for (let ti = 0; ti < toks.length; ti++) {
      const t = toks[ti]; if (anchors.includes(t)) continue;
      let u = t.s.toUpperCase().replace(/€$/, '').trim(); if (!u || u === '€' || /^(EAN|REF|REF\.|PVP|P\.V\.P\.?|PRECIO|CÓDIGO|CODIGO|UDS|·|-)$/.test(u)) continue;
      const c = segOf.get(t) || near(t); if (!c) continue;
      if (u === 'CAJA' && toks[ti + 1] && /^\d+$/.test(toks[ti + 1].s)) { c.caja = 'CAJA ' + toks[ti + 1].s; ti++; continue; }
      if (RX.price.test(u)) c.prices.push(u); else if (RX.ean.test(u)) c.ean.push(u);
      else if (RX.code.test(u) && Math.abs(t.y - c.a.y) < 4) c.codes.push(u);
      else if (t.h <= bodyH * 1.6 && !/^(NOVEDAD|Nº)$/.test(u) && !/^\d{1,4}$/.test(u)) c.desc.push(Object.assign({}, t, { s: u }));
    }
    // fotos: emparejamiento por cercanía (cada artículo una foto)
    const pairs = [];
    imgs.forEach((im, ii) => cands.forEach((c, ci) => pairs.push({ ii, ci, d: Math.hypot((im.x + im.w / 2) - (c.a.x + c.a.w / 2), (im.y + im.h / 2) - c.a.y) })));
    pairs.sort((a, b) => a.d - b.d); const ui = new Set(), uc = new Set();
    for (const pr of pairs) { if (ui.has(pr.ii) || uc.has(pr.ci)) continue; ui.add(pr.ii); uc.add(pr.ci); cands[pr.ci].img = { bytes: imgs[pr.ii].bytes, name: 'pdf' }; }
    for (const c of cands) {
      c.desc.sort((a, b) => a.y - b.y || a.x - b.x);
      const lines = []; let ly = null;
      for (const t of c.desc) { if (ly === null || Math.abs(t.y - ly) > 4) { lines.push(t.s); ly = t.y; } else lines[lines.length - 1] += ' ' + t.s; }
      out.push(candFromRow({ codes: c.codes, desc: lines.join(' '), ean: c.ean, prices: c.prices, caja: c.caja, img: c.img }));
    }
  }
  return out;
}
async function pdfImages(page, vp, lib) {
  const res = [];
  try {
    const ops = await page.getOperatorList(); const O = lib.OPS;
    let m = [1, 0, 0, 1, 0, 0]; const stack = [];
    const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i], args = ops.argsArray[i];
      if (fn === O.save) stack.push(m.slice()); else if (fn === O.restore) m = stack.pop() || [1, 0, 0, 1, 0, 0];
      else if (fn === O.transform) m = mul(m, args);
      else if (fn === O.paintImageXObject || fn === O.paintJpegXObject) {
        const id = args[0]; const w = Math.hypot(m[0], m[1]), h = Math.hypot(m[2], m[3]);
        if (w < 25 || h < 25 || w > vp.width * 0.9) continue;
        const x = m[4], y = vp.height - m[5] - h;
        const obj = await new Promise(r => { try { page.objs.get(id, r); } catch (e) { r(null); } setTimeout(() => r(null), 4000); });
        if (!obj) continue;
        const bytes = await imgObjToPng(obj); if (bytes) res.push({ x, y, w, h, bytes });
      }
    }
  } catch (e) { console.warn('pdf imágenes', e); }
  return res;
}
async function imgObjToPng(o) {
  const c = document.createElement('canvas'); c.width = o.width; c.height = o.height; const x = c.getContext('2d');
  if (o.bitmap) x.drawImage(o.bitmap, 0, 0);
  else if (o.data) {
    const id = x.createImageData(o.width, o.height); const src = o.data, n = o.width * o.height;
    if (src.length === n * 4) id.data.set(src); else if (src.length === n * 3) { for (let i = 0, j = 0; i < n; i++, j += 3) { id.data[i * 4] = src[j]; id.data[i * 4 + 1] = src[j + 1]; id.data[i * 4 + 2] = src[j + 2]; id.data[i * 4 + 3] = 255; } } else if (src.length === n) { for (let i = 0; i < n; i++) { id.data[i * 4] = id.data[i * 4 + 1] = id.data[i * 4 + 2] = src[i]; id.data[i * 4 + 3] = 255; } } else return null;
    x.putImageData(id, 0, 0);
  } else return null;
  const b = await new Promise(r => c.toBlob(r, 'image/png')); return b ? new Uint8Array(await b.arrayBuffer()) : null;
}

/* Fotos sueltas */
async function parsePhotos(files) {
  const out = [];
  for (const f of files) {
    const base = f.name.replace(/\.[^.]+$/, '');
    const n = normCode(base.replace(/[_\s]*\(?\d\)?$/, ''));
    const hits = IDX.codes.get(n);
    let id = hits ? Array.from(hits)[0] : null;
    if (!id && /^\d{1,4}$/.test(base.trim())) { const q = Array.from(D.map.values()).find(p => p.n === +base.trim()); if (q) id = q.id; }
    const c = blankCand();
    c._file = f; c._photoOnly = true;
    if (id) { const p = D.map.get(id); c._target = id; c.codes = clone(p.codes); c.desc = clone(p.desc); c.prices = p.prices.slice(); c.cat = p.cat; c.sec = p.sec; c.brand = p.brand; }
    else {
      c.codes = [{ t: base.toUpperCase().replace(/\s+/g, '-'), r: 0 }]; Object.assign(c, suggestPlace(c));
      // artículo nuevo: autorrellenado desde la foto
      if (window.NSAuto) try {
        const w = $('#impWait'); if (w) w.innerHTML = `<b>Analizando foto ${out.length + 1} de ${files.length}…</b> <span class="muted small">${esc(f.name)}</span>`;
        if (!window.__VIS) window.__VIS = fetch('data/vis.json').then(r => r.json()).catch(() => null);
        const r = await NSAuto.analyze(f, { prods: prodsOf(D), structure: structure(), vis: await window.__VIS, fileName: f.name });
        if (r.codes.length) c.codes = r.codes.map(t => ({ t, r: 0 }));
        if (r.desc.length) c.desc = r.desc.map(t => ({ t, r: 0, h: 0 }));
        if (r.brand) { c.brand = r.brand; const lg = brandLogos(c.brand); c.logo = lg[0] || null; }
        if (r.sec) { c.sec = r.sec; c.cat = r.cat || c.cat; } if (r.caja) c.caja = r.caja;
        const pend = ['brand', 'codes', 'sec', 'desc', 'caja'].filter(k => r.conf[k] !== 'ok'); c.pend = pend.length ? pend : null; c._af = r;
        if (r.dupId) { c._photoOnly = false; }
      } catch (e) { console.warn('autorrellenado', e); }
    }
    out.push(c);
  }
  return out;
}

/* Tabla de preparación */
function renderStage() {
  const box = $('#stage'); box.innerHTML = '';
  if (!STAGE.length) return;
  STAGE.forEach((g, gi) => {
    const el = document.createElement('div'); el.className = 'st';
    el.innerHTML = `<div class="sh"><h3>${esc(g.name)}</h3><span class="chip">${g.cands.length} artículo(s)</span><span style="flex:1"></span>
      <button class="btn ghost sm" data-drop>Descartar</button><button class="btn bronze sm" data-apply ${g.cands.length ? '' : 'disabled'}>Añadir a revisión…</button></div><div class="cl"></div>`;
    const cl = el.querySelector('.cl');
    if (!g.cands.length) cl.innerHTML = '<div class="empty">No se han encontrado artículos en este archivo. Prueba con Excel o añade manualmente.</div>';
    g.cands.forEach((c, ci) => {
      const row = document.createElement('div'); row.className = 'cand';
      const dups = c._photoOnly ? [] : findDups(c);
      const d = dups[0] && D.map.get(dups[0]);
      row.innerHTML = `<div class="ph" title="Cambiar foto">${'<span>Sin foto</span>'}</div>
        <div><div class="f">
          <label>Código<input data-k="codes" value="${esc(c.codes.map(x => x.t).join(' / '))}"></label>
          <label>Precio<input data-k="prices" value="${esc(c.prices.join(' / '))}"></label>
          <label>EAN<input data-k="ean" value="${esc(c.ean.join(' / '))}"></label>
          <label>Caja<input data-k="caja" value="${esc(c.caja)}"></label>
          <label>Marca<input data-k="brand" value="${esc(c.brand)}"></label>
          <label>Sección<input data-k="sec" value="${esc(c.sec || '')}"></label>
          <label style="grid-column:1/-1">Descripción<textarea data-k="desc">${esc(c.desc.map(x => x.t).join('\n'))}</textarea></label>
        </div>
        ${c._af ? (c._af.dupId ? whereHtml(c._af.dupId, 'Ya está en los catálogos:') : '<div class="where"><b>No está en ningún catálogo.</b> Es nuevo.</div>') : ''}
        ${c._af ? `<div class="dup" style="background:#FFF8EC;border-color:#E7D3AE">Rellenado desde la foto${c.pend ? ' · revisa: ' + c.pend.map(k => ({ brand: 'marca', codes: 'modelo', sec: 'sección', desc: 'descripción', caja: 'caja' })[k]).join(', ') : ''}. Precio y EAN a mano.</div>` : ''}
        ${c._photoOnly && !c._af ? (c._target ? `<div class="dup" style="background:var(--okBg);border-color:#BFD8BC">Foto para nº ${D.map.get(c._target).n} · ${esc(D.map.get(c._target).codes[0].t)} — sustituirá la foto actual.${whereHtml(c._target, 'Está en:')}</div>` : `<div class="dup">No hay ningún artículo con el código «${esc(c.codes[0].t)}». Se creará un artículo nuevo; completa sus datos.</div>`) : ''}
        ${d ? `<div class="dup">Ya existe: <b>${esc(d.codes.map(x => x.t).join(' / '))}</b> nº ${d.n} en ${catalogsOf(d).map(k => KNAME[k]).join(', ') || 'ningún catálogo'}.
          <select data-dup><option value="upd">Actualizar existente</option>${catalogsOf(d).length < 3 ? '<option value="cats">Añadir a los catálogos que faltan</option><option value="both">Actualizar y añadir</option>' : ''}<option value="skip">Omitir</option></select></div>` : ''}
        <div class="row gap" style="margin-top:6px"><button class="btn sm link" data-ed>Edición completa</button><button class="btn sm link" data-rm>Quitar</button></div></div>`;
      const ph = row.querySelector('.ph');
      const showImg = () => {
        const src = c._file ? URL.createObjectURL(c._file) : c._img ? URL.createObjectURL(new Blob([c._img.bytes])) : '';
        if (src) ph.innerHTML = `<img src="${src}" alt="">`;
      };
      showImg();
      ph.onclick = () => { const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/*'; i.onchange = () => { if (i.files[0]) { c._file = i.files[0]; c._img = null; showImg(); } }; i.click(); };
      $$('[data-k]', row).forEach(inp => inp.onchange = () => {
        const k = inp.dataset.k, v = inp.value;
        if (k === 'codes') c.codes = v.split(/\s*\/\s*|\n/).map(t => ({ t: t.trim().toUpperCase(), r: 0 })).filter(x => x.t);
        else if (k === 'prices') c.prices = v.split(/\s*\/\s*|\s+/).map(normPrice).filter(Boolean);
        else if (k === 'ean') c.ean = v.split(/\s*\/\s*|\s+/).filter(Boolean);
        else if (k === 'desc') c.desc = v.split(/\n/).map(t => ({ t: t.trim().toUpperCase(), r: 0, h: 0 })).filter(x => x.t);
        else if (k === 'caja') c.caja = /^\d+$/.test(v.trim()) ? 'CAJA ' + v.trim() : v.trim().toUpperCase();
        else if (k === 'sec') c.sec = v.trim().toUpperCase();
        else c[k] = v.trim().toUpperCase();
        if (k === 'brand') { const lg = brandLogos(c.brand); c.logo = lg[0] || c.logo; }
      });
      const sel = row.querySelector('[data-dup]'); if (sel) { c._dupAct = sel.value; sel.onchange = () => c._dupAct = sel.value; }
      row.querySelector('[data-rm]').onclick = () => { g.cands.splice(ci, 1); renderStage(); };
      row.querySelector('[data-ed]').onclick = () => openEditor(null, c, () => renderStage());
      cl.appendChild(row);
    });
    el.querySelector('[data-drop]').onclick = () => { STAGE.splice(gi, 1); renderStage(); };
    el.querySelector('[data-apply]').onclick = () => applyStage(gi);
    box.appendChild(el);
  });
}
async function applyStage(gi) {
  const g = STAGE[gi];
  const news = g.cands.filter(c => !(c._photoOnly && c._target));
  const r = news.length ? await askTargets(`Añadir ${g.cands.length} artículo(s) de «${g.name}»`, ['C', 'G'], '<p class="small muted">Los artículos que ya existen se tratan según lo elegido en cada uno (actualizar, añadir a los que faltan u omitir).</p>') : { targets: [] };
  if (!r) return;
  let added = 0, upd = 0, dup = 0, skip = 0;
  for (const c of g.cands) {
    if (c._file || c._img) {
      const k = c._file ? await storeImage(c._file, 'u/') : await storeImage(new Blob([c._img.bytes]), 'u/');
      c.photoNew = k.key;
    }
    if (c._photoOnly && c._target) { editProduct(c._target, { photoNew: c.photoNew }, 'Foto sustituida'); upd++; continue; }
    const dups = findDups(c);
    if (dups.length) {
      dup++;
      const d = D.map.get(dups[0]); const act = c._dupAct || 'upd'; const inn = catalogsOf(d);
      if (act === 'skip') { skip++; LOG.push({ k: 'dup', id: d.id, t: Date.now(), info: `Duplicado omitido: ${c.codes.map(x => x.t).join(' / ')} = nº ${d.n} (${inn.map(k => KNAME[k]).join(', ')})` }); continue; }
      if (act === 'upd' || act === 'both') {
        const patch = {};
        ['codes', 'desc', 'ean', 'caja', 'prices', 'photoNew'].forEach(k => { const v = c[k]; if (v && (!Array.isArray(v) || v.length) && JSON.stringify(v) !== JSON.stringify(d[k])) patch[k] = v; });
        if (Object.keys(patch).length) { editProduct(d.id, patch, 'Actualizado desde ' + g.name + ': ' + describePatch(d, patch)); upd++; }
      }
      if (act === 'cats' || act === 'both') {
        const q = clone(D.map.get(d.id)); const add = r.targets.filter(k => !q[INK[k]]); add.forEach(k => q[INK[k]] = true);
        if (add.includes('N') && !q.nov) { q.nov = true; q.dirty = true; }
        D.map.set(d.id, q); if (add.length) LOG.push({ k: 'cats', id: d.id, t: Date.now(), info: `Añadido a ${add.map(k => KNAME[k]).join(', ')}` });
      }
      LOG.push({ k: 'dup', id: d.id, t: Date.now(), info: `Duplicado: ${c.codes.map(x => x.t).join(' / ')} = nº ${d.n} (${inn.map(k => KNAME[k]).join(', ')}) → ${({ upd: 'actualizado', cats: 'añadido a los que faltan', both: 'actualizado y añadido' })[act]}` });
      buildIndex();
      continue;
    }
    if (!r.targets.length) continue;
    addProduct(c, r.targets); added++; buildIndex();
  }
  STAGE.splice(gi, 1); await saveDraft(); renderStage();
  toast(`${added} nuevo(s), ${upd} actualizado(s), ${dup} duplicado(s)${skip ? `, ${skip} omitido(s)` : ''}. Revisa y confirma.`, 5000);
  go('rev');
}

/* ================= Revisión ================= */
function diffState() {
  const add = [], mod = [], del = [], byCat = { C: 0, G: 0, N: 0 };
  if (!D || !S) return { add, mod, del, byCat, count: 0 };
  for (const [id, p] of D.map) { const s = S.map.get(id); if (!s) add.push(p); else if (s !== p && !sameProd(s, p)) mod.push([s, p]); }
  for (const [id, p] of S.map) if (!D.map.has(id)) del.push(p);
  const orderChanged = D.order.length === S.order.length && D.order.some((id, i) => id !== S.order[i]);
  for (const p of add) KEYS.forEach(k => p[INK[k]] && byCat[k]++);
  for (const [s, p] of mod) KEYS.forEach(k => (s[INK[k]] || p[INK[k]]) && byCat[k]++);
  for (const p of del) KEYS.forEach(k => p[INK[k]] && byCat[k]++);
  return { add, mod, del, byCat, count: add.length + mod.length + del.length + (orderChanged && !add.length && !mod.length && !del.length ? 1 : 0) };
}
function checks(st) {
  const out = [];
  const seenCode = new Map(), seenN = new Map();
  for (const p of st.map.values()) {
    const cs = catalogsOf(p); if (!cs.length) continue;
    const chg = !S.map.has(p.id) || S.map.get(p.id) !== p;
    (p.codes || []).forEach(c => { const n = normCode(c.t); if (!n || !/\d/.test(n)) return; if (!seenCode.has(n)) seenCode.set(n, []); seenCode.get(n).push(p.id); });
    p._chg = chg;
    if (seenN.has(p.n) && p.n < 3000) { const o = st.map.get(seenN.get(p.n)); if (KEYS.some(k => o[INK[k]] && p[INK[k]])) out.push({ lvl: 'bad', id: p.id, t: `Número ${p.n} repetido en el mismo catálogo` }); } else seenN.set(p.n, p.id);
    if (!p._chg) continue;
    if (!p.photo && !p.photoNew) out.push({ lvl: 'warn', id: p.id, t: `nº ${p.n} ${p.codes[0] ? p.codes[0].t : ''}: sin foto` });
    if (!(p.prices || []).length) out.push({ lvl: 'warn', id: p.id, t: `nº ${p.n}: sin precio de venta` });
    if (p.pend && p.pend.length) out.push({ lvl: 'warn', id: p.id, t: `nº ${p.n} ${p.codes[0] ? p.codes[0].t : ''}: datos del autorrellenado pendientes de confirmar (${p.pend.map(k => ({ brand: 'marca', codes: 'modelo', sec: 'sección', desc: 'descripción', caja: 'caja' })[k]).join(', ')})` });
    (p.prices || []).forEach(v => { if (!/^\d+\.\d{2}$/.test(v)) out.push({ lvl: 'warn', id: p.id, t: `nº ${p.n}: precio «${v}» con formato raro` }); });
    (p.ean || []).forEach(v => { if (!/^\d{7,14}$/.test(v)) out.push({ lvl: 'warn', id: p.id, t: `nº ${p.n}: EAN «${v}» no numérico` }); });
    if ((p.desc || []).length > 9) out.push({ lvl: 'warn', id: p.id, t: `nº ${p.n}: descripción muy larga (${p.desc.length} líneas), la fila será más alta` });
    if (!p.logo) out.push({ lvl: 'info', id: p.id, t: `nº ${p.n}: sin logotipo de marca` });
    if (p.dirty && p.inN && p.NL) out.push({ lvl: 'info', id: p.id, t: `nº ${p.n}: en Novedades su fila se regenera con el diseño de Novedades` });
  }
  for (const [code, ids] of seenCode) {
    if (ids.length < 2) continue;
    const ch = ids.filter(id => { const q = st.map.get(id); return !S.map.has(id) || S.map.get(id) !== q; });
    if (!ch.length) continue;
    const ps = ids.map(id => st.map.get(id));
    out.push({ lvl: 'warn', id: ch[0], t: `Código ${ps[0].codes.find(c => normCode(c.t) === code).t} en varios artículos: ${ps.map(q => 'nº ' + q.n + ' (' + catalogsOf(q).map(k => k === 'C' ? 'G+N' : k === 'G' ? 'General' : 'Novedades').join(', ') + ')').join(' y ')}` });
  }
  for (const p of st.map.values()) delete p._chg;
  return out;
}
function renumber(st) {
  // numeración consecutiva en el orden maestro (General + Novedades primero)
  let n = 1;
  for (const id of st.order) { const p = st.map.get(id); if (!p || p.n >= 3000) continue; if (p.n !== n) { const q = clone(p); q.n = n; st.map.set(id, q); } n++; }
}
async function renderReview() {
  const box = $('#revBody'); const df = diffState();
  if (!df.count) { box.innerHTML = '<div class="empty">No hay cambios pendientes. Añade, edita o importa artículos y aparecerán aquí para revisarlos.</div>'; return; }
  const dups = LOG.filter(l => l.k === 'dup');
  const iss = checks(D);
  const prodsD = prodsOf(D), prodsS = prodsOf(S);
  const imp = KEYS.map(k => { const a = NSEngine.pagesOf(k, BASE, prodsS), b = NSEngine.pagesOf(k, BASE, prodsD); return { k, before: a.count, after: b.count, changed: b.changed - a.changed }; });
  const row = (p, kind, s) => {
    const cs = catalogsOf(p);
    let what = '';
    if (kind === 'mod') {
      const ch = [];
      ['prices', 'desc', 'codes', 'ean', 'caja', 'nov', 'logo', 'photoNew', 'phC', 'phG', 'phN', 'sec', 'cat'].forEach(k => { if (JSON.stringify(s[k]) !== JSON.stringify(p[k])) ch.push(k === 'prices' ? `precio ${(s.prices || []).join('/')} → <b>${(p.prices || []).join('/')}</b>` : k === 'photoNew' ? 'foto nueva' : k === 'phC' ? 'foto (General + Novedades)' : k === 'phG' ? 'foto (General)' : k === 'phN' ? 'foto (Novedades)' : k === 'desc' ? 'descripción' : k === 'codes' ? `código → <b>${esc(p.codes.map(x => x.t).join(' / '))}</b>` : k === 'sec' ? `sección → ${esc(p.sec)}` : k === 'nov' ? (p.nov ? 'NOVEDAD sí' : 'NOVEDAD no') : k); });
      KEYS.forEach(k => { if (s[INK[k]] !== p[INK[k]]) ch.push((p[INK[k]] ? 'añadido a ' : 'quitado de ') + KNAME[k]); });
      if (s.n !== p.n) ch.push(`nº ${s.n} → ${p.n}`);
      what = ch.join(' · ');
    } else what = esc((p.desc || []).map(d => d.t).join(' ')).slice(0, 90);
    return `<tr><td><span class="chip ${kind === 'add' ? 'ok' : kind === 'del' ? 'bad' : 'warn'}">${kind === 'add' ? 'Nuevo' : kind === 'del' ? 'Eliminado' : 'Modificado'}</span></td><td><b>${p.n}</b></td><td>${esc(p.codes.map(x => x.t).join(' / '))}<div class="small muted">${esc(p.sec || '')}</div></td><td>${what}</td><td class="small">${(kind === 'del' ? cs : cs).map(k => KNAME[k]).join('<br>')}</td><td><button class="btn sm link" data-open="${p.id}">${kind === 'del' ? '' : 'Ver'}</button></td></tr>`;
  };
  box.innerHTML = `
    <div class="revsum">
      <div class="kpi add"><b>${df.add.length}</b><span>añadidos</span></div>
      <div class="kpi mod"><b>${df.mod.length}</b><span>modificados</span></div>
      <div class="kpi del"><b>${df.del.length}</b><span>eliminados</span></div>
      <div class="kpi dup"><b>${dups.length}</b><span>duplicados encontrados</span></div>
    </div>
    <div class="panel"><h3>Efecto en los catálogos</h3><div class="scroll"><table class="t"><tr><th>Catálogo</th><th>Páginas antes</th><th>Páginas después</th><th>Páginas regeneradas</th><th></th></tr>
      ${imp.map(i => `<tr><td>${KNAME[i.k]}</td><td>${i.before}</td><td><b>${i.after}</b></td><td>${Math.max(i.changed, 0)}</td><td><button class="btn sm ghost" data-pv="${i.k}" ${df.byCat[i.k] ? '' : 'disabled'}>Ver páginas cambiadas</button></td></tr>`).join('')}
    </table></div><p class="small muted">Las páginas que no cambian se mantienen idénticas. El resto se repagina sin huecos respetando categoría, sección, marca y modelo.</p></div>
    ${iss.length ? `<div class="panel"><h3>Comprobaciones</h3><ul class="issues">${iss.slice(0, 60).map(i => `<li><span class="chip ${i.lvl === 'bad' ? 'bad' : i.lvl === 'warn' ? 'warn' : ''}">${i.lvl === 'bad' ? 'Error' : i.lvl === 'warn' ? 'Aviso' : 'Info'}</span> ${esc(i.t)}</li>`).join('')}</ul></div>` : '<div class="panel"><h3>Comprobaciones</h3><p class="muted">Todo correcto.</p></div>'}
    ${dups.length ? `<div class="panel"><h3>Duplicados encontrados</h3><ul class="issues">${dups.map(d => `<li>${esc(d.info)}</li>`).join('')}</ul></div>` : ''}
    <div class="panel"><h3>Detalle</h3><div class="scroll"><table class="t"><tr><th></th><th>Nº</th><th>Modelo</th><th>Cambio</th><th>Catálogos</th><th></th></tr>
      ${df.add.map(p => row(p, 'add')).join('')}${df.mod.map(([s, p]) => row(p, 'mod', s)).join('')}${df.del.map(p => row(p, 'del')).join('')}
    </table></div></div>
    <div class="panel"><label class="small">Nota para el historial<input id="revNote" placeholder="p. ej. Novedades Gen-X enero"></label>
    <div class="acts" style="justify-content:flex-start;margin-top:12px"><button class="btn bronze" id="revOk">Confirmar y guardar versión</button><button class="btn danger" id="revNo">Descartar todos los cambios</button></div>
    <p class="small muted">Numeración: ${SET.numMode === 'keep' ? 'se mantienen los números; los nuevos reciben el siguiente libre' : 'se renumera todo de forma consecutiva al confirmar'} (cámbialo en Ajustes).</p></div>`;
  $$('[data-open]', box).forEach(b => b.onclick = () => b.dataset.open && D.map.has(b.dataset.open) && openEditor(b.dataset.open));
  $$('[data-pv]', box).forEach(b => b.onclick = () => {
    const k = b.dataset.pv; const L = NSEngine.paginate(k, BASE, prodsD); const only = new Set();
    L.forEach((l, i) => { if (l.kind === 'r' && !l.exact && only.size < 10) only.add(i); });
    previewCat(k, prodsD, only, 'Páginas cambiadas · ' + KNAME[k]);
  });
  $('#revOk').onclick = confirmDraft;
  $('#revNo').onclick = async () => { if (!confirm('¿Descartar todos los cambios pendientes?')) return; D = cloneState(S); LOG = []; buildIndex(); await saveDraft(); renderReview(); renderProducts(); toast('Cambios descartados'); };
}
async function confirmDraft() {
  const df = diffState(); const bad = checks(D).filter(i => i.lvl === 'bad');
  if (bad.length && !confirm(`Hay ${bad.length} error(es) en las comprobaciones. ¿Confirmar de todos modos?`)) return;
  if (SET.numMode === 'renum') renumber(D);
  const note = ($('#revNote') && $('#revNote').value.trim()) || '';
  const label = note || [df.add.length && `${df.add.length} añadido(s)`, df.mod.length && `${df.mod.length} modificado(s)`, df.del.length && `${df.del.length} eliminado(s)`].filter(Boolean).join(', ') || 'Cambios';
  const v = { id: 'v' + Date.now(), ts: Date.now(), label, order: D.order.slice(), mods: modsOf(D), log: LOG.slice(), stats: { add: df.add.length, mod: df.mod.length, del: df.del.length } };
  await IDB.put('versions', v); VERS.push(v); CUR = v.id; await IDB.put('kv', CUR, 'current');
  S = cloneState(D); LOG = []; await saveDraft();
  renderReview(); renderCats(); toast('Versión guardada. Ya puedes descargar los catálogos.', 4000); go('cat');
}

/* ================= Historial ================= */
function renderHistory() {
  const box = $('#histList'); box.innerHTML = '';
  const list = VERS.slice().reverse();
  const html = [`<div class="hist">`];
  for (const v of list) html.push(`<div class="hi ${v.id === CUR ? 'cur' : ''}"><div class="d">${fmtDT(v.ts)}</div><div class="s">${esc(v.label)}${v.stats ? ` · <span class="muted">+${v.stats.add} ~${v.stats.mod} −${v.stats.del}</span>` : ''}</div>${v.id === CUR ? '<span class="chip on">Actual</span>' : `<button class="btn sm ghost" data-rs="${v.id}">Volver a esta versión</button>`}</div>`);
  html.push(`<div class="hi ${!CUR ? 'cur' : ''}"><div class="d">${esc(BASE.date)}</div><div class="s">Catálogos originales importados (${BASE.products.length} artículos)</div>${!CUR ? '<span class="chip on">Actual</span>' : '<button class="btn sm ghost" data-rs="base">Volver al original</button>'}</div></div>`);
  box.innerHTML = html.join('');
  $$('[data-rs]', box).forEach(b => b.onclick = () => restore(b.dataset.rs));
  $('#undoBtn').disabled = !CUR;
}
async function restore(id) {
  if (diffState().count && !confirm('Hay cambios pendientes sin confirmar que se perderán. ¿Continuar?')) return;
  const v = VERS.find(x => x.id === id);
  const st = v ? stateFrom(v.order, v.mods) : stateFrom(BASE.products.map(p => p.id), null);
  const nv = { id: 'v' + Date.now(), ts: Date.now(), label: `Restaurado: ${v ? v.label + ' (' + fmtDT(v.ts) + ')' : 'catálogos originales'}`, order: st.order.slice(), mods: modsOf(st), log: [], stats: { add: 0, mod: 0, del: 0 } };
  await IDB.put('versions', nv); VERS.push(nv); CUR = nv.id; await IDB.put('kv', CUR, 'current');
  S = st; D = cloneState(S); LOG = []; buildIndex(); await saveDraft(); renderHistory(); renderCats(); toast('Versión restaurada');
}
async function undo() {
  const i = VERS.findIndex(v => v.id === CUR); if (i < 0) return toast('No hay cambios que deshacer');
  const prev = i > 0 ? VERS[i - 1] : null;
  await restore(prev ? prev.id : 'base');
}

/* ================= Copias ================= */
async function exportBackup() {
  if (!window.JSZip) await loadScript('vendor/jszip.min.js');
  const zip = new JSZip();
  zip.file('versions.json', JSON.stringify({ app: APP_VER, base: BASE.date, current: CUR, settings: SET, versions: VERS, draft: { order: D.order, mods: modsOf(D), log: LOG } }));
  const keys = await IDB.keys('blobs');
  for (const k of keys) zip.file('blobs/' + k, await IDB.get('blobs', k));
  const blob = await zip.generateAsync({ type: 'blob', compression: 'STORE' });
  saveBlob(blob, `nathsiv-catalogos-copia_${fmtDate(new Date())}.nathsiv`);
  toast('Copia exportada');
}
async function importBackup(file) {
  if (!window.JSZip) await loadScript('vendor/jszip.min.js');
  try {
    const zip = await JSZip.loadAsync(file); const j = JSON.parse(await zip.file('versions.json').async('string'));
    if (!confirm(`Copia con ${j.versions.length} versión(es). Sustituirá el historial de este dispositivo. ¿Continuar?`)) return;
    await IDB.clear('versions'); for (const v of j.versions) await IDB.put('versions', v);
    const files = Object.keys(zip.files).filter(n => n.startsWith('blobs/') && !zip.files[n].dir);
    for (const n of files) await IDB.put('blobs', await zip.file(n).async('arraybuffer'), n.slice(6));
    if (j.settings) { SET = Object.assign(SET, j.settings); await saveSettings(); }
    await IDB.put('kv', j.current, 'current');
    await IDB.put('kv', { base: j.current || 'base', order: j.draft.order, mods: j.draft.mods, log: j.draft.log }, 'draft');
    location.reload();
  } catch (e) { toast('Copia no válida: ' + e.message, 5000); }
}
async function preloadAll() {
  const btn = $('#preload'); btn.disabled = true;
  for (let i = 0; i < ASSETS.packs.length; i++) { btn.textContent = `Descargando ${i + 1}/${ASSETS.packs.length}…`; await packBuf(i); packMem.delete(i); }
  btn.textContent = 'Fotos disponibles sin conexión'; renderSettings();
}
async function resetAll() {
  if (!confirm('Se borrarán el historial, los cambios y las fotos subidas en ESTE dispositivo. ¿Seguro?')) return;
  await IDB.clear('versions'); await IDB.clear('blobs'); await IDB.del('kv', 'current'); await IDB.del('kv', 'draft'); location.reload();
}
async function renderSettings() {
  let t = '';
  try { const e = await navigator.storage.estimate(); t = `Espacio usado en este dispositivo: ${(e.usage / 1e6).toFixed(0)} MB. `; } catch (e) { }
  const nb = (await IDB.keys('blobs')).length;
  $('#storeInfo').textContent = `${t}${VERS.length} versión(es) guardadas, ${nb} imagen(es) subidas. Los cambios se guardan en este navegador; usa «Exportar copia» para pasarlos a otro dispositivo.`;
}


/* ================= Actualizar fotografías ================= */
const PHK = { C: 'phC', G: 'phG', N: 'phN' };
let FOTOS = []; let fotoSeq = 0; let fotoDone = null;
function curPhotoFile(p, k) { return p[PHK[k]] || p.photoNew || (k === 'N' && p.NL && p.NL.ov ? p.NL.ov.f : p.photo); }
function isOrigPhoto(p, k) { return !p[PHK[k]] && !p.photoNew; }
async function imgDims(b) {
  try { const bm = await createImageBitmap(b instanceof Blob ? b : new Blob([b])); const r = { w: bm.width, h: bm.height }; if (bm.close) bm.close(); return r; } catch (e) { return null; }
}
function cellPt(p, k) {
  if (k === 'N') return { w: 192, h: ((p.NL && p.NL.h) || 171) - 8 };
  const h = (p.L && p.L.h) || 116; return p.tpl === 'half' ? { w: 58, h: h - 9 } : { w: 141, h: h - 9 };
}
function pppIn(d, cell) { if (!d) return 0; const s = Math.min(cell.w / d.w, cell.h / d.h); return Math.round(72 / s); }
function firstLive(ids) { if (!ids) return null; for (const id of ids) if (D.map.has(id)) return id; return null; }
function findProductByText(t) {
  t = String(t || '').trim(); if (!t) return null;
  const n = normCode(t);
  let id = firstLive(IDX.codes.get(n)); if (id) return id;
  if (/^\d{7,14}$/.test(n)) { id = firstLive(IDX.eans.get(n)); if (id) return id; }
  if (/^\d{1,4}$/.test(n)) { const q = Array.from(D.map.values()).find(p => p.n === +n); if (q) return q.id; }
  return null;
}
function matchPhotoName(name) {
  const base = name.replace(/\.[^.]+$/, '').trim();
  const tries = [base, base.replace(/[\s_]*\(\d+\)$/, ''), base.replace(/[\s_\-.]+(\d{1,2}|front|frontal|back|trasera|caja|box|[a-c])$/i, ''), base.split(/[\s_]+/)[0]];
  for (const t of tries) { const id = findProductByText(t); if (id) return id; }
  const nn = normCode(base); let best = null, bl = 0;
  for (const [code, ids] of IDX.codes) if (code.length >= 5 && code.length > bl && /\d/.test(code) && nn.includes(code)) { const id = firstLive(ids); if (id) { best = id; bl = code.length; } }
  return best;
}
async function addFotos(files) {
  go('foto');
  fotoDone = null;
  for (const f of files) {
    if (!/^image\//.test(f.type) && !/\.(jpe?g|png|webp|gif|bmp|tiff?|heic)$/i.test(f.name)) continue;
    const it = { uid: ++fotoSeq, file: f, url: URL.createObjectURL(f), dims: await imgDims(f), pid: matchPhotoName(f.name), on: true, targets: null };
    if (it.pid) it.targets = catalogsOf(D.map.get(it.pid));
    FOTOS.push(it);
  }
  renderFotos();
}
function renderFotos() {
  const bulk = $('#fotoBulk'), box = $('#fotoList');
  if (fotoDone) { renderFotoDone(); return; }
  const ready = FOTOS.filter(f => f.on && f.pid && f.targets && f.targets.length);
  bulk.innerHTML = FOTOS.length ? `<div class="fbulk"><b>${FOTOS.length} foto(s)</b><span class="muted small">${FOTOS.filter(f => f.pid).length} asociadas · ${FOTOS.filter(f => !f.pid).length} sin asociar</span>
    <span style="flex:1"></span><label class="small">Sustituir en
    <select id="fbTarget"><option value="">(lo elegido en cada foto)</option><option value="ALL">Todos los catálogos donde aparece</option><option value="G">Solo General</option><option value="N">Solo Novedades</option><option value="C">Solo General + Novedades</option><option value="GC">General y General + Novedades</option></select></label>
    <button class="btn ghost sm" id="fbClear">Vaciar</button><button class="btn bronze" id="fbApply" ${ready.length ? '' : 'disabled'}>Sustituir ${ready.length} foto(s)…</button></div>` : '';
  box.innerHTML = FOTOS.length ? '' : `<div class="empty">Aún no hay fotos. Arrastra una o varias arriba.</div>${photoHistoryHtml()}`;
  if (!FOTOS.length) { bindPhotoHistory(box); return; }
  $('#fbTarget').onchange = e => {
    const v = e.target.value; if (!v) return;
    for (const f of FOTOS) if (f.pid) { const pr = catalogsOf(D.map.get(f.pid)); f.targets = v === 'ALL' ? pr : pr.filter(k => v.includes(k)); }
    renderFotos();
  };
  $('#fbClear').onclick = () => { FOTOS = []; renderFotos(); };
  $('#fbApply').onclick = applyFotos;
  for (const f of FOTOS) box.appendChild(fotoCard(f));
}
function fotoCard(f) {
  const el = document.createElement('div'); el.className = 'fitem' + (f.on ? '' : ' off');
  const p = f.pid && D.map.get(f.pid);
  if (!p) {
    el.innerHTML = `<div class="fhead"><b>${esc(f.file.name)}</b><span class="chip warn">Sin artículo asociado</span><span style="flex:1"></span><button class="btn sm link" data-rm>Quitar</button></div>
      <div class="fcmp"><figure class="new"><div class="box"><img src="${f.url}" alt=""></div><figcaption>Nueva · ${f.dims ? f.dims.w + '×' + f.dims.h + ' px' : 'formato no legible'}</figcaption></figure>
      <div><label class="small">Asociar a artículo (modelo, EAN o nº)<input data-as placeholder="p. ej. PH-TAR1509 o 801"></label><p class="small muted" data-msg></p></div></div>`;
    el.querySelector('[data-as]').onchange = e => { const id = findProductByText(e.target.value); if (!id) { el.querySelector('[data-msg]').textContent = 'No encuentro ese artículo.'; return; } f.pid = id; f.targets = catalogsOf(D.map.get(id)); renderFotos(); };
    el.querySelector('[data-rm]').onclick = () => { FOTOS = FOTOS.filter(x => x !== f); renderFotos(); };
    return el;
  }
  const pres = catalogsOf(p);
  const groups = new Map();
  for (const k of pres) { const file = curPhotoFile(p, k); if (!groups.has(file)) groups.set(file, []); groups.get(file).push(k); }
  if (!pres.length) groups.set(p.photo, []);
  el.innerHTML = `<div class="fhead"><input type="checkbox" data-on ${f.on ? 'checked' : ''} title="Incluir"><span class="num">${p.n}</span><b>${esc(p.codes.map(c => c.t).join(' · '))}</b><span class="small muted">${esc((p.desc || []).map(d => d.t).join(' ')).slice(0, 70)}</span><span style="flex:1"></span><span class="small muted">${esc(f.file.name)}</span><button class="btn sm link" data-ch>Cambiar artículo</button><button class="btn sm link" data-rm>Quitar</button></div>
    <div class="fcmp" data-cmp></div>
    <div class="ffoot"><span class="small">Está en: ${pres.map(k => `<span class="chip on">${KNAME[k]}</span>`).join(' ') || '<span class="chip">ningún catálogo</span>'}</span><span style="flex:1"></span>
      <span class="small">Sustituir en:</span><div class="tog">${pres.map(k => `<label><input type="checkbox" value="${k}" ${f.targets && f.targets.includes(k) ? 'checked' : ''}> ${KNAME[k]}</label>`).join('')}${pres.length > 1 ? `<button class="btn sm ghost" data-all>Los ${pres.length}</button>` : ''}</div></div>`;
  const cmp = el.querySelector('[data-cmp]');
  for (const [file, ks] of groups) {
    const fig = document.createElement('figure');
    fig.innerHTML = `<div class="box"><span class="muted small">Cargando…</span></div><figcaption><b>Actual</b> · ${ks.map(k => KNAME[k]).join(', ') || '—'}<br><span class="res" data-r>…</span></figcaption>`;
    cmp.appendChild(fig);
    (async () => {
      const k = 'photos/' + file; const b = file ? await asset(k) : null;
      if (!b) { fig.querySelector('.box').innerHTML = '<span class="muted small">Sin foto</span>'; fig.querySelector('[data-r]').textContent = ''; return; }
      const u = await assetURL(k, file.endsWith('.png') ? 'image/png' : 'image/jpeg'); fig.querySelector('.box').innerHTML = `<img src="${u}" alt="">`;
      const d = await imgDims(b); const kk = ks[0] || 'C';
      const ppp = isOrigPhoto(p, kk) && p.ppp && (file === p.photo) ? p.ppp : pppIn(d, cellPt(p, kk));
      f._old = Math.max(f._old || 0, ppp);
      fig.querySelector('[data-r]').innerHTML = d ? `<b>${d.w}×${d.h} px</b> · ${ppp} ppp en la página` : '';
      updNew();
    })();
  }
  const nf = document.createElement('figure'); nf.className = 'new';
  nf.innerHTML = `<div class="box"><img src="${f.url}" alt=""></div><figcaption><b>Nueva</b><br><span class="res" data-n></span></figcaption>`;
  cmp.appendChild(nf);
  const updNew = () => {
    const d = f.dims; const ppp = d ? pppIn(d, cellPt(p, (f.targets && f.targets[0]) || pres[0] || 'C')) : 0;
    const r = nf.querySelector('[data-n]');
    r.className = 'res' + (f._old && ppp ? (ppp < f._old ? ' rlo' : ' rhi') : '');
    r.innerHTML = d ? `<b>${d.w}×${d.h} px</b> · ${ppp} ppp en la página${f._old && ppp < f._old ? '<br>Menos resolución que la actual' : f._old && ppp > f._old ? `<br>×${(ppp / f._old).toFixed(1)} más resolución` : ''}` : 'No se puede leer este formato';
  };
  updNew();
  el.querySelector('[data-on]').onchange = e => { f.on = e.target.checked; renderFotos(); };
  el.querySelector('[data-rm]').onclick = () => { FOTOS = FOTOS.filter(x => x !== f); renderFotos(); };
  el.querySelector('[data-ch]').onclick = () => { f.pid = null; f.targets = null; renderFotos(); };
  $$('.tog input', el).forEach(i => i.onchange = () => { f.targets = $$('.tog input:checked', el).map(x => x.value); renderFotos(); });
  const all = el.querySelector('[data-all]'); if (all) all.onclick = () => { f.targets = pres.slice(); renderFotos(); };
  return el;
}
async function applyFotos() {
  const list = FOTOS.filter(f => f.on && f.pid && f.targets && f.targets.length);
  if (!list.length) return;
  const sum = {}; list.forEach(f => f.targets.forEach(k => sum[k] = (sum[k] || 0) + 1));
  const ok = await new Promise(res => {
    openModal(`<h2>Sustituir ${list.length} fotografía${list.length > 1 ? 's' : ''}</h2>
      <p>${KEYS.filter(k => sum[k]).map(k => `${KNAME[k]}: <b>${sum[k]}</b>`).join(' · ')}</p>
      <p class="small muted">Se guarda el archivo original sin recomprimir. No cambia el número, el precio, la descripción ni la posición del artículo. La foto anterior queda en el historial para poder recuperarla.</p>
      <div class="acts"><button class="btn" id="faNo">Cancelar</button><button class="btn bronze" id="faOk">Sustituir</button></div>`, true);
    $('#faNo').onclick = () => { closeModal(); res(false); }; $('#faOk').onclick = () => { closeModal(); res(true); };
  });
  if (!ok) return;
  const keys = new Map(); const touched = new Set();
  for (const f of list) {
    let k = keys.get(f.file); if (!k) { k = (await storeImage(f.file, 'u/')).key; keys.set(f.file, k); }
    const p = D.map.get(f.pid); const patch = {}; const hist = (p.phHist || []).slice();
    for (const c of f.targets) { hist.push({ t: Date.now(), k: c, prev: p[PHK[c]] || null, shown: curPhotoFile(p, c), next: k }); patch[PHK[c]] = k; }
    patch.phHist = hist.slice(-30);
    editProduct(f.pid, patch, `Foto sustituida en ${f.targets.map(c => KNAME[c]).join(', ')}`);
    f.targets.forEach(c => touched.add(c));
  }
  await saveDraft();
  fotoDone = { n: list.length, cats: KEYS.filter(k => touched.has(k)), saved: false };
  FOTOS = [];
  renderFotos();
}
function renderFotoDone() {
  const d = fotoDone;
  $('#fotoBulk').innerHTML = '';
  $('#fotoList').innerHTML = `<div class="panel"><h3>${d.n} fotografía${d.n > 1 ? 's' : ''} sustituida${d.n > 1 ? 's' : ''}</h3>
    ${d.saved ? `<p>Versión guardada. Descarga los catálogos actualizados:</p><div class="row gap wrap">${d.cats.map(k => `<button class="btn bronze" data-fdl="${k}">Descargar ${KNAME[k]}</button>`).join('')}${d.cats.length > 1 ? `<button class="btn ghost" data-fdl="${d.cats.join('')}">Descargar los ${d.cats.length}</button>` : ''}</div>`
      : `<p class="muted">Afecta a: ${d.cats.map(k => KNAME[k]).join(', ')}. Los cambios están pendientes hasta que los guardes.</p>
    <div class="row gap wrap"><button class="btn bronze" id="fdSave">Guardar versión y actualizar PDF</button><button class="btn ghost" id="fdRev">Ver en Revisión</button>${d.cats.map(k => `<button class="btn ghost" data-fpv="${k}">Ver páginas · ${KNAME[k]}</button>`).join('')}</div>`}
    <div class="row gap" style="margin-top:12px"><button class="btn link" id="fdMore">Actualizar más fotografías</button></div></div>${photoHistoryHtml()}`;
  const s = $('#fdSave'); if (s) s.onclick = async () => { await commitVersion('Fotografías actualizadas (' + d.n + ')'); d.saved = true; renderFotoDone(); };
  const r = $('#fdRev'); if (r) r.onclick = () => go('rev');
  $$('[data-fdl]').forEach(b => b.onclick = () => download(b.dataset.fdl.split('')));
  $$('[data-fpv]').forEach(b => b.onclick = () => {
    const k = b.dataset.fpv; const prods = prodsOf(D); const L = NSEngine.paginate(k, BASE, prods); const only = new Set();
    const ids = new Set(Array.from(D.map.values()).filter(p => S.map.get(p.id) !== p && p[PHK[k]]).map(p => p.id));
    L.forEach((l, i) => { if (only.size < 10 && (l.items || []).some(it => it.p && ids.has(it.p.id))) only.add(i); });
    previewCat(k, prods, only, 'Fotos nuevas · ' + KNAME[k]);
  });
  $('#fdMore').onclick = () => { fotoDone = null; renderFotos(); };
  bindPhotoHistory($('#fotoList'));
}
async function commitVersion(label) {
  if (SET.numMode === 'renum') renumber(D);
  const df = diffState();
  const v = { id: 'v' + Date.now(), ts: Date.now(), label, order: D.order.slice(), mods: modsOf(D), log: LOG.slice(), stats: { add: df.add.length, mod: df.mod.length, del: df.del.length } };
  await IDB.put('versions', v); VERS.push(v); CUR = v.id; await IDB.put('kv', CUR, 'current');
  S = cloneState(D); LOG = []; await saveDraft(); renderCats();
  toast('Versión guardada');
}
function photoHistoryHtml() {
  const rows = [];
  for (const p of D.map.values()) (p.phHist || []).forEach((h, i) => rows.push({ p, h, i }));
  if (!rows.length) return '';
  rows.sort((a, b) => b.h.t - a.h.t);
  return `<div class="panel"><h3>Historial de fotografías</h3><p class="small muted">Fotos anteriores de cada artículo. «Recuperar» vuelve a poner la foto anterior en ese catálogo.</p>
    <div class="scroll"><table class="t"><tr><th>Nº</th><th>Modelo</th><th>Catálogo</th><th>Anterior</th><th>Nueva</th><th>Fecha</th><th></th></tr>
    ${rows.slice(0, 60).map(r => `<tr><td><b>${r.p.n}</b></td><td>${esc(r.p.codes[0] ? r.p.codes[0].t : '')}</td><td>${KNAME[r.h.k]}</td><td><img class="phh" data-src="${esc(r.h.shown || '')}" style="width:64px;height:48px;object-fit:contain;background:#fff;border:1px solid var(--line);border-radius:6px" alt=""></td><td><img class="phh" data-src="${esc(r.h.next || '')}" style="width:64px;height:48px;object-fit:contain;background:#fff;border:1px solid var(--line);border-radius:6px" alt=""></td><td class="small">${fmtDT(r.h.t)}</td><td>${r.p[PHK[r.h.k]] === r.h.next ? `<button class="btn sm ghost" data-rec="${r.p.id}|${r.i}">Recuperar</button>` : '<span class="small muted">—</span>'}</td></tr>`).join('')}
    </table></div></div>`;
}
function bindPhotoHistory(root) {
  $$('img.phh', root).forEach(img => { const f = img.dataset.src; if (f) assetURL('photos/' + f, f.endsWith('.png') ? 'image/png' : 'image/jpeg').then(u => { if (u) img.src = u; }); });
  $$('[data-rec]', root).forEach(b => b.onclick = async () => {
    const [id, i] = b.dataset.rec.split('|'); const p = D.map.get(id); const h = p.phHist[+i];
    const hist = p.phHist.slice(); hist.push({ t: Date.now(), k: h.k, prev: p[PHK[h.k]] || null, shown: curPhotoFile(p, h.k), next: h.prev || null, rec: 1 });
    editProduct(id, { [PHK[h.k]]: h.prev || null, phHist: hist.slice(-30) }, `Foto recuperada en ${KNAME[h.k]}`);
    await saveDraft(); toast('Foto anterior recuperada (pendiente de guardar)');
    if (!fotoDone) fotoDone = { n: 1, cats: [h.k], saved: false };
    renderFotos();
  });
}

window.__APP = { asset, openBook, addFotos, applyFotos, get FOTOS() { return FOTOS; }, commitVersion, matchPhotoName, get S() { return S; }, get D() { return D; }, get LOG() { return LOG; }, BASE: () => BASE, addProduct, editProduct, removeFrom, addWithChecks, findDups, diffState, checks, confirmDraft, restore, undo, asset, renumber, prodsOf, handleFiles, applyStage, get STAGE() { return STAGE; }, saveDraft, buildIndex, placeIndex, VERS: () => VERS };
init().catch(e => { console.error(e); $('#verLine').textContent = 'Error al cargar: ' + e.message; });
})();

/* Nathsiv · Gestor de catálogos — motor de maquetación y generación de PDF
   Reproduce el diseño de los catálogos originales a partir de la base maestra.
   Funciona en navegador (window.PDFLib) y en Node (require('pdf-lib')). */
(function (root) {
  'use strict';
  const PL = root.PDFLib || (typeof require !== 'undefined' ? require('pdf-lib') : null);
  const { PDFDocument, StandardFonts, rgb, PDFName, PDFString, PDFNumber } = PL;

  const PW = 595.2756, PH = 841.8898;
  const C_ = {
    navy: rgb(12 / 255, 36 / 255, 84 / 255), yellowTxt: rgb(1, 1, 0), orange: rgb(0.851, 0.373, 0.02),
    white: rgb(1, 1, 1), black: rgb(0, 0, 0), price: rgb(0x2f / 255, 0x54 / 255, 0x96 / 255),
    red: rgb(0xee / 255, 0, 0), hl: rgb(1, 1, 0), green: rgb(0.01, 0.98, 0.02), gold: rgb(210 / 255, 170 / 255, 58 / 255),
    goldTxt: rgb(23 / 255, 41 / 255, 89 / 255), dot: rgb(25 / 255, 175 / 255, 100 / 255), border: rgb(0.75, 0.75, 0.75),
    band: rgb(0.8, 0.8, 0.8), sep: rgb(0.935, 0.935, 0.935), foot: rgb(0.4, 0.4, 0.4), nOrange: rgb(0.94, 0.45, 0.05),
    idxNavy: rgb(0x17 / 255, 0x29 / 255, 0x61 / 255), idxOrange: rgb(0xd9 / 255, 0x59 / 255, 0), grey: rgb(0.4, 0.4, 0.4)
  };
  const intRGB = c => rgb(((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255);

  /* ---------- geometría de plantillas ---------- */
  const G_FULL = { w: 569.5, cols: [0, 148.3, 274.3, 425.3, 508.8, 568.2] };
  const G_HALF = { w: 270, cols: [0, 64, 137, 207, 249, 269] };
  const TOP = 19.45, HEAD_H = 25.05, MID_PRE = 2.15, MID_POST = 24.35, GAP = 3.5, BOTTOM = 814;
  const N_TOP = 39.75, N_BOTTOM = 797, N_H = 171, N_V = [7.5, 205.2, 315.8, 447.8, 535.8, 594];
  const HALF_X2 = 298.2;

  /* ---------- utilidades de texto ---------- */
  function cleanTxt(font, s) {
    s = String(s == null ? '' : s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/\u2013|\u2014/g, '-').replace(/\t/g, ' ');
    let out = '';
    const set = font._nsSet || (font._nsSet = new Set(font.getCharacterSet()));
    for (const ch of s) out += set.has(ch.codePointAt(0)) ? ch : (ch === '€' ? 'EUR' : '?');
    return out;
  }
  function wrapLines(font, size, text, maxW) {
    const out = [];
    for (const para of String(text || '').split(/\n/)) {
      const words = para.trim().split(/\s+/).filter(Boolean);
      let line = '';
      for (const w of words) {
        const t = line ? line + ' ' + w : w;
        if (font.widthOfTextAtSize(cleanTxt(font, t), size) <= maxW || !line) line = t; else { out.push(line); line = w; }
      }
      if (line) out.push(line);
    }
    return out;
  }

  /* ---------- altura automática de una fila ---------- */
  function descLines(p) { return (p.desc || []).filter(d => d.t && d.t.trim()); }
  function autoHeight(p, F) {
    if (p.tpl === 'half') {
      const n = Math.max(descLines(p).length, 1);
      return Math.max(72, 20 + n * 10.1 + 12);
    }
    const n = descLines(p).length, nc = (p.codes || []).length;
    const need = Math.max(28 + n * 16.08 + 14, nc > 1 ? 24 + nc * 15 + 45 : 0, (p.prices || []).length * 26 + 40);
    return Math.max(116, Math.ceil(need));
  }
  function rowH(p, F) { return (p.L && !p.dirty) ? p.L.h : (p.autoH || autoHeight(p, F)); }

  /* ---------- paginación ---------- */
  // plan original: lista de páginas {t:'s'|'idx'|'r', it:[{n,x,y}|{h,y}]}
  // Devuelve páginas nuevas reutilizando exactamente las originales que no cambian.
  function paginate(key, db, prods) {
    const plan = db.plans[key];
    const member = p => (key === 'C' ? p.inC : key === 'G' ? p.inG : p.inN);
    const byN = new Map(); prods.forEach(p => { if (/^p\d+$/.test(p.id)) byN.set(+p.id.slice(1), p); });
    const staticNums = new Set();
    plan.forEach(pg => (pg.nums || []).forEach(n => staticNums.add(n)));
    // orden propio del catálogo: el original para lo existente; lo nuevo tras su predecesor en el orden maestro
    const origOrder = [];
    plan.forEach(pg => { if (pg.t === 'r') pg.it.forEach(it => { if (it.n != null) origOrder.push(it.n); }); });
    const origPos = new Map(origOrder.map((n, i) => [n, i]));
    const onum = p => (/^p\d+$/.test(p.id) ? +p.id.slice(1) : -1);
    const okMember = p => member(p) && !(staticNums.has(onum(p)) && !origPos.has(onum(p)));
    const seq = origOrder.map(n => byN.get(n)).filter(p => p && okMember(p) && !p.moved);
    const seqSet = new Set(seq.map(p => p.id));
    prods.forEach((p, mi) => {
      if (!okMember(p) || seqSet.has(p.id)) return;
      let at = -1;
      for (let j = mi - 1; j >= 0; j--) { const q = prods[j]; if (seqSet.has(q.id)) { at = seq.indexOf(q) + 1; break; } }
      if (at < 0) { for (let j = mi + 1; j < prods.length; j++) { const q = prods[j]; if (seqSet.has(q.id)) { at = seq.indexOf(q); break; } } }
      if (at < 0) at = seq.length;
      seq.splice(at, 0, p); seqSet.add(p.id);
    });
    const inSeq = new Set(seq.map(p => p.id));
    // páginas de filas originales
    const pages = []; // {orig, items:[ids], kind}
    const homeOf = new Map();
    plan.forEach((pg, i) => {
      if (pg.t === 'r') {
        const ids = pg.it.filter(it => it.n != null).map(it => { const p = byN.get(it.n); return p ? p.id : 'x' + it.n; });
        const rec = { kind: 'r', orig: i, origIds: ids.slice(), ids: [] };
        pages.push(rec);
        ids.forEach(id => homeOf.set(id, rec));
      } else pages.push({ kind: pg.t, orig: i, f: pg.f, foot: pg.foot });
    });
    const byId = new Map(); prods.forEach(p => byId.set(p.id, p));
    // asignar productos a su página "hogar" (nuevos → junto a su predecesor)
    let last = null;
    const firstRows = pages.find(p => p.kind === 'r');
    seq.forEach((p, k) => {
      let home = p.moved ? null : homeOf.get(p.id);
      if (!home) {
        // buscar vecino más cercano anterior con hogar, si no posterior
        if (k > 0) home = seq[k - 1]._home;
        if (!home) for (let j = k + 1; j < seq.length && !home; j++) home = homeOf.get(seq[j].id);
        if (!home) home = firstRows;
      }
      p._home = home; home.ids.push(p.id);
    });
    // categoría de cada página de filas (para no mezclar al reflujo)
    const catOf = rec => { const id = rec.ids[0] || rec.origIds.find(i => byId.get(i)); const p = id && byId.get(id); return p ? p.cat : null; };
    const R = pages.filter(p => p.kind === 'r');
    R.forEach(r => { r.cat = catOf(r); });
    const geom = key === 'N' ? 'N' : 'CG';
    const fits = ids => measure(ids.map(i => byId.get(i)), geom, key).fit;
    const changed = r => r.ids.length !== r.origIds.length || r.ids.some((id, i) => id !== r.origIds[i] || (byId.get(id) && (byId.get(id).dirty || (key === 'N' && byId.get(id).ndirty))));
    // flujo
    for (let i = 0; i < R.length; i++) {
      const r = R[i];
      r.touched = r.touched || changed(r);
      if (!r.touched) continue;
      // desbordamiento → pasar cola a la página siguiente de la misma categoría
      while (r.ids.length > 1 && !fits(r.ids)) {
        let nx = R[i + 1];
        if (!nx || nx.cat !== r.cat) { nx = { kind: 'r', orig: null, origIds: [], ids: [], cat: r.cat, touched: true, newAfter: r }; R.splice(i + 1, 0, nx); pages.splice(pages.indexOf(r) + 1, 0, nx); }
        // mover también la pareja de media fila
        nx.ids.unshift(r.ids.pop()); nx.touched = true;
      }
      // hueco → traer filas de la página siguiente (misma categoría)
      let nx = R[i + 1];
      while (nx && nx.cat === r.cat && nx.ids.length && fits(r.ids.concat([nx.ids[0]]))) {
        r.ids.push(nx.ids.shift()); nx.touched = true;
      }
    }
    // construir salida
    const out = [];
    for (const pg of pages) {
      if (pg.kind === 'r') {
        if (!pg.ids.length) continue;
        const orig = pg.orig != null ? plan[pg.orig] : null;
        if (!pg.touched && orig) out.push({ kind: 'r', exact: true, items: orig.it.map(it => it.n != null ? Object.assign({}, it, { p: byN.get(it.n) }) : Object.assign({}, it)) });
        else out.push(Object.assign({ kind: 'r', exact: false }, layoutPage(pg.ids.map(i => byId.get(i)), geom, key)));
      } else out.push({ kind: pg.kind, f: pg.f, foot: pg.foot, orig: pg.orig });
    }
    return out;
  }

  // agrupa medias filas en parejas
  function slots(list) {
    const s = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.tpl === 'half') {
        const q = list[i + 1];
        if (q && q.tpl === 'half' && q.sec === p.sec) { s.push([p, q]); i++; } else s.push([p]);
      } else s.push([p]);
    }
    return s;
  }
  function measure(list, geom, key) {
    if (geom === 'N') {
      let y = N_TOP;
      for (const p of list) y += nPitch(p);
      return { fit: y <= N_BOTTOM + 0.5, y };
    }
    let y = TOP, sec = null;
    for (const s of slots(list)) {
      const p = s[0];
      if (p.sec !== sec) { y += (sec === null ? HEAD_H : MID_PRE + MID_POST); sec = p.sec; }
      const h = Math.max(...s.map(rowH));
      y += h + GAP;
    }
    return { fit: y - GAP <= BOTTOM + 0.5, y };
  }
  function nPitch(p) { return (p.NL && !p.dirty && !p.ndirty) ? p.NL.h - 2 : N_H; }
  function layoutPage(list, geom, key) {
    if (geom === 'N') {
      let y = N_TOP; const items = [];
      for (const p of list) { items.push({ n: p.n, y: y, p }); y += nPitch(p); }
      return { items };
    }
    const items = []; let y = TOP, sec = null;
    for (const s of slots(list)) {
      const p = s[0];
      if (p.sec !== sec) {
        if (sec === null) { items.push({ h: p.sec, y: y }); y += HEAD_H; }
        else { y += MID_PRE; items.push({ h: p.sec, y: y }); y += MID_POST; }
        sec = p.sec;
      }
      const h = Math.max(...s.map(rowH));
      s.forEach((q, k) => items.push({ n: q.n, x: q.tpl === 'half' ? (k ? HALF_X2 : 13) : 13, y: y, p: q, hh: h }));
      y += h + GAP;
    }
    return { items };
  }

  /* ---------- dibujo ---------- */
  function rr(page, x, y, w, h, r, opt) {
    // rectángulo redondeado (coordenadas arriba-izquierda)
    const p = `M ${r} 0 H ${w - r} A ${r} ${r} 0 0 1 ${w} ${r} V ${h - r} A ${r} ${r} 0 0 1 ${w - r} ${h} H ${r} A ${r} ${r} 0 0 1 0 ${h - r} V ${r} A ${r} ${r} 0 0 1 ${r} 0 Z`;
    page.drawSvgPath(p, Object.assign({ x: x, y: PH - y }, opt));
  }
  function rect(page, x, y, w, h, color, extra) { page.drawRectangle(Object.assign({ x: x, y: PH - y - h, width: w, height: h, color: color, borderWidth: 0 }, extra || {})); }
  function line(page, x1, y1, x2, y2, w, color) { page.drawLine({ start: { x: x1, y: PH - y1 }, end: { x: x2, y: PH - y2 }, thickness: w, color: color }); }
  function text(page, F, s, x, yb, size, font, color, opacity) {
    s = cleanTxt(font, s); if (!s) return;
    const o = { x: x, y: PH - yb, size: size, font: font, color: color };
    if (opacity != null) o.opacity = opacity;
    page.drawText(s, o);
  }
  function textC(page, F, s, cx, yb, size, font, color, maxW) {
    s = cleanTxt(font, s); if (!s) return 0;
    let w = font.widthOfTextAtSize(s, size);
    if (maxW && w > maxW) { size = size * maxW / w; w = maxW; }
    text(page, F, s, cx - w / 2, yb, size, font, color); return w;
  }
  async function img(ctx, file, kind) {
    if (!file) return null;
    const k = kind + '/' + file;
    if (ctx.imgs.has(k)) return ctx.imgs.get(k);
    const pr = (async () => {
      const bytes = await ctx.asset(k);
      if (!bytes) return null;
      const b = bytes instanceof Uint8Array ? new Uint8Array(bytes) : new Uint8Array(bytes);
      const isPng = b[0] === 0x89 && b[1] === 0x50;
      try { return isPng ? await ctx.doc.embedPng(b) : await ctx.doc.embedJpg(b); } catch (e) { ctx.warn.push('Imagen no válida: ' + k + ' (' + (e.message || e) + ')'); return null; }
    })();
    ctx.imgs.set(k, pr); return pr;
  }
  // foto sustituida: primero la propia del catálogo (phC / phG / phN), después la común
  function photoFor(ctx, p) { return (ctx.key && p['ph' + ctx.key]) || p.photoNew || null; }
  function logoFile(ctx, p) { if (!p.logo) return null; if (p.logo.startsWith('u/')) return p.logo; return ctx.db.logos[p.logo] ? p.logo + '.' + ctx.db.logos[p.logo] : null; }
  function fitIn(iw, ih, bx, by, bw, bh) { const s = Math.min(bw / iw, bh / ih); const w = iw * s, h = ih * s; return [bx + (bw - w) / 2, by + (bh - h) / 2, w, h]; }
  function drawImg(page, im, x, y, w, h) { page.drawImage(im, { x: x, y: PH - y - h, width: w, height: h }); }

  function header(page, F, title, y) {
    rect(page, 13.6, y, 567.3, 22, C_.navy);
    line(page, 13.6, y + 24.9, 580.9, y + 24.9, 0.8, rgb(0.85, 0.85, 0.87));
    textC(page, F, title, 297.4, y + 16.95, 14.99, F.B, C_.yellowTxt);
  }
  function badge(page, F, X, Y, n) {
    const s = String(n), w = F.B.widthOfTextAtSize(s, 13) + 10;
    rr(page, X + 4, Y + 2.5, w, 18.5, 3.33, { color: C_.orange, borderColor: C_.white, borderWidth: 0.8 });
    text(page, F, s, X + 9, Y + 16.1, 13, F.B, C_.white);
  }

  // fila de los catálogos General / General+Novedades
  async function drawRowCG(ctx, page, p, X, Y, hh) {
    const F = ctx.F, half = p.tpl === 'half', g = half ? G_HALF : G_FULL;
    const exact = p.L && !p.dirty;
    const h = hh || rowH(p);
    const x1 = X + (half ? g.w : 567.9);
    // piel vectorial: separadores de columna, bordes y banda inferior
    for (let k = 1; k < 5; k++) line(page, X + g.cols[k], Y, X + g.cols[k], Y + h - 3.3, 1.1, C_.sep);
    line(page, X + 0.6, Y - (half ? 0 : 0), X + 0.6, Y + h, 1.2, C_.border);
    line(page, x1, Y, x1, Y + h, 1.2, C_.border);
    rect(page, X + 0.6, Y + h - 3.3, x1 - X - 0.6, 3.3, C_.band);
    if (exact) {
      const L = p.L;
      for (const b of L.yel || []) rect(page, X + b[0], Y + b[1], b[2] - b[0], b[3] - b[1], C_.hl);
      if (L.caja) {
        const ct = L.T.find(t => t.ctr && t.t.trim().startsWith('CAJA'));
        if (ct) { const w = F.B.widthOfTextAtSize(cleanTxt(F.B, ct.t.trim()), ct.s); const cxx = X + ct.x + ct.w / 2; rect(page, cxx - w / 2 - 0.6, Y + L.caja[1], w + 1.2, L.caja[3] - L.caja[1], C_.green); }
        else rect(page, X + L.caja[0], Y + L.caja[1], L.caja[2] - L.caja[0], L.caja[3] - L.caja[1], C_.green);
      }
      if (p.nov) novedadBox(page, F, X, Y, p, L);
      if (L.dot) page.drawCircle({ x: X + L.dot[0], y: PH - Y - L.dot[1], size: L.dot[2], color: C_.dot });
      // foto
      const pf = photoFor(ctx, p);
      const ph = await img(ctx, pf || p.photo, 'photos');
      if (ph) {
        if (pf || !L.ph) { const cw = (half ? g.cols[1] : g.cols[1]) - 3; const f = fitIn(ph.width, ph.height, X + 3, Y + 3, cw - 2, h - 9); drawImg(page, ph, ...f); }
        else drawImg(page, ph, X + L.ph[0], Y + L.ph[1], L.ph[2], L.ph[3]);
      }
      const lg = await img(ctx, logoFile(ctx, p), 'logos');
      if (lg && L.logo) drawImg(page, lg, X + L.logo[0], Y + L.logo[1], L.logo[2], L.logo[3]);
      for (const t of L.T) {
        const font = t.f === 'B' ? F.B : F.R;
        if (t.inv) { text(page, F, t.t, X + t.x, Y + t.y, t.s, font, C_.black, 0); continue; }
        if (t.t.trim() === 'NOVEDAD') { text(page, F, t.t, X + t.x, Y + t.y, t.s, font, C_.goldTxt); continue; }
        if (t.ctr) { const w = font.widthOfTextAtSize(cleanTxt(font, t.t), t.s); const cxx = X + t.x + t.w / 2; text(page, F, t.t, cxx - w / 2, Y + t.y, t.s, font, intRGB(t.c)); continue; }
        text(page, F, t.t, X + t.x, Y + t.y, t.s, font, intRGB(t.c));
      }
    } else await drawAutoCG(ctx, page, p, X, Y, h, g, half);
    badge(page, F, X, Y, p.n);
  }
  function novedadBox(page, F, X, Y, p, L) {
    const t = L && L.T.find(t => t.t.trim() === 'NOVEDAD');
    let cx, yb, s = 11.5;
    if (t) { cx = X + t.x + t.w / 2; yb = Y + t.y; s = t.s; }
    else { cx = X + 211.4; yb = Y + (L ? L.h : 116) - 11.7; }
    const k = s / 11.5;
    rr(page, cx - 45.6 * k, yb - 13.2 * k, 91.2 * k, 19.2 * k, 4 * k, { color: C_.gold });
    return { cx, yb, s };
  }
  async function drawAutoCG(ctx, page, p, X, Y, h, g, half) {
    const F = ctx.F, c = g.cols;
    const S = half ? { code: 11.75, desc: 8.41, dsp: 10.12, ean: 8.4, caja: 8.4, price: 13.2, psp: 15 } : { code: 14, desc: 13.9, dsp: 16.08, ean: 13.9, caja: 13.9, price: 22.4, psp: 26 };
    const cx = k => X + (c[k] + c[k + 1]) / 2;
    // foto
    const ph = await img(ctx, photoFor(ctx, p) || p.photo, 'photos');
    if (ph) { const f = fitIn(ph.width, ph.height, X + 3, Y + 3, c[1] - 6, h - 9); drawImg(page, ph, ...f); }
    // códigos
    const codes = (p.codes || []).filter(x => x.t);
    let yy = Y + (half ? 13 : 15.8);
    const csp = half ? 12.9 : (codes.length > 2 ? 13 : 16);
    const cs = half ? S.code : (codes.length > 2 ? 11.5 : S.code);
    for (const cd of codes) { textC(page, F, cd.t, cx(1), yy, cs, F.B, cd.r ? C_.red : C_.black, c[2] - c[1] - 6); yy += csp; }
    // logo
    const lg = await img(ctx, logoFile(ctx, p), 'logos');
    const nov = p.nov && !half;
    if (lg) {
      const top = Math.max(yy - 6, Y + h * 0.36), bot = nov ? Y + h - 30 : Y + h - 12;
      const bw = half ? 64 : 119, bh = Math.min(half ? 26 : 35, Math.max(bot - top, 14));
      const f = fitIn(lg.width, lg.height, cx(1) - bw / 2, top + (bot - top - bh) / 2, bw, bh); drawImg(page, lg, ...f);
    }
    if (!lg && p.bt && p.bt.length) {
      let yb = Y + Math.max(yy + 14, h * 0.55);
      for (const t of p.bt) { textC(page, F, t.t, cx(1), yb, half ? 10 : 14, F.B, t.r ? C_.red : C_.black, c[2] - c[1] - 6); yb += half ? 12 : 17; }
    }
    if (p.dot && !half) page.drawCircle({ x: cx(1), y: PH - (Y + h - (nov ? 34 : 9)), size: 4.8, color: C_.dot });
    if (nov) { const b = novedadBox(page, F, X, Y, p, { h: h, T: [] }); textC(page, F, 'NOVEDAD', b.cx, b.yb, 11.5, F.B, C_.goldTxt); }
    // descripción (centrada vertical)
    const dl = descLines(p);
    let y0 = Y + h / 2 - dl.length * S.dsp / 2 + S.desc * 0.79;
    for (const d of dl) {
      const s = cleanTxt(F.R, d.t), mw = c[3] - c[2] - 6; let sz = S.desc, w = F.R.widthOfTextAtSize(s, sz);
      if (w > mw) { sz = sz * mw / w; w = mw; }
      if (d.h) rect(page, cx(2) - w / 2 - 0.5, y0 - S.desc * 0.78, w + 1, S.desc * 1.02, C_.hl);
      text(page, F, s, cx(2) - w / 2, y0, sz, F.R, d.r ? C_.red : C_.black);
      y0 += S.dsp;
    }
    // referencia (EAN) y caja
    let ye = Y + Math.max(h * 0.367, half ? 14 : 24);
    for (const e of (p.ean || []).filter(Boolean)) { textC(page, F, e, cx(3), ye, S.ean, F.R, C_.black, c[4] - c[3] - 5); ye += half ? 9.5 : 15.5; }
    if (p.caja) {
      const s = cleanTxt(F.B, p.caja), w = F.B.widthOfTextAtSize(s, S.caja), yb = Y + h * 0.725;
      rect(page, cx(3) - w / 2 - 0.6, yb - S.caja * 0.86, w + 1.2, S.caja * 1.08, C_.green);
      text(page, F, s, cx(3) - w / 2, yb, S.caja, F.B, C_.black);
    }
    // precios
    const pr = (p.prices || []).filter(Boolean);
    let yp = Y + h / 2 + S.price * 0.36 - (pr.length - 1) * S.psp / 2;
    for (const v of pr) { textC(page, F, v, cx(4) + (half ? 0 : 0.5), yp, pr.length > 2 && !half ? 16 : S.price, F.B, C_.price, c[5] - c[4] - 4); yp += pr.length > 2 && !half ? 19 : S.psp; }
    // texto invisible para búsquedas (alias)
    if (p.alias) text(page, F, p.alias, X + 3, Y + 5, 3, F.R, C_.black, 0);
  }

  // fila de Novedades
  async function drawRowN(ctx, page, p, Y) {
    const F = ctx.F;
    const skin = p.NL && !p.dirty && !p.ndirty;
    if (skin) {
      const NL = p.NL, h = NL.h;
      const sk = await img(ctx, NL.skin, 'nskin');
      if (sk) drawImg(page, sk, 0, Y, PW, h);
      const pfN = photoFor(ctx, p);
      if (pfN) {
        rect(page, 8.25, Y + 2.5, 195.5, h - 5, C_.white);
        const ph = await img(ctx, pfN, 'photos');
        if (ph) drawImg(page, ph, ...fitIn(ph.width, ph.height, 10, Y + 4, 192, h - 8));
      } else if (NL.ov) {
        const ov = await img(ctx, NL.ov.f, 'photos');
        if (ov) { rect(page, 8.25, Y + 2.5, 195.5, h - 5, C_.white); drawImg(page, ov, NL.ov.r[0], Y + NL.ov.r[1], NL.ov.r[2], NL.ov.r[3]); }
      }
      nBadge(page, F, NL.badge[0] - 4, Y + NL.badge[1] - 0.4, p.n);
      // capa de texto invisible (búsqueda en Acrobat)
      invisibleN(page, F, p, Y, h);
      return h - 2;
    }
    const h = N_H, y = Y + 1;
    rect(page, N_V[0], y, N_V[5] - N_V[0], h, C_.white);
    line(page, N_V[0], y, N_V[5], y, 1, C_.black); line(page, N_V[0], y + h, N_V[5], y + h, 1, C_.black);
    for (const x of N_V) line(page, x, y, x, y + h, 1, C_.black);
    const cx = k => (N_V[k] + N_V[k + 1]) / 2;
    const nf = photoFor(ctx, p) || (p.NL && p.NL.ov && p.NL.ov.ppp > (p.ppp || 0) ? p.NL.ov.f : p.photo);
    const ph = await img(ctx, nf, 'photos');
    if (ph) drawImg(page, ph, ...fitIn(ph.width, ph.height, N_V[0] + 4, y + 18, N_V[1] - N_V[0] - 8, h - 22));
    let yy = y + 30;
    for (const cd of (p.codes || []).filter(c => c.t)) { textC(page, F, cd.t, cx(1), yy, 14.5, F.B, cd.r ? C_.red : C_.black, N_V[2] - N_V[1] - 6); yy += 17; }
    const lg = await img(ctx, logoFile(ctx, p), 'logos');
    if (lg) drawImg(page, lg, ...fitIn(lg.width, lg.height, cx(1) - 50, yy - 2, 100, 40));
    let yd = y + 22;
    for (const d of descLines(p)) {
      for (const ln of wrapLines(F.R, 12.6, d.t, N_V[3] - N_V[2] - 6)) {
        const s = cleanTxt(F.R, ln), w = F.R.widthOfTextAtSize(s, 12.6);
        if (d.h) rect(page, cx(2) - w / 2 - 0.5, yd - 10, w + 1, 13, C_.hl);
        text(page, F, s, cx(2) - w / 2, yd, 12.6, F.R, d.r ? C_.red : C_.black); yd += 14.6;
      }
    }
    let ye = y + 22;
    for (const e of (p.ean || []).filter(Boolean)) { textC(page, F, e, cx(3), ye, 12.6, F.R, C_.black, N_V[4] - N_V[3] - 5); ye += 14.6; }
    if (p.caja) { const s = cleanTxt(F.B, p.caja), w = F.B.widthOfTextAtSize(s, 12); rect(page, cx(3) - w / 2 - 1, y + 98 - 10.5, w + 2, 13.5, C_.green); text(page, F, s, cx(3) - w / 2, y + 98, 12, F.B, C_.black); }
    let yp = y + 30;
    for (const v of (p.prices || []).filter(Boolean)) { textC(page, F, v, cx(4), yp, 15, F.B, C_.price, N_V[5] - N_V[4] - 4); yp += 19; }
    nBadge(page, F, 10.2, y + 14.2, p.n);
    return h;
  }
  function nBadge(page, F, x, y, n) {
    rr(page, x, y, 37.8, 13.5, 2.2, { color: C_.nOrange });
    const s = 'Nº ' + n; const w = F.B.widthOfTextAtSize(s, 9);
    text(page, F, s, x + (37.8 - w) / 2, y + 9.9, 9, F.B, C_.white);
  }
  function invisibleN(page, F, p, Y, h) {
    const parts = [(p.codes || []).map(c => c.t).join(' '), descLines(p).map(d => d.t).join(' '), (p.ean || []).join(' '), p.caja || '', (p.prices || []).join(' ')];
    let yy = Y + 30;
    for (const s of parts) { if (s) text(page, F, s, 210, yy, 8, F.R, C_.black, 0); yy += 10; }
  }

  function footer(page, F, num) { const s = String(num); const w = F.R.widthOfTextAtSize(s, 8); text(page, F, s, 297.6 - w / 2, 834, 8, F.R, C_.foot); }

  /* ---------- índice y marcadores ---------- */
  function drawIndex(page, F, cats, pageRefs) {
    textC(page, F, 'INDICE', 297.6, 49.3, 24, F.B, C_.idxOrange);
    let y = 65; const links = [];
    for (const c of cats) {
      text(page, F, c.t, 60, y + 14.3, 14, F.B, C_.idxNavy);
      const s = String(c.pg), w = F.B.widthOfTextAtSize(s, 14);
      text(page, F, s, 535 - w, y + 14.3, 14, F.B, C_.idxNavy);
      line(page, 60, y + 22, 535, y + 22, 0.6, rgb(0.88, 0.88, 0.9));
      links.push({ y: y, pg: c.pg });
      y += 34;
    }
    text(page, F, 'Pulsa una seccion para ir directamente. Las categorias estan en los marcadores del PDF.', 60, y + 7.3, 9, F.R, C_.grey);
    return links;
  }
  function addLink(doc, page, x0, y0, x1, y1, target) {
    const ctx = doc.context;
    const annot = ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [x0, PH - y1, x1, PH - y0], Border: [0, 0, 0], Dest: [target.ref, 'Fit'] });
    const ref = ctx.register(annot);
    let annots = page.node.lookup(PDFName.of('Annots'));
    if (!annots) { annots = ctx.obj([]); page.node.set(PDFName.of('Annots'), annots); }
    annots.push(ref);
  }
  function addOutline(doc, tree) {
    // tree: [{t, page, kids:[{t,page}]}]
    const ctx = doc.context;
    const rootRef = ctx.nextRef();
    const build = (items, parentRef) => {
      const refs = items.map(() => ctx.nextRef());
      let total = 0;
      items.forEach((it, i) => {
        const d = { Title: PDFString.of(it.t), Parent: parentRef, Dest: [it.page.ref, PDFName.of('Fit')] };
        if (i > 0) d.Prev = refs[i - 1];
        if (i < items.length - 1) d.Next = refs[i + 1];
        if (it.kids && it.kids.length) { const r = build(it.kids, refs[i]); d.First = r.first; d.Last = r.last; d.Count = -r.count; total += 0; }
        ctx.assign(refs[i], ctx.obj(d)); total += 1;
      });
      return { first: refs[0], last: refs[refs.length - 1], count: total };
    };
    if (!tree.length) return;
    const r = build(tree, rootRef);
    ctx.assign(rootRef, ctx.obj({ Type: 'Outlines', First: r.first, Last: r.last, Count: r.count }));
    doc.catalog.set(PDFName.of('Outlines'), rootRef);
    doc.catalog.set(PDFName.of('PageMode'), PDFName.of('UseOutlines'));
  }

  /* ---------- generación completa ---------- */
  async function build(key, db, prods, asset, opts) {
    opts = opts || {};
    const layout = opts.layout || paginate(key, db, prods);
    const doc = await PDFDocument.create();
    const F = { R: await doc.embedFont(StandardFonts.Helvetica), B: await doc.embedFont(StandardFonts.HelveticaBold) };
    const ctx = { doc, F, db, asset, imgs: new Map(), warn: [], key };
    const staticCache = new Map();
    let idxPage = null;
    const outline = []; let curCat = null; const secSeen = new Set();
    const catFirstPage = new Map();
    // categorías y secciones (para el índice y los marcadores)
    const cats = [];
    if (key !== 'N') {
      layout.forEach((L, i) => {
        if (L.kind === 's' && cats.length) { const sec = db.plans[key][L.orig] ? db.plans[key][L.orig].sec : null; if (sec) cats[cats.length - 1].kids.push({ t: sec, pi: i }); return; }
        if (L.kind !== 'r') return;
        const items = L.items.slice().sort((a, b) => a.y - b.y);
        for (let j = 0; j < items.length; j++) {
          const it = items[j];
          const rowP = it.p || (items.slice(j + 1).find(x => x.p) || {}).p;
          if (rowP && rowP.cat && rowP.cat !== curCat) {
            curCat = rowP.cat;
            let ci = i; if (i > 0 && layout[i - 1].kind === 's') ci = i - 1;
            cats.push({ t: curCat, pi: ci, pg: ci + 1, kids: [] });
          }
          if (it.h != null && cats.length) {
            const c = cats[cats.length - 1]; const k = c.t + '|' + it.h;
            if (!secSeen.has(k)) { secSeen.add(k); c.kids.push({ t: it.h, pi: i }); }
          }
        }
      });
    }
    let idxLinks = null;
    let pnum = 0;
    for (let i = 0; i < layout.length; i++) {
      const L = layout[i]; pnum++;
      if (opts.only && !opts.only.has(i)) continue;
      if (opts.progress) opts.progress(i + 1, layout.length);
      if (L.kind === 's') {
        let src = staticCache.get(L.f);
        if (!src) { const b = await asset('static/' + L.f); src = await PDFDocument.load(new Uint8Array(b)); staticCache.set(L.f, src); }
        const [pg] = await doc.copyPages(src, [0]); doc.addPage(pg);
        if (L.foot) footer(pg, F, pnum);
        L.page = pg; L.sec = db.plans[key][L.orig] ? db.plans[key][L.orig].sec : null;
        continue;
      }
      const page = doc.addPage([PW, PH]); L.page = page;
      if (L.kind === 'idx') { idxPage = page; footer(page, F, pnum); if (key !== 'N') idxLinks = drawIndex(page, F, cats, null); continue; }
      if (key === 'N') {
        for (const it of L.items) { if (it.p) await drawRowN(ctx, page, it.p, it.y); }
        continue;
      }
      for (const it of L.items) {
        if (it.h != null) { header(page, F, it.h, it.y); continue; }
        if (!it.p) continue;
        await drawRowCG(ctx, page, it.p, it.x, it.y, it.hh);
      }
      footer(page, F, pnum);
    }
    // marcadores y enlaces del índice (solo en el PDF completo)
    if (key !== 'N' && !opts.only) {
      const P = i => layout[i].page;
      if (idxPage) { const links = idxLinks || []; links.forEach((l, k) => addLink(doc, idxPage, 55, l.y - 2, 540, l.y + 22, P(cats[k].pi))); }
      const tree = [];
      if (idxPage) tree.push({ t: 'INDICE', page: idxPage });
      cats.forEach(c => tree.push({ t: c.t, page: P(c.pi), kids: c.kids.map(x => ({ t: x.t, page: P(x.pi) })) }));
      addOutline(doc, tree);
    }
    doc.setTitle(opts.title || db.names[key]); doc.setAuthor('Nathsiv Trade S.L.'); doc.setCreator('Nathsiv · Gestor de catálogos'); doc.setProducer('Nathsiv · Gestor de catálogos');
    const bytes = await doc.save({ useObjectStreams: true, addDefaultPage: false });
    return { bytes, pages: layout.length, warn: ctx.warn, layout };
  }

  /* ---------- resumen de páginas por producto (para la revisión) ---------- */
  function pagesOf(key, db, prods) {
    const layout = paginate(key, db, prods); const m = new Map();
    layout.forEach((L, i) => (L.items || []).forEach(it => { if (it.p) m.set(it.p.id, i + 1); }));
    return { map: m, count: layout.length, changed: layout.filter(L => L.kind === 'r' && !L.exact).length };
  }

  const API = { build, paginate, pagesOf, autoHeight, rowH, layoutPage, measure, PW, PH };
  if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.NSEngine = API;
})(typeof window !== 'undefined' ? window : globalThis);

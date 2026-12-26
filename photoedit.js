/* Nathsiv · Gestor de catálogos — preparación y edición de fotos.
   NSPhoto.prep(file)  → deja la foto lista para el catálogo sin perder calidad:
     · JPEG RGB sin giro EXIF y PNG: se guardan tal cual (los mismos bytes del original).
     · HEIC/WebP, JPEG CMYK o con giro EXIF: se decodifican con el navegador y se guardan a la
       resolución original (máx. 16 Mpx, el límite de Safari en iPad; por encima la imagen salía en negro).
   NSPhoto.edit(blob)  → editor a pantalla completa: recortar, ampliar, girar y encuadrar. Devuelve
     la foto nueva (a resolución original del recorte) o la misma si no se ha tocado nada. */
(function () {
  'use strict';
  const MAXPX = 16e6, MAXOUT = 12e6;
  const free = c => { try { if (c) { c.width = 0; c.height = 0; } } catch (e) { } };  // Safari (iPad) no libera la memoria de los lienzos por sí solo
  function jpegInfo(b) {
    if (!(b[0] === 0xFF && b[1] === 0xD8)) return null;
    let i = 2, orient = 1, comps = 3;
    while (i + 4 < b.length) {
      if (b[i] !== 0xFF) { i++; continue; }
      const m = b[i + 1], len = (b[i + 2] << 8) | b[i + 3];
      if (m === 0xE1 && b[i + 4] === 0x45 && b[i + 5] === 0x78 && b[i + 6] === 0x69 && b[i + 7] === 0x66) {
        const t = i + 10, le = b[t] === 0x49; const r16 = o => le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]; const r32 = o => le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0 : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
        try { const ifd = t + r32(t + 4), n = r16(ifd); for (let k = 0; k < n; k++) { const e = ifd + 2 + k * 12; if (r16(e) === 0x0112) orient = r16(e + 8); } } catch (e) { }
      }
      if (m >= 0xC0 && m <= 0xCF && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) { comps = b[i + 9]; break; }
      if (m === 0xDA) break;
      i += 2 + len;
    }
    return { orient, comps };
  }
  function pngSize(b) { if (b[0] !== 0x89 || b[1] !== 0x50) return null; const v = new DataView(b.buffer, b.byteOffset); return { w: v.getUint32(16), h: v.getUint32(20) }; }
  async function decode(blob) {
    const url = URL.createObjectURL(blob); const im = new Image(); im.decoding = 'async'; im.src = url;
    try { await im.decode(); } catch (e) { URL.revokeObjectURL(url); throw new Error('El navegador no puede abrir esta imagen'); }
    im._url = url; return im;
  }
  function toCanvas(im, w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, w, h); return c;
  }
  const blobOf = (c, type, q) => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('No se pudo guardar la imagen')), type, q));
  async function prep(file) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const j = jpegInfo(bytes);
    if (j && j.comps !== 4 && (j.orient || 1) === 1) { const im = await decode(new Blob([bytes], { type: 'image/jpeg' })); const r = { bytes, type: 'image/jpeg', w: im.naturalWidth, h: im.naturalHeight, kept: true }; URL.revokeObjectURL(im._url); return r; }
    const ps = pngSize(bytes);
    if (ps && ps.w * ps.h <= MAXPX * 2) return { bytes, type: 'image/png', w: ps.w, h: ps.h, kept: true };
    const im = await decode(new Blob([bytes], { type: file.type || (j ? 'image/jpeg' : '') }));
    let w = im.naturalWidth, h = im.naturalHeight; const s = Math.min(1, Math.sqrt(MAXPX / (w * h))); w = Math.round(w * s); h = Math.round(h * s);
    const cv = toCanvas(im, w, h); const b = await blobOf(cv, 'image/jpeg', 0.95); free(cv); URL.revokeObjectURL(im._url);
    const why = j ? (j.comps === 4 ? 'JPEG en CMYK convertido a RGB' : 'foto girada según la cámara') : 'formato ' + ((file.type || file.name.split('.').pop() || '').replace('image/', '').toUpperCase() || 'no estándar') + ' convertido a JPEG';
    return { bytes: new Uint8Array(await b.arrayBuffer()), type: 'image/jpeg', w, h, kept: false, why: why + (s < 1 ? ' (reducida a 16 Mpx por el límite del iPad)' : '') };
  }

  /* ---------------- editor ---------------- */
  const ASPECTS = [['Libre', 0], ['Celda del catálogo', 123 / 109], ['Cuadrado', 1], ['Original', -1]];
  function edit(blob, opts) {
    opts = opts || {};
    return new Promise(async (resolve) => {
      let im; try { im = await decode(blob); } catch (e) { (window.toast || alert)(e.message); return resolve(null); }
      const W0 = im.naturalWidth, H0 = im.naturalHeight;
      // copia ligera para mover con fluidez; el recorte final se hace con el original
      const ds = Math.min(1, 2400 / Math.max(W0, H0), Math.sqrt(6e6 / (W0 * H0)));
      const view = toCanvas(im, Math.round(W0 * ds), Math.round(H0 * ds));
      const ov = document.createElement('div'); ov.className = 'pe';
      ov.innerHTML = `<div class="pe-top"><button class="btn ghost" data-x>Cancelar</button><b>Editar foto</b><span class="pe-info" data-info></span><button class="btn bronze" data-ok>Aplicar</button></div>
        <div class="pe-stage" data-stage><canvas></canvas></div>
        <div class="pe-bar">
          <div class="pe-row"><button class="btn sm" data-rl title="Girar a la izquierda">⟲ 90°</button><button class="btn sm" data-rr title="Girar a la derecha">⟳ 90°</button>
            <label class="pe-sl">Enderezar <input type="range" min="-45" max="45" step="0.5" value="0" data-fine><span data-fv>0°</span></label>
            <label class="pe-sl">Zoom <input type="range" min="0" max="100" step="0.5" value="0" data-zoom></label></div>
          <div class="pe-row">${ASPECTS.map(([t], i) => `<button class="chip${i === 0 ? ' on' : ''}" data-asp="${i}">${t}</button>`).join('')}<span style="flex:1"></span><button class="btn sm ghost" data-reset>Restablecer</button></div>
          <div class="pe-hint">Arrastra la foto para encuadrarla · pellizca o usa la rueda para ampliar · arrastra las esquinas del marco para recortar</div>
        </div>`;
      document.body.appendChild(ov); document.body.style.overflow = 'hidden';
      const stage = ov.querySelector('[data-stage]'), cv = stage.querySelector('canvas'), ctx = cv.getContext('2d');
      let SW = 0, SH = 0, dpr = 1;
      const st = { rot: 0, fine: 0, s: 1, tx: 0, ty: 0, crop: null, asp: 0, base: 1, touched: false };
      const ang = () => (st.rot + st.fine) * Math.PI / 180;
      function bboxScale() { const a = ang(), c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a)); return { w: W0 * c + H0 * s, h: W0 * s + H0 * c }; }
      function layout() {
        const r = stage.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); SW = r.width; SH = r.height;
        cv.width = Math.round(SW * dpr); cv.height = Math.round(SH * dpr); cv.style.width = SW + 'px'; cv.style.height = SH + 'px';
      }
      function fit() {
        const bb = bboxScale(), pad = 28; st.base = Math.min((SW - pad * 2) / bb.w, (SH - pad * 2) / bb.h); st.s = st.base; st.tx = SW / 2; st.ty = SH / 2;
        const w = bb.w * st.s, h = bb.h * st.s; st.crop = { x: SW / 2 - w / 2, y: SH / 2 - h / 2, w, h }; applyAspect(); syncZoom();
      }
      function applyAspect() {
        let a = ASPECTS[st.asp][1]; if (a === -1) a = W0 / H0; if (!a) return;
        const c = st.crop, cx = c.x + c.w / 2, cy = c.y + c.h / 2; let w = c.w, h = c.h;
        if (w / h > a) w = h * a; else h = w / a; st.crop = { x: cx - w / 2, y: cy - h / 2, w, h };
      }
      function syncZoom() { const z = ov.querySelector('[data-zoom]'); z.value = Math.max(0, Math.min(100, Math.log(st.s / st.base) / Math.log(8) * 100)); }
      function outSize() { const c = st.crop; let w = c.w / st.s, h = c.h / st.s; const k = Math.min(1, Math.sqrt(MAXOUT / (w * h))); return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) }; }
      function draw() {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.fillStyle = '#1c1a17'; ctx.fillRect(0, 0, SW, SH);
        ctx.save(); ctx.translate(st.tx, st.ty); ctx.rotate(ang()); ctx.scale(st.s / ds, st.s / ds); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(view, -view.width / 2, -view.height / 2); ctx.restore();
        const c = st.crop; ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.beginPath(); ctx.rect(0, 0, SW, SH); ctx.rect(c.x, c.y + c.h, c.w, -c.h); ctx.fill('evenodd');
        ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = 1.5; ctx.strokeRect(c.x, c.y, c.w, c.h);
        ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 1; ctx.beginPath(); for (let i = 1; i < 3; i++) { ctx.moveTo(c.x + c.w * i / 3, c.y); ctx.lineTo(c.x + c.w * i / 3, c.y + c.h); ctx.moveTo(c.x, c.y + c.h * i / 3); ctx.lineTo(c.x + c.w, c.y + c.h * i / 3); } ctx.stroke();
        ctx.fillStyle = '#fff'; const L = 22, T = 4;
        [[c.x, c.y, 1, 1], [c.x + c.w, c.y, -1, 1], [c.x, c.y + c.h, 1, -1], [c.x + c.w, c.y + c.h, -1, -1]].forEach(([x, y, sx, sy]) => { ctx.fillRect(x - (sx < 0 ? T : 0), y - (sy < 0 ? T : 0), L * sx, T * sy); ctx.fillRect(x - (sx < 0 ? T : 0), y - (sy < 0 ? T : 0), T * sx, L * sy); });
        const o = outSize(); ov.querySelector('[data-info]').textContent = `${W0}×${H0} px → ${o.w}×${o.h} px`;
      }
      let raf = 0; const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); };
      const zoomAt = (f, x, y) => { const ns = Math.max(st.base * 0.5, Math.min(st.base * 8, st.s * f)); f = ns / st.s; st.tx = x + (st.tx - x) * f; st.ty = y + (st.ty - y) * f; st.s = ns; st.touched = true; syncZoom(); redraw(); };
      // gestos
      const P = new Map(); let mode = null, start = null;
      const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
      function hit(p) { const c = st.crop, R = 30; const cs = [['nw', c.x, c.y], ['ne', c.x + c.w, c.y], ['sw', c.x, c.y + c.h], ['se', c.x + c.w, c.y + c.h]]; for (const [k, x, y] of cs) if (Math.abs(p.x - x) < R && Math.abs(p.y - y) < R) return k; return null; }
      cv.addEventListener('pointerdown', e => {
        cv.setPointerCapture(e.pointerId); P.set(e.pointerId, pos(e));
        if (P.size === 1) { const p = pos(e), h = hit(p); mode = h ? 'crop:' + h : 'pan'; start = { p, tx: st.tx, ty: st.ty, crop: Object.assign({}, st.crop) }; }
        else if (P.size === 2) { const [a, b] = Array.from(P.values()); mode = 'pinch'; start = { d: Math.hypot(a.x - b.x, a.y - b.y), m: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, s: st.s, tx: st.tx, ty: st.ty }; }
        e.preventDefault();
      });
      cv.addEventListener('pointermove', e => {
        if (!P.has(e.pointerId)) return; P.set(e.pointerId, pos(e)); const p = pos(e);
        if (mode === 'pan') { st.tx = start.tx + p.x - start.p.x; st.ty = start.ty + p.y - start.p.y; st.touched = true; redraw(); }
        else if (mode === 'pinch' && P.size >= 2) { const [a, b] = Array.from(P.values()); const d = Math.hypot(a.x - b.x, a.y - b.y), m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const ns = Math.max(st.base * 0.5, Math.min(st.base * 8, start.s * d / start.d)), f = ns / start.s; st.s = ns; st.tx = m.x + (start.tx - start.m.x) * f; st.ty = m.y + (start.ty - start.m.y) * f; st.touched = true; syncZoom(); redraw(); }
        else if (mode && mode.startsWith('crop:')) {
          const k = mode.slice(5), c0 = start.crop; let x1 = c0.x, y1 = c0.y, x2 = c0.x + c0.w, y2 = c0.y + c0.h; const dx = p.x - start.p.x, dy = p.y - start.p.y;
          if (k.includes('w')) x1 += dx; if (k.includes('e')) x2 += dx; if (k.includes('n')) y1 += dy; if (k.includes('s')) y2 += dy;
          x1 = Math.max(4, Math.min(x1, x2 - 40)); x2 = Math.min(SW - 4, Math.max(x2, x1 + 40)); y1 = Math.max(4, Math.min(y1, y2 - 40)); y2 = Math.min(SH - 4, Math.max(y2, y1 + 40));
          let w = x2 - x1, h = y2 - y1; let a = ASPECTS[st.asp][1]; if (a === -1) a = W0 / H0;
          if (a) { if (w / h > a) w = h * a; else h = w / a; if (k.includes('w')) x1 = x2 - w; if (k.includes('n')) y1 = y2 - h; }
          st.crop = { x: x1, y: y1, w, h }; st.touched = true; redraw();
        }
      });
      const up = e => { P.delete(e.pointerId); if (P.size === 1 && mode === 'pinch') { const p = Array.from(P.values())[0]; mode = 'pan'; start = { p, tx: st.tx, ty: st.ty, crop: Object.assign({}, st.crop) }; } else if (!P.size) mode = null; };
      cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
      cv.addEventListener('wheel', e => { e.preventDefault(); const p = pos(e); zoomAt(Math.exp(-e.deltaY * 0.0022), p.x, p.y); }, { passive: false });
      // Safari: gesto de pellizco nativo (trackpad/iPad sin pointer events múltiples)
      let gs = 1; ov.addEventListener('gesturestart', e => { e.preventDefault(); gs = 1; }); ov.addEventListener('gesturechange', e => { e.preventDefault(); const r = cv.getBoundingClientRect(); if (P.size < 2) zoomAt(e.scale / gs, e.clientX - r.left, e.clientY - r.top); gs = e.scale; });
      // controles
      const rotate = d => { st.rot = (st.rot + d + 360) % 360; st.touched = true; fit(); redraw(); };
      ov.querySelector('[data-rl]').onclick = () => rotate(-90); ov.querySelector('[data-rr]').onclick = () => rotate(90);
      const fine = ov.querySelector('[data-fine]'); fine.oninput = () => { st.fine = +fine.value; ov.querySelector('[data-fv]').textContent = st.fine + '°'; st.touched = true; const bb = bboxScale(); const need = Math.max(st.crop.w / bb.w, st.crop.h / bb.h); if (st.s < need) st.s = need; redraw(); };
      ov.querySelector('[data-zoom]').oninput = e => { const ns = st.base * Math.pow(8, +e.target.value / 100); zoomAt(ns / st.s, st.crop.x + st.crop.w / 2, st.crop.y + st.crop.h / 2); };
      ov.querySelectorAll('[data-asp]').forEach(b => b.onclick = () => { ov.querySelectorAll('[data-asp]').forEach(x => x.classList.toggle('on', x === b)); st.asp = +b.dataset.asp; if (st.asp) { applyAspect(); st.touched = true; } redraw(); });
      ov.querySelector('[data-reset]').onclick = () => { st.rot = 0; st.fine = 0; fine.value = 0; ov.querySelector('[data-fv]').textContent = '0°'; st.asp = 0; ov.querySelectorAll('[data-asp]').forEach((x, i) => x.classList.toggle('on', i === 0)); st.touched = false; fit(); redraw(); };
      const close = v => { window.removeEventListener('resize', onRes); ov.remove(); document.body.style.overflow = ''; URL.revokeObjectURL(im._url); free(view); free(cv); resolve(v); };
      ov.querySelector('[data-x]').onclick = () => close(null);
      ov.querySelector('[data-ok]').onclick = async () => {
        if (!st.touched) return close({ blob, unchanged: true, original: true, w: W0, h: H0, state: null });
        const okb = ov.querySelector('[data-ok]'); okb.disabled = true; okb.textContent = 'Guardando…';
        const o = outSize(), c = st.crop, e = o.w / c.w;
        const out = document.createElement('canvas'); out.width = o.w; out.height = o.h; const x = out.getContext('2d');
        x.fillStyle = '#fff'; x.fillRect(0, 0, o.w, o.h); x.imageSmoothingQuality = 'high';
        x.setTransform(e, 0, 0, e, -c.x * e, -c.y * e); x.translate(st.tx, st.ty); x.rotate(ang()); x.scale(st.s, st.s); x.drawImage(im, -W0 / 2, -H0 / 2);
        const isPng = blob.type === 'image/png';
        let b; try { b = await blobOf(out, isPng ? 'image/png' : 'image/jpeg', 0.95); }
        catch (e) { free(out); okb.disabled = false; okb.textContent = 'Aplicar'; (window.toast || alert)('No se pudo guardar el recorte. Prueba con un recorte algo menor.'); return; }
        const state = stateOut(); free(out);
        close({ blob: b, unchanged: false, w: o.w, h: o.h, state });
      };
      function restore(o) {
        if (!o) return; st.rot = o.rot || 0; st.fine = o.fine || 0; st.asp = o.asp || 0; fine.value = st.fine; ov.querySelector('[data-fv]').textContent = st.fine + '°';
        ov.querySelectorAll('[data-asp]').forEach((x, i) => x.classList.toggle('on', i === st.asp));
        fit(); const B = st.base; st.s = B * o.s; st.tx = SW / 2 + o.tx * B; st.ty = SH / 2 + o.ty * B; st.crop = { x: SW / 2 + o.cx * B, y: SH / 2 + o.cy * B, w: o.cw * B, h: o.ch * B }; st.touched = true; syncZoom();
      }
      const stateOut = () => { const B = st.base; return { rot: st.rot, fine: st.fine, asp: st.asp, s: st.s / B, tx: (st.tx - SW / 2) / B, ty: (st.ty - SH / 2) / B, cx: (st.crop.x - SW / 2) / B, cy: (st.crop.y - SH / 2) / B, cw: st.crop.w / B, ch: st.crop.h / B }; };
      const onRes = () => { const o = st.touched ? stateOut() : null; layout(); fit(); if (o) restore(o); redraw(); };
      window.addEventListener('resize', onRes);
      requestAnimationFrame(() => { layout(); fit(); if (opts.state) restore(opts.state); draw(); });
    });
  }
  window.NSPhoto = { prep, edit, jpegInfo };
})();

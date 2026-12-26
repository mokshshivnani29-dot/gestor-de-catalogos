/* Nathsiv · Gestor de catálogos — autorrellenado de artículos a partir de una foto.
   Todo se hace en el dispositivo: lectura del texto del envase (OCR, Tesseract) + lo que ya
   sabemos del Catálogo General (marcas, prefijos, modelos parecidos, secciones, estilo de las
   descripciones) + una huella visual de las fotos del catálogo.
   Cada dato vuelve con su nivel de seguridad: 'ok' (leído / coincide con el catálogo),
   'check' (deducido, hay que confirmarlo) o 'none' (no se ha podido saber). Precio y EAN nunca se rellenan. */
(function () {
  'use strict';
  const N = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const flat = s => N(s).replace(/[^A-Z0-9]/g, '');
  // letras que el lector confunde con números (O/0, I/1, B/8, S/5…): forma canónica para comparar modelos
  const canon = s => flat(s).replace(/[OQD]/g, '0').replace(/[IL]/g, '1').replace(/Z/g, '2').replace(/S/g, '5').replace(/B/g, '8').replace(/G/g, '6');
  function lev1(a, b) { if (Math.abs(a.length - b.length) > 1) return false; let i = 0, j = 0, e = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++e > 1) return false; if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; } } return e + (a.length - i) + (b.length - j) <= 1; }

  /* ---------- OCR (Tesseract, archivos propios en vendor/tess) ---------- */
  let workerP = null;
  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('No se pudo cargar ' + src)); document.head.appendChild(s); }); }
  function simd() { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch (e) { return false; } }
  async function worker(onProg) {
    if (!workerP) workerP = (async () => {
      if (!window.Tesseract) await loadScript('vendor/tess/tesseract.min.js');
      const base = new URL('vendor/tess/', location.href).href;
      return Tesseract.createWorker(['spa', 'eng'], 1, {
        workerPath: base + 'worker.min.js', corePath: base + (simd() ? 'tesseract-core-simd-lstm.js' : 'tesseract-core-lstm.js'),
        langPath: base + 'lang', gzip: true, workerBlobURL: false,
        logger: m => { if (OCRPROG) OCRPROG(m); }
      });
    })();
    workerP.catch(() => { workerP = null; });
    return workerP;
  }
  let OCRPROG = null;

  /* ---------- imagen ---------- */
  async function decode(blob) {
    const url = URL.createObjectURL(blob);
    try { const im = new Image(); im.decoding = 'async'; im.src = url; await im.decode(); return im; }
    finally { setTimeout(() => URL.revokeObjectURL(url), 30000); }
  }
  function canvasOf(im, maxSide) {
    const w0 = im.naturalWidth || im.width, h0 = im.naturalHeight || im.height;
    const s = Math.min(1, maxSide / Math.max(w0, h0), Math.sqrt(16e6 / (w0 * h0)));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w0 * s)); c.height = Math.max(1, Math.round(h0 * s));
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height); return c;
  }
  // imagen para leer el texto: lado largo ~1800 px (las fotos pequeñas se amplían), en grises y con contraste estirado
  function ocrCanvas(im) {
    const w0 = im.naturalWidth || im.width, h0 = im.naturalHeight || im.height;
    const s = Math.min(1800 / Math.max(w0, h0), Math.sqrt(9e6 / (w0 * h0)));
    const c = document.createElement('canvas'); c.width = Math.round(w0 * s); c.height = Math.round(h0 * s);
    const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height);
    const d = x.getImageData(0, 0, c.width, c.height), a = d.data; let lo = 255, hi = 0; const g = new Uint8Array(a.length / 4);
    for (let i = 0, j = 0; i < a.length; i += 4, j++) { const v = (a[i] * 299 + a[i + 1] * 587 + a[i + 2] * 114) / 1000 | 0; g[j] = v; }
    const hist = new Uint32Array(256); g.forEach(v => hist[v]++); let acc = 0; const n = g.length;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > n * 0.01) { lo = v; break; } } acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > n * 0.01) { hi = v; break; } }
    const k = 255 / Math.max(1, hi - lo);
    for (let i = 0, j = 0; i < a.length; i += 4, j++) { const v = Math.max(0, Math.min(255, (g[j] - lo) * k)); a[i] = a[i + 1] = a[i + 2] = v; }
    x.putImageData(d, 0, 0); return c;
  }
  /* huella visual: dHash 8x8 + histograma de color (8 tonos x 3 sat x 3 luz) sin el fondo blanco */
  function small(im, S) { // reducción por mitades + media por bloques: mismo resultado en Safari y en Chrome
    let w = im.naturalWidth || im.width, h = im.naturalHeight || im.height, src = im;
    while (w > S * 4 || h > S * 4) { const c = document.createElement('canvas'); c.width = Math.max(S * 2, Math.round(w / 2)); c.height = Math.max(S * 2, Math.round(h / 2)); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(src, 0, 0, c.width, c.height); src = c; w = c.width; h = c.height; }
    const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(src, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data, out = new Float32Array(S * S * 3), cnt = new Float32Array(S * S);
    for (let yy = 0; yy < h; yy++) { const by = Math.min(S - 1, yy * S / h | 0); for (let xx = 0; xx < w; xx++) { const bx = Math.min(S - 1, xx * S / w | 0), o = (yy * w + xx) * 4, b = by * S + bx; out[b * 3] += d[o]; out[b * 3 + 1] += d[o + 1]; out[b * 3 + 2] += d[o + 2]; cnt[b]++; } }
    for (let b = 0; b < S * S; b++) { out[b * 3] /= cnt[b] || 1; out[b * 3 + 1] /= cnt[b] || 1; out[b * 3 + 2] /= cnt[b] || 1; } return out;
  }
  function visual(im) {
    const g = small(im, 36); const lum = (bx, by) => { let s = 0; for (let yy = by * 4; yy < by * 4 + 4; yy++) for (let xx = bx * 4; xx < bx * 4 + 4; xx++) { const o = (yy * 36 + xx) * 3; s += g[o] + g[o + 1] + g[o + 2]; } return s; };
    let bits = ''; for (let yy = 0; yy < 8; yy++) for (let xx = 0; xx < 8; xx++) bits += lum(xx, yy) > lum(xx + 1, yy) ? '1' : '0';
    let hex = ''; for (let i = 0; i < 64; i += 4) hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
    const d = new Uint8ClampedArray(36 * 36 * 4); for (let i = 0; i < 36 * 36; i++) { d[i * 4] = g[i * 3]; d[i * 4 + 1] = g[i * 3 + 1]; d[i * 4 + 2] = g[i * 3 + 2]; d[i * 4 + 3] = 255; }
    const h = new Float32Array(72); let tot = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i] / 255, g = d[i + 1] / 255, b = d[i + 2] / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), v = mx, s = mx ? (mx - mn) / mx : 0;
      if (v > 0.93 && s < 0.08) continue;
      let hh = 0; if (mx !== mn) { if (mx === r) hh = ((g - b) / (mx - mn)) % 6; else if (mx === g) hh = (b - r) / (mx - mn) + 2; else hh = (r - g) / (mx - mn) + 4; hh = (hh * 60 + 360) % 360; }
      const hi = Math.min(7, hh / 45 | 0), si = s < 0.2 ? 0 : s < 0.55 ? 1 : 2, vi = v < 0.35 ? 0 : v < 0.7 ? 1 : 2;
      h[(si === 0 ? 0 : hi) * 9 + si * 3 + vi]++; tot++;
    }
    const q = []; for (let i = 0; i < 72; i++) q.push(tot ? Math.round(h[i] / tot * 255) : 0);
    return { d: hex, h: q };
  }
  const hamming = (a, b) => { let n = 0; for (let i = 0; i < 16; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { n += x & 1; x >>= 1; } } return n; };
  const histDist = (a, b) => { let s = 0; for (let i = 0; i < 72; i++) s += Math.abs(a[i] - b[i]); return s / 510; };

  /* ---------- conocimiento sacado del catálogo ---------- */
  const ALIAS = { 'GEN-X': ['GENERACION X', 'GENERACIONX', 'GEN X', 'GENX', 'GEN-X'], TIMEMARK: ['TIME MARK', 'TIMEMARK'], DVTECH: ['DV TECH', 'DVTECH', 'DV-TECH'], DIGIVOLT: ['DIGI VOLT', 'DIGIVOLT'], STIMA: ['STIMA', 'XTRIKE ME', 'XTRIKEME', 'XTRIKE'], KOOLTECH: ['KOOLTECH', 'KOOL TECH'], BLAUPUNKT: ['BLAUPUNKT'], 'SIN MARCA': [] };
  const SYN = [ // inglés del envase → palabra del catálogo
    [/\b(TWS|TRUE WIRELESS)\b/g, ' AURICULARES TWS '], [/\b(EARBUDS?|EARPHONES?|IN-EAR|INEAR)\b/g, ' AURICULARES '], [/\bHEADPHONES?\b|\bHEADSET\b/g, ' AURICULARES DIADEMA '],
    [/\bWIRELESS\b/g, ' INALAMBRICO '], [/\bSPEAKER\b/g, ' ALTAVOZ '], [/\bALARM CLOCK\b/g, ' DESPERTADOR '], [/\bWALL CLOCK\b/g, ' RELOJ PARED '], [/\bCHARGER\b/g, ' CARGADOR '],
    [/\bPOWER ?BANK\b/g, ' POWER BANK BATERIA EXTERNA '], [/\bKEYBOARD\b/g, ' TECLADO '], [/\bMOUSE\b/g, ' RATON '], [/\bHAIR ?DRYER\b/g, ' SECADOR DE PELO '], [/\bSHAVER\b/g, ' AFEITADORA '],
    [/\b(TRIMMER|CLIPPER)\b/g, ' CORTAPELOS '], [/\bKETTLE\b/g, ' HERVIDOR '], [/\bTOASTER\b/g, ' TOSTADOR '], [/\bBLENDER\b/g, ' BATIDORA '], [/\bSCALE\b/g, ' BASCULA '],
    [/\b(FLASHLIGHT|TORCH)\b/g, ' LINTERNA '], [/\bLAMP\b/g, ' LAMPARA '], [/\bBATTER(Y|IES)\b/g, ' PILA '], [/\bTELEPHONE|\bPHONE\b/g, ' TELEFONO '], [/\bCALCULATOR\b/g, ' CALCULADORA '],
    [/\bTHERMOMETER\b/g, ' TERMOMETRO '], [/\bUMBRELLA\b/g, ' PARAGUAS '], [/\bHEATER\b/g, ' CALEFACTOR '], [/\b(AIR ?FRYER|FRYER)\b/g, ' FREIDORA '], [/\bSTRAIGHTENER\b/g, ' PLANCHA DE PELO '],
    [/\bREMOTE( CONTROL)?\b/g, ' MANDO '], [/\bWATCH\b/g, ' RELOJ '], [/\bCABLE\b/g, ' CABLE '], [/\bRECHARGEABLE\b/g, ' RECARGABLE '], [/\bPOCKET\b/g, ' BOLSILLO '], [/\bPORTABLE\b/g, ' PORTATIL '],
    [/\bMICROPHONE\b/g, ' MICROFONO '], [/\bNOISE CANCELL?(ING|ATION)\b/g, ' CANCELACION DE RUIDO '], [/\bWATERPROOF\b/g, ' RESISTENTE AL AGUA '], [/\bSILENT\b/g, ' SILENCIOSO '], [/\bLIGHT\b/g, ' LUZ ']
  ];
  let K = null;
  function know(prods, struct, vis) {
    const sig = prods.length + ':' + (prods[0] && prods[0].id);
    if (K && K.sig === sig) return K;
    const byCanon = new Map(), modelList = [];
    const brandPre = new Map(), byModel = new Map(), secOf = new Map(), byBrand = new Map(), df = new Map(), secW = new Map();
    for (const p of prods) {
      const b = (p.brand || '').toUpperCase();
      if (!byBrand.has(b)) byBrand.set(b, []); byBrand.get(b).push(p);
      for (const c of (p.codes || [])) {
        const t = (c.t || '').toUpperCase(); if (!t) continue;
        const m = /^([A-Z]{1,4})-(.+)$/.exec(t);
        if (m && b) { const pm = brandPre.get(b) || new Map(); pm.set(m[1], (pm.get(m[1]) || 0) + 1); brandPre.set(b, pm); }
        const mod = flat(m ? m[2] : t); if (mod.length >= 3) { if (!byModel.has(mod)) byModel.set(mod, []); byModel.get(mod).push(p); const cn = canon(mod); if (!byCanon.has(cn)) byCanon.set(cn, []); byCanon.get(cn).push(p); modelList.push([mod, b, p]); }
      }
      if (p.sec) { secOf.set(p.sec, p.cat); const words = new Set(N((p.desc || []).map(d => d.t).join(' ') + ' ' + p.sec + ' ' + p.sec).split(/[^A-Z0-9]+/).filter(w => w.length > 2 && !/^\d+$/.test(w)));
        const sw = secW.get(p.sec) || new Map(); words.forEach(w => { sw.set(w, (sw.get(w) || 0) + 1); }); N(p.sec).split(/[^A-Z0-9]+/).forEach(w => { if (w.length > 2) sw.set(w, (sw.get(w) || 0) + 6); }); secW.set(p.sec, sw); }
    }
    for (const sw of secW.values()) for (const w of sw.keys()) df.set(w, (df.get(w) || 0) + 1);
    const nsec = secW.size;
    const prefix = new Map(); for (const [b, pm] of brandPre) { const best = Array.from(pm).sort((x, y) => y[1] - x[1])[0]; if (best && best[1] >= Math.max(2, (byBrand.get(b) || []).length * 0.3)) prefix.set(b, best[0]); }
    const brands = Array.from(byBrand.keys()).filter(b => b && b !== 'SIN MARCA');
    const alias = []; for (const b of brands) { const al = new Set([b, ...(ALIAS[b] || [])]); for (const a of al) { const f = N(a).replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); if (f.length >= 3 || (f.length >= 2 && /^(HP|LG)$/.test(f))) alias.push([f, b]); } }
    alias.sort((x, y) => y[0].length - x[0].length);
    K = { sig, prefix, byModel, byCanon, modelList, secOf, byBrand, secW, df, nsec, brands, alias, vis: vis || null, prods };
    return K;
  }

  /* ---------- lectura del texto ---------- */
  const UNIT = /^\d+([.,]\d+)?(MAH|W|V|A|HZ|KHZ|GHZ|MM|CM|M|G|KG|ML|L|H|HRS|MIN|DB|PCS|UDS|GB|TB|MB|MP|K|P|X|IN|PULGADAS)$/;
  function modelTokens(T, fileName) {
    const out = new Map(); const add = (t, sc, why) => { t = t.replace(/^[^A-Z0-9]+|[^A-Z0-9]+$/g, ''); if (t.length < 4 || t.length > 16) return; if (!/[A-Z]/.test(t) || !/\d/.test(t)) return; if (UNIT.test(t)) return; if (/^\d/.test(t) && !/^\d{1,2}[A-Z]{2,}/.test(t)) return; if (/^(USB|MP3|MP4|IPX\d|BT\d|V\d|AM\d|FM\d|HD\d|4K|COVID)/.test(t) && !/\d{3}/.test(t)) return; const o = out.get(t) || { t, sc: 0, why: [] }; o.sc += sc; o.why.push(why); out.set(t, o); };
    const re = /\b(?:MODELO|MODEL|MOD|REF|ITEM|ART|ARTICULO|NO)\b\.?\s*(?:N[O°º]\.?)?\s*[:#.]?\s*([A-Z0-9][A-Z0-9\-\/\.]{2,18})/g; let m;
    while ((m = re.exec(T))) add(m[1].replace(/[.\/]\d{1,3}$/, ''), 6, 'modelo');
    for (const w of T.split(/[\s|,;()\[\]{}"'«»“”]+/)) { const t = w.replace(/\/\d{1,3}$/, ''); if (/^[A-Z]{1,5}[-.]?[A-Z]{0,4}\d{2,6}[A-Z0-9\-]{0,6}$/.test(t)) add(t, 1, 'texto'); }
    if (fileName) { const f = N(fileName.replace(/\.[^.]+$/, '')).replace(/[_\s]+/g, '-'); if (/^[A-Z0-9][A-Z0-9\-]{3,18}$/.test(f) && /[A-Z]/.test(f) && /\d/.test(f) && !/^(IMG|DSC|PXL|PHOTO|FOTO|SCREENSHOT|WHATSAPP|IMAGE)/.test(f)) add(f, 8, 'nombre del archivo'); }
    return Array.from(out.values());
  }
  function features(T) {
    const f = []; const has = r => r.test(T); let m;
    if ((m = /BLUETOOTH\s*(?:V|VERSION)?\s*(\d\.\d)/.exec(T))) f.push('BLUETOOTH V' + m[1]); else if (has(/BLUETOOTH|\bBT\b/)) f.push('BLUETOOTH');
    if ((m = /\b(\d{3,6})\s?MAH\b/.exec(T))) f.push(m[1] + 'MAH');
    if ((m = /\b(\d{1,3})\s?W\b/.exec(T)) && +m[1] >= 2 && +m[1] <= 3000) f.push('POTENCIA ' + m[1] + 'W');
    if (has(/\b(TYPE|TIPO)[\s-]?C\b|\bUSB[\s-]?C\b/)) f.push('CONECTOR TIPO C'); else if (has(/\bMICRO[\s-]?USB\b/)) f.push('MICRO USB');
    if (has(/\bLIGHTNING\b/)) f.push('CONECTOR IPHONE');
    if ((m = /\b(\d{1,3})\s?(?:H|HORAS|HOURS|HRS)\b/.exec(T)) && has(/BATERIA|AUTONOMIA|DURACION|PLAY|PLAYTIME|REPRODUCCION/)) f.push('DURACION ' + m[1] + 'H');
    if (has(/CANCELACION DE RUIDO|\bANC\b|\bENC\b/)) f.push('CANCELACION DE RUIDO');
    if (has(/MICROFONO|\bMIC\b|MANOS LIBRES|HANDS ?FREE/)) f.push('CON MICROFONO');
    if (has(/AM\s*\/\s*FM|AM-FM|\bAM FM\b/)) f.push(has(/3 BANDAS|SW\b/) ? '3 BANDAS' : '2 BANDAS AM/FM');
    if (has(/SILENCIOSO/)) f.push('SILENCIOSO'); if (has(/SNOOZE|REPETICION/)) f.push('SNOOZE');
    if (has(/\bLED\b/)) f.push('LUZ LED'); else if (has(/\bLUZ\b/)) f.push('CON LUZ');
    if (has(/TEMPERATURA|TEMPERATURE/)) f.push('TEMPERATURA'); if (has(/HUMEDAD|HUMIDITY/)) f.push('HUMEDAD');
    if (has(/RECARGABLE/)) f.push('RECARGABLE'); if ((m = /\bIPX?(\d)\b/.exec(T))) f.push('IPX' + m[1]); else if (has(/RESISTENTE AL AGUA/)) f.push('RESISTENTE AL AGUA');
    if ((m = /\b(\d(?:[.,]\d)?)\s?A\b/.exec(T)) && has(/CARGADOR|CABLE/)) f.push(m[1].replace(',', '.') + 'A');
    if ((m = /\b(\d(?:[.,]\d)?)\s?(?:M|METROS|METER|METRE)\b/.exec(T)) && has(/CABLE/)) f.push(m[1].replace(',', '.') + ' METROS');
    if (has(/\b4K\b/)) f.push('4K'); if (has(/\bLCD\b/)) f.push('PANTALLA LCD'); if (has(/\bDIGITAL\b/)) f.push('DIGITAL'); if (has(/ANALOGIC/)) f.push('ANALOGICO');
    if (has(/\bPILAS?\b.*\b(AA|AAA)\b|\b(AA|AAA)\b.*\bPILAS?\b/)) { m = /\b(AAA|AA)\b/.exec(T); f.push('PILAS ' + m[1]); }
    return Array.from(new Set(f)).slice(0, 5);
  }
  const TYPE = [[/AURICULARES TWS/, 'AURICULARES TWS'], [/AURICULARES DIADEMA/, 'AURICULARES DE DIADEMA'], [/AURICULAR/, 'AURICULARES'], [/DESPERTADOR/, 'DESPERTADOR'], [/RELOJ PARED/, 'RELOJ DE PARED'],
    [/RADIO/, 'RADIO'], [/ALTAVOZ/, 'ALTAVOZ'], [/POWER BANK/, 'POWER BANK'], [/CARGADOR/, 'CARGADOR'], [/CABLE/, 'CABLE'], [/SECADOR/, 'SECADOR DE PELO'], [/AFEITADORA/, 'AFEITADORA'], [/CORTAPELOS/, 'CORTAPELOS'],
    [/PLANCHA DE PELO/, 'PLANCHA DE PELO'], [/HERVIDOR/, 'HERVIDOR DE AGUA'], [/TOSTADOR/, 'TOSTADOR'], [/BATIDORA/, 'BATIDORA'], [/BASCULA/, 'BASCULA'], [/LINTERNA/, 'LINTERNA'], [/LAMPARA/, 'LAMPARA'],
    [/TELEFONO/, 'TELEFONO'], [/CALCULADORA/, 'CALCULADORA'], [/TERMOMETRO/, 'TERMOMETRO'], [/CALEFACTOR/, 'CALEFACTOR'], [/FREIDORA/, 'FREIDORA DE AIRE'], [/TECLADO/, 'TECLADO'], [/RATON/, 'RATON'], [/MANDO/, 'MANDO'], [/RELOJ/, 'RELOJ'], [/PILA/, 'PILA']];

  /* ---------- análisis completo ---------- */
  async function analyze(blob, opt) {
    opt = opt || {}; const prog = opt.onProgress || (() => { });
    const k = know(opt.prods || [], opt.structure || [], opt.vis);
    const res = { brand: '', codes: [], cat: '', sec: '', desc: [], caja: '', conf: { brand: 'none', codes: 'none', sec: 'none', desc: 'none', caja: 'none' }, notes: [], text: '', match: null, similar: [] };
    prog('Preparando la foto…', 5);
    const im = await decode(blob);
    // 1) huella visual
    let vis = null; try { vis = visual(im); } catch (e) { }
    const votes = { brand: new Map(), sec: new Map() };
    if (vis && k.vis) {
      const best = [];
      for (const [id, v] of Object.entries(k.vis)) { const hd = hamming(vis.d, v.d), dd = histDist(vis.h, v.h); best.push({ id, s: hd / 64 * 0.6 + dd * 0.4, hd }); }
      best.sort((a, b) => a.s - b.s);
      const byId = new Map(k.prods.map(p => [p.id, p]));
      for (const b of best.slice(0, 8)) { const p = byId.get(b.id); if (!p) continue; res.similar.push({ id: p.id, n: p.n, code: (p.codes[0] || {}).t, hd: b.hd, s: +b.s.toFixed(3) }); const w = Math.max(0, 0.2 - b.s) * 10; if (w > 0) { if (p.brand) votes.brand.set(p.brand, (votes.brand.get(p.brand) || 0) + w); if (p.sec) votes.sec.set(p.sec, (votes.sec.get(p.sec) || 0) + w); } }
      const top = best[0] && byId.get(best[0].id);
      if (top && best[0].hd <= 4 && best[0].s < 0.08) res.match = { id: top.id, how: 'foto casi idéntica a la del catálogo' };
    }
    // 2) texto del envase
    let T = '';
    if (!opt.noOcr) {
      try {
        OCRPROG = m => { if (m.status === 'recognizing text') prog('Leyendo el texto del envase…', 30 + Math.round(m.progress * 60)); else if (/load|init/.test(m.status)) prog('Preparando el lector de texto…', 15); };
        const w = await worker(); prog('Leyendo el texto del envase…', 30);
        const r = await w.recognize(ocrCanvas(im)); T = r.data.text || '';
      } catch (e) { res.notes.push('No se pudo leer el texto de la foto (' + (e.message || e) + ').'); }
      finally { OCRPROG = null; }
    }
    res.text = T.replace(/\s+/g, ' ').trim();
    let U = ' ' + N(T).replace(/[|]/g, ' ').replace(/\s+/g, ' ') + ' ';
    for (const [re, to] of SYN) U = U.replace(re, to);
    prog('Comparando con el Catálogo General…', 92);
    // 3) marca escrita en el envase
    let brand = '', brandHow = '';
    for (const [a, b] of k.alias) { if (new RegExp('(^|[^A-Z0-9])' + a.replace(/ /g, '[\\s-]?') + '($|[^A-Z0-9])').test(U)) { brand = b; brandHow = 'leída en el envase'; break; } }
    // 4) modelo
    const toks = modelTokens(U, opt.fileName);
    // palabras que, corrigiendo letras/números mal leídos, coinciden con un modelo del catálogo (p. ej. HA-BIOTB = HA-B10TB)
    for (const w of U.split(/[\s|,;()]+/)) { const f = flat(w); if (f.length >= 5 && f.length <= 14 && /[A-Z]/.test(f) && !toks.some(t => t.t === w) && k.byCanon.has(canon(f))) toks.push({ t: w.replace(/^[^A-Z0-9]+|[^A-Z0-9]+$/g, ''), sc: 2, why: ['texto'] }); }
    let best = null;
    for (const t of toks) {
      const f = flat(t.t); let sc = t.sc;
      const pre = /^([A-Z]{1,4})-(.+)$/.exec(t.t);
      const cands = [f]; if (pre) cands.push(flat(pre[2]));
      let hit = null; for (const c of cands) if (k.byModel.has(c)) { hit = k.byModel.get(c); break; }
      if (!hit) for (const c of cands) if (c.length >= 5 && k.byCanon.has(canon(c))) { hit = k.byCanon.get(canon(c)); t.ocrFix = true; break; }
      if (hit) { sc += 10; t.hit = hit; }
      else { for (const c of cands) { if (c.length < 5) continue; const near = k.modelList.find(([m, b]) => (!brand || b === brand) && lev1(canon(m), canon(c))); if (near) { t.near = near[2]; sc += 3; break; } } }
      if (brand && k.prefix.get(brand) && pre && pre[1] === k.prefix.get(brand)) sc += 4;
      sc += Math.min(3, f.length / 4);
      if (!best || sc > best.sc) best = Object.assign(t, { sc });
    }
    if (best && best.hit) { // el modelo ya existe en el catálogo
      const p = best.hit.find(q => !brand || q.brand === brand) || best.hit[0];
      res.match = res.match || { id: p.id, how: 'el modelo ' + best.t + (best.ocrFix ? ' (corrigiendo letras/números mal leídos)' : '') + ' ya está en el catálogo' };
      if (!brand) { brand = p.brand; brandHow = 'por el modelo'; }
    }
    if (res.match) {
      const p = k.prods.find(q => q.id === res.match.id);
      if (p) {
        Object.assign(res, { brand: p.brand || '', codes: (p.codes || []).map(c => c.t), cat: p.cat, sec: p.sec, desc: (p.desc || []).map(d => d.t), caja: p.caja || '' });
        res.conf = { brand: 'ok', codes: 'ok', sec: 'ok', desc: 'ok', caja: p.caja ? 'ok' : 'none' };
        res.notes.unshift(`Este artículo ya existe: nº ${p.n} ${(p.codes[0] || {}).t || ''} (${res.match.how}). Se han copiado sus datos; si es otro artículo, cámbialos.`);
        res.dupId = p.id; prog('Listo', 100); return res;
      }
    }
    if (!brand && votes.brand.size) { const b = Array.from(votes.brand).sort((x, y) => y[1] - x[1])[0]; if (b[1] > 1.2) { brand = b[0]; brandHow = 'por parecido con fotos del catálogo'; } }
    if (!brand && best && best.near) { brand = best.near.brand; brandHow = 'por un modelo muy parecido del catálogo'; }
    if (!brand && best) { const pre = /^([A-Z]{1,4})-/.exec(best.t); if (pre) { const b = Array.from(k.prefix).find(([bb, v]) => v === pre[1] && (k.byBrand.get(bb) || []).length >= 5); if (b) { brand = b[0]; brandHow = 'por el prefijo del modelo'; } } }
    if (!brand && best) { // marca por la forma del modelo (p. ej. S-99xx → SAMI)
      const mine = canon(best.t.replace(/^[A-Z]{1,4}-(?=[A-Z])/, '')); const alpha = (flat(best.t).match(/^[A-Z]*/) || [''])[0].length; const cnt = new Map();
      for (const [m, b] of k.modelList) { if (!b || b === 'SIN MARCA') continue; const c = canon(m); let l = 0; while (l < mine.length && l < c.length && mine[l] === c[l]) l++; if (l >= Math.max(2, alpha + 1) && l >= 2) cnt.set(b, (cnt.get(b) || 0) + l * l); }
      const r = Array.from(cnt).sort((a, b) => b[1] - a[1]); if (r[0] && (!r[1] || r[0][1] > r[1][1] * 1.5)) { brand = r[0][0]; brandHow = 'por la forma del modelo (modelos parecidos de esa marca)'; }
    }
    res.brand = brand; res.conf.brand = brand ? (brandHow === 'leída en el envase' || brandHow === 'por el modelo' ? 'ok' : 'check') : 'none';
    if (brand) res.notes.push(`Marca ${brand}: ${brandHow}.`);
    // código con el prefijo del catálogo (GEN-X → GX-, SAMI → SM-, PHILIPS → PH-…)
    if (best) {
      const pfx = brand && k.prefix.get(brand);
      let raw = best.t.replace(/\/\d{1,3}$/, '');
      const pm = /^([A-Z]{1,4})-(.+)$/.exec(raw);
      let code;
      if (pfx && pm && pm[1] === pfx) code = pfx + '-' + pm[2].replace(/[\s-]/g, '');
      else if (pfx) code = pfx + '-' + raw.replace(/[\s-]/g, '');
      else code = raw;
      res.codes = [code]; res.conf.codes = best.why.includes('modelo') || best.why.includes('nombre del archivo') ? (pfx || !brand ? 'ok' : 'check') : 'check';
      if (!pfx && brand) res.notes.push(`No conozco el prefijo de ${brand} en el catálogo; el código se ha dejado como aparece en el envase.`);
      res.notes.push(`Modelo leído: ${best.t} (${best.why.join(', ')}) → ${code}.`);
      if (best.near) { res.near = best.near.id; res.notes.push(`Ojo: se parece mucho a nº ${best.near.n} ${(best.near.codes[0] || {}).t || ''}. Si es el mismo artículo, ábrelo en lugar de crear uno nuevo.`); }
    } else res.notes.push('No se ha encontrado el modelo en la foto. Escríbelo a mano.');
    // 5) artículos parecidos de la misma marca (mismo principio de modelo)
    let nb = null;
    if (brand && res.codes[0]) {
      const mine = flat(res.codes[0].replace(/^[A-Z]{1,4}-/, ''));
      let bestL = 0;
      for (const p of (k.byBrand.get(brand) || [])) for (const c of (p.codes || [])) {
        const o = flat((c.t || '').replace(/^[A-Z]{1,4}-/, '')); let l = 0; while (l < mine.length && l < o.length && mine[l] === o[l]) l++;
        const alpha = (mine.match(/^[A-Z]*/) || [''])[0].length;
        if (l > bestL && l >= Math.max(2, alpha + 1)) { bestL = l; nb = p; }
      }
    }
    // 6) sección: modelo parecido, o palabras del envase, o parecido visual
    const secScore = new Map();
    const words = new Set(U.split(/[^A-Z0-9]+/).filter(w => w.length > 2));
    for (const [sec, sw] of k.secW) { let s = 0; for (const w of words) { const c = sw.get(w); if (c) s += Math.log(1 + c) * Math.log(1 + k.nsec / (k.df.get(w) || 1)); } if (brand && (k.byBrand.get(brand) || []).some(p => p.sec === sec)) s *= 1.25; if (s) secScore.set(sec, s); }
    for (const [sec, v] of votes.sec) secScore.set(sec, (secScore.get(sec) || 0) + v);
    if (nb) { res.cat = nb.cat; res.sec = nb.sec; res.conf.sec = 'check'; res.notes.push(`Sección y caja tomadas del artículo parecido nº ${nb.n} ${(nb.codes[0] || {}).t || ''}.`); }
    else if (secScore.size) { const r = Array.from(secScore).sort((a, b) => b[1] - a[1]); if (r[0][1] > 2 && (!r[1] || r[0][1] > r[1][1] * 1.15)) { res.sec = r[0][0]; res.cat = k.secOf.get(res.sec) || ''; res.conf.sec = 'check'; res.notes.push('Sección deducida por las palabras del envase.'); } }
    // 7) descripción con el estilo del catálogo (frases cortas en mayúsculas)
    const typ = (TYPE.find(([re]) => re.test(U)) || [])[1];
    let first = typ || '';
    if (nb && nb.desc && nb.desc[0] && (!typ || N(nb.desc[0].t).includes(typ.split(' ')[0]))) first = nb.desc[0].t;
    if (!first && res.sec) first = res.sec.replace(/S\b/g, '').replace(/ ES\b/, '');
    const feats = features(U).filter(f => !first || !N(first).includes(f));
    res.desc = [first, ...feats].filter(Boolean).slice(0, 5);
    res.conf.desc = res.desc.length ? 'check' : 'none';
    // 8) unidades por caja
    let m = /UNIDADES POR CAJA\s*:?\s*(\d{1,4})/.exec(U) || /\b(?:CAJA|CTN|CARTON|BOX)\s*:?\s*(\d{1,4})\s*(?:PCS|UDS|UNID|UNIDADES|PIEZAS)?\b/.exec(U) || /\b(\d{1,4})\s*(?:PCS|UDS|UNIDADES|PIEZAS)\s*\/\s*(?:CAJA|CTN|CARTON|BOX)\b/.exec(U);
    if (m && +m[1] > 0 && +m[1] <= 1000) { res.caja = 'CAJA ' + (+m[1]); res.conf.caja = 'ok'; res.notes.push('Unidades por caja leídas en el envase.'); }
    else if (nb && nb.caja) { res.caja = nb.caja; res.conf.caja = 'check'; }
    prog('Listo', 100);
    return res;
  }
  window.NSAuto = { analyze, visual, decode, know, _features: features, _models: modelTokens, warm: () => worker().catch(() => { }) };
})();

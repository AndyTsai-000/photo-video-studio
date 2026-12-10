// v82：圈選修改、照參考照片調色、人物合成、一句話剪輯、環境音效

// ── 共用：把畫面縮小取樣，算 Lab 色彩統計 ──
function museSmall(src, max) {
  const w = src.naturalWidth || src.videoWidth || src.width, hh = src.naturalHeight || src.videoHeight || src.height;
  const s = Math.min(1, max / Math.max(w, hh)), c = mk(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(hh * s)));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
const museLin = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
const museGam = v => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055);
const museF = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
const museFi = t => { const t3 = t * t * t; return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787; };
function rgb2lab(r, g, b, o) {
  r = museLin(r); g = museLin(g); b = museLin(b);
  const x = museF((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), y = museF(r * 0.2126 + g * 0.7152 + b * 0.0722), z = museF((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  o[0] = 116 * y - 16; o[1] = 500 * (x - y); o[2] = 200 * (y - z);
  return o;
}
function lab2rgb(L, a, bb, o) {
  const fy = (L + 16) / 116, x = museFi(fy + a / 500) * 0.95047, y = museFi(fy), z = museFi(fy - bb / 200) * 1.08883;
  o[0] = clamp(museGam(x * 3.2406 - y * 1.5372 - z * 0.4986), 0, 255);
  o[1] = clamp(museGam(-x * 0.9689 + y * 1.8758 + z * 0.0415), 0, 255);
  o[2] = clamp(museGam(x * 0.0557 - y * 0.2040 + z * 1.0570), 0, 255);
  return o;
}
function labStats(src) {
  const c = museSmall(src, 160), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data, t = [0, 0, 0];
  const hist = new Float64Array(101), sum = [0, 0, 0], sq = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] < 128) continue;
    rgb2lab(d[i], d[i + 1], d[i + 2], t);
    for (let k = 0; k < 3; k++) { sum[k] += t[k]; sq[k] += t[k] * t[k]; }
    hist[clamp(Math.round(t[0]), 0, 100)]++; n++;
  }
  n = Math.max(1, n);
  const mean = sum.map(v => v / n), std = sq.map((v, k) => Math.sqrt(Math.max(1e-3, v / n - mean[k] * mean[k])));
  const cdf = new Float64Array(101);
  let acc = 0;
  for (let i = 0; i <= 100; i++) { acc += hist[i]; cdf[i] = acc / n; }
  return { mean, std, cdf };
}

// ── 1. 照參考照片調色：把參考照片的色調做成調色檔（LUT），修圖、剪輯都能用 ──
function refLut(srcCv, refCv, name) {
  const s = labStats(srcCv), r = labStats(refCv), n = 33, d = new Uint8Array(n * n * n * 3), t = [0, 0, 0], o = [0, 0, 0];
  // 亮度：用累積分布對應（明暗分布跟參考一樣），再跟平均／標準差的換算各半，比較不會出現斷層
  const mapL = new Float64Array(101);
  let j = 0;
  for (let L = 0; L <= 100; L++) {
    while (j < 100 && r.cdf[j] < s.cdf[L]) j++;
    const lin = (L - s.mean[0]) * clamp(r.std[0] / s.std[0], 0.6, 1.6) + r.mean[0];
    mapL[L] = 0.55 * j + 0.45 * lin;
  }
  for (let L = 1; L <= 100; L++) mapL[L] = Math.max(mapL[L], mapL[L - 1]);   // 不能讓亮的變比暗的還暗
  const ka = clamp(r.std[1] / s.std[1], 0.6, 1.8), kb = clamp(r.std[2] / s.std[2], 0.6, 1.8);
  for (let bi = 0; bi < n; bi++) for (let gi = 0; gi < n; gi++) for (let ri = 0; ri < n; ri++) {
    rgb2lab(ri * 255 / (n - 1), gi * 255 / (n - 1), bi * 255 / (n - 1), t);
    const Lc = clamp(t[0], 0, 100), L0 = Math.floor(Lc), f = Lc - L0, L = mapL[L0] + (mapL[Math.min(100, L0 + 1)] - mapL[L0]) * f;
    // 很暗、很亮的地方顏色少套一點，黑白不會被染色
    const keep = Math.min(1, Math.min(Lc, 100 - Lc) / 18);
    const a = t[1] + ((t[1] - s.mean[1]) * ka + r.mean[1] - t[1]) * keep, b = t[2] + ((t[2] - s.mean[2]) * kb + r.mean[2] - t[2]) * keep;
    lab2rgb(L, a, b, o);
    const i = ((bi * n + gi) * n + ri) * 3;
    d[i] = Math.round(o[0]); d[i + 1] = Math.round(o[1]); d[i + 2] = Math.round(o[2]);
  }
  return { name, n, d, amt: 100 };
}
async function pickRefImage() {
  const f = (await pickFiles($('#fileImg'))).find(isImageFile);
  if (!f) return null;
  try { return { cv: await fileToCanvas(f, 800), name: '參考：' + f.name.replace(/\.[^.]+$/, '').slice(0, 8) }; }
  catch (e) { toast('無法讀取 ' + f.name); return null; }
}
function lutLibAdd(l) {
  const i = LUT_LIB.findIndex(x => x.name === l.name);
  if (i >= 0) LUT_LIB.splice(i, 1);
  LUT_LIB.unshift(l);
  if (LUT_LIB.length > 8) LUT_LIB.length = 8;
  lutLibSave();
}
async function photoRefColor() {
  const ref = await pickRefImage();
  if (!ref) return;
  const l = refLut(P.base, ref.cv, ref.name);
  lutLibAdd(l);
  pushHistory();
  P.lut = { ...l, amt: 80 };
  GROUP_OPEN['filter.lut'] = true;
  showTool('filter'); requestRender();
  toast('已照「' + ref.name.slice(3) + '」的色調調好。太重的話把「調色強度」往左拉；剪輯也能在「調色檔」直接選它。', 6000);
}
async function clipRefColor(clip) {
  const ref = await pickRefImage();
  if (!ref) return;
  let src = clip.el;
  if (clip.kind === 'video' && clip.el.readyState < 2) src = VC;
  const l = refLut(src, ref.cv, ref.name);
  lutLibAdd(l);
  clip.lut = { ...l, amt: 80 };
  GROUP_OPEN['clip.filter'] = true;
  vPanel(); drawFrame(); vCommit();
  toast('已照參考照片調色。其他片段也想一樣，按「套用到全部片段」。', 5000);
}
{
  const _filter = PANELS.filter;
  PANELS.filter = function (el) {
    _filter(el);
    const g = group(el, 'filter.ref', '照參考照片調色');
    g.append(h('button', { class: 'btn wide', id: 'refColorBtn', text: '選一張喜歡色調的照片', onclick: photoRefColor }));
    g.append(h('p', { class: 'hint', text: '選一張網路上或自己拍的、喜歡它色調的照片，就會把這張照片調成一樣的感覺。' }));
  };
}

// ── 2. 圈選修改：塗出範圍，再說要怎麼改，只改塗到的地方 ──
const REGION_OPS = [['bright', '變亮'], ['dark', '變暗'], ['vivid', '更鮮豔'], ['bw', '變黑白'], ['warm', '變暖'], ['cool', '變冷'], ['sharp', '變清晰'], ['blur', '模糊'], ['mosaic', '馬賽克'], ['remove', '清除']];
const REGION_COLORS = [['#e53935', '紅'], ['#fb8c00', '橘'], ['#fdd835', '黃'], ['#43a047', '綠'], ['#1e88e5', '藍'], ['#8e24aa', '紫'], ['#ec407a', '粉紅'], ['#8d6e63', '咖啡'], ['#212121', '黑'], ['#f5f5f5', '白']];
function regionParse(text) {
  const ops = [], miss = [];
  for (const c of aicClauses(text)) {
    const s = aicStrength(c), col = /換|變|改|染|塗/.test(c) ? aicColor(c) : null, before = ops.length;
    if (/清除|去掉|刪掉|移除|拿掉|不要/.test(c)) ops.push({ op: 'remove' });
    else if (col) ops.push({ op: 'color', color: col, s });
    else {
      if (/馬賽克|打碼/.test(c)) ops.push({ op: 'mosaic', s });
      if (/模糊|虛化|散景|霧/.test(c)) ops.push({ op: 'blur', s });
      if (/黑白|灰階|去色/.test(c)) ops.push({ op: 'bw', s });
      if (/清晰|銳利|清楚|銳化/.test(c)) ops.push({ op: 'sharp', s });
      if (/暗/.test(c)) ops.push({ op: 'dark', s });
      else if (/亮|白一點/.test(c)) ops.push({ op: 'bright', s });
      if (/鮮豔|鮮艷|飽和|鮮明|顏色重/.test(c)) ops.push({ op: 'vivid', s });
      else if (/淡一點|顏色淡|低飽和|灰一點/.test(c)) ops.push({ op: 'mute', s });
      if (/暖|黃一點/.test(c)) ops.push({ op: 'warm', s });
      else if (/冷|藍一點|冷色/.test(c)) ops.push({ op: 'cool', s });
    }
    if (ops.length === before) miss.push(c);
  }
  return { ops, miss };
}
function markBox(W, H, pad) {
  const S = Math.min(1, 256 / Math.max(W, H)), pw = Math.max(1, Math.round(W * S)), ph = Math.max(1, Math.round(H * S));
  const pc = mk(pw, ph), px = pc.getContext('2d');
  px.drawImage(P.mark, 0, 0, pw, ph);
  const d = px.getImageData(0, 0, pw, ph).data;
  let x0 = pw, y0 = ph, x1 = -1, y1 = -1;
  for (let y = 0; y < ph; y++) for (let x = 0; x < pw; x++) if (d[(y * pw + x) * 4 + 3] > 8) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  const bx = Math.max(0, Math.floor(x0 / S - pad)), by = Math.max(0, Math.floor(y0 / S - pad));
  return { x: bx, y: by, w: Math.min(W, Math.ceil((x1 + 1) / S + pad)) - bx, h: Math.min(H, Math.ceil((y1 + 1) / S + pad)) - by };
}
async function regionApply(ops) {
  if (!P.mark) { toast('先在照片上塗出要修改的地方'); return; }
  if (!ops.length) { toast('看不懂要怎麼改，可以直接點下面的按鈕'); return; }
  if (ops.some(o => o.op === 'remove')) { await runRemove(); if (P.tool === 'region') showTool('region'); return; }
  const base = P.base, W = base.width, H = base.height, m = Math.min(W, H);
  const fr = Math.max(1.5, m * 0.004), blurR = m * 0.012, block = Math.max(6, Math.round(m * 0.028));
  const box = markBox(W, H, Math.ceil(Math.max(fr * 3, blurR * 3, block * 2) + 4));
  if (!box) { toast('先在照片上塗出要修改的地方'); return; }
  let ed = mk(box.w, box.h);
  ed.getContext('2d').drawImage(base, -box.x, -box.y);
  for (const o of ops) {
    if (o.op === 'blur') ed = blurCanvas(ed, blurR * clamp(o.s, 0.5, 2));
    if (o.op === 'mosaic') {
      const b = Math.round(block * clamp(o.s, 0.6, 2)), sm = mk(Math.max(1, Math.ceil(box.w / b)), Math.max(1, Math.ceil(box.h / b)));
      const sx = sm.getContext('2d'); sx.imageSmoothingQuality = 'high'; sx.drawImage(ed, 0, 0, sm.width, sm.height);
      const ex = ed.getContext('2d'); ex.imageSmoothingEnabled = false; ex.clearRect(0, 0, box.w, box.h); ex.drawImage(sm, 0, 0, sm.width * b, sm.height * b);
    }
  }
  const mc = mk(box.w, box.h);
  mc.getContext('2d').drawImage(P.mark, -box.x, -box.y);
  const px = ops.filter(o => o.op !== 'blur' && o.op !== 'mosaic');
  if (px.length) {
    const ex = ed.getContext('2d'), id = ex.getImageData(0, 0, box.w, box.h), d = id.data;
    // 塗到範圍的平均亮度：換顏色時以它為基準，保留原本的明暗起伏
    let Lm = 0, wsum = 0;
    if (px.some(o => o.op === 'color')) {
      const md = mc.getContext('2d').getImageData(0, 0, box.w, box.h).data;
      for (let i = 0; i < d.length; i += 16) { const a = md[i + 3]; if (a > 8) { Lm += a * (0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]); wsum += a; } }
      Lm = wsum ? Lm / wsum : 128;
    }
    const sh = px.find(o => o.op === 'sharp'), bl = sh ? blurCanvas(ed, Math.max(1, m * 0.0016)).getContext('2d').getImageData(0, 0, box.w, box.h).data : null;
    for (let i = 0; i < d.length; i += 4) {
      let r = d[i], g = d[i + 1], b = d[i + 2];
      for (const o of px) {
        const s = o.s || 1, l = 0.299 * r + 0.587 * g + 0.114 * b;
        if (o.op === 'bright' || o.op === 'dark') { const e = o.op === 'bright' ? 1 / (1 + 0.45 * s) : 1 + 0.45 * s; r = 255 * Math.pow(r / 255, e); g = 255 * Math.pow(g / 255, e); b = 255 * Math.pow(b / 255, e); }
        else if (o.op === 'vivid' || o.op === 'mute') { const k = o.op === 'vivid' ? 1 + 0.55 * s : Math.max(0.2, 1 - 0.45 * s); r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k; }
        else if (o.op === 'bw') { const k = Math.min(1, s); r += (l - r) * k; g += (l - g) * k; b += (l - b) * k; }
        else if (o.op === 'warm' || o.op === 'cool') { const k = (o.op === 'warm' ? 1 : -1) * 20 * s; r += k; g += k * 0.25; b -= k; }
        else if (o.op === 'sharp') { const k = 1.3 * s; r += (r - bl[i]) * k; g += (g - bl[i + 1]) * k; b += (b - bl[i + 2]) * k; }
        else if (o.op === 'color') {
          // 換顏色：保留原本的明暗（皺摺、陰影還在），只換色相
          const n = parseInt(o.color.slice(1), 16), tr = n >> 16, tg = (n >> 8) & 255, tb = n & 255, tl = 0.299 * tr + 0.587 * tg + 0.114 * tb;
          const dl = (l - Lm) * (tl < 40 || tl > 220 ? 0.6 : 1);
          r = tr + dl; g = tg + dl; b = tb + dl;
        }
      }
      d[i] = r; d[i + 1] = g; d[i + 2] = b;
    }
    ex.putImageData(id, 0, 0);
  }
  // 塗的範圍邊緣羽化，改過的地方跟旁邊自然接起來
  const ex = ed.getContext('2d');
  ex.globalCompositeOperation = 'destination-in'; ex.drawImage(blurCanvas(mc, fr), 0, 0); ex.globalCompositeOperation = 'source-over';
  const out = cloneCanvas(base);
  out.getContext('2d').drawImage(ed, box.x, box.y);
  if (P.base !== base) return;
  pushHistory();
  P.base = out; P.mark = null; P.markAll = []; P.markUser = null;
  requestRender(); showTool('region');
  toast('改好了，只動到塗的地方。不滿意按「復原」。');
}
PANELS.region = function (el) {
  el.append(h('h2', { text: '圈選修改' }));
  el.append(h('p', { text: '先在照片上塗出要改的地方，再點要怎麼改，或直接打字（例如「衣服換成藍色」「背景模糊」）。只有塗到的地方會變。' }));
  slider(el, { label: '筆刷大小', min: 1, max: 100, value: P.brushSize.mark, onInput: v => { P.brushSize.mark = v; } });
  const ta = h('textarea', { id: 'regionText', rows: 2, maxlength: 120, placeholder: '例如：變亮一點、換成紅色、模糊' });
  el.append(ta);
  el.append(h('button', {
    class: 'btn primary wide', id: 'regionGo', text: '套用', onclick: () => {
      const { ops, miss } = regionParse(ta.value);
      if (miss.length && ops.length) toast('看不懂「' + miss.join('、') + '」，其他的照做', 4000);
      regionApply(ops);
    }
  }));
  el.append(h('h3', { text: '快速修改' }));
  el.append(h('div', { class: 'chips', id: 'regionOps' }, REGION_OPS.map(([k, t]) => h('button', { class: 'btn', 'data-op': k, text: t, onclick: () => regionApply([{ op: k, s: 1 }]) }))));
  el.append(h('h3', { text: '換成這個顏色' }));
  el.append(h('div', { class: 'chips region-colors' }, REGION_COLORS.map(([c, t]) => h('button', { class: 'btn', title: '換成' + t, 'aria-label': '換成' + t, style: '--sw:' + c, text: t, onclick: () => regionApply([{ op: 'color', color: c, s: 1 }]) }))));
  if (P.mark && P.markUser) el.append(h('button', { class: 'btn wide', text: '改回我塗的範圍', onclick: () => { P.mark = P.markUser; P.markUser = null; requestRender(); showTool('region'); } }));
  else if (P.mark && P.markAll.length) el.append(h('button', { class: 'btn wide', text: '幫我選完整的物件（AI）', title: '只塗了一部分時，讓 AI 把整個人或物品選起來', onclick: () => selectWholeObject(P.markAll) }));
  if (P.mark) el.append(h('button', { class: 'btn wide', text: '重新塗（清掉紅色標記）', onclick: () => { P.mark = null; P.markUser = null; P.markAll = []; requestRender(); showTool('region'); } }));
};

// ── 3. 人物合成：把另一張照片裡的人去背，放進這張照片，光線顏色自動調成一樣 ──
function mergeBake(o) {
  const M = o.merge, src = M.src, w = src.width, hh = src.height, pad = Math.round(hh * 0.06);
  const cv = mk(w, hh + pad), x = cv.getContext('2d');
  // 腳下的影子
  if (M.shadow > 0) {
    x.save(); x.translate(w / 2, hh - pad * 0.1); x.scale(1, Math.max(0.05, pad * 0.9 / (w * 0.4)));
    const g = x.createRadialGradient(0, 0, 0, 0, 0, w * 0.4);
    g.addColorStop(0, 'rgba(0,0,0,' + (0.6 * M.shadow / 100) + ')'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.beginPath(); x.arc(0, 0, w * 0.4, 0, Math.PI * 2); x.fill(); x.restore();
  }
  // 光線、色溫：每個顏色乘上一個倍數，讓人物的平均顏色往背景靠
  const p = mk(w, hh), px = p.getContext('2d');
  px.drawImage(src, 0, 0);
  const k = M.amt / 100, gain = M.gain || [1, 1, 1];
  if (k > 0) {
    const id = px.getImageData(0, 0, w, hh), d = id.data, gr = 1 + (gain[0] - 1) * k, gg = 1 + (gain[1] - 1) * k, gb = 1 + (gain[2] - 1) * k;
    for (let i = 0; i < d.length; i += 4) { d[i] *= gr; d[i + 1] *= gg; d[i + 2] *= gb; }
    px.putImageData(id, 0, 0);
  }
  // 邊緣柔化：只往內收，不會冒出背景色的邊
  if (M.edge > 0) {
    const a = blurCanvas(src, Math.max(0.6, Math.max(w, hh) * 0.006 * M.edge / 100));
    px.globalCompositeOperation = 'destination-in'; px.drawImage(a, 0, 0); px.drawImage(a, 0, 0); px.globalCompositeOperation = 'source-over';
  }
  x.drawImage(p, 0, 0);
  o.cv = cv;
}
// 量人物附近背景和人物本身的平均顏色，算出要乘的倍數
function mergeGain(o) {
  const src = o.merge.src, bw = o.size, bh = o.size * o.cv.height / o.cv.width;
  const x0 = clamp(o.x - bw, 0, P.base.width - 2), y0 = clamp(o.y - bh, 0, P.base.height - 2), x1 = clamp(o.x + bw, x0 + 2, P.base.width), y1 = clamp(o.y + bh, y0 + 2, P.base.height);
  const avg = (cv, sx, sy, sw, sh) => {
    const c = mk(48, 48), x = c.getContext('2d'); x.drawImage(cv, sx, sy, sw, sh, 0, 0, 48, 48);
    const d = x.getImageData(0, 0, 48, 48).data, s = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { s[0] += museLin(d[i]); s[1] += museLin(d[i + 1]); s[2] += museLin(d[i + 2]); n++; }
    return s.map(v => v / Math.max(1, n) + 0.01);
  };
  const bg = avg(P.base, x0, y0, x1 - x0, y1 - y0), me = avg(src, 0, 0, src.width, src.height);
  // 亮度只跟一半、顏色跟大部分，人不會變得跟背景一樣灰
  const lb = (bg[0] + bg[1] + bg[2]) / 3, lm = (me[0] + me[1] + me[2]) / 3, lum = Math.pow(lb / lm, 0.5);
  o.merge.gain = [0, 1, 2].map(i => clamp(Math.pow(lum * (bg[i] / lb) / (me[i] / lm), 1 / 2.2), 0.55, 1.8));
}
async function mergeAdd() {
  if (!P.base) return;
  const f = (await pickFiles($('#fileImg'))).find(isImageFile);
  if (!f) return;
  let cv;
  try { cv = await fileToCanvas(f, 1600); } catch (e) { toast('無法讀取 ' + f.name); return; }
  let mask;
  try { mask = await aiMatte(cv, 'Xenova/modnet'); } catch (e) { aiErrorToast(e); return; }
  const cut = cloneCanvas(cv), cx = cut.getContext('2d');
  cx.globalCompositeOperation = 'destination-in'; cx.drawImage(mask, 0, 0);
  // 裁掉透明的地方
  const W = cut.width, H = cut.height, d = cx.getImageData(0, 0, W, H).data;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (d[(y * W + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) { toast('這張照片裡找不到人，換一張人比較清楚的照片'); return; }
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); x1 = Math.min(W - 1, x1 + 2); y1 = Math.min(H - 1, y1 + 2);
  const src = mk(x1 - x0 + 1, y1 - y0 + 1);
  src.getContext('2d').drawImage(cut, -x0, -y0);
  const BW = P.base.width, BH = P.base.height, ph = BH * 0.62, size = Math.min(BW * 0.8, ph * src.width / src.height);
  const o = { type: 'image', cv: src, x: BW / 2, y: BH - (size * src.height / src.width) * 0.55 - BH * 0.04, size, rot: 0, alpha: 1, merge: { src, amt: 70, shadow: 45, edge: 35, gain: [1, 1, 1] } };
  mergeBake(o); mergeGain(o); mergeBake(o);
  addObject(o);
  toast('已把人放進照片。拖曳可以移動，滑桿可以調大小、光線和影子。', 6000);
}
let mergeRaf = 0;
function mergeRebake(o) {
  if (mergeRaf) return;
  mergeRaf = requestAnimationFrame(() => { mergeRaf = 0; mergeBake(o); requestRender(); });
}
PANELS.merge = function (el) {
  el.append(h('h2', { text: '人物合成' }));
  el.append(h('p', { text: '選一張有人的照片，會自動把人去背放進這張照片，光線和顏色也會調成跟背景一樣。' }));
  el.append(h('button', { class: 'btn primary wide', id: 'mergeAddBtn', text: '選有人的照片', onclick: mergeAdd }));
  el.append(h('p', { class: 'hint', text: '第一次使用要下載約 25MB 的 AI 模型。放進來之後可以拖曳位置、調大小。' }));
};
{
  const _sticker = PANELS.sticker;
  PANELS.sticker = function (el) {
    const o = P.sel && P.sel.merge ? P.sel : null;
    if (!o) { _sticker(el); return; }
    el.append(h('h2', { text: '人物合成' }));
    const g = group(el, 'merge.adj', '融入背景', true);
    const set = (k, v) => { o.merge[k] = v; mergeRebake(o); };
    slider(g, { label: '光線、顏色融合', min: 0, max: 100, value: o.merge.amt, def: 70, fmt: v => v + '%', onStart: pushHistory, onInput: v => set('amt', v) });
    slider(g, { label: '腳下影子', min: 0, max: 100, value: o.merge.shadow, def: 45, fmt: v => v + '%', onStart: pushHistory, onInput: v => set('shadow', v) });
    slider(g, { label: '邊緣柔化', min: 0, max: 100, value: o.merge.edge, def: 35, fmt: v => v + '%', onStart: pushHistory, onInput: v => set('edge', v) });
    g.append(h('button', { class: 'btn wide', text: '照現在的位置重新配光線', title: '移動到亮暗不同的地方後按這裡', onclick: () => { pushHistory(); mergeGain(o); mergeBake(o); requestRender(); toast('已照現在位置的背景重新配光線'); } }));
    objSliders(group(el, 'merge.obj', '大小、旋轉', true), o, el);
    el.append(h('button', { class: 'btn wide', text: '再加一個人', onclick: mergeAdd }));
  };
}
(function () {
  PHOTO_TOOLS.push(['region', '圈選修改'], ['merge', '人物合成']);
  const g = PHOTO_GROUPS.find(x => x[0] === 'AI 工具');
  if (g) { const i = g[1].indexOf('remove'); g[1].splice(i < 0 ? g[1].length : i + 1, 0, 'region', 'merge'); }
  TOOL_ICONS.region = '<path d="M5 15c-1.5-4 1-9 6-10s9 2 8.5 6-5 6.5-9 6"/><path d="M7.5 18.5l2.5-2 2 3" /><path d="M13 9.5l1.5 1.5"/>';
  TOOL_ICONS.merge = '<circle cx="9" cy="7.5" r="2.6"/><path d="M4 19.5c.6-3.6 2.4-5.6 5-5.6s4.4 2 5 5.6"/><rect x="13.5" y="4" width="7" height="7" rx="1.5"/>';
})();

// ── 4. 環境音效：看畫面是海邊、森林、街道……自動配上合適的背景聲音 ──
const AMB_TYPES = [['waves', '海浪'], ['wind', '微風'], ['rain', '下雨'], ['birds', '森林鳥叫'], ['city', '街道車聲'], ['crowd', '人聲鼎沸'], ['night', '夜晚蟲鳴'], ['fire', '營火']];
function ambName(k) { return (AMB_TYPES.find(a => a[0] === k) || ['', '環境音'])[1]; }
function clipSnap(c) {
  const src = c.kind === 'video' && c.el.readyState < 2 ? VC : c.el;
  try { return museSmall(src, 96); } catch (e) { return null; }
}
// 只看顏色分布猜場景：上面藍是天空、下面藍是水、綠多是樹林、灰多是街道、很暗是夜晚
function guessScene(cv) {
  if (!cv) return 'wind';
  const w = cv.width, hh = cv.height, d = cv.getContext('2d').getImageData(0, 0, w, hh).data;
  let n = 0, lum = 0, green = 0, grey = 0, blueTop = 0, blueBot = 0, orange = 0, nt = 0, nb = 0;
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = 0.299 * r + 0.587 * g + 0.114 * b, sat = mx ? (mx - mn) / mx : 0;
    n++; lum += l;
    if (g > r + 8 && g >= b - 5 && sat > 0.15) green++;
    if (sat < 0.12 && l > 50 && l < 200) grey++;
    if (r > 170 && r > g + 30 && g > b + 15) orange++;
    const blue = b > r + 15 && b >= g - 10 && sat > 0.15;
    if (y < hh * 0.4) { nt++; if (blue) blueTop++; }
    if (y > hh * 0.55) { nb++; if (blue) blueBot++; }
  }
  lum /= n;
  if (lum < 60) return orange / n > 0.03 ? 'fire' : 'night';
  if (blueBot / nb > 0.25) return 'waves';
  if (green / n > 0.28) return 'birds';
  if (grey / n > 0.42) return 'city';
  if (blueTop / nt > 0.3) return 'wind';
  return 'crowd';
}
async function ambSynth(type, dur) {
  const sr = 32000, len = Math.max(1, Math.round(dur * sr)), ctx = new OfflineAudioContext(1, len, sr);
  const rnd = (a, b) => a + Math.random() * (b - a);
  const noise = (kind) => {
    const b = ctx.createBuffer(1, len, sr), d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; if (kind === 'brown') { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w; }
    const s = ctx.createBufferSource(); s.buffer = b; return s;
  };
  const filt = (type, f, q) => { const x = ctx.createBiquadFilter(); x.type = type; x.frequency.value = f; if (q) x.Q.value = q; return x; };
  const gain = v => { const g = ctx.createGain(); g.gain.value = v; return g; };
  const out = gain(1);
  out.gain.setValueAtTime(0, 0); out.gain.linearRampToValueAtTime(1, Math.min(1, dur / 4)); out.gain.setValueAtTime(1, Math.max(0, dur - 1)); out.gain.linearRampToValueAtTime(0, dur);
  out.connect(ctx.destination);
  const bed = (kind, ftype, f, q, v) => { const s = noise(kind), fl = filt(ftype, f, q), g = gain(v); s.connect(fl); fl.connect(g); g.connect(out); s.start(); return { s, fl, g }; };
  // 慢慢起伏的音量（海浪、風）
  const swell = (param, base, depth, period) => { for (let t = 0; t < dur; t += period / 8) param.setValueAtTime(Math.max(0, base + depth * Math.sin(t / period * Math.PI * 2 + 1.3)), t); };
  const blip = (t, f0, f1, d, v, type) => { const o = ctx.createOscillator(), g = gain(0); o.type = type || 'sine'; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + d); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(v, t + d * 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + d); o.connect(g); g.connect(out); o.start(t); o.stop(t + d + 0.02); };
  const click = (t, v, f) => { const s = noise('white'), fl = filt('bandpass', f, 1.2), g = gain(0); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03); s.connect(fl); fl.connect(g); g.connect(out); s.start(t, rnd(0, Math.max(0.01, dur - 0.1)), 0.05); };
  if (type === 'waves') {
    const a = bed('brown', 'lowpass', 700, 0, 0.5); swell(a.g.gain, 0.45, 0.35, 7);
    const b = bed('white', 'bandpass', 2200, 0.5, 0.05); swell(b.g.gain, 0.04, 0.04, 7);
  } else if (type === 'wind') {
    const a = bed('white', 'bandpass', 450, 0.7, 0.16); swell(a.g.gain, 0.14, 0.08, 5.3);
    for (let t = 0; t < dur; t += 0.5) a.fl.frequency.setValueAtTime(380 + 160 * Math.sin(t * 0.9) + 60 * Math.sin(t * 2.3), t);
    bed('brown', 'lowpass', 220, 0, 0.25);
  } else if (type === 'rain') {
    bed('white', 'highpass', 900, 0, 0.12); bed('brown', 'lowpass', 400, 0, 0.18);
    for (let t = 0; t < dur; t += rnd(0.01, 0.06)) click(t, rnd(0.05, 0.25), rnd(2500, 6000));
  } else if (type === 'birds') {
    const a = bed('white', 'bandpass', 500, 0.6, 0.05); swell(a.g.gain, 0.05, 0.02, 6);
    for (let t = rnd(0.2, 1); t < dur - 0.5; t += rnd(0.8, 2.6)) {
      const f = rnd(2600, 4200), k = Math.floor(rnd(2, 6));
      for (let j = 0; j < k; j++) blip(t + j * rnd(0.09, 0.15), f * rnd(0.9, 1.1), f * rnd(1.15, 1.5), rnd(0.05, 0.11), rnd(0.05, 0.12));
    }
  } else if (type === 'city') {
    bed('brown', 'lowpass', 300, 0, 0.45); bed('white', 'bandpass', 1200, 0.4, 0.02);
    for (let t = rnd(0, 2); t < dur - 1; t += rnd(2.5, 6)) {
      const s = noise('brown'), fl = filt('bandpass', 300, 0.8), g = gain(0), d = rnd(2.5, 4);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(rnd(0.5, 0.9), t + d / 2); g.gain.linearRampToValueAtTime(0, t + d);
      fl.frequency.setValueAtTime(500, t); fl.frequency.linearRampToValueAtTime(260, t + d);
      s.connect(fl); fl.connect(g); g.connect(out); s.start(t, rnd(0, Math.max(0.01, dur - d - 0.1)), d);
    }
  } else if (type === 'crowd') {
    for (let k = 0; k < 7; k++) {
      const a = bed('white', 'bandpass', rnd(300, 1100), 3, 0.035);
      for (let t = 0; t < dur; t += rnd(0.12, 0.3)) a.g.gain.setValueAtTime(rnd(0.005, 0.06), t);
    }
    bed('brown', 'lowpass', 400, 0, 0.12);
  } else if (type === 'night') {
    bed('brown', 'lowpass', 250, 0, 0.12);
    const f = rnd(4300, 4800);
    for (let t = 0.3; t < dur - 0.3; t += rnd(0.5, 0.9)) for (let j = 0; j < 3; j++) blip(t + j * 0.045, f, f * 0.98, 0.03, 0.05, 'triangle');
    for (let t = 0.6; t < dur - 0.3; t += rnd(0.7, 1.3)) for (let j = 0; j < 4; j++) blip(t + j * 0.04, f * 0.85, f * 0.84, 0.025, 0.03, 'triangle');
  } else if (type === 'fire') {
    const a = bed('brown', 'lowpass', 500, 0, 0.5); swell(a.g.gain, 0.45, 0.12, 2.7);
    for (let t = 0; t < dur; t += rnd(0.03, 0.35)) click(t, rnd(0.1, 0.6), rnd(1500, 5000));
  }
  const buf = await ctx.startRendering(), d = buf.getChannelData(0);
  // 各種聲音的大小拉齊：鳥叫、蟲鳴本來很小聲
  let pk = 0, q = 0;
  for (let i = 0; i < d.length; i++) { pk = Math.max(pk, Math.abs(d[i])); q += d[i] * d[i]; }
  const k = Math.min(0.1 / Math.max(1e-4, Math.sqrt(q / d.length)), 0.95 / Math.max(1e-4, pk));
  for (let i = 0; i < d.length; i++) d[i] *= k;
  return pcmToWav(d, sr);
}
async function addAmbient(type, start, dur, vol) {
  const blob = await ambSynth(type, Math.min(dur, 120));
  const v = await addVoice(blob, ambName(type), 'amb', start);
  v.amb = type; v.vol = vol == null ? 0.35 : vol; setGain(v.el, v.vol);
  return v;
}
async function autoAmbient(only) {
  if (!V.clips.length) { toast('先加入影片或圖片'); return; }
  pause();
  aiStatus('正在看畫面，配上環境音效…', 0.4);
  try {
    // 先移除之前自動配的環境音，重配一次
    V.voices = V.voices.filter(v => { if (v.kind === 'amb') { v.el.pause(); return false; } return true; });
    const segs = [];
    let t = 0;
    for (const c of V.clips) {
      const k = only || guessScene(clipSnap(c)), d = clipDur(c), last = segs[segs.length - 1];
      if (last && last.type === k) last.dur += d; else segs.push({ type: k, start: t, dur: d });
      t += d;
    }
    for (const s of segs) if (s.dur >= 0.5) await addAmbient(s.type, s.start, s.dur);
    V.selVoice = null; rebuildTL(); vPanel();
    toast('已配上環境音效：' + [...new Set(segs.map(s => ambName(s.type)))].join('、') + '。點時間軸上的聲音條可以換種類或調音量。', 6000);
  } catch (e) { console.warn(e); toast('環境音效產生失敗，請再試一次'); }
  finally { aiStatus(null); }
}
async function swapAmbient(v, type) {
  pause();
  const i = V.voices.indexOf(v);
  if (i < 0) return;
  v.el.pause(); V.voices.splice(i, 1);
  const n = await addAmbient(type, v.start, v.dur, v.vol);
  V.selVoice = n.id; rebuildTL(); vPanel();
}

// ── 5. 一句話剪輯：打一句話，一次套用到整支影片 ──
const VCMD = { last: null, text: '' };
const VCMD_EX = [['淡化＋配樂小聲', '每段加淡化轉場、配樂小聲一點'], ['直式＋字幕', '做成直式，加上字幕'], ['黑白＋標題', '全部黑白，開頭寫「我們的夏天」'], ['剪停頓＋降噪', '剪掉停頓，原音降噪']];
function vcmdSnap() { return { st: vState(), mvol: V.music ? V.music.vol : null, voices: V.voices.slice(), duck: V.duck }; }
function vcmdUndo() {
  const s = VCMD.last;
  if (!s) return;
  VCMD.last = null;
  for (const v of V.voices) if (!s.voices.includes(v)) v.el.pause();
  V.voices = s.voices.slice(); V.duck = s.duck;
  if (V.music && s.mvol != null) { V.music.vol = s.mvol; setGain(V.music.el, s.mvol); }
  vRestore(s.st); vCommit();
  toast('已復原剛才的指令');
}
function vcmdParse(text) {
  const acts = [], miss = [];
  const transOf = c => V_TRANS.find(([k, l]) => k !== 'none' && c.includes(l));
  for (const c of aicClauses(text)) {
    const before = acts.length, s = aicStrength(c), q = c.match(/[「『“"]([^」』”"]+)[」』”"]/);
    // 比例
    if (/直式|直的|直版|9[:：比]16|限動|限時動態|reels|shorts|抖音/i.test(c)) acts.push(['aspect', '9:16', '直式']);
    else if (/橫式|橫的|橫版|16[:：比]9|youtube/i.test(c)) acts.push(['aspect', '16:9', '橫式']);
    else if (/方形|正方|1[:：比]1/.test(c)) acts.push(['aspect', '1:1', '方形']);
    else if (/4[:：比]5/.test(c)) acts.push(['aspect', '4:5', '4:5']);
    // 開頭標題
    if (q && /標題|開頭|片頭|寫|打上|加上|文字|字卡/.test(c)) acts.push(['title', q[1], '開頭文字「' + q[1] + '」']);
    // 配樂、原音
    if (/配樂|音樂|背景音/.test(c) && !/環境音/.test(c)) {
      if (/不要|拿掉|刪掉|移除|關掉|靜音/.test(c)) acts.push(['mvol', 0, '配樂靜音']);
      else if (/小聲|低一點|降低|輕一點/.test(c)) acts.push(['mvol', Math.max(0.05, 0.6 - 0.25 * s), '配樂小聲']);
      else if (/大聲|高一點|提高|重一點/.test(c)) acts.push(['mvol', Math.min(1.5, 0.7 + 0.3 * s), '配樂大聲']);
      if (/卡點|節拍|節奏/.test(c)) acts.push(['beat', /每\s*4|四拍/.test(c) ? 4 : 2, '跟著節拍換畫面']);
    } else if (/卡點|跟著節拍|配合節拍|踩點/.test(c)) acts.push(['beat', /每\s*4|四拍/.test(c) ? 4 : 2, '跟著節拍換畫面']);
    if (/原音|原聲|影片的?聲音|現場聲|人聲/.test(c) && !/降噪|雜音/.test(c)) {
      if (/不要|拿掉|靜音|關掉|消音/.test(c)) acts.push(['cvol', 0, '原音靜音']);
      else if (/小聲|低一點|降低/.test(c)) acts.push(['cvol', 0.5, '原音小聲']);
      else if (/大聲|高一點|提高/.test(c)) acts.push(['cvol', 1.5, '原音大聲']);
    }
    if (/降噪|雜音|噪音|風聲/.test(c)) acts.push(['denoise', 1, '人聲降噪']);
    if (/環境音|音效/.test(c)) acts.push(['amb', 1, '環境音效']);
    // 字幕
    if (/字幕|上字/.test(c) && !/不要|拿掉/.test(c)) acts.push(['caption', 1, '自動上字幕']);
    // 轉場
    const tr = transOf(c);
    if (/轉場|切換|每段|片段之間|段落之間/.test(c) && (tr || /淡/.test(c))) acts.push(['trans', tr ? tr[0] : 'fade', '每段加' + (tr ? tr[1] : '淡化') + '轉場']);
    else if (/淡入|淡出|淡化/.test(c)) {
      if (/開頭|淡入/.test(c)) acts.push(['fadein', 1, '開頭淡入']);
      if (/結尾|最後|淡出/.test(c)) acts.push(['fadeout', 1, '結尾淡出']);
      if (!/開頭|淡入|結尾|最後|淡出/.test(c) || /每|全部/.test(c)) acts.push(['trans', 'fade', '每段加淡化轉場']);
    } else if (tr && !/特效/.test(c) && !V_FX.some(([k, l]) => k !== 'none' && c.includes(l.replace(/\s/g, '')))) acts.push(['trans', tr[0], '每段加' + tr[1] + '轉場']);
    // 特效（名稱完全對到才算）
    const cc = c.replace(/\s/g, '');
    const fx = V_FX.find(([k, l]) => k !== 'none' && cc.includes(l.replace(/\s/g, ''))) || (/特效|效果/.test(c) ? V_FX.find(([k, l]) => k !== 'none' && cc.includes(l.replace(/\s/g, '').slice(0, 2))) : null);
    if (fx && !/轉場/.test(c)) acts.push(['fx', fx[0], '特效「' + fx[1] + '」']);
    // 濾鏡
    const FL = [[/不要濾鏡|原片|拿掉濾鏡/, 'none'], [/黑白/, 'bw'], [/復古|懷舊/, 'vintage'], [/電影感|膠片|底片/, 'film'], [/鮮豔|鮮艷|飽和/, 'vivid'], [/清新|日系/, 'fresh'], [/暖/, 'warm'], [/冷/, 'cool']];
    const fl = !fx || fx[0] !== 'vhs' ? FL.find(([re]) => re.test(c)) : null;
    if (fl && !(fx && fl[1] === 'film')) acts.push(['filter', fl[1], '濾鏡「' + V_FILTERS.find(f => f[0] === fl[1])[1] + '」']);
    // 速度、圖片長度
    const sp = c.match(/(\d+(?:\.\d+)?)\s*倍/);
    if (sp && /速|快|慢|倍/.test(c)) acts.push(['speed', clamp(+sp[1] * (/慢/.test(c) && +sp[1] > 1 ? 1 / (+sp[1] * +sp[1]) : 1), 0.25, 3), '速度 ' + sp[1] + ' 倍']);
    else if (/加快|快轉|快一點/.test(c)) acts.push(['speed', 1.5, '加快速度']);
    else if (/放慢|慢一點|慢速/.test(c) && !/動作/.test(c)) acts.push(['speed', 0.5, '放慢速度']);
    const im = c.match(/(?:圖片|照片|每張).*?(\d+(?:\.\d+)?)\s*秒/);
    if (im) acts.push(['imgdur', clamp(+im[1], 0.5, 15), '圖片各 ' + im[1] + ' 秒']);
    // 其他
    if (/停頓|贅字|空白|沒說話/.test(c)) acts.push(['cut', 1, '剪掉停頓']);
    if (/防手震|穩定|晃/.test(c)) acts.push(['stab', 1, '防手震']);
    if (/美顏|磨皮|美白/.test(c)) acts.push(['beauty', 1, '美顏']);
    if (/清晰|銳利|畫質/.test(c)) acts.push(['clar', 1, '畫面清晰']);
    if (acts.length === before) miss.push(c);
  }
  return { acts, miss };
}
async function vcmdRun(text) {
  if (!V.clips.length) { toast('先加入影片或圖片'); return; }
  const { acts, miss } = vcmdParse(text);
  if (!acts.length) { toast('看不懂這句話，可以參考下面的例子再試一次', 4500); return; }
  pause();
  VCMD.last = vcmdSnap(); VCMD.text = text;
  const done = [], later = [], vids = V.clips.filter(c => c.kind === 'video');
  for (const [k, v, label] of acts) {
    if (k === 'aspect') { V.aspect = v; setVideoSize(); }
    else if (k === 'title') {
      const c = V.clips[0], tx = { id: ++vid, clip: c.id, at: c.kind === 'video' ? c.in : 0, dur: Math.min(3, clipDur(c)) * (c.kind === 'video' ? c.speed : 1), text: v, pos: 'center', size: 10, color: '#ffffff' };
      V.texts.push(tx);
    }
    else if (k === 'mvol') { if (!V.music) { miss.push(label + '（還沒有配樂）'); continue; } V.music.vol = v; setGain(V.music.el, v); }
    else if (k === 'cvol') { if (!vids.length) continue; for (const c of vids) c.vol = v; }
    else if (k === 'trans') V.clips.forEach((c, i) => { if (i > 0) c.trans = v; });
    else if (k === 'fadein') V.clips[0].fadeIn = true;
    else if (k === 'fadeout') V.clips[V.clips.length - 1].fadeOut = true;
    else if (k === 'filter') for (const c of V.clips) c.filter = v;
    else if (k === 'fx') for (const c of V.clips) c.fx = v;
    else if (k === 'speed') { if (!vids.length) continue; for (const c of vids) c.speed = v; }
    else if (k === 'imgdur') { const ims = V.clips.filter(c => c.kind === 'image'); if (!ims.length) continue; for (const c of ims) c.out = c.in + v; }
    else if (k === 'beauty') for (const c of V.clips) c.beauty = { smooth: 55, white: 30 };
    else if (k === 'clar') for (const c of V.clips) c.clar = { sh: 55, dn: 35 };
    else { later.push([k, v]); }
    done.push(label);
  }
  rebuildTL(); drawFrame(); vCommit(); vPanel();
  // 要花時間的（AI 處理）放在最後依序做
  for (const [k, v] of later) {
    try {
      if (k === 'caption') { let n = 0; for (const c of vids) if (c.file && c.capOn !== false) { queueCaptions(c); n++; } if (!n) toast('沒有可以辨識的影片聲音'); }
      else if (k === 'beat') { if (V.music) await beatSync(v); else toast('要先加入配樂才能卡點'); }
      else if (k === 'cut') { if (vids.length) await cutPausesUI(vids, V.gapLen || 0.7); }
      else if (k === 'stab') { if (vids.length) await stabilizeClips(vids, 'mid'); }
      else if (k === 'denoise') { for (const c of vids) if (!(c.afx && c.afx.dn)) await setClipAfx(c, { dn: true }); }
      else if (k === 'amb') await autoAmbient();
    } catch (e) { console.warn(e); }
  }
  vPanel();
  toast('已完成：' + [...new Set(done)].join('、') + (miss.length ? '。看不懂：' + miss.join('、') : ''), 7000);
}
function vcmdGroup(root, at) {
  const g = group(root, 'proj.cmd', '一句話剪輯', true);
  if (at) { const det = g.closest('details') || g; at.after(det); }
  const ta = h('textarea', { id: 'vcmdText', rows: 2, maxlength: 200, placeholder: '例如：每段加淡化、配樂小聲一點、上字幕、做成直式' });
  ta.value = VCMD.text;
  g.append(ta);
  g.append(h('button', { class: 'btn primary wide', id: 'vcmdGo', text: '照這句話剪', onclick: () => { VCMD.text = ta.value; vcmdRun(ta.value); } }));
  g.append(h('div', { class: 'btn-row two' }, VCMD_EX.map(([l, t]) => h('button', { class: 'btn', text: l, title: t, onclick: () => { ta.value = t; VCMD.text = t; } }))));
  if (VCMD.last) g.append(h('button', { class: 'btn wide', id: 'vcmdUndo', text: '復原剛才的指令', onclick: vcmdUndo }));
}

// ── 剪輯面板：加上一句話剪輯、照參考照片調色、環境音效 ──
{
  const _vPanel = vPanel;
  vPanel = function () {
    _vPanel();
    try { musePanel(); } catch (e) { console.warn(e); }
  };
}
function musePanel() {
  if (MODE !== 'video') return;
  const root = $('#videoPanel');
  const clip = V.sel && !V.selText && !V.selVoice && !V.selOver ? V.clips.find(c => c.id === V.sel) : null;
  const voice = !clip && !V.selText ? V.voices.find(v => v.id === V.selVoice) : null;
  if (clip) {
    const det = $$('#videoPanel details.group').find(d => (d.querySelector('summary') || {}).textContent === '濾鏡與色彩');
    if (det) det.querySelector('.group-body').append(h('button', { class: 'btn wide', id: 'clipRefColor', text: '照參考照片調色', title: '選一張喜歡色調的照片，把這段調成一樣的感覺', onclick: () => clipRefColor(clip) }));
    return;
  }
  if (voice) {
    if (voice.kind !== 'amb') return;
    const del = [...root.querySelectorAll('button.danger')].pop();
    const box = h('div', {});
    box.append(h('h3', { text: '換成其他環境音' }));
    chips(box, AMB_TYPES, voice.amb || '', v => swapAmbient(voice, v));
    if (del) del.before(box); else root.append(box);
    return;
  }
  if (V.selText || V.selOver) return;
  const h2 = [...root.querySelectorAll('h2')].find(x => x.textContent === '影片設定');
  if (!h2) return;
  if (V.clips.length) vcmdGroup(root, h2);
  const snd = [...root.querySelectorAll('h3')].find(x => x.textContent === '加入聲音');
  const row = snd && snd.nextElementSibling;
  if (row) row.after(h('button', { class: 'btn wide', id: 'ambBtn', text: V.voices.some(v => v.kind === 'amb') ? '重新配環境音效' : '環境音效（看畫面自動配）', title: '依畫面是海邊、森林、街道、夜晚……自動配上背景聲音', onclick: () => autoAmbient() }));
}

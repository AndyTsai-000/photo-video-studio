// 付費軟體級的修圖功能：
//   美顏：一鍵去痘去斑（直接修照片）、黑眼圈淡化、牙齒美白（算圖時套用）
//   調整：局部調整（只調人物／背景／天空）
//   濾鏡：匯入 .cube 調色檔（LUT），剪輯也能用
//   去背：一次去背很多張
//   貼文模板：IG 貼文、限動、促銷海報，照片自動放進版型、文字可以直接改
const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const BLEM0 = () => ({ dark: 0, teeth: 0 });
const LOCAL0 = () => ({ target: 'person', person: { b: 0, s: 0, t: 0 }, bg: { b: 0, s: 0, t: 0 }, sky: { b: 0, s: 0, t: 0 } });
P.blem = BLEM0(); P.local = LOCAL0(); P.lut = null; P.tpl = null;

// 復原、草稿、開新照片都要帶上新的設定
{
  const _snap = snapshot, _rest = restore, _set = setPhotoImage, _pro = proPass;
  snapshot = function () {
    const s = _snap();
    s.blem = { ...P.blem }; s.local = JSON.parse(JSON.stringify(P.local)); s.lut = P.lut ? { ...P.lut } : null; s.tpl = P.tpl ? { ...P.tpl } : null;
    return s;
  };
  restore = function (s) {
    _rest(s);
    P.blem = { ...BLEM0(), ...(s.blem || {}) };
    P.local = s.local ? JSON.parse(JSON.stringify(s.local)) : LOCAL0();
    P.lut = s.lut ? { ...s.lut } : null; P.tpl = s.tpl ? { ...s.tpl } : null;
  };
  setPhotoImage = function (src) { P.blem = BLEM0(); P.local = LOCAL0(); P.lut = null; P.tpl = null; return _set(src); };
  proPass = function (wc, s) {
    wc = _pro(wc, s);
    localPass(wc);
    if (P.blem.dark || P.blem.teeth) {
      const faces = facesFor(P.base);
      if (faces && faces.length) for (const f of faces) blemPass(wc, f, s);
    }
    return wc;
  };
}
// 草稿的「有沒有改過」比對要包含新設定
function paidPhotoSig() { return JSON.stringify([P.blem, P.local, P.lut && [P.lut.name, P.lut.amt], P.tpl && [P.tpl.key, P.tpl.size, P.tpl.pal]]); }

// ── 黑眼圈、牙齒：算圖時在臉的那一小塊處理 ──
const LOWER_L = [33, 7, 163, 144, 145, 153, 154, 155, 133], LOWER_R = [362, 382, 381, 380, 374, 373, 390, 249, 263];
function blemPass(wc, f, s) {
  const p = i => ({ x: f[i].x * s, y: f[i].y * s }), ctx = wc.getContext('2d'), W = wc.width, H = wc.height;
  const fw = dist(p(234), p(454));
  if (P.blem.dark) {
    const amt = P.blem.dark / 100;
    for (const [lower, a, b] of [[LOWER_L, 33, 133], [LOWER_R, 362, 263]]) {
      const A = p(a), B = p(b), ew = dist(A, B), ang = Math.atan2(B.y - A.y, B.x - A.x), n = { x: -Math.sin(ang), y: Math.cos(ang) };
      const lid = lower.map(p), lc = { x: lid.reduce((t, q) => t + q.x, 0) / lid.length, y: lid.reduce((t, q) => t + q.y, 0) / lid.length };
      const c = { x: lc.x + n.x * ew * 0.3, y: lc.y + n.y * ew * 0.3 }, rx = ew * 0.62, ry = ew * 0.27;
      const ck = { x: lc.x + n.x * ew * 0.95, y: lc.y + n.y * ew * 0.95 }, cr = ew * 0.2;
      const x0 = Math.max(0, Math.floor(Math.min(c.x - rx, ck.x - cr))), y0 = Math.max(0, Math.floor(Math.min(c.y - rx, ck.y - cr)));
      const x1 = Math.min(W, Math.ceil(Math.max(c.x + rx, ck.x + cr))), y1 = Math.min(H, Math.ceil(Math.max(c.y + rx, ck.y + cr)));
      if (x1 - x0 < 3 || y1 - y0 < 3) continue;
      const id = ctx.getImageData(x0, y0, x1 - x0, y1 - y0), d = id.data, bw = x1 - x0, ca = Math.cos(ang), sa = Math.sin(ang);
      const m = new Float32Array(bw * (y1 - y0)), area = [0, 0, 0, 0], cheek = [0, 0, 0, 0];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const k = (y - y0) * bw + (x - x0), dx = x - c.x, dy = y - c.y, u = (dx * ca + dy * sa) / rx, v = (-dx * sa + dy * ca) / ry, e = u * u + v * v;
        const w = e < 1 ? Math.pow(1 - e, 1.4) : 0;
        m[k] = w;
        if (w > 0) { area[0] += d[k * 4] * w; area[1] += d[k * 4 + 1] * w; area[2] += d[k * 4 + 2] * w; area[3] += w; }
        if ((x - ck.x) ** 2 + (y - ck.y) ** 2 < cr * cr) { cheek[0] += d[k * 4]; cheek[1] += d[k * 4 + 1]; cheek[2] += d[k * 4 + 2]; cheek[3]++; }
      }
      if (!area[3] || !cheek[3]) continue;
      const gain = [0, 1, 2].map(i => clamp((cheek[i] / cheek[3]) / Math.max(1, area[i] / area[3]), 1, 1.45));
      for (let k = 0; k < m.length; k++) {
        if (!m[k]) continue;
        const t = m[k] * amt;
        for (let i = 0; i < 3; i++) d[k * 4 + i] = Math.min(255, d[k * 4 + i] * (1 + (gain[i] - 1) * t));
      }
      ctx.putImageData(id, x0, y0);
    }
  }
  if (P.blem.teeth) {
    const amt = P.blem.teeth / 100, pts = LIP_IN.map(p);
    const x0 = Math.max(0, Math.floor(Math.min(...pts.map(q => q.x)) - 2)), y0 = Math.max(0, Math.floor(Math.min(...pts.map(q => q.y)) - 2));
    const x1 = Math.min(W, Math.ceil(Math.max(...pts.map(q => q.x)) + 2)), y1 = Math.min(H, Math.ceil(Math.max(...pts.map(q => q.y)) + 2));
    if (x1 - x0 > 3 && y1 - y0 > 2) {
      const bw = x1 - x0, bh = y1 - y0, M = mk(bw, bh), mx = M.getContext('2d');
      if (HAS_FILTER) mx.filter = 'blur(' + Math.max(0.6, fw * 0.004).toFixed(1) + 'px)';
      mx.fillStyle = '#fff'; mx.beginPath(); pts.forEach((q, i) => (i ? mx.lineTo(q.x - x0, q.y - y0) : mx.moveTo(q.x - x0, q.y - y0))); mx.closePath(); mx.fill();
      const md = mx.getImageData(0, 0, bw, bh).data, id = ctx.getImageData(x0, y0, bw, bh), d = id.data;
      for (let k = 0; k < bw * bh; k++) {
        const mm = md[k * 4 + 3] / 255;
        if (!mm) continue;
        const r = d[k * 4], g = d[k * 4 + 1], b = d[k * 4 + 2], L = (r + g + b) / 765, red = r - (g + b) / 2;
        // 牙齒：比較亮、不偏紅（嘴唇、牙齦、舌頭偏紅，不能動）
        const w = mm * amt * clamp((L - 0.28) / 0.2, 0, 1) * (1 - clamp((red - 22) / 40, 0, 1));
        if (w <= 0) continue;
        const yel = Math.max(0, (r + g) / 2 - b);
        let nb = b + yel * 0.75 * w, nr = r, ng = g;
        nr += (255 - nr) * 0.13 * w; ng += (255 - ng) * 0.13 * w; nb += (255 - nb) * 0.13 * w;
        d[k * 4] = nr; d[k * 4 + 1] = ng; d[k * 4 + 2] = Math.min(255, nb);
      }
      ctx.putImageData(id, x0, y0);
    }
  }
}

// ── 一鍵去痘、去斑：找出臉上比周圍暗或紅的小點，用旁邊的皮膚補上（直接改照片，可以復原） ──
function acneFace(cv, f) {
  const fw = dist(f[234], f[454]), ov = FACE_OVAL.map(i => f[i]);
  const bx0 = Math.max(0, Math.floor(Math.min(...ov.map(q => q.x)))), by0 = Math.max(0, Math.floor(Math.min(...ov.map(q => q.y))));
  const bx1 = Math.min(cv.width, Math.ceil(Math.max(...ov.map(q => q.x)))), by1 = Math.min(cv.height, Math.ceil(Math.max(...ov.map(q => q.y))));
  if (bx1 - bx0 < 20 || by1 - by0 < 20) return 0;
  const k = Math.min(1, 640 / fw), W = Math.max(8, Math.round((bx1 - bx0) * k)), H = Math.max(8, Math.round((by1 - by0) * k)), F = fw * k;
  const P2 = q => ({ x: (q.x - bx0) * k, y: (q.y - by0) * k });
  const work = mk(W, H), wx = work.getContext('2d', { willReadFrequently: true });
  wx.imageSmoothingQuality = 'high'; wx.drawImage(cv, bx0, by0, bx1 - bx0, by1 - by0, 0, 0, W, H);
  // 皮膚範圍：臉的輪廓，扣掉眼睛、眉毛、嘴巴、鼻孔
  const S = mk(W, H), sx = S.getContext('2d', { willReadFrequently: true });
  sx.fillStyle = '#fff'; sx.beginPath(); FACE_OVAL.forEach((i, n) => { const q = P2(f[i]); n ? sx.lineTo(q.x, q.y) : sx.moveTo(q.x, q.y); }); sx.closePath(); sx.fill();
  sx.globalCompositeOperation = 'destination-out'; sx.fillStyle = '#000'; sx.strokeStyle = '#000'; sx.lineCap = sx.lineJoin = 'round';
  for (const [a, b] of [[33, 133], [362, 263]]) { const A = P2(f[a]), B = P2(f[b]), ew = Math.hypot(B.x - A.x, B.y - A.y); sx.beginPath(); sx.ellipse((A.x + B.x) / 2, (A.y + B.y) / 2, ew * 0.85, ew * 0.55, Math.atan2(B.y - A.y, B.x - A.x), 0, Math.PI * 2); sx.fill(); }
  sx.lineWidth = F * 0.07;
  for (const br of [BROW_L, BROW_R]) { sx.beginPath(); br.forEach((i, n) => { const q = P2(f[i]); n ? sx.lineTo(q.x, q.y) : sx.moveTo(q.x, q.y); }); sx.stroke(); }
  sx.lineWidth = F * 0.035; sx.beginPath(); LIP_OUT.forEach((i, n) => { const q = P2(f[i]); n ? sx.lineTo(q.x, q.y) : sx.moveTo(q.x, q.y); }); sx.closePath(); sx.fill(); sx.stroke();
  for (const i of [98, 327, 2, 64, 294]) { const q = P2(f[i]); sx.beginPath(); sx.arc(q.x, q.y, F * 0.05, 0, Math.PI * 2); sx.fill(); }
  const img = wx.getImageData(0, 0, W, H).data, sk = sx.getImageData(0, 0, W, H).data, N = W * H;
  // 只用皮膚算周圍的平均（把非皮膚設成透明再模糊，讀回來的顏色就是皮膚的平均）
  const avg = (alphaFn, r) => {
    const c = mk(W, H), x = c.getContext('2d', { willReadFrequently: true }), id = x.createImageData(W, H);
    for (let i = 0; i < N; i++) { id.data[i * 4] = img[i * 4]; id.data[i * 4 + 1] = img[i * 4 + 1]; id.data[i * 4 + 2] = img[i * 4 + 2]; id.data[i * 4 + 3] = alphaFn(i); }
    x.putImageData(id, 0, 0);
    return blurCanvas(c, r).getContext('2d').getImageData(0, 0, W, H).data;
  };
  const skinOk = i => { const r = img[i * 4], g = img[i * 4 + 1], b = img[i * 4 + 2], cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b; return cr > 128 && cr < 185 && cb > 72 && cb < 135; };
  const isSkin = new Uint8Array(N);
  for (let i = 0; i < N; i++) isSkin[i] = sk[i * 4 + 3] > 200 && skinOk(i) ? 1 : 0;
  const bl = avg(i => isSkin[i] ? 255 : 0, F * 0.025);
  const score = new Float32Array(N);
  let sum = 0, sum2 = 0, cnt = 0;
  for (let i = 0; i < N; i++) {
    if (!isSkin[i] || bl[i * 4 + 3] < 40) continue;
    const Y = 0.299 * img[i * 4] + 0.587 * img[i * 4 + 1] + 0.114 * img[i * 4 + 2], BY = 0.299 * bl[i * 4] + 0.587 * bl[i * 4 + 1] + 0.114 * bl[i * 4 + 2];
    const cr = 0.5 * img[i * 4] - 0.418688 * img[i * 4 + 1] - 0.081312 * img[i * 4 + 2], bcr = 0.5 * bl[i * 4] - 0.418688 * bl[i * 4 + 1] - 0.081312 * bl[i * 4 + 2];
    const s2 = (BY - Y) + 1.3 * (cr - bcr);
    score[i] = s2; sum += s2; sum2 += s2 * s2; cnt++;
  }
  if (!cnt) return 0;
  const mean = sum / cnt, sd = Math.sqrt(Math.max(0, sum2 / cnt - mean * mean)), T = Math.max(8, mean + 2.4 * sd);
  const cand = new Uint8Array(N);
  for (let i = 0; i < N; i++) cand[i] = isSkin[i] && score[i] > T ? 1 : 0;
  // 連在一起的點算一顆：太小是雜訊、太大是陰影或五官、太長是皺紋或髮絲，都不處理
  const lab = new Int32Array(N), hole = new Uint8Array(N), minA = Math.max(3, (F * 0.004) ** 2), maxA = Math.PI * (F * 0.032) ** 2;
  let found = 0;
  for (let i = 0; i < N; i++) {
    if (!cand[i] || lab[i]) continue;
    const st = [i], pix = []; lab[i] = 1;
    let x0 = W, y0 = H, x1 = 0, y1 = 0;
    while (st.length) {
      const c = st.pop(), cx = c % W, cy = (c - cx) / W;
      pix.push(c); if (cx < x0) x0 = cx; if (cx > x1) x1 = cx; if (cy < y0) y0 = cy; if (cy > y1) y1 = cy;
      for (const nb of [c - 1, c + 1, c - W, c + W]) {
        if (nb < 0 || nb >= N || lab[nb] || !cand[nb]) continue;
        if ((nb === c - 1 && cx === 0) || (nb === c + 1 && cx === W - 1)) continue;
        lab[nb] = 1; st.push(nb);
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (pix.length < minA || pix.length > maxA || Math.max(bw, bh) > 3.2 * Math.min(bw, bh) + 2 || pix.length < bw * bh * 0.25) continue;
    found++;
    const R = Math.max(2, Math.round(F * 0.006 + Math.sqrt(pix.length) * 0.25));
    for (const c of pix) {
      const cx = c % W, cy = (c - cx) / W;
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        if (dx * dx + dy * dy > R * R) continue;
        const xx = cx + dx, yy = cy + dy;
        if (xx >= 0 && yy >= 0 && xx < W && yy < H) hole[yy * W + xx] = 1;
      }
    }
  }
  if (!found) return 0;
  // 補色：用周圍（不含痘痘）的皮膚平均；再借旁邊一塊皮膚的紋理，才不會補成一片光滑的色塊
  const fill = avg(i => (isSkin[i] && !hole[i]) ? 255 : 0, F * 0.018);
  const fine = blurCanvas(work, Math.max(1, F * 0.004)).getContext('2d').getImageData(0, 0, W, H).data;
  const off = Math.max(4, Math.round(F * 0.05));
  const out = mk(W, H), ox = out.getContext('2d'), od = ox.createImageData(W, H);
  for (let i = 0; i < N; i++) {
    if (!hole[i]) continue;
    const x = i % W, y = (i - x) / W;
    let j = -1;
    for (const [dx, dy] of [[off, 0], [-off, 0], [0, off], [0, -off], [off, off], [-off, -off]]) {
      const xx = x + dx, yy = y + dy;
      if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
      const q = yy * W + xx;
      if (isSkin[q] && !hole[q]) { j = q; break; }
    }
    for (let ch = 0; ch < 3; ch++) {
      const tex = j >= 0 ? (img[j * 4 + ch] - fine[j * 4 + ch]) * 0.85 : 0;
      od.data[i * 4 + ch] = (fill[i * 4 + 3] > 10 ? fill[i * 4 + ch] : img[i * 4 + ch]) + tex;
    }
    od.data[i * 4 + 3] = 255;
  }
  ox.putImageData(od, 0, 0);
  // 邊緣柔化：遮罩模糊一點再貼回原圖大小
  const soft = mk(W, H), so = soft.getContext('2d');
  if (HAS_FILTER) so.filter = 'blur(' + Math.max(0.8, F * 0.0035).toFixed(1) + 'px)';
  so.drawImage(out, 0, 0);
  so.filter = 'none';
  so.globalCompositeOperation = 'destination-over'; so.drawImage(out, 0, 0);   // 模糊後邊緣變透明的地方補回去
  const hm = mk(W, H), hx = hm.getContext('2d'), hd = hx.createImageData(W, H);
  for (let i = 0; i < N; i++) if (hole[i]) hd.data[i * 4 + 3] = 255;
  hx.putImageData(hd, 0, 0);
  const hb = blurCanvas(hm, Math.max(0.8, F * 0.004));
  const fin = mk(W, H), fx = fin.getContext('2d');
  fx.drawImage(soft, 0, 0); fx.globalCompositeOperation = 'destination-in'; fx.drawImage(hb, 0, 0);
  const cx2 = cv.getContext('2d');
  cx2.imageSmoothingQuality = 'high';
  cx2.drawImage(fin, 0, 0, W, H, bx0, by0, bx1 - bx0, by1 - by0);
  return found;
}
async function acneRemove() {
  const base = P.base;
  let faces;
  try { aiStatus('正在找臉…', 1); faces = await ensureFaces(base); } finally { aiStatus(null); }
  if (P.base !== base) return;
  if (!faces || !faces.length) { toast('這張照片找不到臉'); return; }
  aiStatus('正在找出痘痘和斑點…', 1);
  await new Promise(r => setTimeout(r, 30));
  const cv = cloneCanvas(base);
  let n = 0;
  try { for (const f of faces) n += acneFace(cv, f); } finally { aiStatus(null); }
  if (!n) { toast('沒有找到明顯的痘痘或斑點'); return; }
  pushHistory();
  P.base = cv;
  PRO.facesFor = cv; PRO.faces = faces; PRO.facesJobFor = cv;   // 臉的位置沒變，不用重找
  requestRender(); showTool('beauty');
  toast('已去掉 ' + n + ' 處痘痘、斑點。按住「看原圖」可以比較，不滿意可以按復原。', 5000);
}
{
  const _beauty = PANELS.beauty;
  PANELS.beauty = function (el) {
    _beauty(el);
    const faces = facesFor(P.base), noFace = faces && !faces.length;
    const g = group(el, 'beauty.blem', '去痘、黑眼圈、牙齒美白' + (P.blem.dark || P.blem.teeth ? '（已開啟）' : ''));
    if (noFace) { g.append(h('p', { class: 'warn', text: '這張照片找不到臉。' })); return; }
    g.append(h('button', { class: 'btn primary wide', text: '一鍵去痘、去斑', onclick: acneRemove }));
    slider(g, { label: '黑眼圈淡化', min: 0, max: 100, value: P.blem.dark, def: 0, onStart: pushHistory, onInput: v => { P.blem.dark = v; requestRender(); } });
    slider(g, { label: '牙齒美白', min: 0, max: 100, value: P.blem.teeth, def: 0, onStart: pushHistory, onInput: v => { P.blem.teeth = v; requestRender(); } });
    g.append(h('p', { class: 'hint', text: '去痘只會補掉臉上的小痘痘、斑點，痣、眉毛、嘴唇不會動。牙齒要有露出來才看得到效果。' }));
  };
}

// ── 局部調整：只調人物、背景或天空（Lightroom 的遮罩調整） ──
const LOCAL_T = [['person', '人物'], ['bg', '背景'], ['sky', '天空']];
const LOCAL_MASKS = new WeakMap();
async function personMaskOf(base) {
  const v = await mpVision();
  if (!PRO.seg) PRO.seg = await v.ImageSegmenter.createFromOptions(PRO.files, { baseOptions: { modelAssetPath: SEG_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', outputConfidenceMasks: true, outputCategoryMask: false });
  const { c } = smallCopy(base, 1024), res = PRO.seg.segment(c), bg = res.confidenceMasks[0];
  const w = bg.width, hh = bg.height, a = bg.getAsFloat32Array(), alpha = new Float32Array(a.length);
  let n = 0;
  for (let i = 0; i < a.length; i++) { const t = clamp((0.65 - a[i]) / 0.3, 0, 1); alpha[i] = t * t * (3 - 2 * t); if (alpha[i] > 0.5) n++; }
  res.close && res.close();
  if (n < alpha.length * 0.01) return null;
  return alphaToMask(base, alpha, w, hh);
}
function localMask(kind) {
  const base = P.base, key = kind === 'bg' ? 'person' : kind;
  let ent = LOCAL_MASKS.get(base);
  if (!ent) LOCAL_MASKS.set(base, ent = {});
  if (key in ent) return ent[key] === 'busy' ? null : ent[key];
  ent[key] = 'busy';
  (key === 'sky' ? skySegment(base) : personMaskOf(base)).then(m => {
    ent[key] = m || null;
    if (!m) toast(key === 'sky' ? '這張照片找不到天空' : '這張照片找不到人物', 4000);
    if (P.base === base) { requestRender(); if (MODE === 'photo' && P.tool === 'adjust') showTool('adjust'); }
  }, e => { ent[key] = null; aiErrorToast(e); if (P.base === base && P.tool === 'adjust') showTool('adjust'); });
  return null;
}
const localOn = v => v && (v.b || v.s || v.t);
function localPass(wc) {
  if (!P.local) return;
  const W = wc.width, H = wc.height;
  let ctx = null, id = null;
  for (const [k] of LOCAL_T) {
    const v = P.local[k];
    if (!localOn(v)) continue;
    const m = localMask(k);
    if (!m) continue;
    if (!ctx) { ctx = wc.getContext('2d'); id = ctx.getImageData(0, 0, W, H); }
    const mc = mk(W, H), mx = mc.getContext('2d');
    mx.imageSmoothingQuality = 'high'; mx.drawImage(m, 0, 0, W, H);
    const md = mx.getImageData(0, 0, W, H).data, d = id.data, inv = k === 'bg';
    const b = v.b / 100, s = v.s / 100, t = v.t / 100;
    for (let i = 0; i < d.length; i += 4) {
      let a = md[i + 3] / 255;
      if (inv) a = 1 - a;
      if (a < 0.004) continue;
      let r = d[i], g = d[i + 1], bl = d[i + 2];
      if (b > 0) { r += (255 - r) * b * 0.45; g += (255 - g) * b * 0.45; bl += (255 - bl) * b * 0.45; }
      else if (b < 0) { r *= 1 + b * 0.55; g *= 1 + b * 0.55; bl *= 1 + b * 0.55; }
      if (s) { const y = 0.299 * r + 0.587 * g + 0.114 * bl, f = 1 + s; r = y + (r - y) * f; g = y + (g - y) * f; bl = y + (bl - y) * f; }
      if (t) { r += t * 28; bl -= t * 28; g += t * 4; }
      d[i] = d[i] + (r - d[i]) * a; d[i + 1] = d[i + 1] + (g - d[i + 1]) * a; d[i + 2] = d[i + 2] + (bl - d[i + 2]) * a;
    }
  }
  if (ctx) ctx.putImageData(id, 0, 0);
}
{
  const _adjust = PANELS.adjust;
  PANELS.adjust = function (el) {
    _adjust(el);
    const reset = $$('button', el).find(b => b.textContent === '恢復預設');
    const holder = h('div');
    const L = P.local, cur = L[L.target], any = LOCAL_T.some(([k]) => localOn(L[k]));
    const g = group(holder, 'adjust.local', '局部調整（只調人物、背景或天空）' + (any ? '（已調整）' : ''));
    chips(g, LOCAL_T.map(([k, n]) => [k, '只調' + n]), L.target, v => { L.target = v; localMask(v); showTool('adjust'); });
    const ent = LOCAL_MASKS.get(P.base) || {}, key = L.target === 'bg' ? 'person' : L.target;
    if (GROUP_OPEN['adjust.local'] && !(key in ent)) localMask(L.target);
    if (ent[key] === 'busy') g.append(h('p', { text: L.target === 'sky' ? '正在找出天空…' : '正在找出人物…' }));
    else if (key in ent && !ent[key]) g.append(h('p', { class: 'warn', text: L.target === 'sky' ? '這張照片找不到天空。' : '這張照片找不到人物。' }));
    for (const [k2, label] of [['b', '亮度'], ['s', '飽和度'], ['t', '色溫（冷↔暖）']]) {
      slider(g, { label, min: -100, max: 100, value: cur[k2], def: 0, onStart: pushHistory, onInput: v => { L[L.target][k2] = v; localMask(L.target); requestRender(); } });
    }
    if (any) g.append(h('button', { class: 'btn wide', text: '清除局部調整', onclick: () => { pushHistory(); P.local = { ...LOCAL0(), target: L.target }; showTool('adjust'); requestRender(); } }));
    g.append(h('p', { class: 'hint', text: '例如人物提亮、背景壓暗、天空加藍。AI 會自動找出範圍，第一次使用要下載模型。' }));
    if (reset) reset.before(...holder.childNodes); else el.append(...holder.childNodes);
  };
}

// ── LUT 調色檔（.cube）：修圖和剪輯共用 ──
function parseCube(text, name) {
  let n = 0;
  const vals = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const ln = raw.trim();
    if (!ln || ln[0] === '#') continue;
    const up = ln.toUpperCase();
    if (up.startsWith('LUT_3D_SIZE')) { n = parseInt(ln.split(/\s+/)[1], 10); continue; }
    if (up.startsWith('LUT_1D_SIZE')) throw new Error('1d');
    if (/^[A-Z_]/.test(up)) continue;
    const p = ln.split(/\s+/);
    if (p.length >= 3) vals.push(+p[0], +p[1], +p[2]);
  }
  if (!n || n < 2 || n > 129 || vals.length < n * n * n * 3) throw new Error('bad');
  let d = new Uint8Array(n * n * n * 3);
  const mx = Math.max(1.0001, ...vals.slice(0, 3000)) > 1.5 ? (Math.max(...vals) > 300 ? 4095 : 255) : 1;   // 有些檔案用 0～255 或 0～4095
  for (let i = 0; i < d.length; i++) d[i] = clamp(Math.round(vals[i] / mx * 255), 0, 255);
  // 太大的表縮成 33（業界標準大小），存起來才不會太佔空間
  if (n > 33) { d = lutResample(d, n, 33); n = 33; }
  return { name: (name || '調色檔').replace(/\.cube$/i, '').slice(0, 24), n, d, amt: 100 };
}
function lutSample(d, n, r, g, b, out) {
  const s = (n - 1) / 255, fr = r * s, fg = g * s, fb = b * s;
  const r0 = Math.min(n - 2, fr | 0), g0 = Math.min(n - 2, fg | 0), b0 = Math.min(n - 2, fb | 0), ar = fr - r0, ag = fg - g0, ab = fb - b0;
  const i000 = ((b0 * n + g0) * n + r0) * 3, dr = 3, dg = n * 3, db = n * n * 3;
  for (let c = 0; c < 3; c++) {
    const c00 = d[i000 + c] + (d[i000 + dr + c] - d[i000 + c]) * ar, c01 = d[i000 + dg + c] + (d[i000 + dg + dr + c] - d[i000 + dg + c]) * ar;
    const c10 = d[i000 + db + c] + (d[i000 + db + dr + c] - d[i000 + db + c]) * ar, c11 = d[i000 + db + dg + c] + (d[i000 + db + dg + dr + c] - d[i000 + db + dg + c]) * ar;
    const c0 = c00 + (c01 - c00) * ag, c1 = c10 + (c11 - c10) * ag;
    out[c] = c0 + (c1 - c0) * ab;
  }
}
function lutResample(d, n, m) {
  const o = new Uint8Array(m * m * m * 3), t = [0, 0, 0];
  for (let b = 0; b < m; b++) for (let g = 0; g < m; g++) for (let r = 0; r < m; r++) {
    lutSample(d, n, r / (m - 1) * 255, g / (m - 1) * 255, b / (m - 1) * 255, t);
    const i = ((b * m + g) * m + r) * 3; o[i] = t[0]; o[i + 1] = t[1]; o[i + 2] = t[2];
  }
  return o;
}
function lutPass(wc, lut) {
  const amt = lut.amt / 100;
  if (amt <= 0) return;
  const ctx = wc.getContext('2d'), id = ctx.getImageData(0, 0, wc.width, wc.height), d = id.data, t = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) {
    lutSample(lut.d, lut.n, d[i], d[i + 1], d[i + 2], t);
    d[i] += (t[0] - d[i]) * amt; d[i + 1] += (t[1] - d[i + 1]) * amt; d[i + 2] += (t[2] - d[i + 2]) * amt;
  }
  ctx.putImageData(id, 0, 0);
}
// 用過的調色檔記在瀏覽器裡（最多 8 個），下次直接點
const LUT_LIB = [];
try {
  for (const it of JSON.parse(localStorage.getItem('lutLib') || '[]')) {
    const bin = atob(it.b64), d = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) d[i] = bin.charCodeAt(i);
    if (d.length === it.n ** 3 * 3) LUT_LIB.push({ name: it.name, n: it.n, d, amt: 100 });
  }
} catch (e) { /* 略過 */ }
function lutLibSave() {
  try {
    const arr = LUT_LIB.slice(0, 8).map(l => { let s = ''; for (let i = 0; i < l.d.length; i += 8192) s += String.fromCharCode.apply(null, l.d.subarray(i, i + 8192)); return { name: l.name, n: l.n, b64: btoa(s) }; });
    localStorage.setItem('lutLib', JSON.stringify(arr));
  } catch (e) { /* 空間不夠就只在這次使用 */ }
}
async function importLut() {
  const inp = $('#fileLut') || document.body.appendChild(h('input', { id: 'fileLut', type: 'file', accept: '.cube', multiple: true, hidden: true }));
  const files = await pickFiles(inp);
  let last = null, bad = 0;
  for (const f of files) {
    try {
      const l = parseCube(await f.text(), f.name);
      const i = LUT_LIB.findIndex(x => x.name === l.name);
      if (i >= 0) LUT_LIB.splice(i, 1);
      LUT_LIB.unshift(l); last = l;
    } catch (e) { bad++; }
  }
  if (LUT_LIB.length > 8) LUT_LIB.length = 8;
  if (last) lutLibSave();
  if (bad) toast(bad === files.length ? '讀不了這個檔案：只支援 3D 的 .cube 調色檔' : '有 ' + bad + ' 個檔案讀不了，只支援 3D 的 .cube', 5000);
  return last;
}
function lutChips(el, cur, onPick) {
  if (!LUT_LIB.length) return;
  chips(el, [['', '不使用']].concat(LUT_LIB.map(l => [l.name, l.name])), cur ? cur.name : '', v => onPick(v ? LUT_LIB.find(l => l.name === v) : null));
}
{
  const _filter = PANELS.filter;
  PANELS.filter = function (el) {
    _filter(el);
    const g = group(el, 'filter.lut', '調色檔（LUT）' + (P.lut ? '：' + P.lut.name : ''));
    g.append(h('button', { class: 'btn wide' + (LUT_LIB.length ? '' : ' primary'), text: '匯入 .cube 調色檔', onclick: async () => { const l = await importLut(); if (l) { pushHistory(); P.lut = { ...l }; GROUP_OPEN['filter.lut'] = true; showTool('filter'); requestRender(); } } }));
    lutChips(g, P.lut, l => { pushHistory(); P.lut = l ? { ...l, amt: P.lut ? P.lut.amt : 100 } : null; showTool('filter'); requestRender(); });
    if (P.lut) slider(g, { label: '調色強度', min: 0, max: 100, value: P.lut.amt, def: 100, fmt: v => v + '%', onStart: pushHistory, onInput: v => { P.lut.amt = v; requestRender(); } });
    g.append(h('p', { class: 'hint', text: '網路上下載的 .cube 調色檔（Premiere、達文西、剪映都通用）可以直接用，匯入過的會記住，剪輯也能套。' }));
  };
}

// ── 一次去背很多張 ──
const BC = { model: AI_MATTE_MODELS[0][0], bg: 'png' };
function batchCutoutDialog() {
  const card = $('#dlgCard');
  card.replaceChildren(h('h2', { text: '一次去背很多張' }), h('p', { text: '選好主體和背景，再選照片（可以一次選很多張）。全部在你的裝置上處理，不會上傳。' }), h('h3', { text: '照片的主體是' }));
  chips(card, AI_MATTE_MODELS, BC.model, v => { BC.model = v; });
  card.append(h('h3', { text: '去背後' }));
  chips(card, [['png', '透明背景（PNG）'], ['white', '白色背景（JPG）']], BC.bg, v => { BC.bg = v; });
  card.append(h('div', { class: 'actions' },
    h('button', { class: 'btn', text: '取消', onclick: () => { $('#dlg').hidden = true; } }),
    h('button', { class: 'btn primary', text: '選照片開始', onclick: runBatchCutout })));
  $('#dlg').hidden = false;
}
async function deliverFiles(outs, zipName) {
  if (!outs.length) return;
  if (outs.length === 1) { await saveFile(outs[0].name, outs[0]); return; }
  let canShare = false;
  try { canShare = isTouchDevice() && !window.claude && !!(navigator.share && navigator.canShare && navigator.canShare({ files: outs })); } catch (e) { canShare = false; }
  if (canShare) {
    const card = $('#dlgCard');
    card.replaceChildren(h('h2', { text: outs.length + ' 張都好了' }),
      h('button', { class: 'btn primary wide big', text: '存到相簿（' + outs.length + ' 張）', onclick: async () => { try { await navigator.share({ files: outs }); $('#dlg').hidden = true; toast('完成'); } catch (e) { if (e.name !== 'AbortError') toast('無法分享，請改用下載'); } } }),
      h('button', { class: 'btn wide', text: '打包成 ZIP 下載', onclick: async () => { $('#dlg').hidden = true; saveFile(zipName, await convMakeZip(outs.map(f => ({ name: f.name, blob: f })))); } }),
      h('div', { class: 'actions' }, h('button', { class: 'btn', text: '關閉', onclick: () => { $('#dlg').hidden = true; } })));
    $('#dlg').hidden = false;
    return;
  }
  aiStatus('正在打包…', 1);
  const zip = await convMakeZip(outs.map(f => ({ name: f.name, blob: f })));
  aiStatus(null);
  saveFile(zipName, zip);
}
async function runBatchCutout() {
  const files = (await pickFiles($('#fileImgs'))).filter(f => isImageFile(f));
  if (!files.length) return;
  $('#dlg').hidden = true;
  VP.cancel = false;
  const outs = [];
  let fail = 0;
  for (let i = 0; i < files.length; i++) {
    if (VP.cancel) break;
    try {
      toast('正在去背第 ' + (i + 1) + ' / ' + files.length + ' 張…', 2500);
      const cv = await fileToCanvas(files[i], 2400), mask = await aiMatte(cv, BC.model);
      const o = mk(cv.width, cv.height), x = o.getContext('2d');
      x.drawImage(cv, 0, 0); x.globalCompositeOperation = 'destination-in'; x.drawImage(mask, 0, 0, o.width, o.height);
      let fin = o;
      if (BC.bg === 'white') { fin = mk(o.width, o.height); const fx = fin.getContext('2d'); fx.fillStyle = '#fff'; fx.fillRect(0, 0, fin.width, fin.height); fx.drawImage(o, 0, 0); }
      const png = BC.bg === 'png', blob = await new Promise(r => fin.toBlob(r, png ? 'image/png' : 'image/jpeg', 0.95));
      outs.push(new File([blob], files[i].name.replace(/\.[^.]+$/, '') + '_去背.' + (png ? 'png' : 'jpg'), { type: blob.type }));
    } catch (e) {
      if (e && e.message === 'cancelled') break;
      fail++;
      if (/load|http|fetch|AI/i.test(e && e.message)) { aiStatus(null); aiErrorToast(e); break; }
    }
  }
  aiStatus(null);
  if (!outs.length) { if (!VP.cancel) toast('沒有完成任何一張'); return; }
  toast('完成 ' + outs.length + ' 張' + (fail ? '，有 ' + fail + ' 張失敗' : ''), 4000);
  await deliverFiles(outs, '去背結果.zip');
}
{
  const _cut = PANELS.cutout;
  PANELS.cutout = function (el) {
    _cut(el);
    if (P.cut) return;
    el.append(h('button', { class: 'btn wide', text: '一次去背很多張（批次）', onclick: batchCutoutDialog }));
  };
}

// ── 社群貼文模板 ──
const TPL_SIZES = [['sq', 'IG 貼文 1:1', 1080, 1080], ['pt', 'IG 直式 4:5', 1080, 1350], ['st', '限動 9:16', 1080, 1920], ['wd', '橫式 16:9', 1920, 1080]];
const TPL_PALS = [['auto', '跟著照片'], ['pink', '粉嫩'], ['gold', '黑金'], ['green', '清新'], ['blue', '海洋']];
const TPL_LIST = [['sale', '限時特價'], ['new', '新品上市'], ['event', '活動公告'], ['quote', '語錄'], ['travel', '旅行日記'], ['open', '盛大開幕'], ['menu', '價目表'], ['bday', '生日祝福']];
const TPL_PAL_FIXED = {
  pink: { accent: '#f0587f', bg: '#fff1f4', ink: '#3a1d27', soft: '#ffd3de' },
  gold: { accent: '#d4af37', bg: '#141210', ink: '#f6edd5', soft: '#3a3326' },
  green: { accent: '#3f9a6e', bg: '#f1f8f2', ink: '#1d3328', soft: '#cfe8d7' },
  blue: { accent: '#2d6fd6', bg: '#eef4fd', ink: '#13243f', soft: '#cddff8' }
};
function tplPalette(key, src) {
  if (TPL_PAL_FIXED[key]) return TPL_PAL_FIXED[key];
  // 跟著照片：挑照片裡最鮮豔的顏色當主色
  const c = mk(48, 48), x = c.getContext('2d');
  x.drawImage(src, 0, 0, 48, 48);
  const d = x.getImageData(0, 0, 48, 48).data, bins = new Float32Array(12);
  for (let i = 0; i < d.length; i += 4) {
    const [hh, s, l] = rgbHsl(d[i], d[i + 1], d[i + 2]);
    if (s > 0.25 && l > 0.2 && l < 0.85) bins[Math.floor(hh * 12) % 12] += s;
  }
  let best = 0;
  for (let i = 1; i < 12; i++) if (bins[i] > bins[best]) best = i;
  const hue = bins[best] > 0 ? Math.round((best + 0.5) * 30) : 340;
  return { accent: 'hsl(' + hue + ',62%,52%)', bg: 'hsl(' + hue + ',40%,95%)', ink: 'hsl(' + hue + ',35%,16%)', soft: 'hsl(' + hue + ',55%,86%)' };
}
// 照片裁切填滿一個框（可選圓角、圓形）
function tplImg(x, src, dx, dy, dw, dh, r, circle) {
  const s = Math.max(dw / src.width, dh / src.height), sw = dw / s, sh = dh / s, sx = (src.width - sw) / 2, sy = Math.max(0, (src.height - sh) * 0.4);
  x.save();
  if (circle) { x.beginPath(); x.arc(dx + dw / 2, dy + dh / 2, Math.min(dw, dh) / 2, 0, Math.PI * 2); x.clip(); }
  else if (r) { roundRectPath(x, dx, dy, dw, dh, r); x.clip(); }
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, sx, sy, sw, sh, dx, dy, dw, dh);
  x.restore();
}
function tplRand(seed) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
// 畫出版型，回傳要放的文字（之後變成可以編輯的文字物件）
function tplCompose(key, W, H, src, pal) {
  const cv = mk(W, H), x = cv.getContext('2d'), u = Math.min(W, H) / 100, wide = W > H * 1.2, T = [];
  const txt = (text, px, py, size, color, o) => T.push({ text, x: px, y: py, size: size * u, color, ...(o || {}) });
  x.fillStyle = pal.bg; x.fillRect(0, 0, W, H);
  if (key === 'sale') {
    if (wide) {
      tplImg(x, src, 0, 0, W * 0.6, H);
      x.fillStyle = pal.accent; x.fillRect(W * 0.6, 0, W * 0.4, H);
      txt('限時特價', W * 0.8, H * 0.36, 13, '#ffffff', { bold: true });
      txt('全館 85 折', W * 0.8, H * 0.56, 8, '#ffffff', { bold: true });
      txt('即日起至 12/31', W * 0.8, H * 0.74, 4.2, '#ffffff');
    } else {
      const ph = H * (H > W * 1.4 ? 0.6 : 0.62);
      tplImg(x, src, 0, 0, W, ph);
      x.fillStyle = pal.accent; x.fillRect(0, ph, W, H - ph);
      const r = 11 * u;
      x.fillStyle = pal.accent; x.beginPath(); x.arc(W - r - 5 * u, r + 5 * u, r, 0, Math.PI * 2); x.fill();
      x.strokeStyle = '#ffffff'; x.lineWidth = 0.8 * u; x.beginPath(); x.arc(W - r - 5 * u, r + 5 * u, r - 1.6 * u, 0, Math.PI * 2); x.stroke();
      txt('SALE', W - r - 5 * u, r + 5 * u, 5.6, '#ffffff', { bold: true });
      const bh = H - ph;
      txt('限時特價', W / 2, ph + bh * 0.3, 12, '#ffffff', { bold: true });
      txt('全館 85 折', W / 2, ph + bh * 0.6, 7, '#ffffff', { bold: true });
      txt('即日起至 12/31', W / 2, ph + bh * 0.84, 3.8, '#ffffff');
    }
  } else if (key === 'new') {
    tplImg(x, src, 0, 0, W, H);
    const g = x.createLinearGradient(0, H * 0.45, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.72)');
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    x.fillStyle = pal.accent; x.fillRect(W / 2 - 7 * u, H * 0.765, 14 * u, 0.7 * u);
    txt('NEW ARRIVAL', W / 2, H * 0.73, 3.8, '#ffffff', { bold: true });
    txt('新品上市', W / 2, H * 0.83, 11, '#ffffff', { bold: true, shadow: true });
    txt('商品名稱｜限量供應', W / 2, H * 0.92, 4, '#ffffff');
  } else if (key === 'event') {
    const m = 6 * u, ph = wide ? H - m * 2 : H * (H > W * 1.1 ? 0.58 : 0.54);
    if (wide) {
      tplImg(x, src, m, m, W * 0.55, ph, 3 * u);
      x.fillStyle = pal.accent; x.fillRect(W * 0.55 + m * 2.2, H * 0.24, 10 * u, 0.9 * u);
      txt('活動公告', W * 0.79, H * 0.36, 10, pal.accent, { bold: true });
      txt('時間｜12/24（六）14:00', W * 0.79, H * 0.56, 4.2, pal.ink);
      txt('地點｜台北市信義區', W * 0.79, H * 0.68, 4.2, pal.ink);
    } else {
      tplImg(x, src, m, m + 4 * u, W - m * 2, ph, 3 * u);
      x.fillStyle = pal.accent; x.fillRect(m, m, 12 * u, 1.2 * u);
      const y0 = m + 4 * u + ph, rest = H - y0;
      txt('活動公告', W / 2, y0 + rest * 0.3, 9, pal.accent, { bold: true });
      txt('時間｜12/24（六）14:00', W / 2, y0 + rest * 0.56, 4.2, pal.ink);
      txt('地點｜台北市信義區', W / 2, y0 + rest * 0.74, 4.2, pal.ink);
    }
  } else if (key === 'quote') {
    x.save();
    if (HAS_FILTER) x.filter = 'blur(' + (0.5 * u).toFixed(1) + 'px) brightness(.55)';
    tplImg(x, src, -2 * u, -2 * u, W + 4 * u, H + 4 * u);
    x.restore();
    if (!HAS_FILTER) { x.fillStyle = 'rgba(0,0,0,.45)'; x.fillRect(0, 0, W, H); }
    x.strokeStyle = 'rgba(255,255,255,.7)'; x.lineWidth = 0.4 * u; x.strokeRect(6 * u, 6 * u, W - 12 * u, H - 12 * u);
    txt('「把日子過成\n自己喜歡的樣子」', W / 2, H * 0.47, 7.5, '#ffffff', { font: 'ming', bold: true, shadow: true });
    txt('— 每日一句', W / 2, H * 0.47 + 15 * u, 3.6, '#ffffff', { font: 'ming' });
  } else if (key === 'travel') {
    x.fillStyle = '#f3ede2'; x.fillRect(0, 0, W, H);
    const rnd = tplRand(7);
    for (let i = 0; i < 900; i++) { x.fillStyle = 'rgba(120,100,70,' + (rnd() * 0.06) + ')'; x.fillRect(rnd() * W, rnd() * H, u * 0.4, u * 0.4); }
    const pw = wide ? H * 0.78 : W * 0.78, phh = wide ? H * 0.78 : Math.min(H * 0.62, pw * 1.05), cx = wide ? W * 0.36 : W / 2, cy = wide ? H / 2 : H * 0.42;
    x.save(); x.translate(cx, cy); x.rotate(-3 * Math.PI / 180);
    x.shadowColor = 'rgba(0,0,0,.25)'; x.shadowBlur = 3 * u; x.shadowOffsetY = 1 * u;
    x.fillStyle = '#ffffff'; x.fillRect(-pw / 2, -phh / 2, pw, phh + 10 * u);
    x.shadowColor = 'transparent';
    tplImg(x, src, -pw / 2 + 3 * u, -phh / 2 + 3 * u, pw - 6 * u, phh - 6 * u);
    x.fillStyle = 'rgba(240,220,160,.75)';
    for (const sx of [-1, 1]) { x.save(); x.translate(sx * pw * 0.38, -phh / 2); x.rotate(sx * 0.6); x.fillRect(-7 * u, -2 * u, 14 * u, 4 * u); x.restore(); }
    x.restore();
    if (wide) {
      txt('旅行日記', W * 0.78, H * 0.42, 9, pal.ink === TPL_PAL_FIXED.gold.ink ? '#3b2f22' : pal.ink, { font: 'kai', bold: true });
      txt('2026.12.24・台南', W * 0.78, H * 0.58, 4, '#6b5a45', { font: 'kai' });
    } else {
      txt('旅行日記', W / 2, cy + phh / 2 + 12 * u, 8, pal.ink === TPL_PAL_FIXED.gold.ink ? '#3b2f22' : pal.ink, { font: 'kai', bold: true });
      txt('2026.12.24・台南', W / 2, cy + phh / 2 + 21 * u, 3.8, '#6b5a45', { font: 'kai' });
    }
  } else if (key === 'open') {
    const lw = wide ? W * 0.32 : W * 0.4;
    tplImg(x, src, lw, 0, W - lw, H);
    x.fillStyle = pal.accent; x.fillRect(0, 0, lw, H);
    const vs = Math.min(lw * 0.5 / u, H * 0.17 / u);
    txt('盛\n大\n開\n幕', lw / 2, H * 0.44, vs, '#ffffff', { bold: true });
    txt('12/24 隆重登場', lw / 2, H * 0.88, Math.min(4, lw / u / 9), '#ffffff', { bold: true });
  } else if (key === 'menu') {
    const ph = wide ? H : H * 0.5;
    if (wide) tplImg(x, src, 0, 0, W * 0.5, H); else tplImg(x, src, 0, 0, W, ph);
    const cx = wide ? W * 0.75 : W / 2, top = wide ? 0 : ph, rest = H - top;
    x.fillStyle = pal.accent; x.fillRect(cx - 8 * u, top + rest * (wide ? 0.32 : 0.3), 16 * u, 0.7 * u);
    txt('本季推薦', cx, top + rest * (wide ? 0.22 : 0.15), 7, pal.accent, { bold: true });
    txt('美式咖啡　　$80\n經典拿鐵　　$110\n手作甜點　　$120', cx, top + rest * (wide ? 0.56 : 0.58), 4.8, pal.ink);
  } else if (key === 'bday') {
    const g = x.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, pal.soft); g.addColorStop(1, pal.bg);
    x.fillStyle = g; x.fillRect(0, 0, W, H);
    const rnd = tplRand(11), cols = [pal.accent, '#ffd166', '#06d6a0', '#118ab2', '#ef476f'];
    for (let i = 0; i < 70; i++) { x.save(); x.translate(rnd() * W, rnd() * H); x.rotate(rnd() * 6); x.fillStyle = cols[i % cols.length]; x.globalAlpha = 0.7; x.fillRect(-u * 0.9, -u * 0.35, u * 1.8, u * 0.7); x.restore(); }
    const R = (wide ? H * 0.32 : Math.min(W, H) * 0.32), cy = wide ? H / 2 : H * 0.46, cx = wide ? W * 0.3 : W / 2;
    x.fillStyle = '#ffffff'; x.beginPath(); x.arc(cx, cy, R + 1.6 * u, 0, Math.PI * 2); x.fill();
    tplImg(x, src, cx - R, cy - R, R * 2, R * 2, 0, true);
    if (wide) {
      txt('Happy Birthday', W * 0.72, H * 0.38, 5, pal.accent, { font: 'ming', bold: true });
      txt('生日快樂！', W * 0.72, H * 0.56, 10, pal.ink, { bold: true });
    } else {
      txt('Happy Birthday', W / 2, cy - R - 8 * u, 5, pal.accent, { font: 'ming', bold: true });
      txt('生日快樂！', W / 2, cy + R + 11 * u, 9, pal.ink, { bold: true });
    }
  }
  const objs = T.map((t, i) => ({ type: 'text', text: t.text, x: t.x, y: t.y, size: t.size, rot: 0, color: t.color, stroke: false, strokeColor: '#1a1a1a', font: t.font || 'hei', bold: t.bold !== false && !!t.bold, shadow: !!t.shadow, slot: i }));
  return { cv, objs };
}
function tplState() { return P.tpl || { key: '', size: 'sq', pal: 'auto', src: null }; }
function tplApply(key, patch) {
  const T = { ...tplState(), ...(patch || {}) }, src = T.src || cloneCanvas(P.base);
  const [, , W, H] = TPL_SIZES.find(s => s[0] === T.size), pal = tplPalette(T.pal, src);
  const { cv, objs } = tplCompose(key, W, H, src, pal);
  // 同一個版型只換尺寸、配色、照片時，保留已經改過的文字
  if (P.tpl && P.tpl.key === key) for (const o of objs) { const old = P.objects.find(q => q.slot === o.slot); if (old) o.text = old.text; }
  pushHistory();
  P.base = cv; P.orig = cloneCanvas(cv); P.paint = mk(W, H); P.cut = null; P.mark = null; P.sky = null; P.tints = []; P.restore = null; P.crop = { x: 0, y: 0, w: 1, h: 1 };
  P.objects = P.objects.filter(o => o.slot == null).concat(objs); P.sel = null;
  P.tpl = { key, size: T.size, pal: T.pal, src };
  objs.forEach(loadFontFor);
  requestRender(); showTool('tpl');
}
function tplRemove() {
  if (!P.tpl) return;
  pushHistory();
  const src = P.tpl.src;
  P.base = cloneCanvas(src); P.orig = cloneCanvas(src); P.paint = mk(src.width, src.height);
  P.objects = P.objects.filter(o => o.slot == null); P.sel = null; P.tpl = null;
  requestRender(); showTool('tpl');
}
PANELS.tpl = function (el) {
  el.append(h('h2', { text: '貼文模板' }), h('p', { text: '選一個版型，照片會自動放進去。點圖上的字就能改內容、顏色和字型。' }));
  const T = tplState(), src = T.src || P.base;
  el.append(h('h3', { text: '尺寸' }));
  chips(el, TPL_SIZES.map(s => [s[0], s[1]]), T.size, v => { if (P.tpl) tplApply(P.tpl.key, { size: v }); else { P.tplSize = v; showTool('tpl'); } });
  el.append(h('h3', { text: '配色' }));
  chips(el, TPL_PALS, T.pal, v => { if (P.tpl) tplApply(P.tpl.key, { pal: v }); else { P.tplPal = v; showTool('tpl'); } });
  const size = P.tpl ? T.size : (P.tplSize || 'sq'), palKey = P.tpl ? T.pal : (P.tplPal || 'auto');
  const [, , W, H] = TPL_SIZES.find(s => s[0] === size), pal = tplPalette(palKey, src);
  const tw = 120, th = Math.round(tw * H / W), small = mk(Math.min(src.width, 480), Math.round(Math.min(src.width, 480) * src.height / src.width));
  small.getContext('2d').drawImage(src, 0, 0, small.width, small.height);
  const grid = h('div', { class: 'thumbs tpl-thumbs' });
  for (const [key, label] of TPL_LIST) {
    const { cv, objs } = tplCompose(key, tw, th, small, pal), x = cv.getContext('2d');
    for (const o of objs) drawObject(x, o, 1);
    grid.append(h('button', { 'aria-pressed': String(!!P.tpl && P.tpl.key === key), onclick: () => tplApply(key, P.tpl ? null : { size, pal: palKey }) }, cv, h('span', { text: label })));
  }
  el.append(grid);
  if (P.tpl) {
    el.append(h('div', { class: 'btn-row two' },
      h('button', { class: 'btn', text: '換照片', onclick: async () => { const f = (await pickFiles($('#fileImgs'))).find(isImageFile); if (!f) return; const cv = await fileToCanvas(f, 2400); tplApply(P.tpl.key, { src: cv }); } }),
      h('button', { class: 'btn', text: '不用模板', onclick: tplRemove })));
    el.append(h('p', { class: 'hint', text: '要改字：直接點圖上的文字。想加更多字或貼圖，用左邊的「文字」「貼圖」。' }));
  }
};
// 工具列：放在「加字畫圖」最前面
(function () {
  PHOTO_TOOLS.push(['tpl', '貼文模板']);
  const g = PHOTO_GROUPS.find(x => x[0] === '加字畫圖');
  if (g) g[1].unshift('tpl');
  TOOL_ICONS.tpl = '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="M3.5 13.5h17M8 17h8"/><circle cx="9" cy="8.5" r="1.6"/>';
})();

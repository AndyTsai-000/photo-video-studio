// 手動剪輯的進階影片處理：
//   防手震（分析每一格的晃動，畫的時候反向補回去）
//   打碼（自動找臉、或框選一塊跟著移動；馬賽克／模糊／黑框／抹除）
//   重新產生片段：倒轉、來回播放、動漫風、AI 慢動作（RIFE 補幀）
//   錄影：錄螢幕＋鏡頭（鏡頭變成畫中畫）
const VP = { cancel: false };
const STAB = new WeakMap();
const STAB_LEVELS = [['low', '輕微', 12, 1.05], ['mid', '標準', 30, 1.08], ['high', '超穩', 80, 1.12]];   // [代號, 名稱, 平滑範圍（取樣點，每秒 60 個）, 放大倍率]
$('#aiCancel').addEventListener('click', () => { VP.cancel = true; });
const vpBusy = () => { if (VP.busy) { toast('上一個處理還在進行，請等它完成'); return true; } return false; };
function vpEta(t0, p) {
  if (p < 0.03) return '';
  const left = (performance.now() - t0) / p * (1 - p) / 1000;
  return left > 90 ? '（約剩 ' + Math.ceil(left / 60) + ' 分鐘）' : left > 5 ? '（約剩 ' + Math.ceil(left) + ' 秒）' : '';
}
// 開一個看不見的影片元素，逐格跳到指定時間
async function vpVideo(c) {
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = c.el.src;
  await new Promise(r => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 5000); });
  if (v.readyState < 1 || !v.videoWidth) { await vpSeek(v, 0.01); }
  return v;
}
const vpDrop = v => { v.removeAttribute('src'); v.load(); };
// 跳到某個時間並確定那一格真的解碼出來了（剛開啟的影片常常 seeked 了畫面卻還沒好，會讀到全黑）
async function vpSeek(v, t) {
  await waitSeek(v, t);
  for (let i = 0; i < 60 && (v.readyState < 2 || v.seeking); i++) await new Promise(r => setTimeout(r, 25));
  if (!vpSeek.warm.has(v)) {
    // 第一格多等一下再讀一次：有些瀏覽器第一次 seeked 時畫面是上一個位置或黑的
    vpSeek.warm.add(v);
    await new Promise(r => setTimeout(r, 120));
    await waitSeek(v, t);
  }
}
vpSeek.warm = new WeakSet();
// 同一支影片切成好幾段時，一次分析整個用到的範圍
function elRange(c) {
  const same = V.clips.filter(k => k.el === c.el);
  return [Math.min(...same.map(k => k.in)), Math.max(...same.map(k => k.out))];
}
function gray(v, gw, cv) {
  const sw = v.videoWidth, sh = v.videoHeight, gh = Math.max(8, Math.round(gw * sh / sw));
  if (cv.width !== gw || cv.height !== gh) { cv.width = gw; cv.height = gh; }
  const x = cv.getContext('2d', { willReadFrequently: true });
  x.drawImage(v, 0, 0, gw, gh);
  const d = x.getImageData(0, 0, gw, gh).data, g = new Float32Array(gw * gh);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { g, w: gw, h: gh };
}

// ── 防手震 ──
// 兩格之間：畫面切成 40 個小方塊各自找位移，再用最小平方法算整體的平移＋旋轉（移動中的人等不一致的方塊會被剔除）
function frameMotion(A, B) {
  const w = A.w, hh = A.h, BS = 6, R = Math.max(6, Math.round(w * 0.05)), pts = [];
  for (let gy = 0; gy < 5; gy++) for (let gx = 0; gx < 8; gx++) {
    const cx = Math.round(w * (0.1 + 0.8 * gx / 7)), cy = Math.round(hh * (0.12 + 0.76 * gy / 4));
    if (cx - BS - R < 0 || cy - BS - R < 0 || cx + BS + R >= w || cy + BS + R >= hh) continue;
    let m = 0, m2 = 0;
    for (let y = -BS; y < BS; y++) for (let x = -BS; x < BS; x++) { const v = A.g[(cy + y) * w + cx + x]; m += v; m2 += v * v; }
    const n = 4 * BS * BS, sd = Math.sqrt(Math.max(0, m2 / n - (m / n) ** 2));
    if (sd < 5) continue;   // 天空、白牆這種沒紋理的地方找不準
    let best = Infinity, bx = 0, by = 0;
    const sad = new Float32Array((2 * R + 1) * (2 * R + 1));
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      let s = 0;
      for (let y = -BS; y < BS && s < best; y++) {
        const ra = (cy + y) * w + cx, rb = (cy + y + dy) * w + cx + dx;
        for (let x = -BS; x < BS; x++) s += Math.abs(A.g[ra + x] - B.g[rb + x]);
      }
      sad[(dy + R) * (2 * R + 1) + dx + R] = s;
      if (s < best) { best = s; bx = dx; by = dy; }
    }
    if (best / n > 25) continue;   // 對不上（被擋住、變化太大）
    // 拋物線找小數點以下的位移
    const at = (dx, dy) => { const i = (dy + R) * (2 * R + 1) + dx + R; return sad[i] || best; };
    let fx = bx, fy = by;
    if (bx > -R && bx < R) { const l = at(bx - 1, by), r = at(bx + 1, by), dd = l + r - 2 * best; if (dd > 0) fx += 0.5 * (l - r) / dd; }
    if (by > -R && by < R) { const u = at(bx, by - 1), d = at(bx, by + 1), dd = u + d - 2 * best; if (dd > 0) fy += 0.5 * (u - d) / dd; }
    pts.push([cx - w / 2, cy - hh / 2, fx, fy]);
  }
  if (pts.length < 6) return null;
  const fit = P2 => {
    let mx = 0, my = 0, nx = 0, ny = 0;
    for (const p of P2) { mx += p[0]; my += p[1]; nx += p[0] + p[2]; ny += p[1] + p[3]; }
    const n = P2.length; mx /= n; my /= n; nx /= n; ny /= n;
    let a = 0, b = 0, ss = 0;
    for (const p of P2) { const sx = p[0] - mx, sy = p[1] - my, dx = p[0] + p[2] - nx, dy = p[1] + p[3] - ny; a += sx * dx + sy * dy; b += sx * dy - sy * dx; ss += sx * sx + sy * sy; }
    const ang = ss ? Math.atan2(b, a) : 0, ca = Math.cos(ang), sa = Math.sin(ang);
    return { ang, tx: nx - (ca * mx - sa * my), ty: ny - (sa * mx + ca * my) };
  };
  // 反覆剔除對不上的方塊（畫面裡在動的人、車），只留背景來算鏡頭的晃動
  let f = fit(pts), use = pts;
  for (let it = 0; it < 3; it++) {
    const ca = Math.cos(f.ang), sa = Math.sin(f.ang), res = pts.map(p => Math.hypot(ca * p[0] - sa * p[1] + f.tx - p[0] - p[2], sa * p[0] + ca * p[1] + f.ty - p[1] - p[3]));
    const med = res.slice().sort((a, b) => a - b)[res.length >> 1], keep = pts.filter((p, i) => res[i] <= Math.max(0.5, med * 1.8));
    if (keep.length < 5 || keep.length === use.length) break;
    use = keep; f = fit(keep);
  }
  return { tx: f.tx / w, ty: f.ty / w, ang: f.ang };
}
const gauss = (a, sig) => {
  const r = Math.ceil(sig * 2.5), k = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-i * i / (2 * sig * sig)));
  return a.map((_, i) => { let s = 0, ws = 0; for (let j = -r; j <= r; j++) { const v = a[clamp(i + j, 0, a.length - 1)]; s += v * k[j + r]; ws += k[j + r]; } return s / ws; });
};
async function analyzeShake(c, onProg) {
  // 每秒取 60 次：24、30、60 格的影片每一格都分析得到（30 格的影片會取到重複的格，位移是 0，不影響）
  const v = await vpVideo(c), [t0, t1] = elRange(c), fps = 60, n = Math.max(2, Math.round((t1 - t0) * fps)), cv = mk(4, 4);
  const X = [0], Y = [0], A = [0];
  let prev = null;
  try {
    for (let i = 0; i < n; i++) {
      if (VP.cancel) throw new Error('cancelled');
      await vpSeek(v, Math.min(t1 - 0.01, t0 + (i + 0.5) / fps));
      const g = gray(v, 192, cv);
      if (prev) {
        const m = frameMotion(prev, g) || { tx: 0, ty: 0, ang: 0 };
        // 單格位移太大（換場、快速甩鏡）不算手震
        const big = Math.hypot(m.tx, m.ty) > 0.08;
        X.push(X[X.length - 1] + (big ? 0 : m.tx)); Y.push(Y[Y.length - 1] + (big ? 0 : m.ty)); A.push(A[A.length - 1] + (big ? 0 : m.ang));
      }
      prev = g;
      if (onProg) onProg((i + 1) / n);
    }
  } finally { vpDrop(v); }
  STAB.set(c.el, { t0: t0 + 0.5 / fps, step: 1 / fps, X, Y, A, aspect: (c.el.videoHeight || 9) / (c.el.videoWidth || 16), cache: {} });
}
// 某個強度的修正量（快取起來，換強度只要重算平滑）
function stabCorr(tr, level) {
  if (tr.cache[level]) return tr.cache[level];
  const L = STAB_LEVELS.find(l => l[0] === level) || STAB_LEVELS[1], sig = L[2], z = L[3];
  const sx = gauss(gauss(tr.X, sig), sig / 2), sy = gauss(gauss(tr.Y, sig), sig / 2), sa = gauss(gauss(tr.A, sig), sig / 2);
  const mx = (z - 1) / 2 * 0.9, my = mx * tr.aspect, ma = (z - 1) * 0.6;
  const out = { z, dx: tr.X.map((x, i) => clamp(sx[i] - x, -mx, mx)), dy: tr.Y.map((y, i) => clamp(sy[i] - y, -my, my)), da: tr.A.map((a, i) => clamp(sa[i] - a, -ma, ma)) };
  tr.cache[level] = out;
  return out;
}
function stabParams(c, dw) {
  const tr = STAB.get(c.el);
  if (!tr || c.kind !== 'video') return null;
  // 影片畫面是一格一格的：用最接近的取樣點，不要在兩格之間內插（內插會把抖動的修正抵消掉一半）
  const s = stabCorr(tr, c.stab), i = clamp(Math.floor((c.el.currentTime - tr.t0) / tr.step + 0.5 + 1e-3), 0, s.dx.length - 1);
  return { z: s.z, a: s.da[i], tx: s.dx[i] * dw, ty: s.dy[i] * dw };
}
// 在 drawClip 的座標系（原點在畫面中心、已經旋轉和鏡像）裡套用修正
function stabApply(g, c, dw) {
  const p = stabParams(c, dw);
  if (!p) return;
  g.scale(p.z, p.z); g.rotate(p.a); g.translate(p.tx, p.ty);
}
async function stabilizeClips(clips, level) {
  if (vpBusy()) return;
  const list = clips.filter(c => c.kind === 'video');
  if (!list.length) { toast('防手震只能用在影片片段'); return; }
  pause();
  VP.busy = true; VP.cancel = false;
  try {
    const todo = list.filter(c => !STAB.has(c.el)).filter((c, i, a) => a.findIndex(k => k.el === c.el) === i), t0 = performance.now();
    for (let k = 0; k < todo.length; k++) {
      await analyzeShake(todo[k], p => { const q = (k + p) / todo.length; aiStatus('正在分析畫面晃動' + (todo.length > 1 ? '（' + (k + 1) + '／' + todo.length + '）' : '') + '…' + vpEta(t0, q), q); });
    }
    for (const c of list) c.stab = level || c.stab || 'mid';
    aiStatus(null);
    vPanel(); drawFrame(); vCommit();
    toast('已開啟防手震。畫面會稍微放大，用來抵銷晃動。', 4500);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') toast('防手震分析失敗：這個影片格式沒辦法逐格讀取', 5000);
  }
  VP.busy = false;
}

// ── 打碼：自動找臉、框選跟著移動 ──
// c.blur = { style, faces: { t0, step, list: [[[x,y,w,h], ...], ...] } | null, boxes: [{ t0, step, list: [[x,y,w,h] | null], fixed }] }
// 座標都是「原始影片」的 0..1 比例，所以換比例、放大、跟拍時都對得上
const BLUR_STYLES = [['mosaic', '馬賽克'], ['blur', '模糊'], ['black', '黑框'], ['fill', '抹除']];
async function trackFaces(c, onProg) {
  if (c.kind !== 'video') {
    const fs = await detectFaceBoxes(c.el, 1280, { quiet: true });
    return { t0: 0, step: 1, list: [fs.map(f => [f.x / c.el.width, f.y / c.el.height, f.w / c.el.width, f.h / c.el.height])] };
  }
  const v = await vpVideo(c), [t0, t1] = elRange(c), step = 0.1, n = Math.max(1, Math.ceil((t1 - t0) / step) + 1), list = [];
  const L = isTouchDevice() ? 512 : 768;
  try {
    for (let i = 0; i < n; i++) {
      if (VP.cancel) throw new Error('cancelled');
      await vpSeek(v, Math.min(t1 - 0.01, t0 + i * step));
      const fs = await detectFaceBoxes(v, L, { quiet: true, thr: 0.5 });
      list.push(fs.map(f => [f.x / v.videoWidth, f.y / v.videoHeight, f.w / v.videoWidth, f.h / v.videoHeight]));
      if (onProg) onProg((i + 1) / n);
    }
  } finally { vpDrop(v); }
  return { t0, step, list };
}
// 框選的那一塊往前、往後追蹤（灰階模板比對，邊走邊慢慢更新模板）
async function trackBox(c, box, tAt, onProg) {
  if (c.kind !== 'video') return { t0: 0, step: 1, list: [box], fixed: true };
  const v = await vpVideo(c), [t0, t1] = elRange(c), step = 0.1, n = Math.max(1, Math.ceil((t1 - t0) / step) + 1), list = new Array(n).fill(null);
  const GW = 320, cv = mk(4, 4), at = i => Math.min(t1 - 0.01, t0 + i * step);
  const i0 = clamp(Math.round((tAt - t0) / step), 0, n - 1);
  try {
    await vpSeek(v, at(i0));
    const f0 = gray(v, GW, cv), gh = f0.h;
    const tw = Math.max(6, Math.round(box[2] * GW)), th = Math.max(6, Math.round(box[3] * gh));
    const grab = (F, x, y) => { const t = new Float32Array(tw * th); for (let yy = 0; yy < th; yy++) for (let xx = 0; xx < tw; xx++) t[yy * tw + xx] = F.g[clamp(y + yy, 0, F.h - 1) * F.w + clamp(x + xx, 0, F.w - 1)]; return t; };
    const norm = t => { let m = 0; for (const v2 of t) m += v2; m /= t.length; let s = 0; for (let i = 0; i < t.length; i++) { t[i] -= m; s += t[i] * t[i]; } return Math.sqrt(s) || 1; };
    let done = 0;
    for (const dir of [1, -1]) {
      let x = Math.round(box[0] * GW), y = Math.round(box[1] * gh), T = grab(f0, x, y), Tn = norm(T);
      list[i0] = box.slice();
      for (let i = i0 + dir; i >= 0 && i < n; i += dir) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, at(i));
        const F = gray(v, GW, cv), R = Math.round(Math.max(tw, th) * 0.6 + 8);
        let best = -2, bx = x, by = y;
        const score = (px, py) => { const S = grab(F, px, py), Sn = norm(S); let s = 0; for (let k = 0; k < S.length; k++) s += S[k] * T[k]; return s / (Sn * Tn); };
        for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) { const s = score(x + dx, y + dy); if (s > best) { best = s; bx = x + dx; by = y + dy; } }
        const cx = bx, cy = by;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const s = score(cx + dx, cy + dy); if (s > best) { best = s; bx = cx + dx; by = cy + dy; } }
        if (best > 0.35) {
          x = bx; y = by;
          const S = grab(F, x, y); norm(S);
          for (let k = 0; k < T.length; k++) T[k] = T[k] * 0.85 + S[k] * 0.15;   // 模板慢慢跟著變（轉身、光線變化）
          Tn = Math.sqrt(T.reduce((s, q) => s + q * q, 0)) || 1;
        }
        list[i] = [x / GW, y / gh, box[2], box[3]];
        done++;
        if (onProg) onProg(done / n);
      }
    }
  } finally { vpDrop(v); }
  return { t0, step, list, fixed: false };
}
// 追蹤結果在某個時間的框（0..1）
function trackAt(tr, t) {
  if (tr.fixed) return tr.list[0];
  const f = clamp((t - tr.t0) / tr.step, 0, tr.list.length - 1), i = Math.floor(f), g = f - i, A = tr.list[i], B = tr.list[Math.min(tr.list.length - 1, i + 1)] || A;
  if (!A) return null;
  return [A[0] * (1 - g) + B[0] * g, A[1] * (1 - g) + B[1] * g, A[2], A[3]];
}
// 跟著物體的文字要畫在畫面上的哪裡
function followTextPos(tx, c, local, W, H, size, nLines) {
  const r = trackAt(tx.follow, c.kind === 'video' ? c.el.currentTime : 0);
  if (!r) return null;
  const X = clipMatrix(c, local, W, H), P2 = (u, v) => X.M.transformPoint(new DOMPoint(u * X.dw - X.dw / 2, v * X.dh - X.dh / 2));
  const mid = P2(r[0] + r[2] / 2, r[1] + r[3] / 2), top = P2(r[0] + r[2] / 2, r[1]), bot = P2(r[0] + r[2] / 2, r[1] + r[3]);
  const half = (nLines || 1) * size * 0.65;
  const y = tx.followPos === 'center' ? mid.y : tx.followPos === 'below' ? Math.max(top.y, bot.y) + half : Math.min(top.y, bot.y) - half;
  return { x: clamp(mid.x, size, W - size), y: clamp(y, half, H - half) };
}
// 目前時間要遮的框（原始影片的像素座標）
function blurBoxesAt(c, sw, sh) {
  const B = c.blur, t = c.kind === 'video' ? c.el.currentTime : 0, out = [];
  const pick = (tr, cb) => {
    const f = (t - tr.t0) / tr.step;
    if (f < -1 || f > tr.list.length) return;
    // 前後幾個取樣點的框都畫：臉移動時不會露出來，偶爾一格沒找到也還是遮得住
    const a = clamp(Math.floor(f) - 1, 0, tr.list.length - 1), b = clamp(Math.ceil(f) + 1, 0, tr.list.length - 1);
    for (let i = a; i <= b; i++) cb(tr.list[i]);
  };
  if (B.faces) pick(B.faces, fs => { for (const r of fs || []) out.push({ x: r[0] * sw, y: r[1] * sh, w: r[2] * sw, h: r[3] * sh, face: true }); });
  for (const tr of B.boxes || []) {
    if (tr.fixed) { const r = tr.list[0]; out.push({ x: r[0] * sw, y: r[1] * sh, w: r[2] * sw, h: r[3] * sh }); continue; }
    const f = clamp((t - tr.t0) / tr.step, 0, tr.list.length - 1), i = Math.floor(f), g = f - i, A = tr.list[i], Bx = tr.list[Math.min(tr.list.length - 1, i + 1)] || A;
    if (!A) continue;
    out.push({ x: (A[0] * (1 - g) + Bx[0] * g) * sw, y: (A[1] * (1 - g) + Bx[1] * g) * sh, w: A[2] * sw, h: A[3] * sh });
  }
  return out;
}
const BL = { cv: null, cv2: null };
// 抹除：外圍一圈當成已知顏色，用「縮小再放大」的金字塔把中間補起來（適合浮水印、Logo 這種小東西）
function pushPull(img, w, hh, hole) {
  let lv = [{ w, h: hh, c: new Float32Array(w * hh * 3), a: new Float32Array(w * hh) }];
  for (let i = 0; i < w * hh; i++) if (!hole[i]) { lv[0].a[i] = 1; lv[0].c[i * 3] = img[i * 4]; lv[0].c[i * 3 + 1] = img[i * 4 + 1]; lv[0].c[i * 3 + 2] = img[i * 4 + 2]; }
  while (lv[lv.length - 1].w > 1 || lv[lv.length - 1].h > 1) {
    const p = lv[lv.length - 1], nw = Math.max(1, p.w >> 1), nh = Math.max(1, p.h >> 1), q = { w: nw, h: nh, c: new Float32Array(nw * nh * 3), a: new Float32Array(nw * nh) };
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      let s = 0; const cs = [0, 0, 0];
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const sx = Math.min(p.w - 1, x * 2 + dx), sy = Math.min(p.h - 1, y * 2 + dy), k = sy * p.w + sx, a = p.a[k];
        s += a; cs[0] += p.c[k * 3] * a; cs[1] += p.c[k * 3 + 1] * a; cs[2] += p.c[k * 3 + 2] * a;
      }
      const k = y * nw + x;
      if (s > 0) { q.c[k * 3] = cs[0] / s; q.c[k * 3 + 1] = cs[1] / s; q.c[k * 3 + 2] = cs[2] / s; q.a[k] = Math.min(1, s); }
    }
    lv.push(q);
  }
  for (let l = lv.length - 2; l >= 0; l--) {
    const p = lv[l], q = lv[l + 1];
    for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) {
      const k = y * p.w + x, a = p.a[k];
      if (a >= 1) continue;
      // 從上一層雙線性取樣
      const fx = clamp((x + 0.5) / 2 - 0.5, 0, q.w - 1), fy = clamp((y + 0.5) / 2 - 0.5, 0, q.h - 1), x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(q.w - 1, x0 + 1), y1 = Math.min(q.h - 1, y0 + 1), gx = fx - x0, gy = fy - y0;
      for (let ch = 0; ch < 3; ch++) {
        const v = (q.c[(y0 * q.w + x0) * 3 + ch] * (1 - gx) + q.c[(y0 * q.w + x1) * 3 + ch] * gx) * (1 - gy) + (q.c[(y1 * q.w + x0) * 3 + ch] * (1 - gx) + q.c[(y1 * q.w + x1) * 3 + ch] * gx) * gy;
        p.c[k * 3 + ch] = p.c[k * 3 + ch] * a + v * (1 - a);
      }
      p.a[k] = 1;
    }
  }
  const o = lv[0];
  for (let i = 0; i < w * hh; i++) if (hole[i]) { img[i * 4] = o.c[i * 3]; img[i * 4 + 1] = o.c[i * 3 + 1]; img[i * 4 + 2] = o.c[i * 3 + 2]; }
}
function blurApply(g, c, dw, dh, css) {
  const el = c.el, sw = c.kind === 'video' ? c.el.videoWidth : c.el.width, sh = c.kind === 'video' ? c.el.videoHeight : c.el.height;
  if (!sw || !sh) return;
  const boxes = blurBoxesAt(c, sw, sh), st = c.blur.style || 'mosaic', kx = dw / sw, ky = dh / sh;
  if (!boxes.length) return;
  if (!BL.cv) { BL.cv = mk(8, 8); BL.cv2 = mk(8, 8); }
  for (const b0 of boxes) {
    // 臉框放大一點，連頭髮、耳朵一起遮
    const grow = b0.face ? 1.35 : 1.06, b = { x: b0.x + b0.w / 2 - b0.w * grow / 2, y: b0.y + b0.h / 2 - b0.h * grow / 2 - (b0.face ? b0.h * 0.08 : 0), w: b0.w * grow, h: b0.h * grow };
    const dx = -dw / 2 + b.x * kx, dy = -dh / 2 + b.y * ky, ddw = b.w * kx, ddh = b.h * ky;
    g.save();
    g.beginPath();
    if (b0.face) g.ellipse(dx + ddw / 2, dy + ddh / 2, ddw / 2, ddh / 2, 0, 0, Math.PI * 2);
    else roundRectPath(g, dx, dy, ddw, ddh, Math.min(ddw, ddh) * 0.12);
    g.clip();
    if (st === 'black') { g.fillStyle = '#111'; g.fillRect(dx, dy, ddw, ddh); g.restore(); continue; }
    const t = BL.cv, tx = t.getContext('2d', { willReadFrequently: st === 'fill' });
    if (st === 'mosaic') {
      const blk = Math.max(ddw, ddh) / 9, nw = Math.max(2, Math.round(ddw / blk)), nh = Math.max(2, Math.round(ddh / blk));
      t.width = nw; t.height = nh;
      if (HAS_FILTER && css && css !== 'none') tx.filter = css;
      tx.drawImage(el, b.x, b.y, b.w, b.h, 0, 0, nw, nh);
      g.imageSmoothingEnabled = false;
      g.drawImage(t, dx, dy, ddw, ddh);
    } else if (st === 'blur') {
      // 先縮很小再放大兩次，邊緣才不會一格一格
      const nw = Math.max(2, Math.round(ddw / 24)), nh = Math.max(2, Math.round(ddh / 24)), t2 = BL.cv2;
      t.width = nw; t.height = nh; t2.width = nw * 3; t2.height = nh * 3;
      if (HAS_FILTER && css && css !== 'none') tx.filter = css;
      tx.drawImage(el, b.x - b.w * 0.1, b.y - b.h * 0.1, b.w * 1.2, b.h * 1.2, 0, 0, nw, nh);
      const t2x = t2.getContext('2d'); t2x.imageSmoothingQuality = 'high'; t2x.drawImage(t, 0, 0, t2.width, t2.height);
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(t2, dx - ddw * 0.1, dy - ddh * 0.1, ddw * 1.2, ddh * 1.2);
    } else {
      // 抹除：取外圍多 35% 的範圍、最多 96 像素寬來補
      const ex = b.w * 0.35, ey = b.h * 0.35, rx = b.x - ex, ry = b.y - ey, rw = b.w + ex * 2, rh = b.h + ey * 2;
      const k = Math.min(1, 96 / Math.max(rw, rh)), nw = Math.max(4, Math.round(rw * k)), nh = Math.max(4, Math.round(rh * k));
      t.width = nw; t.height = nh;
      if (HAS_FILTER && css && css !== 'none') tx.filter = css;
      tx.drawImage(el, rx, ry, rw, rh, 0, 0, nw, nh);
      const id = tx.getImageData(0, 0, nw, nh), hole = new Uint8Array(nw * nh);
      const hx0 = Math.floor(ex * k), hy0 = Math.floor(ey * k), hx1 = Math.ceil((ex + b.w) * k), hy1 = Math.ceil((ey + b.h) * k);
      for (let y = hy0; y < hy1; y++) for (let x = hx0; x < hx1; x++) if (x >= 0 && y >= 0 && x < nw && y < nh) hole[y * nw + x] = 1;
      pushPull(id.data, nw, nh, hole);
      tx.putImageData(id, 0, 0);
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.drawImage(t, dx - ex * kx, dy - ey * ky, rw * kx, rh * ky);
    }
    g.restore();
  }
}
async function blurFaces(c) {
  if (vpBusy()) return;
  pause();
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  try {
    const faces = await trackFaces(c, p => aiStatus('正在找畫面裡的臉…' + vpEta(t0, p), p));
    aiStatus(null);
    const found = faces.list.reduce((n, f) => n + (f.length ? 1 : 0), 0);
    if (!found) { toast('這段畫面找不到臉。可以改用「框選要遮的地方」', 5000); VP.busy = false; return; }
    c.blur = { style: (c.blur && c.blur.style) || 'mosaic', faces, boxes: (c.blur && c.blur.boxes) || [], ver: Date.now() };
    for (const k of V.clips) if (k !== c && k.el === c.el) k.blur = c.blur;   // 同一支影片切開的其他段一起遮
    vPanel(); drawFrame(); vCommit();
    toast('已遮住畫面裡的臉，會跟著移動。可以在右邊換成模糊或黑框。', 5000);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') aiErrorToast(e);
  }
  VP.busy = false;
}
// 片段在某個時間點的「原始畫面 → 畫布」轉換（跟 drawClip 一樣的算法），用來把畫布上框的範圍換回原始影片座標
function clipMatrix(c, local, W, H) {
  const sw = c.kind === 'video' ? c.el.videoWidth : c.el.width, sh = c.kind === 'video' ? c.el.videoHeight : c.el.height;
  const turned = c.rot % 180 !== 0, rw = turned ? sh : sw, rh = turned ? sw : sh;
  const cover = Math.max(W / rw, H / rh), contain = Math.min(W / rw, H / rh), d = clipDur(c), prog = d > 0 ? clamp(local / d, 0, 1) : 0;
  const kb = c.kb === 'in' ? 1 + 0.18 * prog : c.kb === 'out' ? 1.18 - 0.18 * prog : 1;
  const sc = (c.fit === 'cover' ? cover : contain) * c.zoom * kb, dw = sw * sc, dh = sh * sc, [ox, oy] = followShift(c, dw, dh, W, H);
  let M = new DOMMatrix().translate(W / 2 + ox, H / 2 + oy).rotate(c.rot).scale(c.flip ? -1 : 1, 1);
  const p = c.stab ? stabParams(c, dw) : null;
  if (p) M = M.scale(p.z, p.z).rotate(p.a * 180 / Math.PI).translate(p.tx, p.ty);
  return { M, dw, dh, sw, sh };
}
// 框選：在預覽畫面上放一個可以拖、可以拉大小的框
function startBoxPick(c, textId) {
  if (vpBusy()) return;
  pause();
  const L = locate(Math.min(V.t, Math.max(0, totalDur() - 0.001)));
  if (L.clip !== c) seek(clipStart(c) + Math.min(0.05, clipDur(c) / 2));
  const wrap = VC.parentElement;
  wrap.classList.add('box-host');
  const old = $('#boxPick'); if (old) old.remove();
  const box = h('div', { id: 'boxPick', class: 'box-pick' }, h('span', { class: 'bp-h', 'aria-hidden': 'true' }));
  wrap.append(box);
  const r = VC.getBoundingClientRect();
  let bx = r.width * 0.38, by = r.height * 0.38, bw = r.width * 0.24, bh = r.height * 0.24;
  const place = () => { box.style.left = (VC.offsetLeft + bx) + 'px'; box.style.top = (VC.offsetTop + by) + 'px'; box.style.width = bw + 'px'; box.style.height = bh + 'px'; };
  place();
  let drag = null;
  box.addEventListener('pointerdown', e => {
    e.preventDefault(); box.setPointerCapture(e.pointerId);
    drag = { mode: e.target.classList.contains('bp-h') ? 'size' : 'move', x: e.clientX, y: e.clientY, bx, by, bw, bh };
  });
  box.addEventListener('pointermove', e => {
    if (!drag) return;
    const R = VC.getBoundingClientRect(), dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (drag.mode === 'move') { bx = clamp(drag.bx + dx, 0, R.width - bw); by = clamp(drag.by + dy, 0, R.height - bh); }
    else { bw = clamp(drag.bw + dx, 16, R.width - bx); bh = clamp(drag.bh + dy, 16, R.height - by); }
    place();
  });
  const end = () => { drag = null; };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  VP.pick = {
    clip: c, text: textId || null,
    done: async fixed => {
      const R = VC.getBoundingClientRect(), k = VC.width / R.width;
      const cvx = [[bx, by], [bx + bw, by], [bx, by + bh], [bx + bw, by + bh]].map(([x, y]) => [x * k, y * k]);
      cancelBoxPick();
      const Lc = locate(Math.min(V.t, Math.max(0, totalDur() - 0.001)));
      const X = clipMatrix(c, Lc.clip === c ? Lc.local : 0, VC.width, VC.height), inv = X.M.inverse();
      const us = [], vs = [];
      for (const [x, y] of cvx) { const p = inv.transformPoint(new DOMPoint(x, y)); us.push((p.x + X.dw / 2) / X.dw); vs.push((p.y + X.dh / 2) / X.dh); }
      const u0 = clamp(Math.min(...us), 0, 1), v0 = clamp(Math.min(...vs), 0, 1), u1 = clamp(Math.max(...us), 0, 1), v1 = clamp(Math.max(...vs), 0, 1);
      if (u1 - u0 < 0.005 || v1 - v0 < 0.005) { toast('框選的範圍不在畫面裡'); return; }
      const rect = [u0, v0, u1 - u0, v1 - v0];
      VP.busy = true; VP.cancel = false;
      const t0 = performance.now();
      try {
        const tr = fixed || c.kind !== 'video' ? { t0: 0, step: 1, list: [rect], fixed: true } : await trackBox(c, rect, c.el.currentTime, p => aiStatus('正在追蹤框起來的地方…' + vpEta(t0, p), p));
        aiStatus(null);
        if (textId) {
          // 文字、貼圖跟著這個東西移動
          const tx = V.texts.find(t => t.id === textId);
          if (tx) { tx.follow = tr; tx.followPos = tx.followPos || (tx.sticker ? 'center' : 'above'); }
          V.selText = textId; V.sel = null;
          rebuildTL(); vPanel(); drawFrame(); vCommit();
          toast('已設定，文字會跟著它移動。按播放看看。', 4500);
          VP.busy = false;
          return;
        }
        const B = c.blur || { style: fixed ? 'fill' : 'mosaic', faces: null, boxes: [] };
        c.blur = { ...B, boxes: (B.boxes || []).concat([tr]), ver: Date.now() };
        for (const k of V.clips) if (k !== c && k.el === c.el) k.blur = c.blur;
        vPanel(); drawFrame(); vCommit();
        toast(fixed ? '已遮住框起來的地方。浮水印、台標可以選「抹除」讓它消失。' : '已遮住，會跟著它移動。可以播放看看有沒有跟好。', 5000);
      } catch (e) { aiStatus(null); if (e.message !== 'cancelled') toast('追蹤失敗：這個影片格式沒辦法逐格讀取', 5000); }
      VP.busy = false;
    }
  };
  vPanel();
}
function cancelBoxPick() {
  const b = $('#boxPick'); if (b) b.remove();
  VC.parentElement.classList.remove('box-host');
  VP.pick = null;
}
function blurPanel(root, clip) {
  const B = clip.blur, n = B ? (B.faces ? 1 : 0) + (B.boxes || []).length : 0;
  const el = group(root, 'clip.blur', '打碼、遮住東西' + (n ? '（已開啟）' : ''));
  if (VP.pick && VP.pick.clip === clip && !VP.pick.text) {
    el.append(h('p', { text: '把畫面上的框拖到要遮的東西上（拉右下角可以改大小），再選一個：' }));
    el.append(h('div', { class: 'btn-row two' },
      h('button', { class: 'btn primary', text: '跟著它移動', title: '路人、車牌等會動的東西', onclick: () => VP.pick.done(false) }),
      h('button', { class: 'btn', text: '固定位置', title: '浮水印、台標、字幕等不會動的東西', onclick: () => VP.pick.done(true) })));
    el.append(h('button', { class: 'btn ghost wide', text: '取消框選', onclick: () => { cancelBoxPick(); vPanel(); } }));
    return;
  }
  el.append(h('div', { class: 'btn-row two' },
    h('button', { class: 'btn' + (n ? '' : ' primary'), text: '自動遮住所有臉', onclick: () => blurFaces(clip) }),
    h('button', { class: 'btn', text: '框選要遮的地方', onclick: () => startBoxPick(clip) })));
  if (n) {
    el.append(h('h3', { text: '遮的方式' }));
    chips(el, BLUR_STYLES, B.style, v => { const nb = { ...B, style: v, ver: Date.now() }; for (const k of V.clips) if (k.blur === B) k.blur = nb; vPanel(); drawFrame(); vCommit(); });
    el.append(h('button', { class: 'btn danger wide', text: '取消打碼', onclick: () => { for (const k of V.clips) if (k.blur === B) k.blur = null; vPanel(); drawFrame(); vCommit(); } }));
  }
  el.append(h('p', { class: 'hint', text: '臉、車牌會自動跟著移動；浮水印、台標選「固定位置」再用「抹除」就能去掉。全程在你的裝置上處理。' }));
}

// ── 重新產生片段（倒轉、來回、動漫風、慢動作）共用：逐格畫好後編成一支新的 MP4 ──
async function mp4Writer(w, hh, fps, wantAudio) {
  await loadMuxer();
  const target = new Mp4Muxer.ArrayBufferTarget(), acfg = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 };
  let audio = wantAudio && !!window.AudioEncoder;
  if (audio) { try { audio = (await AudioEncoder.isConfigSupported(acfg)).supported; } catch (e) { audio = false; } }
  const muxer = new Mp4Muxer.Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', video: { codec: 'avc', width: w, height: hh, frameRate: fps }, ...(audio ? { audio: { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 } } : {}) });
  let vcfg = null;
  for (const lv of ['64001F', '640028', '64002A', '640033']) {
    const cfg = { codec: 'avc1.' + lv, width: w, height: hh, bitrate: Math.round(w * hh * fps * 0.22), framerate: fps, avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) { vcfg = cfg; break; } } catch (e) { /* 試下一個 */ }
  }
  if (!vcfg) throw new Error('enc');
  if (!(await encoderWorks(vcfg))) vcfg = { ...vcfg, hardwareAcceleration: 'prefer-software' };
  let err = null, i = 0;
  const ve = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: e => { err = e; } });
  ve.configure(vcfg);
  return {
    audio,
    async add(src) {
      if (err) throw err;
      const f = new VideoFrame(src, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      ve.encode(f, { keyFrame: i % 60 === 0 }); f.close(); i++;
      while (ve.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 5));
    },
    async finish(pcm) {
      await ve.flush();
      if (audio && pcm) {
        const ae = new AudioEncoder({ output: (ch, meta) => muxer.addAudioChunk(ch, meta), error: e => { err = e; } });
        ae.configure(acfg);
        for (let k = 0; k < pcm[0].length; k += 4800) {
          const m = Math.min(4800, pcm[0].length - k), d = new Float32Array(m * 2);
          d.set(pcm[0].subarray(k, k + m), 0); d.set(pcm[1].subarray(k, k + m), m);
          const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: m, numberOfChannels: 2, timestamp: Math.round(k / 48000 * 1e6), data: d });
          ae.encode(ad); ad.close();
        }
        await ae.flush();
      }
      if (err) throw err;
      muxer.finalize();
      return target.buffer;
    }
  };
}
async function clipPcm(c) {
  if (!c.file || !window.AudioEncoder) return null;
  try {
    const [L, R] = await decodeStereo(c.file, 48000), s = Math.floor(c.in * 48000), e = Math.min(L.length, Math.floor(c.out * 48000));
    if (e - s < 4800) return null;
    return [L.slice(s, e), R.slice(s, e)];
  } catch (e) { return null; }
}
// 新產生的影片取代原本的片段：設定照舊（打碼、防手震、跟拍的分析是針對舊影片，不帶過去）
async function replaceClip(c, buffer, name, mapText) {
  const file = new File([buffer], name, { type: 'video/mp4' });
  const before = V.clips.length, idx = V.clips.indexOf(c), stt = STT.auto;
  STT.auto = false;
  try { await addVideoFile(file); } finally { STT.auto = stt; }
  const nc = V.clips.pop();
  if (V.clips.length !== before || !nc) throw new Error('add');
  Object.assign(nc, { speed: c.speed, vol: c.vol, filter: c.filter, b: c.b, c: c.c, s: c.s, fit: c.fit, rot: c.rot, flip: c.flip, zoom: c.zoom, trans: c.trans, kb: c.kb, vig: c.vig, fx: c.fx, fadeIn: c.fadeIn, fadeOut: c.fadeOut, cap: { ...c.cap }, capOn: c.capOn, beauty: c.beauty, lut: c.lut, clar: c.clar });
  V.texts = V.texts.filter(t => {
    if (t.clip !== c.id) return true;
    const r = mapText(t);
    if (!r) return false;
    t.clip = nc.id;
    return true;
  });
  V.clips[idx < 0 ? V.clips.length : idx] = nc;
  V.sel = nc.id;
  rebuildTL(); vPanel(); seek(clipStart(nc) + 0.02); vCommit();
  return nc;
}
const canReencode = () => {
  if (!window.VideoEncoder || !window.VideoFrame) { toast('這個瀏覽器不支援影片編碼，請改用電腦版的 Chrome 或 Edge', 5000); return false; }
  return true;
};
// 倒轉、來回播放
async function reverseClip(c, mode) {
  mode = mode || 'rev';
  if (c.kind !== 'video') { toast('只有影片片段可以' + (mode === 'boom' ? '來回播放' : '倒轉')); return; }
  if (!canReencode() || vpBusy()) return;
  const len = c.out - c.in;
  if (len > (mode === 'boom' ? 30 : 60)) { toast((mode === 'boom' ? '來回播放一次最多 30 秒' : '倒轉一次最多 60 秒') + '，請先把片段修剪短一點', 5000); return; }
  pause();
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  try {
    const v = await vpVideo(c);
    const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)), w = Math.round(v.videoWidth * k / 2) * 2, hh = Math.round(v.videoHeight * k / 2) * 2;
    const fps = 30, n = Math.max(2, Math.round(len * fps)), cv = mk(w, hh), x = cv.getContext('2d'), frames = [];
    try {
      for (let i = 0; i < n; i++) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, c.in + (i + 0.5) / fps);
        x.drawImage(v, 0, 0, w, hh);
        frames.push(await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.92)));
        if (i % 5 === 0) aiStatus('正在讀取每一格畫面…' + vpEta(t0, i / n * 0.7), i / n * 0.7);
      }
    } finally { vpDrop(v); }
    let pcm = mode === 'rev' ? await clipPcm(c) : null;
    if (pcm) pcm = [pcm[0].reverse(), pcm[1].reverse()];
    const order = mode === 'rev' ? frames.map((_, i) => n - 1 - i) : frames.map((_, i) => i).concat(frames.map((_, i) => n - 2 - i).filter(i => i >= 0));
    const enc = await mp4Writer(w, hh, fps, !!pcm);
    for (let i = 0; i < order.length; i++) {
      if (VP.cancel) throw new Error('cancelled');
      const bmp = await createImageBitmap(frames[order[i]]);
      await enc.add(bmp); bmp.close();
      if (i % 5 === 0) aiStatus(mode === 'rev' ? '正在倒轉…' : '正在做成來回播放…', 0.7 + i / order.length * 0.28);
    }
    const buf = await enc.finish(pcm);
    aiStatus(null);
    const base = c.name.replace(/\.[^.]+$/, '');
    await replaceClip(c, buf, (mode === 'rev' ? '倒轉_' : '來回_') + base + '.mp4', t => {
      if (t.auto) return mode === 'boom' ? null : null;   // 自動字幕倒著念、來回都沒有意義
      t.at = mode === 'rev' ? Math.max(0, c.out - (t.at + t.dur)) : Math.max(0, t.at - c.in);
      return true;
    });
    toast(mode === 'rev' ? (pcm ? '已倒轉（聲音也倒過來了）。不滿意可以按復原。' : '已倒轉。不滿意可以按復原。') : '已做成來回播放（先正著播再倒回來，長度變兩倍）。不滿意可以按復原。', 4500);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') toast((mode === 'rev' ? '倒轉' : '來回播放') + '失敗：這個影片格式沒辦法逐格讀取，或瀏覽器不支援影片編碼。', 6000);
  }
  VP.busy = false;
}
// 動漫風：圖片片段直接換掉畫面；影片每秒畫 12 張（動畫本來就是一秒十幾張），聲音保留
async function animeClip(c, style) {
  if (vpBusy()) return;
  pause();
  if (c.kind !== 'video') {
    VP.busy = true;
    try {
      const out = await animeRun(c.orig || c.el, style, isTouchDevice() ? 1024 : 1440, { label: '正在畫成動漫風…' });
      const cv = mk(c.el.width, c.el.height), x = cv.getContext('2d');
      x.imageSmoothingQuality = 'high'; x.drawImage(out, 0, 0, cv.width, cv.height);
      if (!c.orig) c.orig = c.el;
      for (const k of V.clips) if (k.el === c.el && k !== c) { k.orig = c.orig; k.el = cv; k.anime = style; }
      c.el = cv; c.anime = style; c.thumb = thumbOf(cv, cv.width, cv.height);
      rebuildTL(); vPanel(); drawFrame(); vCommit();
      toast('已畫成動漫風。想換回原圖按復原，或選「原圖」', 4500);
    } catch (e) { if (e.message !== 'cancelled') aiErrorToast(e); }
    VP.busy = false;
    return;
  }
  if (!canReencode()) return;
  const len = c.out - c.in, mob = isTouchDevice(), maxLen = mob ? 20 : 60;
  if (len > maxLen) { toast('影片動漫風一次最多 ' + maxLen + ' 秒，請先把片段修剪短一點或分割', 5000); return; }
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  try {
    // 有顯示卡加速（WebGPU）就畫大一點；沒有的話用 CPU 慢很多，畫小一點才不會等太久
    let gpuOk = false;
    try { gpuOk = !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch (e) { gpuOk = false; }
    const v = await vpVideo(c), fps = 12, n = Math.max(1, Math.round(len * fps));
    const L = mob ? 400 : gpuOk ? 640 : 480, k = Math.min(1, L / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * k / 2) * 2, hh = Math.round(v.videoHeight * k / 2) * 2, out = mk(w, hh), ox = out.getContext('2d');
    // 顯示卡版的模型只有某些尺寸跑得動：挑比例最接近的，畫完再拉回原本的比例（動漫風是平塗，拉一點點看不出來）
    const GPU_SIZES = [[640, 352], [512, 320], [512, 512], [320, 512], [288, 512]], ar = w / hh;
    const [pw, ph] = gpuOk && !mob ? GPU_SIZES.reduce((b, s2) => Math.abs(Math.log(s2[0] / s2[1] / ar)) < Math.abs(Math.log(b[0] / b[1] / ar)) ? s2 : b) : [w, hh];
    const src = mk(pw, ph), sx = src.getContext('2d');
    sx.imageSmoothingQuality = 'high';
    ox.imageSmoothingQuality = 'high';
    const pcm = await clipPcm(c), enc = await mp4Writer(w, hh, fps, !!pcm);
    let ep = '';
    try {
      for (let i = 0; i < n; i++) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, c.in + (i + 0.5) / fps);
        sx.drawImage(v, 0, 0, pw, ph);
        const a = await animeRun(src, style, Math.max(pw, ph), { quiet: true, gpu: !mob, onEp: e => { ep = e; } });
        ox.drawImage(a, 0, 0, w, hh);
        await enc.add(out);
        const p = (i + 1) / n;
        aiStatus('正在把每一格畫成動漫風（' + (i + 1) + '／' + n + '）' + (ep === 'webgpu' ? '，用顯示卡加速' : '') + '…' + vpEta(t0, p), p);
      }
    } finally { vpDrop(v); }
    const buf = await enc.finish(pcm);
    aiStatus(null);
    await replaceClip(c, buf, '動漫_' + c.name.replace(/\.[^.]+$/, '') + '.mp4', t => { t.at = Math.max(0, t.at - c.in); return true; });
    toast('已畫成動漫風。不滿意可以按復原。', 4500);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') { if (/load|http|busy|AI/i.test(e.message)) aiErrorToast(e); else toast('動漫風處理失敗：這個影片格式沒辦法逐格讀取，或瀏覽器不支援影片編碼。', 6000); }
  }
  VP.busy = false;
}
function animeRestore(c) {
  if (!c.orig) return;
  const o = c.orig;
  for (const k of V.clips) if (k.orig === o) { k.el = o; k.orig = null; k.anime = null; k.thumb = thumbOf(o, o.width, o.height); }
  rebuildTL(); vPanel(); drawFrame(); vCommit();
}
// AI 慢動作：每兩格中間用 RIFE 補出新的畫面，2 倍或 4 倍慢還是很順；聲音拉長（音調不變）
function tensorOf(cv) {
  const w = cv.width, hh = cv.height, d = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, hh).data, n = w * hh, t = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { t[i] = d[i * 4] / 255; t[n + i] = d[i * 4 + 1] / 255; t[2 * n + i] = d[i * 4 + 2] / 255; }
  return t;
}
function canvasOf(t, w, hh, cv) {
  const x = cv.getContext('2d'), id = x.createImageData(w, hh), n = w * hh;
  for (let i = 0; i < n; i++) { id.data[i * 4] = t[i] * 255; id.data[i * 4 + 1] = t[n + i] * 255; id.data[i * 4 + 2] = t[2 * n + i] * 255; id.data[i * 4 + 3] = 255; }
  x.putImageData(id, 0, 0);
  return cv;
}
async function slowmoClip(c, factor) {
  if (c.kind !== 'video') { toast('AI 慢動作只能用在影片片段'); return; }
  if (!canReencode() || vpBusy()) return;
  const len = c.out - c.in, mob = isTouchDevice(), maxLen = (mob ? 6 : 12) / (factor / 2);
  if (len > maxLen + 0.05) { toast(factor + ' 倍 AI 慢動作一次最多 ' + maxLen + ' 秒，請先把片段修剪短一點或分割', 5000); return; }
  pause();
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  try {
    const v = await vpVideo(c), fps = 30, n = Math.max(2, Math.round(len * fps));
    const L = mob ? 480 : 720, k = Math.min(1, L / Math.max(v.videoWidth, v.videoHeight));
    const w = Math.round(v.videoWidth * k / 2) * 2, hh = Math.round(v.videoHeight * k / 2) * 2;
    const W32 = Math.max(32, Math.round(w / 32) * 32), H32 = Math.max(32, Math.round(hh / 32) * 32);   // 模型要 32 的倍數：先拉到最接近的大小，輸出時拉回來
    const grab = mk(W32, H32), gx = grab.getContext('2d', { willReadFrequently: true }), mid = mk(W32, H32), out = mk(w, hh), ox = out.getContext('2d');
    gx.imageSmoothingQuality = 'high'; ox.imageSmoothingQuality = 'high';
    let pcm = await clipPcm(c);
    if (pcm) pcm = [timeStretch(pcm[0], 1 / factor), timeStretch(pcm[1], 1 / factor)];
    const enc = await mp4Writer(w, hh, fps, !!pcm), total = (n - 1) * (factor - 1);
    let prev = null, prevCv = mk(W32, H32), ep = '', done = 0;
    const emit = async cv => { ox.drawImage(cv, 0, 0, w, hh); await enc.add(out); };
    try {
      for (let i = 0; i < n; i++) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, c.in + (i + 0.5) / fps);
        gx.drawImage(v, 0, 0, W32, H32);
        const cur = tensorOf(grab);
        if (prev) {
          for (let j = 1; j < factor; j++) {
            const a = prev.slice(), b = cur.slice();
            const m = await aiCall({ type: 'run', url: MODEL_DIR + 'rife.onnx', quiet: true, gpu: !mob, feeds: { img0: { data: a, dims: [1, 3, H32, W32] }, img1: { data: b, dims: [1, 3, H32, W32] }, timestep: { data: new Float32Array([j / factor]), dims: [1] } } }, [a.buffer, b.buffer]);
            ep = m.ep;
            await emit(canvasOf(m.out.output.data, W32, H32, mid));
            done++;
            const p = done / total;
            aiStatus('AI 正在補出中間的畫面（' + done + '／' + total + '）' + (ep === 'webgpu' ? '，用顯示卡加速' : '') + '…' + vpEta(t0, p), p);
          }
        }
        prevCv.getContext('2d').drawImage(grab, 0, 0);
        await emit(prevCv);
        prev = cur;
      }
      for (let j = 1; j < factor; j++) await emit(prevCv);   // 最後一格補滿，長度剛好是原本的 factor 倍
    } finally { vpDrop(v); }
    const buf = await enc.finish(pcm);
    aiStatus(null);
    await replaceClip(c, buf, factor + 'x慢動作_' + c.name.replace(/\.[^.]+$/, '') + '.mp4', t => { t.at = Math.max(0, (t.at - c.in) * factor); t.dur *= factor; return true; });
    const nc = V.clips.find(x => x.id === V.sel);
    if (nc) { nc.speed = 1; rebuildTL(); vPanel(); vCommit(); }
    toast('已做成 ' + factor + ' 倍 AI 慢動作，畫面是 AI 補出來的，所以很順。不滿意可以按復原。', 5000);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') { if (/load|http|busy|AI|session|run/i.test(e.message)) aiErrorToast(e); else toast('AI 慢動作失敗：這個影片格式沒辦法逐格讀取，或瀏覽器不支援影片編碼。', 6000); }
  }
  VP.busy = false;
}

// ── 錄影：錄螢幕、鏡頭、或兩個一起（鏡頭變成右下角的圓形畫中畫）──
const REC = { on: false };
// 有聲音和沒聲音要用不同的格式：指定了聲音編碼、卻沒有聲音軌時，有些瀏覽器會錄出 0 位元組的檔案
function recMime(audio) {
  // 沒有聲音的（鏡頭小畫面）用瀏覽器預設格式：實測指定 H.264 時有些鏡頭會錄出空檔
  if (!audio) return '';
  for (const t of ['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm']) if (window.MediaRecorder && MediaRecorder.isTypeSupported(t)) return t;
  return '';
}
function openRecorder() {
  if (REC.on) return;
  if (!window.MediaRecorder || !navigator.mediaDevices) { toast('這個瀏覽器不能錄影，請改用電腦版的 Chrome 或 Edge', 5000); return; }
  const canScreen = !!navigator.mediaDevices.getDisplayMedia && !isTouchDevice();
  const card = $('#dlgCard'), close = () => { $('#dlg').hidden = true; };
  let mic = true;
  const micBtn = h('button', { class: 'btn wide', 'aria-pressed': 'true', text: '同時錄麥克風的聲音：開', onclick: () => { mic = !mic; micBtn.setAttribute('aria-pressed', String(mic)); micBtn.textContent = '同時錄麥克風的聲音：' + (mic ? '開' : '關'); } });
  const go = mode => { close(); startRecording(mode, mic); };
  card.replaceChildren(h('h2', { text: '錄影' }),
    h('p', { text: canScreen ? '錄電腦畫面做教學、示範，也可以同時錄自己的臉（會變成右下角的圓形小畫面，之後還能調整）。' : '用手機鏡頭直接錄一段，錄好會放進時間軸。手機的瀏覽器不能錄螢幕。' }),
    h('div', { class: 'rec-opts' },
      canScreen ? h('button', { class: 'btn primary', text: '螢幕＋鏡頭', onclick: () => go('both') }) : null,
      canScreen ? h('button', { class: 'btn', text: '只錄螢幕', onclick: () => go('screen') }) : null,
      h('button', { class: 'btn' + (canScreen ? '' : ' primary'), text: '只錄鏡頭', onclick: () => go('cam') })),
    micBtn,
    h('div', { class: 'actions' }, h('button', { class: 'btn', text: '取消', onclick: close })));
  $('#dlg').hidden = false;
}
async function startRecording(mode, mic) {
  const streams = [];
  const stopAll = () => streams.forEach(s => s.getTracks().forEach(t => t.stop()));
  try {
    let screen = null, cam = null, micS = null;
    if (mode !== 'cam') { screen = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true }); streams.push(screen); }
    if (mode !== 'screen') { cam = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' }, audio: false }); streams.push(cam); }
    if (mic) { try { micS = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); streams.push(micS); } catch (e) { toast('沒有麥克風權限，這次錄影不會有你的聲音', 4000); } }
    // 聲音：螢幕（分頁或系統聲音）＋麥克風混在一起，放進主畫面的那一支
    const main = screen || cam, tracks = [...main.getVideoTracks()];
    const auds = [screen, micS].filter(s => s && s.getAudioTracks().length);
    let ac = null;
    if (auds.length > 1) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      const dest = ac.createMediaStreamDestination();
      for (const s of auds) ac.createMediaStreamSource(s).connect(dest);
      tracks.push(...dest.stream.getAudioTracks());
    } else if (auds.length) tracks.push(...auds[0].getAudioTracks());
    const mk2 = (st, isCam) => {
      // 有鏡頭的用瀏覽器預設格式：實測指定 H.264 時有些鏡頭會錄出空檔；螢幕錄影用 MP4
      const mime = isCam ? '' : recMime(st.getAudioTracks().length > 0), r = new MediaRecorder(st, mime ? { mimeType: mime, videoBitsPerSecond: 8e6 } : undefined), parts = [];
      r.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
      return { r, parts, mime: mime || r.mimeType || 'video/webm' };
    };
    const recs = [mk2(new MediaStream(tracks), !screen)];
    if (screen && cam) recs.push(mk2(new MediaStream(cam.getVideoTracks()), true));
    REC.on = true;
    const t0 = Date.now(), bar = h('div', { class: 'rec-bar', role: 'status' }, h('span', { class: 'rec-dot', 'aria-hidden': 'true' }), h('span', { class: 'rec-time', text: '錄影中 0:00' }), h('button', { class: 'btn primary', text: '停止錄影', onclick: () => stop() }));
    document.body.append(bar);
    const tick = setInterval(() => { const s = Math.floor((Date.now() - t0) / 1000); $('.rec-time', bar).textContent = '錄影中 ' + Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }, 500);
    let stopped = false;
    const stop = async () => {
      if (stopped) return;
      stopped = true;
      clearInterval(tick); bar.remove();
      const ends = recs.map(x => new Promise(r => { x.r.onstop = r; }));
      recs.forEach(x => { try { x.r.stop(); } catch (e) { /* 已經停了 */ } });
      await Promise.all(ends);
      stopAll(); if (ac) ac.close();
      REC.on = false;
      const stamp = new Date().toTimeString().slice(0, 5).replace(':', '');
      const files = recs.map((x, i) => new File(x.parts, (i ? '鏡頭_' : mode === 'cam' ? '錄影_' : '螢幕錄影_') + stamp + '.' + (x.mime.includes('mp4') ? 'mp4' : 'webm'), { type: x.mime.split(';')[0] })).filter(f => f.size > 0);
      if (!files.length) { toast('錄影沒有成功：沒有錄到畫面', 5000); return; }
      if (MODE !== 'video') setMode('video');
      const start = totalDur();
      await addMedia([files[0]]);
      const o0 = V.overlays.length;
      if (files[1]) await addOverlayFile(files[1], { start, size: 0.28, x: 0.82, y: 0.78, shape: 'circle', vol: 0 });
      toast(V.overlays.length > o0 ? '錄好了！鏡頭畫面放在右下角，可以點時間軸上的「畫中畫」調整位置和大小。' : '錄好了，已放進時間軸。', 5500);
    };
    // 使用者按瀏覽器的「停止分享」也要收尾
    main.getVideoTracks()[0].addEventListener('ended', stop);
    recs.forEach(x => x.r.start(1000));
  } catch (e) {
    stopAll();
    REC.on = false;
    if (e && e.name === 'NotAllowedError') toast('沒有取得錄影權限。請在瀏覽器網址列旁允許螢幕或鏡頭。', 5000);
    else toast('無法開始錄影：' + ((e && e.message) || '這個瀏覽器不支援'), 5000);
  }
}

// ── 貼圖、文字跟著移動 ──
const V_STICKERS = ['❤️', '⭐', '👍', '😂', '😍', '🔥', '🎉', '✨', '👉', '👇', '💯', '📍', '😮', '🥰', '🙌', '💡'];
function addSticker(c, emoji) {
  const L = locate(V.t), local = L.clip === c ? Math.min(L.local, Math.max(0, clipDur(c) - 0.5)) : 0, k = c.kind === 'video' ? c.speed : 1;
  const tx = { id: ++vid, clip: c.id, at: (c.kind === 'video' ? c.in : 0) + local * k, dur: Math.max(1, Math.min(4, clipDur(c) - local)) * k, text: emoji, pos: 'middle', size: 16, color: '#ffffff', anim: 'pop', sticker: true };
  V.texts.push(tx); V.selText = tx.id; V.sel = null;
  rebuildTL(); vPanel(); seek(clipStart(c) + local + 0.4); vCommit();
}
function stickerPanel(el, clip) {
  el.append(h('h3', { text: '加貼圖' }));
  el.append(h('div', { class: 'sticker-grid' }, V_STICKERS.map(e => h('button', { class: 'btn', text: e, title: '加這個貼圖', onclick: () => addSticker(clip, e) }))));
}
function followPanel(root, text, owner) {
  const el = group(root, 'vtext.follow', '跟著人或東西移動' + (text.follow ? '（已開啟）' : ''));
  if (VP.pick && VP.pick.text === text.id) {
    el.append(h('p', { text: '把畫面上的框拖到要跟的人或東西上（拉右下角可以改大小）：' }));
    el.append(h('div', { class: 'btn-row two' },
      h('button', { class: 'btn primary', text: '開始追蹤', onclick: () => VP.pick.done(false) }),
      h('button', { class: 'btn ghost', text: '取消', onclick: () => { cancelBoxPick(); vPanel(); } })));
    return;
  }
  el.append(h('button', { class: 'btn wide' + (text.follow ? '' : ' primary'), text: text.follow ? '重新框選要跟的東西' : '框選要跟的人或東西', onclick: () => { if (owner.kind !== 'video') { toast('照片片段不會動，直接選位置就好'); return; } startBoxPick(owner, text.id); } }));
  if (text.follow) {
    chips(el, [['above', '在上方'], ['center', '蓋在上面'], ['below', '在下方']], text.followPos || 'above', v => { text.followPos = v; drawFrame(); vCommit(); });
    el.append(h('button', { class: 'btn danger wide', text: '停止跟隨', onclick: () => { text.follow = null; vPanel(); drawFrame(); vCommit(); } }));
  }
  el.append(h('p', { class: 'hint', text: '名字標籤、箭頭、愛心會一路跟著框起來的人或東西。' }));
}

// ── 影片美顏：顯示卡著色器做「保邊磨皮」（只平滑膚色、保留五官邊緣）＋美白 ──
const BEA = { gl: null, cv: null, failed: false, key: '' };
const BEA_FS = `precision mediump float;
uniform sampler2D u; uniform vec2 px; uniform float sm, wh;
varying vec2 v;
float skin(vec3 c) {
  float y = dot(c, vec3(.299, .587, .114)), cb = (c.b - y) * .564 + .5, cr = (c.r - y) * .713 + .5;
  float a = smoothstep(.36, .41, cr) * (1. - smoothstep(.60, .66, cr));
  float b = smoothstep(.28, .33, cb) * (1. - smoothstep(.50, .55, cb));
  return a * b * smoothstep(.12, .25, y);
}
void main() {
  vec3 c = texture2D(u, v).rgb;
  float k = skin(c);
  vec3 acc = c; float ws = 1.;
  for (int i = 0; i < 16; i++) {
    float a = float(i) * 2.39996, r = (1.5 + float(i) * .45);
    vec2 o = vec2(cos(a), sin(a)) * r * px;
    vec3 s = texture2D(u, v + o).rgb;
    float d = distance(s, c);
    float w = exp(-d * d * 60.);
    acc += s * w; ws += w;
  }
  vec3 b = acc / ws;
  vec3 o2 = mix(c, b, clamp(sm * k * 1.15, 0., 1.));
  vec3 lift = 1. - (1. - o2) * (1. - .28 * wh);
  o2 = mix(o2, lift, k * wh);
  o2 = mix(o2, vec3(dot(o2, vec3(.333))), k * wh * .08);
  gl_FragColor = vec4(o2, 1.);
}`;
function beaInit() {
  const cv = document.createElement('canvas'), gl = cv.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: false });
  if (!gl) throw new Error('no webgl');
  const sh = (t, src) => { const s2 = gl.createShader(t); gl.shaderSource(s2, src); gl.compileShader(s2); if (!gl.getShaderParameter(s2, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s2)); return s2; };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }'));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, BEA_FS));
  gl.linkProgram(pr); gl.useProgram(pr);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
  for (const [k2, v2] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k2, v2);
  BEA.gl = gl; BEA.cv = cv; BEA.u = { px: gl.getUniformLocation(pr, 'px'), sm: gl.getUniformLocation(pr, 'sm'), wh: gl.getUniformLocation(pr, 'wh') };
}
// 回傳美顏後的畫面（跟原始畫面同比例的畫布）；顯示卡不能用時回傳 null，照原樣畫
function beautyFrame(c) {
  if (BEA.failed) return null;
  try {
    if (!BEA.gl) beaInit();
    const el = c.el, sw = c.kind === 'video' ? el.videoWidth : el.width, sh = c.kind === 'video' ? el.videoHeight : el.height;
    if (!sw || !sh || (c.kind === 'video' && el.readyState < 2)) return null;
    const k = Math.min(1, 1440 / Math.max(sw, sh)), w = Math.round(sw * k), hh = Math.round(sh * k), b = c.beauty;
    const key = elId(el) + '|' + (c.kind === 'video' ? el.currentTime : 0) + '|' + b.smooth + '|' + b.white + '|' + w;
    if (key === BEA.key) return BEA.cv;
    const gl = BEA.gl;
    if (BEA.cv.width !== w || BEA.cv.height !== hh) { BEA.cv.width = w; BEA.cv.height = hh; }
    gl.viewport(0, 0, w, hh);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, el);
    // 磨皮半徑跟著畫面大小：720p 大約 6 像素
    const r = Math.max(1, Math.max(w, hh) / 1280) * (0.6 + b.smooth / 100 * 0.9);
    gl.uniform2f(BEA.u.px, r / w, r / hh); gl.uniform1f(BEA.u.sm, b.smooth / 100); gl.uniform1f(BEA.u.wh, b.white / 100);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    BEA.key = key;
    return BEA.cv;
  } catch (e) { BEA.failed = true; return null; }
}
function beautyPanel(root, clip) {
  const b = clip.beauty || { smooth: 0, white: 0 }, on = b.smooth || b.white;
  const el = group(root, 'clip.beauty', '美顏（磨皮、美白）' + (on ? '（已開啟）' : ''));
  const set = (k, v) => { clip.beauty = { ...b, ...(clip.beauty || {}), [k]: v }; for (const x of V.clips) if (x !== clip && x.el === clip.el && x.beautyLinked) x.beauty = clip.beauty; drawFrame(); };
  slider(el, { label: '磨皮', min: 0, max: 100, value: b.smooth, def: 0, onInput: v => set('smooth', v), onEnd: vCommit });
  slider(el, { label: '美白', min: 0, max: 100, value: b.white, def: 0, onInput: v => set('white', v), onEnd: vCommit });
  el.append(h('div', { class: 'chips' },
    h('button', { class: 'btn', text: '一鍵美顏', onclick: () => { clip.beauty = { smooth: 55, white: 30 }; vPanel(); drawFrame(); vCommit(); } }),
    h('button', { class: 'btn', text: '套用到全部片段', onclick: () => { for (const x of V.clips) x.beauty = { ...(clip.beauty || b) }; drawFrame(); vCommit(); toast('全部片段都套用了一樣的美顏'); } })));
  el.append(h('p', { class: 'hint', text: '只會柔化皮膚，眼睛、頭髮、背景的細節會保留。預覽和匯出都看得到。' }));
}

// ── 說話時配樂自動變小聲（ducking）──
// 哪裡有人說話：錄音、虛擬人聲整段都算；影片片段有自動字幕就用字幕的時間，沒有的話聽音量判斷
const SPEECH = new WeakMap(), SPEECH_JOB = new WeakMap(), DUCK = { key: '', curve: null }, DUCK_LEVEL = 0.32, DUCK_RATE = 20;
const duckOn = () => !!V.music && V.duck !== false;
function speechOf(c) {
  if (SPEECH.has(c.el)) return Promise.resolve(SPEECH.get(c.el));
  if (SPEECH_JOB.has(c.el)) return SPEECH_JOB.get(c.el);
  const job = (async () => {
    let a = null;
    try { a = c.file ? await decodeAudio16k(c.file) : null; } catch (e) { a = null; }
    const FR = 1600, n = a ? Math.floor(a.length / FR) : 0, rms = new Float32Array(n), act = new Uint8Array(n);
    for (let i = 0; i < n; i++) { let s2 = 0; for (let k = i * FR; k < (i + 1) * FR; k++) s2 += a[k] * a[k]; rms[i] = Math.sqrt(s2 / FR); }
    if (n) {
      const so = Array.from(rms).sort((x, y) => x - y), pct = p => so[Math.floor(p * (so.length - 1))];
      const thr = Math.max(pct(0.2) * 2.5, pct(0.95) * 0.15, 0.01);
      for (let i = 0; i < n; i++) if (rms[i] >= thr) for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) act[j] = 1;   // 字和字中間的小停頓也算在說話
    }
    SPEECH.set(c.el, act);
    DUCK.key = '';
    return act;
  })();
  SPEECH_JOB.set(c.el, job);
  return job;
}
function duckCurve() {
  if (DUCK.curve && DUCK.key && performance.now() - DUCK.at < 400) return DUCK.curve;   // 播放時每格都會問：半秒內不重算
  DUCK.at = performance.now();
  const key = JSON.stringify([V.clips.map(c => [elId(c.el), c.in, c.out, c.speed, c.vol, SPEECH.has(c.el)]), V.voices.map(v => [v.start, v.dur, v.vol]), V.texts.filter(t => t.auto).map(t => [t.clip, t.at, t.dur])]);
  if (key === DUCK.key && DUCK.curve) return DUCK.curve;
  const R = DUCK_RATE, total = totalDur(), n = Math.ceil(total * R) + 2, tgt = new Uint8Array(n);
  const mark = (t0, t1) => { for (let i = Math.max(0, Math.floor(t0 * R)); i <= Math.min(n - 1, Math.ceil(t1 * R)); i++) tgt[i] = 1; };
  for (const v of V.voices) if (v.vol > 0.02 && v.kind !== 'amb') mark(v.start, v.start + v.dur);
  let cs = 0;
  for (const c of V.clips) {
    const d = clipDur(c);
    if (c.kind === 'video' && c.vol > 0.05) {
      const autos = V.texts.filter(t => t.clip === c.id && t.auto);
      if (autos.length) for (const t of autos) mark(cs + Math.max(0, t.at - c.in) / c.speed, cs + Math.min(c.out - c.in, t.at + t.dur - c.in) / c.speed);
      else {
        const sp = SPEECH.get(c.el);
        if (sp) { for (let i = Math.floor(cs * R); i < Math.min(n, (cs + d) * R); i++) { const src = c.in + (i / R - cs) * c.speed, j = Math.floor(src * 10); if (sp[j]) tgt[i] = 1; } }
        else speechOf(c);
      }
    }
    cs += d;
  }
  // 往前多看 0.2 秒（說話前就開始降），降得快、回來得慢，聽起來自然
  const g = new Float32Array(n);
  let cur = 1;
  for (let i = 0; i < n; i++) {
    let want = 1;
    for (let j = i; j < Math.min(n, i + 4); j++) if (tgt[j]) { want = DUCK_LEVEL; break; }
    cur += (want - cur) * (want < cur ? 0.3 : 0.06);
    g[i] = cur;
  }
  DUCK.key = key; DUCK.curve = g;
  return g;
}
function duckAt(t) {
  if (!duckOn()) return 1;
  const g = duckCurve();
  return g[clamp(Math.round(t * DUCK_RATE), 0, g.length - 1)];
}
async function duckReady() {
  if (!duckOn()) return;
  await Promise.all(V.clips.filter(c => c.kind === 'video' && c.vol > 0.05 && !V.texts.some(t => t.clip === c.id && t.auto)).map(speechOf));
  DUCK.key = '';
}

// ── 影片封面：自動挑幾個好看的畫面，加上大標題，匯出成封面圖 ──
const COVER = { shots: [], pick: 0, title: '', sub: '', style: 'pop', size: 'yt' };
const COVER_SIZES = [['yt', 'YouTube 16:9', 1280, 720], ['v', '直式 9:16', 1080, 1920], ['sq', '方形 1:1', 1080, 1080], ['ig', 'IG 4:5', 1080, 1350]];
const COVER_STYLES = [['pop', '粗體黃字'], ['bar', '白字底條'], ['side', '左側大字'], ['clean', '簡約細字']];
async function grabFrameAt(t, res) {
  seek(t);
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 25));
    const L = locate(Math.min(t, Math.max(0, totalDur() - 0.001)));
    if (!L.clip || L.clip.kind !== 'video' || (L.clip.el.readyState >= 2 && !L.clip.el.seeking)) break;
  }
  const r0 = V.res;
  V.clean = true; V.res = res; setVideoSize();
  const shot = cloneCanvas(VC);
  V.clean = false; V.res = r0; setVideoSize();
  return shot;
}
// 清楚（邊緣多）、亮度適中、顏色鮮豔的畫面分數高
function frameScore(cv) {
  const w = 160, hh = Math.round(160 * cv.height / cv.width), s = mk(w, hh), x = s.getContext('2d', { willReadFrequently: true });
  x.drawImage(cv, 0, 0, w, hh);
  const d = x.getImageData(0, 0, w, hh).data, g = new Float32Array(w * hh);
  let lum = 0, col = 0;
  for (let i = 0; i < g.length; i++) { const r = d[i * 4], gg = d[i * 4 + 1], b = d[i * 4 + 2]; g[i] = 0.299 * r + 0.587 * gg + 0.114 * b; lum += g[i]; col += Math.max(r, gg, b) - Math.min(r, gg, b); }
  lum /= g.length; col /= g.length;
  let lap = 0;
  for (let y = 1; y < hh - 1; y++) for (let xx = 1; xx < w - 1; xx++) { const i = y * w + xx, v = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]; lap += v * v; }
  lap /= (w - 2) * (hh - 2);
  const expo = Math.exp(-Math.pow((lum - 125) / 70, 2));
  return Math.sqrt(lap) * expo * (0.6 + col / 120);
}
async function openCoverMaker() {
  if (!V.clips.length) { toast('先加入影片或圖片'); return; }
  pause();
  const total = totalDur(), t0 = V.t, n = Math.min(12, Math.max(4, Math.round(total / 1.5))), cand = [];
  aiStatus('正在挑選好看的畫面…', 0);
  try {
    for (let i = 0; i < n; i++) {
      const t = total * (0.04 + 0.92 * i / Math.max(1, n - 1));
      const shot = await grabFrameAt(t, 360);
      cand.push({ t, shot, score: frameScore(shot) });
      aiStatus('正在挑選好看的畫面…', (i + 1) / n);
    }
  } finally { aiStatus(null); }
  // 分數高的優先，但彼此至少隔一段時間，才不會六張都差不多
  cand.sort((a, b) => b.score - a.score);
  const picks = [];
  for (const c of cand) if (picks.length < 6 && picks.every(p => Math.abs(p.t - c.t) > total / 10)) picks.push(c);
  for (const c of cand) if (picks.length < Math.min(6, cand.length) && !picks.includes(c)) picks.push(c);
  COVER.shots = picks; COVER.pick = 0;
  if (!COVER.title) { const tx = V.texts.find(t => !t.auto && !t.sticker && t.text && t.text !== '輸入文字'); COVER.title = tx ? tx.text.split('\n')[0] : ''; }
  seek(t0);
  coverDialog();
}
function drawCover(cv, shot) {
  const [, , W, H] = COVER_SIZES.find(s2 => s2[0] === COVER.size), x = cv.getContext('2d');
  cv.width = W; cv.height = H;
  const s = Math.max(W / shot.width, H / shot.height);
  x.imageSmoothingQuality = 'high';
  x.drawImage(shot, (W - shot.width * s) / 2, (H - shot.height * s) / 2, shot.width * s, shot.height * s);
  const title = COVER.title.trim(), sub = COVER.sub.trim(), fam = FONTS.hei[1], st = COVER.style;
  if (!title && !sub) return;
  const fit = (txt, size, maxW, weight) => { x.font = weight + ' ' + size + 'px ' + fam; const w = x.measureText(txt).width; return w > maxW ? size * maxW / w : size; };
  const lines = title.split('\n').filter(Boolean), base = Math.min(W, H);
  x.textBaseline = 'middle'; x.lineJoin = 'round';
  if (st === 'pop') {
    // 粗黃字＋黑邊，畫面下方加一點暗，字比較跳
    const g = x.createLinearGradient(0, H * 0.45, 0, H); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,.55)'); x.fillStyle = g; x.fillRect(0, H * 0.45, W, H * 0.55);
    let size = Math.min(...lines.map(l => fit(l, base * 0.16, W * 0.88, 900)), base * 0.16);
    x.font = '900 ' + size + 'px ' + fam; x.textAlign = 'center';
    const y0 = H * 0.8 - (lines.length - 1) * size * 1.12 - (sub ? size * 0.5 : 0);
    lines.forEach((l, i) => { const y = y0 + i * size * 1.12; x.lineWidth = size * 0.2; x.strokeStyle = '#111'; x.strokeText(l, W / 2, y); x.fillStyle = '#ffd400'; x.fillText(l, W / 2, y); });
    if (sub) { const ss = fit(sub, size * 0.45, W * 0.8, 700); x.font = '700 ' + ss + 'px ' + fam; x.lineWidth = ss * 0.18; x.strokeText(sub, W / 2, y0 + lines.length * size * 1.12); x.fillStyle = '#fff'; x.fillText(sub, W / 2, y0 + lines.length * size * 1.12); }
  } else if (st === 'bar') {
    let size = Math.min(...lines.map(l => fit(l, base * 0.11, W * 0.8, 800)), base * 0.11);
    x.font = '800 ' + size + 'px ' + fam; x.textAlign = 'center';
    const lh = size * 1.3, bh = lines.length * lh + (sub ? size * 0.9 : 0) + size * 0.6, by = H - bh - H * 0.07;
    x.fillStyle = 'rgba(12,12,16,.78)'; roundRectPath(x, W * 0.06, by, W * 0.88, bh, size * 0.3); x.fill();
    x.fillStyle = '#ff6f91'; x.fillRect(W * 0.06, by, W * 0.88, Math.max(4, size * 0.08));
    lines.forEach((l, i) => { x.fillStyle = '#fff'; x.fillText(l, W / 2, by + size * 0.3 + lh * (i + 0.5)); });
    if (sub) { const ss = fit(sub, size * 0.5, W * 0.8, 500); x.font = '500 ' + ss + 'px ' + fam; x.fillStyle = '#ddd'; x.fillText(sub, W / 2, by + size * 0.3 + lh * lines.length + size * 0.35); }
  } else if (st === 'side') {
    const g = x.createLinearGradient(0, 0, W * 0.75, 0); g.addColorStop(0, 'rgba(0,0,0,.72)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, W * 0.75, H);
    let size = Math.min(...lines.map(l => fit(l, base * 0.15, W * 0.55, 900)), base * 0.15);
    x.font = '900 ' + size + 'px ' + fam; x.textAlign = 'left';
    const y0 = H / 2 - (lines.length - 1) * size * 0.6 - (sub ? size * 0.4 : 0), x0 = W * 0.07;
    x.fillStyle = '#ff6f91'; x.fillRect(x0, y0 - size * 0.75, size * 0.9, size * 0.12);
    lines.forEach((l, i) => { x.fillStyle = '#fff'; x.fillText(l, x0, y0 + i * size * 1.15); });
    if (sub) { const ss = fit(sub, size * 0.38, W * 0.55, 500); x.font = '500 ' + ss + 'px ' + fam; x.fillStyle = '#e8e8e8'; x.fillText(sub, x0, y0 + lines.length * size * 1.15); }
  } else {
    let size = Math.min(...lines.map(l => fit(l, base * 0.09, W * 0.8, 500)), base * 0.09);
    x.font = '500 ' + size + 'px ' + FONTS.ming[1]; x.textAlign = 'center';
    x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = size * 0.4;
    const y0 = H / 2 - (lines.length - 1) * size * 0.65;
    lines.forEach((l, i) => { x.fillStyle = '#fff'; x.fillText(l, W / 2, y0 + i * size * 1.3); });
    if (sub) { const ss = size * 0.42; x.font = '400 ' + ss + 'px ' + fam; x.fillText(sub.split('').join(' '), W / 2, y0 + lines.length * size * 1.3 + ss * 0.2); }
    x.shadowBlur = 0;
  }
}
function coverDialog() {
  const card = $('#dlgCard'), close = () => { $('#dlg').hidden = true; card.style.maxWidth = ''; };
  card.style.maxWidth = '720px';
  const prev = h('canvas', { class: 'cover-prev' }), redraw = () => drawCover(prev, COVER.shots[COVER.pick].shot);
  const thumbs = h('div', { class: 'cover-thumbs' }, COVER.shots.map((s2, i) => {
    const b = h('button', { class: 'cover-thumb', 'aria-pressed': String(i === COVER.pick), title: '用這個畫面', onclick: () => { COVER.pick = i; $$('.cover-thumb', thumbs).forEach((x, j) => x.setAttribute('aria-pressed', String(j === i))); redraw(); } });
    b.append(s2.shot);
    return b;
  }));
  const ti = h('textarea', { id: 'coverTitle', rows: 2, placeholder: '大標題（可以換行）' }); ti.value = COVER.title;
  ti.addEventListener('input', () => { COVER.title = ti.value; redraw(); });
  const si = h('input', { id: 'coverSub', type: 'text', placeholder: '小標題（可不填）' }); si.value = COVER.sub;
  si.addEventListener('input', () => { COVER.sub = si.value; redraw(); });
  const styleBox = h('div'), sizeBox = h('div');
  chips(styleBox, COVER_STYLES, COVER.style, v => { COVER.style = v; redraw(); });
  chips(sizeBox, COVER_SIZES.map(s2 => [s2[0], s2[1]]), COVER.size, v => { COVER.size = v; redraw(); });
  card.replaceChildren(h('h2', { text: '製作影片封面' }), h('p', { class: 'hint', text: '已經幫你挑出比較清楚、好看的畫面，點一張來用：' }), thumbs,
    h('div', { class: 'cover-main' }, prev, h('div', { class: 'cover-side' },
      h('label', { class: 'field', for: 'coverTitle' }, '標題', ti), h('label', { class: 'field', for: 'coverSub' }, '小標題', si),
      h('h3', { text: '樣式' }), styleBox, h('h3', { text: '尺寸' }), sizeBox)),
    h('div', { class: 'actions' }, h('button', { class: 'btn', text: '關閉', onclick: close }),
      h('button', {
        class: 'btn primary', text: '匯出封面', onclick: async () => {
          // 匯出用高解析度重新擷取那一格
          const t = COVER.shots[COVER.pick].t;
          close();
          aiStatus('正在產生封面…', 1);
          const hi = await grabFrameAt(t, 1440), out = mk(4, 4);
          drawCover(out, hi);
          aiStatus(null);
          out.toBlob(b => saveFile('影片封面.jpg', b), 'image/jpeg', 0.93);
        }
      })));
  $('#dlg').hidden = false;
  if (document.fonts && document.fonts.load) document.fonts.load('900 40px ' + FONTS.hei[1], COVER.title || '標題').then(redraw, redraw); else redraw();
  redraw();
}

// ── 變速曲線：同一段影片「快→慢→快」等，重新產生一支影片（中間慢的地方用前後兩格混合，看起來比較順）──
const RAMPS = [['smf', '快→慢→快'], ['slow', '漸漸變慢'], ['fast', '漸漸變快'], ['bullet', '子彈時間']];
const rampRate = (k, u) => k === 'smf' ? 1.8 - 1.5 * Math.pow(Math.sin(Math.PI * u), 2) : k === 'slow' ? 1.6 - 1.3 * u : k === 'fast' ? 0.3 + 1.3 * u : 1.15 - 0.95 * Math.exp(-Math.pow((u - 0.5) / 0.1, 2));
async function rampClip(c, kind) {
  if (c.kind !== 'video') { toast('變速曲線只能用在影片片段'); return; }
  if (!canReencode() || vpBusy()) return;
  const len = c.out - c.in;
  if (len > 40) { toast('變速曲線一次最多 40 秒，請先把片段修剪短一點', 5000); return; }
  if (len < 1) { toast('片段太短了，至少要 1 秒'); return; }
  pause();
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  try {
    const v = await vpVideo(c), fps = 30, n = Math.max(2, Math.round(len * fps));
    const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)), w = Math.round(v.videoWidth * k / 2) * 2, hh = Math.round(v.videoHeight * k / 2) * 2;
    const cv = mk(w, hh), x = cv.getContext('2d'), frames = [];
    try {
      for (let i = 0; i < n; i++) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, c.in + (i + 0.5) / fps);
        x.drawImage(v, 0, 0, w, hh);
        frames.push(await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.92)));
        if (i % 5 === 0) aiStatus('正在讀取每一格畫面…' + vpEta(t0, i / n * 0.6), i / n * 0.6);
      }
    } finally { vpDrop(v); }
    // 依速度曲線決定每一格輸出要用原本的第幾格（可以是小數，小數就混合前後兩格）
    const fi = [];
    for (let u = 0; u < 1 && fi.length < 30 * 120;) { fi.push(u * (n - 1)); u += rampRate(kind, u) / (fps * len); }
    fi.push(n - 1);
    const enc = await mp4Writer(w, hh, fps, false), bm = new Map(), get = async i => { if (!bm.has(i)) { if (bm.size > 3) { const [k0, b0] = bm.entries().next().value; b0.close(); bm.delete(k0); } bm.set(i, await createImageBitmap(frames[i])); } return bm.get(i); };
    for (let j = 0; j < fi.length; j++) {
      if (VP.cancel) throw new Error('cancelled');
      const a = Math.floor(fi[j]), b = Math.min(n - 1, a + 1), g = fi[j] - a;
      x.globalAlpha = 1; x.drawImage(await get(a), 0, 0);
      if (g > 0.08 && b !== a) { x.globalAlpha = g; x.drawImage(await get(b), 0, 0); x.globalAlpha = 1; }
      await enc.add(cv);
      if (j % 5 === 0) aiStatus('正在套用變速曲線…', 0.6 + j / fi.length * 0.38);
    }
    for (const b of bm.values()) b.close();
    const buf = await enc.finish(null);
    aiStatus(null);
    const outAt = src => { const idx = (src - c.in) * fps; let j = 0; while (j < fi.length - 1 && fi[j] < idx) j++; return j / fps; };
    await replaceClip(c, buf, '變速_' + c.name.replace(/\.[^.]+$/, '') + '.mp4', t => {
      if (t.auto) return null;   // 聲音拿掉了，自動字幕也拿掉
      const a = outAt(t.at), e = outAt(t.at + t.dur);
      t.at = a; t.dur = Math.max(0.5, e - a);
      return true;
    });
    const nc = V.clips.find(q => q.id === V.sel);
    if (nc) { nc.speed = 1; nc.vol = 0; rebuildTL(); vPanel(); vCommit(); }
    toast('已套用「' + RAMPS.find(r => r[0] === kind)[1] + '」。變速的影片聲音會變怪，已經拿掉，建議加上配樂。不滿意可以按復原。', 6000);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') toast('變速曲線失敗：這個影片格式沒辦法逐格讀取，或瀏覽器不支援影片編碼。', 6000);
  }
  VP.busy = false;
}

// ── 自動剪精華：聽音量、看畫面動作，挑出最精彩的幾段接起來 ──
async function highlightClip(c, target) {
  if (c.kind !== 'video') { toast('自動剪精華只能用在影片片段'); return; }
  if (vpBusy()) return;
  const len = c.out - c.in;
  if (len < target * 1.3) { toast('這段影片只有 ' + Math.round(len) + ' 秒，不用剪精華；可以選比較短的長度', 5000); return; }
  pause();
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  try {
    const STEP = 0.5, n = Math.floor(len / STEP);
    aiStatus('正在聽影片的聲音…', 0.02);
    let a = null;
    try { a = c.file ? await decodeAudio16k(c.file) : null; } catch (e) { a = null; }
    const loud = new Float32Array(n);
    if (a) for (let i = 0; i < n; i++) { const s0 = Math.floor((c.in + i * STEP) * 16000), s1 = Math.min(a.length, s0 + 8000); let s2 = 0; for (let k = s0; k < s1; k++) s2 += a[k] * a[k]; loud[i] = Math.sqrt(s2 / Math.max(1, s1 - s0)); }
    const v = await vpVideo(c), cv = mk(4, 4), motion = new Float32Array(n);
    let prev = null;
    try {
      for (let i = 0; i < n; i++) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, c.in + i * STEP + STEP / 2);
        const g = gray(v, 96, cv);
        if (prev) { let d = 0; for (let k = 0; k < g.g.length; k++) d += Math.abs(g.g[k] - prev.g[k]); motion[i] = d / g.g.length; }
        prev = g;
        aiStatus('正在找最精彩的片段…' + vpEta(t0, i / n), 0.05 + i / n * 0.9);
      }
    } finally { vpDrop(v); }
    if (n > 1) motion[0] = motion[1];
    // 正規化後加權，再用 2 秒平滑；太大的動作（換場、甩鏡）不要算太多
    const norm = arr => { const so = Array.from(arr).sort((x, y) => x - y), lo = so[Math.floor(so.length * 0.1)], hi = so[Math.floor(so.length * 0.95)] || 1; return Array.from(arr, x => clamp((x - lo) / Math.max(1e-6, hi - lo), 0, 1)); };
    const L2 = norm(loud), M2 = norm(motion.map(m => Math.min(m, 40))), raw = L2.map((l, i) => (a ? 0.55 * l : 0) + (a ? 0.45 : 1) * M2[i]);
    const score = raw.map((_, i) => { let s2 = 0, k = 0; for (let j = Math.max(0, i - 2); j <= Math.min(n - 1, i + 2); j++) { s2 += raw[j]; k++; } return s2 / k; });
    const seg = target <= 15 ? 2.5 : target <= 30 ? 3.5 : 5, segN = Math.round(seg / STEP), used = new Uint8Array(n), picks = [];
    let total = 0;
    while (total < target - 0.5) {
      let best = -1, bi = -1;
      for (let i = 0; i + segN <= n; i++) {
        let ok = true, s2 = 0;
        for (let j = Math.max(0, i - 2); j < Math.min(n, i + segN + 2); j++) if (used[j]) { ok = false; break; }
        if (!ok) continue;
        for (let j = i; j < i + segN; j++) s2 += score[j];
        if (s2 > best) { best = s2; bi = i; }
      }
      if (bi < 0) break;
      for (let j = bi; j < bi + segN; j++) used[j] = 1;
      // 起點、終點往附近比較安靜的地方挪一點，才不會切在一句話中間
      const quiet = (i0, dir) => { let bj = i0, bl = Infinity; for (let d = 0; d <= 2; d++) { const j = clamp(i0 + d * dir, 0, n - 1); if (loud[j] < bl) { bl = loud[j]; bj = j; } } return bj; };
      const s0 = quiet(bi, -1), s1 = Math.max(s0 + 2, quiet(bi + segN, 1));
      picks.push([c.in + s0 * STEP, Math.min(c.out, c.in + s1 * STEP)]);
      total += (s1 - s0) * STEP;
    }
    aiStatus(null);
    if (!picks.length) { toast('找不到明顯的精彩片段'); VP.busy = false; return; }
    picks.sort((x, y) => x[0] - y[0]);
    const pieces = picks.map(([s0, e0], i) => ({ ...c, id: ++vid, in: s0, out: e0, cap: { ...c.cap }, trans: i ? 'fade' : c.trans, fadeIn: !i && c.fadeIn, fadeOut: i === picks.length - 1 && c.fadeOut, fade: false }));
    V.texts = V.texts.filter(t => {
      if (t.clip !== c.id) return true;
      const own = pieces.find(q => t.at >= q.in && t.at < q.out);
      if (!own) return false;
      t.clip = own.id;
      return true;
    });
    V.clips.splice(V.clips.indexOf(c), 1, ...pieces);
    V.sel = null;
    rebuildTL(); vPanel(); seek(clipStart(pieces[0])); vCommit();
    toast('已剪成 ' + Math.round(pieces.reduce((s2, p) => s2 + clipDur(p), 0)) + ' 秒精華（' + pieces.length + ' 段，中間用淡化接起來）。不滿意可以按復原。', 6000);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') toast('自動剪精華失敗：這個影片格式沒辦法逐格讀取', 5000);
  }
  VP.busy = false;
}

// ── 全景接圖：左右連續拍的照片自動對齊、接成一張，接縫用漸層融合、亮度自動調一致 ──
function panoGray(cv, hh) {
  const w = Math.max(8, Math.round(cv.width * hh / cv.height)), s = mk(w, hh), x = s.getContext('2d', { willReadFrequently: true });
  x.drawImage(cv, 0, 0, w, hh);
  const d = x.getImageData(0, 0, w, hh).data, g = new Float32Array(w * hh);
  for (let i = 0; i < g.length; i++) g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
  return { g, w, h: hh };
}
// B 接在 A 的右邊：找重疊寬度 ov 和上下位移 dy（都是灰階縮圖的像素），回傳相關係數最高的
function panoMatch(A, B) {
  let best = { score: -2, ov: 0, dy: 0 };
  const H = A.h, maxDy = Math.round(H * 0.08);
  const ncc = (ov, dy, step) => {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
    const ax0 = A.w - ov;
    for (let y = Math.max(0, dy) + 2; y < Math.min(H, H + dy) - 2; y += step) for (let x = 2; x < ov - 2; x += step) {
      const a = A.g[y * A.w + ax0 + x], b = B.g[(y - dy) * B.w + x];
      sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
    }
    if (n < 50) return -2;
    const cov = sab / n - (sa / n) * (sb / n), va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
    return cov / Math.sqrt(Math.max(1e-6, va * vb));
  };
  const lo = Math.round(Math.min(A.w, B.w) * 0.1), hi = Math.round(Math.min(A.w, B.w) * 0.8);
  for (let ov = lo; ov <= hi; ov += 3) for (let dy = -maxDy; dy <= maxDy; dy += 3) { const s2 = ncc(ov, dy, 3); if (s2 > best.score) best = { score: s2, ov, dy }; }
  const c0 = best;
  for (let ov = c0.ov - 3; ov <= c0.ov + 3; ov++) for (let dy = c0.dy - 3; dy <= c0.dy + 3; dy++) { if (ov < lo || ov > hi) continue; const s2 = ncc(ov, dy, 2); if (s2 > best.score) best = { score: s2, ov, dy }; }
  return best;
}
async function stitchPanorama(cvs) {
  const H0 = Math.min(1600, ...cvs.map(c => c.height));
  const imgs = cvs.map(c => { const w = Math.round(c.width * H0 / c.height), o = mk(w, H0), x = o.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, w, H0); return o; });
  const GH = 240, k = H0 / GH, grays = imgs.map(c => panoGray(c, GH));
  // 照放進來的順序和反過來（從右往左拍的）都試，選對得比較好的
  const chain = order => { const m = []; for (let i = 0; i < order.length - 1; i++) m.push(panoMatch(grays[order[i]], grays[order[i + 1]])); return m; };
  let order = imgs.map((_, i) => i), m = chain(order);
  const avg = a => a.reduce((s2, x) => s2 + x.score, 0) / a.length;
  { const r = order.slice().reverse(), m2 = chain(r); if (avg(m2) > avg(m) + 0.01) { order = r; m = m2; } }
  if (m.some(x => x.score < 0.35)) return { fail: true, score: avg(m) };
  // 位置與亮度
  const pos = [{ x: 0, y: 0, gain: 1 }];
  for (let i = 0; i < m.length; i++) {
    const A = imgs[order[i]], p = pos[i], ov = Math.round(m[i].ov * k), dy = Math.round(m[i].dy * k);
    const ga = grays[order[i]], gb = grays[order[i + 1]], ovg = m[i].ov;
    let sa = 0, sb = 0;
    for (let y = 0; y < GH; y += 2) for (let x = 0; x < ovg; x += 2) { sa += ga.g[y * ga.w + ga.w - ovg + x]; sb += gb.g[clamp(y - m[i].dy, 0, GH - 1) * gb.w + x]; }
    pos.push({ x: p.x + A.width - ov, y: p.y + dy, gain: p.gain * clamp(sa / Math.max(1, sb), 0.7, 1.4), ov });
  }
  const minY = Math.min(...pos.map(p => p.y)), maxY = Math.max(...pos.map(p => p.y));
  const W = pos[pos.length - 1].x + imgs[order[order.length - 1]].width, HH = H0 - (maxY - minY);
  const out = mk(W, HH), ox = out.getContext('2d');
  for (let i = 0; i < order.length; i++) {
    const im = imgs[order[i]], p = pos[i], layer = mk(im.width, im.height), lx = layer.getContext('2d');
    if (HAS_FILTER && Math.abs(p.gain - 1) > 0.02) lx.filter = 'brightness(' + p.gain.toFixed(3) + ')';
    lx.drawImage(im, 0, 0); lx.filter = 'none';
    if (i > 0) {
      // 接縫：重疊區從左到右漸漸蓋上去
      const ov = pos[i].ov, g = lx.createLinearGradient(0, 0, ov, 0);
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,1)');
      // destination-in 會把沒畫到的地方全部清掉，所以用一個橫跨整張的漸層一次畫完（過了重疊區就是全不透明）
      lx.globalCompositeOperation = 'destination-in';
      lx.fillStyle = g; lx.fillRect(0, 0, im.width, im.height);
      lx.globalCompositeOperation = 'source-over';
    }
    ox.drawImage(layer, p.x, p.y - maxY);
  }
  return { cv: out, score: avg(m) };
}
async function makePanorama() {
  const cvs = C.imgs.filter(it => !it.vid).map(it => it.cv);
  if (cvs.length < 2) { toast('全景接圖要 2 張以上的照片'); return; }
  aiStatus('正在對齊照片、接成全景圖…', 1);
  await new Promise(r => setTimeout(r, 30));
  let res;
  try { res = await stitchPanorama(cvs); } catch (e) { res = { fail: true }; }
  aiStatus(null);
  if (res.fail) { toast('照片之間找不到重疊的地方，接不起來。請用同一個位置左右轉動拍、每張重疊三分之一左右。', 7000); return; }
  setMode('photo'); setPhotoImage(res.cv); showTool('crop');
  toast('全景圖接好了！可以在這裡裁切、調色後匯出。', 5000);
}

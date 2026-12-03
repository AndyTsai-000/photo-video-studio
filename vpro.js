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
function startBoxPick(c) {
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
    clip: c,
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
  if (VP.pick && VP.pick.clip === clip) {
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
  Object.assign(nc, { speed: c.speed, vol: c.vol, filter: c.filter, b: c.b, c: c.c, s: c.s, fit: c.fit, rot: c.rot, flip: c.flip, zoom: c.zoom, trans: c.trans, kb: c.kb, vig: c.vig, fx: c.fx, fadeIn: c.fadeIn, fadeOut: c.fadeOut, cap: { ...c.cap }, capOn: c.capOn });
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
    const mk2 = st => {
      const mime = recMime(st.getAudioTracks().length > 0), r = new MediaRecorder(st, mime ? { mimeType: mime, videoBitsPerSecond: 8e6 } : undefined), parts = [];
      r.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); };
      return { r, parts, mime: mime || r.mimeType || 'video/webm' };
    };
    const recs = [mk2(new MediaStream(tracks))];
    if (screen && cam) recs.push(mk2(new MediaStream(cam.getVideoTracks())));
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

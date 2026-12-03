// 動漫風（照片）＋找臉（打碼用）
// 動漫風用 AnimeGANv3（動畫、日系人像、素描線稿）；黑白漫畫＝素描線稿＋依明暗疊網點
// 找臉用 OpenCV 的 YuNet（0.2MB），遠處的小臉、側臉也找得到，給照片和影片的「自動打碼」共用
const ANIME_STYLES = [
  ['anime', '動畫', 'anime.onnx'],
  ['face', '日系人像', 'anime_face.onnx'],
  ['sketch', '素描線稿', 'anime_sketch.onnx'],
  ['manga', '黑白漫畫', 'anime_sketch.onnx']
];
// 畫布 → AnimeGAN 要的輸入（NHWC、-1..1），寬高取 8 的倍數
function animeInput(src, L) {
  const k = Math.min(1, L / Math.max(src.width, src.height));
  const w = Math.max(32, Math.round(src.width * k / 8) * 8), hh = Math.max(32, Math.round(src.height * k / 8) * 8);
  const c = mk(w, hh), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high'; x.drawImage(src, 0, 0, w, hh);
  const d = x.getImageData(0, 0, w, hh).data, t = new Float32Array(w * hh * 3);
  for (let i = 0, j = 0; i < d.length; i += 4, j += 3) { t[j] = d[i] / 127.5 - 1; t[j + 1] = d[i + 1] / 127.5 - 1; t[j + 2] = d[i + 2] / 127.5 - 1; }
  return { t, w, hh };
}
function animeOutput(o, w, hh) {
  const c = mk(w, hh), x = c.getContext('2d'), id = x.createImageData(w, hh), d = o.data;
  for (let i = 0, j = 0; j < d.length; i += 4, j += 3) { id.data[i] = (d[j] + 1) * 127.5; id.data[i + 1] = (d[j + 1] + 1) * 127.5; id.data[i + 2] = (d[j + 2] + 1) * 127.5; id.data[i + 3] = 255; }
  x.putImageData(id, 0, 0);
  return c;
}
// 跑一次動漫模型；opts.quiet 時不顯示進度條（影片逐格處理用），opts.gpu 先試顯示卡
async function animeRun(src, style, L, opts) {
  opts = opts || {};
  const st = ANIME_STYLES.find(s => s[0] === style) || ANIME_STYLES[0];
  const { t, w, hh } = animeInput(src, L);
  const m = await aiCall({ type: 'run', url: MODEL_DIR + st[2], feeds: { input: { data: t, dims: [1, hh, w, 3] } }, quiet: !!opts.quiet, gpu: !!opts.gpu }, [t.buffer], opts.label || '正在畫成動漫風…', 1);
  if (opts.onEp) opts.onEp(m.ep);
  let out = animeOutput(m.out.output, w, hh);
  if (style === 'manga') out = mangaTone(src, out);
  return out;
}
// 黑白漫畫：線稿保留，暗的地方疊斜 45° 的網點、最暗的地方塗黑
function mangaTone(src, lines) {
  const w = lines.width, hh = lines.height, g = mk(w, hh), gx = g.getContext('2d');
  gx.imageSmoothingQuality = 'high';
  if (HAS_FILTER) gx.filter = 'blur(' + Math.max(1, w / 500) + 'px)';
  gx.drawImage(src, 0, 0, w, hh); gx.filter = 'none';
  const sd = gx.getImageData(0, 0, w, hh).data, lx = lines.getContext('2d'), li = lx.getImageData(0, 0, w, hh), ld = li.data;
  const P = Math.max(4, Math.round(Math.max(w, hh) / 170)), r2 = (P * 0.42) ** 2, r3 = (P * 0.62) ** 2;
  for (let y = 0; y < hh; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, lum = (0.299 * sd[i] + 0.587 * sd[i + 1] + 0.114 * sd[i + 2]) / 255;
    // 45° 旋轉的網格，算到最近網點中心的距離
    const u = (x + y) / Math.SQRT2, v = (x - y) / Math.SQRT2, du = u - Math.round(u / P) * P, dv = v - Math.round(v / P) * P, dd = du * du + dv * dv;
    let tone = 255;
    if (lum < 0.15) tone = 20;
    else if (lum < 0.32) tone = dd < r3 ? 30 : 255;
    else if (lum < 0.5) tone = dd < r2 ? 60 : 255;
    const line = Math.min(ld[i], ld[i + 1], ld[i + 2]), v2 = Math.min(line, tone);
    ld[i] = ld[i + 1] = ld[i + 2] = v2;
  }
  lx.putImageData(li, 0, 0);
  return lines;
}
async function runAnime(style) {
  if (!P.base) return;
  // 換風格時從原本的照片重畫，不要疊在上一次的動漫圖上
  const A = P.anime, base = A && A.out === P.base ? A.before : P.base, start = P.base;
  try {
    const L = isTouchDevice() ? 768 : 1152;
    const out = await animeRun(base, style, L, { gpu: true, label: '正在畫成「' + ANIME_STYLES.find(s => s[0] === style)[1] + '」…（第一次要下載約 ' + (style === 'anime' ? 7 : style === 'face' ? 6 : 4) + 'MB）' });
    if (P.base !== start) return;   // 處理中換了照片或又改了別的
    const after = mk(base.width, base.height), ax = after.getContext('2d');
    ax.imageSmoothingQuality = 'high'; ax.drawImage(out, 0, 0, after.width, after.height);
    pushHistory();
    P.anime = { before: base, after, amt: 100, style };
    P.base = after; P.anime.out = after;
    showTool('anime'); requestRender();
    toast('完成！不夠像可以換其他風格，或用「強度」把原本的照片混回來一點', 4500);
  } catch (e) { aiErrorToast(e); }
}
function mixAnime(v) {
  const A = P.anime, c = mk(A.after.width, A.after.height), x = c.getContext('2d');
  x.drawImage(A.before, 0, 0, c.width, c.height);
  x.globalAlpha = v / 100; x.drawImage(A.after, 0, 0);
  A.amt = v; P.base = c; A.out = c;
  requestRender();
}
PANELS.anime = function (el) {
  const A = P.anime && P.anime.out === P.base ? P.anime : null;
  el.append(h('h2', { text: '動漫風' }));
  el.append(h('p', { text: '把照片畫成動畫、漫畫或素描。點一個風格就會開始畫，全程在你的裝置上處理。' }));
  chips(el, ANIME_STYLES.map(s => [s[0], s[1]]), A ? A.style : '', v => runAnime(v));
  if (A) slider(el, { label: '強度', min: 0, max: 100, value: A.amt, def: 100, fmt: v => v + '%', onInput: mixAnime });
  el.append(h('p', { class: 'hint', text: '風景、街景、全身照選「動畫」；臉部近照選「日系人像」最像。第一次使用要下載 4～7MB 的模型。' }));
};

// ── 找臉（YuNet）──
// 回傳原圖座標的臉框 [{x, y, w, h, score}]；L 是送進模型的長邊（越大越找得到小臉，但越慢）
async function detectFaceBoxes(src, L, opts) {
  opts = opts || {};
  const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
  const k = Math.min(L || 640, Math.max(sw, sh)) / Math.max(sw, sh);
  const W = Math.ceil(sw * k / 32) * 32, H = Math.ceil(sh * k / 32) * 32;
  if (!detectFaceBoxes.cv) detectFaceBoxes.cv = mk(W, H);
  const c = detectFaceBoxes.cv;
  c.width = W; c.height = H;
  const x = c.getContext('2d', { willReadFrequently: true });
  x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
  x.drawImage(src, 0, 0, Math.round(sw * k), Math.round(sh * k));
  const d = x.getImageData(0, 0, W, H).data, n = W * H, t = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) { t[i] = d[i * 4 + 2]; t[n + i] = d[i * 4 + 1]; t[2 * n + i] = d[i * 4]; }   // 模型吃 BGR、0..255
  const m = await aiCall({ type: 'run', url: MODEL_DIR + 'yunet.onnx', feeds: { input: { data: t, dims: [1, 3, H, W] } }, quiet: !!opts.quiet }, [t.buffer], opts.label || '正在找臉…', 1);
  const o = m.out, thr = opts.thr || 0.55, dets = [];
  for (const s of [8, 16, 32]) {
    const cls = o['cls_' + s].data, obj = o['obj_' + s].data, bb = o['bbox_' + s].data, cols = W / s;
    for (let i = 0; i < cls.length; i++) {
      const sc = Math.sqrt(clamp(cls[i], 0, 1) * clamp(obj[i], 0, 1));
      if (sc < thr) continue;
      const r = Math.floor(i / cols), cc = i % cols;
      const cx = (cc + bb[i * 4]) * s, cy = (r + bb[i * 4 + 1]) * s, bw = Math.exp(bb[i * 4 + 2]) * s, bh = Math.exp(bb[i * 4 + 3]) * s;
      dets.push({ x: (cx - bw / 2) / k, y: (cy - bh / 2) / k, w: bw / k, h: bh / k, score: sc });
    }
  }
  dets.sort((a, b) => b.score - a.score);
  const iou = (a, b) => { const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)), iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y)), I = ix * iy; return I / (a.w * a.h + b.w * b.h - I); };
  const keep = [];
  for (const dd of dets) if (keep.every(e => iou(e, dd) < 0.3)) keep.push(dd);
  return keep;
}
// 照片：把所有臉打上馬賽克（或模糊）
async function autoMosaicFaces(kind) {
  if (!P.base) return;
  let faces;
  try { faces = await detectFaceBoxes(P.base, isTouchDevice() ? 960 : 1280, { label: '正在找照片裡的臉…' }); }
  catch (e) { aiErrorToast(e); return; }
  if (!faces.length) { toast('找不到臉。可以直接用筆刷塗抹要遮的地方'); return; }
  pushHistory();
  const out = cloneCanvas(P.base), x = out.getContext('2d'), fill = kind === 'blur' ? blurCopy(P.base) : pixelate(P.base);
  x.save();
  x.beginPath();
  for (const f of faces) { const cx = f.x + f.w / 2, cy = f.y + f.h / 2; x.moveTo(cx + f.w * 0.7, cy); x.ellipse(cx, cy, f.w * 0.7, f.h * 0.78, 0, 0, Math.PI * 2); }
  x.clip(); x.drawImage(fill, 0, 0); x.restore();
  P.base = out;
  requestRender();
  toast('已遮住 ' + faces.length + ' 張臉。漏掉的可以用筆刷補塗，不滿意可以按復原。', 5000);
}
function blurCopy(src) {
  const k = Math.max(src.width, src.height) / 40, s = mk(Math.max(2, src.width / k), Math.max(2, src.height / k));
  s.getContext('2d').drawImage(src, 0, 0, s.width, s.height);
  const out = mk(src.width, src.height), x = out.getContext('2d');
  x.imageSmoothingQuality = 'high'; x.drawImage(s, 0, 0, out.width, out.height);
  return out;
}
// 畫筆面板的「馬賽克」多兩顆：自動找臉打碼
{
  const _brush = PANELS.brush;
  PANELS.brush = function (el) {
    _brush(el);
    if (P.brushMode !== 'mosaic') return;
    el.append(h('div', { class: 'btn-row two' },
      h('button', { class: 'btn primary', text: '自動遮住所有臉', onclick: () => autoMosaicFaces('mosaic') }),
      h('button', { class: 'btn', text: '臉部改成模糊', onclick: () => autoMosaicFaces('blur') })));
  };
}
// 工具列加上「動漫風」
(function () {
  PHOTO_TOOLS.splice(PHOTO_TOOLS.findIndex(t => t[0] === 'restore') + 1, 0, ['anime', '動漫風']);
  const g = PHOTO_GROUPS.find(x => x[0] === 'AI 工具')[1];
  g.splice(g.indexOf('restore') + 1, 0, 'anime');
  TOOL_ICONS.anime = '<path d="M5 19c1.5-5 4.5-8 7-8s5.5 3 7 8"/><path d="M8.5 9.5l-2-5 4 2.5M15.5 9.5l2-5-4 2.5"/><circle cx="10" cy="14.5" r=".9"/><circle cx="14" cy="14.5" r=".9"/>';
})();

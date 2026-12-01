// 手動剪輯的進階功能：剪掉停頓和贅字、智慧裁切（畫面跟著人物）、人像去背換背景、
// 畫中畫與綠幕、倒轉播放、字幕翻譯
V.overlays = [];
V.selOver = null;
V.capShow = 'orig';
const TRACKS = new WeakMap();
const SEG = { seg: null, loading: false, failed: false, last: 0, masks: new WeakMap() };
const OBJ_MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const SELFIE_MODEL = 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_segmenter/float16/latest/selfie_segmenter.tflite';

// ── 剪掉停頓和贅字 ──
const FILLER = /^[嗯呃啊欸額喔哦唔恩痾嘛啦呀\s，。、…]+$|^(um+|uh+|er+|ah+|hmm+)[,.\s]*$/i;
async function cutPauses(c, gap, quiet) {
  if (c.kind !== 'video' || !c.file) { if (!quiet) toast('只有影片片段可以剪掉停頓'); return 0; }
  aiStatus('正在聽「' + c.name + '」哪裡沒有說話…', 1);
  let a;
  try { a = await decodeAudio16k(c.file); } finally { aiStatus(null); }
  if (!a) { if (!quiet) toast('這個片段沒有聲音'); return 0; }
  const FR = 320, sr = 16000, i0 = Math.floor(c.in * sr / FR), i1 = Math.min(Math.floor(a.length / FR), Math.ceil(c.out * sr / FR));
  const rms = [];
  for (let i = i0; i < i1; i++) { let s = 0; for (let k = i * FR; k < (i + 1) * FR; k++) s += a[k] * a[k]; rms.push(Math.sqrt(s / FR)); }
  if (rms.length < 10) return 0;
  const sorted = rms.slice().sort((x, y) => x - y), pct = p => sorted[Math.floor(p * (sorted.length - 1))];
  const thr = Math.max(pct(0.15) * 2.5, pct(0.95) * 0.08, 0.004), pad = 0.15, step = FR / sr;
  const cuts = [];
  for (let i = 0; i < rms.length;) {
    if (rms[i] >= thr) { i++; continue; }
    let j = i;
    while (j < rms.length && rms[j] < thr) j++;
    const s = c.in + i * step, e = c.in + j * step;
    // 開頭、結尾的空白整段剪掉（留一點點）；中間的停頓前後各留一小段，聽起來才自然
    if (e - s >= gap) cuts.push([i === 0 ? c.in : s + pad, j >= rms.length ? c.out : e - pad]);
    i = j;
  }
  // 自動字幕裡只有「嗯、呃、啊」的句子也剪掉
  for (const t of V.texts) if (t.clip === c.id && t.auto && FILLER.test(t.text.trim())) cuts.push([t.at, t.at + t.dur]);
  cuts.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const k of cuts) { const last = merged[merged.length - 1]; if (last && k[0] <= last[1] + 0.05) last[1] = Math.max(last[1], k[1]); else merged.push(k.slice()); }
  const keep = [];
  let p = c.in;
  for (const [s, e] of merged) { if (s - p > 0.15) keep.push([p, s]); p = Math.max(p, e); }
  if (c.out - p > 0.15) keep.push([p, c.out]);
  const saved = (c.out - c.in) - keep.reduce((n, k) => n + k[1] - k[0], 0);
  if (!keep.length || saved < 0.3) { if (!quiet) toast('「' + c.name + '」沒有明顯的停頓'); return 0; }
  const pieces = keep.map(([s, e], i) => ({ ...c, id: ++vid, in: s, out: e, cap: { ...c.cap }, trans: i ? 'none' : c.trans, fadeIn: !i && c.fadeIn, fadeOut: i === keep.length - 1 && c.fadeOut, fade: false }));
  V.texts = V.texts.filter(t => {
    if (t.clip !== c.id) return true;
    const own = pieces.find(q => t.at >= q.in && t.at < q.out) || pieces.find(q => q.in > t.at && q.in < t.at + t.dur);
    if (!own) return false;
    t.clip = own.id;
    return true;
  });
  V.clips.splice(V.clips.indexOf(c), 1, ...pieces);
  return saved / c.speed;
}
async function cutPausesUI(clips, gap) {
  pause();
  let saved = 0, n = 0;
  for (const c of clips) { const s = await cutPauses(c, gap, clips.length > 1); if (s) { saved += s; n++; } }
  V.sel = null;
  rebuildTL(); vPanel(); seek(0); vCommit();
  if (n || clips.length === 1) toast(saved ? '已剪掉停頓，影片縮短 ' + saved.toFixed(1) + ' 秒。不滿意可以按上方的復原。' : '沒有找到明顯的停頓', 5000);
  else toast('沒有找到明顯的停頓');
}

// ── 智慧裁切：找出畫面裡的人（或主要物體），裁切時跟著它移動 ──
let OBJ_DET = null;
async function objDetector() {
  if (OBJ_DET) return OBJ_DET;
  const vision = await mpVision();
  const opt = d => ({ baseOptions: { modelAssetPath: OBJ_MODEL, delegate: d }, runningMode: 'IMAGE', scoreThreshold: 0.3, maxResults: 5 });
  try { OBJ_DET = await vision.ObjectDetector.createFromOptions(PRO.files, opt('GPU')); }
  catch (e) { OBJ_DET = await vision.ObjectDetector.createFromOptions(PRO.files, opt('CPU')); }
  return OBJ_DET;
}
function pickSubject(res, w, h) {
  let best = null, bs = 0;
  for (const d of res.detections || []) {
    const b = d.boundingBox, cat = d.categories[0] || {}, person = cat.categoryName === 'person';
    const s = (b.width * b.height) / (w * h) * (cat.score || 0.5) * (person ? 3 : 1);
    if (s > bs) { bs = s; best = { x: (b.originX + b.width / 2) / w, y: (b.originY + b.height * (person ? 0.3 : 0.5)) / h }; }
  }
  return best;
}
async function trackClip(c, onProg) {
  const det = await objDetector(), cv = mk(320, 180), x = cv.getContext('2d');
  if (c.kind !== 'video') {
    const s = 320 / c.el.width; cv.width = 320; cv.height = Math.max(1, Math.round(c.el.height * s));
    x.drawImage(c.el, 0, 0, cv.width, cv.height);
    const p = pickSubject(det.detect(cv), cv.width, cv.height) || { x: 0.5, y: 0.5 };
    TRACKS.set(c.el, { t0: 0, step: 1, xs: [p.x], ys: [p.y] });
    return;
  }
  const same = V.clips.filter(k => k.el === c.el), t0 = Math.min(...same.map(k => k.in)), t1 = Math.max(...same.map(k => k.out));
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = c.el.src;
  await new Promise(r => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 5000); });
  const step = 1 / 3, n = Math.max(1, Math.ceil((t1 - t0) / step)), xs = [], ys = [];
  cv.height = Math.max(1, Math.round(320 * (v.videoHeight || 9) / (v.videoWidth || 16)));
  for (let i = 0; i <= n; i++) {
    await waitSeek(v, Math.min(t1 - 0.02, t0 + i * step));
    x.drawImage(v, 0, 0, cv.width, cv.height);
    const p = pickSubject(det.detect(cv), cv.width, cv.height);
    xs.push(p ? p.x : NaN); ys.push(p ? p.y : NaN);
    if (onProg) onProg(i / n);
  }
  v.removeAttribute('src'); v.load();
  // 沒偵測到的時間點用前後的位置補上，再平滑，鏡頭才不會一直抖
  const fill = a => { let last = NaN; for (let i = 0; i < a.length; i++) { if (isNaN(a[i])) a[i] = last; else last = a[i]; } last = NaN; for (let i = a.length - 1; i >= 0; i--) { if (isNaN(a[i])) a[i] = last; else last = a[i]; } for (let i = 0; i < a.length; i++) if (isNaN(a[i])) a[i] = 0.5; };
  const smooth = a => a.map((_, i) => { let s = 0, k = 0; for (let j = Math.max(0, i - 4); j <= Math.min(a.length - 1, i + 4); j++) { s += a[j]; k++; } return s / k; });
  fill(xs); fill(ys);
  TRACKS.set(c.el, { t0, step, xs: smooth(smooth(xs)), ys: smooth(smooth(ys)) });
}
async function smartReframe(clips) {
  pause();
  const list = clips.filter(c => !TRACKS.has(c.el) || c.kind !== 'video' || !TRACKS.get(c.el));
  try {
    let k = 0;
    for (const c of list) { await trackClip(c, p => aiStatus('正在找畫面裡的人（' + (k + 1) + '／' + list.length + '）…', (k + p) / list.length)); k++; }
  } catch (e) { aiStatus(null); toast('智慧裁切無法啟動：下載不到偵測模型。請確認網路；在 Claude 頁面裡請改用獨立網址版本。', 6000); return; }
  aiStatus(null);
  for (const c of clips) { c.follow = true; if (c.fit !== 'cover') c.fit = 'cover'; }
  vPanel(); drawFrame(); vCommit();
  toast('已開啟智慧裁切，畫面會跟著人物移動');
}
// 畫面要往哪邊挪，主角才會在畫面中間（不會挪到露出黑邊）
function followShift(c, dw, dh, W, H) {
  const tr = c.follow && TRACKS.get(c.el);
  if (!tr || c.rot % 360) return [0, 0];
  const t = c.kind === 'video' ? c.el.currentTime : 0, f = clamp((t - tr.t0) / tr.step, 0, tr.xs.length - 1), i = Math.floor(f), g = f - i;
  const at = a => a[i] * (1 - g) + (a[Math.min(a.length - 1, i + 1)]) * g;
  let x = at(tr.xs), y = at(tr.ys);
  if (c.flip) x = 1 - x;
  const mx = Math.max(0, (dw - W) / 2), my = Math.max(0, (dh - H) / 2);
  return [clamp(-(x - 0.5) * dw, -mx, mx), clamp(-(y - 0.5) * dh, -my, my)];
}

// ── 人像分割（去背換背景、畫中畫去背）──
async function loadSeg() {
  if (SEG.seg || SEG.loading || SEG.failed) return;
  SEG.loading = true;
  try {
    const vision = await mpVision();
    const opt = d => ({ baseOptions: { modelAssetPath: SELFIE_MODEL, delegate: d }, runningMode: 'VIDEO', outputConfidenceMasks: true, outputCategoryMask: false });
    try { SEG.seg = await vision.ImageSegmenter.createFromOptions(PRO.files, opt('GPU')); }
    catch (e) { SEG.seg = await vision.ImageSegmenter.createFromOptions(PRO.files, opt('CPU')); }
    drawFrame();
  } catch (e) { SEG.failed = true; toast('人像去背無法啟動：下載不到模型。請確認網路；在 Claude 頁面裡請改用獨立網址版本。', 6000); }
  SEG.loading = false;
}
// 回傳跟來源同比例的遮罩畫布（人是不透明、背景透明）；模型還沒好時回傳 null
function personMask(el) {
  if (!SEG.seg) { loadSeg(); return null; }
  const key = el.tagName === 'VIDEO' ? el.currentTime : -1, hit = SEG.masks.get(el);
  if (hit && hit.key === key) return hit.cv;
  const ent = hit || { cv: mk(256, 256), key };
  ent.key = key;
  SEG.last = Math.max(performance.now(), SEG.last + 1);
  try {
    SEG.seg.segmentForVideo(el, SEG.last, r => {
      const m = r.confidenceMasks && r.confidenceMasks[0];
      if (!m) return;
      const w = m.width, hh = m.height, d = m.getAsFloat32Array();
      if (ent.cv.width !== w || ent.cv.height !== hh) { ent.cv.width = w; ent.cv.height = hh; }
      const x = ent.cv.getContext('2d'), img = x.createImageData(w, hh);
      for (let i = 0; i < d.length; i++) { img.data[i * 4 + 3] = clamp((d[i] - 0.25) / 0.5, 0, 1) * 255; }
      x.putImageData(img, 0, 0);
    });
  } catch (e) { return hit ? hit.cv : null; }
  SEG.masks.set(el, ent);
  return ent.cv;
}
const BG_COLORS = ['#ffffff', '#f2efe9', '#1d1d24', '#00b140', '#2f6fed', '#ff6f91'];
function drawBgx(ctx, c, sw, sh, cover, css, W, H) {
  const b = c.bgx;
  if (b.mode === 'blur') blurBackdrop(ctx, c, sw, sh, cover * 1.1, css, W, H, true);
  else if (b.mode === 'image' && b.img) { const s = Math.max(W / b.img.width, H / b.img.height); ctx.drawImage(b.img, (W - b.img.width * s) / 2, (H - b.img.height * s) / 2, b.img.width * s, b.img.height * s); }
  else { ctx.fillStyle = b.color || '#ffffff'; ctx.fillRect(0, 0, W, H); }
}
function bgxPanel(root, clip) {
  const el = group(root, 'clip.bgx', '人像去背、換背景' + (clip.bgx ? '（已開啟）' : ''));
  const mode = clip.bgx ? clip.bgx.mode : 'none';
  chips(el, [['none', '不去背'], ['blur', '背景模糊'], ['color', '純色背景'], ['image', '換成圖片']], mode, async v => {
    if (v === 'none') clip.bgx = null;
    else if (v === 'image') {
      const [f] = await pickFiles($('#fileImg'));
      if (!f) { vPanel(); return; }
      try { clip.bgx = { mode: 'image', img: await fileToCanvas(f, 1920), color: (clip.bgx && clip.bgx.color) || '#ffffff' }; } catch (e) { toast('無法讀取 ' + f.name); }
    } else clip.bgx = { ...(clip.bgx || {}), mode: v, color: (clip.bgx && clip.bgx.color) || '#ffffff' };
    if (clip.bgx) loadSeg();
    vPanel(); drawFrame();
  });
  if (mode === 'color') swatches(el, BG_COLORS, clip.bgx.color, col => { clip.bgx.color = col; drawFrame(); });
  el.append(h('p', { class: 'hint', text: '自動找出畫面裡的人，把背景換掉，不需要綠幕。第一次使用會下載約 0.3MB 的模型。' }));
}

// ── 畫中畫、綠幕 ──
async function addOverlayFile() {
  if (!V.clips.length) { toast('先加入主要的影片或圖片'); return; }
  const [f] = await pickFiles($('#fileMedia') || $('#fileImg'));
  if (!f) return;
  pause();
  let o;
  try {
    if (f.type.startsWith('video/') || /\.(mp4|mov|webm|m4v)$/i.test(f.name)) {
      const v = document.createElement('video');
      v.preload = 'auto'; v.playsInline = true; v.src = URL.createObjectURL(f);
      await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('這個瀏覽器無法播放「' + f.name + '」')); });
      if (!isFinite(v.duration)) await waitSeek(v, 1e7);
      const d = isFinite(v.duration) && v.duration > 0 ? v.duration : 10;
      await waitSeek(v, 0.05);
      v.addEventListener('seeked', () => { if (!V.playing) drawFrame(); });
      o = { kind: 'video', el: v, srcDur: d, out: Math.min(d, Math.max(1, totalDur() - V.t)) };
    } else {
      const cv = await fileToCanvas(f, 1920);
      o = { kind: 'image', el: cv, srcDur: 3600, out: Math.min(5, Math.max(1, totalDur() - V.t)) };
    }
  } catch (e) { toast(e.message || ('無法讀取 ' + f.name), 4000); return; }
  Object.assign(o, { id: ++vid, name: f.name, start: clamp(V.t, 0, Math.max(0, totalDur() - 0.5)), in: 0, x: 0.73, y: 0.3, size: 0.38, key: 'none', shape: 'round', vol: 1 });
  V.overlays.push(o);
  V.selOver = o.id; V.sel = V.selText = V.selVoice = null;
  rebuildTL(); vPanel(); seek(o.start + 0.05);
  toast('已加入畫中畫。可以在右邊調整位置、大小，或去掉綠幕。');
}
const overOn = (o, t) => t >= o.start && t < o.start + (o.out - o.in);
function keyGreen(src, w, hh) {
  if (!SEG.keyCv) SEG.keyCv = mk(w, hh);
  const cv = SEG.keyCv;
  if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; }
  const x = cv.getContext('2d', { willReadFrequently: true });
  x.clearRect(0, 0, w, hh);
  x.drawImage(src, 0, 0, w, hh);
  const img = x.getImageData(0, 0, w, hh), d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], m = Math.max(r, b), diff = g - m;
    if (diff > 20) {
      d[i + 3] = clamp(255 - (diff - 20) * 5, 0, 255);
      d[i + 1] = m;   // 去掉邊緣反射到的綠色
    }
  }
  x.putImageData(img, 0, 0);
  return cv;
}
function drawOverlays(ctx, W, H) {
  for (const o of V.overlays) {
    if (!overOn(o, V.t)) continue;
    const sw = o.kind === 'video' ? o.el.videoWidth : o.el.width, sh = o.kind === 'video' ? o.el.videoHeight : o.el.height;
    if (!sw || !sh || (o.kind === 'video' && o.el.readyState < 2)) continue;
    const full = o.size >= 0.999, ow = full ? W : W * o.size, oh = full ? H : ow * sh / sw;
    let cw = ow, chh = oh;
    if (o.shape === 'circle') cw = chh = Math.min(ow, oh);
    const cx = full ? W / 2 : o.x * W, cy = full ? H / 2 : o.y * H;
    let src = o.el;
    if (o.key === 'green') { const k = Math.min(1, 720 / Math.max(sw, sh)); src = keyGreen(o.el, Math.round(sw * k), Math.round(sh * k)); }
    else if (o.key === 'person') {
      const m = personMask(o.el);
      if (m) {
        if (!SEG.overCv) SEG.overCv = mk(2, 2);
        const t = SEG.overCv, k = Math.min(1, 960 / Math.max(sw, sh)), tw = Math.round(sw * k), th = Math.round(sh * k);
        if (t.width !== tw || t.height !== th) { t.width = tw; t.height = th; }
        const tx = t.getContext('2d');
        tx.globalCompositeOperation = 'source-over'; tx.clearRect(0, 0, tw, th); tx.drawImage(o.el, 0, 0, tw, th);
        tx.globalCompositeOperation = 'destination-in'; tx.drawImage(m, 0, 0, tw, th); tx.globalCompositeOperation = 'source-over';
        src = t;
      }
    }
    ctx.save();
    const keyed = o.key !== 'none';
    if (!keyed && !full) {
      ctx.beginPath();
      if (o.shape === 'circle') ctx.ellipse(cx, cy, cw / 2, chh / 2, 0, 0, Math.PI * 2);
      else roundRectPath(ctx, cx - cw / 2, cy - chh / 2, cw, chh, o.shape === 'round' ? Math.min(cw, chh) * 0.08 : 0);
      ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = W * 0.012; ctx.fillStyle = '#000'; ctx.fill(); ctx.restore();
      ctx.clip();
    }
    // 圓形：從中間裁成正方形
    const s = Math.max(cw / sw, chh / sh);
    ctx.drawImage(src, cx - sw * s / 2, cy - sh * s / 2, sw * s, sh * s);
    ctx.restore();
  }
}
function overlayPanel(root) {
  const o = V.overlays.find(x => x.id === V.selOver);
  if (!o) { V.selOver = null; return false; }
  let el = root;
  el.append(h('h2', { text: '畫中畫' }), h('p', { text: o.name }));
  el.append(h('button', { class: 'btn primary wide', text: '從這段的開頭播放', onclick: () => { pause(); seek(o.start); play(); } }));
  el = group(root, 'over.look', '去背（綠幕、人像）', true);
  chips(el, [['none', '不去背'], ['green', '去掉綠幕'], ['person', '人像去背']], o.key, v => { o.key = v; if (v === 'person') loadSeg(); vPanel(); drawFrame(); });
  el.append(h('p', { class: 'hint', text: o.key === 'green' ? '綠色背景會變透明，只留下主角。' : o.key === 'person' ? '自動找出人，背景變透明。' : '綠幕影片選「去掉綠幕」；一般影片裡的人可以選「人像去背」。' }));
  if (o.key === 'none') { el.append(h('h3', { text: '外框' })); chips(el, [['rect', '方形'], ['round', '圓角'], ['circle', '圓形']], o.shape, v => { o.shape = v; drawFrame(); }); }
  el = group(root, 'over.pos', '位置與大小', true);
  chips(el, [['tl', '左上'], ['tr', '右上'], ['c', '中間'], ['bl', '左下'], ['br', '右下'], ['full', '全畫面']], '', v => {
    if (v === 'full') { o.size = 1; o.x = o.y = 0.5; }
    else { if (o.size >= 0.999) o.size = 0.38; const m = 0.04 + o.size / 2; o.x = v[1] === 'l' ? m : v[1] === 'r' ? 1 - m : 0.5; o.y = v === 'c' ? 0.5 : v[0] === 't' ? 0.08 + o.size / 2.6 : 0.92 - o.size / 2.6; }
    vPanel(); drawFrame();
  });
  slider(el, { label: '大小', min: 10, max: 100, value: Math.round(o.size * 100), def: 38, fmt: v => v + '%', onInput: v => { o.size = v / 100; drawFrame(); } });
  slider(el, { label: '左右', min: 0, max: 100, value: Math.round(o.x * 100), def: 73, fmt: v => v + '%', onInput: v => { o.x = v / 100; drawFrame(); } });
  slider(el, { label: '上下', min: 0, max: 100, value: Math.round(o.y * 100), def: 30, fmt: v => v + '%', onInput: v => { o.y = v / 100; drawFrame(); } });
  el = group(root, 'over.time', '時間' + (o.kind === 'video' ? '與音量' : ''), true);
  slider(el, { label: '開始時間', min: 0, max: Math.max(0.1, totalDur()), step: 0.1, value: o.start, fmt: v => fmtTime(v), onStart: pause, onInput: v => { o.start = v; rebuildTL(); seek(v + 0.02); } });
  slider(el, { label: '長度', min: 0.5, max: Math.max(1, o.kind === 'video' ? o.srcDur - o.in : 60), step: 0.1, value: o.out - o.in, fmt: v => v.toFixed(1) + ' 秒', onStart: pause, onInput: v => { o.out = o.in + v; rebuildTL(); } });
  el.append(h('button', { class: 'btn wide', text: '移到播放頭的位置（' + fmtTime(V.t) + '）', onclick: () => { pause(); o.start = clamp(V.t, 0, Math.max(0, totalDur() - 0.1)); rebuildTL(); vPanel(); seek(o.start + 0.02); } }));
  if (o.kind === 'video') slider(el, { label: '音量', min: 0, max: 200, step: 5, value: Math.round(o.vol * 100), def: 100, fmt: v => v + '%', onInput: v => { o.vol = v / 100; setGain(o.el, o.vol); } });
  el = root;
  el.append(h('button', { class: 'btn danger wide', text: '刪除畫中畫', onclick: deleteVideoSelection }));
  el.append(h('button', { class: 'btn ghost wide', text: '回到影片設定', onclick: () => { V.selOver = null; rebuildTL(); vPanel(); } }));
  return true;
}

// ── 倒轉播放：逐格擷取畫面，反過來重新編成一支影片 ──
async function reverseClip(c) {
  if (c.kind !== 'video') { toast('只有影片片段可以倒轉'); return; }
  if (!window.VideoEncoder || !window.VideoFrame) { toast('這個瀏覽器不支援倒轉，請改用電腦版的 Chrome 或 Edge', 5000); return; }
  const len = c.out - c.in;
  if (len > 60) { toast('倒轉一次最多 60 秒，請先把片段修剪短一點', 5000); return; }
  pause();
  try {
    await loadMuxer();
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = c.el.src;
    await new Promise(r => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 5000); });
    const k = Math.min(1, 1280 / Math.max(v.videoWidth, v.videoHeight)), w = Math.round(v.videoWidth * k / 2) * 2, hh = Math.round(v.videoHeight * k / 2) * 2;
    const fps = 30, n = Math.max(2, Math.round(len * fps)), cv = mk(w, hh), x = cv.getContext('2d'), frames = [];
    for (let i = 0; i < n; i++) {
      await waitSeek(v, c.in + (i + 0.5) / fps);
      x.drawImage(v, 0, 0, w, hh);
      frames.push(await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9)));
      if (i % 5 === 0) aiStatus('正在讀取每一格畫面…', i / n * 0.7);
    }
    v.removeAttribute('src'); v.load();
    let pcm = null;
    if (c.file && window.AudioEncoder) {
      try {
        const [L, R] = await decodeStereo(c.file, 48000), s = Math.floor(c.in * 48000), e = Math.min(L.length, Math.floor(c.out * 48000));
        pcm = [L.slice(s, e).reverse(), R.slice(s, e).reverse()];
      } catch (e) { pcm = null; }
    }
    const target = new Mp4Muxer.ArrayBufferTarget();
    let acfg = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 };
    if (pcm) { try { if (!(await AudioEncoder.isConfigSupported(acfg)).supported) pcm = null; } catch (e) { pcm = null; } }
    const muxer = new Mp4Muxer.Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', video: { codec: 'avc', width: w, height: hh, frameRate: fps }, ...(pcm ? { audio: { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 } } : {}) });
    let vcfg = null;
    for (const lv of ['64001F', '640028', '64002A']) {
      const cfg = { codec: 'avc1.' + lv, width: w, height: hh, bitrate: 6e6, framerate: fps, avc: { format: 'avc' } };
      try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) { vcfg = cfg; break; } } catch (e) { /* 試下一個 */ }
    }
    if (!vcfg) throw new Error('enc');
    if (!(await encoderWorks(vcfg))) vcfg = { ...vcfg, hardwareAcceleration: 'prefer-software' };
    let err = null;
    const ve = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: e => { err = e; } });
    ve.configure(vcfg);
    for (let i = 0; i < n; i++) {
      const bmp = await createImageBitmap(frames[n - 1 - i]);
      const f = new VideoFrame(bmp, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      ve.encode(f, { keyFrame: i % 60 === 0 }); f.close(); bmp.close();
      while (ve.encodeQueueSize > 6) await new Promise(r => setTimeout(r, 5));
      if (i % 5 === 0) aiStatus('正在倒轉…', 0.7 + i / n * 0.28);
      if (err) throw err;
    }
    await ve.flush();
    if (pcm) {
      const ae = new AudioEncoder({ output: (ch, meta) => muxer.addAudioChunk(ch, meta), error: e => { err = e; } });
      ae.configure(acfg);
      for (let i = 0; i < pcm[0].length; i += 4800) {
        const m = Math.min(4800, pcm[0].length - i), d = new Float32Array(m * 2);
        d.set(pcm[0].subarray(i, i + m), 0); d.set(pcm[1].subarray(i, i + m), m);
        const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: m, numberOfChannels: 2, timestamp: Math.round(i / 48000 * 1e6), data: d });
        ae.encode(ad); ad.close();
      }
      await ae.flush();
    }
    muxer.finalize();
    aiStatus(null);
    const file = new File([target.buffer], '倒轉_' + c.name.replace(/\.[^.]+$/, '') + '.mp4', { type: 'video/mp4' });
    const before = V.clips.length, idx = V.clips.indexOf(c), stt = STT.auto;
    STT.auto = false;
    await addVideoFile(file);
    STT.auto = stt;
    const nc = V.clips.pop();
    if (V.clips.length !== before) throw new Error('add');
    Object.assign(nc, { speed: c.speed, vol: c.vol, filter: c.filter, b: c.b, c: c.c, s: c.s, fit: c.fit, rot: c.rot, flip: c.flip, zoom: c.zoom, trans: c.trans, kb: c.kb, vig: c.vig, fx: c.fx, fadeIn: c.fadeIn, fadeOut: c.fadeOut, cap: { ...c.cap }, capOn: c.capOn });
    // 手動加的文字跟著反過來；自動字幕倒著念沒有意義，拿掉
    V.texts = V.texts.filter(t => {
      if (t.clip !== c.id) return true;
      if (t.auto) return false;
      t.clip = nc.id; t.at = Math.max(0, c.out - (t.at + t.dur));
      return true;
    });
    V.clips[idx] = nc;
    V.sel = nc.id;
    rebuildTL(); vPanel(); seek(clipStart(nc) + 0.02); vCommit();
    toast(pcm ? '已倒轉（聲音也倒過來了）。不滿意可以按復原。' : '已倒轉。不滿意可以按復原。', 4500);
  } catch (e) {
    aiStatus(null);
    toast('倒轉失敗：這個影片格式沒辦法逐格讀取，或瀏覽器不支援影片編碼。', 6000);
  }
}

// ── 字幕翻譯 ──
const TR_LANGS = [['en', '英文', 'English'], ['ja', '日文', 'Japanese（日本語）'], ['ko', '韓文', 'Korean（한국어）'], ['zh', '繁體中文', '台灣繁體中文']];
const capText = tx => (!tx.auto || !tx.tr || V.capShow === 'orig') ? tx.text : V.capShow === 'tr' ? tx.tr : tx.text + '\n' + tx.tr;
async function translateCaptions(lang) {
  const list = V.texts.filter(t => t.auto && t.text.trim());
  if (!list.length) { toast('目前沒有自動字幕可以翻譯'); return; }
  pause();
  const L = TR_LANGS.find(l => l[0] === lang), out = new Array(list.length).fill('');
  let sample = null;
  if (window.claude && window.claude.use) { try { sample = await window.claude.use('sample'); } catch (e) { sample = null; } }
  try {
    for (let s = 0; s < list.length; s += 20) {
      const part = list.slice(s, s + 20);
      aiStatus('正在翻譯字幕（' + Math.min(list.length, s + 20) + '／' + list.length + '）…', s / list.length);
      const numbered = part.map((t, i) => (i + 1) + '. ' + t.text.replace(/\n/g, ' ')).join('\n');
      let lines;
      if (sample) {
        const arr = await sample.json('把下面每一行影片字幕翻譯成' + L[2] + '，口語、簡短、適合當字幕。只回覆一個 JSON 字串陣列，長度 ' + part.length + '，順序對應：\n' + numbered, { cache: false });
        lines = Array.isArray(arr) ? arr.map(x => String(x || '')) : [];
      } else {
        const raw = await llmLocal([
          { role: 'system', content: '你是專業字幕翻譯。只輸出翻譯結果，保留每行開頭的編號，一行對一行，不要其他說明。注意台灣用語：「八五折」是打 85 折＝便宜 15%（15% off），「九折」是 10% off；「按讚追蹤」是 like and follow。' },
          { role: 'user', content: '把下面每一行翻譯成' + L[2] + '：\n' + numbered + '\n /no_think' }
        ], Math.min(900, numbered.length * 3 + 60), true);
        const map = {};
        // 不能用 scClean：它會把行首的編號拿掉，這裡要靠編號對回每一句
        for (const ln of String(raw).replace(/<think>[\s\S]*?(<\/think>|$)/g, '').split('\n')) { const m = ln.match(/^\s*\**\s*(\d+)\s*[.、．):：]\s*(.+)$/); if (m) map[+m[1]] = m[2].replace(/\*\*/g, '').trim(); }
        lines = part.map((_, i) => map[i + 1] || '');
      }
      for (let i = 0; i < part.length; i++) out[s + i] = lines[i] || '';
    }
  } catch (e) {
    aiStatus(null);
    toast('翻譯沒有完成：' + (e && e.code ? '無法使用 Claude。' : '下載不到翻譯用的 AI，或這台裝置跑不動。'), 6000);
    return;
  }
  let n = 0;
  for (let i = 0; i < list.length; i++) {
    let t = out[i].trim();
    if (!t) continue;
    if (lang === 'zh') t = fullWidthPunct(await toTrad(t));
    list[i].tr = t; n++;
  }
  aiStatus(null);
  if (n) { V.trLang = lang; if (V.capShow === 'orig') V.capShow = 'both'; }
  rebuildTL(); vPanel(); drawFrame(); vCommit();
  toast(n ? '已翻譯 ' + n + ' 句字幕，可以在右邊切換「原文／翻譯／雙語」' : '翻譯沒有成功，請再試一次', 4500);
}
function translatePanel(el) {
  const autos = V.texts.filter(t => t.auto);
  if (!autos.length) return;
  el.append(h('h3', { text: '翻譯字幕' }));
  chips(el, TR_LANGS.map(l => [l[0], '翻成' + l[1]]), V.trLang || '', v => translateCaptions(v));
  if (autos.some(t => t.tr)) {
    el.append(h('h3', { text: '字幕顯示' }));
    chips(el, [['orig', '原文'], ['tr', '翻譯'], ['both', '雙語']], V.capShow, v => { V.capShow = v; rebuildTL(); drawFrame(); });
  }
  el.append(h('p', { class: 'hint', text: window.claude && window.claude.use ? '由 Claude 翻譯。' : '用瀏覽器裡的 AI 翻譯（跟口播寫稿共用，第一次下載約 570MB）。' }));
}

// ── 片段的「智慧工具」和「聲音處理」面板 ──
function smartPanel(root, clip) {
  let el = group(root, 'clip.smart', '智慧工具');
  if (clip.kind === 'video') {
    el.append(h('button', { class: 'btn primary wide', text: '剪掉停頓和贅字', title: '自動找出沒說話的空白和「嗯、呃」，直接剪掉', onclick: () => cutPausesUI([clip], V.gapLen || 0.7) }));
    chips(el, [[0.4, '剪得緊湊'], [0.7, '適中'], [1.2, '只剪長停頓']], V.gapLen || 0.7, v => { V.gapLen = v; });
  }
  el.append(h('button', {
    class: 'btn wide', 'aria-pressed': String(!!clip.follow), text: clip.follow ? '畫面跟著人物移動：開' : '畫面跟著人物移動：關',
    onclick: () => { if (clip.follow) { clip.follow = false; vPanel(); drawFrame(); } else smartReframe([clip]); }
  }));
  if (clip.kind === 'video') el.append(h('button', { class: 'btn wide', text: '倒轉播放', onclick: () => reverseClip(clip) }));
  bgxPanel(root, clip);
  if (clip.kind !== 'video') return;
  el = group(root, 'clip.afx', '聲音處理（降噪、人聲分離、變聲）' + (clip.alt ? '（已套用）' : ''));
  const fx = clip.afx || {};
  el.append(h('button', { class: 'btn wide', 'aria-pressed': String(!!fx.dn), text: fx.dn ? '人聲降噪：開' : '人聲降噪：關', title: '去掉風聲、冷氣聲等雜音', onclick: () => setClipAfx(clip, { dn: !fx.dn }) }));
  el.append(h('h3', { text: '人聲分離' }));
  chips(el, [['none', '原本的聲音'], ['voc', '只留人聲'], ['mus', '去掉人聲']], fx.sep || 'none', v => setClipAfx(clip, { sep: v }));
  el.append(h('h3', { text: '變聲' }));
  chips(el, AFX_FX, fx.fx || 'none', v => setClipAfx(clip, { fx: v }));
  el.append(h('p', { class: 'hint', text: '人聲分離第一次要下載約 17MB 的模型（UVR／Kim Vocal 2），處理時間大約是影片長度的 1～3 倍。' }));
}

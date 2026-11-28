// 虛擬人：一張人像照片 + 一段話 → 會開口說話的影片
// 做法：找出照片裡臉部的定位點，依語音的音量讓下巴和嘴巴開合、眼睛眨動、頭輕微擺動。
// 文字用瀏覽器裡的語音模型唸出來（不上傳）。這是「會動的照片」，不是重新生成一個人，
// 嘴型跟著音量和聲音的高低開合，不會精確對出每個字的口型。
const AVC = $('#avc');
const avx = AVC.getContext('2d');
// 各語言可用的語音模型（f 女聲、m 男聲）。只有一種性別的語言，另一種用調整音高的方式模擬。
// 台語、客語沒有能直接唸漢字的模型，改用麥克風錄音。
const AV_LANGS = [
  ['zh', '中文', { f: 'zh_CN-huayan-medium' }],
  ['en', '英文', { f: 'en_US-hfc_female-medium', m: 'en_US-hfc_male-medium' }],
  ['nan', '台語', null],
  ['hak', '客語', null],
  ['es', '西班牙文', { f: 'es_MX-claude-high', m: 'es_ES-davefx-medium' }],
  ['fr', '法文', { f: 'fr_FR-siwis-medium', m: 'fr_FR-tom-medium' }],
  ['de', '德文', { f: 'de_DE-kerstin-low', m: 'de_DE-thorsten-medium' }],
  ['it', '義大利文', { f: 'it_IT-paola-medium', m: 'it_IT-riccardo-x_low' }],
  ['pt', '葡萄牙文', { m: 'pt_BR-faber-medium' }],
  ['ru', '俄文', { f: 'ru_RU-irina-medium', m: 'ru_RU-denis-medium' }],
  ['vi', '越南文', { f: 'vi_VN-vais1000-medium' }],   // 另一個男聲模型實測會執行失敗，男聲用模擬的
  ['nl', '荷蘭文', { f: 'nl_BE-nathalie-medium', m: 'nl_BE-rdh-medium' }],
  ['pl', '波蘭文', { f: 'pl_PL-gosia-medium', m: 'pl_PL-darkman-medium' }],
  ['tr', '土耳其文', { m: 'tr_TR-dfki-medium' }],
  ['ar', '阿拉伯文', { m: 'ar_JO-kareem-medium' }]
];
// 回傳要用的模型和音高倍率（1 表示不用調）；這個語言沒有模型時回傳 null
function voiceFor(lang, gender) {
  const t = (AV_LANGS.find(l => l[0] === lang) || [])[2];
  if (!t) return null;
  if (t[gender]) return { id: t[gender], shift: 1 };
  return gender === 'm' ? { id: t.f, shift: 0.74 } : { id: t.m, shift: 1.4 };
}
// 改變音高但不改變說話速度：先重新取樣（音高和長度一起變），再把長度拉回來
function pitchShift(x, factor) {
  const n1 = Math.floor(x.length / factor), y = new Float32Array(n1);
  for (let i = 0; i < n1; i++) { const p = i * factor, k = Math.floor(p), f = p - k; y[i] = x[k] * (1 - f) + (x[k + 1] || 0) * f; }
  return wsolaTo(y, x.length);
}
// 改變說話速度但不改變音高（rate > 1 變快）
function timeStretch(x, rate) { return Math.abs(rate - 1) < 0.01 ? x : wsolaTo(x, Math.round(x.length / rate)); }
// 把 y 的長度縮放成 len：一小段一小段接起來，每段都挑波形最接得上的位置（WSOLA）
function wsolaTo(y, len) {
  const n1 = y.length, x = { length: len };
  const win = 1440, hs = win / 2, ha = hs * n1 / x.length, tol = 480, out = new Float32Array(x.length + win), wsum = new Float32Array(x.length + win), hann = new Float32Array(win);
  for (let i = 0; i < win; i++) hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / win);
  let prev = 0;
  for (let k = 0; k * hs < x.length; k++) {
    const ideal = Math.round(k * ha);
    let best = clamp(ideal, 0, Math.max(0, n1 - win));
    if (k > 0) {
      const want = prev + hs;   // 上一段自然接下去的位置
      let bs = -Infinity;
      for (let d = -tol; d <= tol; d += 4) {
        const c = ideal + d;
        if (c < 0 || c + win >= n1 || want + win >= n1) continue;
        let sc = 0;
        for (let i = 0; i < hs; i += 6) sc += y[c + i] * y[want + i];
        if (sc > bs) { bs = sc; best = c; }
      }
    }
    prev = best;
    const o = k * hs;
    for (let i = 0; i < win && best + i < n1; i++) { out[o + i] += y[best + i] * hann[i]; wsum[o + i] += hann[i]; }
  }
  const res = new Float32Array(x.length);
  for (let i = 0; i < res.length; i++) res[i] = wsum[i] > 1e-3 ? out[i] / wsum[i] : 0;
  return res;
}
function pcmToWav(pcm, sr) {
  const buf = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(buf), str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) v.setInt16(44 + i * 2, clamp(pcm[i], -1, 1) * 32767, true);
  return new Blob([buf], { type: 'audio/wav' });
}
async function decodeMono48k(blob) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ab = await new OAC(1, 1, 48000).decodeAudioData(await blob.arrayBuffer());
  const pcm = new Float32Array(ab.length);
  for (let ch = 0; ch < ab.numberOfChannels; ch++) { const d = ab.getChannelData(ch); for (let i = 0; i < d.length; i++) pcm[i] += d[i] / ab.numberOfChannels; }
  return pcm;
}
const AV_ASPECTS = [['orig', '照片原比例'], ['9:16', '直式 9:16'], ['1:1', '方形 1:1'], ['16:9', '橫式 16:9']];
const PIPER_URL = 'https://cdn.jsdelivr.net/npm/@mintplex-labs/piper-tts-web@1.0.5/+esm';
const PIPER_PATHS = {
  onnxWasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.27.0/dist/',
  piperData: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.data',
  piperWasm: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.wasm'
};
const VISION_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const FACE_MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const AV = {
  img: null, pix: null, face: null, frame: null,
  text: '', gender: 'f', lang: 'zh', audio: null, lines: [], rec: null, speed: 1, bgm: 'none', bgmVol: 30, bgmCache: null,
  el: null, playing: false, t: 0, amt: 70, blink: true, sway: true, caps: true, aspect: 'orig',
  rig: null, style: 'natural', head: 100, smile: 0, brows: true, src: 'tts', secs: 20, topic: '',
  busy: false, cancel: false, tts: null, detector: null
};

// ── 臉部定位 ──
async function detectFace(canvas) {
  if (!AV.detector) {
    const vision = await import(VISION_URL + '/+esm');
    AV.conns = vision.FaceLandmarker.FACE_LANDMARKS_TESSELATION;   // 臉部網格的連接方式，建立網格時要用
    const files = await vision.FilesetResolver.forVisionTasks(VISION_URL + '/wasm');
    AV.detector = await vision.FaceLandmarker.createFromOptions(files, { baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: 1 });
  }
  const res = AV.detector.detect(canvas);
  return res.faceLandmarks && res.faceLandmarks[0] ? res.faceLandmarks[0] : null;
}
// 把定位點整理成動畫要用的幾何：下唇內緣那條線、嘴角、下巴、兩眼的上下眼瞼
function buildFace(lm, W, H) {
  const P = i => ({ x: lm[i].x * W, y: lm[i].y * H });
  const line = ids => ids.map(P).sort((a, b) => a.x - b.x);
  const lower = line([78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308]);
  const L = lower[0], R = lower[lower.length - 1], chin = P(152), mw = R.x - L.x;
  const lipMid = lower[Math.floor(lower.length / 2)].y;
  const box = (x0, y0, x1, y1) => ({ x0: Math.max(0, Math.floor(x0)), y0: Math.max(0, Math.floor(y0)), x1: Math.min(W, Math.ceil(x1)), y1: Math.min(H, Math.ceil(y1)) });
  const eye = (up, low) => {
    const u = line(up), l = line(low), x0 = u[0].x, x1 = u[u.length - 1].x;
    const top = Math.min(...u.map(p => p.y)), bot = Math.max(...l.map(p => p.y)), gap = bot - top;
    return { u, l, x0, x1, box: box(x0 - 2, top - gap * 1.6, x1 + 2, bot + 2) };
  };
  let fx0 = W, fy0 = H, fx1 = 0, fy1 = 0;
  for (const p of lm) { fx0 = Math.min(fx0, p.x * W); fx1 = Math.max(fx1, p.x * W); fy0 = Math.min(fy0, p.y * H); fy1 = Math.max(fy1, p.y * H); }
  return {
    lower, xL: L.x, xR: R.x, mw, chinY: chin.y, lipMid,
    mouthBox: box(L.x - mw * 0.6, Math.min(...lower.map(p => p.y)) - 2, R.x + mw * 0.6, chin.y + (chin.y - lipMid) * 0.55),
    eyes: [eye([33, 246, 161, 160, 159, 158, 157, 173, 133], [33, 7, 163, 144, 145, 153, 154, 155, 133]),
      eye([362, 398, 384, 385, 386, 387, 388, 466, 263], [362, 382, 381, 380, 374, 373, 390, 249, 263])],
    cx: (fx0 + fx1) / 2, cy: (fy0 + fy1) / 2, size: fx1 - fx0
  };
}
// 折線在 x 的高度；超出兩端就用端點
function lineY(pts, x) {
  if (x <= pts[0].x) return pts[0].y;
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i].x) { const a = pts[i - 1], b = pts[i], t = (x - a.x) / Math.max(1e-6, b.x - a.x); return a.y + (b.y - a.y) * t; }
  }
  return pts[pts.length - 1].y;
}

// ── 每一格的臉：嘴巴張開 open（0..1）、眨眼 blink（0..1）──
function drawFaceFrame(open, blink) {
  const img = AV.img, W = img.width, maxY = img.height - 1.001, f = AV.face, src = AV.pix.data, fx = AV.frame.getContext('2d');
  fx.drawImage(img, 0, 0);
  const O = open * (f.chinY - f.lipMid) * 0.26 * AV.amt / 100;
  if (O > 0.3) {
    const b = f.mouthBox, bw = b.x1 - b.x0, bh = b.y1 - b.y0, out = fx.createImageData(bw, bh), o = out.data;
    for (let x = 0; x < bw; x++) {
      const X = b.x0 + x, ly = lineY(f.lower, X), u = (X - f.xL) / f.mw;
      const prof = u > 0 && u < 1 ? Math.pow(Math.sin(Math.PI * u), 0.75) : 0;   // 嘴角不動、中間張最大
      const side = u < 0 ? -u : u > 1 ? u - 1 : 0, jaw = side >= 0.55 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * side / 0.55);   // 下巴往兩側漸漸不動
      const D = Math.max(12, (f.chinY - ly) * 1.5);
      for (let y = 0; y < bh; y++) {
        const Y = b.y0 + y, td = Y - ly, oi = (y * bw + x) * 4;
        let sy = Y, inside = 0;
        if (td > 0 && td < D) {
          // 下唇以下的皮膚往下推，越靠近下巴底部推得越少；這裡反過來解出這個位置原本是哪一列
          let ts = td;
          for (let k = 0; k < 4; k++) {
            const q = clamp(ts / D, 0, 1), g = (1 - q) * (1 - q) * (1 + 2 * q), m = Math.min(1, q / 0.3);
            ts = td - O * g * (prof + (jaw - prof) * m);
          }
          if (ts < 0) { inside = Math.min(1, -ts); ts = 0; }
          sy = Math.min(maxY, ly + ts);
        }
        const y0 = Math.floor(sy), fy = sy - y0, i0 = (y0 * W + X) * 4, i1 = i0 + W * 4;
        let r = src[i0] * (1 - fy) + src[i1] * fy, g2 = src[i0 + 1] * (1 - fy) + src[i1 + 1] * fy, bl = src[i0 + 2] * (1 - fy) + src[i1 + 2] * fy;
        if (inside) { r += (34 - r) * inside; g2 += (10 - g2) * inside; bl += (14 - bl) * inside; }   // 張開露出來的口腔，深色
        o[oi] = r; o[oi + 1] = g2; o[oi + 2] = bl; o[oi + 3] = 255;
      }
    }
    fx.putImageData(out, b.x0, b.y0);
  }
  if (blink > 0.02) {
    for (const e of f.eyes) {
      const b = e.box, bw = b.x1 - b.x0, bh = b.y1 - b.y0;
      if (bw < 2 || bh < 2) continue;
      const out = fx.createImageData(bw, bh), o = out.data;
      for (let x = 0; x < bw; x++) {
        const X = b.x0 + x, uy = lineY(e.u, X), lowy = lineY(e.l, X), gap = Math.max(0, lowy - uy);
        const inEye = X > e.x0 && X < e.x1, strip = gap * 1.3 + 2, top = uy - strip, cover = inEye ? gap * blink : 0;
        for (let y = 0; y < bh; y++) {
          const Y = b.y0 + y, oi = (y * bw + x) * 4;
          // 把眼睛上方那一小條皮膚往下拉，蓋住眼睛
          const sy = clamp(cover > 0 && Y > top && Y < uy + cover ? top + (Y - top) * strip / (strip + cover) : Y, 0, maxY);
          const y0 = Math.floor(sy), fy = sy - y0, i0 = (y0 * W + X) * 4, i1 = i0 + W * 4;
          o[oi] = src[i0] * (1 - fy) + src[i1] * fy; o[oi + 1] = src[i0 + 1] * (1 - fy) + src[i1 + 1] * fy; o[oi + 2] = src[i0 + 2] * (1 - fy) + src[i1 + 2] * fy; o[oi + 3] = 255;
        }
      }
      fx.putImageData(out, b.x0, b.y0);
    }
  }
}
// 每隔 3 到 5 秒眨一次眼，一次約 0.18 秒
// 眨眼：每隔 2.5 到 5 秒一次，偶爾連眨兩下；閉得快、張得慢
function blinkAt(t) {
  if (!AV.blink) return 0;
  const shape = d => (d < 0 || d > 0.22 ? 0 : d < 0.07 ? d / 0.07 : 1 - (d - 0.07) / 0.15);
  let start = 0.9, n = 0, v = 0;
  while (start < t + 0.01) {
    v = Math.max(v, shape(t - start));
    if (n % 4 === 2) v = Math.max(v, shape(t - start - 0.3));   // 連眨兩下
    start += 2.5 + ((n * 7919) % 100) / 40;
    n++;
  }
  return v;
}
const AV_STYLES = [
  ['natural', '自然', { head: 1, nod: 1, brow: 1 }],
  ['calm', '沉穩', { head: 0.45, nod: 0.5, brow: 0.5 }],
  ['lively', '活潑', { head: 1.7, nod: 1.5, brow: 1.4 }],
  ['nod', '頻頻點頭', { head: 0.8, nod: 2.4, brow: 0.9 }],
  ['still', '只動臉', { head: 0, nod: 0, brow: 1 }]
];
function sampleAt(arr, t) {
  const p = t * 60, i = Math.floor(p);
  if (!arr || i < 0 || i >= arr.length - 1) return 0;
  return arr[i] + (arr[i + 1] - arr[i]) * (p - i);
}
// 時間 t 的整體姿勢：嘴巴跟著聲音，頭和眉毛是「緩慢的隨機擺動」加上「語氣加重時點一下頭、挑一下眉」
function poseAt(t) {
  const a = AV.audio, r = AV.rig, st = AV_STYLES.find(x => x[0] === AV.style)[2], k = AV.head / 100 * st.head;
  const open = sampleAt(a && a.env, t), wide = sampleAt(a && a.wide, t), tone = sampleAt(a && a.tone, t);
  let nod = 0, brow = 0;
  if (a) for (const e of a.emph) {
    const d = t - e + 0.1;
    if (d > 0 && d < 0.7) nod += Math.pow(Math.sin(Math.PI * d / 0.7), 2);
    if (d > 0 && d < 0.5) brow += Math.sin(Math.PI * d / 0.5);
  }
  // 幾個不同快慢的波疊起來，看起來不會像規律的鐘擺
  const yaw = (Math.sin(t * 0.53 + 1.3) * 0.55 + Math.sin(t * 1.27 + 0.4) * 0.3 + Math.sin(t * 2.9) * 0.08) * 4.5 * k;
  // 聲音拉高時頭微微抬起、眉毛跟著挑；沒說話時只剩很慢的呼吸起伏
  const pitch = (Math.sin(t * 0.61 + 2.1) * 0.5 + Math.sin(t * 1.53) * 0.3) * 2.4 * k + nod * 3.4 * st.nod * AV.head / 100 + open * 0.9 * k - Math.max(0, tone) * 1.6 * k;
  const roll = (Math.sin(t * 0.41 + 0.7) * 0.6 + Math.sin(t * 1.1 + 2) * 0.25) * 2.2 * k;
  return {
    jaw: open * (r.chinY - r.lipMid) * 0.32 * AV.amt / 100 * (1 - 0.3 * Math.max(0, wide)),
    wide: wide - open * 0.2, smile: AV.smile / 100 * (1 - open * 0.25),
    upper: open * Math.max(0, wide) * 0.6,
    brow: AV.brows ? Math.min(1, brow * st.brow * 0.9 + Math.max(0, tone - 0.35) * 0.9 * st.brow) + open * 0.1 : 0,
    blink: blinkAt(t), yaw, pitch, roll,
    tx: Math.sin(t * 0.37 + 0.5) * r.size * 0.012 * k, ty: Math.sin(t * 0.83) * r.size * 0.006 * k + Math.sin(t * Math.PI * 2 / 4.2) * r.size * 0.004
  };
}
function openAt(t) {
  const a = AV.audio;
  if (!a) return 0;
  const p = t * 60, i = Math.floor(p), e = a.env;
  if (i < 0 || i >= e.length - 1) return 0;
  return e[i] + (e[i + 1] - e[i]) * (p - i);
}
function avatarSize() {
  const iw = AV.img.width, ih = AV.img.height, even = v => Math.max(2, Math.round(v / 2) * 2);
  if (AV.aspect === '9:16') return [1080, 1920];
  if (AV.aspect === '1:1') return [1080, 1080];
  if (AV.aspect === '16:9') return [1920, 1080];
  const k = Math.min(1, 1440 / Math.max(iw, ih));
  return [even(iw * k), even(ih * k)];
}
// 畫出時間 t 的整個畫面到 canvas
function avatarDraw(canvas, t) {
  const [W, H] = avatarSize(), ctx = canvas.getContext('2d');
  if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
  const open = openAt(t), rig = AV.rig;
  let frame = AV.frame;
  if (rig) frame = rigRender(rig, poseAt(t));
  else drawFaceFrame(open, blinkAt(t));
  const iw = AV.img.width, ih = AV.img.height, f = AV.face, swayAll = !rig && AV.sway;
  const s = Math.max(W / iw, H / ih) * (swayAll ? 1.035 : 1);
  // 裁切時盡量把臉放在畫面中間偏上
  const ox = clamp(W / 2 - f.cx * s, W - iw * s, 0), oy = clamp(H * 0.42 - f.cy * s, H - ih * s, 0);
  ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, W, H);
  ctx.save();
  if (swayAll) {
    const px = ox + f.cx * s, py = oy + f.cy * s;
    ctx.translate(px + Math.sin(t * 0.7) * W * 0.004, py + Math.sin(t * 1.3) * H * 0.003 + open * H * 0.002);
    ctx.rotate((Math.sin(t * 0.9) * 0.6 + Math.sin(t * 2.3) * 0.25) * Math.PI / 180);
    ctx.translate(-px, -py);
  }
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(frame, ox, oy, iw * s, ih * s);
  ctx.restore();
  if (AV.caps) {
    const line = AV.lines.find(l => t >= l.start && t < l.end);
    if (line) {
      let size = Math.min(W, H) * 0.06;
      ctx.font = '700 ' + size + 'px ' + FONTS.hei[1];
      const tw = ctx.measureText(line.text).width;
      if (tw > W * 0.9) { size *= W * 0.9 / tw; ctx.font = '700 ' + size + 'px ' + FONTS.hei[1]; }
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      ctx.lineWidth = size * 0.18; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.fillStyle = '#ffffff';
      ctx.strokeText(line.text, W / 2, H * 0.9); ctx.fillText(line.text, W / 2, H * 0.9);
    }
  }
}
function avatarRefresh() {
  if (!AV.img) return;
  avatarDraw(AVC, AV.t);
  fit(AVC);
}

// ── 照片與聲音 ──
async function setAvatarPhoto(file) {
  if (AV.busy) return;
  AV.busy = true;
  aiStatus('正在找出照片裡的臉…（第一次使用要下載一個小模型）', 1);
  try {
    const cv = await fileToCanvas(file, 1600), lm = await detectFace(cv);
    if (!lm) { toast('這張照片找不到臉。請換一張正面、臉部清楚、沒有被遮住的照片。', 5000); return; }
    avatarStop();
    AV.img = cv;
    AV.pix = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
    AV.frame = mk(cv.width, cv.height);
    AV.face = buildFace(lm, cv.width, cv.height);
    // 臉部網格建不起來（瀏覽器不支援 WebGL、套件載不到）時 rig 是 null，會退回只動嘴巴和眼睛的簡單做法
    try { AV.rig = await buildRig(cv, lm, AV.conns); } catch (e) { AV.rig = null; }
    AV.t = 0;
    syncAvatarEmpty(); avatarPanel(); avatarRefresh();
  } catch (e) {
    toast('臉部偵測無法啟動：下載不到模型。請確認網路；在 Claude 頁面裡請改用獨立網址版本。', 6500);
  } finally {
    AV.busy = false; aiStatus(null);
    avatarPanel();   // 處理期間按鈕是停用的，結束後重畫才會恢復
  }
}
// 原地 FFT（長度要是 2 的次方）
function fftIn(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const p = i + k, q = p + half, tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}
// 聽聲音決定嘴型（每 1/60 秒一格）：
//   張多大：音量，再看第一共振峰的高低（ㄚ高、ㄧㄨ低）決定這個母音嘴巴本來要張多開
//   嘴角寬窄：第二共振峰高（ㄧ、ㄝ）嘴角往兩邊拉；能量都集中在低頻（ㄨ、ㄛ）嘴巴嘟圓、往中間收；ㄙㄒ這類氣音牙齒合著、嘴角微拉
//   音調：說話時聲音的高低，拿來挑眉、抬頭
function avAnalyze(pcm) {
  const hop = 800, N = 2048, n = Math.floor(pcm.length / hop), bin = 48000 / N;
  const re = new Float64Array(N), im = new Float64Array(N), win = new Float64Array(N);
  for (let k = 0; k < N; k++) win[k] = 0.5 - 0.5 * Math.cos(2 * Math.PI * k / N);
  const rms = new Float32Array(n), shape = new Float32Array(n), spread = new Float32Array(n), round = new Float32Array(n), fric = new Float32Array(n), pitch = new Float32Array(n);
  const b = hz => Math.round(hz / bin);
  for (let i = 0; i < n; i++) {
    const c0 = i * hop + hop / 2 - N / 2;
    let s2 = 0;
    for (let k = 0; k < N; k++) { const j = c0 + k, v = j >= 0 && j < pcm.length ? pcm[j] : 0; re[k] = v * win[k]; im[k] = 0; }
    for (let j = i * hop, e = Math.min(pcm.length, j + hop); j < e; j += 2) s2 += pcm[j] * pcm[j];
    rms[i] = Math.sqrt(s2 / (hop / 2));
    fftIn(re, im);
    const E = (lo, hi) => { let t = 0; for (let k = b(lo); k < b(hi); k++) t += re[k] * re[k] + im[k] * im[k]; return t; };
    let w1 = 0, f1 = 0;
    for (let k = b(250); k < b(1000); k++) { const m = re[k] * re[k] + im[k] * im[k]; w1 += m; f1 += m * k * bin; }
    const low = E(80, 250), e1 = w1, e2 = E(1000, 1800), e3 = E(1800, 3400), eh = E(3800, 9000), tot = low + e1 + e2 + e3 + eh + 1e-12;
    // 用標準國語的「啊、衣、嗚、喔、思」量過：第一共振峰重心 啊 800Hz、喔 680、衣 350、嗚 390；
    // 1800～3400Hz 對 250～1000Hz 的能量比（對數）啊 -0.9、衣 -2.4、喔 -4.0、嗚 -5.1
    shape[i] = w1 > 0 ? clamp((f1 / w1 - 380) / 330, 0, 1) : 0;
    const r3 = Math.log10((e3 + 1e-12) / (e1 + 1e-12));
    spread[i] = clamp((r3 + 4) / 2, 0, 1) * (1 - 0.6 * shape[i]);
    round[i] = clamp((-r3 - 3) / 1.5, 0, 1);
    fric[i] = eh / tot;
    // 音調：功率頻譜做反 FFT 就是自相關，找 75～400Hz 之間最像的週期
    for (let k = 0; k < N; k++) { re[k] = re[k] * re[k] + im[k] * im[k]; im[k] = 0; }
    fftIn(re, im);
    let best = 0, lag = 0;
    for (let L = 120; L <= 640; L++) if (re[L] > best) { best = re[L]; lag = L; }
    pitch[i] = re[0] > 0 && best / re[0] > 0.4 ? 48000 / lag : 0;
  }
  return { n, rms, shape, spread, round, fric, pitch };
}
// 把一段聲音設成虛擬人要說的話：算出每 1/60 秒的嘴型
async function setAvatarAudio(blob, text) {
  const pcm = await decodeMono48k(blob);
  const A = avAnalyze(pcm), n = A.n, raw = A.rms, env = new Float32Array(n + 2), wide = new Float32Array(n + 2), tone = new Float32Array(n + 2);
  const sorted = Float32Array.from(raw).sort(), ref = Math.max(1e-4, sorted[Math.floor(n * 0.9)] || 0);
  const voicedP = Array.from(A.pitch).filter(p => p > 0).sort((a, b) => a - b), mid = voicedP.length ? voicedP[voicedP.length >> 1] : 0;
  let v = 0, wv = 0, tv = 0;
  // 嘴巴比聲音早一點動（真人說話時嘴型會先擺好），所以往前看兩格
  const LEAD = 2;
  for (let i = 0; i < n; i++) {
    const j = Math.min(n - 1, i + LEAD), loud = clamp((raw[j] / ref - 0.1) * 1.2, 0, 1);
    const hiss = A.fric[j] > 0.32 && !A.pitch[j];
    const target = hiss ? Math.min(loud, 0.22) : loud * (0.42 + 0.58 * A.shape[j]);
    v += (target - v) * (target > v ? 0.55 : 0.3);   // 張開快、合起來慢一點，比較像真的在說話
    env[i] = v;
    const wt = loud < 0.12 ? 0 : hiss ? 0.55 : clamp(A.spread[j] - A.round[j], -1, 1);
    wv += (wt - wv) * 0.35;
    wide[i] = wv;
    const tt = A.pitch[j] && mid ? clamp(Math.log2(A.pitch[j] / mid) * 2.2, -1, 1) : tv * 0.9;
    tv += (tt - tv) * 0.12;
    tone[i] = tv;
  }
  // 語氣加重的地方：音量從小突然變大，而且跟上一次隔一小段時間
  const emph = [];
  for (let i = 8; i < n; i++) {
    if (env[i] > 0.62 && env[i - 7] < 0.38 && (!emph.length || i / 60 - emph[emph.length - 1] > 0.75)) emph.push(i / 60);
  }
  avatarStop();
  if (AV.audio) URL.revokeObjectURL(AV.audio.url);
  const dur = pcm.length / 48000, url = URL.createObjectURL(blob);
  AV.audio = { pcm, env, wide, tone, emph, dur, url };
  AV.lines = text ? splitCaption({ text, start: 0.05, end: Math.max(0.2, dur - 0.05) }) : [];
  AV.el = new Audio(url);
  AV.el.addEventListener('ended', () => { avatarStop(); AV.t = 0; avatarRefresh(); });
  AV.t = 0;
}
const AV_BGM = [['none', '不要'], ['soft', '輕柔鋼琴', 'piano', 'warm'], ['happy', '輕快吉他', 'acoustic', 'happy'], ['lofi', 'Lo-fi 放鬆', 'lofi', 'chill'], ['tech', '科技簡報', 'corporate', 'auto']];
// 聲音或背景音樂換了就重新混：預覽和匯出都用混好的立體聲
async function avatarMixBgm() {
  const a = AV.audio;
  if (!a) return;
  if (a.mixUrl) { URL.revokeObjectURL(a.mixUrl); a.mixUrl = null; }
  a.mixL = a.mixR = null;
  const opt = AV_BGM.find(b => b[0] === AV.bgm);
  if (!opt || opt[0] === 'none' || typeof songRender !== 'function') { avatarSetEl(a.url); return; }
  const secs = Math.ceil(a.dur + 1.5), key = AV.bgm + ':' + secs;
  if (!AV.bgmCache || AV.bgmCache.key !== key) {
    aiStatus('正在作背景音樂…', 1);
    try {
      const r = await songRender({ seed: 7 + secs, style: opt[2], mood: opt[3], tempo: 'auto', lead: 'auto', end: 'fade', secs, drums: opt[2] !== 'piano', bass: true, melody: false });
      // 44.1k → 48k
      const n = Math.ceil(r.L.length * 48000 / SONG_SR), L = new Float32Array(n), R = new Float32Array(n), k = SONG_SR / 48000;
      for (let i = 0; i < n; i++) { const p = i * k, j = Math.floor(p), f = p - j; L[i] = (r.L[j] || 0) * (1 - f) + (r.L[j + 1] || 0) * f; R[i] = (r.R[j] || 0) * (1 - f) + (r.R[j + 1] || 0) * f; }
      AV.bgmCache = { key, L, R };
    } catch (e) { aiStatus(null); toast('背景音樂做不出來，先用沒有音樂的版本'); avatarSetEl(a.url); return; }
    aiStatus(null);
  }
  // 說完話後音樂再多放 1.2 秒，最後 0.9 秒淡出
  const { L: bl, R: br } = AV.bgmCache, n = Math.round((a.dur + 1.2) * 48000), fo = Math.round(0.9 * 48000), L = new Float32Array(n), R = new Float32Array(n);
  const base = AV.bgmVol / 100 * 0.9;
  // 說話中（前 0.4 秒內有聲音，字和字之間的短暫停頓也算）音樂降到四成，停下來再慢慢回來
  const E = a.env, F = E.length, talk = new Uint8Array(F + 1);
  for (let f = 0, last = -99; f < F; f++) { if (E[Math.min(F - 1, f + 3)] > 0.08) last = f; talk[f] = f - last < 24 ? 1 : 0; }
  let g = base * 0.4, peak = 0;
  for (let i = 0; i < n; i++) {
    const want = base * (talk[Math.min(F - 1, Math.floor(i / 800))] && i < a.pcm.length ? 0.4 : 1);
    g += (want - g) * (want < g ? 0.0015 : 0.00005);
    const vo = a.pcm[i] || 0;
    const f = i > n - fo ? (n - i) / fo : 1;
    L[i] = vo + (bl[i] || 0) * g * f; R[i] = vo + (br[i] || 0) * g * f;
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  if (peak > 0.98) { const k = 0.98 / peak; for (let i = 0; i < n; i++) { L[i] *= k; R[i] *= k; } }
  a.mixL = L; a.mixR = R; a.mixUrl = URL.createObjectURL(stereoWav([L, R], 48000));
  avatarSetEl(a.mixUrl);
}
function avatarSetEl(url) {
  avatarStop();
  AV.el = new Audio(url);
  AV.el.addEventListener('ended', () => { avatarStop(); AV.t = 0; avatarRefresh(); });
}
let toSimpFn = null;
async function toSimp(text) {
  if (!toSimpFn) {
    try {
      await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/opencc-js@1.0.5/dist/umd/t2cn.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
      toSimpFn = window.OpenCC.Converter({ from: 'tw', to: 'cn' });
    } catch (e) { toSimpFn = t => t; }
  }
  return toSimpFn(text);
}
// 把文字唸成語音，回傳 WAV。虛擬人和手動剪輯的「虛擬人聲」共用
async function synthSpeech(text, lang, gender, speed = 1) {
  const voice = voiceFor(lang, gender);
  if (!voice) throw new Error('novoice');
  aiStatus('正在準備語音…', 1);
  if (!AV.tts) AV.tts = await import(PIPER_URL);
  const lib = AV.tts;
  // 中文語音模型認簡體字，先轉換（畫面上的字幕仍用原本輸入的文字）
  const say = lang === 'zh' ? await toSimp(text) : text;
  lib.TtsSession._instance = null;   // 換聲音時要重新載入模型
  const session = await lib.TtsSession.create({
    voiceId: voice.id, wasmPaths: PIPER_PATHS,
    progress: p => { if (p && p.total) aiStatus('第一次使用這個聲音，正在下載語音模型…（之後不用再下載）', p.loaded / p.total); }
  });
  aiStatus('正在把文字變成語音…', 1);
  let wav = await session.predict(say);
  if (voice.shift !== 1 || Math.abs(speed - 1) > 0.01) {
    aiStatus(voice.shift !== 1 ? '正在調整成' + (gender === 'm' ? '男聲' : '女聲') + '…' : '正在調整語速…', 1);
    let pcm = await decodeMono48k(wav);
    if (voice.shift !== 1) pcm = pitchShift(pcm, voice.shift);
    wav = pcmToWav(timeStretch(pcm, speed), 48000);
  }
  return wav;
}
async function avatarSpeak() {
  const text = AV.text.trim();
  if (AV.busy) return;
  if (!voiceFor(AV.lang, AV.gender)) { toast('這個語言沒有語音模型，請改用麥克風錄音'); return; }
  if (text.length > 600) toast('文字比較長，產生語音要等一下…', 4000);
  if (!text) { toast('先輸入要讓人像說的話'); return; }
  AV.busy = true; avatarPanel();
  try {
    await setAvatarAudio(await synthSpeech(text, AV.lang, AV.gender, AV.speed), text);
    AV.audio.from = 'tts';
    await avatarMixBgm();
    aiStatus(null);
    AV.busy = false;
    avatarPanel(); avatarRefresh();
    avatarPlay();
  } catch (e) {
    aiStatus(null);
    toast('語音無法產生：下載不到語音模型。請確認網路；在 Claude 頁面裡請改用獨立網址版本。也可以改用麥克風錄音或自己的錄音檔。', 7000);
  }
  AV.busy = false;
  avatarPanel();
}
// 用麥克風錄一段話當作人像的聲音（台語、客語，或想用自己的聲音時）
async function avatarRecord() {
  if (AV.rec) { AV.rec.stop(); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { toast('這個瀏覽器不能錄音，請改用「選錄音檔」'); return; }
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { toast('沒有取得麥克風的使用權限。請在瀏覽器網址列旁允許麥克風，或改用「選錄音檔」。在 Claude 頁面裡不能錄音。', 7000); return; }
  avatarStop();
  const chunks = [], rec = new MediaRecorder(stream);
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    AV.rec = null;
    try {
      await setAvatarAudio(new Blob(chunks, { type: rec.mimeType || 'audio/webm' }), AV.text.trim());
      AV.audio.from = 'mic';
      await avatarMixBgm();
      avatarPanel(); avatarRefresh(); avatarPlay();
    } catch (e) { toast('錄音沒有成功，請再試一次'); avatarPanel(); }
  };
  AV.rec = rec;
  rec.start();
  avatarPanel();
  toast('錄音中…說完再按一次按鈕停止', 4000);
}

// ── 預覽播放 ──
function avatarPlay() {
  if (!AV.img || !AV.audio || AV.playing) return;
  AV.playing = true;
  AV.el.currentTime = AV.t >= AV.audio.dur - 0.05 ? 0 : AV.t;
  AV.el.play().catch(() => {});
  $('#avPlay').textContent = '暫停';
  const loop = () => {
    if (!AV.playing) return;
    AV.t = AV.el.currentTime;
    avatarDraw(AVC, AV.t);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
function avatarStop() {
  AV.playing = false;
  if (AV.el) AV.el.pause();
  const b = $('#avPlay');
  if (b) b.textContent = '播放';
}

// ── 匯出：畫面和聲音都是算出來的，不用照實際速度播一遍，直接逐格編成 MP4 ──
async function avatarEncode() {
  if (!window.VideoEncoder || !window.AudioEncoder || !window.VideoFrame) throw new Error('unsupported');
  await loadMuxer();
  const canvas = mk(4, 4), fps = 30, dur = AV.audio.mixL ? AV.audio.mixL.length / 48000 : AV.audio.dur + 0.3;
  avatarDraw(canvas, 0);
  const w = canvas.width, hh = canvas.height;
  let vcfg = null;
  for (const lv of ['640028', '64002A', '640033']) {
    const cfg = { codec: 'avc1.' + lv, width: w, height: hh, bitrate: Math.round(w * hh * fps * 0.12), framerate: fps, avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) { vcfg = cfg; break; } } catch (e) { /* 試下一個 */ }
  }
  // 有些瀏覽器的硬體編碼器編兩格就卡住（手動剪輯也遇過），先試編幾格，卡住就改用軟體編碼
  if (vcfg && !(await encoderWorks(vcfg))) {
    const soft = { ...vcfg, hardwareAcceleration: 'prefer-software' };
    try { vcfg = (await VideoEncoder.isConfigSupported(soft)).supported && (await encoderWorks(soft)) ? soft : null; } catch (e) { vcfg = null; }
  }
  const acfg = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 };
  if (!vcfg || !(await AudioEncoder.isConfigSupported(acfg)).supported) throw new Error('unsupported');
  const target = new Mp4Muxer.ArrayBufferTarget();
  const muxer = new Mp4Muxer.Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', video: { codec: 'avc', width: w, height: hh, frameRate: fps }, audio: { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 } });
  let err = null;
  const ve = new VideoEncoder({ output: (c, m) => muxer.addVideoChunk(c, m), error: e => { err = e; } });
  ve.configure(vcfg);
  const ae = new AudioEncoder({ output: (c, m) => muxer.addAudioChunk(c, m), error: e => { err = e; } });
  ae.configure(acfg);
  try {
    const N = Math.ceil(dur * fps);
    for (let i = 0; i < N; i++) {
      if (AV.cancel) throw new Error('cancelled');
      if (err) throw err;
      avatarDraw(canvas, i / fps);
      const frame = new VideoFrame(canvas, { timestamp: Math.round(i * 1e6 / fps), duration: Math.round(1e6 / fps) });
      ve.encode(frame, { keyFrame: i % (fps * 2) === 0 });
      frame.close();
      // 編碼器忙不過來就等一下，也讓畫面有機會更新進度
      for (let w = 0; ve.encodeQueueSize > 4; w++) {
        if (w > 2500) throw new Error('編碼器沒有回應，請重新整理頁面再試一次');
        await new Promise(r => setTimeout(r, 4));
      }
      if (i % 8 === 0) { aiStatus('正在製作影片…', i / N); await new Promise(r => setTimeout(r, 0)); }
    }
    const pcm = AV.audio.mixL || AV.audio.pcm, pcmR = AV.audio.mixR || pcm, CH = 4800;
    for (let off = 0; off < pcm.length; off += CH) {
      const n = Math.min(CH, pcm.length - off), data = new Float32Array(n * 2);
      data.set(pcm.subarray(off, off + n), 0); data.set(pcmR.subarray(off, off + n), n);
      const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(off / 48000 * 1e6), data });
      ae.encode(ad); ad.close();
    }
    await ve.flush(); await ae.flush();
    if (err) throw err;
    muxer.finalize();
    return new Blob([target.buffer], { type: 'video/mp4' });
  } finally {
    try { ve.close(); ae.close(); } catch (e) { /* 已關閉 */ }
  }
}
async function avatarExport(toVideo) {
  if (AV.busy) return;
  if (!AV.img || !AV.audio) { toast('先選照片並產生語音'); return; }
  AV.busy = true; AV.cancel = false;
  avatarStop(); avatarPanel();
  aiStatus('正在製作影片…', 0);
  try {
    const blob = await avatarEncode();
    aiStatus(null);
    if (toVideo) {
      const was = STT.auto;
      STT.auto = false;   // 這支影片的話是自己打的，不用再聽一次產生字幕
      setMode('video');
      await addMedia([new File([blob], '虛擬人.mp4', { type: 'video/mp4' })]);
      STT.auto = was;
      toast('已把虛擬人影片加進手動剪輯');
    } else saveFile('虛擬人.mp4', blob);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') toast(e.message === 'unsupported' ? '這個瀏覽器不支援影片編碼，請改用電腦版 Chrome 或 Edge。' : '製作影片失敗：' + (e.message || '未知原因'), 6000);
  }
  AV.busy = false; AV.cancel = false;
  avatarRefresh(); avatarPanel();
}

// ── 介面 ──
function syncAvatarEmpty() {
  const empty = !AV.img;
  $('#avatarEmpty').hidden = !empty;
  AVC.parentElement.hidden = empty;
  $('#avatarPanel').hidden = $('#avatarFoot').hidden = empty;
  $('#avatar').classList.toggle('is-empty', empty);
}
// 「AI 幫我寫」：把框裡的主題或重點寫成一段口語的講稿（Claude 版用 Claude，獨立網址用口播的範本＋瀏覽器 AI）
async function avatarWrite() {
  const topic = AV.text.trim();
  if (AV.busy) return;
  if (!topic) { toast('先在框裡寫下主題或重點，例如：新品沙發、透氣布料、限時 85 折', 4500); $('#avText') && $('#avText').focus(); return; }
  AV.busy = true; avatarPanel();
  const want = Math.max(40, Math.min(220, AV.secs * SC_CPS)), segs = [{ start: 0, end: AV.secs, target: want }];
  const keep = { topic: SC.topic, style: SC.style };
  SC.topic = topic; SC.style = /折|優惠|特價|限時|下單|買/.test(topic) ? 'promo' : /教|步驟|怎麼/.test(topic) ? 'teach' : 'intro';
  let text = '';
  try {
    let sample = null;
    if (scHasClaude()) { try { sample = await window.claude.use('sample'); } catch (e) { sample = null; } }
    if (sample) {
      aiStatus('Claude 正在寫講稿…', 1);
      try {
        const r = await sample('你是短影音口播文案寫手。用台灣繁體中文，把下面的主題或重點寫成一段大約 ' + want + ' 字、口語自然、句子短、可以直接念出來的講稿。只能用提供的資訊，不要編造價格或數字。不要標題、表情符號、編號或動作描述，只回覆講稿本身。\n\n主題與重點：' + topic, { cache: false });
        text = scClean(r && r.text).replace(/\n+/g, '');
      } catch (e) { text = ''; }
    } else if (scEngine() === 'ai') {
      try { text = (await scWriteLocal(segs, [''])).join(''); } catch (e) { scDropWorker(); text = ''; }
    }
    if (!text) text = scTemplate(segs, ['']).join('');
  } finally { SC.topic = keep.topic; SC.style = keep.style; aiStatus(null); }
  AV.topic = topic; AV.text = text.slice(0, 2000);
  AV.busy = false; avatarPanel();
  toast('寫好了，可以直接修改，再按「產生語音並播放」', 3500);
}
function avatarPanel() {
  const root = $('#avatarPanel');
  root.replaceChildren();
  if (!AV.img) return;
  root.append(h('h2', { text: '虛擬人' }));
  root.append(h('button', { class: 'btn wide', disabled: AV.busy, text: '換一張人像照片', onclick: async () => { const [f] = await pickFiles($('#fileImg')); if (f) setAvatarPhoto(f); } }));

  let el = group(root, 'av.say', '1　角色要說什麼', true);
  chips(el, [['tts', '打字'], ['file', '上傳錄音'], ['mic', '麥克風']], AV.src, v => { AV.src = v; avatarPanel(); });
  el.lastElementChild.classList.add('three');
  const tts = AV.src === 'tts';
  const ta = h('textarea', { id: 'avText', rows: tts ? 6 : 3, maxlength: 2000, placeholder: tts ? '輸入要讓照片裡的人說的話，例如：大家好，歡迎來到我的頻道。也可以只寫主題或重點，再按「AI 幫我寫成講稿」。' : '（選填）輸入這段話的文字，會變成字幕' });
  ta.value = AV.text;
  const count = h('small', { class: 'av-count', text: AV.text.length + ' / 2000' });
  ta.addEventListener('input', () => { AV.text = ta.value; count.textContent = ta.value.length + ' / 2000'; });
  el.append(h('label', { class: 'field', for: 'avText' }, tts ? '要說的話' : '字幕文字', ta), count);
  if (tts) {
    const sel = h('select', { 'aria-label': '講稿長度', onchange: e => { AV.secs = +e.target.value; } },
      [[10, '約 10 秒'], [20, '約 20 秒'], [30, '約 30 秒'], [60, '約 1 分鐘']].map(([v, t]) => { const o = h('option', { value: String(v), text: t }); if (AV.secs === v) o.selected = true; return o; }));
    el.append(h('div', { class: 'av-write' }, h('button', { class: 'btn', disabled: AV.busy, text: 'AI 幫我寫成講稿', onclick: avatarWrite }), sel));
    el.append(h('h3', { text: '聲音' }));
    chips(el, [['f', '女聲'], ['m', '男聲']], AV.gender, v => { AV.gender = v; avatarPanel(); });
    el.append(h('h3', { text: '語速' }));
    chips(el, [[0.85, '慢一點'], [1, '正常'], [1.15, '快一點'], [1.3, '很快']], AV.speed, v => { AV.speed = v; avatarPanel(); });
    el.append(h('h3', { text: '語言' }));
    chips(el, AV_LANGS.filter(l => l[2]).map(l => [l[0], l[1]]), AV.lang, v => { AV.lang = v; avatarPanel(); });
    const voice = voiceFor(AV.lang, AV.gender), langName = AV_LANGS.find(l => l[0] === AV.lang)[1];
    if (voice && voice.shift !== 1) el.append(h('p', { text: langName + '只有' + (AV.gender === 'm' ? '女聲' : '男聲') + '的語音模型，' + (AV.gender === 'm' ? '男聲' : '女聲') + '是把音調' + (AV.gender === 'm' ? '調低' : '調高') + '模擬出來的，聽起來會比較不自然。' }));
    if (AV.lang === 'zh') el.append(h('p', { text: '中文是標準國語口音。台語、客語請改用「麥克風錄音」或「上傳錄音」。' }));
    else if (AV.lang !== 'en') el.append(h('p', { text: '請直接輸入' + langName + '，程式不會幫你翻譯。' }));
    el.append(h('button', { class: 'btn primary wide', disabled: AV.busy, text: AV.audio && AV.audio.from === 'tts' ? '重新產生語音' : '產生語音並播放', onclick: avatarSpeak }));
  } else if (AV.src === 'file') {
    el.append(h('button', {
      class: 'btn primary wide', disabled: AV.busy, text: '選錄音檔（mp3、m4a、wav）', onclick: async () => {
        const [f] = await pickFiles($('#fileAudio'));
        if (!f) return;
        try { await setAvatarAudio(f, AV.text.trim()); AV.audio.from = 'file'; await avatarMixBgm(); avatarPanel(); avatarRefresh(); avatarPlay(); } catch (e) { toast('這個聲音檔讀不了，請換 mp3、m4a 或 wav'); }
      }
    }));
    el.append(h('p', { text: '可以用自己錄好的旁白、台語或客語，或別人的配音（請先取得同意）。照片裡的人會照著這段聲音對嘴型。' }));
  } else {
    el.append(h('button', { class: 'btn primary wide', disabled: AV.busy, 'aria-pressed': String(!!AV.rec), text: AV.rec ? '錄音中…按這裡停止' : '開始錄音', onclick: avatarRecord }));
    el.append(h('p', { text: '對著麥克風說話，說完再按一次停止。照片裡的人會照著你的聲音對嘴型，任何語言都可以，包括台語、客語。' }));
  }
  if (AV.audio) el.append(h('p', { class: 'av-ok', text: '已經準備好 ' + AV.audio.dur.toFixed(1) + ' 秒的聲音，按畫面下方的「播放」可以預覽。' }));

  el = group(root, 'av.motion', '2　表情與動作', false);
  const redraw = () => { if (!AV.playing) avatarRefresh(); };
  if (AV.rig) {
    el.append(h('h3', { text: '說話的樣子' }));
    chips(el, AV_STYLES.map(x => [x[0], x[1]]), AV.style, v => { AV.style = v; redraw(); });
    slider(el, { label: '頭部動作的幅度', min: 0, max: 200, step: 5, value: AV.head, def: 100, fmt: v => v + '%', onInput: v => { AV.head = v; redraw(); } });
  }
  slider(el, { label: '嘴巴張開的幅度', min: 20, max: 130, value: AV.amt, def: 70, fmt: v => v + '%', onInput: v => { AV.amt = v; redraw(); } });
  if (AV.rig) slider(el, { label: '微笑', min: 0, max: 100, value: AV.smile, def: 0, fmt: v => v + '%', onInput: v => { AV.smile = v; redraw(); } });
  el.append(h('div', { class: 'chips' },
    h('button', { class: 'btn', 'aria-pressed': String(AV.blink), text: '眨眼', onclick: () => { AV.blink = !AV.blink; avatarPanel(); } }),
    AV.rig ? h('button', { class: 'btn', 'aria-pressed': String(AV.brows), text: '挑眉', onclick: () => { AV.brows = !AV.brows; avatarPanel(); } })
      : h('button', { class: 'btn', 'aria-pressed': String(AV.sway), text: '頭部輕微擺動', onclick: () => { AV.sway = !AV.sway; avatarPanel(); avatarRefresh(); } }),
    h('button', { class: 'btn', 'aria-pressed': String(AV.caps), text: '顯示字幕', onclick: () => { AV.caps = !AV.caps; avatarPanel(); avatarRefresh(); } })));
  if (AV.rig) el.append(h('p', { text: '嘴型會照聲音變化：「啊」張大、「衣」嘴角往兩邊拉、「嗚」嘟起來。說到語氣加重或聲音拉高的地方會點頭、挑眉。肩膀和背景不會動。' }));

  el = group(root, 'av.bgm', '3　背景音樂', false);
  chips(el, AV_BGM.map(b => [b[0], b[1]]), AV.bgm, async v => { if (AV.busy) return; AV.bgm = v; AV.busy = true; avatarPanel(); try { await avatarMixBgm(); } finally { AV.busy = false; avatarPanel(); } });
  if (AV.bgm !== 'none') slider(el, { label: '音樂音量', min: 5, max: 80, value: AV.bgmVol, def: 30, fmt: v => v + '%', onInput: v => { AV.bgmVol = v; }, onEnd: () => { if (!AV.busy) avatarMixBgm(); } });
  el.append(h('p', { text: '音樂是 AI 現場作的，沒有版權問題。說話時會自動把音樂壓低，讓聲音聽得清楚。' }));
  el = group(root, 'av.aspect', '4　畫面比例', false);
  chips(el, AV_ASPECTS, AV.aspect, v => { AV.aspect = v; avatarRefresh(); });

  root.append(h('button', { class: 'btn primary wide', disabled: AV.busy || !AV.audio, text: '生成說話影片（MP4）', onclick: () => avatarExport(false) }));
  root.append(h('button', { class: 'btn wide', disabled: AV.busy || !AV.audio, text: '送到「手動剪輯」繼續編輯', onclick: () => avatarExport(true) }));
  if (!AV.audio) root.append(h('p', { text: '先在第 1 步準備好聲音，才能預覽和生成影片。' }));
  root.append(h('p', { text: '照片建議：正面或微側、臉大而清楚、嘴巴和眼睛沒有被遮住、光線平均。請只使用你自己的照片，或已經取得本人同意的照片。' }));
}
function initAvatar() {
  $('#avatarEmptyBtn').addEventListener('click', async () => { const [f] = await pickFiles($('#fileImg')); if (f) setAvatarPhoto(f); });
  $('#avPlay').addEventListener('click', () => {
    if (!AV.audio) { toast('先輸入文字並產生語音'); return; }
    if (AV.playing) avatarStop(); else avatarPlay();
  });
  syncAvatarEmpty();
}

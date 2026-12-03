// 影片聲音處理：降噪（RNNoise）、人聲分離（MDX-Net Kim Vocal 2，UVR 提供）、變聲。
// 處理好的聲音做成一條「替代音軌」，播放和匯出時跟著影片走，原本影片的聲音靜音。
const AFX = { worker: null, jobs: new Map(), seq: 0, cache: new WeakMap() };
const AFX_FX = [['none', '原聲'], ['high', '高音'], ['low', '低音'], ['robot', '機器人'], ['echo', '回音'], ['phone', '電話']];

const AFX_WORKER_SRC = `
const ORT_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const RN_URL = 'https://cdn.jsdelivr.net/npm/@shiguredo/rnnoise-wasm@2025.1.5/dist/rnnoise.js';
let ORT = null, sess = null, RN = null;
const post = (m, t) => self.postMessage(m, t || []);
async function fetchCached(url, id) {
  let cache = null;
  try { cache = await caches.open('ai-models'); const hit = await cache.match(url); if (hit) return new Uint8Array(await hit.arrayBuffer()); } catch (e) { cache = null; }
  const res = await fetch(url);
  if (!res.ok) throw new Error('http ' + res.status);
  const total = +res.headers.get('content-length') || 0, reader = res.body.getReader();
  let buf = new Uint8Array(total || 1 << 20), got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > buf.length) { const nb = new Uint8Array(Math.max(buf.length * 2, got + value.length)); nb.set(buf.subarray(0, got)); buf = nb; }
    buf.set(value, got); got += value.length;
    if (total) post({ id, type: 'download', p: got / total });
  }
  buf = buf.subarray(0, got);
  if (cache && (!total || got === total)) try { await cache.put(url, new Response(buf.slice())); } catch (e) { /* 空間不夠就不存 */ }
  return buf;
}

// ── FFT：2 的次方用一般基數 2；7680 點用 Bluestein 轉成 16384 點 ──
function fft(re, im, inv) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (inv ? 2 : -2) * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inv) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}
const N = 7680, M = 16384, HOP = 1024, DF = 3072, DT = 256;
const WR = new Float64Array(N), WI = new Float64Array(N), BR = new Float64Array(M), BI = new Float64Array(M);
for (let k = 0; k < N; k++) { const a = -Math.PI * ((k * k) % (2 * N)) / N; WR[k] = Math.cos(a); WI[k] = Math.sin(a); }
BR[0] = WR[0]; BI[0] = -WI[0];
for (let k = 1; k < N; k++) { BR[k] = BR[M - k] = WR[k]; BI[k] = BI[M - k] = -WI[k]; }
fft(BR, BI, false);
const AR = new Float64Array(M), AI = new Float64Array(M);
// 長度 7680 的 DFT（in-place 寫回 xr、xi）
function dft(xr, xi) {
  AR.fill(0); AI.fill(0);
  for (let k = 0; k < N; k++) { AR[k] = xr[k] * WR[k] - xi[k] * WI[k]; AI[k] = xr[k] * WI[k] + xi[k] * WR[k]; }
  fft(AR, AI, false);
  for (let k = 0; k < M; k++) { const r = AR[k] * BR[k] - AI[k] * BI[k]; AI[k] = AR[k] * BI[k] + AI[k] * BR[k]; AR[k] = r; }
  fft(AR, AI, true);
  for (let k = 0; k < N; k++) { xr[k] = AR[k] * WR[k] - AI[k] * WI[k]; xi[k] = AR[k] * WI[k] + AI[k] * WR[k]; }
}
const WIN = new Float64Array(N);
for (let i = 0; i < N; i++) WIN[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);

async function separate(L, R, id) {
  if (!ORT) { ORT = await import(ORT_URL + 'ort.min.mjs'); ORT.env.wasm.wasmPaths = ORT_URL; ORT.env.logLevel = 'error'; ORT.env.wasm.numThreads = (self.crossOriginIsolated ? (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 2 : Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 2))) : 1); }
  if (!sess) {
    const bytes = await fetchCached(self.MODELS + 'sep.onnx', id);
    post({ id, type: 'stage', text: '正在載入人聲分離模型…' });
    // 有顯示卡（WebGPU）快很多；不支援或失敗就用處理器
    sess = null;
    if (self.navigator && navigator.gpu) {
      try { sess = await ORT.InferenceSession.create(bytes, { executionProviders: ['webgpu'] }); self.EP = 'webgpu'; } catch (e) { sess = null; }
    }
    if (!sess) { sess = await ORT.InferenceSession.create(bytes, { executionProviders: ['wasm'], enableCpuMemArena: false, enableMemPattern: false }); self.EP = 'wasm'; }
  }
  const chunk = HOP * (DT - 1), trim = N / 2, gen = chunk - 2 * trim, n = L.length, pad = gen - n % gen;
  const total = n + pad + 2 * trim, mL = new Float32Array(total), mR = new Float32Array(total);
  mL.set(L, trim); mR.set(R, trim);
  const oL = new Float32Array(n + pad), oR = new Float32Array(n + pad);
  const xr = new Float64Array(N), xi = new Float64Array(N), inp = new Float32Array(4 * DF * DT);
  const padN = N / 2, segL = new Float32Array(chunk + N), segR = new Float32Array(chunk + N);
  const accL = new Float64Array(chunk + N), accR = new Float64Array(chunk + N), norm = new Float64Array(chunk + N);
  const steps = (n + pad) / gen;
  for (let s = 0, off = 0; off < n + pad; off += gen, s++) {
    post({ id, type: 'progress', p: s / steps });
    // 跟 torch.stft(center=True) 一樣：前後各用反射補 N/2
    for (let i = 0; i < chunk + N; i++) {
      let j = i - padN;
      if (j < 0) j = -j; else if (j >= chunk) j = 2 * (chunk - 1) - j;
      segL[i] = mL[off + j]; segR[i] = mR[off + j];
    }
    for (let t = 0; t < DT; t++) {
      const b = t * HOP;
      for (let i = 0; i < N; i++) { xr[i] = segL[b + i] * WIN[i]; xi[i] = segR[b + i] * WIN[i]; }
      dft(xr, xi);
      // 兩個實數聲道合在一次複數 DFT 裡，再拆開
      for (let f = 0; f < DF; f++) {
        const g = f ? N - f : 0, zr = xr[f], zi = xi[f], cr = xr[g], ci = -xi[g];
        const lr = (zr + cr) / 2, li = (zi + ci) / 2, rr = (zi - ci) / 2, ri = -(zr - cr) / 2;
        const o = f * DT + t;
        inp[o] = lr; inp[DF * DT + o] = li; inp[2 * DF * DT + o] = rr; inp[3 * DF * DT + o] = ri;
      }
    }
    const r = await sess.run({ [sess.inputNames[0]]: new ORT.Tensor('float32', inp, [1, 4, DF, DT]) });
    const y = r[sess.outputNames[0]].data;
    accL.fill(0); accR.fill(0); norm.fill(0);
    for (let t = 0; t < DT; t++) {
      xr.fill(0); xi.fill(0);
      // Z = L + iR 的頻譜；高於 DF 的頻率是 0，另一半用共軛對稱補上
      for (let f = 0; f < DF; f++) {
        const o = f * DT + t, lr = y[o], li = y[DF * DT + o], rr = y[2 * DF * DT + o], ri = y[3 * DF * DT + o];
        xr[f] += lr - ri; xi[f] += li + rr;
        if (f) { const g = N - f; xr[g] += lr + ri; xi[g] += -li + rr; }
      }
      // 反轉換：conj(DFT(conj(Z))) / N
      for (let i = 0; i < N; i++) xi[i] = -xi[i];
      dft(xr, xi);
      const b = t * HOP;
      for (let i = 0; i < N; i++) { const w = WIN[i]; accL[b + i] += xr[i] / N * w; accR[b + i] += -xi[i] / N * w; norm[b + i] += w * w; }
    }
    for (let i = trim; i < chunk - trim; i++) {
      const k = i + padN, d = norm[k] > 1e-8 ? norm[k] : 1;
      oL[off + i - trim] = accL[k] / d * 1.009; oR[off + i - trim] = accR[k] / d * 1.009;
    }
  }
  return [oL.slice(0, n), oR.slice(0, n)];
}

async function denoise(chs, id) {
  if (!RN) { const mod = await import(RN_URL); RN = await mod.Rnnoise.load(); }
  const out = [];
  for (let c = 0; c < chs.length; c++) {
    const x = chs[c], st = RN.createDenoiseState(), y = new Float32Array(x.length), fr = new Float32Array(480);
    for (let i = 0; i < x.length; i += 480) {
      if (i % 48000 < 480) post({ id, type: 'progress', p: (c + i / x.length) / chs.length });
      fr.fill(0);
      for (let k = 0; k < 480 && i + k < x.length; k++) fr[k] = x[i + k] * 32768;
      st.processFrame(fr);
      for (let k = 0; k < 480 && i + k < x.length; k++) y[i + k] = fr[k] / 32768;
    }
    st.destroy();
    out.push(y);
  }
  return out;
}

self.onmessage = async e => {
  const { id, op, chs, models } = e.data;
  if (models) self.MODELS = models;
  try {
    const res = op === 'sep' ? await separate(chs[0], chs[1], id) : await denoise(chs, id);
    post({ id, type: 'done', chs: res }, res.map(a => a.buffer));
  } catch (err) { post({ id, type: 'error', message: String((err && err.message) || err) }); }
};
`;

function afxRun(op, chs, label) {
  if (!AFX.worker) AFX.worker = new Worker(URL.createObjectURL(new Blob([AFX_WORKER_SRC], { type: 'text/javascript' })), { type: 'module' });
  const id = ++AFX.seq, w = AFX.worker;
  return new Promise((resolve, reject) => {
    AFX.jobs.set(id, { resolve, reject });
    w.onmessage = e => {
      const m = e.data, j = AFX.jobs.get(m.id);
      if (!j) return;
      if (m.type === 'download') aiStatus('第一次使用，正在下載' + label + '模型…（之後不用再下載）', m.p);
      else if (m.type === 'stage') aiStatus(m.text, 1);
      else if (m.type === 'progress') aiStatus('正在' + label + '…', m.p);
      else { AFX.jobs.delete(m.id); if (m.type === 'done') j.resolve(m.chs); else j.reject(new Error(m.message)); }
    };
    w.onerror = e => { e.preventDefault(); for (const j of AFX.jobs.values()) j.reject(new Error('load')); AFX.jobs.clear(); AFX.worker = null; };
    const copy = chs.map(a => a.slice());
    w.postMessage({ id, op, chs: copy, models: new URL('models/', location.href).href }, copy.map(a => a.buffer));
  });
}

// 把影片檔的聲音解成指定取樣率的立體聲
async function decodeStereo(file, sr) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ab = await new OAC(2, 1, sr).decodeAudioData(await file.arrayBuffer());
  const L = ab.getChannelData(0).slice(), R = ab.numberOfChannels > 1 ? ab.getChannelData(1).slice() : L.slice();
  return [L, R];
}
function resampleLin(x, from, to) {
  if (from === to) return x;
  const n = Math.floor(x.length * to / from), y = new Float32Array(n), k = from / to;
  for (let i = 0; i < n; i++) { const p = i * k, j = Math.floor(p), f = p - j; y[i] = (x[j] || 0) * (1 - f) + (x[j + 1] || 0) * f; }
  return y;
}
function stereoWav(chs, sr) {
  const n = chs[0].length, nc = chs.length, buf = new ArrayBuffer(44 + n * nc * 2), v = new DataView(buf), str = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * nc * 2, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * nc * 2, true); v.setUint16(32, nc * 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * nc * 2, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) { v.setInt16(o, clamp(chs[c][i], -1, 1) * 32767, true); o += 2; }
  return new Blob([buf], { type: 'audio/wav' });
}

// ── 變聲：用在錄音、虛擬人聲和影片原聲 ──
function voiceFx(x, kind, sr) {
  if (!kind || kind === 'none') return x;
  if (kind === 'high') return pitchShift(x, 1.45);
  if (kind === 'low') return pitchShift(x, 0.72);
  const y = new Float32Array(x.length);
  if (kind === 'robot') {
    // 環形調變加一點金屬感的短延遲
    const d = Math.round(sr * 0.008);
    for (let i = 0; i < x.length; i++) { const m = x[i] * Math.sin(2 * Math.PI * 55 * i / sr); y[i] = 0.75 * m + 0.35 * (i >= d ? x[i - d] * Math.sin(2 * Math.PI * 55 * (i - d) / sr) : 0); }
    return y;
  }
  if (kind === 'echo') {
    const d = Math.round(sr * 0.22);
    for (let i = 0; i < x.length; i++) y[i] = x[i] + (i >= d ? y[i - d] * 0.42 : 0);
    let peak = 0; for (let i = 0; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]));
    if (peak > 0.98) for (let i = 0; i < y.length; i++) y[i] *= 0.98 / peak;
    return y;
  }
  if (kind === 'phone') {
    // 只留 300～3400Hz，再加一點破音
    const hp = Math.exp(-2 * Math.PI * 300 / sr), lp = Math.exp(-2 * Math.PI * 3400 / sr);
    let a = 0, px = 0, b = 0, b2 = 0;
    for (let i = 0; i < x.length; i++) {
      a = hp * (a + x[i] - px); px = x[i];
      b = (1 - lp) * a + lp * b; b2 = (1 - lp) * b + lp * b2;
      y[i] = Math.tanh(b2 * 2.2) * 0.8;
    }
    return y;
  }
  return x;
}

// 影片片段的聲音處理：c.afx = { dn: 降噪, sep: 'none'|'voc'只留人聲|'mus'去掉人聲, fx: 變聲 }
async function applyClipAudio(c) {
  const fx = c.afx || {};
  if (c.alt) { c.alt.pause(); c.alt = null; }
  if (!fx.dn && (!fx.sep || fx.sep === 'none') && (!fx.fx || fx.fx === 'none')) { drawFrame(); return; }
  if (!c.file) throw new Error('nofile');
  let ent = AFX.cache.get(c.el);
  if (!ent) { ent = {}; AFX.cache.set(c.el, ent); }
  if (!ent.src) { aiStatus('正在讀取影片的聲音…', 1); ent.src = await decodeStereo(c.file, 48000); }
  let chs = ent.src;
  if (fx.sep && fx.sep !== 'none') {
    if (!ent.voc) {
      const v44 = await afxRun('sep', [resampleLin(chs[0], 48000, 44100), resampleLin(chs[1], 48000, 44100)], '分離人聲');
      ent.voc = [resampleLin(v44[0], 44100, 48000), resampleLin(v44[1], 44100, 48000)].map(a => { const b = new Float32Array(chs[0].length); b.set(a.subarray(0, b.length)); return b; });
    }
    chs = fx.sep === 'voc' ? ent.voc : chs.map((a, k) => { const b = new Float32Array(a.length); for (let i = 0; i < a.length; i++) b[i] = a[i] - ent.voc[k][i]; return b; });
  }
  if (fx.dn) {
    const key = 'dn_' + (fx.sep || 'none');
    if (!ent[key]) ent[key] = await afxRun('dn', chs, '降噪');
    chs = ent[key];
  }
  if (fx.fx && fx.fx !== 'none') { aiStatus('正在變聲…', 1); await new Promise(r => setTimeout(r, 30)); chs = chs.map(a => voiceFx(a, fx.fx, 48000)); }
  const el = new Audio();
  el.preload = 'auto';
  el.src = URL.createObjectURL(stereoWav(chs, 48000));
  await new Promise(r => { el.onloadedmetadata = r; el.onerror = r; setTimeout(r, 3000); });
  c.alt = el;
  // 同一支影片切成好幾段時，設定一樣的片段共用同一條處理好的聲音
  aiStatus(null);
}
async function setClipAfx(c, patch) {
  pause();
  const old = { ...(c.afx || {}) };
  c.afx = { ...old, ...patch };
  const same = V.clips.filter(k => k !== c && k.el === c.el);
  try {
    await applyClipAudio(c);
    for (const k of same) { k.afx = { ...c.afx }; k.alt = c.alt; }
    vPanel();
    const msg = patch.dn ? '已降噪，按播放聽聽看' : patch.sep === 'voc' ? '已分離，只留下人聲' : patch.sep === 'mus' ? '已去掉人聲，只留下背景聲音' : patch.fx && patch.fx !== 'none' ? '已變聲' : '已還原';
    toast(msg);
  } catch (e) {
    aiStatus(null);
    c.afx = old;
    vPanel();
    toast(e.message === 'nofile' ? '這個片段沒有原始檔案，無法處理聲音' : '聲音處理失敗：' + (/http|load|fetch/i.test(e.message) ? '下載不到模型，請確認網路；在 Claude 頁面裡請改用獨立網址版本。' : '這個影片的聲音讀不了。'), 6000);
  }
}
// 錄音、虛擬人聲變聲：從原始聲音重新套用
async function setVoiceFx(v, kind) {
  if (!v.pcm0) v.pcm0 = await decodeMono48k(await (await fetch(v.el.src)).blob());
  v.fx = kind;
  const was = !v.el.paused;
  v.el.pause();
  v.el.src = URL.createObjectURL(pcmToWav(voiceFx(v.pcm0, kind, 48000), 48000));
  if (was && V.playing) syncAudio(true);
  vPanel();
}

// ── 匯出用的離線混音：把所有聲音照時間軸先混好，畫面就可以放慢慢算，不會因為電腦忙而卡頓 ──
const MIXC = new Map();
function decodeUrl(url) {
  if (!MIXC.has(url)) {
    MIXC.set(url, (async () => {
      const ab = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await (await fetch(url)).arrayBuffer());
      return [ab.getChannelData(0).slice(), (ab.numberOfChannels > 1 ? ab.getChannelData(1) : ab.getChannelData(0)).slice()];
    })().catch(() => null));
  }
  return MIXC.get(url);
}
async function clipChs(c) {
  if (c.alt) return decodeUrl(c.alt.src);
  let ent = AFX.cache.get(c.el);
  if (ent && ent.src) return ent.src;
  if (!c.file) return decodeUrl(c.el.src);
  try {
    const src = await decodeStereo(c.file, 48000);
    if (!ent) { ent = {}; AFX.cache.set(c.el, ent); }
    ent.src = src;
    return src;
  } catch (e) { return null; }   // 影片沒有聲音軌
}
// 要解碼的檔案太大（手機記憶體不夠）就不做，退回即時錄聲音的舊做法
function mixdownTooBig() {
  let bytes = 0;
  for (const c of V.clips) if (c.kind === 'video' && c.file) bytes += c.file.size;
  return bytes > (isTouchDevice() ? 350e6 : 1.5e9);
}
async function mixdown(onProg) {
  const sr = 48000, total = totalDur(), N = Math.ceil(total * sr) + 1, out = [new Float32Array(N), new Float32Array(N)];
  // 把來源 s0～s1 秒放到時間軸 at 秒；變速的片段先改長度再把音高調回來（跟播放時一樣不會變聲）
  const put = (chs, s0, s1, at, speed, gain, fade) => {
    if (!chs || gain <= 0) return;
    const a = Math.max(0, Math.floor(s0 * sr)), b = Math.min(chs[0].length, Math.floor(s1 * sr));
    if (b - a < 16) return;
    const o = Math.round(at * sr);
    for (let k = 0; k < 2; k++) {
      let seg = chs[k].subarray(a, b);
      if (Math.abs(speed - 1) > 0.01) seg = pitchShift(resampleLin(seg, sr * speed, sr), 1 / speed);
      const dst = out[k];
      for (let i = Math.max(0, -o); i < seg.length && o + i < N; i++) dst[o + i] += seg[i] * (fade ? gain * fade(o + i) : gain);
    }
  };
  const jobs = [];
  let cs = 0;
  for (const c of V.clips) {
    const d = clipDur(c), at = cs;
    if (c.kind === 'video' && c.vol > 0) jobs.push(async () => put(await clipChs(c), c.in, c.out, at, c.speed, c.vol));
    cs += d;
  }
  for (const v of V.voices) jobs.push(async () => put(await decodeUrl(v.el.src), 0, v.dur, v.start, 1, v.vol));
  for (const o of V.overlays) if (o.kind === 'video' && o.vol > 0) jobs.push(async () => put(await decodeUrl(o.el.src), o.in, o.out, o.start, 1, o.vol));
  const m = V.music;
  if (m) jobs.push(async () => {
    // 說話時配樂自動變小聲：匯出前先把每一段影片的說話位置聽完
    const duck = typeof duckOn === 'function' && duckOn();
    if (duck) await duckReady();
    const g = duck ? duckCurve() : null, gl = g ? g.length - 1 : 0;   // 曲線先算好一次，逐個取樣點直接查表
    put(await decodeUrl(m.el.src), m.offset, m.offset + total, 0, 1, m.vol, m.fadeOut || duck ? i => (m.fadeOut ? clamp((total - i / sr) / 2, 0, 1) : 1) * (g ? g[Math.min(gl, Math.round(i / sr * DUCK_RATE))] : 1) : null);
  });
  for (let i = 0; i < jobs.length; i++) { if (onProg) onProg(i / jobs.length); await jobs[i](); }
  return out;
}

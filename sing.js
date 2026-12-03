// 虛擬歌手：把歌詞照旋律唱出來
//   ai：AI 歌聲模型（DiffSinger 幻晓伊 聲庫＋Chiaki 的 NSF-HiFiGAN 聲碼器），比較自然，第一次要下載約 85MB，建議用電腦
//   tts：用語音念出每個字，再把每個字的音高、長度調成旋律（TD-PSOLA），不用另外下載，手機也能用，聽起來比較像機器
const SING = { worker: null, jobs: new Map(), seq: 0, piper: null, sylCache: new Map(), pinyin: null, cfg: null };
const SING_SINGERS = [['none', '不唱（伴奏＋歌詞字幕）'], ['ai', 'AI 歌手（較自然）'], ['tts', '調音歌手（快、手機可用）']];
const PINYIN_URL = 'https://cdn.jsdelivr.net/npm/pinyin-pro@3.26.0/+esm';

// ── 共用：中文字 → 拼音（照整句判斷破音字） ──
async function singPinyin(chars) {
  if (!SING.pinyin) SING.pinyin = await import(PINYIN_URL);
  const simp = typeof toSimp === 'function' ? await toSimp(chars.join('')) : chars.join('');
  const arr = SING.pinyin.pinyin(simp, { toneType: 'none', type: 'array', v: true });
  return chars.map((c, i) => String(arr[i] || 'a').toLowerCase().replace(/ü/g, 'v').replace(/[^a-z]/g, '') || 'a');
}

// ── 引擎一：AI 歌聲模型（在背景執行緒跑，有顯示卡就用顯示卡） ──
const SING_WORKER_SRC = `
const ORT_URL = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
let ORT = null, ac = null, voc = null;
const post = (m, t) => self.postMessage(m, t || []);
async function fetchCached(url, id, part) {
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
    if (total) post({ id, type: 'download', p: (part + got / total) / 2 });
  }
  buf = buf.subarray(0, got);
  if (cache && (!total || got === total)) try { await cache.put(url, new Response(buf.slice())); } catch (e) { /* 空間不夠就不存 */ }
  return buf;
}
async function load(id) {
  if (!ORT) { ORT = await import(ORT_URL + 'ort.min.mjs'); ORT.env.wasm.wasmPaths = ORT_URL; ORT.env.logLevel = 'error'; ORT.env.wasm.numThreads = (self.crossOriginIsolated ? (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 2 : Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 2))) : 1); }
  const make = async (bytes, gpu) => {
    if (gpu && self.navigator && navigator.gpu && !self.NOGPU) { try { const s = await ORT.InferenceSession.create(bytes, { executionProviders: ['webgpu'], graphOptimizationLevel: 'basic' }); self.EP = 'webgpu'; return s; } catch (e) { /* 改用處理器 */ } }
    self.EP = 'wasm';
    // 完整最佳化在這個模型會出錯（記憶體越界），只做基本最佳化
    return ORT.InferenceSession.create(bytes, { executionProviders: ['wasm'], graphOptimizationLevel: 'basic', enableCpuMemArena: false, enableMemPattern: false });
  };
  if (!ac) { const b = await fetchCached(self.MODELS + 'sing_hxy.onnx', id, 0); post({ id, type: 'stage', text: '正在載入 AI 歌手…' }); ac = await make(b, false); self.EPA = self.EP; }
  if (!voc) { const b = await fetchCached(self.MODELS + 'sing_voc.onnx', id, 1); voc = await make(b, true); self.EPV = self.EP; }
}
self.onmessage = async e => {
  const { id, phrases, emb, speedup, models } = e.data;
  if (models) self.MODELS = models;
  try {
    await load(id);
    const out = [];
    // 顯示卡跑不動（有些運算不支援）就改用處理器重來
    const retry = async fn => { try { return await fn(); } catch (err) { if (self.NOGPU || (self.EPA !== 'webgpu' && self.EPV !== 'webgpu')) throw err; self.NOGPU = true; ac = null; voc = null; await load(id); return fn(); } };
    for (let i = 0; i < phrases.length; i++) {
      post({ id, type: 'progress', p: i / phrases.length });
      const ph = phrases[i], n = ph.f0.length;
      const spk = new Float32Array(n * 256);
      for (let f = 0; f < n; f++) spk.set(emb, f * 256);
      const T = (data, type, dims) => new ORT.Tensor(type, data, dims);
      const r = await retry(() => ac.run({
        tokens: T(BigInt64Array.from(ph.tokens.map(BigInt)), 'int64', [1, ph.tokens.length]),
        durations: T(BigInt64Array.from(ph.durs.map(BigInt)), 'int64', [1, ph.durs.length]),
        f0: T(ph.f0, 'float32', [1, n]), spk_embed: T(spk, 'float32', [1, n, 256]),
        speedup: T(BigInt64Array.from([BigInt(speedup)]), 'int64', [])
      }));
      const mel = r.mel;
      let w = await retry(() => voc.run({ mel, f0: T(ph.f0, 'float32', [1, n]) }));
      let wav = new Float32Array(w.waveform.data);
      // 顯示卡偶爾算出無效的數字：改用處理器重算
      if (wav.some(v => !Number.isFinite(v)) && self.EPV === 'webgpu') { self.NOGPU = true; voc = null; await load(id); w = await voc.run({ mel, f0: T(ph.f0, 'float32', [1, n]) }); wav = new Float32Array(w.waveform.data); }
      for (let k = 0; k < wav.length; k++) if (!Number.isFinite(wav[k])) wav[k] = 0;
      out.push(wav);
    }
    post({ id, type: 'done', out, ep: (self.EPA || '') + '/' + (self.EPV || '') }, out.map(a => a.buffer));
  } catch (err) { post({ id, type: 'error', message: String((err && err.message) || err) }); }
};
`;
async function singAiCfg() {
  if (!SING.cfg) { const r = await fetch(new URL('models/sing_hxy.json', location.href)); if (!r.ok) throw new Error('cfg'); SING.cfg = await r.json(); SING.cfg.idx = Object.fromEntries(SING.cfg.phonemes.map((p, i) => [p, i])); }
  return SING.cfg;
}
function singWorkerRun(msg, label) {
  if (!SING.worker) SING.worker = new Worker(URL.createObjectURL(new Blob([SING_WORKER_SRC], { type: 'text/javascript' })), { type: 'module' });
  const id = ++SING.seq, w = SING.worker;
  return new Promise((resolve, reject) => {
    SING.jobs.set(id, { resolve, reject });
    w.onmessage = e => {
      const m = e.data, j = SING.jobs.get(m.id);
      if (!j) return;
      if (m.type === 'download') aiStatus('第一次使用，正在下載 AI 歌手（約 85MB，之後不用再下載）…', m.p);
      else if (m.type === 'stage') aiStatus(m.text, 1);
      else if (m.type === 'progress') aiStatus(label, m.p);
      else { SING.jobs.delete(m.id); if (m.type === 'done') { SING.ep = m.ep; j.resolve(m.out); } else j.reject(new Error(m.message)); }
    };
    w.onerror = e => { e.preventDefault(); for (const j of SING.jobs.values()) j.reject(new Error('load')); SING.jobs.clear(); SING.worker = null; };
    w.postMessage({ id, models: new URL('models/', location.href).href, ...msg });
  });
}
// 把一段一段（每句歌詞一段）的音符排成模型要的音素、長度、音高曲線
const SING_FPS = 44100 / 512;
function singF0Curve(notes, t0, nFrames, minus) {
  const f0 = new Float32Array(nFrames);
  let k = 0;
  for (let f = 0; f < nFrames; f++) {
    const t = t0 + f / SING_FPS;
    while (k < notes.length - 1 && t >= notes[k + 1].t - 0.03) k++;
    const n = notes[k], into = t - n.t;
    let m = n.midi + (minus || 0);
    // 長音加一點顫音
    if (n.dur > 0.45 && into > 0.25) m += 0.22 * Math.sin(2 * Math.PI * 5.6 * into) * Math.min(1, (into - 0.25) / 0.3);
    f0[f] = m;
  }
  // 音和音之間滑過去（不是一格一格跳）
  let y = f0[0];
  const a = 1 - Math.exp(-1 / (0.035 * SING_FPS));
  for (let f = 0; f < nFrames; f++) { y += (f0[f] - y) * a; f0[f] = 440 * 2 ** ((y - 69) / 12); }
  return f0;
}
async function singAi(notes, total, onStep) {
  const cfg = await singAiCfg();
  const lines = [];
  for (const n of notes) { const L = lines[lines.length - 1]; if (L && L.li === n.li) L.notes.push(n); else lines.push({ li: n.li, notes: [n] }); }
  const phrases = [], starts = [];
  for (const L of lines) {
    const py = await singPinyin(L.notes.map(n => n.ch));
    const pre = 0.35, t0 = L.notes[0].t - pre, end = L.notes[L.notes.length - 1].t + L.notes[L.notes.length - 1].dur, t1 = end + 0.25;
    const tok = [], times = [];   // 每個音素的開始時間
    tok.push('SP'); times.push(t0);
    tok.push('AP'); times.push(L.notes[0].t - 0.24);
    L.notes.forEach((n, i) => {
      const ph = cfg.dict[py[i]] || cfg.dict[py[i].replace(/r$/, '')] || ['a'];
      const vowel = ph[ph.length - 1], cons = ph.length > 1 ? ph[0] : null;
      if (cons) { const prevDur = i ? L.notes[i - 1].dur : 0.3; tok.push(cons); times.push(n.t - Math.min(0.075, prevDur * 0.4)); }
      tok.push(vowel); times.push(n.t);
    });
    tok.push('SP'); times.push(end);
    const fr = times.map(t => Math.round((t - t0) * SING_FPS)).concat([Math.round((t1 - t0) * SING_FPS)]);
    for (let i = 1; i < fr.length; i++) if (fr[i] <= fr[i - 1]) fr[i] = fr[i - 1] + 1;
    const durs = tok.map((_, i) => fr[i + 1] - fr[i]), nF = fr[fr.length - 1] - fr[0];
    phrases.push({ tokens: tok.map(p => cfg.idx[p] != null ? cfg.idx[p] : cfg.idx.SP), durs, f0: singF0Curve(L.notes, t0, nF) });
    starts.push(t0);
  }
  onStep && onStep('AI 歌手正在唱…');
  const outs = await singWorkerRun({ phrases, emb: new Float32Array(cfg.emb), speedup: SING.fast ? 200 : 100 }, 'AI 歌手正在唱…');
  aiStatus(null);
  const N = Math.ceil(total * 44100), y = new Float32Array(N);
  outs.forEach((w, i) => {
    const off = Math.round(starts[i] * 44100), fadeN = 400;
    for (let j = 0; j < w.length; j++) {
      const o = off + j;
      if (o < 0 || o >= N) continue;
      const e = Math.min(1, j / fadeN, (w.length - j) / fadeN);
      y[o] += w[j] * e;
    }
  });
  return y;
}

// ── 引擎二：念出來再調音 ──
async function singPiper() {
  if (SING.piper) return SING.piper;
  const voice = voiceFor('zh', 'f');
  if (!AV.tts) AV.tts = await import(PIPER_URL);
  AV.tts.TtsSession._instance = null;
  SING.piper = await AV.tts.TtsSession.create({
    voiceId: voice.id, wasmPaths: PIPER_PATHS,
    progress: p => { if (p && p.total) aiStatus('第一次使用，正在下載語音模型…（之後不用再下載）', p.loaded / p.total); }
  });
  return SING.piper;
}
// 念一個字，去掉前後的空白，找出母音（有音高的部分）和每個週期的位置
async function singSyllable(ch, male) {
  const key = ch + (male ? 'm' : 'f');
  if (SING.sylCache.has(key)) return SING.sylCache.get(key);
  const sess = await singPiper();
  const say = typeof toSimp === 'function' ? await toSimp(ch) : ch;
  let x = await decodeMono48k(await sess.predict(say + '。'));
  if (male) x = resampleLin(x, 48000, 48000 * 0.84);   // 拉長再當 48k 播：聲音變低沉（共鳴也跟著變低，比較像男生）
  const sr = 48000, hop = 240, win = 960, nF = Math.floor((x.length - win) / hop);
  let mx = 0;
  for (let i = 0; i < x.length; i++) mx = Math.max(mx, Math.abs(x[i]));
  const f0 = new Float32Array(Math.max(0, nF)), rms = new Float32Array(Math.max(0, nF));
  for (let f = 0; f < nF; f++) {
    const o = f * hop;
    let e = 0;
    for (let i = 0; i < win; i++) e += x[o + i] * x[o + i];
    rms[f] = Math.sqrt(e / win);
    if (rms[f] < mx * 0.04) continue;
    let best = 0, bl = 0;
    for (let lag = 60; lag <= 600; lag++) {
      let s = 0, a = 0, b = 0;
      for (let i = 0; i < win - lag; i += 2) { s += x[o + i] * x[o + i + lag]; a += x[o + i] * x[o + i]; b += x[o + i + lag] * x[o + i + lag]; }
      const r = s / Math.sqrt(a * b + 1e-9);
      if (r > best) { best = r; bl = lag; }
    }
    if (best > 0.55) f0[f] = sr / bl;
  }
  // 最長的一段有音高的區間就是母音
  let bs = -1, be = -1, cs = -1;
  for (let f = 0; f <= nF; f++) {
    const v = f < nF && f0[f] > 0;
    if (v && cs < 0) cs = f;
    if (!v && cs >= 0) { if (f - cs > be - bs) { bs = cs; be = f; } cs = -1; }
  }
  let start = 0;
  while (start < nF && rms[start] < mx * 0.03) start++;
  let res;
  if (bs < 0) res = { x, vs: start * hop, ve: x.length, marks: null, start: start * hop };
  else {
    const vs = bs * hop + win / 2 - hop, ve = (be - 1) * hop + win / 2;
    // 平滑後的波形找每個週期的峰
    const sm = new Float32Array(x.length);
    let y1 = 0;
    for (let i = 0; i < x.length; i++) { y1 += (x[i] - y1) * 0.25; sm[i] = y1; }
    const perAt = i => { const f = clamp(Math.round((i - win / 2) / hop), bs, be - 1); return sr / (f0[f] || f0[bs]); };
    const marks = [];
    let m = vs, P = perAt(vs), bi = vs;
    for (let i = vs; i < vs + P && i < x.length; i++) if (sm[i] > sm[bi]) bi = i;
    m = bi;
    while (m < ve) {
      marks.push(m);
      P = perAt(m);
      const a = Math.round(m + 0.8 * P), b = Math.min(x.length - 1, Math.round(m + 1.25 * P));
      let best = a;
      for (let i = a; i <= b; i++) if (sm[i] > sm[best]) best = i;
      m = best > m ? best : Math.round(m + P);
    }
    let e = 0, c = 0;
    for (let i = vs; i < ve; i++) { e += x[i] * x[i]; c++; }
    res = { x, vs, ve, marks, start: Math.max(start * hop, vs - Math.round(0.16 * sr)), level: Math.sqrt(e / Math.max(1, c)) };
  }
  SING.sylCache.set(key, res);
  return res;
}
// 一個音：子音照原本長度放在拍子前面，母音的音高改成旋律的音、長度拉到音符的長度
function singPsola(syl, note, prevMidi) {
  const sr = 48000, { x, vs, ve, marks } = syl;
  const cons = x.subarray(syl.start, vs), Lo = Math.max(Math.round(note.dur * sr * 0.97), 400), rel = Math.round(0.05 * sr);
  const y = new Float32Array(cons.length + Lo + rel);
  y.set(cons, 0);
  if (!marks || marks.length < 3) { const v = x.subarray(vs, Math.min(ve, vs + Lo)); y.set(v, cons.length); return { y, lead: cons.length / sr }; }
  const Li = ve - vs, head = Math.min(Math.round(0.06 * sr), Li * 0.3), tail = Math.min(Math.round(0.08 * sr), Li * 0.3);
  const mapIn = o => {
    if (Lo <= head + tail) return vs + o * Li / Lo;
    if (o < head) return vs + o;
    if (o > Lo - tail) return ve - (Lo - o);
    return vs + head + (o - head) * (Li - head - tail) / (Lo - head - tail);
  };
  let o = 0, k = 0;
  const off = cons.length;
  while (o < Lo + rel * 0.5) {
    const tt = o / sr;
    let midi = note.midi;
    if (prevMidi != null && tt < 0.06) midi = prevMidi + (note.midi - prevMidi) * (tt / 0.06);
    if (note.dur > 0.45 && tt > 0.25) midi += 0.22 * Math.sin(2 * Math.PI * 5.6 * tt) * Math.min(1, (tt - 0.25) / 0.3);
    const Po = sr / (440 * 2 ** ((midi - 69) / 12));
    const pin = mapIn(Math.min(o, Lo));
    while (k < marks.length - 1 && Math.abs(marks[k + 1] - pin) <= Math.abs(marks[k] - pin)) k++;
    while (k > 0 && Math.abs(marks[k - 1] - pin) < Math.abs(marks[k] - pin)) k--;
    const m = marks[k], Pa = Math.max(40, Math.round(k < marks.length - 1 ? marks[k + 1] - m : m - marks[k - 1])), gain = Math.min(1.6, Po / Pa);
    const env = o > Lo ? Math.max(0, 1 - (o - Lo) / (rel * 0.5)) : 1;
    for (let i = -Pa; i < Pa; i++) {
      const si = m + i, di = off + Math.round(o) + i;
      if (si < 0 || si >= x.length || di < 0 || di >= y.length) continue;
      y[di] += x[si] * (0.5 + 0.5 * Math.cos(Math.PI * i / Pa)) * gain * env;
    }
    o += Po;
  }
  return { y, lead: cons.length / sr };
}
async function singTts(notes, total, onStep, male) {
  const N = Math.ceil(total * 44100), out = new Float32Array(N);
  const uniq = [...new Set(notes.map(n => n.ch))];
  for (let i = 0; i < uniq.length; i++) { aiStatus('調音歌手正在念歌詞… ' + (i + 1) + ' / ' + uniq.length, i / uniq.length); await singSyllable(uniq[i], male); }
  aiStatus('調音歌手正在把每個字調成旋律…', 1);
  const lvls = uniq.map(c => SING.sylCache.get(c + (male ? 'm' : 'f')).level || 0).filter(v => v > 0), ref = lvls.length ? lvls.reduce((a, b) => a + b, 0) / lvls.length : 0.1;
  let prev = null, prevEnd = -1;
  for (const n of notes) {
    const syl = SING.sylCache.get(n.ch + (male ? 'm' : 'f'));
    const r = singPsola(syl, { ...n, midi: n.midi - (male ? 12 : 0) }, n.t - prevEnd < 0.08 ? prev : null);
    const sc = syl.level ? clamp(ref / syl.level, 0.5, 2) : 1;
    const y = resampleLin(r.y, 48000, 44100), off = Math.round((n.t - r.lead) * 44100);
    for (let j = 0; j < y.length; j++) { const o = off + j; if (o >= 0 && o < N) out[o] += y[j] * sc; }
    prev = n.midi - (male ? 12 : 0); prevEnd = n.t + n.dur;
  }
  aiStatus(null);
  return out;
}
// 給 songRender 用的演唱函式
function singFor(singer, male) {
  if (singer === 'ai') return (notes, total, onStep) => singAi(notes, total, onStep);
  if (singer === 'tts') return (notes, total, onStep) => singTts(notes, total, onStep, male);
  return null;
}

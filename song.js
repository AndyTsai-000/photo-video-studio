// AI 作曲：用一句話描述或挑風格、情緒，瀏覽器自動編曲（和弦、旋律、低音、鼓組），再用合成樂器演奏、混音成一首配樂。
// 不用下載模型，每一首都是新寫的原創曲，可以直接放進手動剪輯或智能剪輯。
const SONG_SR = 44100;
const SONG = {
  desc: '', style: 'pop', mood: 'auto', len: '30', tempo: 'auto', lead: 'auto', end: 'end', title: '',
  drums: true, bass: true, melody: true, vocal: false, singer: 'none', lyricText: '', male: false, writing: false,
  list: [], busy: false, step: '', playing: null, back: null, engine: '', note: '', picked: '', page: 'mv'
};

// ── 風格：速度範圍、音階、和弦進行、各聲部用的樂器與節奏 ──
const SONG_STYLES = {
  pop: { name: '流行輕快', desc: '鋼琴、明亮旋律、乾淨鼓組', bpm: [100, 116], scale: 'maj', prog: [[0, 4, 5, 3], [5, 3, 0, 4], [0, 5, 3, 4]], comp: 'pop', chord: 'piano', bass: 'finger', bassPat: 'pop', lead: 'pluck', lead2: 'bell', rhythm: 'mid', drum: 'pop', pad: 'pad', verb: 0.22, delay: true, col: ['#ff6f91', '#ffb36b'] },
  lofi: { name: 'Lo-fi 放鬆', desc: '慵懶電鋼琴、黑膠沙沙聲', bpm: [72, 84], scale: 'maj', seventh: true, prog: [[1, 4, 0, 5], [3, 2, 1, 4], [0, 5, 1, 4]], comp: 'lofi', chord: 'ep', bass: 'sub', bassPat: 'lofi', lead: 'ep', rhythm: 'mid', drum: 'lofi', swing: [16, 0.6], crackle: true, lp: 5000, pad: 'pad', verb: 0.25, col: ['#7a6cff', '#e6a0c4'] },
  cinema: { name: '電影史詩', desc: '弦樂、大鼓、氣勢磅礡', bpm: [84, 96], scale: 'min', prog: [[0, 5, 2, 6], [0, 3, 5, 4], [5, 3, 0, 4]], comp: 'cinema', chord: 'strings', bass: 'sub', bassPat: 'cinema', lead: 'strings', lead2: 'horn', rhythm: 'slow', drum: 'epic', pad: 'strings', choir: true, verb: 0.42, col: ['#1f2a44', '#d4a24c'] },
  edm: { name: '電子舞曲', desc: '四拍大鼓、厚實合成器', bpm: [122, 128], scale: 'min', prog: [[5, 3, 0, 4], [0, 5, 2, 6], [0, 6, 5, 4]], comp: 'edm', chord: 'supersaw', bass: 'synth', bassPat: 'offbeat', lead: 'saw', lead2: 'pluck', rhythm: 'busy', drum: 'edm', arp: 'edm', side: true, pad: 'pad', verb: 0.25, delay: true, col: ['#00d4ff', '#b14cff'] },
  acoustic: { name: '木吉他溫暖', desc: '民謠吉他刷弦、口哨', bpm: [88, 102], scale: 'maj', prog: [[0, 4, 5, 3], [0, 3, 0, 4], [3, 0, 4, 5]], comp: 'strum', chord: 'guitar', bass: 'finger', bassPat: 'folk', lead: 'whistle', lead2: 'bell', rhythm: 'mid', drum: 'folk', pad: 'pad', verb: 0.2, col: ['#e0a05a', '#7bbf8a'] },
  piano: { name: '鋼琴抒情', desc: '鋼琴琶音、弦樂鋪底', bpm: [64, 78], scale: 'maj', prog: [[0, 4, 5, 3], [3, 4, 2, 5], [0, 2, 3, 4]], comp: 'arp', chord: 'piano', bass: 'none', bassPat: 'none', lead: 'piano', rhythm: 'slow', drum: 'none', pad: 'strings', verb: 0.34, col: ['#2c3e66', '#a8c8ff'] },
  corporate: { name: '企業簡報', desc: '積極向上、乾淨的節奏', bpm: [108, 120], scale: 'maj', prog: [[0, 4, 5, 3], [3, 0, 4, 5], [5, 3, 0, 4]], comp: 'quarter', chord: 'piano', bass: 'synth', bassPat: 'eighth', lead: 'bell', lead2: 'pluck', rhythm: 'mid', drum: 'corp', arp: 'pluck8', pad: 'pad', verb: 0.22, delay: true, col: ['#2f80ed', '#56ccf2'] },
  hiphop: { name: '嘻哈節奏', desc: 'Boom bap 鼓組、808 低音', bpm: [84, 94], scale: 'min', seventh: true, prog: [[0, 5, 3, 4], [0, 3, 0, 6], [0, 6, 5, 6]], comp: 'stab', chord: 'ep', bass: '808', bassPat: 'hiphop', lead: 'bell', rhythm: 'mid', drum: 'boom', swing: [16, 0.57], pad: 'pad', verb: 0.18, col: ['#222222', '#f2c94c'] },
  jazz: { name: '爵士咖啡廳', desc: '鋼琴、低音提琴、鼓刷', bpm: [112, 132], scale: 'maj', seventh: true, prog: [[1, 4, 0, 5], [0, 5, 1, 4], [2, 5, 1, 4]], comp: 'jazz', chord: 'piano', bass: 'upright', bassPat: 'walk', lead: 'vibes', rhythm: 'busy', drum: 'jazz', swing: [8, 0.64], pad: 'none', verb: 0.24, col: ['#5b3a29', '#e6b980'] },
  chinese: { name: '中國風', desc: '古箏、笛子、五聲音階', bpm: [72, 88], scale: 'maj', mscale: 'penta', prog: [[5, 3, 4, 0], [0, 5, 3, 4], [3, 4, 2, 5]], comp: 'zheng', chord: 'pad', bass: 'sub', bassPat: 'cinema', lead: 'dizi', rhythm: 'slow', drum: 'soft', arp: 'zheng', pad: 'strings', verb: 0.38, delay: true, col: ['#9b2335', '#e8c37a'] },
  kids: { name: '可愛童趣', desc: '木琴、烏克麗麗、拍手', bpm: [118, 132], scale: 'maj', mscale: 'penta', prog: [[0, 3, 4, 0], [0, 5, 3, 4], [3, 4, 0, 0]], comp: 'strum', chord: 'uke', bass: 'marimba', bassPat: 'bounce', lead: 'marimba', lead2: 'bell', rhythm: 'busy', drum: 'kids', pad: 'none', verb: 0.16, col: ['#ffd166', '#06d6a0'] },
  rock: { name: '搖滾熱血', desc: '破音電吉他、強力鼓組', bpm: [124, 140], scale: 'min', prog: [[0, 5, 6, 0], [0, 6, 5, 6], [5, 6, 0, 0]], comp: 'power', chord: 'dist', bass: 'pick', bassPat: 'eighth', lead: 'distlead', rhythm: 'mid', drum: 'rock', pad: 'none', verb: 0.16, col: ['#c0392b', '#2c2c2c'] }
};
const SONG_MOODS = [['auto', '跟著風格'], ['happy', '開心'], ['warm', '溫暖'], ['chill', '放鬆'], ['touch', '感動'], ['epic', '熱血'], ['mystery', '神秘'], ['sad', '悲傷']];
const SONG_LEADS = [['auto', '自動'], ['piano', '鋼琴'], ['guitar', '吉他'], ['bell', '鐘琴'], ['flute', '長笛'], ['strings', '弦樂'], ['saw', '合成器'], ['whistle', '口哨']];
const SONG_INSPIRE = ['週末露營 Vlog，輕快木吉他', '產品開箱，有科技感和節奏', '婚禮回顧，溫柔鋼琴很感動', '深夜讀書，Lo-fi 放鬆', '旅行出發，熱血搖滾', '古裝武俠，大氣中國風', '寵物日常，可愛童趣', '電影預告，史詩磅礡'];
const SONG_MAJ = [0, 2, 4, 5, 7, 9, 11], SONG_MIN = [0, 2, 3, 5, 7, 8, 10];
const SONG_MIN_PROG = [[0, 5, 2, 6], [0, 3, 6, 2], [0, 5, 3, 4], [5, 6, 0, 0]];
const SONG_MAJ_PROG = [[0, 4, 5, 3], [0, 5, 3, 4], [3, 4, 0, 5]];
const SONG_TITLES = {
  happy: ['晴天出發', '彩色泡泡', '週末快樂', '陽光小日子', '跳躍的心', '微笑練習'],
  warm: ['午後暖陽', '回家的路', '咖啡香', '慢慢靠近', '小小幸福', '窗邊的光'],
  chill: ['慢慢來', '微風午睡', '雲朵漂流', '安靜的夜', '發呆時光', '海邊散步'],
  touch: ['寫給你的信', '星光願望', '想念的季節', '最好的時光', '溫柔以待', '一直在'],
  epic: ['破曉', '啟程', '無畏前行', '巔峰之上', '燃燒的心', '勝利之歌'],
  mystery: ['迷霧之境', '月影', '深夜祕密', '失落之城', '暗夜追蹤', '時光迷宮'],
  sad: ['雨季', '落葉', '遠方的你', '告別之後', '空蕩的房間', '最後一封信'],
  chinese: ['青花', '長安月', '竹林聽雨', '煙雨江南', '劍舞', '山水之間']
};

// ── 小工具 ──
function songRng(seed) {
  let a = seed >>> 0 || 1;
  return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const songMtof = m => 440 * 2 ** ((m - 69) / 12);
const songPick = (rnd, arr) => arr[Math.floor(rnd() * arr.length) % arr.length];
// 在 JS 裡做濾波（合成鼓聲用）
function songBq(x, type, f, q = 0.707) {
  const w = 2 * Math.PI * f / SONG_SR, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q), a0 = 1 + al, a1 = -2 * c, a2 = 1 - al;
  let b0, b1, b2;
  if (type === 'lp') { b0 = (1 - c) / 2; b1 = 1 - c; b2 = b0; } else if (type === 'hp') { b0 = (1 + c) / 2; b1 = -(1 + c); b2 = b0; } else { b0 = al; b1 = 0; b2 = -al; }
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) { const v = (b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v; }
  return y;
}

// ── 鼓組：每種聲音先算成一小段波形 ──
function songDrumKit(rnd, style) {
  const N = s => new Float32Array(Math.ceil(s * SONG_SR));
  const noise = s => { const a = N(s); for (let i = 0; i < a.length; i++) a[i] = rnd() * 2 - 1; return a; };
  const tone = (len, f0, f1, tauF, tauA, amp = 1) => {
    const a = N(len); let ph = 0;
    for (let i = 0; i < a.length; i++) { const t = i / SONG_SR, f = f1 + (f0 - f1) * Math.exp(-t / tauF); ph += 2 * Math.PI * f / SONG_SR; a[i] = Math.sin(ph) * Math.exp(-t / tauA) * Math.min(1, t / 0.0015) * amp; }
    return a;
  };
  const add = (a, b, g, envTau, attack = 0) => { for (let i = 0; i < a.length && i < b.length; i++) { const t = i / SONG_SR; a[i] += b[i] * g * Math.exp(-t / envTau) * (attack ? Math.min(1, t / attack) : 1); } return a; };
  const k = {};
  const soft = style === 'lofi' || style === 'boom' || style === 'jazz';
  k.kick = tone(0.55, soft ? 115 : 160, style === 'edm' ? 46 : 50, 0.032, style === 'edm' ? 0.3 : 0.24);
  add(k.kick, songBq(noise(0.02), 'hp', 2500), soft ? 0.15 : 0.35, 0.004);
  for (let i = 0; i < k.kick.length; i++) k.kick[i] = Math.tanh(k.kick[i] * 1.6) * 0.9;
  k.snare = tone(0.32, 260, 180, 0.015, 0.07, 0.55);
  add(k.snare, songBq(songBq(noise(0.32), 'hp', 1100), 'lp', soft ? 6000 : 9000), 0.75, soft ? 0.075 : 0.1);
  k.clap = N(0.4);
  { const nz = songBq(noise(0.4), 'bp', 1250, 1.1);
    for (let i = 0; i < k.clap.length; i++) { const t = i / SONG_SR; let e = 0; for (const o of [0, 0.011, 0.023]) if (t >= o) e = Math.max(e, Math.exp(-(t - o) / 0.006)); if (t >= 0.03) e = Math.max(e, 0.75 * Math.exp(-(t - 0.03) / 0.12)); k.clap[i] = nz[i] * e * 2.2; } }
  k.hat = add(N(0.09), songBq(noise(0.09), 'hp', 7200), 0.55, 0.016);
  k.ohat = add(N(0.45), songBq(noise(0.45), 'hp', 6500), 0.45, 0.13);
  k.shaker = add(N(0.12), songBq(noise(0.12), 'bp', 6200, 0.9), 0.9, 0.035, 0.012);
  k.ride = add(N(1.2), songBq(noise(1.2), 'hp', 5200), 0.18, 0.45);
  { let p1 = 0, p2 = 0, p3 = 0; for (let i = 0; i < k.ride.length; i++) { const t = i / SONG_SR; p1 += 2 * Math.PI * 3150 / SONG_SR; p2 += 2 * Math.PI * 4270 / SONG_SR; p3 += 2 * Math.PI * 5380 / SONG_SR; k.ride[i] += (Math.sign(Math.sin(p1)) + Math.sign(Math.sin(p2)) * 0.8 + Math.sign(Math.sin(p3)) * 0.6) * 0.03 * Math.exp(-t / 0.6); } }
  k.ride = songBq(k.ride, 'hp', 3000);
  k.crash = add(N(2.4), songBq(noise(2.4), 'hp', 3800), 0.5, 0.85, 0.002);
  k.tomL = add(tone(0.6, 130, 88, 0.06, 0.26, 0.9), songBq(noise(0.6), 'lp', 900), 0.2, 0.04);
  k.tomH = add(tone(0.5, 190, 135, 0.05, 0.2, 0.85), songBq(noise(0.5), 'lp', 1400), 0.2, 0.035);
  k.taiko = add(tone(1.2, 92, 58, 0.09, 0.5, 1), songBq(noise(1.2), 'lp', 500), 0.8, 0.05);
  k.rim = add(tone(0.08, 1700, 1700, 1, 0.012, 0.4), songBq(noise(0.08), 'bp', 2400, 2), 0.6, 0.01);
  k.brush = add(N(0.3), songBq(noise(0.3), 'bp', 3800, 0.7), 0.35, 0.09, 0.02);
  k.snap = add(N(0.15), songBq(noise(0.15), 'bp', 2600, 1.6), 1.6, 0.03);
  return k;
}

// ── 合成樂器 ──
// 會自然消失的樂器（鋼琴、鐘琴、撥弦、低音…）每個音高先算好一段波形重複使用，演奏時只要播放，速度快很多；
// 持續的樂器（弦樂、鋪底、合唱…）用振盪器，濾波放在整個聲部上，不每個音各放一個。
function songInstruments(X) {
  const c = X.ctx, SR = SONG_SR;
  const osc = (type, f, t, end, dest, det = 0) => {
    const o = c.createOscillator();
    o.type = type; o.frequency.value = f; o.detune.value = det;
    o.connect(dest); o.start(t); o.stop(end);
    return o;
  };
  const gain = (dest, v = 0) => { const g = c.createGain(); g.gain.value = v; g.connect(dest); return g; };
  const hold = (g, t, dur, peak, a, r) => {
    const G = g.gain; G.setValueAtTime(0, t); G.linearRampToValueAtTime(peak, t + a);
    G.setValueAtTime(peak, t + Math.max(a, dur)); G.setTargetAtTime(0, t + Math.max(a, dur), r / 3);
    return t + Math.max(a, dur) + r * 2.2;
  };
  const vib = det => { X.vib.connect(det); };
  const side = (out, k) => (out && out[k]) || out;
  // 算好的音色波形：kind + 音高 → AudioBuffer
  const cache = X.smp;
  const render = (kind, m) => {
    const f = songMtof(m), P = SONG_SAMPLES[kind], len = Math.ceil(Math.min(P.len, P.lenFn ? P.lenFn(m) : P.len) * SR), y = new Float32Array(len);
    P.make(y, f, m, X.rnd);
    // 開頭 2ms 淡入，避免爆音
    for (let i = 0; i < 90 && i < len; i++) y[i] *= i / 90;
    for (let i = Math.max(0, len - 400); i < len; i++) y[i] *= (len - i) / 400;
    const b = c.createBuffer(1, len, SR); b.copyToChannel(y, 0);
    return b;
  };
  const sampled = (kind, level) => (t, m, dur, v, out) => {
    const key = kind + m, buf = cache[key] || (cache[key] = render(kind, m));
    const s = c.createBufferSource(); s.buffer = buf;
    const g = gain(out); g.gain.setValueAtTime(level * v, t); g.gain.setTargetAtTime(0, t + Math.max(dur, 0.03), SONG_SAMPLES[kind].damp || 0.08);
    s.connect(g); s.start(t); s.stop(Math.min(t + buf.duration, t + Math.max(dur, 0.03) + (SONG_SAMPLES[kind].damp || 0.08) * 6));
  };
  const I = {};
  for (const k in SONG_SAMPLES) I[k] = sampled(k, SONG_SAMPLES[k].level);
  I.pad = (t, m, dur, v, out) => {
    const f = songMtof(m), gL = gain(side(out, 'L')), gR = gain(side(out, 'R'));
    const end = Math.max(hold(gL, t, dur, 0.1 * v, 0.6, 1.1), hold(gR, t, dur, 0.1 * v, 0.6, 1.1));
    osc('sawtooth', f, t, end, gL, -9); osc('sawtooth', f, t, end, gR, 9); osc('triangle', f, t, end, gL);
  };
  const strings = (attack, rel, level) => (t, m, dur, v, out) => {
    const f = songMtof(m), gL = gain(side(out, 'L')), gR = gain(side(out, 'R'));
    const end = Math.max(hold(gL, t, dur, level * v, attack, rel), hold(gR, t, dur, level * v, attack, rel));
    vib(osc('sawtooth', f, t, end, gL, -7).detune); vib(osc('sawtooth', f, t, end, gR, 7).detune);
  };
  I.strings = strings(0.26, 0.6, 0.22);
  I.stac = strings(0.015, 0.12, 0.2);
  I.horn = (t, m, dur, v, out) => {
    const f = songMtof(m), g = gain(out), lp = c.createBiquadFilter(), end = hold(g, t, dur, 0.16 * v, 0.09, 0.3);
    lp.type = 'lowpass'; lp.frequency.value = Math.min(3500, f * 3.5); lp.Q.value = 1; lp.connect(g);
    vib(osc('sawtooth', f, t, end, lp).detune); osc('sawtooth', f, t, end, lp, 5);
  };
  I.supersaw = (t, m, dur, v, out) => {
    const f = songMtof(m), gL = gain(side(out, 'L')), gR = gain(side(out, 'R'));
    const end = Math.max(hold(gL, t, dur, 0.12 * v, 0.008, 0.22), hold(gR, t, dur, 0.12 * v, 0.008, 0.22));
    osc('sawtooth', f, t, end, gL, -14); osc('sawtooth', f, t, end, gR, 14); osc('sawtooth', f, t, end, gL, 5); osc('sawtooth', f, t, end, gR, -5);
  };
  I.saw = (t, m, dur, v, out) => {
    const f = songMtof(m), g = gain(out), end = hold(g, t, dur, 0.22 * v, 0.006, 0.12);
    vib(osc('sawtooth', f, t, end, g).detune); vib(osc('sawtooth', f, t, end, g, 9).detune);
  };
  I.whistle = (t, m, dur, v, out) => {
    const f = songMtof(m), g = gain(out), end = hold(g, t, dur, 0.26 * v, 0.045, 0.09);
    const o = osc('sine', f, t, end, g); vib(o.detune); vib(o.detune);
    o.detune.setValueAtTime(-40, t); o.detune.linearRampToValueAtTime(0, t + 0.05);
  };
  const flute = slide => (t, m, dur, v, out) => {
    const f = songMtof(m), g = gain(out), end = hold(g, t, dur, 0.24 * v, 0.07, 0.12);
    const o = osc('triangle', f, t, end, g); vib(o.detune);
    vib(osc('sine', f * 2, t, end, gain(g, 0.12)).detune);
    if (slide) { o.detune.setValueAtTime(-90, t); o.detune.linearRampToValueAtTime(0, t + 0.09); }
    if (X.breath) { const n = c.createBufferSource(); n.buffer = X.noise; n.loop = true; const bg = gain(X.breath); hold(bg, t, dur, 0.5 * v, 0.03, 0.1); n.connect(bg); n.start(t, X.rnd() * 1.5); n.stop(end); }
  };
  I.flute = flute(false);
  I.dizi = flute(true);
  I.choir = (t, m, dur, v, out) => {
    const f = songMtof(m), g = gain(out), end = hold(g, t, dur, 0.5 * v, 0.4, 0.8);
    vib(osc('sawtooth', f, t, end, g, -10).detune); vib(osc('sawtooth', f, t, end, g, 10).detune);
  };
  // 撥弦：Karplus-Strong 撥弦法
  const ks = (kind, m) => {
    const key = 'ks' + kind + m;
    if (cache[key]) return cache[key];
    const P = { guitar: [2.6, 0.55, 0.9965], uke: [1.3, 0.75, 0.993], zheng: [3.2, 0.85, 0.998] }[kind];
    const f = songMtof(m), n = Math.ceil(P[0] * SR), y = new Float32Array(n), per = SR / f - 0.5, D = Math.max(2, Math.floor(per)), fr = per - D;
    let lp = 0;
    for (let i = 0; i < D + 2; i++) { lp += (X.rnd() * 2 - 1 - lp) * P[1]; y[i] = lp; }
    for (let i = D + 2; i < n; i++) {
      const a = (y[i - D] + y[i - D - 1]) * 0.5, b = (y[i - D - 1] + y[i - D - 2]) * 0.5;
      y[i] = P[2] * (a * (1 - fr) + b * fr);
    }
    const buf = c.createBuffer(1, n, SR); buf.copyToChannel(y, 0);
    return (cache[key] = buf);
  };
  const plucked = (kind, level) => (t, m, dur, v, out) => {
    const s = c.createBufferSource(); s.buffer = ks(kind, m);
    const g = gain(out); g.gain.setValueAtTime(level * v, t); g.gain.setTargetAtTime(0, t + Math.max(dur, 0.05), 0.07);
    s.connect(g); s.start(t); s.stop(Math.min(t + s.buffer.duration, t + dur + 0.5));
  };
  I.guitar = plucked('guitar', 0.75);
  I.uke = plucked('uke', 0.7);
  I.zheng = plucked('zheng', 0.85);
  I.dist = (t, m, dur, v, out) => {
    const f = songMtof(m), g = gain(dur < 0.2 ? X.distMute : X.dist), end = hold(g, t, dur, 0.22 * v, 0.004, 0.07);
    osc('sawtooth', f, t, end, g); osc('sawtooth', f, t, end, g, 6);
  };
  I.distlead = (t, m, dur, v, out) => {
    const f = songMtof(m), g = gain(X.dist2), end = hold(g, t, dur, 0.18 * v, 0.004, 0.12);
    const o = osc('sawtooth', f, t, end, g); vib(o.detune); vib(o.detune); osc('square', f, t, end, gain(g, 0.5), -5);
  };
  I.sub = (t, m, dur, v, out) => {
    const f = songMtof(m), g = gain(out), end = hold(g, t, dur, 0.42 * v, 0.012, 0.12);
    osc('sine', f, t, end, g); osc('sine', f * 2, t, end, gain(g, 0.12));
  };
  I['808'] = (t, m, dur, v, out) => I.b808(t, m, dur, v, X.sat);
  return I;
}
// 算好的音色：make(y, 頻率, 音高, rnd) 把波形寫進 y
const SONG_SAMPLES = (() => {
  const TAU = 2 * Math.PI, SR = 44100;
  // 加法合成：parts = [[倍頻, 音量, 衰減秒數], …]，可加一點不和諧與兩條弦的拍頻
  const additive = (parts, opts = {}) => (y, f, m) => {
    const n = y.length, nyq = SR / 2 - 500;
    for (const [r, a, tau] of parts) {
      const ff = f * r * (opts.inh ? Math.sqrt(1 + opts.inh * r * r) : 1);
      if (ff >= nyq) continue;
      const tt = typeof tau === 'function' ? tau(m) : tau, dec = Math.exp(-1 / (tt * SR));
      const dets = opts.chorus ? [1 - opts.chorus, 1 + opts.chorus] : [1], amp = a / dets.length;
      for (const d of dets) {
        const w = TAU * ff * d / SR; let e = amp, ph = Math.random() * 0;
        const cw = Math.cos(w), sw = Math.sin(w); let s0 = 0, c0 = 1;   // 用旋轉算正弦，比 Math.sin 快
        for (let i = 0; i < n; i++) { y[i] += s0 * e; const s1 = s0 * cw + c0 * sw; c0 = c0 * cw - s0 * sw; s0 = s1; e *= dec; if (e < 1e-5) break; }
        void ph;
      }
    }
    if (opts.trem) for (let i = 0; i < n; i++) y[i] *= 1 - opts.trem * (0.5 + 0.5 * Math.sin(TAU * 4.6 * i / SR));
  };
  const pianoTau = m => Math.min(3.4, Math.max(0.35, 1.7 * 2 ** (-(m - 60) / 20)));
  const piano = (y, f, m) => {
    const T = pianoTau(m), amps = [1, 0.55, 0.32, 0.2, 0.12, 0.07, 0.045, 0.025, 0.015, 0.01];
    additive(amps.map((a, i) => [i + 1, a * 0.5, T / (1 + i * 0.45)]), { inh: 0.0003, chorus: 0.0009 })(y, f, m);
    // 敲擊瞬間的一點雜音
    for (let i = 0; i < 400 && i < y.length; i++) y[i] += (Math.random() * 2 - 1) * 0.04 * (1 - i / 400);
  };
  const ep = (y, f) => {
    const n = y.length, w = TAU * f / SR;
    for (let i = 0; i < n; i++) {
      const t = i / SR, I = 1.5 * Math.exp(-t / 0.3) + 0.25, env = Math.exp(-t / 1.9);
      y[i] = Math.sin(w * i + I * Math.sin(w * i)) * env * 0.5 + Math.sin(4 * w * i) * 0.07 * Math.exp(-t / 0.12);
    }
  };
  // 帶限鋸齒波，高頻衰減得比較快（像濾波器慢慢關起來）
  const pluckSaw = (tau, bright) => (y, f) => {
    const H = Math.min(40, Math.floor((SR / 2 - 800) / f)), parts = [];
    for (let h = 1; h <= H; h++) parts.push([h, 0.42 / h, tau / (1 + (h - 1) * bright)]);
    additive(parts)(y, f);
  };
  const S = {
    piano: { make: piano, len: 5, lenFn: m => pianoTau(m) * 4.5 + 0.3, level: 0.85, damp: 0.12 },
    ep: { make: ep, len: 4, level: 1, damp: 0.14 },
    bell: { make: additive([[1, 0.42, 0.9], [2, 0.12, 0.45], [3, 0.05, 0.27], [4.2, 0.03, 0.13]]), len: 4, level: 1, damp: 0.15 },
    marimba: { make: additive([[1, 0.55, 0.32], [4, 0.14, 0.08], [9.9, 0.04, 0.02]]), len: 1.6, level: 1, damp: 0.1 },
    vibes: { make: additive([[1, 0.45, 1.4], [4, 0.1, 0.42], [10, 0.02, 0.11]], { trem: 0.35 }), len: 5, level: 1, damp: 0.2 },
    pluck: { make: pluckSaw(0.38, 0.35), len: 2.2, level: 1.1, damp: 0.06 },
    finger: { make: pluckSaw(1.1, 0.6), len: 3.6, level: 1.2, damp: 0.06 },
    synth: { make: pluckSaw(1.6, 0.25), len: 3.6, level: 0.7, damp: 0.05 },
    upright: { make: additive([[1, 0.6, 0.75], [2, 0.12, 0.4], [3, 0.05, 0.12], [4, 0.04, 0.04]]), len: 3, level: 0.75, damp: 0.07 },
    pick: { make: pluckSaw(1.4, 0.4), len: 3.6, level: 0.9, damp: 0.04 },
    b808: {
      make: (y, f) => { let ph = 0; for (let i = 0; i < y.length; i++) { const t = i / SR, ff = f * (1 + 1.2 * Math.exp(-t / 0.012)); ph += TAU * ff / SR; y[i] = Math.sin(ph) * Math.exp(-t / 0.9) * 0.6; } },
      len: 3.6, level: 1, damp: 0.08
    }
  };
  return S;
})();

// ── 歌詞 → 旋律：一個字一個音，句尾拉長並留換氣，同樣字數的句子用同樣節奏（好記、好唱） ──
// 會唱的字：中文字（標點、空白、英文字母都不唱）
function songSyl(text) { return [...String(text || '')].filter(ch => /[㐀-鿿豈-﫿]/.test(ch)); }
// 把使用者或 AI 寫的歌詞整理成段落：[主歌] / [副歌] 標記，沒有標記就前半主歌、後半副歌
function songParseLyrics(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text || '').split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const tag = /^[\[【(（]?\s*(主歌|副歌|verse|chorus|間奏|橋段|bridge)\s*\d*\s*[\]】)）]?\s*[:：]?$/i.exec(line);
    if (tag) { cur = { kind: /副歌|chorus/i.test(tag[1]) ? 'chorus' : 'verse', lines: [] }; out.push(cur); continue; }
    // 太長的句子在逗號處拆開，每句最多 12 個字
    const parts = line.split(/[，,、。！？!?；;]/).map(s => s.trim()).filter(s => songSyl(s).length);
    let buf = '';
    const push = s => { if (!cur) { cur = { kind: 'verse', lines: [] }; out.push(cur); } cur.lines.push(s); };
    for (const s of parts) {
      if (buf && songSyl(buf + s).length > 12) { push(buf); buf = s; } else buf = buf ? buf + '，' + s : s;
    }
    if (buf) {
      const syl = songSyl(buf);
      if (syl.length > 14) { let i = 0; while (i < syl.length) { push(syl.slice(i, i + 12).join('')); i += 12; } } else push(buf);
    }
  }
  if (out.length === 1 && out[0].lines.length >= 4 && !/[\[【]/.test(text)) {
    const ls = out[0].lines, half = Math.ceil(ls.length / 2);
    return [{ kind: 'verse', lines: ls.slice(0, half) }, { kind: 'chorus', lines: ls.slice(half) }];
  }
  return out.filter(s => s.lines.length);
}
function songLyricMelody(rnd, sec, chords, ML, firstPrev, memo) {
  const L = ML.length, chorus = sec.kind === 'chorus';
  const center = Math.round(L * (chorus ? 0.85 : 0.45)), lo = center - 4, hi = center + 5;
  const semOf = s => ML[((s % L) + L) % L] + 12 * Math.floor(s / L);
  const isCT = (s, ch) => ch.some(x => (((x - semOf(s)) % 12) + 12) % 12 === 0);
  const nearCT = (s, ch, bias) => {
    let best = s, bc = 1e9;
    for (let d = -4; d <= 4; d++) { const c = s + d; if (c < lo || c > hi || !isCT(c, ch)) continue; const cost = Math.abs(d) + Math.abs(c - bias) * 0.45 + rnd() * 0.6; if (cost < bc) { bc = cost; best = c; } }
    return best;
  };
  const notes = [];
  let cur = firstPrev != null ? clamp(firstPrev, lo, hi) : center, bar0 = 0;
  sec.lines.forEach((line, li) => {
    const n = line.n, S = line.bars * 16, key = n + ':' + line.bars;
    // 節奏：同樣字數用同一個節奏
    let rh = memo.rh[key];
    if (!rh) {
      const gap = 2;
      let u = [4, 3, 2, 1].find(u2 => (n - 1) * u2 + 4 + gap <= S) || 1;
      const start = (n - 1) * u + 6 + gap <= S && rnd() < 0.5 ? 2 : 0;
      const d = new Array(Math.max(0, n - 1)).fill(u);
      if (u >= 2 && u % 2 === 0) for (let j = 0; j + 1 < d.length; j += 2) if (rnd() < 0.35) { d[j] = u + u / 2; d[j + 1] = u / 2; }
      const used = start + d.reduce((a, b) => a + b, 0), last = Math.max(2, Math.min(S - used - gap, 12));
      rh = { start, d: d.concat([last]) };
      memo.rh[key] = rh;
    }
    // 音高：同樣字數的句子沿用第一次的旋律輪廓（換和弦就整體平移），否則照弧形輪廓走
    const steps = [], prevShape = memo.shape[key + (chorus ? 'c' : 'v')];
    let pos = rh.start;
    rh.d.forEach((len, j) => {
      const b = bar0 + Math.floor(pos / 16), st = pos % 16, ch = chords[Math.min(b, chords.length - 1)];
      const prog = pos / S, target = center + Math.round(Math.sin(prog * Math.PI) * 2.5 - 0.5) + (li % 2 ? 1 : 0);
      const strong = st % 8 === 0 || len >= 6, lastOfLine = j === rh.d.length - 1;
      let s;
      if (prevShape && prevShape.length === rh.d.length) {
        s = j === 0 ? nearCT(prevShape[0], ch, cur) : steps[0] + (prevShape[j] - prevShape[0]);
        if (strong && !isCT(s, ch)) s = nearCT(s, ch, s);
      } else if (lastOfLine) {
        const endSec = li === sec.lines.length - 1;
        const tonic = [0, L, 2 * L].filter(x => x >= lo - 2 && x <= hi + 2).sort((a, b2) => Math.abs(a - cur) - Math.abs(b2 - cur))[0];
        s = endSec && isCT(tonic, ch) ? tonic : nearCT(cur + (li % 2 ? -1 : 1), ch, cur);
      } else if (strong || j === 0) s = nearCT(cur + (target > cur ? 1 : target < cur ? -1 : 0), ch, target);
      else {
        let step = target > cur ? 1 : target < cur ? -1 : (rnd() < 0.5 ? 1 : -1);
        const r = rnd();
        if (r < 0.15) step *= 2; else if (r < 0.32) step = 0;
        s = cur + step;
      }
      s = clamp(s, lo, hi);
      steps.push(s);
      notes.push({ bar: b, st, len, s, sem: semOf(s), line: li, ci: j });
      cur = s; pos += len;
    });
    if (!prevShape) memo.shape[key + (chorus ? 'c' : 'v')] = steps;
    bar0 += line.bars;
  });
  return { notes, last: cur };
}

// ── 曲式與編曲 ──
function songSections(N) {
  const intro = N < 8 ? 1 : N < 20 ? 2 : 4, outro = N < 8 ? 1 : 2, body = N - intro - outro;
  let mid = [];
  if (body <= 5) mid = [['chorus', body]];
  else if (body <= 9) mid = [['verse', Math.floor(body / 2)], ['chorus', body - Math.floor(body / 2)]];
  else if (body <= 16) { const v = 2 * Math.floor(body / 4); mid = [['verse', v], ['chorus', body - v]]; }
  else {
    const T = [['verse', 8], ['chorus', 8], ['verse', 8], ['chorus', 8], ['bridge', 4], ['chorus', 8], ['chorus', 8]];
    let left = body, i = 0;
    while (left > 0) {
      const it = T[Math.min(i, T.length - 1)];
      let len = Math.min(it[1], left);
      if (left - len > 0 && left - len < 4) len = left;
      mid.push([it[0], len]); left -= len; i++;
    }
    if (mid[mid.length - 1][0] !== 'chorus') mid[mid.length - 1][0] = 'chorus';
  }
  const E = { intro: 1, verse: 2, chorus: 3, bridge: 1.5, outro: 1 };
  return [['intro', intro]].concat(mid, [['outro', outro]]).filter(s => s[1] > 0).map(([kind, bars]) => ({ kind, bars, energy: E[kind] }));
}
// 音階上第 deg 級的和弦（回傳離主音幾個半音）
function songChord(scale, deg, seventh) {
  const L = scale.length, at = i => scale[(deg + i) % L] + 12 * Math.floor((deg + i) / L);
  const out = [at(0), at(2), at(4)];
  if (seventh) out.push(at(6));
  return out;
}
// 和弦排在 center 附近，並且跟上一個和弦移動最少
function songVoice(semis, root, center, prev, count) {
  const pcs = semis.map(s => ((s % 12) + 12) % 12), cands = [];
  for (let inv = 0; inv < pcs.length; inv++) {
    const order = pcs.slice(inv).concat(pcs.slice(0, inv)), notes = [];
    let m = root + order[0];
    while (m < center - 8) m += 12;
    while (m > center - 1) m -= 12;
    notes.push(m);
    for (let i = 1; i < order.length; i++) { let n = root + order[i]; while (n <= notes[notes.length - 1]) n += 12; notes.push(n); }
    while (notes.length < count) notes.push(notes[notes.length - pcs.length] + 12);
    cands.push(notes.slice(0, count));
  }
  const cost = v => prev ? v.reduce((s, n, i) => s + Math.abs(n - (prev[i] != null ? prev[i] : prev[prev.length - 1])), 0) : Math.abs(v.reduce((a, b) => a + b, 0) / v.length - center) * v.length;
  return cands.sort((a, b) => cost(a) - cost(b))[0];
}
const SONG_RHYTHM = {
  slow: { main: [[[0, 8], [8, 8]], [[0, 6], [6, 2], [8, 8]], [[0, 4], [4, 4], [8, 8]], [[0, 12], [12, 4]], [[0, 4], [4, 4], [8, 4], [12, 4]], [[4, 4], [8, 4], [12, 4]]], end: [[[0, 16]], [[0, 8], [8, 8]], [[0, 4], [4, 12]]] },
  mid: { main: [[[0, 4], [4, 2], [6, 2], [8, 6], [14, 2]], [[0, 3], [3, 3], [6, 2], [8, 8]], [[2, 2], [4, 4], [8, 2], [10, 2], [12, 4]], [[0, 2], [2, 2], [4, 4], [8, 4], [12, 4]], [[0, 6], [6, 2], [8, 4], [12, 2], [14, 2]], [[4, 2], [6, 2], [8, 4], [12, 4]]], end: [[[0, 4], [4, 4], [8, 8]], [[0, 2], [2, 2], [4, 12]], [[0, 6], [6, 10]]] },
  busy: { main: [[[0, 2], [2, 2], [4, 2], [6, 2], [8, 4], [12, 4]], [[0, 3], [3, 3], [6, 2], [8, 2], [10, 2], [12, 2], [14, 2]], [[0, 2], [2, 1], [3, 1], [4, 4], [8, 2], [10, 2], [12, 4]], [[0, 3], [3, 3], [6, 3], [9, 3], [12, 4]], [[2, 2], [4, 2], [6, 2], [8, 2], [10, 2], [12, 4]]], end: [[[0, 2], [2, 2], [4, 4], [8, 8]], [[0, 4], [4, 4], [8, 8]]] }
};
// 旋律：兩小節一句，句子會重複動機再變化，強拍落在和弦音，段落最後回到主音
function songMelody(rnd, sec, chords, ML, rhythm, firstPrev) {
  const L = ML.length, R = SONG_RHYTHM[rhythm];
  const center = Math.round(L * (sec.kind === 'chorus' ? 0.85 : sec.kind === 'bridge' ? 0.55 : 0.4));
  const lo = center - 4, hi = center + 5;
  const semOf = s => ML[((s % L) + L) % L] + 12 * Math.floor(s / L);
  const isCT = (s, ch) => ch.some(x => (((x - semOf(s)) % 12) + 12) % 12 === 0);
  const nearCT = (s, ch, bias) => {
    let best = s, bc = 1e9;
    for (let d = -4; d <= 4; d++) { const c = s + d; if (c < lo || c > hi || !isCT(c, ch)) continue; const cost = Math.abs(d) + Math.abs(c - bias) * 0.45 + rnd() * 0.7; if (cost < bc) { bc = cost; best = c; } }
    return best;
  };
  const rA = songPick(rnd, R.main), others = R.main.filter(r => r !== rA), rB = songPick(rnd, others), rB2 = songPick(rnd, others), rC = songPick(rnd, R.end);
  const notes = [];
  let cur = firstPrev != null ? clamp(firstPrev, lo, hi) : center, motif = null;
  for (let b = 0; b < sec.bars; b++) {
    const ch = chords[b], last = b === sec.bars - 1, phrase = Math.floor(b / 2);
    const rh = last ? rC : b % 2 === 0 ? rA : phrase % 2 ? rB2 : rB;
    // 每句第一小節重複動機（換和弦就整體平移到和弦音）
    if (b % 2 === 0 && motif && !last) {
      const start = nearCT(motif[0] + (sec.kind === 'chorus' && phrase === 2 ? 1 : 0), ch, cur);
      const d = start - motif[0];
      motif.forEach((s, j) => { let n = clamp(s + d, lo, hi); if (rh[j][0] % 8 === 0 && !isCT(n, ch)) n = nearCT(n, ch, n); notes.push({ bar: b, st: rh[j][0], len: rh[j][1], s: n }); cur = n; });
      continue;
    }
    const steps = [];
    rh.forEach(([st, len], j) => {
      const prog = (b % 2 * 16 + st) / 32, target = center + Math.round(Math.sin(prog * Math.PI) * 2.5 - 0.5);
      const strong = st % 8 === 0 || len >= 6;
      let n;
      if (last && j === rh.length - 1) {
        const tonic = [0, L, 2 * L].filter(x => x >= lo - 2 && x <= hi + 2).sort((a, b2) => Math.abs(a - cur) - Math.abs(b2 - cur))[0];
        n = isCT(tonic, ch) ? tonic : nearCT(cur, ch, cur);
      } else if (strong) n = nearCT(cur + (target > cur ? 1 : target < cur ? -1 : 0), ch, target);
      else {
        let step = target > cur ? 1 : target < cur ? -1 : (rnd() < 0.5 ? 1 : -1);
        const r = rnd();
        if (r < 0.18) step *= 2; else if (r < 0.3) step = 0;
        n = cur + step;
      }
      n = clamp(n, lo, hi);
      if (steps.length >= 2 && steps[steps.length - 1] === n && steps[steps.length - 2] === n) n += n < hi ? 1 : -1;
      steps.push(n);
      notes.push({ bar: b, st, len, s: n });
      cur = n;
    });
    if (b === 0 || (b % 2 === 0 && !motif)) motif = steps;
  }
  return { notes: notes.map(n => ({ ...n, sem: semOf(n.s) })), last: cur };
}
// 鼓的節奏（16 格一小節，x 重音、o 輕）
const SONG_DRUMS = {
  pop: { 1: { hat: 'x.x.x.x.x.x.x.x.' }, 2: { kick: 'x.....x.x.......', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' }, 3: { kick: 'x.....x.x.....x.', snare: '....x.......x...', hat: 'xoxoxoxoxoxoxoxo', ohat: '..............x.' } },
  lofi: { 1: { hat: 'x.o.x.o.x.o.x.o.' }, 2: { kick: 'x......x..x.....', snare: '....x.......x...', hat: 'x.o.x.o.x.o.x.o.' }, 3: { kick: 'x......x..x...o.', snare: '....x.......x..o', hat: 'xoxoxoxoxoxoxoxo' } },
  epic: { 1: { taiko: 'x...............' }, 2: { taiko: 'x.......x.......', tomL: '......x.......x.' }, 3: { taiko: 'x.....x.x...x...', tomL: '..x.......x...x.', tomH: '....x.......x...', snare: '....x.......x...' } },
  edm: { 1: { kick: 'x...x...x...x...', hat: '..x...x...x...x.' }, 2: { kick: 'x...x...x...x...', clap: '....x.......x...', hat: '..x...x...x...x.' }, 3: { kick: 'x...x...x...x...', clap: '....x.......x...', hat: 'xoxoxoxoxoxoxoxo', ohat: '..x...x...x...x.' } },
  folk: { 1: { shaker: 'x.o.x.o.x.o.x.o.' }, 2: { kick: 'x.......x.......', rim: '....x.......x...', shaker: 'xoxoxoxoxoxoxoxo' }, 3: { kick: 'x.....x.x.......', snare: '....x.......x...', shaker: 'xoxoxoxoxoxoxoxo' } },
  corp: { 1: { hat: '..x...x...x...x.' }, 2: { kick: 'x.......x.......', clap: '....x.......x...', hat: '..x...x...x...x.' }, 3: { kick: 'x...x...x...x...', clap: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.', ohat: '..x...x...x...x.' } },
  boom: { 1: { hat: 'x.x.x.x.x.x.x.x.' }, 2: { kick: 'x......x.x......', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' }, 3: { kick: 'x......x.x....x.', snare: '....x.......x...', hat: 'x.xox.x.x.xox.x.', ohat: '..............x.' } },
  jazz: { 1: { ride: 'x...x.x.x...x.x.' }, 2: { ride: 'x...x.x.x...x.x.', hat: '....x.......x...', kick: 'o.......o.......', brush: '..o...o...o...o.' }, 3: { ride: 'x...x.x.x...x.x.', hat: '....x.......x...', kick: 'o.....o.o.......', snare: '......o.......o.', brush: '..o...o...o...o.' } },
  soft: { 1: { shaker: 'x...x...x...x...' }, 2: { kick: 'x.......x.......', shaker: 'x.o.x.o.x.o.x.o.', rim: '....x.......x...' }, 3: { kick: 'x.....x.x.......', tomL: '............x.x.', shaker: 'xoxoxoxoxoxoxoxo', snare: '....x.......x...' } },
  kids: { 1: { shaker: 'x.x.x.x.x.x.x.x.' }, 2: { kick: 'x.......x.......', clap: '....x.......x...', shaker: 'x.x.x.x.x.x.x.x.' }, 3: { kick: 'x...x...x...x...', clap: '....x.......x...', shaker: 'xoxoxoxoxoxoxoxo', snap: '..x.......x.....' } },
  rock: { 1: { hat: 'x.x.x.x.x.x.x.x.' }, 2: { kick: 'x.....x.x.x.....', snare: '....x.......x...', hat: 'x.x.x.x.x.x.x.x.' }, 3: { kick: 'x.x...x.x.x...x.', snare: '....x.......x...', ride: 'x.x.x.x.x.x.x.x.' } },
  none: {}
};
const SONG_DRUM_VOL = { kick: 1, snare: 0.62, clap: 0.5, hat: 0.28, ohat: 0.22, shaker: 0.3, ride: 0.35, crash: 0.32, tomL: 0.6, tomH: 0.55, taiko: 0.95, rim: 0.35, brush: 0.28, snap: 0.4 };
const SONG_DRUM_PAN = { hat: 0.25, ohat: 0.25, shaker: -0.2, ride: -0.3, crash: -0.15, tomL: -0.25, tomH: 0.25, snap: 0.15 };

// 把設定變成一首曲子的全部參數（同樣的 seed 每次都寫出同一首）
function songPlan(p) {
  const rnd = songRng(p.seed), st = SONG_STYLES[p.style] || SONG_STYLES.pop, mood = p.mood;
  let scaleName = st.scale;
  if (mood === 'happy' || mood === 'warm' || mood === 'touch') scaleName = 'maj';
  if (mood === 'sad' || mood === 'mystery') scaleName = 'min';
  const scale = scaleName === 'maj' ? SONG_MAJ : SONG_MIN;
  const mscale = st.mscale === 'penta' ? (scaleName === 'maj' ? [0, 2, 4, 7, 9] : [0, 3, 5, 7, 10]) : scale;
  let bpm = st.bpm[0] + rnd() * (st.bpm[1] - st.bpm[0]);
  bpm *= { happy: 1.05, epic: 1.06, chill: 0.9, sad: 0.88, touch: 0.94, mystery: 0.95 }[mood] || 1;
  bpm *= { slow: 0.85, fast: 1.15 }[p.tempo] || 1;
  bpm = Math.round(clamp(bpm, 58, 150));
  const beat = 60 / bpm, bar = beat * 4;
  const progs = scaleName === st.scale ? st.prog : scaleName === 'maj' ? SONG_MAJ_PROG : SONG_MIN_PROG;
  const pv = songPick(rnd, progs), pc = rnd() < 0.5 ? pv : songPick(rnd, progs), pb = songPick(rnd, progs.filter(x => x !== pv).concat([[3, 4, 3, 4]]));
  const keys = [0, 2, 3, 5, 7, 8, 10, -1, -3];
  const key = 48 + songPick(rnd, keys);
  // 長度：完整結尾留 2 秒讓最後一個和弦響完；淡出就多寫一小節再淡掉
  let L = Math.max(8, p.secs), N, sections;
  const lyr = (p.lyrics || []).map(x => ({ kind: x.kind === 'chorus' ? 'chorus' : 'verse', lines: (x.lines || []).map(t => ({ text: t, n: songSyl(t).length })).filter(l => l.n) })).filter(x => x.lines.length);
  if (lyr.length) {
    // 有歌詞：前奏 → 各段（每句 2 小節，字多的句子 4 小節）→（素材還很長就間奏後再唱一次副歌）→ 尾奏
    sections = [{ kind: 'intro', bars: 2, energy: 1 }];
    for (const x of lyr) { x.lines.forEach(l => { l.bars = l.n <= 9 ? 2 : 4; }); sections.push({ kind: x.kind, bars: x.lines.reduce((a, l) => a + l.bars, 0), energy: x.kind === 'chorus' ? 3 : 2, lines: x.lines }); }
    const lastCh = lyr.filter(x => x.kind === 'chorus').pop();
    const sum = () => sections.reduce((a, x) => a + x.bars, 0);
    if (lastCh && p.secs && p.secs > (sum() + 4) * bar + 10) sections.push({ kind: 'bridge', bars: 2, energy: 1.5 }, { kind: 'chorus', bars: lastCh.lines.reduce((a, l) => a + l.bars, 0), energy: 3, lines: lastCh.lines });
    sections.push({ kind: 'outro', bars: 2, energy: 1 });
    N = sum();
    L = N * bar + (p.end === 'fade' ? 0 : 2.6);
    if (p.end === 'fade') { N += 1; }
  } else {
    N = Math.max(4, p.end === 'fade' ? Math.ceil(L / bar) + 1 : Math.floor((L - 1.6) / bar));
    sections = songSections(N);
  }
  return { rnd, st, mood, scale, mscale, scaleName, bpm, beat, bar, key, N, L, prog: { verse: pv, chorus: pc, bridge: pb, intro: pv, outro: pv }, sections };
}

// 全部音符先記成清單，再一小節一小節分開合成（一次放太多聲音節點會非常慢），最後統一加殘響、延遲和壓縮
const SONG_INST_NAMES = new Set(Object.keys(SONG_SAMPLES).concat(['pad', 'strings', 'stac', 'horn', 'supersaw', 'saw', 'whistle', 'flute', 'dizi', 'choir', 'guitar', 'uke', 'zheng', 'dist', 'distlead', 'sub', '808']));
async function songRender(p, onStep) {
  const plan = songPlan(p), { rnd, st, beat, bar, key, scale } = plan;
  const total = plan.L, len = Math.ceil((total + 0.05) * SONG_SR);
  const ev = [], ducks = [], vocal = [], lyricMemo = { rh: {}, shape: {} }, secTimes = [];
  const singing = !!(p.singer && p.singer !== 'none'), leadBackup = [];
  const I = new Proxy({}, { get: (_, name) => (SONG_INST_NAMES.has(name) ? (t, m, dur, v, bus) => { ev.push({ i: name, t, m, dur, v, bus }); } : undefined) });
  const B = { drums: 'drums', bass: 'bass', chords: 'chords', pad: 'pad', lead: 'lead', arp: 'arp', choir: 'choir' };
  const hit = (k, t, v) => { if (t >= 0 && t <= total) ev.push({ h: k, t: Math.max(0, t), v }); };
  const padName = p.mood === 'touch' && st.pad === 'none' ? 'strings' : st.pad, leadName = p.lead && p.lead !== 'auto' ? p.lead : st.lead;
  // 時間：第幾小節第幾格（16 分音符）→ 秒，含搖擺感
  const sw = st.swing || null;
  const stepT = s => {
    const bt = Math.floor(s / 4), r = s % 4;
    let f = r / 4;
    if (sw && sw[0] === 8) f = r === 0 ? 0 : r === 2 ? sw[1] : r === 1 ? sw[1] / 2 : sw[1] + (1 - sw[1]) / 2;
    else if (sw && sw[0] === 16) f = r === 0 ? 0 : r === 1 ? sw[1] * 0.5 : r === 2 ? 0.5 : 0.5 + sw[1] * 0.5;
    return (bt + f) * beat;
  };
  const T = (b, s) => b * bar + stepT(s);
  const D = n => n * beat / 4;
  const hum = () => (rnd() - 0.5) * 0.012;
  const note = (inst, b, s, lenSteps, m, v, out) => {
    const t = T(b, s) + hum();
    if (t >= total || !I[inst]) return;
    I[inst](Math.max(0, t), m, Math.min(D(lenSteps), total - t), clamp(v * (0.9 + rnd() * 0.2), 0.05, 1.2), out);
  };

  onStep && onStep('正在寫和弦與旋律…');
  const leadInst = leadName;
  const leadOct = { piano: 72, ep: 72, pluck: 72, bell: 84, marimba: 72, vibes: 72, strings: 72, saw: 72, whistle: 84, flute: 72, dizi: 84, distlead: 64, guitar: 64, horn: 60 }[leadInst] || 72;
  const leadPlay = leadInst === 'guitar' ? 'guitar' : leadInst;
  let bi = 0, prevVoice = null, melPrev = null, lastChord = null;
  const secs = plan.sections;
  const parts = { drums: p.drums !== false && st.drum !== 'none', bass: p.bass !== false && st.bass !== 'none', melody: p.melody !== false, vocal: !!p.vocal };
  for (let si = 0; si < secs.length; si++) {
    const sec = secs[si], E = Math.min(3, sec.energy + (plan.mood === 'epic' && sec.kind !== 'intro' ? 0.5 : 0)) - (plan.mood === 'chill' && sec.energy > 2 ? 0.5 : 0);
    const prog = plan.prog[sec.kind];
    const chords = [];
    for (let b = 0; b < sec.bars; b++) {
      let deg = prog[b % prog.length];
      if (sec.kind === 'outro' && b === sec.bars - 1) deg = 0;
      chords.push(songChord(scale, deg, st.seventh));
    }
    const nextSec = secs[si + 1];
    // 旋律
    let mel = null;
    secTimes.push({ kind: sec.kind, t0: bi * bar, t1: (bi + sec.bars) * bar });
    if (sec.lines) { mel = songLyricMelody(rnd, sec, chords, plan.mscale, melPrev, lyricMemo); melPrev = mel.last; }
    else {
      const melOn = parts.melody && (sec.kind === 'verse' || sec.kind === 'chorus' || (sec.kind === 'bridge' && st.rhythm === 'slow'));
      if (melOn) { mel = songMelody(rnd, sec, chords, plan.mscale, st.rhythm, melPrev); melPrev = mel.last; }
    }
    for (let b = 0; b < sec.bars; b++) {
      const gb = bi + b, ch = chords[b], root = key + ch[0];
      const v4 = songVoice(ch, key, 62, prevVoice, ch.length >= 4 ? 4 : 3);
      prevVoice = v4; lastChord = ch;
      const bassRoot = ((root - 28) % 12 + 12) % 12 + 28;
      const lastBar = b === sec.bars - 1;
      // ── 和弦伴奏 ──
      const cv = E >= 3 ? 0.95 : E >= 2 ? 0.8 : 0.65, inst = st.chord;
      const block = (s, l, v, notes = v4) => notes.forEach(m => note(inst, gb, s, l, m, v, B.chords));
      if (st.comp === 'pop') {
        if (E >= 3) [[0, 6, 1], [6, 2, 0.7], [8, 6, 0.9], [14, 2, 0.7]].forEach(([s, l, v]) => block(s, l, cv * v));
        else if (E >= 2) [[0, 8, 0.9], [8, 6, 0.75], [14, 2, 0.6]].forEach(([s, l, v]) => block(s, l, cv * v));
        else block(0, 16, cv * 0.8);
        if (inst === 'piano') note('piano', gb, 0, 8, bassRoot + 12, cv * 0.7, B.chords);
      } else if (st.comp === 'lofi') {
        [[0, 7, 0.85], [7, 9, 0.6]].forEach(([s, l, v]) => v4.forEach((m, i) => { const t = T(gb, s) + i * 0.018; if (t < total) I.ep(t, m, D(l), cv * v, B.chords); }));
      } else if (st.comp === 'cinema') {
        block(0, 16, cv * 0.9);
        if (E >= 2.5) for (let s = 0; s < 16; s += 2) note('stac', gb, s, 1.3, bassRoot + 12 + (s % 8 === 4 ? 7 : 0), 0.9, B.arp);
      } else if (st.comp === 'edm') {
        if (E >= 3) block(0, 16, cv);
        else if (E >= 2) [2, 6, 10, 14].forEach(s => block(s, 1.2, cv * 0.8));
        else block(0, 16, cv * 0.5, v4.map(m => m));
      } else if (st.comp === 'strum') {
        const gv = songGuitarVoice(ch, key, inst === 'uke' ? 60 : 40);
        const pat = E >= 2 ? [[0, 'D', 1], [4, 'D', 0.8], [6, 'U', 0.6], [10, 'U', 0.6], [12, 'D', 0.85], [14, 'U', 0.6]] : [[0, 'D', 0.9], [8, 'D', 0.7]];
        pat.forEach(([s, dir, v], k) => {
          const next = pat[k + 1] ? pat[k + 1][0] : 16, ns = dir === 'D' ? gv : gv.slice(-4).reverse(), t0 = T(gb, s) + hum();
          ns.forEach((m, i) => { const t = t0 + i * (dir === 'D' ? 0.011 : 0.008); if (t < total) I[inst](t, m, D(next - s) + 0.05, cv * v * (1 - i * 0.04), B.chords); });
        });
      } else if (st.comp === 'arp') {
        const up = [bassRoot + 12, bassRoot + 19, bassRoot + 24].concat(v4.map(m => m + 12).filter(m => m > bassRoot + 24).slice(0, 2));
        const ord = [0, 1, 2, 3, 4, 3, 2, 1];
        for (let k = 0; k < 8; k++) note('piano', gb, k * 2, 6, up[ord[k] % up.length], cv * (k === 0 ? 0.9 : 0.6), B.chords);
        if (E >= 3) block(0, 12, cv * 0.5, v4.map(m => m + 12));
      } else if (st.comp === 'quarter') {
        [0, 4, 8, 12].forEach(s => block(s, 3, cv * (s % 8 === 0 ? 0.85 : 0.65)));
      } else if (st.comp === 'stab') {
        [[0, 6, 0.9], [10, 6, 0.65]].forEach(([s, l, v]) => block(s, l, cv * v));
      } else if (st.comp === 'jazz') {
        const pats = [[[0, 3], [6, 4]], [[2, 2], [10, 4]], [[4, 4], [14, 2]]], pat = pats[(gb + (rnd() < 0.3 ? 1 : 0)) % 3];
        pat.forEach(([s, l]) => block(s, l, cv * 0.7));
      } else if (st.comp === 'zheng') {
        block(0, 16, cv * 0.8);
      } else if (st.comp === 'power') {
        const pw = [bassRoot + 12, bassRoot + 19, bassRoot + 24];
        if (E >= 3) for (let s = 0; s < 16; s += 2) pw.forEach(m => note('dist', gb, s, 2, m, s % 4 === 0 ? 1 : 0.8, B.chords));
        else if (E >= 2) for (let s = 0; s < 16; s += 2) pw.forEach(m => note('dist', gb, s, 0.9, m, 0.8, B.chords));
        else pw.forEach(m => note('dist', gb, 0, 16, m, 0.7, B.chords));
      }
      // ── 鋪底 ──
      const padInst = padName;
      if (padInst !== 'none' && (E >= 3 || sec.kind === 'bridge' || (sec.kind === 'intro' && st.rhythm === 'slow') || (plan.mood === 'touch' && E >= 2) || st.comp === 'zheng'))
        v4.forEach(m => note(padInst, gb, 0, 16, m + (padInst === 'strings' ? 0 : 12), E >= 3 ? 0.9 : 0.7, B.pad));
      if (parts.vocal && (E >= 3 || sec.kind === 'bridge')) v4.slice(-3).forEach(m => note('choir', gb, 0, 16, m + 12, 0.85, B.choir));
      if (st.choir && E >= 3 && !parts.vocal) v4.slice(-2).forEach(m => note('choir', gb, 0, 16, m + 12, 0.6, B.choir));
      // ── 琶音 ──
      if (st.arp === 'edm' && E >= 3) { const a = v4.map(m => m + 12); for (let s = 0; s < 16; s++) note('pluck', gb, s, 1, a[[0, 1, 2, 1][s % 4] % a.length] + (s >= 8 && s % 4 === 3 ? 12 : 0), 0.7, B.arp); }
      if (st.arp === 'pluck8' && E >= 2) { const a = v4.map(m => m + 12); for (let s = 0; s < 16; s += 2) note('pluck', gb, s, 1.6, a[[0, 1, 2, 1, 0, 2, 1, 2][s / 2] % a.length], s % 4 === 0 ? 0.8 : 0.6, B.arp); }
      if (st.arp === 'zheng' && E >= 1.5) {
        const pn = plan.mscale, sem = i => pn[((i % pn.length) + pn.length) % pn.length] + 12 * Math.floor(i / pn.length), base = key + 12;
        const startIdx = pn.indexOf(((ch[0] % 12) + 12) % 12) >= 0 ? pn.indexOf(((ch[0] % 12) + 12) % 12) : 0;
        const stepEvery = E >= 3 ? 1 : 2, seq = [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 5, 4, 3, 2];
        for (let s = 0; s < 16; s += stepEvery) note('zheng', gb, s, 4, base + sem(startIdx + seq[s]), s % 4 === 0 ? 0.75 : 0.55, B.arp);
      }
      // ── 低音 ──
      if (parts.bass && (E >= 2 || (sec.kind === 'intro' && st.bassPat === 'cinema') || (sec.kind === 'outro' && b === 0))) {
        const bI = st.bass, nextRoot = b + 1 < sec.bars ? ((key + chords[b + 1][0] - 28) % 12 + 12) % 12 + 28 : bassRoot;
        const bp = st.bassPat, bv = E >= 3 ? 1 : 0.85, bn = (s, l, m, v = 1) => note(bI, gb, s, l, m, bv * v, B.bass);
        const bassM = bI === 'marimba' ? 12 : 0;
        if (bp === 'pop') { bn(0, 6, bassRoot); bn(6, 2, bassRoot, 0.7); bn(8, 6, bassRoot); bn(14, 2, E >= 3 ? bassRoot + 7 : bassRoot, 0.7); }
        else if (bp === 'folk') { bn(0, 4, bassRoot); bn(8, 4, bassRoot + 7, 0.8); if (E >= 3) bn(12, 4, bassRoot + 12, 0.7); }
        else if (bp === 'eighth') for (let s = 0; s < 16; s += 2) bn(s, 1.7, bassRoot + (E >= 3 && s === 14 ? 12 : 0), s % 4 === 0 ? 1 : 0.8);
        else if (bp === 'offbeat') { if (E >= 3) for (let s = 0; s < 16; s += 4) { bn(s + 2, 1.6, bassRoot); bn(s + 3, 0.8, bassRoot + 12, 0.5); } else [2, 6, 10, 14].forEach(s => bn(s, 1.6, bassRoot)); }
        else if (bp === 'lofi') { bn(0, 10, bassRoot); bn(10, 2, bassRoot, 0.7); bn(12, 4, bassRoot + 7, 0.7); }
        else if (bp === 'hiphop') { bn(0, 6, bassRoot); bn(7, 3, bassRoot, 0.8); bn(10, 6, bassRoot, 0.9); }
        else if (bp === 'cinema') { bn(0, 16, bassRoot, 0.9); }
        else if (bp === 'bounce') { bn(0, 2, bassRoot + bassM); bn(4, 2, bassRoot + 7 + bassM, 0.7); bn(8, 2, bassRoot + 12 + bassM, 0.8); bn(12, 2, bassRoot + 7 + bassM, 0.7); }
        else if (bp === 'walk') {
          const tones = [bassRoot, bassRoot + (ch[1] - ch[0]), bassRoot + (ch[2] - ch[0])], appr = nextRoot + (rnd() < 0.5 ? -1 : 1);
          [tones[0], rnd() < 0.5 ? tones[1] : tones[2], tones[2] + (rnd() < 0.4 ? 2 : 0), appr].forEach((m, k) => bn(k * 4, 3.6, m, k === 0 ? 1 : 0.8));
        }
      }
      // ── 鼓 ──
      if (parts.drums) {
        const lvl = E >= 3 ? 3 : E >= 2 ? 2 : E >= 1.5 ? 2 : 1, pat = (SONG_DRUMS[st.drum] || {})[lvl] || {};
        const fill = lastBar && nextSec && nextSec.kind !== 'outro' && E >= 2 && sec.bars >= 4;
        const build = st.drum === 'edm' && lastBar && nextSec && nextSec.kind === 'chorus';
        for (const k in pat) {
          const row = pat[k];
          for (let s = 0; s < 16; s++) {
            if (row[s] === '.' || ((fill || build) && s >= 12 && k !== 'kick' && k !== 'hat' && k !== 'shaker' && k !== 'ride')) continue;
            if (sec.kind === 'bridge' && k === 'snare' && st.drum !== 'epic') continue;
            const t = T(gb, s) + (rnd() - 0.5) * 0.004;
            hit(k, t, row[s] === 'x' ? 0.92 + rnd() * 0.12 : 0.4 + rnd() * 0.15);
            if (k === 'kick' && st.side && row[s] === 'x') ducks.push(t);
          }
        }
        if (fill) { const fk = st.drum === 'epic' || st.drum === 'soft' ? ['tomH', 'tomH', 'tomL', 'tomL'] : st.drum === 'jazz' ? ['snare', 'snare', 'snare', 'snare'] : ['snare', 'tomH', 'tomL', 'snare']; fk.forEach((k, i) => hit(k, T(gb, 12 + i), 0.6 + i * 0.12)); }
        if (build) { for (let s = 0; s < 16; s += s < 8 ? 2 : 1) hit('snare', T(gb, s), 0.35 + s / 24); }
        if (b === 0 && (sec.kind === 'chorus' || (sec.kind === 'outro' && E >= 2)) && si > 0) hit('crash', T(gb, 0), 0.9);
      }
      if (st.drum === 'edm' && lastBar && nextSec && nextSec.kind === 'chorus') {
        // 副歌前的上升音效
        ev.push({ riser: true, t: T(gb - 1 >= bi ? gb - 1 : gb, 0), t1: T(gb + 1, 0) });
      }
    }
    // 旋律（放在和弦之後，方便每個音參考當時的和弦）
    if (mel) {
      const lv = sec.kind === 'chorus' ? 1 : 0.85;
      for (const n of mel.notes) {
        const m = key + leadOct - 48 + n.sem;
        if (sec.lines) {
          const line = sec.lines[n.line];
          vocal.push({ t: T(bi + n.bar, n.st), dur: D(n.len), sem: n.sem, ch: songSyl(line.text)[n.ci], line: line.text, li: si + ':' + n.line, ci: n.ci });
          // 有人唱：樂器只在副歌輕輕跟著；沒人唱：樂器把旋律奏出來當導唱
          if (singing) {
            if (sec.kind === 'chorus' && st.lead2) note(st.lead2, bi + n.bar, n.st, n.len, m + 12, 0.22, B.arp);
            const bb = bi + n.bar, lvv = lv * (n.st % 8 === 0 ? 1 : 0.82);
            leadBackup.push(() => note(leadPlay, bb, n.st, n.len, m, lvv, B.lead));
            continue;
          }
        }
        if (!parts.melody && !sec.lines) continue;
        note(leadPlay, bi + n.bar, n.st, n.len, m, lv * (n.st % 8 === 0 ? 1 : 0.82), B.lead);
        if (sec.kind === 'chorus' && st.lead2) note(st.lead2, bi + n.bar, n.st, n.len, m + 12, 0.42, B.arp);
      }
    }
    bi += sec.bars;
  }
  // 結尾：最後一個主和弦拉長
  const endT = plan.N * bar;
  if (p.end !== 'fade' && endT < total) {
    const fin = songVoice(songChord(scale, 0, st.seventh), key, 62, prevVoice, 4), ring = total - endT;
    const finInst = st.comp === 'power' ? 'dist' : st.chord === 'uke' ? 'piano' : st.chord === 'supersaw' ? 'pad' : st.chord;
    const fv = finInst === 'dist' ? [key - 12, key - 5, key] : finInst === 'guitar' || finInst === 'uke' ? songGuitarVoice(songChord(scale, 0, false), key, finInst === 'uke' ? 60 : 40) : fin;
    fv.forEach((m, i) => { const t = endT + (finInst === 'guitar' || finInst === 'uke' ? i * 0.025 : 0); if (t < total) I[finInst](t, m, ring, 0.85, B.chords); });
    if (st.pad !== 'none') fin.forEach(m => I[st.pad](endT, m + (st.pad === 'strings' ? 0 : 12), ring * 0.7, 0.7, B.pad));
    if (parts.bass) I[st.bass === 'none' ? 'sub' : st.bass](endT, ((key - 28) % 12 + 12) % 12 + 28, ring * 0.8, 0.9, B.bass);
    if (parts.melody) I[leadPlay](endT, key + leadOct - 48 + (leadOct >= 84 ? 0 : 12), ring * 0.8, 0.7, B.lead);
    if (parts.drums) { hit('kick', endT, 1); hit('crash', endT, 0.8); if (st.drum === 'epic') hit('taiko', endT, 1); }
  }
  // 人聲音高：整首移到適合唱的音域（大約 G3～E5）
  if (vocal.length) {
    const ms = vocal.map(v => key + 12 + v.sem), lo = Math.min(...ms), hi = Math.max(...ms);
    let sh = 0;
    while (hi + sh > 77) sh -= 12;
    while (lo + sh < 55 && hi + sh + 12 <= 79) sh += 12;
    vocal.forEach((v, i) => { v.midi = ms[i] + sh; });
  }
  let voc = null;
  if (vocal.length && singing && typeof p.sing === 'function') {
    try { voc = await p.sing(vocal, total, onStep); } catch (e) { voc = null; p.singError = e; }
  }
  // 沒唱出來：改由樂器奏出旋律
  if (singing && !voc) leadBackup.forEach(f => f());
  // ── 合成：每一小節一個離線音訊，輸出乾聲、殘響送出、延遲送出三組立體聲 ──
  ev.sort((a, b) => a.t - b.t);
  ducks.sort((a, b) => a - b);
  const solo = p.solo, S = n => (solo && solo !== n ? 0 : 1), vs = st.verb;
  const lowFor = k => ({ pad: 1900, strings: 4500, stac: 4500, supersaw: 5200, saw: 3200 })[k] || 0;
  const busCfg = {
    drums: [0.85 * S('drums'), vs * 0.35], bass: [0.8 * S('bass'), 0, st.side],
    chords: [0.7 * S('chords'), vs, st.side, false, lowFor(st.chord)], pad: [0.55 * S('pad'), vs * 1.3, st.side, false, lowFor(padName)],
    lead: [0.62 * S('lead'), vs * 1.1, false, true, lowFor(leadName)], arp: [0.4 * S('arp'), vs, st.side, true, st.comp === 'cinema' ? 4500 : 0], choir: [0.25 * S('choir'), vs * 1.5, st.side, false, 'formant']
  };
  const mkBuf = (data, ch = 1) => { const b = new AudioBuffer({ length: data[0].length, numberOfChannels: ch, sampleRate: SONG_SR }); data.forEach((d, i) => b.copyToChannel(d, i)); return b; };
  const kitRaw = songDrumKit(rnd, st.drum), kit = {};
  for (const k in kitRaw) kit[k] = mkBuf([kitRaw[k]]);
  const noiseBuf = (() => { const d = new Float32Array(SONG_SR * 2); for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1; return mkBuf([d]); })();
  const shared = { smp: {} };
  const outs = [0, 1, 2, 3, 4, 5].map(() => new Float32Array(len));
  const useDist = ev.some(e => e.i === 'dist' || e.i === 'distlead'), use808 = ev.some(e => e.i === '808'), useBreath = ev.some(e => e.i === 'flute' || e.i === 'dizi');
  const segBars = 1, nSeg = Math.ceil(total / (bar * segBars));
  let ei = 0;
  for (let sg = 0; sg < nSeg; sg++) {
    const t0 = sg * bar * segBars, t1 = sg === nSeg - 1 ? total + 1 : t0 + bar * segBars;
    const list = [];
    while (ei < ev.length && ev[ei].t < t1) list.push(ev[ei++]);
    if (!list.length) continue;
    let tEnd = t1;
    for (const e of list) tEnd = Math.max(tEnd, e.h ? e.t + kit[e.h].duration : e.t + (e.dur || 0) + 2.6);
    tEnd = Math.min(tEnd, total + 0.05);
    const segLen = Math.max(128, Math.ceil((tEnd - t0) * SONG_SR));
    const ctx = new OfflineAudioContext(6, segLen, SONG_SR);
    ctx.destination.channelInterpretation = 'discrete';
    const merger = ctx.createChannelMerger(6); merger.connect(ctx.destination);
    const stereo = base => { const g = ctx.createGain(), sp = ctx.createChannelSplitter(2); g.channelCount = 2; g.channelCountMode = 'explicit'; g.channelInterpretation = 'speakers'; g.connect(sp); sp.connect(merger, 0, base); sp.connect(merger, 1, base + 1); return g; };
    const dryG = stereo(0), verbG = stereo(2), delG = stereo(4);
    const X = { ctx, rnd, smp: shared.smp, noise: noiseBuf };
    const lfo = ctx.createOscillator(); lfo.frequency.value = 5.2; X.vib = ctx.createGain(); X.vib.gain.value = 6; lfo.connect(X.vib); lfo.start(0);
    const duck = ctx.createGain(); duck.connect(dryG);
    for (const t of ducks) { const tt = t - t0; if (tt < -0.3 || tt > segLen / SONG_SR) continue; duck.gain.setValueAtTime(1, Math.max(0, tt - 0.002)); duck.gain.linearRampToValueAtTime(0.35, Math.max(0, tt) + 0.008); duck.gain.setTargetAtTime(1, Math.max(0, tt) + 0.03, 0.07); }
    // 聲部：輸入（另有左右兩個入口給立體聲樂器）→ 濾波（可省略）→ 音量 → 乾聲／殘響／延遲
    const busOf = {};
    const bus = name => {
      if (busOf[name]) return busOf[name];
      const [vol, send, toDuck, del, filt] = busCfg[name];
      const inp = ctx.createGain(), g = ctx.createGain(); g.gain.value = vol; g.connect(toDuck ? duck : dryG);
      if (filt === 'formant') {
        for (const [ff, q, a] of [[780, 7, 1], [1150, 9, 0.5], [2850, 11, 0.22]]) { const bq = ctx.createBiquadFilter(), ga = ctx.createGain(); bq.type = 'bandpass'; bq.frequency.value = ff; bq.Q.value = q; ga.gain.value = a * 3; inp.connect(bq); bq.connect(ga); ga.connect(g); }
      } else if (filt) { const bq = ctx.createBiquadFilter(); bq.type = 'lowpass'; bq.frequency.value = filt; bq.Q.value = 0.6; inp.connect(bq); bq.connect(g); }
      else inp.connect(g);
      for (const [k, pv] of [['L', -0.6], ['R', 0.6]]) { const pn = ctx.createStereoPanner(); pn.pan.value = pv; pn.connect(inp); inp[k] = pn; }
      if (send) { const s = ctx.createGain(); s.gain.value = send; g.connect(s); s.connect(verbG); }
      if (del && st.delay) g.connect(delG);
      return (busOf[name] = inp);
    };
    const shaper = amt => { const ws = ctx.createWaveShaper(), cv = new Float32Array(1024); for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; cv[i] = Math.tanh(x * amt) / Math.tanh(amt); } ws.curve = cv; ws.oversample = '2x'; return ws; };
    const distBus = (target, cut = 4200) => { const inp = ctx.createGain(), ws = shaper(7), lp = ctx.createBiquadFilter(), pk = ctx.createBiquadFilter(), o = ctx.createGain(); lp.type = 'lowpass'; lp.frequency.value = cut; pk.type = 'peaking'; pk.frequency.value = 600; pk.gain.value = -4; o.gain.value = 0.5; inp.connect(ws); ws.connect(pk); pk.connect(lp); lp.connect(o); o.connect(target); return inp; };
    if (useDist) { X.dist = distBus(bus('chords')); X.distMute = distBus(bus('chords'), 1300); X.dist2 = distBus(bus('lead')); }
    if (useBreath) { X.breath = ctx.createGain(); const bq = ctx.createBiquadFilter(), ga = ctx.createGain(); bq.type = 'bandpass'; bq.frequency.value = 2600; bq.Q.value = 0.8; ga.gain.value = 0.05; X.breath.connect(bq); bq.connect(ga); ga.connect(bus('lead')); }
    if (use808) { X.sat = ctx.createGain(); const ws = shaper(2.2); X.sat.connect(ws); ws.connect(bus('bass')); }
    const R = songInstruments(X);
    const drumPans = {};
    const dpan = k => { if (!(k in SONG_DRUM_PAN)) return bus('drums'); if (!drumPans[k]) { const pn = ctx.createStereoPanner(); pn.pan.value = SONG_DRUM_PAN[k]; pn.connect(bus('drums')); drumPans[k] = pn; } return drumPans[k]; };
    for (const e of list) {
      const t = Math.max(0, e.t - t0);
      if (e.h) { const s = ctx.createBufferSource(), g = ctx.createGain(); s.buffer = kit[e.h]; g.gain.value = (SONG_DRUM_VOL[e.h] || 0.5) * e.v; s.connect(g); g.connect(dpan(e.h)); s.start(t); }
      else if (e.riser) {
        const n = ctx.createBufferSource(), bp = ctx.createBiquadFilter(), g = ctx.createGain(), te = e.t1 - t0;
        n.buffer = noiseBuf; n.loop = true; bp.type = 'bandpass'; bp.Q.value = 2;
        bp.frequency.setValueAtTime(300, t); bp.frequency.exponentialRampToValueAtTime(7000, te);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, te - 0.02); g.gain.linearRampToValueAtTime(0, te);
        n.connect(bp); bp.connect(g); g.connect(bus('pad')); n.start(t); n.stop(te);
      } else R[e.i](t, e.m, Math.min(e.dur, total - e.t), e.v, bus(e.bus));
    }
    const r = await ctx.startRendering(), off = Math.round(t0 * SONG_SR);
    for (let ch = 0; ch < 6; ch++) { const d = r.getChannelData(ch), o = outs[ch], n = Math.min(d.length, len - off); for (let i = 0; i < n; i++) o[off + i] += d[i]; }
    onStep && onStep('正在演奏… ' + Math.round((sg + 1) / nSeg * 100) + '%');
  }
  // ── 混音：乾聲＋殘響＋延遲 → 低切 →（Lo-fi 高切）→ 壓縮 ──
  onStep && onStep('正在混音…');
  const ctx = new OfflineAudioContext(2, len, SONG_SR);
  const src = (a, b) => { const s = ctx.createBufferSource(); s.buffer = mkBuf([a, b], 2); s.start(0); return s; };
  const pre = ctx.createGain(), comp = ctx.createDynamicsCompressor(), hp = ctx.createBiquadFilter();
  hp.type = 'highpass'; hp.frequency.value = 32;
  comp.threshold.value = -16; comp.knee.value = 10; comp.ratio.value = 3; comp.attack.value = 0.012; comp.release.value = 0.22;
  pre.connect(hp);
  let tail = hp;
  if (st.lp) { const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = st.lp; lp.Q.value = 0.5; tail.connect(lp); tail = lp; }
  tail.connect(comp); comp.connect(ctx.destination);
  src(outs[0], outs[1]).connect(pre);
  let vocIn = null;
  if (voc) {
    // 人聲音量：比伴奏稍大聲
    let a = 0, b = 0;
    for (let i = 0; i < outs[0].length; i += 7) a += outs[0][i] * outs[0][i];
    for (let i = 0; i < voc.length; i += 7) b += voc[i] * voc[i];
    const ra = Math.sqrt(a / (outs[0].length / 7)), rb = Math.sqrt(b / (voc.length / 7)) || 1;
    const vs2 = ctx.createBufferSource(), vg = ctx.createGain(), hpv = ctx.createBiquadFilter(), pk = ctx.createBiquadFilter();
    vs2.buffer = mkBuf([voc]); vg.gain.value = clamp(1.25 * ra / rb, 0.05, 20);
    hpv.type = 'highpass'; hpv.frequency.value = 110; pk.type = 'peaking'; pk.frequency.value = 3000; pk.Q.value = 0.8; pk.gain.value = 2.5;
    vs2.connect(hpv); hpv.connect(pk); pk.connect(vg); vg.connect(pre); vs2.start(0);
    vocIn = vg;
  }
  const verb = ctx.createConvolver(), verbOut = ctx.createGain();
  { const rt = 1.2 + st.verb * 4, n = Math.ceil(rt * SONG_SR), L = new Float32Array(n), Rr = new Float32Array(n);
    [L, Rr].forEach(d => { let lp = 0; for (let i = 0; i < n; i++) { const t = i / SONG_SR; lp += (rnd() * 2 - 1 - lp) * (1 - 0.88 * Math.min(1, t / rt)); d[i] = t < 0.012 ? 0 : lp * Math.exp(-t * 6.9 / rt); } });
    verb.normalize = true; verb.buffer = mkBuf([L, Rr], 2); }
  src(outs[2], outs[3]).connect(verb); verb.connect(verbOut);
  if (vocIn) { const vsnd = ctx.createGain(); vsnd.gain.value = 0.3 + st.verb * 0.4; vocIn.connect(vsnd); vsnd.connect(verb); } verbOut.gain.value = 0.9; verbOut.connect(pre);
  if (st.delay) {
    const dl = ctx.createDelay(2), dr = ctx.createDelay(2), fb = ctx.createGain(), lpd = ctx.createBiquadFilter(), pl = ctx.createStereoPanner(), prr = ctx.createStereoPanner(), dout = ctx.createGain(), din = ctx.createGain();
    dl.delayTime.value = beat * 0.75; dr.delayTime.value = beat * 0.75; fb.gain.value = 0.35; lpd.type = 'lowpass'; lpd.frequency.value = 3500;
    pl.pan.value = -0.7; prr.pan.value = 0.7; dout.gain.value = 0.28;
    src(outs[4], outs[5]).connect(din);
    if (vocIn) { const vd = ctx.createGain(); vd.gain.value = 0.35; vocIn.connect(vd); vd.connect(din); } din.connect(lpd); lpd.connect(dl); dl.connect(pl); dl.connect(dr); dr.connect(prr); dr.connect(fb); fb.connect(lpd);
    pl.connect(dout); prr.connect(dout); dout.connect(pre);
  }
  // 黑膠沙沙聲
  if (st.crackle) {
    const n = len, d = new Float32Array(n);
    for (let i = 0; i < n; i++) { d[i] = (rnd() * 2 - 1) * 0.004; if (rnd() < 0.0004) d[i] += (rnd() * 2 - 1) * 0.25; }
    const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = mkBuf([d]); f.type = 'bandpass'; f.frequency.value = 2500; f.Q.value = 0.5; g.gain.value = 0.5 * S('crackle');
    s.connect(f); f.connect(g); g.connect(pre); s.start(0);
  }
  const out = await ctx.startRendering();
  onStep && onStep('正在調整音量…');
  // 母帶：調到一般影片配樂的音量，柔和限制峰值，頭尾淡入淡出
  const Lc = out.getChannelData(0), Rc = out.getChannelData(1), n = Lc.length;
  let sum = 0, peak = 0;
  for (let i = 0; i < n; i++) { sum += Lc[i] * Lc[i] + Rc[i] * Rc[i]; peak = Math.max(peak, Math.abs(Lc[i]), Math.abs(Rc[i])); }
  const rms = Math.sqrt(sum / (2 * n)) || 1e-6, g = Math.min(0.17 / rms, 2.2 / (peak || 1));
  if (p.solo) return { rms, peak };   // 測試用：只量某一個聲部的原始音量
  const fadeIn = Math.round(0.01 * SONG_SR), fadeOut = Math.round((p.end === 'fade' ? 4 : 0.8) * SONG_SR);
  for (let i = 0; i < n; i++) {
    let e = 1;
    if (i < fadeIn) e = i / fadeIn;
    if (i > n - fadeOut) e = Math.max(0, (n - i) / fadeOut) ** (p.end === 'fade' ? 1.5 : 1);
    Lc[i] = Math.tanh(Lc[i] * g) * 0.94 * e;
    Rc[i] = Math.tanh(Rc[i] * g) * 0.94 * e;
    if (!Number.isFinite(Lc[i])) Lc[i] = 0;
    if (!Number.isFinite(Rc[i])) Rc[i] = 0;
  }
  const lines = [];
  for (const v of vocal) {
    let ln = lines[lines.length - 1];
    if (!ln || ln.id !== v.li) { ln = { id: v.li, text: v.line, chars: [] }; lines.push(ln); }
    ln.chars.push({ t: v.t, d: v.dur });
  }
  lines.forEach(l => { l.t0 = l.chars[0].t; l.t1 = l.chars[l.chars.length - 1].t + l.chars[l.chars.length - 1].d; delete l.id; });
  return { L: Lc, R: Rc, dur: n / SONG_SR, bpm: plan.bpm, beat: plan.beat, bar: plan.bar, key: plan.key, scale: plan.scaleName, sections: plan.sections.map(s => s.kind + s.bars), secTimes, lyrics: lines, vocal: vocal.length };
}
// 吉他和弦：低音在下，往上疊到 5～6 條弦
function songGuitarVoice(ch, key, low) {
  let r = key + ch[0];
  while (r < low) r += 12;
  while (r >= low + 12) r -= 12;
  const pcs = ch.map(x => ((x % 12) + 12) % 12), out = [r];
  let m = r;
  const want = low >= 60 ? 4 : 6;
  while (out.length < want) {
    m++;
    if (pcs.includes(((m - key) % 12 + 12) % 12) && m - out[out.length - 1] >= 3) out.push(m);
    if (m > r + 30) break;
  }
  return out;
}
function songWav(L, R) {
  const n = L.length, buf = new ArrayBuffer(44 + n * 4), v = new DataView(buf);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, SONG_SR, true); v.setUint32(28, SONG_SR * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0, o = 44; i < n; i++, o += 4) { v.setInt16(o, clamp(L[i], -1, 1) * 32767, true); v.setInt16(o + 2, clamp(R[i], -1, 1) * 32767, true); }
  return new Blob([buf], { type: 'audio/wav' });
}

// ── 一句話描述 → 風格、情緒、速度 ──
const SONG_STYLE_KEYS = [
  ['chinese', /中國風|古風|古箏|武俠|江湖|東方|國風|仙俠|笛子|古裝|宮廷/], ['lofi', /lo-?fi|低傳真|讀書|唸書|chill|慵懶|念書/i], ['cinema', /電影|史詩|磅礡|壯闊|預告|戰鬥|冒險|奇幻|交響|管弦|氣勢/],
  ['edm', /電子|edm|舞曲|夜店|派對|電音|house|蹦迪/i], ['hiphop', /嘻哈|饒舌|hip.?hop|街頭|說唱|trap|街舞/i], ['jazz', /爵士|jazz|酒吧|小酒館|優雅|咖啡廳/i],
  ['rock', /搖滾|rock|電吉他|賽車|健身|運動|球賽/i], ['kids', /可愛|童趣|兒童|小孩|寶寶|寵物|貓|狗|卡通|萌|幼兒/], ['acoustic', /吉他|民謠|露營|旅行|戶外|野餐|vlog/i],
  ['corporate', /企業|簡報|公司|商業|產品|科技|廣告|宣傳|開箱|介紹|品牌/], ['piano', /鋼琴|抒情|婚禮|回憶|畢業|紀念/], ['pop', /流行|pop|輕快|偶像/i]
];
const SONG_MOOD_KEYS = [['sad', /悲傷|難過|憂傷|哀傷|失戀|離別|雨天|孤單|寂寞/], ['mystery', /神秘|懸疑|黑暗|恐怖|夜晚|深夜|驚悚|偵探/], ['epic', /熱血|激昂|振奮|勵志|燃|震撼|勝利|衝刺|出發/],
  ['touch', /感動|感人|浪漫|婚禮|愛情|溫柔|畢業|紀念/], ['chill', /放鬆|輕鬆|慵懶|悠閒|療癒|安靜|睡|冥想|讀書/], ['warm', /溫暖|溫馨|幸福|家人|午後|陪伴/], ['happy', /開心|快樂|歡樂|活潑|陽光|愉快|可愛|派對|週末/]];
function songParse(text) {
  const t = String(text || ''), r = {};
  for (const [k, re] of SONG_STYLE_KEYS) if (re.test(t)) { r.style = k; break; }
  for (const [k, re] of SONG_MOOD_KEYS) if (re.test(t)) { r.mood = k; break; }
  if (/慢|緩|輕柔/.test(t)) r.tempo = 'slow';
  if (/快節奏|節奏快|激烈|動感|很快/.test(t)) r.tempo = 'fast';
  const sec = /(\d+)\s*秒/.exec(t), min = /(\d+)\s*分(鐘)?/.exec(t);
  if (sec) r.len = String(clamp(+sec[1], 10, 180));
  else if (min) r.len = String(clamp(+min[1] * 60, 10, 180));
  if (/人聲|哼唱|合唱|啦啦|有人在唱/.test(t)) r.vocal = true;
  if (/不要鼓|沒有鼓|不要節奏/.test(t)) r.drums = false;
  return r;
}
async function songAskClaude(text, sample) {
  const styles = Object.entries(SONG_STYLES).map(([k, s]) => k + '=' + s.name).join('、');
  const prompt = '你是配樂製作人。使用者描述想要的影片配樂，請挑最合適的設定。\n' +
    '風格 style 只能是：' + styles + '\n情緒 mood 只能是：' + SONG_MOODS.map(m => m[0] + '=' + m[1]).join('、') + '\n速度 tempo 只能是 auto、slow、fast。' +
    '\nvocal（加人聲合唱「啊～」）true/false；drums（要不要鼓）true/false。titles：兩個不同的歌名，每個 2 到 6 個字，台灣繁體中文，要有畫面感，不要用引號。' +
    '\n使用者說：「' + text + '」\n只回覆 JSON：{"style":"…","mood":"…","tempo":"…","vocal":false,"drums":true,"titles":["…","…"],"note":"一句話說明為什麼這樣配（台灣繁體中文）"}';
  const r = await sample.json(prompt, { cache: false, modelTier: 'quick' });
  if (!r || !SONG_STYLES[r.style]) throw new Error('format');
  return r;
}
function songTitle(rnd, style, mood, used) {
  const pool = (style === 'chinese' ? SONG_TITLES.chinese : SONG_TITLES[mood] || SONG_TITLES[{ pop: 'happy', lofi: 'chill', cinema: 'epic', edm: 'happy', acoustic: 'warm', piano: 'touch', corporate: 'happy', hiphop: 'chill', jazz: 'warm', kids: 'happy', rock: 'epic' }[style]]).filter(x => !used.includes(x));
  return songPick(rnd, pool.length ? pool : ['新曲']);
}

// ── 作品清單（只記設定，聲音要用時再合成；同樣的設定每次都合成出同一首） ──
function songSave() {
  try { localStorage.setItem('songs', JSON.stringify(SONG.list.slice(0, 12).map(s => { const o = { ...s }; delete o.wav; delete o.url; delete o.peaks; delete o.rendering; return o; }))); } catch (e) { /* 存不了就算了 */ }
}
try { SONG.list = JSON.parse(localStorage.getItem('songs') || '[]').filter(s => s && s.seed && SONG_STYLES[s.style]); } catch (e) { SONG.list = []; }
function songVideoLen() { return typeof totalDur === 'function' ? Math.round(totalDur()) : 0; }
function songSecs() {
  if (SONG.len === 'video') return clamp(songVideoLen() || 30, 8, 300);
  return +SONG.len || 30;
}
function songParams(s) {
  const lyr = s.singer && s.singer !== 'none' && s.lyricText ? songParseLyrics(s.lyricText) : [];
  if (!lyr.length) return s;
  return { ...s, lyrics: lyr, sing: typeof singFor === 'function' ? singFor(s.singer, s.male) : null };
}
async function songEnsure(s) {
  if (s.wav) return s;
  if (s.rendering) return s.rendering;
  s.rendering = (async () => {
    const r = await songRender(songParams(s), null);
    s.wav = songWav(r.L, r.R); s.url = URL.createObjectURL(s.wav); s.dur = r.dur; s.bpm = r.bpm;
    s.peaks = songPeaks(r.L, r.R, 160);
    s.rendering = null;
    return s;
  })();
  return s.rendering;
}
function songPeaks(L, R, n) {
  const out = [], step = Math.floor(L.length / n);
  for (let i = 0; i < n; i++) { let m = 0; for (let j = i * step; j < (i + 1) * step; j += 16) m = Math.max(m, Math.abs(L[j]), Math.abs(R[j])); out.push(m); }
  return out;
}
async function songGenerate() {
  if (SONG.busy) return;
  SONG.busy = true; SONG.note = ''; SONG.step = '正在構思…';
  stopSong();
  songPanel();
  try {
    const text = SONG.desc.trim();
    let titles = [];
    let cfg = { style: SONG.style, mood: SONG.mood, tempo: SONG.tempo, vocal: SONG.vocal, drums: SONG.drums };
    if (text) {
      let sample = null;
      if (window.claude && window.claude.use) { try { sample = await window.claude.use('sample'); } catch (e) { sample = null; } }
      if (sample && SONG.picked !== 'again') {
        SONG.step = 'AI 正在依描述挑風格…'; songPanel();
        try {
          const r = await songAskClaude(text, sample);
          if (!SONG.manual) cfg = { style: r.style, mood: SONG_MOODS.some(m => m[0] === r.mood) ? r.mood : 'auto', tempo: ['auto', 'slow', 'fast'].includes(r.tempo) ? r.tempo : 'auto', vocal: !!r.vocal, drums: r.drums !== false };
          titles = Array.isArray(r.titles) ? r.titles.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 12)) : [];
          SONG.note = typeof r.note === 'string' ? r.note : '';
          Object.assign(SONG, cfg); SONG.engine = 'claude';
        } catch (e) { /* 改用關鍵字 */ }
      }
    }
    const secs = songSecs(), made = [], base = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
    // 有人唱的話只做一首（唱歌要比較久）；純音樂兩首同時合成
    const singing = SONG.singer !== 'none' && songParseLyrics(SONG.lyricText).length > 0;
    if (SONG.singer !== 'none' && !singing) toast('還沒有歌詞，這次先做純音樂。可以按「AI 幫我寫歌詞」。', 5000);
    for (let k = 0; k < (singing ? 1 : 2); k++) {
      const seed = (base + k * 7919) >>> 0, rnd = songRng(seed ^ 0x55aa);
      const title = SONG.title.trim() ? SONG.title.trim() + (k ? ' II' : '') : titles[k] || songTitle(rnd, cfg.style, cfg.mood === 'auto' ? '' : cfg.mood, made.map(m => m.title));
      made.push({ id: 's' + seed, seed, title, desc: text, style: cfg.style, mood: cfg.mood, tempo: cfg.tempo, lead: SONG.lead, end: SONG.end, secs, drums: cfg.drums, bass: SONG.bass, melody: SONG.melody, vocal: singing ? false : cfg.vocal, made: Date.now() });
      if (singing) Object.assign(made[k], { singer: SONG.singer, male: SONG.male, lyricText: SONG.lyricText.trim() });
    }
    SONG.step = singing ? '正在作曲…' : '正在作曲（兩個版本）…'; songPanel();
    if (singing && typeof SING !== 'undefined') SING.fast = (navigator.hardwareConcurrency || 4) <= 4 || matchMedia('(pointer: coarse)').matches;
    await new Promise(r => setTimeout(r, 30));
    const pct = [0, 0], t0 = performance.now();
    await Promise.all(made.map(async (s, k) => {
      const p = songParams(s);
      const r = await songRender(p, st => {
        const m = /(\d+)%/.exec(st);
        if (singing) { SONG.step = st; songPanelStep(); return; }
        if (m) pct[k] = +m[1];
        SONG.step = /混音|調整/.test(st) && pct[0] + pct[1] >= 200 ? '正在混音…' : '正在演奏… ' + Math.round((pct[0] + pct[1]) / 2) + '%';
        songPanelStep();
      });
      if (p.singError) toast('歌手這次沒辦法唱（' + (/http|load|fetch/i.test(p.singError.message || '') ? '下載不到模型' : '這台裝置跑不動') + '），已改成樂器演奏旋律。', 7000);
      if (singing && typeof aiStatus === 'function') aiStatus(null);
      s.wav = songWav(r.L, r.R); s.url = URL.createObjectURL(s.wav); s.dur = r.dur; s.bpm = r.bpm; s.peaks = songPeaks(r.L, r.R, 160);
    }));
    SONG.lastSec = (performance.now() - t0) / 1000;
    SONG.list = made.concat(SONG.list).slice(0, 12);
    songSave();
    SONG.fresh = made.map(s => s.id);
  } catch (e) {
    toast('作曲失敗：' + (e.message || e), 5000);
  }
  SONG.busy = false; SONG.step = '';
  songPanel();
}

// ── 播放 ──
let songAudio = null, songRaf = 0;
function stopSong() {
  if (songAudio) songAudio.pause();
  SONG.playing = null;
  cancelAnimationFrame(songRaf);
}
async function toggleSong(s) {
  if (SONG.playing === s.id) { stopSong(); songPanel(); return; }
  stopSong();
  if (!s.wav) { s.loading = true; songPanel(); await songEnsure(s); s.loading = false; }
  if (!songAudio) songAudio = new Audio();
  songAudio.src = s.url; songAudio.currentTime = 0;
  SONG.playing = s.id;
  songAudio.onended = () => { SONG.playing = null; songPanel(); };
  try { await songAudio.play(); } catch (e) { SONG.playing = null; }
  songPanel();
  const tick = () => { if (SONG.playing !== s.id) return; songDrawWave(s); songRaf = requestAnimationFrame(tick); };
  tick();
}
function songDrawWave(s) {
  const cv = document.querySelector('canvas[data-wave="' + s.id + '"]');
  if (!cv) return;
  const r = cv.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(50, Math.round(r.width * dpr)), H = Math.max(20, Math.round(r.height * dpr));
  if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
  const x = cv.getContext('2d'), pk = s.peaks || [], n = pk.length || 80, bw = W / n;
  const prog = SONG.playing === s.id && songAudio && s.dur ? songAudio.currentTime / s.dur : -1;
  x.clearRect(0, 0, W, H);
  const gr = x.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, '#ff6f91'); gr.addColorStop(1, '#ffae7c');
  for (let i = 0; i < n; i++) {
    const v = pk.length ? Math.max(0.06, Math.min(1, pk[i] * 1.15)) : 0.15 + 0.1 * Math.sin(i * 0.7), hh = v * (H - 4);
    x.fillStyle = prog >= 0 && i / n <= prog ? gr : 'rgba(255,255,255,.22)';
    x.fillRect(i * bw + bw * 0.18, (H - hh) / 2, Math.max(1, bw * 0.64), hh);
  }
  const t = document.querySelector('[data-time="' + s.id + '"]');
  if (t) t.textContent = (prog >= 0 ? songFmt(songAudio.currentTime) + ' / ' : '') + songFmt(s.dur || s.secs);
}
const songFmt = t => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
function songCover(s, size) {
  const cv = mk(size, size), x = cv.getContext('2d'), st = SONG_STYLES[s.style], rnd = songRng(s.seed ^ 0x1234);
  const g = x.createLinearGradient(0, 0, size, size); g.addColorStop(0, st.col[0]); g.addColorStop(1, st.col[1]);
  x.fillStyle = g; x.fillRect(0, 0, size, size);
  x.globalCompositeOperation = 'overlay';
  for (let i = 0; i < 5; i++) { x.fillStyle = 'rgba(255,255,255,' + (0.08 + rnd() * 0.18) + ')'; x.beginPath(); x.arc(rnd() * size, rnd() * size, size * (0.15 + rnd() * 0.45), 0, Math.PI * 2); x.fill(); }
  x.globalCompositeOperation = 'source-over';
  x.strokeStyle = 'rgba(255,255,255,.55)'; x.lineWidth = size / 60; x.lineCap = 'round';
  const bars = 9;
  for (let i = 0; i < bars; i++) { const hh = size * (0.12 + rnd() * 0.3), xx = size * (0.2 + i * 0.6 / (bars - 1)); x.beginPath(); x.moveTo(xx, size * 0.72 - hh / 2); x.lineTo(xx, size * 0.72 + hh / 2); x.stroke(); }
  return cv;
}
function songFile(s) { return new File([s.wav], s.title + '.wav', { type: 'audio/wav' }); }
async function songUse(s, target) {
  if (!s.wav) { toast('正在準備音樂…'); await songEnsure(s); }
  stopSong();
  const file = songFile(s), meta = { title: s.title + '（AI 作曲）', credit: '' };
  rememberMusic(file, meta);
  SONG.back = null;
  if (target === 'auto') {
    AU.music = file; AU.musicMeta = meta;
    setMode('auto');
    toast('已放進智能剪輯的配樂', 3000);
    return;
  }
  setMode('video');
  pause();
  setMusicFile(file, meta);
  V.music.fadeOut = s.end === 'fade';
  rebuildTL(); vPanel();
  toast(V.clips.length ? '已放進配樂軌，可以在右邊調音量' : '已放進配樂軌，接著加入影片或照片', 4000);
}
async function songDownload(s) {
  if (!s.wav) { toast('正在準備音樂…'); await songEnsure(s); }
  saveFile(s.title + '.wav', s.wav);
}
function songAgain(s) {
  // 用同樣的設定再寫一首相似的
  Object.assign(SONG, { style: s.style, mood: s.mood, tempo: s.tempo, lead: s.lead || 'auto', end: s.end, drums: s.drums, bass: s.bass, melody: s.melody, vocal: s.vocal, desc: s.desc || '', picked: 'again' });
  SONG.len = ['15', '30', '60', '120'].includes(String(s.secs)) ? String(s.secs) : SONG.len;
  songGenerate().then(() => { SONG.picked = ''; });
}
// 從手動剪輯或智能剪輯的配樂視窗跳過來：做好後一鍵帶回去
function openSongFrom(target) {
  $('#dlg').hidden = true;
  stopMusicPreview();
  SONG.back = target; SONG.page = 'music';
  if (target === 'video' && songVideoLen() >= 5) SONG.len = 'video';
  if (target === 'auto' && /^\d+$/.test(AU.length)) SONG.len = AU.length;
  setMode('music');
}

// ── 畫面 ──
let songStepEl = null;
// AI 寫歌詞：Claude 版照描述寫；獨立網址照描述挑主題，用寫好的歌詞範本
async function songWriteLyrics() {
  if (SONG.writing) return;
  SONG.writing = true; songPanel();
  const desc = SONG.desc.trim();
  let text = '';
  try {
    let sample = null;
    if (window.claude && window.claude.use) { try { sample = await window.claude.use('sample'); } catch (e) { sample = null; } }
    if (sample && desc) {
      try {
        const r = await sample.json('幫我寫一首短歌的歌詞，主題：「' + desc + '」。用台灣繁體中文，口語、好唱、押韻。主歌 4 句、副歌 4 句，每句 6～10 個字，不要標點符號。只回覆 JSON：{"title":"歌名","verse":["","","",""],"chorus":["","","",""]}');
        const clean = a => (Array.isArray(a) ? a : []).map(x => String(x).replace(/[，。！？、,.!?\s]/g, '').slice(0, 12)).filter(Boolean).slice(0, 4);
        const v = clean(r && r.verse), ch = clean(r && r.chorus);
        if (v.length >= 2 && ch.length >= 2) { text = '[主歌]\n' + v.join('\n') + '\n[副歌]\n' + ch.join('\n'); if (r.title && !SONG.title.trim()) SONG.title = String(r.title).slice(0, 12); }
      } catch (e) { text = ''; }
    }
    if (!text && typeof MV_THEMES !== 'undefined') {
      const theme = Object.keys(MV_THEMES).find(k => MV_THEMES[k].re && MV_THEMES[k].re.test(desc)) || 'daily';
      text = mvTemplateLyrics(theme, Date.now() >>> 0);
      if (!desc) toast('在第 1 步寫下主題（例如：畢業旅行、阿嬤生日），歌詞會更貼近', 4500);
    }
  } finally { SONG.writing = false; }
  if (text) SONG.lyricText = text;
  songPanel();
}
function songPanelStep() { if (songStepEl) songStepEl.textContent = SONG.step; }
function songPanel() {
  const el = $('#musicInner');
  if (!el) return;
  const keepScroll = $('#music').scrollTop;
  el.replaceChildren();
  // 上方切換：AI 生成 MV／只要音樂
  el.append(h('div', { class: 'song-tabs', role: 'tablist' }, [['mv', 'AI 生成 MV'], ['music', '只要音樂']].map(([k, label]) => h('button', {
    role: 'tab', 'aria-selected': String(SONG.page === k), text: label, onclick: () => { if (SONG.page !== k) { SONG.page = k; stopSong(); songPanel(); $('#music').scrollTop = 0; } }
  }))));
  if (SONG.page === 'mv' && typeof mvPanel === 'function') { mvPanel(el); $('#music').scrollTop = keepScroll; return; }
  const card = (title, hint, cls) => { const c = h('section', { class: 'auto-card' + (cls ? ' ' + cls : '') }, title ? h('h2', { text: title }) : null, hint ? h('p', { text: hint }) : null); el.append(c); return c; };
  el.append(h('div', { class: 'song-hero' },
    h('h1', { text: 'AI 作曲' }),
    h('p', { class: 'home-lead', text: '說說想要的感覺，或挑風格和情緒，一次寫出兩首原創配樂。不用下載、沒有版權問題，做好可以直接放進影片。' })));
  if (SONG.back) {
    el.append(h('div', { class: 'song-back' }, h('span', { text: SONG.back === 'auto' ? '做好後按「用在智能剪輯」，會帶回剛才的設定。' : '做好後按「用在手動剪輯」，會直接放進配樂軌。' }),
      h('button', { class: 'btn small', text: '返回', onclick: () => { const b = SONG.back; SONG.back = null; stopSong(); setMode(b); } })));
  }
  // 1 描述
  let c = card('1　想要什麼樣的音樂？', null, 'song-desc');
  const ta = h('textarea', { id: 'songDesc', rows: 2, maxlength: 200, placeholder: '例如：週末露營 Vlog，輕快的木吉他，溫暖開心' });
  ta.value = SONG.desc;
  const hintLine = h('p', { class: 'song-auto' });
  const syncHint = () => {
    const r = songParse(ta.value), bits = [];
    if (r.style) bits.push('風格「' + SONG_STYLES[r.style].name + '」');
    if (r.mood) bits.push('情緒「' + SONG_MOODS.find(m => m[0] === r.mood)[1] + '」');
    if (r.len) bits.push(r.len + ' 秒');
    hintLine.textContent = bits.length ? '已幫你選好：' + bits.join('、') : '';
    hintLine.hidden = !bits.length;
  };
  // 打字時只更新下面的選擇，不重畫輸入框（中文輸入法組字中也不打斷）
  const applyDesc = () => {
    SONG.desc = ta.value; SONG.manual = false;
    const r = songParse(ta.value);
    let changed = false;
    for (const k of ['style', 'mood', 'tempo', 'len', 'vocal', 'drums']) if (r[k] != null && SONG[k] !== r[k]) { SONG[k] = r[k]; changed = true; }
    syncHint();
    if (changed) { fillStyles(); fillOpts(); fillMore(); }
  };
  ta.addEventListener('input', e => { if (!e.isComposing) applyDesc(); else SONG.desc = ta.value; });
  ta.addEventListener('compositionend', applyDesc);
  c.append(ta, hintLine);
  syncHint();
  c.append(h('div', { class: 'song-ideas' }, h('span', { text: '靈感：' }), SONG_INSPIRE.map(t => h('button', { class: 'chip-mini', text: t, onclick: () => { ta.value = t; applyDesc(); } }))));
  // 2 風格
  c = card('2　風格');
  const styleBox = h('div', { class: 'song-styles' });
  c.append(styleBox);
  const fillStyles = () => styleBox.replaceChildren(...Object.entries(SONG_STYLES).map(([k, s]) => h('button', {
    class: 'song-style', 'aria-pressed': String(SONG.style === k), style: '--c1:' + s.col[0] + ';--c2:' + s.col[1],
    onclick: () => { SONG.style = k; SONG.manual = true; fillStyles(); }
  }, h('i'), h('strong', { text: s.name }), h('span', { text: s.desc }))));
  fillStyles();
  // 3 情緒與長度
  c = card('3　情緒與長度');
  const optBox = h('div', { class: 'song-opts' });
  c.append(optBox);
  const fillOpts = () => {
    optBox.replaceChildren();
    optBox.append(h('h3', { text: '情緒' }));
    chips(optBox, SONG_MOODS, SONG.mood, v => { SONG.mood = v; SONG.manual = true; });
    optBox.append(h('h3', { text: '長度' }));
    const vl = songVideoLen(), lens = [['15', '15 秒'], ['30', '30 秒'], ['60', '1 分鐘'], ['120', '2 分鐘']];
    if (vl >= 5) lens.push(['video', '跟剪輯一樣（' + songFmt(vl) + '）']);
    if (SONG.len === 'video' && vl < 5) SONG.len = '30';
    if (!lens.some(l => l[0] === SONG.len)) lens.push([SONG.len, SONG.len + ' 秒']);
    chips(optBox, lens, SONG.len, v => { SONG.len = v; });
  };
  fillOpts();
  const more = group(c, 'song.more', '更多選項'), moreBox = h('div', { class: 'song-opts' });
  more.append(moreBox);
  const fillMore = () => {
    moreBox.replaceChildren();
    moreBox.append(h('h3', { text: '速度' }));
    chips(moreBox, [['auto', '自動'], ['slow', '慢一點'], ['fast', '快一點']], SONG.tempo, v => { SONG.tempo = v; });
    moreBox.append(h('h3', { text: '主旋律樂器' }));
    chips(moreBox, SONG_LEADS, SONG.lead, v => { SONG.lead = v; });
    moreBox.append(h('h3', { text: '要哪些聲部' }));
    moreBox.append(h('div', { class: 'chips' }, [['drums', '鼓組'], ['bass', '低音'], ['melody', '主旋律'], ['vocal', '人聲合唱「啊～」']].map(([k, label]) => h('button', {
      class: 'btn', 'aria-pressed': String(!!SONG[k]), text: label, onclick: e => { SONG[k] = !SONG[k]; e.currentTarget.setAttribute('aria-pressed', String(SONG[k])); }
    }))));
    moreBox.append(h('h3', { text: '結尾' }));
    chips(moreBox, [['end', '完整收尾'], ['fade', '慢慢淡出']], SONG.end, v => { SONG.end = v; });
  };
  fillMore();
  const ti = h('input', { type: 'text', id: 'songTitle', maxlength: 20, placeholder: '不填會自動取名' });
  ti.value = SONG.title; ti.addEventListener('input', () => { SONG.title = ti.value; });
  more.append(h('label', { class: 'field', for: 'songTitle' }, '歌名', ti));
  // 4 歌詞與演唱
  c = card('4　要不要唱歌？');
  chips(c, [['none', '純音樂'], ['ai', 'AI 歌手唱'], ['tts', '調音歌手唱']], SONG.singer, v => { SONG.singer = v; songPanel(); });
  if (SONG.singer !== 'none') {
    const ly = h('textarea', { id: 'songLyrics', rows: 6, maxlength: 600, placeholder: '[主歌]\n每一行是一句，一句 4～12 個字\n[副歌]\n副歌會重複、比較高' });
    ly.value = SONG.lyricText;
    ly.addEventListener('input', () => { SONG.lyricText = ly.value; });
    c.append(h('label', { class: 'field', for: 'songLyrics' }, '歌詞', ly));
    c.append(h('button', { class: 'btn wide', disabled: SONG.writing || SONG.busy, text: SONG.writing ? '正在寫歌詞…' : 'AI 幫我寫歌詞（照上面的描述）', onclick: songWriteLyrics }));
    if (SONG.singer === 'tts') chips(c, [['f', '女聲'], ['m', '男聲']], SONG.male ? 'm' : 'f', v => { SONG.male = v === 'm'; });
    if (window.claude && window.claude.use) c.append(h('p', { class: 'warn', text: '演唱要下載歌手模型，只有在獨立網址能用。在這裡會改成樂器演奏旋律。' }));
    c.append(h('p', { class: 'hint', text: SONG.singer === 'ai' ? 'AI 歌手（幻晓伊）唱得比較自然。第一次要下載約 85MB，唱一首大約 1 到 3 分鐘，建議用電腦。有人唱時每次只做一首。' : '調音歌手用語音念出每個字再調成旋律，像機器人在唱，速度快、手機也能用。' }));
  }
  // 開始
  const go = h('section', { class: 'auto-card auto-go song-go' });
  go.append(h('button', { class: 'btn primary wide big', disabled: SONG.busy, text: SONG.busy ? '作曲中…' : '開始作曲', onclick: songGenerate }));
  if (SONG.busy) {
    songStepEl = h('p', { class: 'song-step', text: SONG.step });
    go.append(h('div', { class: 'progress song-prog' }, h('div')), songStepEl);
  } else {
    songStepEl = null;
    go.append(h('p', { text: '每次會寫兩首不同的版本，挑喜歡的用。' + (window.claude ? 'Claude 版會先讓 AI 讀懂你的描述再選風格。' : '') }));
  }
  if (SONG.note) go.append(h('p', { class: 'song-note', text: 'AI：' + SONG.note }));
  el.append(go);
  // 作品
  if (SONG.busy) {
    el.append(h('h2', { class: 'home-sub', text: '我的作品' }));
    const sk = h('div', { class: 'song-list' });
    for (let i = 0; i < 2; i++) sk.append(h('div', { class: 'song-card skeleton' }, h('div', { class: 'song-cover' }), h('div', { class: 'song-meta' }, h('strong', { text: '作曲中…' }), h('span', { text: SONG_STYLES[SONG.style].name }))));
    el.append(sk);
  }
  if (SONG.list.length) {
    if (!SONG.busy) el.append(h('h2', { class: 'home-sub', text: '我的作品' }));
    const list = h('div', { class: 'song-list' });
    for (const s of SONG.list) list.append(songCardEl(s));
    el.append(list);
    el.append(h('p', { class: 'home-drop', text: '音樂是這裡用程式即時編曲合成的原創曲，可以免費用在任何影片（含商業用途）。作品清單只存在這台裝置。' }));
  }
  $('#music').scrollTop = keepScroll;
  requestAnimationFrame(() => SONG.list.forEach(songDrawWave));
}
function songCardEl(s) {
  const st = SONG_STYLES[s.style], playing = SONG.playing === s.id;
  const cover = songCover(s, 160); cover.className = 'song-cover';
  const play = h('button', { class: 'song-play', 'aria-label': playing ? '暫停' : '播放', title: playing ? '暫停' : '播放', onclick: () => toggleSong(s) });
  play.innerHTML = s.loading ? '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" stroke-dasharray="30 60"/></svg>' : playing ? '<svg viewBox="0 0 24 24"><path d="M8 5v14M16 5v14"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M8 5l11 7-11 7z"/></svg>';
  const wave = h('canvas', { class: 'song-wave', 'data-wave': s.id });
  wave.addEventListener('click', e => {
    if (SONG.playing !== s.id || !songAudio) { toggleSong(s); return; }
    const r = wave.getBoundingClientRect(); songAudio.currentTime = clamp((e.clientX - r.left) / r.width, 0, 0.999) * (s.dur || 1);
  });
  const mood = SONG_MOODS.find(m => m[0] === s.mood);
  const tags = [st.name, s.mood !== 'auto' && mood ? mood[1] : null, s.bpm ? s.bpm + ' BPM' : null, s.vocal ? '人聲合唱' : null, s.singer === 'ai' ? 'AI 歌手演唱' : s.singer === 'tts' ? '調音歌手演唱' : null].filter(Boolean);
  const isNew = SONG.fresh && SONG.fresh.includes(s.id);
  const back = SONG.back;
  const btn = (cls, text, fn, title) => h('button', { class: 'btn small' + (cls ? ' ' + cls : ''), text, title: title || text, onclick: fn });
  return h('article', { class: 'song-card' + (isNew ? ' new' : '') + (playing ? ' playing' : '') },
    h('div', { class: 'song-cover-wrap' }, cover, play),
    h('div', { class: 'song-meta' },
      h('div', { class: 'song-title' }, h('strong', { text: s.title }), isNew ? h('em', { text: '新' }) : null),
      h('span', { class: 'song-tags', text: tags.join('・') }),
      s.desc ? h('span', { class: 'song-desc-line', text: '「' + s.desc + '」' }) : null),
    h('div', { class: 'song-wave-row' }, wave, h('span', { class: 'song-time', 'data-time': s.id, text: songFmt(s.dur || s.secs) })),
    h('div', { class: 'song-actions' },
      btn(back !== 'auto' ? 'primary' : '', '用在手動剪輯', () => songUse(s, 'video'), '放進手動剪輯的配樂軌'),
      btn(back === 'auto' ? 'primary' : '', '用在智能剪輯', () => songUse(s, 'auto'), '當作智能剪輯的配樂'),
      btn('', '下載', () => songDownload(s), '存成 WAV 音樂檔'),
      btn('', '再寫一首像這樣的', () => songAgain(s), '用同樣的風格和設定，再寫兩首新的'),
      btn('ghost', '刪除', () => { if (SONG.playing === s.id) stopSong(); if (s.url) URL.revokeObjectURL(s.url); SONG.list = SONG.list.filter(x => x !== s); songSave(); songPanel(); }, '從作品清單移除')));
}

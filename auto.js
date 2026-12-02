// 智能剪輯：使用者丟素材、選風格和比例，程式自動排出一支影片（結果放進「手動剪輯」，可以再微調或直接匯出）
// 這裡的「智能」是規則加分析：聽聲音挑影片裡最有內容的片段、抓配樂節拍來決定每段長度、
// 依風格套轉場／濾鏡／鏡頭推移。不是生成式 AI，不會憑空產生畫面。
const AUTO_STYLES = [
  ['vlog', '旅行 Vlog', '節奏適中，滑入、上推、淡化交替，色調清新', { d: [2, 3], trans: ['slide', 'fade', 'up', 'push'], filter: 'fresh', kb: 'alt', vig: 0, anim: 'up' }],
  ['photo3d', '3D 立體相冊', 'AI 讓照片變立體，鏡頭在景物間慢慢移動，適合風景、旅行、人像', { d: [3, 3.8], trans: ['fade', 'zoomthru', 'blur'], filter: 'fresh', kb: '3d', vig: 10, anim: 'fade' }],
  ['energetic', '活力快剪', '每段很短，閃白、甩鏡快速切換，畫面跟著震動，適合運動、派對', { d: [1.2, 2], trans: ['whip', 'flash', 'push', 'zoom'], filter: 'vivid', kb: 'alt', vig: 0, anim: 'pop', fx: ['shake', 'none'] }],
  ['warm', '溫馨回憶', '每段停留久一點，慢慢推近，暖色漏光，適合家庭、紀念', { d: [3, 4], trans: ['fade', 'burn'], filter: 'warm', kb: 'alt', vig: 20, anim: 'fade', fx: 'leak' }],
  ['cinematic', '電影感', '膠片色調、電影黑邊加暗角，沉穩', { d: [2.8, 3.6], trans: ['fade', 'blur', 'burn'], filter: 'film', kb: 'in', vig: 45, anim: 'fade', fx: 'bars' }],
  ['beat', '動感卡點', '跟著節拍跳動，穿越、旋轉、閃白轉場，適合短影音', { d: [0.9, 1.4], trans: ['zoomthru', 'flash', 'spin', 'whip'], filter: 'vivid', kb: 'none', vig: 0, anim: 'pop', fx: 'pulse' }],
  ['glitch', '潮流故障', '畫面不時故障閃爍，紅藍分離，適合潮流、街頭、科技', { d: [1.3, 2], trans: ['glitch', 'whip', 'flash'], filter: 'cool', kb: 'alt', vig: 10, anim: 'pop', fx: 'glitch' }],
  ['retro', '復古錄影帶', 'VHS 掃描線和色偏，像老錄影帶，適合懷舊、生活紀錄', { d: [2.2, 3], trans: ['blinds', 'glitch', 'fade'], filter: 'vintage', kb: 'alt', vig: 25, anim: 'type', fx: 'vhs' }],
  ['film', '膠片紀錄', '膠片顆粒、刮痕和漏光，像底片拍的，適合旅行、人像', { d: [2.5, 3.2], trans: ['burn', 'fade'], filter: 'film', kb: 'alt', vig: 30, anim: 'fade', fx: 'grain' }],
  ['dreamy', '夢幻柔光', '柔焦光暈加漂浮光斑，模糊、圓形轉場，適合婚禮、女孩日常', { d: [2.8, 3.6], trans: ['blur', 'circle', 'fade'], filter: 'sweet', kb: 'in', vig: 0, anim: 'fade', fx: ['dream', 'bokeh'] }],
  ['luxury', '高級質感', '慢節奏，星光閃爍、模糊轉場，適合商品、空間、精品', { d: [3, 4], trans: ['blur', 'fade', 'circle'], filter: 'film', kb: 'in', vig: 30, anim: 'fade', fx: 'sparkle' }],
  ['winter', '冬日飄雪', '冷色調加飄雪，適合聖誕、冬天出遊', { d: [2.5, 3.2], trans: ['fade', 'blur'], filter: 'cool', kb: 'alt', vig: 15, anim: 'fade', fx: 'snow' }],
  ['clean', '簡潔', '不加濾鏡和轉場，只把素材乾淨地接起來', { d: [2.5, 3], trans: ['none'], filter: 'none', kb: 'none', vig: 0, anim: 'none' }]
];
const AU = {
  items: [], style: 'vlog', trans: 'style', aspect: '9:16', length: 'auto', order: 'added',
  music: null, musicMeta: null, beat: true, title: '', ending: '', audio: 'low', captions: true, busy: false,
  prod: 'none', extend: null, fx: 'style', fxSet: null, cmd: '', cmdNote: '', pace: 1, filterSet: null, kbSet: null, songReq: null, orderIdx: null
};

// 轉場：跟著風格、全部同一種、或每段隨機換（不會連續兩段一樣）
const AUTO_TRANS = [['style', '跟著風格'], ['mix', '每段隨機'], ['none', '不要轉場']].concat(V_TRANS.filter(x => x[0] !== 'none'));
// 特效：跟著風格、不要、或全部同一種
const AUTO_FX = [['style', '跟著風格']].concat(V_FX);
function autoFxFor(i, st) {
  const v = AU.fxSet || (AU.fx !== 'style' ? AU.fx : st.fx || 'none');
  return Array.isArray(v) ? v[i % v.length] : v;
}
function autoTransFor(i, st, prev) {
  if (!i) return 'none';
  if (AU.trans === 'style') return st.trans[(i - 1) % st.trans.length];
  if (AU.trans !== 'mix') return AU.trans;
  const pool = V_TRANS.map(x => x[0]).filter(t => t !== 'none' && t !== prev);
  return pool[Math.floor(Math.random() * pool.length)];
}
try { const t = localStorage.getItem('autoTrans'); if (t && AUTO_TRANS.some(x => x[0] === t)) AU.trans = t; const f = localStorage.getItem('autoFx'); if (f && AUTO_FX.some(x => x[0] === f)) AU.fx = f; } catch (e) { /* 略過 */ }
function addAutoFiles(files) {
  let skipped = 0;
  for (const f of files) {
    if (f.type.startsWith('image/') || f.type.startsWith('video/')) AU.items.push({ file: f, url: URL.createObjectURL(f), kind: f.type.startsWith('video/') ? 'video' : 'image' });
    else if (f.type.startsWith('audio/')) { AU.music = f; AU.musicMeta = null; }
    else skipped++;
  }
  if (skipped) toast('有 ' + skipped + ' 個檔案不是圖片、影片或音樂，已略過');
  autoPanel();
}

// 把聲音切成每 hop 個取樣一格，算每一格的音量
function energyEnvelope(a, hop) {
  const n = Math.floor(a.length / hop), env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let j = i * hop, e = j + hop; j < e; j += 4) s += a[j] * a[j];
    env[i] = Math.sqrt(s / (hop / 4));
  }
  return env;
}
// 抓配樂的節拍：看音量突然變大的時間點，找出最常重複的間隔。回傳一拍幾秒，抓不到回傳 0
async function detectBeat(file) {
  const a = await decodeAudio16k(file);
  if (!a || a.length < 16000 * 4) return 0;
  const hop = 256, hopSec = hop / 16000, env = energyEnvelope(a.subarray(0, Math.min(a.length, 16000 * 60)), hop);
  const on = new Float32Array(env.length);
  for (let i = 1; i < env.length; i++) on[i] = Math.max(0, env[i] - env[i - 1]);
  let best = 0, bestScore = 0;
  const lo = Math.round(60 / 180 / hopSec), hi = Math.round(60 / 70 / hopSec);
  for (let lag = lo; lag <= hi; lag++) {
    let s = 0;
    for (let i = lag; i < on.length; i++) s += on[i] * on[i - lag];
    if (s > bestScore) { bestScore = s; best = lag; }
  }
  return best ? best * hopSec : 0;
}
// 從一支影片裡挑 k 段長度 len 的片段：優先聲音比較有內容的地方，沒有聲音就取中間
async function pickSegments(c, len, k) {
  const D = c.srcDur;
  if (D <= len + 0.2) return [0];
  let env = null;
  try {
    if (c.file && c.file.size < 400e6) { const a = await decodeAudio16k(c.file); if (a) env = energyEnvelope(a, 4000); }
  } catch (e) { env = null; }
  const step = 0.25, nWin = Math.floor((D - len) / step) + 1, score = new Float32Array(nWin);
  let mx = 1e-6;
  if (env) for (let i = 0; i < env.length; i++) if (env[i] > mx) mx = env[i];
  for (let w = 0; w < nWin; w++) {
    const s = w * step, mid = (s + len / 2) / D;
    let e = 0, cnt = 0;
    if (env) for (let i = Math.floor(s / 0.25); i < Math.min(env.length, Math.ceil((s + len) / 0.25)); i++) { e += env[i]; cnt++; }
    // 稍微偏好中段（開頭結尾常是拿起、放下鏡頭的晃動）
    score[w] = (cnt ? e / cnt / mx : 0) + 0.2 * (1 - Math.abs(mid - 0.5) * 2);
  }
  const picked = [];
  for (let n = 0; n < k; n++) {
    let bi = -1, bs = -1;
    for (let w = 0; w < nWin; w++) {
      if (picked.some(p => Math.abs(p - w * step) < len)) continue;   // 不跟已經選的片段重疊
      if (score[w] > bs) { bs = score[w]; bi = w; }
    }
    if (bi < 0) break;
    picked.push(bi * step);
  }
  return picked.sort((p, q) => p - q);
}

async function runAutoEdit() {
  if (AU.busy) return;
  if (!AU.items.length) { toast('先加入照片或影片'); return; }
  AU.busy = true;
  autoPanel();
  if (AU.quick) { AU.fxSet = null; AU.filterSet = null; AU.kbSet = null; AU.songReq = null; }
  else if (AU.cmd.trim()) {
    let r = null;
    const sample = typeof mvClaude === 'function' ? await mvClaude() : null;
    if (sample) { aiStatus('AI 正在看素材、理解你的要求…', 1); try { r = await autoAskClaude(AU.cmd.trim(), sample); } catch (e) { r = null; } aiStatus(null); }
    if (!r) r = autoParseCmd(AU.cmd);
    const said = autoApplyCmd(r);
    AU.cmdNote = (r.summary ? r.summary + '（' : '') + (said ? 'AI 理解成：' + said : '這句話裡沒有找到可以設定的項目，照下面選的設定剪') + (r.summary ? '）' : '');
    autoPanel();
  } else { AU.extend = null; AU.fxSet = null; AU.pace = 1; AU.filterSet = null; AU.kbSet = null; AU.songReq = null; AU.orderIdx = null; AU.cmdNote = ''; }
  const st = AUTO_STYLES.find(s => s[0] === AU.style)[3], sttWas = STT.auto, skipped = [];
  try {
    pause();
    if (V.music) V.music.el.pause();
    for (const v of V.voices) v.el.pause();
    V.clips = []; V.texts = []; V.music = null; V.voices = []; V.sel = V.selText = V.selVoice = null; V.t = 0; V.mv = null;
    V.aspect = AU.aspect;
    STT.auto = false;   // 字幕等片段挑好之後再處理，這裡先不要自動跑
    let items = AU.items.slice();
    if (AU.orderIdx && AU.orderIdx.length) { const rest = items.filter((_, i) => !AU.orderIdx.includes(i)); items = AU.orderIdx.map(i => AU.items[i]).filter(Boolean).concat(rest); }
    else if (AU.order === 'time') items.sort((a, b) => a.file.lastModified - b.file.lastModified);
    else if (AU.order === 'random') for (let i = items.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [items[i], items[j]] = [items[j], items[i]]; }
    for (let i = 0; i < items.length; i++) {
      const f = items[i].file;
      aiStatus('正在讀取素材 ' + (i + 1) + ' / ' + items.length + '…', i / items.length * 0.5);
      try {
        if (items[i].kind === 'video') await addVideoFile(f);
        else { const cv = items[i].cv || (items[i].cv = await fileToCanvas(f, 3840)); V.clips.push(newClip('image', cv, f.name, 3, thumbOf(cv, cv.width, cv.height))); V.clips[V.clips.length - 1].srcItem = items[i]; }
      } catch (e) { skipped.push(f.name); }
    }
    if (!V.clips.length) throw new Error('empty');

    let beat = 0;
    // 指令裡要配樂、又還沒有選音樂：照預計的長度 AI 作一首
    if (AU.songReq && !AU.music && typeof songRender === 'function') {
      const T0 = AU.length === 'auto' ? 0 : +AU.length, est = T0 || V.clips.length * (st.d[0] + st.d[1]) / 2 * AU.pace;
      aiStatus('正在作配樂…', 0.52);
      try {
        const sr = await songRender({ seed: (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0, style: AU.songReq.style, mood: AU.songReq.mood, tempo: AU.pace > 1.2 ? 'slow' : AU.pace < 0.85 ? 'fast' : 'auto', lead: 'auto', end: 'fade', secs: Math.max(10, Math.round(est + 2)), drums: true, bass: true, melody: true });
        const name = 'AI 配樂（' + SONG_STYLES[AU.songReq.style].name + '）';
        AU.music = new File([songWav(sr.L, sr.R)], name + '.wav', { type: 'audio/wav' }); AU.musicMeta = { title: name, credit: '' };
        AU.songBeat = sr.beat;
        if (typeof rememberMusic === 'function') rememberMusic(AU.music, AU.musicMeta);
      } catch (e) { AU.music = null; }
      AU.songReq = null;
    }
    if (AU.music) {
      setMusicFile(AU.music, AU.musicMeta);
      V.music.fadeOut = true; V.music.vol = 0.7;
      if (AU.beat) {
        aiStatus('正在分析音樂節拍…', 0.55);
        if (AU.songBeat && AU.musicMeta && /^AI 配樂/.test(AU.musicMeta.title)) beat = AU.songBeat;
        else { try { beat = await detectBeat(AU.music); } catch (e) { beat = 0; } }
      }
    }
    // 每一段的長度：指定總長就平均分，否則照風格；有節拍就對齊到拍子上
    const src = V.clips.slice(), n = src.length, T = AU.length === 'auto' ? 0 : +AU.length;
    const base = T ? clamp(T / n, 0.8, 8) : (st.d[0] + st.d[1]) / 2 * AU.pace;
    const minBeat = beat ? beat * (beat < 0.45 ? 2 : 1) : 0;
    const snap = x => (beat ? Math.max(minBeat, Math.round(x / beat) * beat) : x);
    const perVideo = T && n * base < T * 0.8 ? 3 : 1;   // 素材少、目標長：同一支影片多取幾段
    const out = [];
    for (let i = 0; i < n; i++) {
      const c = src[i], vary = T ? 0 : (i % 3 - 1) * (st.d[1] - st.d[0]) * 0.3;
      let len = snap(clamp(base + vary, 0.6, 8));
      if (c.kind === 'image') { c.out = len; out.push(c); continue; }
      aiStatus('正在挑選影片裡的精彩片段 ' + (i + 1) + ' / ' + n + '…', 0.6 + 0.35 * i / n);
      len = Math.min(len, c.srcDur);
      const starts = await pickSegments(c, len, Math.min(perVideo, Math.max(1, Math.floor(c.srcDur / (len * 1.5)))));
      starts.forEach((s0, j) => {
        const seg = j ? { ...c, id: ++vid, cap: { ...c.cap } } : c;
        seg.in = s0; seg.out = Math.min(c.srcDur, s0 + len);
        out.push(seg);
      });
    }
    // 指定了總長而素材太多：從後面拿掉，直到接近目標
    if (T) {
      let total = out.reduce((s, c) => s + clipDur(c), 0);
      while (out.length > 1 && total - clipDur(out[out.length - 1]) >= T - 0.3) total -= clipDur(out.pop());
    }
    const [ra, rb] = V_ASPECTS[AU.aspect];
    out.forEach((c, i) => {
      c.filter = AU.filterSet || st.filter; c.vig = st.vig;
      c.trans = autoTransFor(i, st, i ? out[i - 1].trans : 'none');
      c.kb = AU.kbSet || (st.kb === 'alt' ? (i % 2 ? 'out' : 'in') : st.kb);
      c.fx = autoFxFor(i, st);
      if (c.kb === '3d' && c.kind !== 'image') c.kb = 'in';
      // 直式素材放進橫式畫面（或反過來）時用模糊背景補滿，不要把主體裁掉一大半
      const sw = c.kind === 'video' ? c.el.videoWidth : c.el.width, sh = c.kind === 'video' ? c.el.videoHeight : c.el.height;
      c.fit = ra !== rb && (sw >= sh) !== (ra >= rb) ? 'blur' : 'cover';
      c.vol = AU.audio === 'mute' ? 0 : AU.music && AU.audio === 'low' ? 0.25 : 1;
    });
    // 3D 立體：每張照片算一次景深（同一張照片換模板重剪時不用重算）
    if (out.some(c => c.kb === '3d') && typeof p3Apply === 'function') {
      const r3 = await p3Apply(out);
      if (!r3.ok) toast('這裡下載不到景深模型，照片先用慢慢推近代替（3D 立體請用獨立網址）', 6000);
    } else out.forEach(c => { if (c.kb === '3d') c.kb = 'in'; });
    // 商品動態：每張商品照去背，做出浮起／景深／光澤
    if (AU.prod !== 'none' && typeof prodApply === 'function' && out.some(c => c.kind === 'image')) {
      const pr = await prodApply(out, AU.prod);
      if (AU.prod === 'float') out.forEach(c => { if (c.prod) c.filter = AU.filterSet || 'none'; });
      if (!pr.ok) toast('照片裡找不到明顯的商品，這次照一般方式剪', 5000);
      else if (pr.ok < pr.total) toast('有 ' + (pr.total - pr.ok) + ' 張找不到商品，照一般方式剪', 5000);
    }
    // 伸縮家具：收合的那張做出拉開的動畫，放最前面，接著淡入到展開的照片
    if (AU.extend && typeof prodPrepareExtend === 'function' && out.some(c => c.kind === 'image')) {
      const ex = AU.extend, imgs = out.filter(c => c.kind === 'image'), byIdx = i => (i == null ? null : out.find(c => c.srcItem && c.srcItem === AU.items[i]) || null);
      let closed = byIdx(ex.closed), open = byIdx(ex.open);
      if (closed && closed === open) open = null;
      if (!closed && open && imgs.length === 2) closed = imgs.find(c => c !== open);
      if (!closed) closed = imgs[0];
      if (!open && imgs.length === 2) open = imgs.find(c => c !== closed);
      let P = null;
      closed.extDir = ex.dir === 'left' ? 'left' : 'right';
      aiStatus('正在找出家具、補背景，準備拉開的動畫…（第一次要下載 AI 模型）', 0.3);
      try { P = await prodPrepareExtend(closed); } catch (e) { if (e.message === 'cancelled') throw e; P = null; }
      // 展開的實拍也找出家具：拉開後鏡頭移到跟它一樣的位置，淡化過去才會連貫
      if (P && open) { aiStatus('正在對齊展開後的照片…', 0.6); try { await prodPrepare(open); } catch (e) { if (e.message === 'cancelled') throw e; } }
      aiStatus(null);
      if (!P) toast('照片裡找不到明顯的家具，做不出拉開的動畫', 5000);
      else {
        const tr = out.map(c => c.trans);
        const rest = out.filter(c => c !== closed && c !== open);
        out.length = 0; out.push(closed); if (open) out.push(open); out.push(...rest);
        out.forEach((c, i) => { c.trans = tr[i]; });
        closed.prod = 'extend'; closed.kb = 'none'; closed.fit = 'cover'; closed.out = Math.max(closed.out, 5);
        if (open) { open.trans = 'fade'; open.transDur = 1.2; open.out = Math.max(open.out, 4.5); open.kb = 'none'; if (open.prodData) { open.prod = 'match'; open.matchFrom = closed; } }
      }
    }
    V.clips = out;
    const label = (c, text) => ({ id: ++vid, clip: c.id, at: c.kind === 'video' ? c.in : 0, dur: c.out - (c.kind === 'video' ? c.in : 0), text, pos: 'middle', size: 10, color: '#ffffff', anim: st.anim });
    if (AU.title.trim()) V.texts.push(label(out[0], AU.title.trim()));
    if (AU.ending.trim() && out.length > 1) V.texts.push(label(out[out.length - 1], AU.ending.trim()));

    STT.auto = sttWas;
    aiStatus(null);
    setMode('video');
    AU.made = true;   // 匯出後可以「換風格重剪」
    setVideoSize(); rebuildTL(); vPanel(); seek(0);
    vCommit();
    if (AU.captions) {
      STT.broken = false;
      const seen = new Set();
      for (const c of out) if (c.kind === 'video' && !seen.has(c.el)) { seen.add(c.el); queueCaptions(c); }
    }
    const total = totalDur();
    if (AU.quick) toast('已換成「' + AUTO_STYLES.find(s => s[0] === AU.style)[1] + '」', 3000);
    else toast('剪好了：' + out.length + ' 段、共 ' + total.toFixed(1) + ' 秒' + (beat ? '，已對齊音樂節拍' : '') + (skipped.length ? '（有 ' + skipped.length + ' 個檔案讀不了，已略過）' : '') + '。按「播放」預覽，滿意就按「匯出」。', 7000);
  } catch (e) {
    STT.auto = sttWas;
    aiStatus(null);
    toast(e.message === 'empty' ? '這些檔案都讀不了，可能是瀏覽器不支援的格式。' : '剪輯時發生問題：' + (e.message || '未知原因'), 5000);
  }
  AU.busy = false;
  autoPanel();
}

// 素材縮圖可以拖曳換順序：滑鼠直接拖；手指按住約 0.3 秒再拖（直接滑動是捲動頁面）
function sortableThumbs(grid, list, done) {
  let d = null, hold = null;
  const start = () => {
    d.on = true; d.el.classList.add('dragging'); grid.classList.add('sorting');
    try { grid.setPointerCapture(d.pid); } catch (e) { /* 略過 */ }
    if (navigator.vibrate) try { navigator.vibrate(15); } catch (e) { /* 略過 */ }
  };
  const end = apply => {
    clearTimeout(hold);
    if (!d) return;
    const x = d; d = null;
    x.el.classList.remove('dragging'); grid.classList.remove('sorting');
    if (!x.on) return;
    const to = [...grid.children].indexOf(x.el);
    if (apply && to >= 0 && to !== x.from) { const [it] = list.splice(x.from, 1); list.splice(to, 0, it); }
    done(apply && to !== x.from);
  };
  grid.addEventListener('touchmove', e => { if (d && d.on) e.preventDefault(); }, { passive: false });
  grid.addEventListener('contextmenu', e => e.preventDefault());
  grid.addEventListener('dragstart', e => e.preventDefault());
  grid.addEventListener('pointerdown', e => {
    const el = e.target.closest('.auto-thumb');
    if (!el || e.target.closest('button') || (e.pointerType === 'mouse' && e.button !== 0)) return;
    d = { el, from: [...grid.children].indexOf(el), x0: e.clientX, y0: e.clientY, pid: e.pointerId, on: false, touch: e.pointerType !== 'mouse' };
    if (d.touch) { const me = d; hold = setTimeout(() => { if (d === me) start(); }, 300); }
  });
  grid.addEventListener('pointermove', e => {
    if (!d) return;
    const moved = Math.hypot(e.clientX - d.x0, e.clientY - d.y0);
    if (!d.on) {
      if (d.touch) { if (moved > 10) { clearTimeout(hold); d = null; } return; }
      if (moved < 6) return;
      start();
    }
    const over = document.elementFromPoint(e.clientX, e.clientY), t = over && over.closest('.auto-thumb');
    if (t && t !== d.el && t.parentElement === grid) {
      const kids = [...grid.children];
      if (kids.indexOf(t) > kids.indexOf(d.el)) t.after(d.el); else t.before(d.el);
    }
  });
  grid.addEventListener('pointerup', () => end(true));
  grid.addEventListener('pointercancel', () => end(false));
}
function autoPanel() {
  const el = $('#autoInner');
  if (!el) return;
  el.replaceChildren();
  const card = (title, hint) => { const c = h('section', { class: 'auto-card' }, h('h2', { text: title }), hint ? h('p', { text: hint }) : null); el.append(c); return c; };
  el.append(h('h1', { text: 'AI 智能剪輯' }), h('p', { class: 'home-lead', text: '放進照片或影片，選好風格和比例，程式會自動挑片段、排順序、加轉場和配樂，剪成一支影片。' }));

  let c = card('1　素材', AU.items.length ? '已加入 ' + AU.items.length + ' 個。' + (AU.items.length > 1 ? '按住縮圖拖曳可以換順序。' : '') : '照片、影片都可以，可以一次選很多個，也可以直接拖進來。');
  if (AU.items.length) {
    const grid = h('div', { class: 'auto-thumbs' }, AU.items.map((it, i) => {
      const media = it.kind === 'image' ? h('img', { src: it.url, alt: '', draggable: 'false' }) : h('video', { src: it.url + '#t=0.3', muted: true, preload: 'metadata', playsinline: true });
      return h('div', { class: 'auto-thumb', title: it.file.name }, media, it.kind === 'video' ? h('span', { text: '影片' }) : null,
        h('button', { 'aria-label': '移除 ' + it.file.name, text: '×', onclick: () => { URL.revokeObjectURL(it.url); AU.items.splice(i, 1); autoPanel(); } }));
    }));
    c.append(grid);
    sortableThumbs(grid, AU.items, changed => {
      // 自己排過順序，就照排好的順序剪
      if (changed && AU.order !== 'added') { AU.order = 'added'; toast('已改成照你排的順序剪輯'); }
      autoPanel();
    });
  }
  c.append(h('button', { class: 'btn ' + (AU.items.length ? '' : 'primary ') + 'wide', text: AU.items.length ? '再加入照片或影片' : '加入照片或影片', onclick: async () => addAutoFiles(await pickFiles($('#fileMedia'))) }));

  c = card('2　想做成什麼樣的影片？', '用一句話說就好，AI 會幫你把下面的設定選好再剪。不寫也可以，照下面自己選。');
  const cmd = h('textarea', { id: 'autoCmd', rows: 2, maxlength: 300, placeholder: '例如：做成 15 秒直式短片，節奏快一點，配輕快的音樂，開頭寫「台南兩天一夜」' });
  cmd.value = AU.cmd;
  cmd.addEventListener('input', () => { AU.cmd = cmd.value; });
  c.append(cmd);
  c.append(h('div', { class: 'song-ideas' }, h('span', { text: '例如：' }), AUTO_CMD_EX.map(t => h('button', { class: 'chip-mini', text: t, onclick: () => { AU.cmd = cmd.value = t; } }))));
  if (AU.cmdNote) c.append(h('p', { class: 'song-note', text: AU.cmdNote }));
  if (window.claude) { if (!AU.cmd.trim()) c.append(h('p', { class: 'hint', text: 'Claude 會看你的照片一起決定順序和標題。' })); }
  else c.append(h('details', { class: 'auto-can' }, h('summary', { text: '還可以說哪些？' }), h('p', { class: 'hint', text: '比例（直式、橫式、方形）、幾秒、風格（3D 立體、溫馨、電影感、活力、卡點、故障、復古錄影帶、膠片、夢幻、高級質感、飄雪、簡潔、商品）、節奏快慢、轉場（閃白、甩鏡、穿越、旋轉…）、特效（震動、漏光、光斑、星光…）、濾鏡、慢慢放大、照拍攝時間排、配什麼音樂、片頭片尾寫什麼。' })));

  c = card('3　風格');
  c.append(h('div', { class: 'auto-styles' }, AUTO_STYLES.map(([key, name, desc]) => h('button', {
    class: 'auto-style', 'aria-pressed': String(AU.style === key), onclick: () => { AU.style = key; autoPanel(); }
  }, h('strong', { text: name }), h('span', { text: desc })))));
  c.append(h('h3', { text: '商品動態（商品照用）' }));
  chips(c, PROD_MODES, AU.prod, v => { AU.prod = v; autoPanel(); });
  if (AU.prod !== 'none') c.append(h('p', { class: 'hint', text: '會把每張照片裡的商品去背，' + { float: '放在同色系的乾淨背景上輕輕浮動，', depth: '背景變模糊、跟商品分層移動，', shine: '照片不變，' }[AU.prod] + '再加一道光從商品表面掃過。第一次要下載約 170MB 的 AI 模型，每張照片大約要等 10～20 秒。' }));
  c.append(h('h3', { text: '轉場' }));
  chips(c, AUTO_TRANS, AU.trans, v => { AU.trans = v; try { localStorage.setItem('autoTrans', v); } catch (e) { /* 略過 */ } });
  c.append(h('h3', { text: '特效' }));
  chips(c, AUTO_FX, AU.fx, v => { AU.fx = v; try { localStorage.setItem('autoFx', v); } catch (e) { /* 略過 */ } });
  c.append(h('p', { class: 'hint', text: '「跟著風格」會用上面風格搭配好的轉場和特效。剪好後也可以在手動剪輯裡點片段，個別再改。' }));

  c = card('4　畫面比例與長度');
  c.append(h('h3', { text: '比例' }));
  chips(c, [['9:16', '直式 9:16（短影音）'], ['16:9', '橫式 16:9'], ['1:1', '方形 1:1'], ['4:5', '4:5']], AU.aspect, v => { AU.aspect = v; });
  c.append(h('h3', { text: '影片長度' }));
  const lens = [['auto', '自動（照素材數量）'], ['15', '約 15 秒'], ['30', '約 30 秒'], ['60', '約 60 秒']];
  if (!lens.some(l => l[0] === AU.length)) lens.push([AU.length, '約 ' + AU.length + ' 秒']);
  chips(c, lens, AU.length, v => { AU.length = v; });
  c.append(h('h3', { text: '素材順序' }));
  chips(c, [['added', '照上面排的順序'], ['time', '照拍攝時間'], ['random', '隨機']], AU.order, v => { AU.order = v; });

  c = card('5　配樂與聲音', AU.music ? '配樂：' + ((AU.musicMeta && AU.musicMeta.title) || AU.music.name) : '不加也可以。加了配樂會自動在結尾淡出。');
  c.append(h('div', { class: 'chips' },
    h('button', { class: 'btn', text: 'AI 作曲', title: '自動寫一首原創配樂', onclick: () => openSongFrom('auto') }),
    h('button', { class: 'btn', text: '搜尋免費音樂或貼網址', onclick: () => openMusicDialog((file, meta) => { AU.music = file; AU.musicMeta = meta; autoPanel(); }) }),
    h('button', { class: 'btn', text: '從電腦選音樂', onclick: async () => { const [f] = await pickFiles($('#fileAudio')); if (f) { AU.music = f; AU.musicMeta = null; autoPanel(); } } }),
    AU.music ? h('button', { class: 'btn danger', text: '不要配樂', onclick: () => { AU.music = null; AU.musicMeta = null; autoPanel(); } }) : null));
  if (AU.music) c.append(h('button', { class: 'btn wide', 'aria-pressed': String(AU.beat), text: AU.beat ? '跟著音樂節拍切換畫面：開' : '跟著音樂節拍切換畫面：關', onclick: () => { AU.beat = !AU.beat; autoPanel(); } }));
  c.append(h('h3', { text: '影片原本的聲音' }));
  if (AU.music) chips(c, [['low', '調小聲（襯在配樂下）'], ['keep', '保留原音量'], ['mute', '靜音']], AU.audio, v => { AU.audio = v; });
  else chips(c, [['keep', '保留'], ['mute', '靜音']], AU.audio === 'mute' ? 'mute' : 'keep', v => { AU.audio = v; });

  c = card('6　文字', '影片裡有人說話時，會自動聽出來變成字幕。聽錯的字之後在「手動剪輯」點那句字幕就能改。');
  const field = (id, label, key, ph) => {
    const input = h('input', { type: 'text', id, placeholder: ph, maxlength: 40 });
    input.value = AU[key];
    input.addEventListener('input', () => { AU[key] = input.value; });
    c.append(h('label', { class: 'field', for: id }, label, input));
  };
  field('autoTitle', '片頭標題（可不填）', 'title', '例如：2026 花蓮三日遊');
  field('autoEnding', '片尾文字（可不填）', 'ending', '例如：謝謝觀看');
  c.append(h('button', { class: 'btn wide', 'aria-pressed': String(AU.captions), text: AU.captions ? '說話聲自動變成字幕：開' : '說話聲自動變成字幕：關', onclick: () => { AU.captions = !AU.captions; autoPanel(); } }));

  const go = h('section', { class: 'auto-card auto-go' });
  if (V.clips.length) go.append(h('p', { text: '「手動剪輯」裡目前有 ' + V.clips.length + ' 個片段，開始後會被這次的結果取代（之後可以在手動剪輯按「復原」找回來）。' }));
  go.append(h('button', { class: 'btn primary wide big', disabled: AU.busy || !AU.items.length, text: AU.busy ? '正在剪輯…' : '開始智能剪輯', onclick: runAutoEdit }));
  go.append(h('p', { text: '完成後會自動切到「手動剪輯」，可以先預覽、微調，再按「匯出」存成影片。' }));
  el.append(go);
}

// ── 一句話指令：把「做成 15 秒直式短片，節奏快，配輕快的音樂，開頭寫『台南兩天一夜』」換成上面那些設定 ──
// Claude 版讓 Claude 看照片一起決定（還能排順序、想標題）；獨立網址用關鍵字判斷
const AUTO_CMD_EX = ['做成 15 秒直式短片，節奏快一點，配輕快的音樂，開頭寫「台南兩天一夜」', '溫馨的生日影片，每張停久一點，慢慢放大，最後寫「生日快樂」', '商品照動起來，背景模糊，加光澤，配科技感的音樂，30 秒', '照拍攝時間排，電影感，不要轉場，橫式'];
const AUTO_SONG_FOR = { vlog: ['acoustic', 'happy'], energetic: ['edm', 'happy'], warm: ['piano', 'warm'], cinematic: ['cinema', 'epic'], clean: ['corporate', 'auto'], beat: ['edm', 'happy'], glitch: ['hiphop', 'mystery'], retro: ['lofi', 'chill'], film: ['acoustic', 'warm'], dreamy: ['piano', 'touch'], luxury: ['cinema', 'chill'], winter: ['piano', 'warm'], photo3d: ['cinema', 'warm'] };
function cnNum(s) {
  if (/^\d+(\.\d+)?$/.test(s)) return +s;
  const d = { 零: 0, 一: 1, 兩: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (s === '半') return 0.5;
  if (s.includes('十')) { const [a, b] = s.split('十'); return (a ? d[a] || 0 : 1) * 10 + (b ? d[b] || 0 : 0); }
  return d[s] != null ? d[s] : NaN;
}
function autoParseCmd(t) {
  const r = {}, has = re => re.test(t);
  // 比例
  if (has(/直式|直的|直立|限時動態|reels|shorts|抖音|tiktok|短影音|9\s*[:：比]\s*16/i)) r.aspect = '9:16';
  else if (has(/橫式|橫的|youtube|16\s*[:：比]\s*9|寬螢幕/i)) r.aspect = '16:9';
  else if (has(/方形|正方|1\s*[:：比]\s*1/)) r.aspect = '1:1';
  else if (has(/4\s*[:：比]\s*5|(ig|instagram)\s*貼文/i)) r.aspect = '4:5';
  else if (has(/\big\b|instagram/i)) r.aspect = '9:16';
  // 長度
  const N = '(\\d+(?:\\.\\d+)?|[一二兩三四五六七八九十半]+)';
  const ms = new RegExp(N + '\\s*分(?:鐘)?(?:\\s*' + N + '\\s*秒)?').exec(t), ss = new RegExp(N + '\\s*秒').exec(t);
  let len = NaN;
  if (ms) len = cnNum(ms[1]) * 60 + (ms[2] ? cnNum(ms[2]) : /分(鐘)?半/.test(t) ? 30 : 0);
  else if (ss) len = cnNum(ss[1]);
  if (len > 0) r.length = String(Math.round(clamp(len, 5, 180)));
  // 風格
  if (has(/商品|產品|開箱|廣告|宣傳|介紹.*(店|品)|上架/)) { r.style = 'clean'; r.kb = 'in'; r.trans = 'fade'; r.product = true; r.prod = 'float'; }
  // 商品動態只在講到商品時才用（「飄雪」的飄、「閃光」不是要商品浮起來）
  if (r.product) {
    if (has(/景深|背景模糊|背景虛化|視差|立體/)) r.prod = 'depth';
    else if (has(/浮起|浮動|飄浮|白底|乾淨的?背景|背景換/)) r.prod = 'float';
    else if (has(/光澤|閃亮|反光|亮光|掃光/)) r.prod = /浮|白底/.test(t) ? 'float' : 'shine';
  }
  if (has(/不要(商品)?動態|照片不要動/)) r.prod = 'none';
  // 伸縮家具：拉開／展開的動畫；「第一張是收合的」「第二張是拉開後」
  if (has(/伸縮/) || (has(/拉出|拉開|展開|伸長|抽出|拉長|加長|變長|延長/) && has(/桌|櫃|床|沙發|椅|家具|抽屜/))) {
    const ex = {};
    for (const part of t.split(/[，。,；;\n、]/)) {
      const m = /第\s*([一二兩三四五六七八九十\d]+)\s*[張章個]/.exec(part);
      if (!m) continue;
      const n = (/\d/.test(m[1]) ? +m[1] : cnNum(m[1])) - 1;
      if (!(n >= 0)) continue;
      if (/未|沒|收合|收起|之?前|原本|還沒|短/.test(part) && !/後/.test(part)) ex.closed = n;
      else if (/後|拉開|展開|拉出|打開|長/.test(part)) ex.open = n;
    }
    // 拉的方向：「從左邊拉出來」「往左拉」
    if (/左(邊|側|方|半)?.{0,4}(拉|伸|延|展|抽|長)|往左|向左/.test(t)) ex.dir = 'left';
    else if (/右(邊|側|方|半)?.{0,4}(拉|伸|延|展|抽|長)|往右|向右/.test(t)) ex.dir = 'right';
    r.extend = ex;
    if (r.prod && r.prod !== 'none') delete r.prod;
  }
  // 照片變立體（3D 視差）
  const want3d = !r.product && !r.extend && has(/3d|立體|視差|照片.{0,4}動起來/i);
  if (has(/卡點|踩點|節拍|抖音風/)) r.style = 'beat';
  else if (has(/故障|glitch|賽博|科技感的?(畫面|風)|街頭|潮流/i)) r.style = 'glitch';
  else if (has(/vhs|錄影帶|懷舊|復古風|老影片/i)) r.style = 'retro';
  else if (has(/底片|膠片感|膠捲/)) r.style = 'film';
  else if (has(/夢幻|柔光|浪漫/)) r.style = 'dreamy';
  else if (has(/高級|奢華|精品|高端|質感/) && !has(/電影/)) r.style = 'luxury';
  else if (has(/下雪|飄雪|雪景|聖誕|冬天|冬日/)) r.style = 'winter';
  else if (has(/快剪|活力|動感|熱血|運動|派對|炫|酷/)) r.style = 'energetic';
  else if (has(/溫馨|溫暖|回憶|家人|家庭|生日|紀念|感人|感動|婚禮|寶寶|畢業/)) r.style = 'warm';
  else if (has(/電影|大片|質感|史詩|微電影/)) r.style = 'cinematic';
  else if (has(/簡潔|簡單|乾淨|不要濾鏡|原色/)) r.style = 'clean';
  else if (has(/旅行|旅遊|vlog|出遊|日常|出國|露營/i)) r.style = r.style || 'vlog';
  // 節奏
  if (has(/停久|久一點|長一點|慢一點|慢慢看|節奏慢|悠閒|放慢/)) r.pace = 1.45;
  else if (has(/快一點|節奏快|快節奏|很快|快速|快剪/)) r.pace = 0.7;
  // 轉場
  if (has(/不要轉場|沒有轉場|不用轉場|直接切/)) r.trans = 'none';
  else if (has(/閃白|閃光轉場|白閃/)) r.trans = 'flash';
  else if (has(/甩鏡|甩動|快速甩/)) r.trans = 'whip';
  else if (has(/穿越|衝鏡|衝進/)) r.trans = 'zoomthru';
  else if (has(/旋轉轉場|轉場.{0,4}旋轉|轉圈/)) r.trans = 'spin';
  else if (has(/圓形/)) r.trans = 'circle';
  else if (has(/百葉窗/)) r.trans = 'blinds';
  else if (has(/故障轉場|轉場.{0,4}故障/)) r.trans = 'glitch';
  else if (has(/漏光轉場|轉場.{0,4}漏光|燒片/)) r.trans = 'burn';
  else if (has(/模糊轉場|轉場.{0,4}模糊/)) r.trans = 'blur';
  else if (has(/上推|往上推|向上滑/)) r.trans = 'up';
  else if (has(/淡入|淡出|淡化|漸變/)) r.trans = 'fade';
  else if (has(/滑入|滑動|滑過/)) r.trans = 'slide';
  else if (has(/推移/)) r.trans = 'push';
  else if (has(/擦除/)) r.trans = 'wipe';
  else if (has(/轉場.{0,4}(放大|縮放)/)) r.trans = 'zoom';
  else if (has(/轉場.{0,6}(隨機|多變|不一樣|都不同|豐富)|各種轉場/)) r.trans = 'mix';
  // 鏡頭動態
  if (has(/不要(放大|縮放|晃|移動|動)|靜止|固定/)) r.kb = 'none';
  else if (has(/拉遠|慢慢縮小|往後拉/)) r.kb = 'out';
  else if (has(/(慢慢)?(放大|推近|拉近)|zoom ?in/i) && !has(/轉場.{0,4}放大/)) r.kb = 'in';
  if (want3d) { r.kb = '3d'; if (!r.style) r.style = 'photo3d'; }
  // 特效
  if (has(/不要特效|不用特效|沒有特效/)) r.fx = 'none';
  else if (has(/震動|晃動|抖動|手持/)) r.fx = 'shake';
  else if (has(/(節拍|跟著拍子)(縮放|跳)|跳動/)) r.fx = 'pulse';
  else if (has(/故障(特效|效果|閃)/)) r.fx = 'glitch';
  else if (has(/掃描線/)) r.fx = 'vhs';
  else if (has(/顆粒|刮痕|雜訊/)) r.fx = 'grain';
  else if (has(/漏光/) && !has(/漏光轉場|轉場.{0,4}漏光/)) r.fx = 'leak';
  else if (has(/光斑|散景|bokeh/i)) r.fx = 'bokeh';
  else if (has(/星光|星星|閃閃|blingbling|bling/i)) r.fx = 'sparkle';
  else if (has(/飄雪|下雪/) && r.style !== 'winter') r.fx = 'snow';
  else if (has(/黑邊|寬銀幕/)) r.fx = 'bars';
  else if (has(/柔焦|光暈/)) r.fx = 'dream';
  // 濾鏡
  for (const [k, label] of PRESETS) if (k !== 'none' && t.includes(label)) { r.filter = k; break; }
  if (!r.filter) { if (has(/冷色|冷冷/)) r.filter = 'cool'; else if (has(/暖色|暖暖/)) r.filter = 'warm'; else if (has(/黑白/)) r.filter = 'bw'; else if (has(/不要濾鏡|原色/)) r.filter = 'none'; }
  // 順序
  if (has(/拍攝時間|時間順序|照時間|按時間/)) r.order = 'time';
  else if (has(/隨機(排|順序|播)|順序.{0,3}(隨機|打亂)|打亂/)) r.order = 'random';
  else if (has(/照(我|上面)?(放|排|選)的順序/)) r.order = 'added';
  // 文字：「」或引號裡的字
  const q = '[「『"“]([^」』"”]{1,40})[」』"”]';
  const tt = new RegExp('(?:開頭|片頭|標題|一開始|最前面)[^「『"“]{0,8}' + q).exec(t), te = new RegExp('(?:結尾|片尾|最後|結束)[^「『"“]{0,8}' + q).exec(t);
  if (tt) r.title = tt[1];
  if (te) r.ending = te[1];
  if (!tt && !te) { const any = new RegExp(q).exec(t); if (any) r.title = any[1]; }
  // 音樂
  if (has(/不要(音樂|配樂|bgm)|不配樂|不用(音樂|配樂)/i)) r.music = 'none';
  else if (has(/音樂|配樂|歌|bgm|背景樂|旋律/i)) {
    const p = typeof songParse === 'function' ? songParse(t) : {}, d = AUTO_SONG_FOR[r.style || AU.style] || AUTO_SONG_FOR.vlog;
    r.music = { style: p.style || (r.product ? 'corporate' : d[0]), mood: p.mood || d[1] };
  }
  // 原本的聲音、字幕
  if (has(/靜音|不要原(本的)?(聲|音)|消音|不要聲音/)) r.audio = 'mute';
  else if (has(/保留原(本的)?(聲|音)/)) r.audio = 'keep';
  if (has(/不要字幕|字幕.{0,2}關|不用字幕/)) r.captions = false;
  else if (has(/字幕/)) r.captions = true;
  return r;
}
// Claude 版：看素材縮圖，一起決定設定、順序、標題
async function autoAskClaude(text, sample) {
  const imgs = [];
  for (const it of AU.items.slice(0, 10)) { try { const { cv } = await mvThumb(it, 512); imgs.push(await new Promise(res => cv.toBlob(res, 'image/jpeg', 0.8))); } catch (e) { imgs.push(null); } }
  const list = AU.items.slice(0, 10).map((it, i) => (i + 1) + '. ' + (it.kind === 'video' ? '影片' : '照片') + '（' + it.file.name + '）').join('\n');
  const prompt = '你是短影音剪輯師。使用者放了 ' + AU.items.length + ' 個素材（附上前 ' + imgs.filter(Boolean).length + ' 個的縮圖，順序如下）：\n' + list +
    '\n\n使用者的要求：「' + text + '」\n\n請決定剪輯設定，只回覆 JSON，不知道的欄位填 null：\n' +
    '{"style":"vlog|energetic|warm|cinematic|beat|glitch|retro|film|dreamy|luxury|winter|photo3d|clean（photo3d 3D 立體相冊、beat 動感卡點、glitch 潮流故障、retro 復古錄影帶、film 膠片紀錄、dreamy 夢幻柔光、luxury 高級質感、winter 冬日飄雪）",'
    + '"aspect":"9:16|16:9|1:1|4:5","length":秒數,"pace":每段長短倍數 0.6~1.6,' +
    '"order":[素材編號依播放順序，從 1 開始，全部都要列出],"trans":"none|fade|slide|push|up|zoom|wipe|flash|blur|whip|zoomthru|spin|circle|blinds|glitch|burn|mix（flash 閃白、whip 甩鏡、zoomthru 穿越、burn 漏光；使用者沒指定就填 null，照風格）",' +
    '"fx":"none|shake|pulse|glitch|vhs|grain|leak|dream|bokeh|sparkle|snow|bars 或 null（特效：shake 震動、pulse 節拍縮放、glitch 故障閃爍、vhs 復古錄影帶、grain 膠片顆粒、leak 漏光、dream 夢幻柔光、bokeh 光斑、sparkle 星光、snow 飄雪、bars 電影黑邊；使用者沒指定就填 null，照風格）",' + '"filter":"none|fresh|warm|cool|japan|film|vintage|bw|vivid|sweet",' +
    '"kb":"in|out|none|3d（鏡頭慢慢放大／拉遠／不動／3d＝AI 讓照片變立體，使用者說立體、3D、照片動起來時用）","title":"片頭字（使用者有要求或很適合才填，12 字內）","ending":"片尾字",' +
    '"music":{"style":"pop|lofi|cinema|edm|acoustic|piano|corporate|hiphop|jazz|chinese|kids|rock","mood":"happy|warm|chill|touch|epic|mystery|sad"} 或 "none"（使用者說不要音樂）或 null（沒提到）,' +
    '"product":"none|float|depth|shine（素材是商品照、或使用者要商品動起來時用：float 去背浮在乾淨背景上、depth 背景模糊分層移動、shine 只加光澤掃過；不是商品就填 none）",' +
    '"extend":{"closed":收合（未伸縮）那張的編號,"open":展開（伸縮後）那張的編號,"dir":"left|right（從哪一邊拉出來，看使用者說的或展開照片裡多出來的是哪一邊）"} 或 null（只有使用者要伸縮家具拉開／展開的動畫才填；請看照片判斷哪張是收合的：桌面比較短、看不到滑軌的是收合）,' +
    '"audio":"keep|low|mute","captions":true|false,"summary":"用一句台灣繁體中文說明你怎麼安排"}\n使用者沒提到的就照素材內容判斷最適合的；標題用台灣繁體中文，不要編造價格或事實。';
  const r = await sample.json(prompt, { images: imgs.filter(Boolean) });
  if (!r || typeof r !== 'object') throw new Error('bad');
  const out = {}, pick = (v, ok) => (ok.includes(v) ? v : undefined);
  out.style = pick(r.style, AUTO_STYLES.map(s => s[0]));
  out.aspect = pick(r.aspect, ['9:16', '16:9', '1:1', '4:5']);
  if (Number.isFinite(+r.length) && +r.length > 0) out.length = String(Math.round(clamp(+r.length, 5, 180)));
  if (Number.isFinite(+r.pace) && +r.pace > 0) out.pace = clamp(+r.pace, 0.6, 1.6);
  if (Array.isArray(r.order)) { const idx = r.order.map(v => Math.round(+v) - 1).filter(i => i >= 0 && i < AU.items.length); if (new Set(idx).size === idx.length && idx.length >= Math.min(AU.items.length, 10)) out.orderIdx = idx; }
  out.trans = pick(r.trans, AUTO_TRANS.map(x => x[0]));
  out.fx = pick(r.fx, V_FX.map(x => x[0]));
  out.filter = pick(r.filter, PRESETS.map(p => p[0]));
  out.kb = pick(r.kb, ['in', 'out', 'none', '3d']);
  if (typeof r.title === 'string' && r.title.trim()) out.title = r.title.trim().slice(0, 40);
  if (typeof r.ending === 'string' && r.ending.trim()) out.ending = r.ending.trim().slice(0, 40);
  if (r.music === 'none') out.music = 'none';
  else if (r.music && typeof r.music === 'object' && SONG_STYLES[r.music.style]) out.music = { style: r.music.style, mood: SONG_MOODS.some(m => m[0] === r.music.mood) ? r.music.mood : 'auto' };
  out.audio = pick(r.audio, ['keep', 'low', 'mute']);
  out.prod = pick(r.product, ['none', 'float', 'depth', 'shine']);
  if (r.extend && typeof r.extend === 'object') { const ix = v => (Number.isFinite(+v) && +v >= 1 && +v <= AU.items.length ? Math.round(+v) - 1 : undefined); out.extend = { closed: ix(r.extend.closed), open: ix(r.extend.open), dir: r.extend.dir === 'left' ? 'left' : r.extend.dir === 'right' ? 'right' : undefined }; delete out.prod; }
  if (typeof r.captions === 'boolean') out.captions = r.captions;
  out.summary = typeof r.summary === 'string' ? r.summary.slice(0, 120) : '';
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}
// 把解析結果套到設定上，回傳一句說明（顯示給使用者看 AI 理解成什麼）
function autoApplyCmd(r) {
  AU.pace = 1; AU.filterSet = null; AU.kbSet = null; AU.songReq = null; AU.orderIdx = null; AU.extend = null; AU.fxSet = null;
  const bits = [];
  if (r.style) { AU.style = r.style; bits.push('風格「' + AUTO_STYLES.find(s => s[0] === r.style)[1] + '」'); }
  if (r.aspect) { AU.aspect = r.aspect; bits.push(r.aspect); }
  if (r.length) { AU.length = r.length; bits.push('約 ' + r.length + ' 秒'); }
  if (r.pace && Math.abs(r.pace - 1) > 0.05) { AU.pace = r.pace; bits.push(r.pace > 1 ? '每段停久一點' : '節奏加快'); }
  if (r.trans) { AU.trans = r.trans; bits.push('轉場「' + AUTO_TRANS.find(x => x[0] === r.trans)[1] + '」'); }
  if (r.fx) { AU.fxSet = r.fx; bits.push(r.fx === 'none' ? '不加特效' : '特效「' + V_FX.find(f => f[0] === r.fx)[1] + '」'); }
  if (r.filter) { AU.filterSet = r.filter; bits.push('濾鏡「' + PRESETS.find(p => p[0] === r.filter)[1] + '」'); }
  if (r.kb) { AU.kbSet = r.kb; bits.push({ in: '鏡頭慢慢放大', out: '鏡頭慢慢拉遠', none: '畫面不移動', '3d': '照片變 3D 立體' }[r.kb]); }
  if (r.orderIdx) { AU.orderIdx = r.orderIdx; AU.order = 'added'; bits.push('重新排了順序'); }
  else if (r.order) { AU.order = r.order; bits.push({ time: '照拍攝時間排', random: '隨機排序', added: '照你排的順序' }[r.order]); }
  if (r.title) { AU.title = r.title; bits.push('片頭「' + r.title + '」'); }
  if (r.ending) { AU.ending = r.ending; bits.push('片尾「' + r.ending + '」'); }
  if (r.music === 'none') { AU.music = null; AU.musicMeta = null; bits.push('不配樂'); }
  else if (r.music && (!AU.music || (AU.musicMeta && /^AI 配樂/.test(AU.musicMeta.title || '')))) { AU.music = null; AU.musicMeta = null; AU.songReq = r.music; bits.push('AI 作一首' + SONG_STYLES[r.music.style].name + '配樂'); }
  if (r.audio) { AU.audio = r.audio; if (r.audio === 'mute') bits.push('影片靜音'); }
  if (r.prod) { AU.prod = r.prod; if (r.prod !== 'none') bits.push('商品動態「' + PROD_MODES.find(m => m[0] === r.prod)[1] + '」'); }
  if (r.extend) { AU.extend = r.extend; if (AU.prod !== 'none' && !r.prod) AU.prod = 'none'; bits.push('伸縮家具' + (r.extend.dir === 'left' ? '從左邊' : '') + '拉開的動畫' + (r.extend.closed != null ? '（第 ' + (r.extend.closed + 1) + ' 張是收合的）' : '')); }
  if (r.captions != null) AU.captions = r.captions;
  return bits.join('、');
}

// 剪好之後（手動剪輯右側最上面）：一排模板，點一下就用同樣的素材、指令、配樂重新剪（像小影一樣換模板）
function autoTemplateStrip(root) {
  const first = AU.items.find(it => it.kind === 'image'), sec = h('div', { class: 'tpl-strip' });
  root.append(h('h3', { class: 'tpl-title', text: '換個模板' }), sec);
  for (const [key, name, , st] of AUTO_STYLES) {
    const css = clipFilter({ filter: st.filter }).css;
    const pic = first ? h('img', { src: first.url, alt: '', draggable: 'false', style: 'filter:' + (css === 'none' ? 'none' : css) }) : h('span', { class: 'tpl-ph' });
    sec.append(h('button', { class: 'tpl', 'aria-pressed': String(AU.style === key), disabled: AU.busy ? '' : null, title: name, onclick: () => autoQuickStyle(key) }, pic, h('span', { text: name })));
  }
  const on = sec.querySelector('[aria-pressed="true"]');
  if (on) requestAnimationFrame(() => { const a = sec.getBoundingClientRect(), b = on.getBoundingClientRect(); sec.scrollLeft += b.left - a.left - (a.width - b.width) / 2; });
}
async function autoQuickStyle(key) {
  if (AU.busy || (key === AU.style && AU.trans === 'style' && AU.fx === 'style')) return;
  AU.style = key; AU.trans = 'style'; AU.fx = 'style'; AU.quick = true;
  try { await runAutoEdit(); } finally { AU.quick = false; if (typeof vPanel === 'function') vPanel(); }
}

// 剪輯進階（v81）：
//   關鍵影格動畫（文字、貼圖、畫中畫的位置／大小／旋轉／透明度隨時間變化）＋在預覽畫面上直接點選、拖曳
//   鍵盤快捷鍵、自動卡點（片段切換對齊配樂節拍）、縮時攝影、手機上 AI 處理前先做一小段預覽

// ── 關鍵影格 ──
// 文字：x、y 是畫面比例（0～1），s 是縮放倍率，r 旋轉角度，a 透明度
// 畫中畫：s 是寬度佔畫面的比例（跟原本的 o.size 一樣）
// it.kf = [{ t, x, y, s, r, a }]，t 是從這段文字／畫中畫出現開始算的秒數
const isOver = it => !!it.kind;
function kfBase(it) {
  if (isOver(it)) return { x: it.x, y: it.y, s: it.size, r: it.kr || 0, a: it.ka == null ? 1 : it.ka };
  return { x: it.x == null ? 0.5 : it.x, y: it.y == null ? (it.pos === 'top' ? 0.14 : it.pos === 'middle' ? 0.5 : 0.86) : it.y, s: it.ks == null ? 1 : it.ks, r: it.kr || 0, a: it.ka == null ? 1 : it.ka };
}
const kfEase = u => u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
function kfAt(it, t) {
  const k = it.kf;
  if (!k || !k.length) {
    // 文字沒有改過位置、大小、角度：維持原本的畫法（回傳 null）
    if (!isOver(it) && it.x == null && !it.kr && (it.ks == null || it.ks === 1) && (it.ka == null || it.ka === 1)) return null;
    return kfBase(it);
  }
  if (k.length === 1 || t <= k[0].t) return k[0];
  if (t >= k[k.length - 1].t) return k[k.length - 1];
  let i = 0;
  while (i < k.length - 2 && t > k[i + 1].t) i++;
  const p = k[i], q = k[i + 1], u = kfEase(clamp((t - p.t) / Math.max(1e-3, q.t - p.t), 0, 1));
  return { t, x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u, s: p.s + (q.s - p.s) * u, r: p.r + (q.r - p.r) * u, a: p.a + (q.a - p.a) * u };
}
// 這段文字／畫中畫「現在」播到它自己的第幾秒
function kfSpan(it) {
  if (isOver(it)) return { start: it.start, len: it.out - it.in };
  const c = V.clips.find(k => k.id === it.clip), sp = c && textLocal(it, c);
  return sp ? { start: clipStart(c) + sp.s, len: sp.e - sp.s } : { start: 0, len: 0 };
}
const kfNow = it => { const s = kfSpan(it); return clamp(V.t - s.start, 0, Math.max(0, s.len)); };
const kfHit = (it, t) => (it.kf || []).findIndex(k => Math.abs(k.t - t) < 0.06);
// 改位置、大小…：有關鍵影格時改的是「目前時間點」那一格（沒有就新增一格），沒有關鍵影格就改整段
function kfSet(it, patch) {
  if (it.kf && it.kf.length) {
    const t = kfNow(it), i = kfHit(it, t), cur = kfAt(it, t) || kfBase(it);
    const nk = { x: cur.x, y: cur.y, s: cur.s, r: cur.r, a: cur.a, ...patch, t: i >= 0 ? it.kf[i].t : +t.toFixed(2) };
    it.kf = i >= 0 ? it.kf.map((k, j) => j === i ? nk : k) : [...it.kf, nk].sort((p, q) => p.t - q.t);
    return;
  }
  if (isOver(it)) {
    if (patch.x != null) it.x = patch.x;
    if (patch.y != null) it.y = patch.y;
    if (patch.s != null) it.size = patch.s;
  } else {
    if (patch.x != null || patch.y != null) { const b = kfBase(it); it.x = patch.x != null ? patch.x : b.x; it.y = patch.y != null ? patch.y : b.y; }
    if (patch.s != null) it.ks = patch.s;
  }
  if (patch.r != null) it.kr = patch.r;
  if (patch.a != null) it.ka = patch.a;
}
function kfAdd(it) {
  const t = +kfNow(it).toFixed(2), cur = kfAt(it, t) || kfBase(it);
  if (kfHit(it, t) >= 0) { toast('這個時間點已經有關鍵影格了'); return; }
  it.kf = [...(it.kf || []), { t, x: cur.x, y: cur.y, s: cur.s, r: cur.r, a: cur.a }].sort((p, q) => p.t - q.t);
  if (it.kf.length === 1) toast('已加入第一個關鍵影格。把播放頭移到別的時間，再拖曳或調整，就會自動加第二個。', 6000);
}
function kfPanel(root, it, before) {
  const box = h('div');
  const el = group(box, isOver(it) ? 'over.kf' : 'vtext.kf', '動畫（關鍵影格）' + (it.kf && it.kf.length ? '（' + it.kf.length + ' 個）' : ''));
  const t = kfNow(it), cur = kfAt(it, t) || kfBase(it), at = kfHit(it, t);
  const set = p => { kfSet(it, p); drawFrame(); };
  if (!isOver(it)) {
    slider(el, { label: '左右', min: 0, max: 100, value: Math.round(cur.x * 100), def: 50, fmt: v => v + '%', onStart: pause, onInput: v => set({ x: v / 100 }), onEnd: kfDone });
    slider(el, { label: '上下', min: 0, max: 100, value: Math.round(cur.y * 100), def: 86, fmt: v => v + '%', onStart: pause, onInput: v => set({ y: v / 100 }), onEnd: kfDone });
    slider(el, { label: '縮放', min: 20, max: 400, step: 5, value: Math.round(cur.s * 100), def: 100, fmt: v => v + '%', onStart: pause, onInput: v => set({ s: v / 100 }), onEnd: kfDone });
  }
  slider(el, { label: '旋轉', min: -180, max: 180, value: Math.round(cur.r), def: 0, fmt: v => v + '°', onStart: pause, onInput: v => set({ r: v }), onEnd: kfDone });
  slider(el, { label: '透明度', min: 0, max: 100, value: Math.round(cur.a * 100), def: 100, fmt: v => v + '%', onStart: pause, onInput: v => set({ a: v / 100 }), onEnd: kfDone });
  if (at >= 0) el.append(h('button', { class: 'btn wide', text: '刪除這個關鍵影格（' + it.kf[at].t.toFixed(1) + ' 秒）', onclick: () => { it.kf = it.kf.filter((k, j) => j !== at); if (!it.kf.length) delete it.kf; kfDone(); } }));
  else el.append(h('button', { class: 'btn primary wide', text: '◆ 在播放頭加關鍵影格', onclick: () => { pause(); kfAdd(it); kfDone(); } }));
  if (it.kf && it.kf.length) {
    el.append(h('h3', { text: '關鍵影格（點一下跳過去）' }));
    const s = kfSpan(it), list = h('div', { class: 'chips' });
    it.kf.forEach((k, j) => list.append(h('button', { class: 'btn', 'aria-pressed': String(j === at), text: '◆ ' + k.t.toFixed(1) + ' 秒', onclick: () => { pause(); seek(s.start + k.t + 0.001); vPanel(); } })));
    el.append(list);
    el.append(h('button', { class: 'btn ghost wide', text: '清除所有關鍵影格', onclick: () => { const b = kfAt(it, kfNow(it)) || kfBase(it); delete it.kf; kfSet(it, b); kfDone(); } }));
  }
  el.append(h('p', { class: 'hint', text: '先在開始的地方加一個關鍵影格，再把播放頭移到後面，拖曳畫面上的' + (isOver(it) ? '畫中畫' : '文字') + '或調整上面的數值，就會自動加第二個，播放時會平順地移動、放大或旋轉。' }));
  const node = box.firstChild;
  if (before && before.parentNode === root) root.insertBefore(node, before); else root.append(node);
}
function kfDone() { drawFrame(); vCommit(); vPanel(); }

// 播放頭移動時，選取中的文字／畫中畫如果有關鍵影格，面板上的數值跟著更新
const _seek81 = seek;
seek = function (t) {
  const r = _seek81.apply(this, arguments);
  if (!V.playing && !V.exporting && MODE === 'video') {
    const it = V.selText ? V.texts.find(x => x.id === V.selText) : V.selOver ? V.overlays.find(x => x.id === V.selOver) : null;
    if (it && it.kf && it.kf.length) { clearTimeout(seek.kfT); seek.kfT = setTimeout(() => { if (!V.playing && !EDRAG.on) vPanel(); }, 180); }
  }
  return r;
};

// ── 在預覽畫面上點選、拖曳文字和畫中畫 ──
const EDRAG = { on: false };
function vcPoint(e) {
  const r = VC.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * VC.width, y: (e.clientY - r.top) / r.height * VC.height, r };
}
function vcHitAt(p) {
  const list = V.hits || [];
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i], pad = Math.max(10, VC.width * 0.01);
    if (Math.abs(p.x - b.x) <= b.w / 2 + pad && Math.abs(p.y - b.y) <= b.h / 2 + pad) return b;
  }
  return null;
}
VC.style.touchAction = 'none';
VC.addEventListener('pointerdown', e => {
  if (MODE !== 'video' || V.exporting || e.button > 0) return;
  const p = vcPoint(e), hit = vcHitAt(p);
  if (!hit) return;
  const it = hit.kind === 'text' ? V.texts.find(x => x.id === hit.id) : V.overlays.find(x => x.id === hit.id);
  if (!it) return;
  e.preventDefault();
  pause();
  if (hit.kind === 'text' ? V.selText !== it.id : V.selOver !== it.id) {
    V.sel = null; V.selVoice = null;
    V.selText = hit.kind === 'text' ? it.id : null; V.selOver = hit.kind === 'over' ? it.id : null;
    rebuildTL(); vPanel();
  }
  const cur = kfAt(it, kfNow(it)) || kfBase(it);
  Object.assign(EDRAG, { on: true, it, id: e.pointerId, x0: p.x, y0: p.y, bx: cur.x, by: cur.y, moved: false });
  try { VC.setPointerCapture(e.pointerId); } catch (err) { /* 略過 */ }
});
VC.addEventListener('pointermove', e => {
  if (!EDRAG.on || e.pointerId !== EDRAG.id) return;
  const p = vcPoint(e), dx = (p.x - EDRAG.x0) / VC.width, dy = (p.y - EDRAG.y0) / VC.height;
  if (!EDRAG.moved && Math.hypot(dx * VC.width, dy * VC.height) < 4) return;
  EDRAG.moved = true;
  kfSet(EDRAG.it, { x: clamp(EDRAG.bx + dx, -0.2, 1.2), y: clamp(EDRAG.by + dy, -0.2, 1.2) });
  drawFrame();
});
const vcDragEnd = e => {
  if (!EDRAG.on || (e && e.pointerId !== EDRAG.id)) return;
  EDRAG.on = false;
  if (EDRAG.moved) { vCommit(); vPanel(); }
};
VC.addEventListener('pointerup', vcDragEnd);
VC.addEventListener('pointercancel', vcDragEnd);
// 滑鼠移到文字或畫中畫上時顯示可以拖曳的游標
VC.addEventListener('mousemove', e => { if (MODE === 'video' && !EDRAG.on) VC.style.cursor = !V.playing && vcHitAt(vcPoint(e)) ? 'move' : ''; });

// ── 鍵盤快捷鍵（電腦） ──
const V_KEYS = [
  ['空白鍵', '播放／暫停'], ['S', '在播放頭分割片段'], ['← →', '前後移動一格（按住 Shift 一次一秒）'],
  ['J / L', '倒退／快轉 1 秒'], ['K', '播放／暫停'], ['Home / End', '跳到開頭／結尾'],
  ['Ctrl + C / V', '複製／貼上片段或文字'], ['Ctrl + D', '複製一份放在後面'], ['Delete', '刪除選取的項目'],
  ['Ctrl + Z / Y', '復原／重做'], ['?', '顯示這張表']
];
function showVideoKeys() {
  const card = $('#dlgCard'), tb = h('div', { class: 'keys-list' });
  for (const [k, d] of V_KEYS) tb.append(h('kbd', { text: k }), h('span', { text: d }));
  card.style.maxWidth = '';
  card.replaceChildren(h('h2', { text: '鍵盤快捷鍵' }), tb,
    h('div', { class: 'actions' }, h('button', { class: 'btn primary', text: '知道了', onclick: () => { $('#dlg').hidden = true; } })));
  $('#dlg').hidden = false;
}
function copyClipItem(c) {
  const n = { ...c, id: ++vid, cap: { ...c.cap } };
  delete n.alt;   // 聲音處理結果是跟著原本的片段，複製的那段重新套用就好
  if (c.alt) n.afx = null;
  return n;
}
function pasteClipboard(dup) {
  const cb = dup ? editSelection() : V.clip81;
  if (!cb) { toast(dup ? '先點選一個片段或文字' : '先選一個片段或文字，按 Ctrl+C 複製'); return; }
  pause();
  if (cb.type === 'clip') {
    const src = cb.clip, nc = copyClipItem(src);
    const after = V.clips.find(c => c.id === V.sel) || locate(V.t).clip, idx = after ? V.clips.indexOf(after) + 1 : V.clips.length;
    V.clips.splice(idx, 0, nc);
    for (const t of cb.texts) V.texts.push({ ...t, id: ++vid, clip: nc.id, kf: t.kf ? t.kf.map(k => ({ ...k })) : undefined });
    V.sel = nc.id; V.selText = null;
    rebuildTL(); vPanel(); seek(clipStart(nc) + 0.02); vCommit();
    toast('已貼上片段「' + nc.name + '」');
  } else {
    const L = locate(V.t), c = dup ? V.clips.find(k => k.id === cb.text.clip) : L.clip;
    if (!c) return;
    const k = c.kind === 'video' ? c.speed : 1, base = c.kind === 'video' ? c.in : 0;
    const local = dup ? null : Math.min(L.local, Math.max(0, clipDur(c) - 0.3));
    const nt = { ...cb.text, id: ++vid, clip: c.id, kf: cb.text.kf ? cb.text.kf.map(q => ({ ...q })) : undefined };
    if (dup) nt.at = cb.text.at + cb.text.dur; else nt.at = base + local * k;
    delete nt.auto;
    V.texts.push(nt); V.selText = nt.id; V.sel = null;
    rebuildTL(); vPanel(); seek(clipStart(c) + (nt.at - base) / k + 0.05); vCommit();
    toast('已貼上文字');
  }
}
function editSelection() {
  const c = V.clips.find(k => k.id === V.sel);
  if (c) return { type: 'clip', clip: c, texts: V.texts.filter(t => t.clip === c.id).map(t => ({ ...t })) };
  const t = V.texts.find(k => k.id === V.selText);
  if (t) return { type: 'text', text: { ...t } };
  return null;
}
window.addEventListener('keydown', e => {
  if (MODE !== 'video' || V.exporting || !$('#dlg').hidden || e.isComposing) return;
  const tag = e.target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'INPUT' || e.target.isContentEditable) return;
  const key = e.key, low = key.toLowerCase(), cmd = e.ctrlKey || e.metaKey;
  const step = d => { e.preventDefault(); pause(); seek(clamp(V.t + d, 0, Math.max(0, totalDur() - 0.001))); };
  if (cmd && low === 'c') { const s = editSelection(); if (s) { e.preventDefault(); V.clip81 = s; toast(s.type === 'clip' ? '已複製片段，按 Ctrl+V 貼上' : '已複製文字，按 Ctrl+V 貼上'); } }
  else if (cmd && low === 'v') { if (V.clip81) { e.preventDefault(); pasteClipboard(false); } }
  else if (cmd && low === 'd') { e.preventDefault(); pasteClipboard(true); }
  else if (cmd || e.altKey) return;
  else if (low === 's') { e.preventDefault(); if (splitAtPlayhead(false)) vCommit(); }
  else if (key === 'ArrowLeft') step(e.shiftKey ? -1 : -1 / 30);
  else if (key === 'ArrowRight') step(e.shiftKey ? 1 : 1 / 30);
  else if (low === 'j') step(-1);
  else if (low === 'l') step(1);
  else if (low === 'k') { e.preventDefault(); V.playing ? pause() : play(); }
  else if (key === 'Home') step(-1e9);
  else if (key === 'End') step(1e9);
  else if (key === '?' || (key === '/' && e.shiftKey)) { e.preventDefault(); showVideoKeys(); }
});

// ── 自動卡點：片段切換的時間對齊配樂的節拍 ──
async function musicBeats(m) {
  if (m.beats) return m.beats;
  const a = await decodeAudio16k(m.file);
  if (!a || a.length < 16000 * 4) throw new Error('short');
  const hop = 256, hs = hop / 16000, env = energyEnvelope(a.subarray(0, Math.min(a.length, 16000 * 90)), hop);
  const on = new Float32Array(env.length);
  for (let i = 1; i < env.length; i++) on[i] = Math.max(0, env[i] - env[i - 1]);
  let lag = 0, best = 0;
  for (let L = Math.round(60 / 180 / hs); L <= Math.round(60 / 70 / hs); L++) {
    let s = 0;
    for (let i = L; i < on.length; i++) s += on[i] * on[i - L];
    if (s > best) { best = s; lag = L; }
  }
  if (!lag) throw new Error('nobeat');
  // 再細調：拍子的長度和起點一起找（以 1/20 格為單位），整首歌的鼓點都對齊的那一組。
  // 只用整數格的話每拍會差 1～2%，歌越長切點越偏
  const val = x => { const i = Math.floor(x), f = x - i; return i + 1 < on.length ? on[i] * (1 - f) + on[i + 1] * f : 0; };
  let per = lag, ph = 0, pbest = -1;
  for (let p = lag - 1; p <= lag + 1; p += 0.05) {
    for (let q = 0; q < p; q += 0.25) {
      let s = 0;
      for (let x = q; x < on.length - 1; x += p) s += val(x);
      if (s > pbest) { pbest = s; per = p; ph = q; }
    }
  }
  m.beats = { period: per * hs, phase: ph * hs };
  return m.beats;
}
async function beatSync(per) {
  const m = V.music;
  if (!m) { toast('先加入配樂'); return; }
  if (!V.clips.length) return;
  pause();
  let B;
  aiStatus('正在找配樂的節拍…', 0.5);
  try { B = await musicBeats(m); } catch (e) { aiStatus(null); toast(e.message === 'nobeat' ? '這首配樂找不到明顯的節拍' : '配樂太短或讀不到，沒辦法卡點', 5000); return; }
  aiStatus(null);
  let P = B.period;
  if (P < 0.42) P *= 2;   // 太快的歌用兩拍當一拍，畫面才不會換得太急
  // 時間軸上第 k 拍：配樂從 offset 秒開始播
  const grid = k => B.phase + k * B.period - m.offset;
  const near = (t, floorOnly) => { let k = Math.round((t - grid(0)) / B.period); if (floorOnly) k = Math.floor((t - grid(0)) / B.period + 1e-6); return grid(k); };
  let s = 0, hit = 0;
  for (const c of V.clips) {
    const cur = clipDur(c), maxD = c.kind === 'video' ? (c.srcDur - c.in) / c.speed : 600;
    let want = per === 'snap' ? cur : per * P;
    let e = near(s + want);
    if (e - s < Math.min(cur, P) * 0.75) e += B.period * Math.max(1, Math.round(P / B.period));
    if (e - s > maxD) e = near(s + maxD, true);
    if (e - s >= 0.3 && e - s <= maxD + 1e-3) {
      const d = e - s;
      if (c.kind === 'video') c.out = Math.min(c.srcDur, c.in + d * c.speed); else c.out = c.in + d;
      hit++;
    }
    s += clipDur(c);
  }
  rebuildTL(); vPanel(); seek(0); vCommit();
  const bpm = Math.round(60 / B.period);
  toast(hit ? '已對齊節拍（約 ' + bpm + ' BPM），' + hit + ' 個切點都在拍子上。按播放聽聽看。' : '片段太短，沒辦法對齊節拍', 6000);
}

// ── 縮時攝影：每隔幾格取一格，重新做成一段加速的影片（畫面不會閃、也不會卡） ──
const TIMELAPSE = [[5, '5 倍'], [10, '10 倍'], [20, '20 倍'], [30, '30 倍']];
async function timelapseClip(c, f) {
  if (c.kind !== 'video') { toast('縮時攝影只能用在影片片段'); return; }
  if (!canReencode() || vpBusy()) return;
  const len = c.out - c.in, mob = isTouchDevice(), maxLen = mob ? 300 : 900;
  if (len / f < 1) { toast('片段太短：' + f + ' 倍縮時後不到 1 秒，請選小一點的倍數', 5000); return; }
  if (len > maxLen + 0.05) { toast('縮時攝影一次最多 ' + (maxLen / 60) + ' 分鐘的影片，請先修剪或分割', 5000); return; }
  pause();
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  try {
    const v = await vpVideo(c), fps = 30, n = Math.max(2, Math.floor(len * fps / f));
    const k = Math.min(1, (mob ? 1280 : 1920) / Math.max(v.videoWidth, v.videoHeight)), w = Math.round(v.videoWidth * k / 2) * 2, hh = Math.round(v.videoHeight * k / 2) * 2;
    const cv = mk(w, hh), x = cv.getContext('2d'), enc = await mp4Writer(w, hh, fps, false);
    x.imageSmoothingQuality = 'high';
    try {
      for (let i = 0; i < n; i++) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, c.in + Math.min(len - 0.02, (i + 0.5) * f / fps));
        x.drawImage(v, 0, 0, w, hh);
        await enc.add(cv);
        if (i % 5 === 0) aiStatus('正在做縮時攝影（' + (i + 1) + '／' + n + '）…' + vpEta(t0, i / n), i / n);
      }
    } finally { vpDrop(v); }
    const buf = await enc.finish(null);
    aiStatus(null);
    await replaceClip(c, buf, f + 'x縮時_' + c.name.replace(/\.[^.]+$/, '') + '.mp4', t => {
      if (t.auto) return null;
      t.at = Math.max(0, (t.at - c.in) / f); t.dur = Math.max(0.5, t.dur / f);
      return true;
    });
    const nc = V.clips.find(q => q.id === V.sel);
    if (nc) { nc.speed = 1; nc.vol = 0; rebuildTL(); vPanel(); vCommit(); }
    toast('已做成 ' + f + ' 倍縮時（' + (n / fps).toFixed(1) + ' 秒）。加速的聲音已經拿掉，建議加上配樂。不滿意可以按復原。', 6000);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') toast('縮時攝影失敗：這個影片格式沒辦法逐格讀取，或瀏覽器不支援影片編碼。', 6000);
  }
  VP.busy = false;
}

// ── 手機上的 AI 處理：先做開頭一小段給你看，滿意再處理整段 ──
const PV81 = { on: false };
function previewWrap(name, label) {
  const f0 = window[name];
  if (typeof f0 !== 'function') return;
  window[name] = async function (c, ...rest) {
    if (PV81.on || !c || c.kind !== 'video' || !isTouchDevice() || VP.busy || (c.out - c.in) < 3 || window.__noPreview) return f0.call(this, c, ...rest);
    const buf = await aiPreview(f0, c, rest);
    if (!buf) return;
    if (await previewAsk(buf, label)) return f0.call(this, c, ...rest);
  };
}
async function aiPreview(f0, c, rest) {
  const out0 = c.out, rc = replaceClip;
  let buf = null;
  PV81.on = true;
  c.out = Math.min(out0, c.in + 1.5);
  replaceClip = async (cc, b) => { buf = b; throw new Error('cancelled'); };
  try { await f0(c, ...rest); } catch (e) { /* 失敗時原本的函式自己會提示 */ }
  finally { replaceClip = rc; c.out = out0; PV81.on = false; VP.busy = false; }
  if (!buf && !VP.cancel) return null;
  return buf;
}
function previewAsk(buf, label) {
  return new Promise(res => {
    const card = $('#dlgCard'), url = URL.createObjectURL(new Blob([buf], { type: 'video/mp4' }));
    const v = h('video', { src: url, autoplay: true, loop: true, muted: true, playsinline: true, class: 'pv-video' });
    v.muted = true;
    const done = ok => { $('#dlg').hidden = true; v.pause(); URL.revokeObjectURL(url); res(ok); };
    card.style.maxWidth = '';
    card.replaceChildren(h('h2', { text: label + '：先看前 1.5 秒' }), v,
      h('p', { text: '這是開頭一小段的效果。滿意的話再處理整段，處理時可以按「縮小，繼續剪輯」。' }),
      h('div', { class: 'actions' }, h('button', { class: 'btn', text: '不要了', onclick: () => done(false) }), h('button', { class: 'btn primary', text: '處理整段', onclick: () => done(true) })));
    $('#dlg').hidden = false;
  });
}
previewWrap('slowmoClip', 'AI 慢動作');
previewWrap('upscaleClip', 'AI 畫質提升');
previewWrap('smooth60Clip', '補幀到 60 格');
previewWrap('dewmClip', 'AI 去浮水印');
previewWrap('animeClip', '動漫風');

// ── 面板：在原本的面板加上關鍵影格、卡點、縮時、快捷鍵說明 ──
const _vPanel81 = vPanel;
vPanel = function () {
  const r = _vPanel81.apply(this, arguments);
  try { edit2Panel(); } catch (e) { console.warn(e); }
  return r;
};
function edit2Panel() {
  const root = $('#videoPanel');
  const text = V.texts.find(t => t.id === V.selText), clip = V.clips.find(c => c.id === V.sel);
  if (text && !text.auto && !clip) {
    const del = $$('#videoPanel > .btn.danger')[0];
    kfPanel(root, text, del);
    return;
  }
  const over = !clip && !text && V.selOver ? V.overlays.find(o => o.id === V.selOver) : null;
  if (over) { kfPanel(root, over, $$('#videoPanel > .btn.danger')[0]); return; }
  if (clip && clip.kind === 'video') {
    // 縮時攝影放在「變速曲線」下面
    const h3 = $$('#videoPanel h3').find(x => x.textContent === '變速曲線');
    if (h3) {
      const after = h3.nextElementSibling, box = h('div');
      box.append(h('h3', { text: '縮時攝影（日落、車流、做菜）' }));
      chips(box, TIMELAPSE, '', f => timelapseClip(clip, f));
      (after || h3).after(...box.childNodes);
    }
    return;
  }
  if (!clip && !text && !V.selVoice && V.clips.length) {
    // 配樂的設定裡加「自動卡點」
    if (V.music) {
      const sum = $$('#videoPanel summary').find(s => s.textContent.startsWith('配樂：'));
      const body = sum && sum.parentElement.querySelector('.group-body');
      if (body) {
        const box = h('div');
        box.append(h('h3', { text: '自動卡點（畫面跟著節拍切換）' }));
        chips(box, [['snap', '照原長度'], [2, '每 2 拍換'], [4, '每 4 拍換']], '', v => beatSync(v));
        box.append(h('p', { class: 'hint', text: '依配樂的節拍調整每個片段的長度，換畫面的瞬間剛好在拍子上。' }));
        const first = body.querySelector('.row');
        if (first && first.nextElementSibling) first.nextElementSibling.after(...box.childNodes); else body.append(...box.childNodes);
      }
    }
    if (!isTouchDevice()) root.append(h('button', { class: 'btn ghost wide', text: '⌨ 鍵盤快捷鍵', title: '按 ? 也可以打開', onclick: showVideoKeys }));
  }
}

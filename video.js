// 剪輯模式：片段依序排在一條時間軸上，另有文字軌和一條配樂
const VC = $('#vc');
const vctx = VC.getContext('2d');
const V = {
  clips: [], texts: [], music: null, voices: [], selVoice: null,
  t: 0, playing: false, active: null, lastTs: 0,
  sel: null, selText: null, aspect: '16:9', res: 720, pps: 50,
  exporting: false, rec: null, cancelled: false, audio: null
};
const V_ASPECTS = { '16:9': [16, 9], '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5] };
const V_FILTERS = [
  ['none', '原片', '', null],
  ['fresh', '清新', 'brightness(1.08) saturate(1.15) contrast(.96)', null],
  ['warm', '暖陽', 'saturate(1.15)', 'rgba(255,150,40,.22)'],
  ['cool', '冷調', 'contrast(1.06) saturate(.9)', 'rgba(60,130,255,.22)'],
  ['bw', '黑白', 'grayscale(1) contrast(1.1)', null],
  ['vintage', '復古', 'sepia(.6) contrast(.95) brightness(1.03)', null],
  ['vivid', '鮮豔', 'saturate(1.5) contrast(1.1)', null],
  ['film', '膠片', 'contrast(1.1) saturate(.85) sepia(.15)', null]
];
let vid = 0;
const clipDur = c => (c.out - c.in) / c.speed;
const totalDur = () => V.clips.reduce((s, c) => s + clipDur(c), 0);
const fmtTime = t => Math.floor(t / 60) + ':' + (t % 60).toFixed(1).padStart(4, '0');

function locate(t) {
  let s = 0;
  for (let i = 0; i < V.clips.length; i++) {
    const c = V.clips[i], d = clipDur(c);
    if (t < s + d) return { clip: c, idx: i, start: s, local: t - s };
    s += d;
  }
  return { clip: null, idx: -1, start: s, local: 0 };
}
function clipStart(c) {
  let s = 0;
  for (const k of V.clips) { if (k === c) return s; s += clipDur(k); }
  return s;
}
// 文字都掛在某個片段上；at、dur 用片段的原始時間記錄，修剪、變速、換順序後仍會對得上
function textLocal(tx, c) {
  if (tx.auto && !c.capOn) return null;
  const k = c.kind === 'video' ? c.speed : 1, rel = (tx.at - (c.kind === 'video' ? c.in : 0)) / k;
  const s = Math.max(0, rel), e = Math.min(clipDur(c), rel + tx.dur / k);
  return e - s < 0.02 ? null : { s, e };
}
function addClipText(c) {
  const L = locate(V.t), local = L.clip === c ? Math.min(L.local, Math.max(0, clipDur(c) - 0.5)) : 0;
  const k = c.kind === 'video' ? c.speed : 1;
  const tx = { id: ++vid, clip: c.id, at: (c.kind === 'video' ? c.in : 0) + local * k, dur: Math.max(1, clipDur(c) - local) * k, text: '輸入文字', pos: 'bottom', size: 7, color: '#ffffff' };
  V.texts.push(tx); V.selText = tx.id; V.sel = null;
  rebuildTL(); vPanel(); seek(clipStart(c) + local + 0.3);
  selectAllIn('#vTextEdit');
}
function videoDims(res) {
  const [a, b] = V_ASPECTS[V.aspect];
  return a >= b ? [Math.round(res * a / b / 2) * 2, res] : [res, Math.round(res * b / a / 2) * 2];
}
function setVideoSize() {
  const [w, hh] = videoDims(V.res);
  VC.width = w; VC.height = hh;
  fit(VC);
  drawFrame();
}

// ── 畫出目前時間點的畫面 ──
function clipFilter(c) {
  const preset = V_FILTERS.find(f => f[0] === c.filter) || V_FILTERS[0];
  let s = preset[2];
  if (c.b) s += ' brightness(' + (1 + c.b / 100 * 0.6) + ')';
  if (c.c) s += ' contrast(' + (1 + c.c / 100 * 0.6) + ')';
  if (c.s) s += ' saturate(' + (1 + c.s / 100) + ')';
  return { css: s.trim() || 'none', overlay: preset[3] };
}
const V_TRANS = [['none', '無'], ['fade', '淡化'], ['slide', '滑入'], ['push', '推移'], ['up', '上推'], ['zoom', '放大'], ['wipe', '擦除'], ['flash', '閃白'], ['blur', '模糊'], ['whip', '甩鏡'], ['zoomthru', '穿越'], ['spin', '旋轉'], ['circle', '圓形展開'], ['blinds', '百葉窗'], ['glitch', '故障'], ['burn', '漏光']];
const V_TEXT_ANIM = [['fade', '淡入'], ['up', '上滑'], ['pop', '彈出'], ['type', '打字'], ['bounce', '逐字彈跳'], ['wave', '波浪'], ['karaoke', '逐字亮起'], ['glow', '霓虹'], ['blur', '模糊浮現'], ['none', '無']];
// 自動字幕的動畫（整個片段的字幕一起套用）
const V_CAP_ANIM = [['none', '無'], ['karaoke', '逐字亮起'], ['pop', '彈出'], ['type', '打字'], ['bounce', '逐字彈跳']];
const easeBack = p => { const k = 1.9; return 1 + (k + 1) * Math.pow(p - 1, 3) + k * Math.pow(p - 1, 2); };
const TRANS_DUR = 0.6;
const easeOut = p => 1 - Math.pow(1 - p, 3);
// 把一個片段在某個時間點的畫面畫到 ctx：含濾鏡、旋轉、緩慢推近、暗角
function drawClip(ctx, c, local, W, H) {
  const sw = c.kind === 'video' ? c.el.videoWidth : c.el.width, sh = c.kind === 'video' ? c.el.videoHeight : c.el.height;
  if (!sw || !sh) return;
  const turned = c.rot % 180 !== 0, rw = turned ? sh : sw, rh = turned ? sw : sh;
  const cover = Math.max(W / rw, H / rh), contain = Math.min(W / rw, H / rh);
  const f = clipFilter(c), d = clipDur(c), prog = d > 0 ? clamp(local / d, 0, 1) : 0;
  // 3D 立體：依景深重新取樣的畫面；景深還沒算好時先用慢慢推近代替
  const src3 = c.kb === '3d' && c.kind === 'image' && typeof p3Frame === 'function' ? p3Frame(c, prog) : null;
  const kb = c.kb === 'in' || (c.kb === '3d' && !src3) ? 1 + 0.18 * prog : c.kb === 'out' ? 1.18 - 0.18 * prog : 1;
  const srcB = src3 ? null : typeof clipPostFrame === 'function' ? clipPostFrame(c) : c.beauty && (c.beauty.smooth || c.beauty.white) && typeof beautyFrame === 'function' ? beautyFrame(c) : null;   // 美顏、瘦臉大眼、調色檔
  const put = (sc, css, overlay, tg, src, op) => {
    const dw = sw * sc, dh = sh * sc, g = tg || ctx, [ox, oy] = followShift(c, dw, dh, W, H);
    g.save();
    g.translate(W / 2 + ox, H / 2 + oy); g.rotate(c.rot * Math.PI / 180); g.scale(c.flip ? -1 : 1, 1);
    if (c.stab && typeof stabApply === 'function') stabApply(g, c, dw);   // 防手震
    if (op) g.globalCompositeOperation = op;
    if (HAS_FILTER && css) g.filter = css;
    g.drawImage(src || c.el, -dw / 2, -dh / 2, dw, dh);
    g.filter = 'none';
    if (c.blur && !op && typeof blurApply === 'function') blurApply(g, c, dw, dh, css);   // 打碼
    if (overlay) {
      g.globalCompositeOperation = 'soft-light';
      g.fillStyle = overlay;
      g.fillRect(-dw / 2, -dh / 2, dw, dh);
    }
    g.restore();
  };
  ctx.save();
  if ((c.fx === 'shake' || c.fx === 'pulse') && typeof fxPre === 'function') fxPre(ctx, c, local, W, H);   // 特效：震動、節拍縮放
  // 開頭淡入、結尾淡出分開設定（舊版的 fade 代表兩個都開）
  const fadeLen = Math.min(0.5, d / 2), fin = c.fadeIn || c.fade, fout = c.fadeOut || c.fade;
  if (fin || fout) ctx.globalAlpha = clamp(Math.min(fin ? local / fadeLen : 1, fout ? (d - local) / fadeLen : 1), 0, 1);
  // 模糊背景：先鋪一層放大、模糊的同一個畫面，再把完整畫面疊上去
  const sc = (c.fit === 'cover' ? cover : contain) * c.zoom * kb;
  const mask = c.bgx ? personMask(c.el) : null;
  if (c.prod && c.prodData && c.kind === 'image' && typeof prodDraw === 'function') prodDraw(ctx, c, local, W, H, f);   // 商品動態
  else if (mask) {
    // 人像去背：先畫新背景，再把「人」單獨疊上去
    drawBgx(ctx, c, sw, sh, cover, f.css, W, H);
    if (!V.personCv || V.personCv.width !== W || V.personCv.height !== H) V.personCv = mk(W, H);
    const px = V.personCv.getContext('2d');
    px.clearRect(0, 0, W, H);
    put(sc, f.css, f.overlay, px, srcB);
    put(sc, '', null, px, mask, 'destination-in');
    ctx.drawImage(V.personCv, 0, 0);
  } else {
    if (c.fit === 'blur') blurBackdrop(ctx, c, sw, sh, cover * 1.1, f.css, W, H);
    put(sc, f.css, f.overlay, null, src3 || srcB);
  }
  if (c.vig) {
    const diag = Math.hypot(W, H) / 2, g = ctx.createRadialGradient(W / 2, H / 2, diag * 0.45, W / 2, H / 2, diag);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,' + (c.vig / 100 * 0.85) + ')');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  }
  if (c.fx && c.fx !== 'none' && c.fx !== 'shake' && c.fx !== 'pulse' && typeof fxPost === 'function') fxPost(ctx, c, local, W, H);   // 特效：疊在畫面上
  ctx.restore();
}
// 模糊背景：先把畫面畫進很小的畫布再放大，放大時自然變模糊。
// 直接在大畫布上用 blur 濾鏡非常耗效能，1080p 以上匯出會跟不上、影片變卡
function blurBackdrop(ctx, c, sw, sh, sc, css, W, H, light) {
  const k = 1 / 12, bw = Math.max(8, Math.round(W * k)), bh = Math.max(8, Math.round(H * k));
  if (!V.blurCv) V.blurCv = mk(bw, bh);
  const b = V.blurCv;
  if (b.width !== bw || b.height !== bh) { b.width = bw; b.height = bh; }
  const x = b.getContext('2d'), dw = sw * sc * k, dh = sh * sc * k;
  x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.fillStyle = '#000'; x.fillRect(0, 0, bw, bh);
  x.save();
  x.translate(bw / 2, bh / 2); x.rotate(c.rot * Math.PI / 180); x.scale(c.flip ? -1 : 1, 1);
  if (HAS_FILTER) x.filter = (css === 'none' ? '' : css + ' ') + (light ? 'blur(1px)' : 'blur(1.5px) brightness(.65)');
  x.drawImage(c.el, -dw / 2, -dh / 2, dw, dh);
  x.restore();
  x.filter = 'none';
  if (!HAS_FILTER && !light) { x.fillStyle = 'rgba(0,0,0,.35)'; x.fillRect(0, 0, bw, bh); }
  ctx.save();
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(b, 0, 0, W, H);
  ctx.restore();
}
function drawFrame() {
  const W = VC.width, H = VC.height, total = totalDur();
  const L = locate(Math.min(V.t, Math.max(0, total - 0.001)));
  const c = L.clip;
  if (c && c.kind === 'video' && c.el.readyState < 2) return; // 還沒有畫面可畫，先留著上一格
  vctx.fillStyle = '#000000';
  vctx.fillRect(0, 0, W, H);
  V.hits = [];   // 畫面上每段文字、畫中畫的範圍：在預覽畫面上點一下就能選取、拖曳
  if (c) {
    // 轉場：播放到新片段時，用上一段的最後一格和新片段做過場
    const T = Math.min(c.transDur || TRANS_DUR, clipDur(c) / 2);   // 個別片段可以有比較長的轉場（伸縮家具接實拍）
    const tr = c.trans && c.trans !== 'none' && V.prevFrame && V.prevFor === c.id && L.local < T ? c.trans : null;
    if (!tr) drawClip(vctx, c, L.local, W, H);
    else {
      if (!V.layer || V.layer.width !== W || V.layer.height !== H) V.layer = mk(W, H);
      const lx = V.layer.getContext('2d'), p = easeOut(L.local / T);
      let prev = V.prevFrame;
      // 上一段還在繼續播（交叉淡化）：用它現在的畫面，不用停住的最後一格
      const xf = V.xf && V.xf.next === c && V.xf.clip.el.readyState >= 2 ? V.xf.clip : null;
      if (xf) {
        if (!V.layer2 || V.layer2.width !== W || V.layer2.height !== H) V.layer2 = mk(W, H);
        const l2 = V.layer2.getContext('2d');
        l2.fillStyle = '#000000'; l2.fillRect(0, 0, W, H);
        drawClip(l2, { ...xf, fadeOut: false, fade: false }, clipDur(xf) + L.local, W, H);
        prev = V.layer2;
      }
      lx.fillStyle = '#000000'; lx.fillRect(0, 0, W, H);
      drawClip(lx, c, L.local, W, H);
      transDraw(vctx, prev, V.layer, tr, L.local / T, W, H);
    }
  }
  if (V.overlays.length) drawOverlays(vctx, W, H);
  if (V.mv && typeof mvDraw === 'function') mvDraw(vctx, W, H);
  if (V.clean) return;   // 擷取畫面時不要文字和浮水印
  for (const tx of V.texts) {
    if (!c || tx.clip !== c.id) continue;
    const sp = textLocal(tx, c);
    if (!sp || L.local < sp.s || L.local > sp.e) continue;
    const st = tx.auto ? c.cap : tx, anim = tx.auto ? (c.cap.anim || 'none') : (st.anim || 'fade');
    const tin = clamp((L.local - sp.s) / 0.35, 0, 1), tout = clamp((sp.e - L.local) / 0.25, 0, 1), e = easeOut(tin);
    // 關鍵影格：位置、縮放、旋轉、透明度隨時間變化（沒有設定時是 null，照原本的位置畫）
    const kq = !tx.auto && typeof kfAt === 'function' ? kfAt(tx, L.local - sp.s) : null;
    const a = (anim === 'none' ? 1 : anim === 'type' || anim === 'karaoke' || anim === 'wave' || anim === 'bounce' ? Math.min(tout, anim === 'karaoke' || anim === 'wave' ? clamp((L.local - sp.s) / 0.12, 0, 1) : 1) : Math.min(tin, tout)) * (kq ? kq.a : 1);
    const body = capText(tx), lines = body.split('\n');
    let size = H * st.size / 100, shown = lines;
    if (anim === 'type') {
      const n = Math.ceil(body.length * clamp((L.local - sp.s) / Math.max(0.3, (sp.e - sp.s) * 0.6), 0, 1));
      shown = body.slice(0, n).split('\n');
    }
    vctx.save();
    const fam = FONTS[st.font || 'hei'][1];
    vctx.font = '700 ' + size + 'px ' + fam;
    const widest = Math.max(...lines.map(l => vctx.measureText(l).width));
    if (widest > W * 0.92) { size *= W * 0.92 / widest; vctx.font = '700 ' + size + 'px ' + fam; }
    vctx.globalAlpha = a; vctx.textAlign = 'center'; vctx.textBaseline = 'middle';
    if (tx.sticker) { vctx.shadowColor = 'rgba(0,0,0,.35)'; vctx.shadowBlur = size * 0.12; vctx.shadowOffsetY = size * 0.04; }
    vctx.lineJoin = 'round'; vctx.lineWidth = size * 0.16; vctx.strokeStyle = 'rgba(0,0,0,.85)'; vctx.fillStyle = st.color;
    let cy = H * (st.pos === 'top' ? 0.14 : st.pos === 'middle' ? 0.5 : 0.86) + (anim === 'up' ? (1 - e) * size * 0.9 : 0), cx = W / 2;
    // 跟著物體移動：位置來自框選追蹤的結果
    if (kq) { cx = kq.x * W; cy = kq.y * H + (anim === 'up' ? (1 - e) * size * 0.9 : 0); }
    if (tx.follow && typeof followTextPos === 'function') { const fp = followTextPos(tx, c, L.local, W, H, size, lines.length); if (fp) { cx = fp.x; cy = fp.y + (anim === 'up' ? (1 - e) * size * 0.9 : 0); } }
    if (kq && (kq.s !== 1 || kq.r)) { vctx.translate(cx, cy); vctx.rotate(kq.r * Math.PI / 180); vctx.scale(kq.s, kq.s); vctx.translate(-cx, -cy); }
    if (!tx.auto) { const ks = kq ? kq.s : 1; V.hits.push({ kind: 'text', id: tx.id, x: cx, y: cy, w: (widest * size / (H * st.size / 100) + size * 0.4) * ks, h: (lines.length * size * 1.25 + size * 0.2) * ks }); }
    if (anim === 'pop') { const k = 0.6 + 0.4 * (tin < 1 ? easeBack(tin) : 1); vctx.translate(cx, cy); vctx.scale(k, k); vctx.translate(-cx, -cy); }
    if (anim === 'blur') { const k = 1.08 - 0.08 * e; vctx.translate(cx, cy); vctx.scale(k, k); vctx.translate(-cx, -cy); if (HAS_FILTER && tin < 1) vctx.filter = 'blur(' + ((1 - e) * size * 0.22).toFixed(1) + 'px)'; }
    // 逐字亮起：沒唸到的字是白色，唸到的字換成重點色（白字就用黃色）並發光
    const hl = /^#f{6}$/i.test(st.color) ? '#ffd24a' : st.color, total = body.replace(/\n/g, '').length;
    const lit = anim === 'karaoke' ? total * clamp((L.local - sp.s) / Math.max(0.3, (sp.e - sp.s) * 0.88), 0, 1) : 0;
    if (anim === 'glow') {
      // 霓虹：一開始閃兩下，之後光暈慢慢呼吸
      const flick = tin < 1 ? (Math.sin(tin * 38) > -0.2 ? 1 : 0.25) : 1;
      vctx.globalAlpha = a * flick; vctx.shadowColor = hl; vctx.shadowBlur = size * (0.45 + 0.18 * Math.sin(L.local * 5));
      vctx.lineWidth = size * 0.07; vctx.strokeStyle = hl; vctx.fillStyle = '#ffffff';
    }
    let ci = 0;
    shown.forEach((l, i) => {
      const y = cy + (i - (lines.length - 1) / 2) * size * 1.25;
      if (st.bg) {
        const tw = vctx.measureText(lines[i] || l).width + size * 0.7;
        vctx.save(); vctx.shadowBlur = 0; vctx.fillStyle = 'rgba(0,0,0,.62)';
        roundRectPath(vctx, cx - tw / 2, y - size * 0.66, tw, size * 1.3, size * 0.2); vctx.fill(); vctx.restore();
      }
      if (anim !== 'karaoke' && anim !== 'wave' && anim !== 'bounce') {
        if (!st.bg && !tx.sticker) vctx.strokeText(l, cx, y);
        if (anim === 'glow') { vctx.fillText(l, cx, y); vctx.shadowBlur *= 0.4; }
        vctx.fillText(l, cx, y);
        ci += l.length;
        return;
      }
      // 一個字一個字畫
      const chars = Array.from(l), ws = chars.map(ch => vctx.measureText(ch).width), lw = ws.reduce((s2, x) => s2 + x, 0);
      let x = cx - lw / 2;
      vctx.textAlign = 'left';
      chars.forEach((ch, j) => {
        let dy = 0, k = 1, al = 1, col = st.color, glow = 0;
        if (anim === 'wave') dy = Math.sin(L.local * 5 - (ci + j) * 0.55) * size * 0.1;
        else if (anim === 'bounce') { const q = clamp((L.local - sp.s - (ci + j) * 0.035) / 0.32, 0, 1); k = q > 0 ? easeBack(q) : 0; dy = (1 - Math.min(1, k)) * size * 0.5; al = clamp(q * 3, 0, 1); }
        else { const on = ci + j < lit; col = on ? hl : '#ffffff'; glow = on ? size * 0.28 : 0; }
        if (al <= 0 || k <= 0) { x += ws[j]; return; }
        vctx.save();
        vctx.globalAlpha = a * al;
        vctx.translate(x + ws[j] / 2, y + dy); vctx.scale(k, k);
        if (!st.bg && !tx.sticker) vctx.strokeText(ch, -ws[j] / 2, 0);
        vctx.fillStyle = col;
        if (glow) { vctx.shadowColor = hl; vctx.shadowBlur = glow; }
        vctx.fillText(ch, -ws[j] / 2, 0);
        vctx.restore();
        x += ws[j];
      });
      vctx.textAlign = 'center';
      ci += chars.length;
    });
    vctx.restore();
  }
  if (V.mv && typeof mvDrawText === 'function') mvDrawText(vctx, W, H);
  if (V.mark) {
    const m = V.mark, w = W * m.size / 100, hh = w * m.cv.height / m.cv.width, pad = W * 0.03;
    vctx.save();
    vctx.globalAlpha = m.alpha;
    vctx.imageSmoothingQuality = 'high';
    vctx.drawImage(m.cv, m.pos[1] === 'r' ? W - w - pad : pad, m.pos[0] === 'b' ? H - hh - pad : pad, w, hh);
    vctx.restore();
  }
}

// ── 聲音：每個影片和配樂各有一個音量節點，匯出時一起錄進去 ──
function ensureAudio() {
  if (!V.audio) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      const ac = new AC(), master = ac.createGain(), dest = ac.createMediaStreamDestination();
      master.connect(ac.destination); master.connect(dest);
      V.audio = { ac, master, dest, nodes: new WeakMap() };
    } catch (e) { return; }
  }
  if (V.audio.ac.state === 'suspended') V.audio.ac.resume().catch(() => {});
}
function setGain(el, vol) {
  if (!V.audio) { el.volume = clamp(vol, 0, 1); return; }
  let n = V.audio.nodes.get(el);
  if (!n) {
    try {
      const src = V.audio.ac.createMediaElementSource(el), gain = V.audio.ac.createGain();
      src.connect(gain); gain.connect(V.audio.master);
      n = { gain };
      V.audio.nodes.set(el, n);
    } catch (e) { el.volume = clamp(vol, 0, 1); return; }
  }
  n.gain.gain.value = vol;
}

// ── 播放 ──
// 逐格匯出（聲音已經離線混好）時，畫面跟不上就把整個時間軸放慢播，V.rate 是倍率
const offlineExport = () => !!(V.exporting && V.enc && V.enc.offline);
// 接近片段交界、畫中畫開始或結束時先放慢：那幾格要啟動新影片或新效果，比較花時間
function nearEvent() {
  const t = V.t, win = 0.3;
  let s = 0;
  // 有轉場的交界：轉場期間兩段影片同時在解碼，整段轉場都要放慢
  for (let i = 0; i < V.clips.length; i++) {
    s += clipDur(V.clips[i]);
    const nx = V.clips[i + 1], after = nx && nx.trans && nx.trans !== 'none' ? TRANS_DUR + 0.15 : win;
    if (t > s - win && t < s + after) return true;
    if (s > t + win) break;
  }
  for (const o of V.overlays) { if (Math.abs(o.start - t) < win || Math.abs(o.start + o.out - o.in - t) < win) return true; }
  return false;
}
const playRate = () => offlineExport() ? V.rate * (nearEvent() ? 0.4 : 1) : 1;
// 瀏覽器只接受 0.0625～16 倍，超出會直接丟錯讓匯出停住
const setPR = (el, r) => { r = Math.min(16, Math.max(0.0625, r)); if (Math.abs(el.playbackRate - r) > 0.005) el.playbackRate = r; };
function activate(c, local) {
  const prev = V.active;
  if (prev && prev.alt && prev.alt !== c.alt) prev.alt.pause();
  endXfade();
  if (prev && prev.kind === 'video' && prev.el !== c.el) {
    // 交叉淡化：下一段有轉場、上一段後面還有畫面，就讓它靜音繼續播一下，兩段一起淡入淡出
    if (V.playing && c.trans && c.trans !== 'none' && V.clips[V.clips.indexOf(c) - 1] === prev && prev.el.currentTime < prev.srcDur - 0.1) { V.xf = { clip: prev, next: c }; setGain(prev.el, 0); }
    else prev.el.pause();
  }
  V.active = c; V.ctEl = null;
  if (c.kind !== 'video') return;
  const v = c.el, want = c.in + local * c.speed;
  if (Math.abs(v.currentTime - want) > 0.08) v.currentTime = want;
  setPR(v, c.speed * playRate());
  setGain(v, c.alt ? 0 : c.vol);
  v.play().catch(() => {});
  if (c.alt && !offlineExport()) { c.alt.playbackRate = c.speed; setGain(c.alt, c.vol); c.alt.currentTime = want; c.alt.play().catch(() => {}); }
}
function endXfade() { if (V.xf) { if (V.xf.clip.el !== (V.active && V.active.el)) V.xf.clip.el.pause(); V.xf = null; } }
// 替代音軌（降噪、人聲分離、變聲後的聲音）跟著影片的時間走
function syncAlt(c) {
  const a = c.alt, v = c.el;
  if (!a) return;
  if (v.paused || v.seeking || V.hold || offlineExport()) { if (!a.paused) a.pause(); return; }
  if (Math.abs(a.currentTime - v.currentTime) > 0.12) a.currentTime = v.currentTime;
  if (a.paused) a.play().catch(() => {});
}
// 影片以外的聲音：一首配樂，加上任意多段錄音、虛擬人聲。每一段有自己在時間軸上的開始時間
function audioItems() {
  const list = [];
  if (V.music) list.push({ el: V.music.el, start: 0, offset: V.music.offset, dur: V.music.dur, vol: V.music.vol });
  for (const v of V.voices) list.push({ el: v.el, start: v.start, offset: 0, dur: v.dur, vol: v.vol });
  for (const o of V.overlays) if (o.kind === 'video') list.push({ el: o.el, start: o.start, offset: o.in, dur: o.out, vol: o.vol, vid: true });
  return list;
}
// 讓每一段聲音跟上播放頭：該響的開始播、不該響的停下來。hard 表示剛跳過時間，位置要重新對準
function syncAudio(hard) {
  const off = offlineExport();
  for (const a of audioItems()) {
    const local = V.t - a.start + a.offset, on = V.playing && V.t >= a.start && local < a.dur - 0.03 && (!off || a.vid);
    if (on) {
      if (off) { const pr = playRate(); setPR(a.el, pr); if (!a.el.paused && Math.abs(a.el.currentTime - local) > 0.25) a.el.currentTime = local; }
      else if (a.vid && a.el.playbackRate !== 1) a.el.playbackRate = 1;
      if (a.el.paused || hard) {
        setGain(a.el, a.vol);
        if (Math.abs(a.el.currentTime - local) > 0.15) a.el.currentTime = local;
        a.el.play().catch(() => {});
      }
    } else if (!a.el.paused) a.el.pause();
  }
}
// 播放前先把字幕用到的字載好、畫過一次：第一次畫中文字要等字型，播放中才畫會頓一下
function warmTexts() {
  const items = [];
  for (const tx of V.texts) { const c = V.clips.find(x => x.id === tx.clip), st = tx.auto && c ? c.cap : tx; if (st) items.push([capText(tx), FONTS[st.font || 'hei'][1], VC.height * (st.size || 6) / 100]); }
  if (V.mv && V.mv.lyrics) { const fam = FONTS[(typeof MV_LOOKS !== 'undefined' && MV_LOOKS[V.mv.look] && MV_LOOKS[V.mv.look].font) || 'hei'][1]; for (const l of V.mv.lyrics) items.push([l.text, fam, VC.height * 0.05]); if (V.mv.title) items.push([V.mv.title, fam, VC.height * 0.08]); }
  const key = items.map(i => i.join()).join('|');
  if (!items.length || V.warmKey === key) return;
  V.warmKey = key;
  vctx.save(); vctx.globalAlpha = 0.004;
  for (const [text, fam, size] of items) {
    const font = '700 ' + Math.round(size) + 'px ' + fam;
    if (document.fonts && document.fonts.load) document.fonts.load(font, text).catch(() => {});
    vctx.font = font; vctx.fillText(text, 0, size);
  }
  vctx.restore();
}
function play() {
  const total = totalDur();
  if (total <= 0) { toast('先加入影片或圖片'); return; }
  if (V.t >= total - 0.03) V.t = 0;
  ensureAudio();
  warmTexts();
  V.playing = true; V.active = null; V.lastTs = performance.now();
  $('#playBtn').textContent = '暫停';
  syncAudio(true);
  requestAnimationFrame(tick);
}
function pause() {
  V.playing = false;
  if (V.active && V.active.kind === 'video') V.active.el.pause();
  if (V.active && V.active.alt) V.active.alt.pause();
  endXfade();
  V.active = null;
  for (const a of audioItems()) a.el.pause();
  $('#playBtn').textContent = '播放';
}
function tick(now) {
  if (!V.playing) return;
  if (V.repairing) { V.lastTs = now; requestAnimationFrame(tick); return; }   // 正在補漏掉的格子

  const rawDt = (now - V.lastTs) / 1000, dt = Math.min(0.1, rawDt);
  V.lastTs = now;
  // 逐格匯出：這一輪畫面花的時間，影片會往前走多少格？快要超過一格就先放慢，不要等到漏格才調
  if (offlineExport() && V.enc.on && !V.hold) {
    // 留一半的餘裕：偶爾有一輪特別慢（例如瀏覽器整理記憶體）也不會漏格
    const adv = rawDt * V.rate * V.enc.fps;
    V.enc.adv = Math.max(adv, (V.enc.adv || 0) * 0.9);
    if (adv > 0.8) { V.rate = Math.max(0.15, V.rate * Math.min(0.9, 0.6 / adv)); V.enc.good = 0; }
  }
  const total = totalDur(), L = locate(V.t), c = L.clip;
  if (!c) { finishPlayback(total); return; }
  if (V.active !== c) activate(c, L.local);
  if (c.kind === 'video') {
    const v = c.el;
    if (offlineExport()) {
      const pr = playRate(), want = c.speed * pr;
      setPR(v, want);
      if (V.xf) setPR(V.xf.clip.el, V.xf.clip.speed * pr);
    }
    if (v.paused && !v.ended && !V.busyPaused && v.currentTime < c.out - 0.02 && now - (V.retryAt || 0) > 500) {
      V.retryAt = now;
      v.play().catch(err => { if (err && err.name === 'NotAllowedError' && V.playing) askTapToPlay(v); });
    }
    if (!v.seeking && v.readyState >= 2) {
      if (v.currentTime >= c.out - 0.02 || v.ended) V.t = L.start + clipDur(c) + 0.0005;
      else V.t = Math.max(V.t, L.start + Math.max(0, (v.currentTime - c.in) / c.speed));
    }
    syncAlt(c);
  } else if (!V.hold) V.t += offlineExport() ? Math.min(dt * playRate(), 0.95 / V.enc.fps) : dt;   // 圖片的時間由程式控制，逐格匯出時一輪最多走一格
  if (V.xf && (V.xf.next !== c || L.local >= TRANS_DUR)) endXfade();
  preroll(L, now);
  const held = exportHold(c, now);
  if (!held) syncAudio(false);
  if (V.music && (V.music.fadeOut || (typeof duckOn === 'function' && duckOn()))) setGain(V.music.el, V.music.vol * (V.music.fadeOut ? clamp((total - V.t) / 2, 0, 1) : 1) * (typeof duckAt === 'function' ? duckAt(V.t) : 1));
  if (V.t >= total) { finishPlayback(total); return; }
  // 這一格要跨到下一段、而且下一段有設轉場：畫布上還是這一段的最後一格，先留下來做過場
  const nx = V.clips[L.idx + 1];
  if (nx && nx.trans && nx.trans !== 'none' && V.t >= L.start + clipDur(c)) { V.prevFrame = cloneCanvas(VC); V.prevFor = nx.id; }
  drawFrame(); updatePlayhead();
  if (!held || offlineExport()) encodeFrame(false);   // 逐格匯出：暫停等待的那一輪畫面也是對的，照樣送出，才不會少一格
  if (V.gif && gifGrab()) return;
  requestAnimationFrame(tick);
}
// 匯出時，下一段影片快輪到了就先跳到它的開頭，切換時才不用等
function preroll(L, now) {
  const nx = V.clips[L.idx + 1], c = L.clip;
  if (!nx || nx.kind !== 'video' || (c.kind === 'video' && nx.el === c.el)) return;
  if (L.start + clipDur(c) - V.t > 0.8 || !nx.el.paused || nx.el.seeking) return;
  if (Math.abs(nx.el.currentTime - nx.in) > 0.08) nx.el.currentTime = nx.in;
}
// 匯出時影片在跳轉、還沒開始播或解碼跟不上：先暫停錄影的時鐘和其他聲音，等畫面動起來再繼續。
// 不然這段時間會一直錄到同一格畫面，成品就會卡住
function exportHold(c, now) {
  let stuck = false, busy = false;
  // 編碼器跟不上（排隊的畫面太多）：連影片一起暫停，等它消化完再繼續，寧可匯出久一點也不要掉格
  if (V.exporting && V.enc) { const q = V.enc.ve.encodeQueueSize; busy = q > 8 || (V.busy && q > 2); }
  V.busy = busy;
  if (!busy && V.busyPaused) { V.busyPaused = false; V.ctEl = null; if (c.kind === 'video') c.el.play().catch(() => {}); }
  if (busy && c.kind === 'video' && !c.el.paused) { c.el.pause(); V.busyPaused = true; }
  if (V.exporting && !V.gif && c.kind === 'video') {
    const v = c.el;
    // 剛切到這段影片：要等它真的開始往前播（時間有在走）才算準備好；播到一半停住超過 0.4 秒也算卡住
    if (V.ctEl !== v) { V.ctEl = v; V.ct = v.currentTime; V.ctAt = now; V.ctMoved = false; }
    else if (v.currentTime !== V.ct) { V.ctMoved = !v.seeking && Math.abs(v.currentTime - V.ct) < 1; V.ct = v.currentTime; V.ctAt = now; }
    stuck = v.seeking || v.readyState < 2 || (v.paused && !v.ended && v.currentTime < c.out - 0.02) || !V.ctMoved || now - V.ctAt > 400;
  }
  if (V.exporting && !V.gif) for (const o of V.overlays) if (o.kind === 'video' && overOn(o, V.t) && (o.el.seeking || o.el.readyState < 2)) stuck = true;
  stuck = stuck || busy;
  if (stuck && !V.hold) {
    V.hold = now;
    for (const a of audioItems()) a.el.pause();
    if (V.enc) V.enc.paused = true;
    if (V.rec && V.rec.state === 'recording') try { V.rec.pause(); } catch (e) { /* 略過 */ }
  } else if (!stuck && V.hold) {
    if (V.enc) { V.enc.t0 += now - V.hold; V.enc.paused = false; }
    V.hold = 0;
    if (V.rec && V.rec.state === 'paused') try { V.rec.resume(); } catch (e) { /* 略過 */ }
    syncAudio(true);
  }
  return stuck;
}
function askTapToPlay(v) {
  if ($('#tapPlay')) return;
  const b = h('button', { id: 'tapPlay', class: 'btn primary', text: '影片被手機暫停了，點這裡繼續', style: 'position:fixed;left:50%;bottom:30%;transform:translateX(-50%);z-index:1000' });
  b.onclick = () => { b.remove(); unlockMedia(); v.play().catch(() => {}); };
  document.body.append(b);
}
function finishPlayback(total) {
  { const b = $('#tapPlay'); if (b) b.remove(); }
  V.t = total;
  pause();
  drawFrame(); updatePlayhead();
  if (V.exporting && V.rec && V.rec.state !== 'inactive') V.rec.stop();
  else if (V.exporting && V.enc) finishEncode();
  else if (V.exporting && V.gif) finishGif();
}
function seek(t) {
  V.t = clamp(t, 0, totalDur());
  V.prevFor = null;
  if (V.playing) { V.active = null; syncAudio(true); }
  else {
    const L = locate(Math.min(V.t, Math.max(0, totalDur() - 0.001)));
    if (L.clip && L.clip.kind === 'video') {
      const want = L.clip.in + L.local * L.clip.speed;
      if (Math.abs(L.clip.el.currentTime - want) > 0.02) L.clip.el.currentTime = want;
    }
    for (const o of V.overlays) if (o.kind === 'video' && overOn(o, V.t)) { const w = o.in + V.t - o.start; if (Math.abs(o.el.currentTime - w) > 0.05) o.el.currentTime = w; }
  }
  drawFrame(); updatePlayhead();
}

// ── 匯入素材 ──
function waitSeek(v, t) {
  return new Promise(res => {
    const done = () => { v.removeEventListener('seeked', done); res(); };
    v.addEventListener('seeked', done);
    setTimeout(done, 2500);
    v.currentTime = t;
  });
}
function thumbOf(src, sw, sh) {
  const c = mk(96, 54), s = Math.max(96 / sw, 54 / sh);
  c.getContext('2d').drawImage(src, (96 - sw * s) / 2, (54 - sh * s) / 2, sw * s, sh * s);
  try { return c.toDataURL('image/jpeg', 0.6); } catch (e) { return ''; }
}
function newClip(kind, el, name, dur, thumb) {
  return { id: ++vid, kind, el, name, srcDur: dur, in: 0, out: dur, speed: 1, vol: 1, filter: 'none', b: 0, c: 0, s: 0, fit: 'cover', rot: 0, flip: false, zoom: 1, fade: false, fadeIn: false, fadeOut: false, trans: 'none', kb: 'none', vig: 0, fx: 'none', thumb, file: null, capOn: true, cap: { pos: 'bottom', size: 6, color: '#ffffff' } };
}
async function addVideoFile(f) {
  const v = document.createElement('video');
  v.preload = 'auto'; v.playsInline = true;
  v.src = URL.createObjectURL(f);
  const cant = () => Object.assign(new Error('「' + f.name + '」這支影片的格式，這個瀏覽器播放不了（常見是 iPhone 拍的 HEVC／H.265）。可以改用 Edge 或 Safari 開啟網站；或在 iPhone「設定 → 相機 → 格式」選「最相容」再拍。'), { compat: true });
  await new Promise((res, rej) => {
    v.onloadedmetadata = res;
    v.onerror = () => rej(cant());
  });
  // 只有聲音、畫面解不開（瀏覽器不支援這種影片編碼）時，寬高會是 0
  if (!v.videoWidth) { await new Promise(r => { v.addEventListener('loadeddata', r, { once: true }); setTimeout(r, 2500); }); if (!v.videoWidth) { URL.revokeObjectURL(v.src); throw cant(); } }
  if (v.videoWidth * v.videoHeight > 7.5e6 && isTouchDevice() && !V.warned4k) { V.warned4k = true; toast('4K 影片在手機上剪輯會比較慢、比較耗電，匯出時建議選 1080p。', 6000); }
  if (!isFinite(v.duration)) {
    // 有些錄製檔一開始不知道長度，跳到很後面讓瀏覽器算出來
    await waitSeek(v, 1e7);
  }
  const dur = isFinite(v.duration) && v.duration > 0 ? v.duration : 10;
  await waitSeek(v, Math.min(0.2, dur / 2));
  const thumb = thumbOf(v, v.videoWidth || 16, v.videoHeight || 9);
  v.addEventListener('seeked', () => { if (!V.playing) drawFrame(); });
  v.addEventListener('loadeddata', () => { if (!V.playing) drawFrame(); });
  const clip = newClip('video', v, f.name, dur, thumb);
  clip.file = f;
  V.clips.push(clip);
  if (STT.auto && !STT.broken) queueCaptions(clip);
}
function setMusicFile(f, meta) {
  if (V.music) V.music.el.pause();
  const a = new Audio();
  a.preload = 'auto';
  a.src = URL.createObjectURL(f);
  V.music = { el: a, file: f, name: (meta && meta.title) || f.name, vol: 0.6, dur: 0, offset: 0, fadeOut: false, credit: (meta && meta.credit) || '' };
  const m = V.music;
  a.addEventListener('loadedmetadata', () => { m.dur = isFinite(a.duration) ? a.duration : 600; rebuildTL(); vPanel(); });
  a.addEventListener('error', () => { if (V.music === m) { V.music = null; rebuildTL(); vPanel(); } toast('這個瀏覽器無法播放「' + f.name + '」'); });
}
async function addMedia(files) {
  if (!files.length) return;
  pause();
  for (const f of files) {
    try {
      if (f.type.startsWith('video/') || (!f.type && /\.(mp4|mov|m4v|webm|3gp|mkv|hevc)$/i.test(f.name))) await addVideoFile(f);
      else if (f.type.startsWith('image/')) {
        const cv = await fileToCanvas(f, 3840);
        V.clips.push(newClip('image', cv, f.name, 3, thumbOf(cv, cv.width, cv.height)));
      } else if (f.type.startsWith('audio/')) setMusicFile(f);
      else toast('不支援的檔案：' + f.name);
    } catch (e) {
      // 瀏覽器解不開的影片（多半是 HEVC）：問要不要用相容模式轉一份再加入
      if (e.compat && typeof offerCompat === 'function') offerCompat(f);
      else toast(e.message || '無法讀取 ' + f.name, 4000);
    }
  }
  rebuildTL(); vPanel(); seek(V.t);
  vCommit();
  // 從首頁「快速開始」進來的：素材加好就接著做那件事
  if (V.onAdded && V.clips.length) { const f = V.onAdded; V.onAdded = null; setTimeout(f, 60); }
}

// ── 時間軸 ──
function rebuildTL() {
  const total = totalDur(), pps = V.pps, empty = !V.clips.length;
  $('#videoEmpty').hidden = !empty;
  VC.parentElement.hidden = empty;
  // 還沒有素材時跟修圖、拼圖一樣：右邊工具列和時間軸都先收起來
  $('#videoPanel').hidden = $('#video .timeline').hidden = empty;
  $('#video').classList.toggle('is-empty', empty);
  if (!empty) fit(VC);
  $('#tlInner').style.width = Math.max(total * pps + 120, 0) + 'px';
  const ruler = $('#tlRuler');
  ruler.replaceChildren();
  const step = pps >= 70 ? 1 : pps >= 30 ? 2 : pps >= 15 ? 5 : 10;
  for (let s = 0; s <= total + step; s += step) ruler.append(h('span', { style: 'left:' + s * pps + 'px', text: fmtTime(s).replace('.0', '') }));
  const tc = $('#tlClips');
  tc.replaceChildren();
  for (const c of V.clips) {
    tc.append(h('div', {
      class: 'clip', 'data-clip': c.id, 'aria-selected': String(V.sel === c.id),
      style: 'width:' + clipDur(c) * pps + 'px;' + (c.thumb ? 'background-image:url(' + c.thumb + ')' : ''),
      title: c.name
    }, h('span', { text: clipDur(c).toFixed(1) + ' 秒　' + c.name })));
  }
  const tt = $('#tlTexts');
  tt.replaceChildren();
  let cs = 0;
  for (const c of V.clips) {
    for (const tx of V.texts) {
      if (tx.clip !== c.id) continue;
      const sp = textLocal(tx, c);
      if (!sp) continue;
      tt.append(h('div', {
        class: 'tbar' + (tx.auto ? ' auto' : ''), 'data-text': tx.id, 'aria-selected': String(V.selText === tx.id), title: tx.text,
        style: 'left:' + (cs + sp.s) * pps + 'px;width:' + Math.max(10, (sp.e - sp.s) * pps - 1) + 'px', text: tx.text.split('\n')[0]
      }));
    }
    cs += clipDur(c);
  }
  const tv = $('#tlVoice');
  tv.replaceChildren();
  for (const v of V.voices) {
    tv.append(h('div', {
      class: 'vbar', 'data-voice': v.id, 'aria-selected': String(V.selVoice === v.id), title: v.name,
      style: 'left:' + v.start * pps + 'px;width:' + Math.max(14, v.dur * pps - 1) + 'px', text: ({ tts: '人聲　', amb: '環境音　' }[v.kind] || '錄音　') + v.name
    }));
  }
  tv.hidden = !V.voices.length;
  const to = $('#tlOver');
  to.replaceChildren();
  for (const o of V.overlays) {
    to.append(h('div', {
      class: 'obar', 'data-over': o.id, 'aria-selected': String(V.selOver === o.id), title: o.name,
      style: 'left:' + o.start * pps + 'px;width:' + Math.max(14, (o.out - o.in) * pps - 1) + 'px', text: '畫中畫　' + o.name
    }));
  }
  to.hidden = !V.overlays.length;
  const tm = $('#tlMusic');
  tm.replaceChildren();
  if (V.music) tm.append(h('div', { class: 'mbar', style: 'width:' + Math.max(40, Math.min(V.music.dur ? V.music.dur - V.music.offset : total, total) * pps) + 'px', text: '配樂　' + V.music.name }));
  updatePlayhead();
}
function updatePlayhead() {
  $('#playhead').style.transform = 'translateX(' + (V.t * V.pps - 1) + 'px)';
  $('#timeLabel').textContent = fmtTime(V.t) + ' / ' + fmtTime(totalDur());
  if (V.exporting && !(V.gif && V.gif.done)) $('#exportBar').style.width = (totalDur() ? V.t / (V.gif ? Math.min(GIF_MAX_SEC, totalDur()) : totalDur()) * (V.gif ? 60 : 100) : 0) + '%';
  if (V.playing) {
    const sc = $('#tlScroll'), x = V.t * V.pps;
    if (x > sc.scrollLeft + sc.clientWidth - 60 || x < sc.scrollLeft) sc.scrollLeft = Math.max(0, x - 80);
  }
}
// 在播放頭把片段切成兩段；切成功回傳 true。quiet 時切不了也不跳提示
function splitAtPlayhead(quiet) {
  pause();
  const L = locate(V.t), c = L.clip;
  if (!c || L.local < 0.1 || clipDur(c) - L.local < 0.1) { if (!quiet) toast('把播放頭移到片段中間再分割'); return false; }
  const a = { ...c, id: ++vid }, b = { ...c, id: ++vid };
  a.cap = { ...c.cap }; b.cap = { ...c.cap };
  b.trans = 'none';   // 同一段切開的後半不需要轉場
  const cutAt = c.kind === 'video' ? c.in + L.local * c.speed : L.local;
  if (c.kind === 'video') { a.out = b.in = cutAt; }
  else { a.out = L.local; b.out = c.out - L.local; }
  // 文字依切點分給前後兩段
  for (const tx of V.texts) {
    if (tx.clip !== c.id) continue;
    if (tx.at < cutAt) tx.clip = a.id;
    else { tx.clip = b.id; if (c.kind !== 'video') tx.at -= cutAt; }
  }
  V.clips.splice(L.idx, 1, a, b);
  V.sel = b.id; V.selText = null;
  rebuildTL(); vPanel(); seek(V.t);
  return true;
}
// 定格：把播放頭這一格變成一張 2 秒的靜止畫面插進去
// 在播放頭插入一張靜止畫面（2 秒）：在片段中間就先切開再插，回傳新片段
function insertStill(shot, name) {
  const L0 = locate(Math.min(V.t, Math.max(0, totalDur() - 0.001)));
  let idx;
  if (splitAtPlayhead(true)) idx = V.clips.findIndex(c => c.id === V.sel);
  else idx = L0.clip ? L0.idx + (L0.local > clipDur(L0.clip) / 2 ? 1 : 0) : V.clips.length;
  const fr = newClip('image', shot, name, 2, thumbOf(shot, shot.width, shot.height));
  V.clips.splice(idx, 0, fr);
  V.sel = fr.id; V.selText = null;
  return fr;
}
function addFreezeFrame() {
  if (!V.clips.length) { toast('先加入影片或圖片'); return; }
  pause();
  V.clean = true; V.res = 1080; setVideoSize();
  const shot = cloneCanvas(VC);
  V.clean = false; V.res = 720; setVideoSize();
  const fr = insertStill(shot, '定格畫面');
  rebuildTL(); vPanel(); seek(clipStart(fr) + 0.05);
  vCommit();
  toast('已插入 2 秒定格畫面，長度可以在右邊調整');
}
(function wireTimeline() {
  const inner = $('#tlInner');
  let scrubbing = false, drag = null;
  const at = e => (e.clientX - inner.getBoundingClientRect().left) / V.pps;
  // 拖曳中：算出放開後片段會插到第幾個位置，並把指示線移過去
  const dropIndex = e => {
    const t = at(e);
    let start = 0, idx = V.clips.length;
    for (let i = 0; i < V.clips.length; i++) {
      const d = clipDur(V.clips[i]);
      if (t < start + d / 2) { idx = i; break; }
      start += d;
    }
    let x = 0;
    for (let i = 0; i < idx; i++) x += clipDur(V.clips[i]);
    $('#tlDrop').style.transform = 'translateX(' + (x * V.pps - 2) + 'px)';
    return idx;
  };
  const endDrag = apply => {
    scrubbing = false;
    const d = drag;
    drag = null;
    if (!d || !d.active) return;
    $('#tlDrop').hidden = true;
    inner.classList.remove('reordering');
    const from = V.clips.findIndex(c => c.id === d.id);
    let to = d.to;
    if (apply && from >= 0 && to !== from && to !== from + 1) {
      const [clip] = V.clips.splice(from, 1);
      if (to > from) to--;
      V.clips.splice(to, 0, clip);
      V.t = clipStart(clip);
    }
    rebuildTL(); vPanel(); seek(V.t);
    vCommit();
  };
  // 手機：手指按住片段不動約 0.35 秒就進入拖曳；直接滑動則照常左右捲動時間軸
  let hold = null;
  const startDrag = () => {
    drag.active = true;
    pause();
    inner.classList.add('reordering');
    $('#tlDrop').hidden = false;
    const el = $('[data-clip="' + drag.id + '"]', inner);
    if (el) el.classList.add('dragging');
    if (navigator.vibrate) try { navigator.vibrate(15); } catch (e) { /* 略過 */ }
  };
  inner.addEventListener('touchmove', e => { if (drag && (drag.active || drag.touch)) e.preventDefault(); }, { passive: false });
  inner.addEventListener('contextmenu', e => { if (e.target.closest('[data-clip]')) e.preventDefault(); });
  inner.addEventListener('pointerdown', e => {
    clearTimeout(hold);
    const clipEl = e.target.closest('[data-clip]'), textEl = e.target.closest('[data-text]'), voiceEl = e.target.closest('[data-voice]'), overEl = e.target.closest('[data-over]');
    const sel = clipEl ? +clipEl.dataset.clip : null, selText = textEl ? +textEl.dataset.text : null, selVoice = voiceEl ? +voiceEl.dataset.voice : null, selOver = overEl ? +overEl.dataset.over : null;
    if ((clipEl || textEl || voiceEl || overEl) && (V.sel !== sel || V.selText !== selText || V.selVoice !== selVoice || V.selOver !== selOver)) {
      V.sel = sel; V.selText = selText; V.selVoice = selVoice; V.selOver = selOver;
      rebuildTL(); vPanel();
    }
    seek(at(e));
    if (clipEl && e.pointerType === 'touch') {
      // 觸控：先不抓住手指，讓瀏覽器可以捲動；按住不動才開始拖曳
      drag = { id: sel, x0: e.clientX, y0: e.clientY, active: false, to: -1, touch: false, pid: e.pointerId };
      const d = drag;
      hold = setTimeout(() => {
        if (drag !== d) return;
        d.touch = true;
        try { inner.setPointerCapture(d.pid); } catch (err) { /* 略過 */ }
        startDrag(); d.to = dropIndex({ clientX: d.x0 });
      }, 350);
      return;
    }
    try { inner.setPointerCapture(e.pointerId); } catch (err) { /* 略過 */ }
    // 按在片段上：可能是要拖曳換順序，先記下來，移動超過一小段才算；按在別處則是拖曳播放頭
    if (clipEl) drag = { id: sel, x0: e.clientX, active: false, to: -1 };
    else scrubbing = true;
  });
  inner.addEventListener('pointermove', e => {
    if (drag) {
      if (drag.pid !== undefined && !drag.active) {
        // 觸控還沒按滿時間就移動了：當成捲動時間軸
        if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 10) { clearTimeout(hold); drag = null; }
        return;
      }
      if (!drag.active && Math.abs(e.clientX - drag.x0) > 8) startDrag();
      if (drag.active) {
        drag.to = dropIndex(e);
        // 拖到時間軸左右邊緣時自動捲動，長的專案也能拖到很後面
        const sc = $('#tlScroll'), r = sc.getBoundingClientRect();
        if (e.clientX > r.right - 40) sc.scrollLeft += 12; else if (e.clientX < r.left + 40) sc.scrollLeft -= 12;
      }
      return;
    }
    if (scrubbing) seek(at(e));
  });
  inner.addEventListener('pointerup', () => { clearTimeout(hold); endDrag(true); });
  inner.addEventListener('pointercancel', () => { clearTimeout(hold); endDrag(false); });
  $('#zoomRange').addEventListener('input', e => { V.pps = +e.target.value; rebuildTL(); });
  $('#playBtn').addEventListener('click', () => (V.playing ? pause() : play()));

  const selClip = () => V.clips.find(c => c.id === V.sel);
  const after = () => { rebuildTL(); vPanel(); seek(V.t); };
  $('#splitBtn').addEventListener('click', () => splitAtPlayhead(false));
  $('#dupBtn').addEventListener('click', () => {
    const c = selClip();
    if (!c) { toast('先在時間軸上點選一個片段'); return; }
    pause();
    const d = { ...c, id: ++vid, cap: { ...c.cap } };
    V.clips.splice(V.clips.indexOf(c) + 1, 0, d);
    V.texts.push(...V.texts.filter(t => t.clip === c.id).map(t => ({ ...t, id: ++vid, clip: d.id })));
    V.sel = d.id;
    after();
  });
  const moveSel = dir => {
    const c = selClip();
    if (!c) { toast('先在時間軸上點選一個片段'); return; }
    const i = V.clips.indexOf(c), j = i + dir;
    if (j < 0 || j >= V.clips.length) return;
    pause();
    [V.clips[i], V.clips[j]] = [V.clips[j], V.clips[i]];
    V.t = clipStart(c);
    after();
  };
  $('#leftBtn').addEventListener('click', () => moveSel(-1));
  $('#rightBtn').addEventListener('click', () => moveSel(1));
  $('#delBtn').addEventListener('click', deleteVideoSelection);
})();
function deleteVideoSelection() {
  if (V.selOver) { const o = V.overlays.find(x => x.id === V.selOver); if (o && o.kind === 'video') o.el.pause(); V.overlays = V.overlays.filter(x => x.id !== V.selOver); V.selOver = null; }
  else if (V.selVoice) { const v = V.voices.find(x => x.id === V.selVoice); if (v) v.el.pause(); V.voices = V.voices.filter(x => x.id !== V.selVoice); V.selVoice = null; }
  else if (V.selText) { V.texts = V.texts.filter(t => t.id !== V.selText); V.selText = null; }
  else if (V.sel) { pause(); V.clips = V.clips.filter(c => c.id !== V.sel); V.texts = V.texts.filter(t => t.clip !== V.sel); V.sel = null; }
  else { toast('先在時間軸上點選片段或文字'); return; }
  rebuildTL(); vPanel(); seek(V.t);
}

// ── 右側設定面板 ──
function vPanel() {
  const root = $('#videoPanel');
  let el = root;
  el.replaceChildren();
  // 智能剪輯剪出來的影片：隨時可以回到上一步的設定（素材、指令、風格都還在）再改
  if (typeof AU !== 'undefined' && AU.made && AU.items.length) root.append(h('button', { class: 'btn wide', id: 'backToAuto', text: '← 回到智能剪輯設定，再改一次', onclick: () => { pause(); setMode('auto'); toast('素材、指令和設定都還在，改好後再按「開始智能剪輯」。重新剪會取代現在這支影片。', 6000); } }));
  if (typeof AU !== 'undefined' && AU.made && AU.items.length && typeof autoTemplateStrip === 'function') autoTemplateStrip(root);
  const clip = V.clips.find(c => c.id === V.sel), text = V.texts.find(t => t.id === V.selText);
  const refresh = () => { rebuildTL(); drawFrame(); };
  if (!clip && !text && V.selOver && overlayPanel(root)) return;
  const voice = !clip && !text ? V.voices.find(v => v.id === V.selVoice) : null;
  if (voice) {
    el.append(h('h2', { text: { tts: '虛擬人聲', amb: '環境音效' }[voice.kind] || '錄音' }), h('p', { text: voice.text || voice.name }));
    el.append(h('button', { class: 'btn primary wide', text: '從這段的開頭播放', onclick: () => { pause(); seek(voice.start); play(); } }));
    slider(el, { label: '音量', min: 0, max: 200, step: 5, value: Math.round(voice.vol * 100), def: 100, fmt: v => v + '%', onInput: v => { voice.vol = v / 100; setGain(voice.el, voice.vol); } });
    slider(el, { label: '開始時間', min: 0, max: Math.max(0.1, totalDur()), step: 0.1, value: voice.start, fmt: v => fmtTime(v), onStart: pause, onInput: v => { voice.start = v; rebuildTL(); } });
    el.append(h('h3', { text: '變聲' }));
    chips(el, AFX_FX, voice.fx || 'none', v => setVoiceFx(voice, v));
    el.append(h('button', { class: 'btn wide', text: '移到播放頭的位置（' + fmtTime(V.t) + '）', onclick: () => { pause(); voice.start = clamp(V.t, 0, Math.max(0, totalDur() - 0.1)); rebuildTL(); vPanel(); } }));
    el.append(h('p', { text: '長度 ' + voice.dur.toFixed(1) + ' 秒。超過影片結尾的部分不會被匯出。' }));
    el.append(h('button', { class: 'btn danger wide', text: '刪除這段' + ({ tts: '人聲', amb: '環境音' }[voice.kind] || '錄音'), onclick: deleteVideoSelection }));
    el.append(h('button', { class: 'btn ghost wide', text: '回到影片設定', onclick: () => { V.selVoice = null; rebuildTL(); vPanel(); } }));
    return;
  }

  if (clip) {
    el.append(h('h2', { text: '片段設定' }), h('p', { text: clip.name }));
    el = group(root, 'clip.trim', clip.kind === 'video' ? '修剪、速度、音量' : '顯示長度');
    if (clip.kind === 'video') {
      const fmt = v => v.toFixed(1) + ' 秒';
      slider(el, { label: '起點', min: 0, max: clip.srcDur, step: 0.05, value: clip.in, fmt, onStart: pause, onInput: v => { clip.in = Math.min(v, clip.out - 0.1); rebuildTL(); seek(clipStart(clip)); } });
      slider(el, { label: '終點', min: 0, max: clip.srcDur, step: 0.05, value: clip.out, fmt, onStart: pause, onInput: v => { clip.out = Math.max(v, clip.in + 0.1); rebuildTL(); seek(clipStart(clip) + clipDur(clip) - 0.03); } });
      slider(el, { label: '速度', min: 0.25, max: 3, step: 0.25, value: clip.speed, def: 1, fmt: v => v + ' 倍', onStart: pause, onInput: v => { clip.speed = v; rebuildTL(); seek(V.t); } });
      if (typeof slowmoClip === 'function') {
        el.append(h('h3', { text: 'AI 慢動作（補出中間的畫面，不會一頓一頓）' }));
        el.append(h('div', { class: 'btn-row two' },
          h('button', { class: 'btn', text: '2 倍慢動作', onclick: () => slowmoClip(clip, 2) }),
          h('button', { class: 'btn', text: '4 倍慢動作', onclick: () => slowmoClip(clip, 4) })));
      }
      if (typeof rampClip === 'function') {
        el.append(h('h3', { text: '變速曲線' }));
        chips(el, RAMPS, '', v => rampClip(clip, v));
      }
      slider(el, { label: '原聲音量', min: 0, max: 200, step: 5, value: Math.round(clip.vol * 100), def: 100, fmt: v => v + '%', onInput: v => { clip.vol = v / 100; if (V.active === clip) setGain(clip.alt || clip.el, clip.vol); } });
    } else {
      slider(el, { label: '顯示長度', min: 0.5, max: 15, step: 0.5, value: clip.out, def: 3, fmt: v => v + ' 秒', onStart: pause, onInput: v => { clip.out = v; rebuildTL(); seek(Math.min(V.t, totalDur())); } });
    }
    smartPanel(root, clip);
    el = group(root, 'clip.text', '文字、貼圖');
    el.append(h('button', { class: 'btn primary wide', text: '加一段文字', onclick: () => addClipText(clip) }));
    if (typeof stickerPanel === 'function') stickerPanel(el, clip);
    const mine = V.texts.filter(t => t.clip === clip.id && !t.auto);
    if (mine.length) {
      el.append(h('div', { class: 'chips' }, mine.map(t => h('button', {
        class: 'btn', text: t.text.split('\n')[0].slice(0, 12) || '（空白）', title: '修改這段文字',
        onclick: () => { V.selText = t.id; V.sel = null; rebuildTL(); vPanel(); }
      }))));
    }
    if (clip.kind === 'video') {
      el = group(root, 'clip.cap', '自動字幕');
      const autos = V.texts.filter(t => t.clip === clip.id && t.auto);
      const busy = (STT.job && STT.job.clip.el === clip.el) || STT.queue.some(q => q.el === clip.el);
      if (busy) el.append(h('p', { text: '正在聽這支影片的聲音，完成後字幕會出現在時間軸上。' }));
      else if (autos.length) {
        el.append(h('p', { text: '共 ' + autos.length + ' 句。點時間軸上的字幕就能修改內容。' }));
        el.append(h('div', { class: 'chips' },
          h('button', { class: 'btn', 'aria-pressed': String(clip.capOn), text: clip.capOn ? '字幕顯示中' : '字幕已隱藏', onclick: () => { clip.capOn = !clip.capOn; refresh(); vPanel(); } }),
          h('button', { class: 'btn', text: '重新產生', onclick: () => queueCaptions(clip) }),
          h('button', { class: 'btn danger', text: '刪除字幕', onclick: () => { V.texts = V.texts.filter(t => !(t.clip === clip.id && t.auto)); refresh(); vPanel(); } })));
      } else el.append(h('button', { class: 'btn wide', text: '聽聲音自動產生字幕', onclick: () => queueCaptions(clip) }));
    }
    el = group(root, 'clip.trans', '轉場' + (clip.trans && clip.trans !== 'none' && V.clips[0] !== clip ? '：' + V_TRANS.find(x => x[0] === clip.trans)[1] : ''));
    el.append(h('h3', { text: '轉場（從上一段進到這一段）' }));
    if (V.clips[0] === clip) el.append(h('p', { text: '第一個片段前面沒有畫面，不需要轉場。' }));
    else {
      chips(el, V_TRANS, clip.trans || 'none', v => { clip.trans = v; vCommit(); });
      el.append(h('button', { class: 'btn', text: '套用到全部片段', onclick: () => { V.clips.forEach((x, i) => { if (i) x.trans = clip.trans || 'none'; }); vCommit(); toast('全部片段的轉場都換成「' + V_TRANS.find(x => x[0] === (clip.trans || 'none'))[1] + '」'); } }));
    }
    el = group(root, 'clip.fx', '特效' + (clip.fx && clip.fx !== 'none' ? '：' + V_FX.find(f => f[0] === clip.fx)[1] : ''));
    chips(el, V_FX, clip.fx || 'none', v => { clip.fx = v; vCommit(); drawFrame(); vPanel(); });
    el.append(h('p', { class: 'hint', text: '疊在這一段上的動態效果，預覽和匯出都看得到。' }));
    if (V.clips.length > 1) el.append(h('button', { class: 'btn', text: '套用到全部片段', onclick: () => { for (const x of V.clips) x.fx = clip.fx || 'none'; vCommit(); drawFrame(); toast('全部片段都換成「' + V_FX.find(f => f[0] === (clip.fx || 'none'))[1] + '」'); } }));
    el = group(root, 'clip.kb', '鏡頭');
    chips(el, [['none', '不動'], ['in', '緩慢推近'], ['out', '緩慢拉遠']].concat(clip.kind === 'image' && typeof p3Frame === 'function' ? [['3d', '3D 立體']] : []), clip.kb || 'none', v => {
      clip.kb = v; drawFrame();
      if (v === '3d') p3Pick(clip, () => { vPanel(); drawFrame(); });
    });
    if (clip.kb === '3d') el.append(h('p', { class: 'hint', text: 'AI 估出照片裡的遠近，鏡頭移動時近的東西動得多、遠的動得少，照片就有立體感。第一次要下載約 27MB 的模型。' }));
    if (typeof prodClipPanel === 'function') prodClipPanel(root, clip);
    el = group(root, 'clip.filter', '濾鏡與色彩');
    chips(el, V_FILTERS.map(f => [f[0], f[1]]), clip.filter, v => { clip.filter = v; drawFrame(); });
    for (const [k, label] of [['b', '亮度'], ['c', '對比'], ['s', '飽和度']]) {
      slider(el, { label, min: -100, max: 100, value: clip[k], def: 0, onInput: v => { clip[k] = v; drawFrame(); } });
    }
    slider(el, { label: '暗角', min: 0, max: 100, value: clip.vig || 0, def: 0, onInput: v => { clip.vig = v; drawFrame(); } });
    el = group(root, 'clip.frame', '畫面（填滿、旋轉、放大、淡入、淡出）');
    chips(el, [['cover', '填滿畫面'], ['contain', '完整顯示'], ['blur', '模糊背景']], clip.fit, v => { clip.fit = v; drawFrame(); });
    el.append(h('div', { class: 'chips' },
      h('button', { class: 'btn', text: '向右轉 90°', onclick: () => { clip.rot = (clip.rot + 90) % 360; drawFrame(); } }),
      h('button', { class: 'btn', 'aria-pressed': String(clip.flip), text: '左右鏡像', onclick: () => { clip.flip = !clip.flip; vPanel(); drawFrame(); } })));
    slider(el, { label: '放大', min: 100, max: 300, step: 5, value: Math.round(clip.zoom * 100), def: 100, fmt: v => v + '%', onInput: v => { clip.zoom = v / 100; drawFrame(); } });
    {
      // 舊版只有一個「開頭結尾淡入淡出」，第一次碰到時拆成兩個獨立的開關
      if (clip.fade) { clip.fadeIn = clip.fadeOut = true; clip.fade = false; }
      const flip = key => { clip[key] = !clip[key]; vPanel(); drawFrame(); };
      el.append(h('div', { class: 'chips' },
        h('button', { class: 'btn', 'aria-pressed': String(!!clip.fadeIn), text: '開頭淡入', title: '這一段開始時，畫面從黑慢慢變亮', onclick: () => flip('fadeIn') }),
        h('button', { class: 'btn', 'aria-pressed': String(!!clip.fadeOut), text: '結尾淡出', title: '這一段結束時，畫面慢慢變暗到全黑', onclick: () => flip('fadeOut') })));
    }
    el = root;
    el.append(h('button', { class: 'btn wide', text: '把這個畫面送到「修圖」', onclick: () => { const L = locate(Math.min(V.t, Math.max(0, totalDur() - 0.001))); if (L.clip !== clip) seek(clipStart(clip) + 0.05); snapshotToPhoto(); } }));
    el.append(h('button', { class: 'btn ghost wide', text: '回到影片設定', onclick: () => { V.sel = null; rebuildTL(); vPanel(); } }));
    return;
  }
  if (text) {
    const owner = V.clips.find(c => c.id === text.clip);
    if (!owner) { V.selText = null; vPanel(); return; }
    const st = text.auto ? owner.cap : text;
    const k = owner.kind === 'video' ? owner.speed : 1, base = owner.kind === 'video' ? owner.in : 0;
    el.append(h('h2', { text: text.auto ? '自動字幕' : '文字設定' }), h('p', { text: '所屬片段：' + owner.name }));
    const ta = h('textarea', { id: 'vTextEdit', rows: 2 });
    ta.value = text.text;
    ta.addEventListener('input', () => { text.text = ta.value; refresh(); });
    el.append(h('label', { class: 'field', for: 'vTextEdit' }, '內容', ta));
    el = group(root, 'vtext.time', '出現時間與長度');
    const fmt = v => v.toFixed(1) + ' 秒';
    slider(el, { label: '出現時間（片段內）', min: 0, max: Math.max(0.1, clipDur(owner)), step: 0.1, value: clamp((text.at - base) / k, 0, clipDur(owner)), fmt, onStart: pause, onInput: v => { text.at = base + v * k; rebuildTL(); seek(clipStart(owner) + v + 0.05); } });
    slider(el, { label: '顯示長度', min: 0.3, max: Math.max(15, Math.ceil(clipDur(owner))), step: 0.1, value: clamp(text.dur / k, 0.3, Math.max(15, Math.ceil(clipDur(owner)))), fmt, onInput: v => { text.dur = v * k; refresh(); } });
    el = group(root, 'vtext.style', text.auto ? '樣式（這個片段的字幕一起套用）' : '樣式（位置、顏色、字體、大小）');
    chips(el, [['top', '上方'], ['middle', '中間'], ['bottom', '下方']], st.pos, v => { st.pos = v; drawFrame(); });
    swatches(el, ['#ffffff', '#ffd24a', '#ff5d8f', '#62d2c6', '#1a1a1a'], st.color, c => { st.color = c; drawFrame(); });
    chips(el, Object.entries(FONTS).map(([key, v]) => [key, v[0]]), st.font || 'hei', v => {
      st.font = v; drawFrame();
      if (document.fonts && document.fonts.load) document.fonts.load('700 40px ' + FONTS[v][1], text.text).then(drawFrame, () => {});
    });
    if (!text.auto && typeof followPanel === 'function') followPanel(root, text, owner);
    if (!text.auto) {
      chips(group(root, 'vtext.anim', '出現動畫'), V_TEXT_ANIM, st.anim || 'fade', v => { st.anim = v; seek(clipStart(owner) + clamp((text.at - base) / k, 0, clipDur(owner)) + 0.02); });
    } else {
      chips(group(root, 'vtext.anim', '字幕動畫（這個片段的字幕一起套用）'), V_CAP_ANIM, st.anim || 'none', v => { st.anim = v; seek(clipStart(owner) + clamp((text.at - base) / k, 0, clipDur(owner)) + 0.02); vCommit(); });
    }
    el.append(h('button', { class: 'btn wide', 'aria-pressed': String(!!st.bg), text: '黑色底條（取代描邊）', onclick: () => { st.bg = !st.bg; vPanel(); drawFrame(); } }));
    slider(el, { label: '大小', min: 3, max: 20, step: 0.5, value: st.size, def: text.auto ? 6 : 7, onInput: v => { st.size = v; drawFrame(); } });
    el = root;
    el.append(h('button', { class: 'btn danger wide', text: text.auto ? '刪除這一句' : '刪除這段文字', onclick: deleteVideoSelection }));
    el.append(h('button', { class: 'btn ghost wide', text: '回到片段設定', onclick: () => { V.selText = null; V.sel = owner.id; rebuildTL(); vPanel(); } }));
    return;
  }

  el.append(h('h2', { text: '影片設定' }));
  // 加入素材統一用上方的「加入素材」，這裡不再放一顆一樣的
  el.append(h('div', { class: 'btn-row two' },
    h('button', {
      class: 'btn', text: '加文字', title: '在播放頭的片段加一段文字', onclick: () => {
        const L = locate(Math.min(V.t, Math.max(0, totalDur() - 0.001)));
        if (!L.clip) { toast('先加入影片或圖片'); return; }
        addClipText(L.clip);
      }
    }),
    h('button', { class: 'btn', text: '畫中畫／綠幕', title: '在影片上疊一段影片或圖片，可以去掉綠幕', onclick: () => addOverlayFile() })));
  el.append(h('button', { class: 'btn wide', text: '錄影（螢幕、鏡頭）', title: '錄電腦畫面、錄自己，或兩個一起錄', onclick: () => openRecorder() }));
  if (V.mv && typeof mvVideoPanel === 'function') mvVideoPanel(root);
  el.append(h('h3', { text: '加入聲音' }));
  const sound = h('div', { class: 'btn-row two' });
  el.append(sound);
  sound.append(h('button', {
    class: 'btn', text: V.music ? '換配樂' : '配樂', title: V.music ? '換一首配樂' : MS.lib.length ? '加入配樂：直接套用上次用的那一首' : '加入配樂：搜尋、貼網址或選檔',
    onclick: () => {
      // 之前下載、用過的音樂直接套用最近的一首；想換再按「換一首配樂」
      if (!V.music && MS.lib.length) { const it = MS.lib[0]; finishMusic(it.file, { title: it.title, credit: it.credit }); toast('已套用上次用的音樂「' + it.title + '」。想換別首請按「換一首配樂」。', 5000); }
      else openMusicDialog();
    }
  }));
  sound.append(h('button', { class: 'btn', text: '配音', title: '自己錄音、打字讓虛擬人聲念，或 AI 寫口播稿', onclick: openVoiceMenu }));
  if (V.voices.length) {
    el = group(root, 'proj.voices', '錄音與人聲（' + V.voices.length + ' 段）', true);
    el.append(h('div', { class: 'chips' }, V.voices.map(v => h('button', {
      class: 'btn', text: ({ tts: '人聲：', amb: '環境音：' }[v.kind] || '錄音：') + v.name.slice(0, 10) + '　' + fmtTime(v.start), title: '調整這一段',
      onclick: () => { V.selVoice = v.id; V.sel = V.selText = null; rebuildTL(); vPanel(); }
    }))));
    el = root;
  }
  if (V.music) {
    const m = V.music;
    el = group(root, 'proj.music', '配樂：' + m.name);
    slider(el, { label: '配樂音量', min: 0, max: 100, step: 5, value: Math.round(m.vol * 100), def: 60, fmt: v => v + '%', onInput: v => { m.vol = v / 100; setGain(m.el, m.vol); } });
    slider(el, { label: '從音樂的哪裡開始', min: 0, max: Math.max(1, Math.floor(m.dur) - 1), step: 1, value: Math.min(m.offset, Math.max(0, Math.floor(m.dur) - 1)), def: 0, fmt: v => fmtTime(v).replace(/\.0$/, ''), onStart: pause, onInput: v => { m.offset = v; rebuildTL(); } });
    el.append(h('button', { class: 'btn wide', 'aria-pressed': String(m.fadeOut), text: '影片結尾音樂淡出', onclick: () => { m.fadeOut = !m.fadeOut; setGain(m.el, m.vol); vPanel(); } }));
    if (typeof duckOn === 'function') {
      el.append(h('button', { class: 'btn wide', 'aria-pressed': String(V.duck !== false), text: '有人說話時配樂自動變小聲：' + (V.duck !== false ? '開' : '關'), title: '影片裡有人說話、或有錄音和配音的地方，配樂自動降低，說完再回來', onclick: () => { V.duck = V.duck === false; if (V.duck) duckReady(); setGain(m.el, m.vol); vPanel(); } }));
      if (V.duck !== false) duckReady();
    }
    if (m.credit) {
      el.append(h('p', { text: '這首需要標示作者。公開發表影片時，請把下面這段文字放在說明欄：' }), h('p', { class: 'credit', text: m.credit }));
      el.append(h('button', {
        class: 'btn wide', text: '複製標示文字', onclick: () => {
          const done = () => toast('已複製'), fail = () => toast('無法自動複製，請手動選取上面的文字');
          try { navigator.clipboard.writeText(m.credit).then(done, fail); } catch (e) { fail(); }
        }
      }));
    }
    el.append(h('button', { class: 'btn danger wide', text: '移除配樂', onclick: () => { m.el.pause(); V.music = null; rebuildTL(); vPanel(); } }));
  }
  el = group(root, 'proj.smart', '智慧工具');
  if (V.clips.some(c => c.kind === 'video')) {
    el.append(h('button', { class: 'btn wide', text: '剪掉所有影片的停頓和贅字', onclick: () => cutPausesUI(V.clips.filter(c => c.kind === 'video'), V.gapLen || 0.7) }));
    chips(el, [[0.4, '剪得緊湊'], [0.7, '適中'], [1.2, '只剪長停頓']], V.gapLen || 0.7, v => { V.gapLen = v; });
  }
  el.append(h('button', { class: 'btn wide', text: '智慧裁切：每段畫面都跟著人物移動', onclick: () => smartReframe(V.clips.slice()) }));
  el.append(h('p', { class: 'hint', text: '橫式影片改成直式 9:16 時特別好用：人走到哪，畫面就跟到哪。' }));
  el = group(root, 'proj.aspect', '畫面比例');
  chips(el, [['16:9', '橫式 16:9'], ['9:16', '直式 9:16'], ['1:1', '方形 1:1'], ['4:5', '4:5']], V.aspect, v => { V.aspect = v; setVideoSize(); });
  const shotBody = group(root, 'proj.shot', '封面、擷取畫面、定格、字幕檔');
  el = shotBody;
  if (typeof openCoverMaker === 'function') el.append(h('button', { class: 'btn primary wide', text: '製作影片封面', title: '自動挑好看的畫面，加上大標題，匯出成 YouTube、IG 封面', onclick: openCoverMaker }));
  el.append(h('button', { class: 'btn wide', text: '把目前畫面送到「修圖」', onclick: snapshotToPhoto }));
  el.append(h('button', { class: 'btn wide', text: '在播放頭插入定格畫面', onclick: addFreezeFrame }));
  el = group(root, 'proj.mark', '浮水印、Logo' + (V.mark ? '（已加入）' : ''));
  el.append(h('button', {
    class: 'btn wide', text: V.mark ? '換一張浮水印圖片' : '加入浮水印圖片', onclick: async () => {
      const [f] = await pickFiles($('#fileImg'));
      if (!f) return;
      try {
        const cv = await fileToCanvas(f, 1200);
        V.mark = { cv, pos: 'br', size: 16, alpha: 0.85, ...(V.mark ? { pos: V.mark.pos, size: V.mark.size, alpha: V.mark.alpha } : {}) };
        vPanel(); drawFrame();
      } catch (e) { toast('無法讀取 ' + f.name); }
    }
  }));
  if (V.mark) {
    const m = V.mark;
    chips(el, [['tl', '左上'], ['tr', '右上'], ['bl', '左下'], ['br', '右下']], m.pos, v => { m.pos = v; drawFrame(); });
    slider(el, { label: '浮水印大小', min: 5, max: 50, value: m.size, def: 16, fmt: v => v + '%', onInput: v => { m.size = v; drawFrame(); } });
    slider(el, { label: '不透明度', min: 10, max: 100, value: Math.round(m.alpha * 100), def: 85, fmt: v => v + '%', onInput: v => { m.alpha = v / 100; drawFrame(); } });
    el.append(h('button', { class: 'btn danger wide', text: '移除浮水印', onclick: () => { V.mark = null; vPanel(); drawFrame(); } }));
  }
  if (V.texts.length) shotBody.append(h('button', { class: 'btn wide', text: '匯出字幕檔（SRT）', onclick: exportSrt }));
  el = group(root, 'proj.stt', '自動字幕' + (STT.auto ? '：開' : '：關'));
  el.append(h('button', {
    class: 'btn wide', 'aria-pressed': String(STT.auto), text: STT.auto ? '加入影片時自動產生字幕：開' : '加入影片時自動產生字幕：關',
    onclick: () => { STT.auto = !STT.auto; if (STT.auto) STT.broken = false; else cancelStt(); saveSttPrefs(); vPanel(); }
  }));
  if (STT.auto) {
    el.append(h('p', { text: '會聽影片裡的說話聲並轉成字幕，全程在你的裝置上處理，聲音不會上傳。不需要就按上面的按鈕關掉。' }));
    el.append(h('h3', { text: '影片裡說的語言' }));
    chips(el, STT_LANGS, STT.lang, v => { STT.lang = v; saveSttPrefs(); });
    el.append(h('h3', { text: '辨識品質（第一次需下載）' }));
    chips(el, STT_MODELS, STT.model, v => { STT.model = v; saveSttPrefs(); });
  }
  translatePanel(el);
  el = root;
  el.append(h('p', { text: '點時間軸上的片段可以修剪、變速、套濾鏡、加文字。按空白鍵播放或暫停。' }));
}

// ── 匯出 ──
// 優先用瀏覽器的影片編碼器直接編出「標準 MP4」（H.264 + AAC，檔頭在最前面）。
// 這種檔案 LINE、手機相簿、各種播放器都認得。瀏覽器內建錄影（MediaRecorder）產生的是
// 分段式 MP4 或 WebM，傳到 LINE 會被當成一般檔案，所以只在編碼器不能用時才退回去用它。
const MUXER_URL = 'https://cdn.jsdelivr.net/npm/mp4-muxer@5.2.2/build/mp4-muxer.min.js';
function loadMuxer() {
  if (window.Mp4Muxer) return Promise.resolve();
  return new Promise((res, rej) => {
    const sc = document.createElement('script');
    sc.src = MUXER_URL; sc.onload = res; sc.onerror = () => rej(new Error('muxer'));
    document.head.append(sc);
  });
}
async function encoderWorks(cfg) {
  let n = 0, ve;
  try {
    ve = new VideoEncoder({ output: () => n++, error: () => {} });
    ve.configure(cfg);
    const c = mk(cfg.width, cfg.height), x = c.getContext('2d');
    for (let i = 0; i < 6; i++) {
      x.fillStyle = 'hsl(' + i * 40 + ',60%,50%)'; x.fillRect(0, 0, c.width, c.height);
      const f = new VideoFrame(c, { timestamp: i * 33333 });
      ve.encode(f, { keyFrame: i === 0 }); f.close();
    }
    const ok = await Promise.race([ve.flush().then(() => true, () => false), new Promise(r => setTimeout(() => r(false), 2500))]);
    return ok && n >= 6;
  } catch (e) { return false; }
  finally { try { if (ve && ve.state !== 'closed') ve.close(); } catch (e) { /* 略過 */ } }
}
// noAudio：只有畫面的影片（拼圖影片），不需要聲音編碼器，手機比較常支援
async function makeMp4Encoder(w, hh, fps, bitrate, noAudio, offline) {
  if (!window.VideoEncoder || !window.VideoFrame) return null;
  if (!noAudio && (!window.AudioEncoder || !window.AudioData || !V.audio)) return null;
  try { await loadMuxer(); } catch (e) { return null; }
  // H.264 的 level 依畫面大小和格數挑最低夠用的，舊裝置比較播得動；不支援再往上試
  const load = w * hh * fps, levels = ['64001F', '640028', '64002A', '640033'];
  const start = load <= 1280 * 720 * 30 ? 0 : load <= 1920 * 1080 * 30 ? 1 : load <= 1920 * 1080 * 60 ? 2 : 3;
  let vcfg = null;
  for (const lv of levels.slice(start)) {
    const cfg = { codec: 'avc1.' + lv, width: w, height: hh, bitrate, framerate: fps, avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) { vcfg = cfg; break; } } catch (e) { /* 試下一個 */ }
  }
  // 有些電腦的預設編碼器會編幾格就停住（匯出會一直卡在「正在完成檔案」）：先試編幾格，卡住就改用軟體編碼器
  if (vcfg && !(await encoderWorks(vcfg))) {
    const soft = { ...vcfg, hardwareAcceleration: 'prefer-software' };
    try { vcfg = (await VideoEncoder.isConfigSupported(soft)).supported && (await encoderWorks(soft)) ? soft : null; } catch (e) { vcfg = null; }
  }
  if (noAudio) {
    if (!vcfg) return null;
    const target = new Mp4Muxer.ArrayBufferTarget();
    const muxer = new Mp4Muxer.Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', video: { codec: 'avc', width: w, height: hh, frameRate: fps } });
    const E = { muxer, target, fps, on: false, t0: 0, last: -1, lastKey: -1e9, error: null, tap: null, ae: null };
    E.ve = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { E.error = e; } });
    E.ve.configure(vcfg);
    return E;
  }
  const sr = offline ? 48000 : V.audio.ac.sampleRate, acfg = { codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: 2, bitrate: 160000 };
  let audioOk = false;
  try { audioOk = (await AudioEncoder.isConfigSupported(acfg)).supported; } catch (e) { audioOk = false; }
  if (!vcfg || !audioOk) return null;
  const target = new Mp4Muxer.ArrayBufferTarget();
  const muxer = new Mp4Muxer.Muxer({
    target, fastStart: 'in-memory', firstTimestampBehavior: 'offset',
    video: { codec: 'avc', width: w, height: hh, frameRate: fps },
    audio: { codec: 'aac', numberOfChannels: 2, sampleRate: sr }
  });
  const E = { muxer, target, fps, sr, on: false, t0: 0, last: -1, lastKey: -1e9, samples: 0, error: null, tap: null, mute: null };
  E.ve = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: e => { E.error = e; } });
  E.ve.configure(vcfg);
  E.ae = new AudioEncoder({ output: (chunk, meta) => muxer.addAudioChunk(chunk, meta), error: e => { E.error = e; } });
  E.ae.configure(acfg);
  if (offline) { E.offline = true; return E; }
  // 從總音量節點分接出聲音資料餵給編碼器
  const ac = V.audio.ac;
  E.tap = ac.createScriptProcessor(4096, 2, 2);
  E.mute = ac.createGain(); E.mute.gain.value = 0;
  V.audio.master.connect(E.tap); E.tap.connect(E.mute); E.mute.connect(ac.destination);
  E.tap.onaudioprocess = ev => {
    if (!E.on || E.error || E.paused) return;
    const n = ev.inputBuffer.length, data = new Float32Array(n * 2);
    data.set(ev.inputBuffer.getChannelData(0), 0);
    data.set(ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : ev.inputBuffer.getChannelData(0), n);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(E.samples / sr * 1e6), data });
    E.samples += n;
    try { E.ae.encode(ad); } catch (e) { E.error = e; }
    ad.close();
  };
  return E;
}
// 離線混好的聲音整段送進編碼器（太大聲的地方輕輕壓住，不要爆音）
function encodeMix(E, mix) {
  const [L, R] = mix, n = L.length, step = 4800;
  for (let i = 0; i < n; i += step) {
    const m = Math.min(step, n - i), d = new Float32Array(m * 2);
    for (let k = 0; k < m; k++) {
      const l = L[i + k], r = R[i + k];
      d[k] = l > 0.95 || l < -0.95 ? Math.tanh(l) : l;
      d[m + k] = r > 0.95 || r < -0.95 ? Math.tanh(r) : r;
    }
    const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: m, numberOfChannels: 2, timestamp: Math.round(i / 48000 * 1e6), data: d });
    E.ae.encode(ad); ad.close();
  }
}
// 播放迴圈每畫完一格就呼叫：照設定的格數把畫布送進編碼器
function encodeFrame(force) {
  const E = V.enc;
  if (!E || !E.on || E.error) return;
  if (E.offline) { encodeByContent(E, force); return; }
  if (E.paused) return;
  const n = Math.floor((performance.now() - E.t0) / 1000 * E.fps);
  if (n <= E.last && !force) return;
  if (E.ve.encodeQueueSize > 12) return;   // 電腦編不過來時跳過這一格，不讓記憶體堆積
  const idx = Math.max(n, E.last + 1);
  E.last = idx;
  const key = idx - E.lastKey >= E.fps * 2;
  if (key) E.lastKey = idx;
  const frame = new VideoFrame(E.src || VC, { timestamp: Math.round(idx * 1e6 / E.fps), duration: Math.round(1e6 / E.fps) });
  try { E.ve.encode(frame, { keyFrame: key }); } catch (e) { E.error = e; }
  frame.close();
}
// 逐格匯出：第幾格由「畫面上是影片的第幾秒」決定，跟電腦快慢無關。
// 有格子漏掉（這一輪畫太久，影片已經往前跑了）就把播放放慢；連續順利就慢慢加快回原速
function encodeByContent(E, force) {
  const idx = force ? Math.max(E.last + 1, Math.round(totalDur() * E.fps) - 1) : Math.round(V.t * E.fps);
  if (idx <= E.last) return;
  // 影片正在跳轉、還沒有畫面：畫布上是舊的那一格，這時候不能送
  const a = V.active;
  if (!force && a && a.kind === 'video' && (a.el.seeking || a.el.readyState < 2)) return;
  const gap = force ? 0 : idx - E.last - 1;
  // 影片片段漏了格：先停下來，把影片跳回漏掉的時間一格一格補畫，再接著播（每段最多補 6 次，避免一直來回）
  if (gap > 0 && gap <= 8 && !force && a && a.kind === 'video' && !V.xf && ((E.rep || (E.rep = new Map())).get(a) || 0) < 6 && E.last >= 0 && locate((E.last + 1) / E.fps).clip === a) { E.rep.set(a, (E.rep.get(a) || 0) + 1); E.repairs = (E.repairs || 0) + gap; repairFrames(E, a, E.last + 1, idx); return; }
  if (gap > 0) { V.rate = Math.max(0.15, V.rate * (gap > 2 ? 0.5 : 0.75)); E.good = 0; E.gaps = (E.gaps || 0) + gap; }
  else if (++E.good > 20 && V.rate < 1 && (E.adv || 0) < 0.45) { V.rate = Math.min(1, V.rate * 1.12); E.good = 0; }
  // 少掉的格號用現在這格補上：輸出一定是固定格數的影片，播放器不會遇到空洞
  // （影片剛開始播時瀏覽器回報的時間會先跳一小段，最多補 1、2 格，肉眼看不出來）
  for (let i = E.last + 1; i <= idx; i++) {
    const key = i - E.lastKey >= E.fps * 2;
    if (key) E.lastKey = i;
    const frame = new VideoFrame(VC, { timestamp: Math.round(i * 1e6 / E.fps), duration: Math.round(1e6 / E.fps) });
    try { E.ve.encode(frame, { keyFrame: key }); } catch (e) { E.error = e; }
    frame.close();
  }
  E.dups = (E.dups || 0) + Math.max(0, idx - E.last - 1);
  E.last = idx;
}
async function repairFrames(E, c, from, to) {
  V.repairing = true;
  const v = c.el, start = clipStart(c), src = i => c.in + (i / E.fps - start) * c.speed;
  try {
    v.pause();
    for (let i = from; i <= to && V.exporting && !V.cancelled; i++) {
      await Promise.race([waitSeek(v, src(i) + 0.001), new Promise(r => setTimeout(r, 2000))]);
      for (let k = 0; k < 40 && (v.seeking || v.readyState < 2); k++) await new Promise(r => setTimeout(r, 15));
      V.t = i / E.fps;
      drawFrame();
      const key = i - E.lastKey >= E.fps * 2;
      if (key) E.lastKey = i;
      const frame = new VideoFrame(VC, { timestamp: Math.round(i * 1e6 / E.fps), duration: Math.round(1e6 / E.fps) });
      try { E.ve.encode(frame, { keyFrame: key }); } catch (e) { E.error = e; }
      frame.close();
      E.last = i;
    }
  } catch (e) { /* 補不了就照舊用目前的畫面 */ }
  V.t = Math.max(V.t, (E.last + 0.02) / E.fps);
  V.ctEl = null;   // 重新等影片真的開始往前播
  V.rate = Math.max(0.15, V.rate * 0.75);
  V.repairing = false;
  if (V.exporting && !V.cancelled) v.play().catch(() => {});
}
// 開始匯出前，先把很吃效能的效果（人像去背、綠幕）各跑一次，第一次啟動的等待不會算進影片裡
async function warmEffects() {
  const els = [];
  for (const c of V.clips) if (c.bgx) els.push([c.el, c.kind === 'video' ? c.in + 0.05 : null, 'p']);
  for (const o of V.overlays) if (o.key !== 'none') els.push([o.el, o.kind === 'video' ? o.in + 0.05 : null, o.key === 'green' ? 'g' : 'p']);
  if (!els.length) return false;
  if (els.some(e => e[2] === 'p')) { loadSeg(); for (let i = 0; i < 100 && !SEG.seg && !SEG.failed; i++) await new Promise(r => setTimeout(r, 100)); }
  for (const [el, t, kind] of els) {
    if (t != null) { await Promise.race([waitSeek(el, t), new Promise(r => setTimeout(r, 1500))]); }
    try { if (kind === 'p') { personMask(el); personMask(el); } else keyGreen(el, 320, 180); } catch (e) { /* 略過 */ }
  }
  return true;
}
function endExportUi() {
  $('#exportOverlay').hidden = true;
  $('#exportTitle').textContent = '正在匯出影片';
  V.exporting = false; V.rec = null; V.enc = null; V.gif = null; V.hold = 0; V.busy = V.busyPaused = false; V.res = 720; setVideoSize();
  keepAwake(false);
  if (V.hiddenDuringExport) { V.hiddenDuringExport = false; setTimeout(() => toast('匯出途中離開過這個畫面，影片裡可能有幾秒停格。最好讓畫面一直開著匯出。', 7000), 1500); }
  if (V.audio) V.audio.master.gain.value = 1;
}
function closeEncoder(E) {
  E.on = false;
  if (E.tap) {
    E.tap.onaudioprocess = null;
    try { V.audio.master.disconnect(E.tap); E.tap.disconnect(); E.mute.disconnect(); } catch (e) { /* 已經拔掉了 */ }
  }
  try { if (E.ve.state !== 'closed') E.ve.close(); if (E.ae && E.ae.state !== 'closed') E.ae.close(); } catch (e) { /* 略過 */ }
}
async function finishEncode() {
  const E = V.enc;
  if (!E) return;
  E.paused = false;
  if (!E.manual) encodeFrame(true);   // 補上最後一格（自己逐格送的拼圖影片不用補）
  E.on = false;
  $('#exportTitle').textContent = '正在完成檔案…';
  try {
    await E.ve.flush(); if (E.ae) await E.ae.flush();
    if (E.error) throw E.error;
    E.muxer.finalize();
    const blob = new Blob([E.target.buffer], { type: 'video/mp4' });
    closeEncoder(E); endExportUi();
    if (V.cancelled) { toast('已取消匯出'); return; }
    saveFile(E.name || '剪輯作品.mp4', blob);
  } catch (e) {
    if (V.cancelled) return;   // 收尾途中被取消，取消那邊已經處理好了
    closeEncoder(E); endExportUi();
    toast('匯出失敗：' + ((e && e.message) || '編碼器發生錯誤') + '。可以把解析度或格數調低再試一次。', 6000);
  }
}
function exportWithRecorder(fps) {
  if (!window.MediaRecorder || !VC.captureStream) { endExportUi(); toast('這個瀏覽器不支援影片匯出，請改用 Chrome 或 Edge', 4000); return; }
  const stream = VC.captureStream(fps);
  if (V.audio) V.audio.dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
  const mime = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find(m => MediaRecorder.isTypeSupported(m));
  let rec;
  try { rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: videoBitrate() }); }
  catch (e) { endExportUi(); toast('無法開始錄製：' + e.message, 4000); return; }
  const chunks = [], ext = mime && mime.startsWith('video/mp4') ? 'mp4' : 'webm';
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    stream.getVideoTracks().forEach(t => t.stop());
    const cancelled = V.cancelled;
    endExportUi();
    if (cancelled) { toast('已取消匯出'); return; }
    saveFile('剪輯作品.' + ext, new Blob(chunks, { type: 'video/' + ext }), '這個瀏覽器不支援標準的影片編碼，這支影片是用相容性較差的格式（' + ext.toUpperCase() + '）做的，傳到 LINE 可能會變成檔案、存不進相簿。建議改用電腦版 Chrome 或 Edge 匯出。');
    if (!isTouchDevice()) toast('這個瀏覽器只能匯出相容性較差的格式，傳到 LINE 可能會變成檔案。建議改用電腦版 Chrome 或 Edge 匯出。', 7000);
  };
  V.rec = rec;
  setTimeout(() => { if (V.exporting && V.rec === rec) { rec.start(1000); play(); } }, 500);
}
// 手機瀏覽器規定：有聲音的影片要在使用者點按的當下播放過一次，之後才能由程式自己播放。
// 匯出要先準備編碼器、等半秒才開始播，那時已經不算點按了，影片會播不動、匯出卡住。
// 所以在按下「開始匯出」的當下，把每段影片和聲音都靜音播一下再停住。
function unlockMedia() {
  ensureAudio();
  if (!V.audio) return;
  const els = [...V.clips.filter(c => c.kind === 'video').map(c => c.el), ...audioItems().map(a => a.el)];
  const g = V.audio.master.gain; g.value = 0;
  for (const el of new Set(els)) {
    setGain(el, 1);   // 先接上音量節點，聲音才會經過已經靜音的總音量
    try { const p = el.play(); if (p) p.then(() => { if (!inUse(el)) el.pause(); }, () => {}); } catch (e) { /* 略過 */ }
  }
  setTimeout(() => { for (const el of els) if (!inUse(el) && !el.paused) el.pause(); if (!V.gif) g.value = 1; }, 250);
}
function inUse(el) {
  return V.playing && ((V.active && V.active.el === el) || audioItems().some(a => a.el === el));
}
// 匯出時不讓手機螢幕自動關掉（螢幕一關，畫面停住，匯出就停了）
async function keepAwake(on) {
  try {
    if (on && navigator.wakeLock && !V.wake) V.wake = await navigator.wakeLock.request('screen');
    else if (!on && V.wake) { V.wake.release(); V.wake = null; }
  } catch (e) { V.wake = null; }
}
document.addEventListener('visibilitychange', () => {
  if (!V.exporting) return;
  if (document.hidden) { V.hiddenDuringExport = true; return; }
  keepAwake(true);
  // 切到別的 App 回來：播放被系統停了，接著播下去
  if (V.playing && V.active && V.active.kind === 'video' && V.active.el.paused) V.active.el.play().catch(() => {});
});
async function exportVideo() {
  if (V.exporting) return;
  if (totalDur() <= 0) { toast('先加入影片或圖片'); return; }
  pause();
  unlockMedia();
  keepAwake(true);
  V.hiddenDuringExport = false;
  if (EXP.video.fmt === 'gif') { exportGif(); return; }
  const fps = +EXP.video.fps;
  V.res = +EXP.video.res;
  setVideoSize();
  ensureAudio();
  V.exporting = true; V.cancelled = false; V.rec = null; V.enc = null;
  $('#exportBar').style.width = '0%';
  $('#exportOverlay').hidden = false;
  seek(0);
  // 先把所有聲音離線混好：畫面就能照電腦的速度一格一格慢慢算，不會因為忙不過來而卡頓
  let mix = null;
  if (window.VideoEncoder && window.AudioEncoder && !mixdownTooBig()) {
    $('#exportTitle').textContent = '正在準備聲音…';
    try { mix = await mixdown(p => { $('#exportBar').style.width = Math.round(p * 100) + '%'; }); } catch (e) { mix = null; }
    $('#exportTitle').textContent = '正在匯出影片';
    $('#exportBar').style.width = '0%';
    if (!V.exporting) return;
  }
  const E = await makeMp4Encoder(VC.width, VC.height, fps, videoBitrate(), false, !!mix);
  if (!V.exporting) { if (E) closeEncoder(E); return; }   // 準備期間被取消了
  if (!E) { exportWithRecorder(fps); return; }
  if (E.offline) {
    E.good = 0; E.gaps = 0;
    const heavy = await warmEffects();
    V.rate = heavy ? 0.5 : 1;
    if (V.audio) V.audio.master.gain.value = 0;   // 放慢播的聲音不要從喇叭出來
    try { encodeMix(E, mix); } catch (e) { E.error = e; }
    seek(0);
    if (!V.exporting) { closeEncoder(E); return; }
  }
  V.enc = E;
  // 等第一格畫面就緒再開始
  setTimeout(() => {
    if (!V.exporting || V.enc !== E) return;
    E.t0 = performance.now(); E.on = true;
    play();
  }, 500);
}
$('#cancelExport').addEventListener('click', () => {
  V.cancelled = true;
  pause();
  if (V.rec && V.rec.state !== 'inactive') V.rec.stop();
  else {
    if (V.enc) closeEncoder(V.enc);
    endExportUi();
    toast('已取消匯出');
  }
});
// ── GIF 動圖：播放一次，每秒抓幾格縮小的畫面，最後挑 256 色、壓成 GIF ──
const GIF_FPS = 10, GIF_MAX_SEC = 15;
function gifDims() {
  const [a, b] = V_ASPECTS[V.aspect], L = +EXP.video.gif, s = L / Math.max(a, b);
  return [Math.round(a * s / 2) * 2, Math.round(b * s / 2) * 2];
}
function exportGif() {
  keepAwake(true);
  const [w, hh] = gifDims();
  V.res = 720; setVideoSize();
  ensureAudio();
  if (V.audio) V.audio.master.gain.value = 0;   // GIF 沒有聲音，錄的時候也不用出聲
  V.exporting = true; V.cancelled = false; V.rec = null; V.enc = null;
  V.gif = { w, h: hh, cv: mk(w, hh), frames: [], hist: new Uint32Array(32768), last: -1, done: false };
  $('#exportBar').style.width = '0%';
  $('#exportTitle').textContent = '正在製作 GIF 動圖';
  $('#exportOverlay').hidden = false;
  seek(0);
  const G = V.gif;
  setTimeout(() => { if (V.exporting && V.gif === G) play(); }, 400);
}
// 播放迴圈每畫完一格就呼叫；回傳 true 表示已經抓夠了、播放該停了
function gifGrab() {
  const G = V.gif, n = Math.floor(V.t * GIF_FPS);
  if (!G || G.done || n <= G.last) return false;
  G.last = n;
  const x = G.cv.getContext('2d', { willReadFrequently: true });
  x.imageSmoothingQuality = 'high';
  x.drawImage(VC, 0, 0, G.w, G.h);
  const d = x.getImageData(0, 0, G.w, G.h).data, px = new Uint16Array(G.w * G.h);
  for (let i = 0, j = 0; j < px.length; i += 4, j++) {
    const c = (d[i] >> 3) << 10 | (d[i + 1] >> 3) << 5 | d[i + 2] >> 3;
    px[j] = c; G.hist[c]++;
  }
  G.frames.push(px);
  if (V.t >= GIF_MAX_SEC - 1 / GIF_FPS) { pause(); finishGif(); return true; }
  return false;
}
// 中位切割：把出現過的顏色切成 256 群，每群取平均當代表色
function gifPalette(hist) {
  const cols = [];
  for (let c = 0; c < 32768; c++) if (hist[c]) cols.push(c);
  const ch = (c, k) => (c >> (10 - 5 * k)) & 31;
  const mkBox = list => {
    const lo = [31, 31, 31], hi = [0, 0, 0];
    let n = 0;
    for (const c of list) { n += hist[c]; for (let k = 0; k < 3; k++) { const v = ch(c, k); if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; } }
    const rng = hi.map((v, k) => v - lo[k]), axis = rng.indexOf(Math.max(...rng));
    return { list, n, axis, score: list.length > 1 ? Math.max(...rng) * Math.sqrt(n) : -1 };
  };
  let boxes = cols.length ? [mkBox(cols)] : [];
  while (boxes.length < 256) {
    let bi = -1;
    boxes.forEach((b, i) => { if (b.score > 0 && (bi < 0 || b.score > boxes[bi].score)) bi = i; });
    if (bi < 0) break;
    const b = boxes[bi], ax = b.axis;
    b.list.sort((p, q) => ch(p, ax) - ch(q, ax));
    let acc = 0, cut = 1;
    for (let i = 0; i < b.list.length - 1; i++) { acc += hist[b.list[i]]; cut = i + 1; if (acc >= b.n / 2) break; }
    boxes.splice(bi, 1, mkBox(b.list.slice(0, cut)), mkBox(b.list.slice(cut)));
  }
  const pal = new Uint8Array(768), map = new Uint8Array(32768);
  boxes.forEach((b, i) => {
    const s = [0, 0, 0];
    for (const c of b.list) { for (let k = 0; k < 3; k++) s[k] += ch(c, k) * hist[c]; map[c] = i; }
    for (let k = 0; k < 3; k++) { const v = Math.round(s[k] / b.n); pal[i * 3 + k] = v << 3 | v >> 2; }
  });
  return { pal, map };
}
// GIF 用的 LZW 壓縮，輸出切成每塊最多 255 位元組
function gifLzw(idx, out) {
  const CLEAR = 256, EOI = 257;
  let size = 9, next = 258, cur = 0, bits = 0, table = new Map();
  let block = [];
  const emit = code => {
    cur |= code << bits; bits += size;
    while (bits >= 8) { block.push(cur & 255); cur >>>= 8; bits -= 8; if (block.length === 255) { out.push(255, ...block); block = []; } }
  };
  out.push(8);
  emit(CLEAR);
  let prefix = idx[0];
  for (let i = 1; i < idx.length; i++) {
    const k = idx[i], key = prefix << 8 | k, hit = table.get(key);
    if (hit !== undefined) { prefix = hit; continue; }
    emit(prefix);
    if (next === 4096) { emit(CLEAR); next = 258; size = 9; table = new Map(); }
    else { if (next >= (1 << size)) size++; table.set(key, next++); }
    prefix = k;
  }
  emit(prefix); emit(EOI);
  if (bits > 0) block.push(cur & 255);
  if (block.length) out.push(block.length, ...block);
  out.push(0);
}
async function finishGif() {
  const G = V.gif;
  if (!G || G.done) return;
  G.done = true;
  $('#exportTitle').textContent = '正在壓縮 GIF…';
  await new Promise(r => setTimeout(r, 30));
  try {
    if (!G.frames.length) throw new Error('沒有抓到畫面');
    const { pal, map } = gifPalette(G.hist), w = G.w, hh = G.h, delay = Math.round(100 / GIF_FPS);
    const parts = [];
    const head = [71, 73, 70, 56, 57, 97, w & 255, w >> 8, hh & 255, hh >> 8, 0xF7, 0, 0];
    parts.push(new Uint8Array(head), pal, new Uint8Array([0x21, 0xFF, 11, 78, 69, 84, 83, 67, 65, 80, 69, 50, 46, 48, 3, 1, 0, 0, 0]));
    const idx = new Uint8Array(w * hh);
    for (let f = 0; f < G.frames.length; f++) {
      if (V.cancelled || V.gif !== G) return;
      const px = G.frames[f], out = [0x21, 0xF9, 4, 0, delay & 255, delay >> 8, 0, 0, 0x2C, 0, 0, 0, 0, w & 255, w >> 8, hh & 255, hh >> 8, 0];
      for (let i = 0; i < px.length; i++) idx[i] = map[px[i]];
      gifLzw(idx, out);
      parts.push(new Uint8Array(out));
      G.frames[f] = null;
      $('#exportBar').style.width = (60 + 40 * (f + 1) / G.frames.length) + '%';
      if (f % 3 === 2) await new Promise(r => setTimeout(r, 0));
    }
    parts.push(new Uint8Array([0x3B]));
    const blob = new Blob(parts, { type: 'image/gif' });
    endExportUi();
    saveFile('剪輯作品.gif', blob);
  } catch (e) {
    endExportUi();
    toast('GIF 製作失敗：' + ((e && e.message) || '記憶體不足') + '。可以選小一點的大小再試一次。', 6000);
  }
}
const V_BPP = { std: 0.07, high: 0.12, max: 0.2 };
function videoBitrate() {
  const [w, hh] = videoDims(+EXP.video.res);
  return Math.min(80e6, Math.round(w * hh * +EXP.video.fps * V_BPP[EXP.video.br]));
}
// 把播放頭的畫面送到修圖，並記住是哪個片段，修完可以一鍵更新回來。
// 圖片片段：送原圖過去（不含剪輯裡加的濾鏡和文字），修完直接換掉那張圖。
// 影片片段：影片本身換不了，送那一格乾淨的畫面過去，修完插回成一張定格畫面。
function snapshotToPhoto() {
  if (!V.clips.length) { toast('先加入影片或圖片'); return; }
  pause();
  const c = locate(Math.min(V.t, Math.max(0, totalDur() - 0.001))).clip;
  let shot, link;
  if (c.kind === 'image') {
    shot = cloneCanvas(c.el);
    link = { clip: c.id, kind: 'image', t: V.t, still: null };
  } else {
    V.clean = true; V.res = 1440; setVideoSize();
    shot = cloneCanvas(VC);
    V.clean = false; V.res = 720; setVideoSize();
    link = { clip: c.id, kind: 'video', t: V.t, still: null };
  }
  setPhotoImage(shot);
  P.link = link;
  setMode('photo');
  toast(link.kind === 'image' ? '已把這張圖片送到修圖。修好後按右上角「更新回剪輯」，手動剪輯裡的這張圖就會換成修好的。'
    : '已把這一格畫面送到修圖。修好後按右上角「更新回剪輯」，會在同一個位置插入修好的定格畫面。', 6500);
}
function updateVideoFromPhoto() {
  const link = P.link;
  if (!link || !P.base) return;
  const out = mk(4, 4);
  renderPhoto(out, 0, { final: true });
  const thumb = thumbOf(out, out.width, out.height), src = V.clips.find(c => c.id === link.clip);
  const still = link.still && V.clips.find(c => c.id === link.still);
  let msg, at;
  if (link.kind === 'image' && src) {
    // 同一張圖被分割成好幾段時，一起換掉
    const old = src.el;
    for (const c of V.clips) if (c.el === old) { c.el = out; c.thumb = thumb; }
    at = clipStart(src) + 0.05;
    msg = '手動剪輯裡的這張圖片已經換成修好的版本';
  } else if (still) {
    still.el = out; still.thumb = thumb;
    at = clipStart(still) + 0.05;
    msg = '定格畫面已經更新成修好的版本';
  } else {
    V.t = clamp(link.t, 0, totalDur());
    const fr = insertStill(out, '修圖後的畫面');
    link.kind = 'video'; link.still = fr.id;
    at = clipStart(fr) + 0.05;
    msg = link.clip && !src ? '原本的片段已經不在了，修好的畫面插在播放頭的位置（2 秒，長度可調）' : '已在原本的位置插入修好的定格畫面（2 秒，長度可以在右邊調整）';
  }
  setMode('video');
  rebuildTL(); vPanel(); seek(at);
  vCommit();
  toast(msg, 5000);
}
function exportSrt() {
  const rows = [];
  let cs = 0;
  for (const c of V.clips) {
    for (const tx of V.texts) {
      if (tx.clip !== c.id) continue;
      const sp = textLocal(tx, c);
      if (sp) rows.push([cs + sp.s, cs + sp.e, capText(tx)]);
    }
    cs += clipDur(c);
  }
  if (!rows.length) { toast('目前沒有文字或字幕'); return; }
  rows.sort((a, b) => a[0] - b[0]);
  const p = (n, l) => String(n).padStart(l || 2, '0');
  const ts = t => { const ms = Math.round(t * 1000); return p(Math.floor(ms / 3600000)) + ':' + p(Math.floor(ms / 60000) % 60) + ':' + p(Math.floor(ms / 1000) % 60) + ',' + p(ms % 1000, 3); };
  const body = rows.map((r, i) => (i + 1) + '\n' + ts(r[0]) + ' --> ' + ts(r[1]) + '\n' + r[2] + '\n').join('\n');
  // Claude 頁面的存檔只接受特定副檔名，那邊改存 .txt
  saveFile(window.claude && window.claude.use ? '字幕.txt' : '字幕.srt', new Blob([body], { type: 'text/plain' }));
}

// ── 復原／重做：每次操作結束時比對狀態，有變才記一步 ──
const VH = { undo: [], redo: [], last: null, key: '' };
function vState() {
  return { clips: V.clips.map(c => ({ ...c, cap: { ...c.cap } })), texts: V.texts.map(t => ({ ...t })), aspect: V.aspect };
}
// 每個素材（影片元素或圖片畫布）給一個編號，換圖時復原紀錄才分得出來
const elIds = new WeakMap();
let elSeq = 0;
function elId(el) {
  if (!elIds.has(el)) elIds.set(el, ++elSeq);
  return elIds.get(el);
}
function vKey() {
  return JSON.stringify([V.clips.map(c => [c.id, elId(c.el), c.in, c.out, c.speed, c.vol, c.filter, c.b, c.c, c.s, c.fit, c.rot, c.flip, c.zoom, c.fade, c.fadeIn, c.fadeOut, c.trans, c.kb, c.vig, c.capOn, c.cap, c.prod, c.fx, c.stab || '', c.blur ? c.blur.ver : 0, c.anime || '', c.beauty || null, c.lut ? c.lut.name + '|' + c.lut.amt : '', c.clar ? c.clar.sh + '/' + c.clar.dn : '']), V.texts, V.aspect]);
}
function vCommit() {
  const k = vKey();
  if (k === VH.key) return;
  if (VH.last) { VH.undo.push(VH.last); if (VH.undo.length > 40) VH.undo.shift(); VH.redo = []; }
  VH.last = vState(); VH.key = k;
  syncHistButtons();
}
function vRestore(st) {
  pause();
  V.clips = st.clips.map(c => ({ ...c, cap: { ...c.cap } })); V.texts = st.texts.map(t => ({ ...t }));
  V.aspect = st.aspect; V.sel = V.selText = null;
  VH.last = vState(); VH.key = vKey();
  setVideoSize(); rebuildTL(); vPanel(); seek(Math.min(V.t, totalDur()));
  syncHistButtons();
}
// 開一個新的剪輯專案：清掉片段、文字、配樂和錄音（畫面比例和浮水印保留），復原紀錄也重來
function newVideoProject() {
  pause();
  if (typeof cancelStt === 'function') cancelStt();
  if (V.music) V.music.el.pause();
  for (const v of V.voices) v.el.pause();
  for (const o of V.overlays) if (o.kind === 'video') o.el.pause();
  V.clips = []; V.texts = []; V.music = null; V.voices = []; V.overlays = []; V.sel = V.selText = V.selVoice = V.selOver = null; V.t = 0; V.capShow = 'orig'; V.trLang = null; V.mv = null;
  if (typeof AU !== 'undefined') AU.made = false;
  VH.undo = []; VH.redo = []; VH.last = null; VH.key = '';
  rebuildTL(); vPanel(); seek(0); vCommit();
}
function vUndo() { if (VH.undo.length) { VH.redo.push(VH.last); vRestore(VH.undo.pop()); } }
function vRedo() { if (VH.redo.length) { VH.undo.push(VH.last); vRestore(VH.redo.pop()); } }

function initVideo() {
  $('#videoEmptyBtn').addEventListener('click', async () => addMedia(await pickFiles($('#fileMedia'))));
  setVideoSize();
  rebuildTL(); vPanel();
  vCommit();
}

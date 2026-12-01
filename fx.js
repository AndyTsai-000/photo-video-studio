// 影片的進階轉場和特效（參考剪映、Premiere、Filmora 常見的付費效果）
// 轉場：在 drawFrame 裡，上一段最後一格（prev）和新片段（cur）之間做過場
// 特效：疊在每一段上（drawClip 開頭的鏡頭動作＋結尾的畫面效果），預覽和匯出都是同一套
// 所有效果都只用「時間」算位置和亂數，匯出時跳著畫也會一模一樣；都用小畫布或預先做好的材質，1080p 匯出也不會卡

const V_FX = [['none', '無'], ['shake', '震動'], ['pulse', '節拍縮放'], ['glitch', '故障閃爍'], ['vhs', '復古 VHS'], ['grain', '膠片顆粒'], ['leak', '漏光'], ['dream', '夢幻柔光'], ['bokeh', '光斑'], ['sparkle', '星光'], ['snow', '飄雪'], ['bars', '電影黑邊']];

// 固定的亂數（同一個 n 永遠得到同一個值）
function fxRand(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function fxCanvas(key, W, H) {
  const k = '_fx_' + key;
  if (!V[k] || V[k].width !== W || V[k].height !== H) V[k] = mk(W, H);
  return V[k];
}
// RGB 分離：紅色往左、青色往右錯開（故障、VHS 用）
function fxRgbSplit(ctx, src, dx, W, H) {
  const r = fxCanvas('r', W, H), cy = fxCanvas('c', W, H), rg = r.getContext('2d'), cg = cy.getContext('2d');
  for (const [g, col] of [[rg, '#ff0000'], [cg, '#00ffff']]) {
    g.globalCompositeOperation = 'source-over'; g.drawImage(src, 0, 0, W, H);
    g.globalCompositeOperation = 'multiply'; g.fillStyle = col; g.fillRect(0, 0, W, H);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  ctx.globalCompositeOperation = 'lighter';
  ctx.drawImage(r, -dx, 0); ctx.drawImage(cy, dx, 0);
  ctx.restore();
}
// 柔和的模糊：先縮到很小，再分兩段放大（一次放大會看到一格一格的方塊）
function fxSoft(src, W, H, div) {
  // 在 1/4 大小的畫布上做真正的模糊（畫布小所以很快）；瀏覽器不支援濾鏡時，退回縮小再分兩段放大
  const mw = Math.max(8, Math.round(W / 4)), mh = Math.max(8, Math.round(H / 4)), b = fxCanvas('sb', mw, mh), bg = b.getContext('2d');
  if (HAS_FILTER) {
    bg.filter = 'blur(' + (mw / (W / div) * 0.9).toFixed(1) + 'px)';
    bg.drawImage(src, -mw * 0.05, -mh * 0.05, mw * 1.1, mh * 1.1);   // 稍微放大，模糊後邊緣才不會變暗
    bg.filter = 'none';
    return b;
  }
  const sw = Math.max(4, Math.round(W / div)), sh = Math.max(4, Math.round(H / div)), a = fxCanvas('sa', sw, sh), ag = a.getContext('2d');
  ag.imageSmoothingQuality = 'high'; ag.drawImage(src, 0, 0, sw, sh);
  bg.imageSmoothingEnabled = true; bg.imageSmoothingQuality = 'high'; bg.drawImage(a, 0, 0, mw, mh);
  return b;
}
// 把目前畫好的畫面複製一份（特效要拿來再加工）
function fxSnap(ctx, W, H) {
  const s = fxCanvas('snap', W, H), g = s.getContext('2d');
  g.globalCompositeOperation = 'copy'; g.drawImage(ctx.canvas, 0, 0, W, H); g.globalCompositeOperation = 'source-over';
  return s;
}
// 顆粒材質：先做好 4 張，每格輪流用
function fxGrainTiles() {
  if (V._grain) return V._grain;
  V._grain = [0, 1, 2, 3].map(k => {
    const c = mk(192, 192), g = c.getContext('2d'), id = g.createImageData(192, 192), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const v = 128 + (fxRand(i * 0.37 + k * 999) - 0.5) * 150; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    g.putImageData(id, 0, 0);
    return c;
  });
  return V._grain;
}
function fxScanlines() {
  if (V._scan) return V._scan;
  const c = mk(4, 4), g = c.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,0.28)'; g.fillRect(0, 0, 4, 2);
  return (V._scan = c);
}

// 特效（一）：畫片段之前，改變鏡頭（震動、節拍縮放）
function fxPre(ctx, c, t, W, H) {
  if (c.fx === 'shake') {
    // 手持晃動，每秒有一下比較大的震動
    const hit = Math.exp(-((t + c.id * 0.37) % 1) * 7), a = 0.004 + 0.02 * hit;
    const dx = (Math.sin(t * 31.7 + c.id) + Math.sin(t * 17.3)) * W * a, dy = (Math.sin(t * 27.1 + 2) + Math.sin(t * 13.9 + c.id)) * H * a;
    ctx.translate(W / 2 + dx, H / 2 + dy); ctx.rotate(Math.sin(t * 9.7) * 0.012 * (0.4 + hit)); ctx.scale(1.07, 1.07); ctx.translate(-W / 2, -H / 2);
  } else if (c.fx === 'pulse') {
    // 跟著拍子（每拍 0.5 秒）跳一下
    const k = 1.04 + 0.07 * Math.exp(-(t % 0.5) * 11);
    ctx.translate(W / 2, H / 2); ctx.scale(k, k); ctx.translate(-W / 2, -H / 2);
  }
}
// 特效（二）：畫好片段之後，疊上畫面效果
function fxPost(ctx, c, t, W, H) {
  const fx = c.fx, seed = c.id * 13.7;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (fx === 'glitch') {
    // 大約每 1.3 秒故障一次，每次 0.18 秒：畫面切成幾條橫的錯開＋紅藍分離
    const cyc = (t + fxRand(seed) * 1.3) % 1.3;
    if (cyc < 0.18) {
      const n = Math.floor(t * 30), amt = Math.sin(cyc / 0.18 * Math.PI);
      const snap = fxSnap(ctx, W, H);
      fxRgbSplit(ctx, snap, W * 0.012 * amt, W, H);
      const s2 = fxSnap(ctx, W, H);
      for (let i = 0; i < 6; i++) {
        const y = fxRand(n * 7 + i) * H, hh = H * (0.02 + fxRand(n * 3 + i) * 0.08), dx = (fxRand(n * 5 + i) - 0.5) * W * 0.12 * amt;
        ctx.drawImage(s2, 0, y, W, hh, dx, y, W, hh);
      }
    }
  } else if (fx === 'vhs') {
    const snap = fxSnap(ctx, W, H);
    fxRgbSplit(ctx, snap, Math.max(1.5, W * 0.0035), W, H);
    ctx.fillStyle = ctx.createPattern(fxScanlines(), 'repeat'); ctx.fillRect(0, 0, W, H);
    // 底下一條捲動的雜訊帶
    const by = ((t * 0.23 + fxRand(seed)) % 1) * H * 1.2 - H * 0.1, g = ctx.createLinearGradient(0, by - H * 0.04, 0, by + H * 0.04);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, by - H * 0.04, W, H * 0.08);
    // 左上角 PLAY、右下角時間
    const fs = Math.round(Math.min(W, H) * 0.045);
    ctx.font = 'bold ' + fs + 'px monospace'; ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.shadowColor = 'rgba(0,0,0,0.6)'; ctx.shadowBlur = fs * 0.2;
    ctx.textBaseline = 'top'; ctx.textAlign = 'left';
    if (Math.floor(t * 1.6) % 2 === 0) ctx.fillText('▶ PLAY', W * 0.05, H * 0.05);
    const tt = Math.floor(V.t), tm = 'SP ' + String(Math.floor(tt / 60)).padStart(2, '0') + ':' + String(tt % 60).padStart(2, '0') + ':' + String(Math.floor((V.t % 1) * 30)).padStart(2, '0');
    ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText(tm, W * 0.95, H * 0.95);
  } else if (fx === 'grain') {
    const tiles = fxGrainTiles(), fr = Math.floor(t * 24);
    ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = 0.2;
    const k = Math.max(1, Math.min(W, H) / 540);
    ctx.translate((fxRand(fr) * 192) | 0, (fxRand(fr + 1) * 192) | 0); ctx.scale(k, k);
    ctx.fillStyle = ctx.createPattern(tiles[fr % 4], 'repeat'); ctx.fillRect(-192, -192, W / k + 384, H / k + 384);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    // 偶爾出現的刮痕＋輕微閃爍
    ctx.globalCompositeOperation = 'source-over';
    if (fxRand(fr * 3.1) < 0.35) { ctx.globalAlpha = 0.25; ctx.fillStyle = '#fff'; ctx.fillRect(fxRand(fr * 1.7) * W, 0, Math.max(1, W * 0.0015), H); }
    ctx.globalAlpha = 0.05 + fxRand(fr * 2.3) * 0.05; ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H);
  } else if (fx === 'leak') {
    // 兩團暖色的光從邊緣慢慢飄過
    ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 2; i++) {
      const ph = t * (0.18 + i * 0.07) + fxRand(seed + i) * 6, x = W * (i ? 1.05 : -0.05) + Math.sin(ph) * W * 0.25, y = H * (0.3 + 0.4 * fxRand(seed + i * 3)) + Math.cos(ph * 0.8) * H * 0.2;
      const r = Math.max(W, H) * (0.45 + 0.1 * Math.sin(ph * 1.3)), a = 0.42 + 0.2 * Math.sin(ph * 2.1);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, i ? 'rgba(255,90,60,' + a + ')' : 'rgba(255,170,60,' + a + ')'); g.addColorStop(0.5, i ? 'rgba(255,60,120,' + a * 0.35 + ')' : 'rgba(255,120,40,' + a * 0.35 + ')'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
  } else if (fx === 'dream') {
    // 柔焦光暈：縮小再放大（自然變模糊）後用「濾色」疊上去，再加一點粉色
    const sm = fxSoft(ctx.canvas, W, H, 10);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = 0.5; ctx.drawImage(sm, 0, 0, W, H);
    ctx.globalCompositeOperation = 'soft-light'; ctx.globalAlpha = 0.35; ctx.fillStyle = '#ffd6e8'; ctx.fillRect(0, 0, W, H);
  } else if (fx === 'bokeh' || fx === 'sparkle' || fx === 'snow') {
    const n = fx === 'snow' ? 70 : fx === 'bokeh' ? 16 : 22, m = Math.min(W, H);
    ctx.globalCompositeOperation = fx === 'snow' ? 'source-over' : 'lighter';
    for (let i = 0; i < n; i++) {
      const r1 = fxRand(seed + i * 1.1), r2 = fxRand(seed + i * 2.3), r3 = fxRand(seed + i * 3.7);
      if (fx === 'snow') {
        const sp = 0.06 + r3 * 0.1, y = ((r2 + t * sp) % 1) * (H * 1.1) - H * 0.05, x = r1 * W + Math.sin(t * (0.8 + r3) + i) * m * 0.03, rr = m * (0.003 + r3 * 0.006);
        ctx.globalAlpha = 0.55 + r3 * 0.4; ctx.fillStyle = '#fff';
        ctx.beginPath(); ctx.arc(x, y, rr, 0, Math.PI * 2); ctx.fill();
      } else if (fx === 'bokeh') {
        const y = ((r2 - t * (0.015 + r3 * 0.02)) % 1 + 1) % 1 * H, x = r1 * W + Math.sin(t * 0.4 + i) * m * 0.02, rr = m * (0.03 + r3 * 0.06);
        const a = 0.16 + 0.12 * Math.sin(t * (0.7 + r3) + i * 2), col = ['255,210,140', '255,170,190', '200,220,255'][i % 3];
        const g = ctx.createRadialGradient(x, y, 0, x, y, rr);
        g.addColorStop(0, 'rgba(' + col + ',' + a + ')'); g.addColorStop(0.75, 'rgba(' + col + ',' + a * 0.8 + ')'); g.addColorStop(1, 'rgba(' + col + ',0)');
        ctx.globalAlpha = 1; ctx.fillStyle = g; ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2);
      } else {
        // 星光：四芒星一閃一閃
        const tw = Math.max(0, Math.sin(t * (1.6 + r3 * 2) + i * 2.7)), x = r1 * W, y = r2 * H * 0.85, rr = m * (0.012 + r3 * 0.025) * tw;
        if (rr < 0.5) continue;
        ctx.globalAlpha = 0.85 * tw; ctx.fillStyle = '#fffbe8';
        ctx.beginPath();
        for (let k = 0; k < 8; k++) { const ang = k * Math.PI / 4, L = k % 2 ? rr * 0.18 : rr; ctx.lineTo(x + Math.cos(ang) * L, y + Math.sin(ang) * L); }
        ctx.closePath(); ctx.fill();
        const g = ctx.createRadialGradient(x, y, 0, x, y, rr * 0.6);
        g.addColorStop(0, 'rgba(255,255,230,0.7)'); g.addColorStop(1, 'rgba(255,255,230,0)');
        ctx.fillStyle = g; ctx.fillRect(x - rr, y - rr, rr * 2, rr * 2);
      }
    }
  } else if (fx === 'bars') {
    // 電影黑邊：開頭 0.5 秒滑進來；橫的畫面做成 2.35:1，直的上下各留 9%
    const target = W >= H ? Math.max(0, (H - W / 2.35) / 2) : H * 0.09, e = easeOut(clamp(t / 0.5, 0, 1)), bh = target * e;
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, bh); ctx.fillRect(0, H - bh, W, bh);
  }
  ctx.restore();
}

// 轉場：prev = 上一段的畫面，cur = 新片段的畫面，q = 0～1 的進度（還沒加緩動）
function transDraw(g, prev, cur, tr, q, W, H) {
  const p = easeOut(q), bell = Math.sin(Math.PI * q);
  g.save();
  const full = (img, a) => { g.globalAlpha = a == null ? 1 : a; g.drawImage(img, 0, 0, W, H); };
  const scaled = (img, k, a, rot) => { g.save(); g.globalAlpha = a; g.translate(W / 2, H / 2); if (rot) g.rotate(rot); g.scale(k, k); g.drawImage(img, -W / 2, -H / 2, W, H); g.restore(); };
  switch (tr) {
    case 'fade': full(prev); full(cur, p); break;
    case 'slide': full(prev); g.drawImage(cur, W * (1 - p), 0); break;
    case 'push': g.drawImage(prev, -W * p, 0, W, H); g.drawImage(cur, W * (1 - p), 0); break;
    case 'up': g.drawImage(prev, 0, -H * p, W, H); g.drawImage(cur, 0, H * (1 - p)); break;
    case 'zoom': { full(prev); const k = 0.6 + 0.4 * p; g.globalAlpha = p; g.drawImage(cur, (W - W * k) / 2, (H - H * k) / 2, W * k, H * k); break; }
    case 'wipe': { full(prev); const ww = Math.max(1, W * p); g.drawImage(cur, 0, 0, ww, H, 0, 0, ww, H); break; }
    case 'flash': {
      // 閃白：中間整個變白，白光退去時已經是新畫面
      full(q < 0.5 ? prev : cur);
      g.globalAlpha = Math.pow(bell, 0.6); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
      break;
    }
    case 'blur': {
      // 模糊過渡：交叉淡化，中間最模糊
      full(prev); full(cur, p);
      const sm = fxSoft(g.canvas, W, H, 14);
      g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
      g.globalAlpha = Math.min(1, bell * 1.3); g.drawImage(sm, 0, 0, W, H);
      break;
    }
    case 'whip': {
      // 甩鏡：快速橫甩，帶動態模糊的拖影
      const x0 = -W * p, x1 = W * (1 - p), sm = W * 0.05 * bell;
      for (let i = -2; i <= 2; i++) { g.globalAlpha = i ? 0.22 : 1; g.drawImage(prev, x0 + i * sm, 0, W, H); g.drawImage(cur, x1 + i * sm, 0, W, H); }
      break;
    }
    case 'spin': {
      // 旋轉：舊畫面轉著放大淡出，新畫面轉著縮回來
      g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      if (q < 0.5) scaled(prev, 1 + q * 1.6, 1, q * 2 * Math.PI * 0.5);
      else scaled(cur, 1 + (1 - q) * 1.6, 1, -(1 - q) * 2 * Math.PI * 0.5);
      break;
    }
    case 'circle': {
      // 圓形展開：從中間一個圓慢慢放大
      full(prev);
      g.beginPath(); g.arc(W / 2, H / 2, Math.hypot(W, H) / 2 * p, 0, Math.PI * 2); g.clip();
      full(cur);
      break;
    }
    case 'zoomthru': {
      // 穿越：鏡頭衝進舊畫面，從新畫面裡退出來，帶拖影
      const img = q < 0.5 ? prev : cur, k = 1 + Math.pow(q < 0.5 ? q * 2 : (1 - q) * 2, 2) * 1.6;
      full(img);
      for (const [m, a] of [[1, 1], [1.04, 0.35], [1.09, 0.25]]) scaled(img, k * m, a);
      g.globalAlpha = bell * 0.25; g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
      break;
    }
    case 'blinds': {
      // 百葉窗：直條一片一片翻開
      full(prev);
      const n = 8, sw = W / n;
      for (let i = 0; i < n; i++) { const w = Math.max(0.5, sw * easeOut(clamp((q - i * 0.035) / 0.72, 0, 1))); g.drawImage(cur, i * sw, 0, w, H, i * sw, 0, w, H); }
      break;
    }
    case 'glitch': {
      full(q < 0.5 ? prev : cur);
      const snap = fxCanvas('tg', W, H), sg = snap.getContext('2d');
      sg.globalCompositeOperation = 'copy'; sg.drawImage(g.canvas, 0, 0); sg.globalCompositeOperation = 'source-over';
      fxRgbSplit(g, snap, W * 0.02 * bell, W, H);
      sg.globalCompositeOperation = 'copy'; sg.drawImage(g.canvas, 0, 0); sg.globalCompositeOperation = 'source-over';
      const n = Math.floor(q * 20);
      for (let i = 0; i < 7; i++) {
        const y = fxRand(n * 9 + i) * H, hh = H * (0.03 + fxRand(n * 4 + i) * 0.1), dx = (fxRand(n * 6 + i) - 0.5) * W * 0.2 * bell;
        g.drawImage(snap, 0, y, W, hh, dx, y, W, hh);
      }
      break;
    }
    case 'burn': {
      // 漏光：交叉淡化，中間有一大片暖色的光掃過
      full(prev); full(cur, p);
      g.globalCompositeOperation = 'screen';
      const x = W * (-0.2 + 1.4 * q), r = Math.max(W, H) * 0.8, gr = g.createRadialGradient(x, H * 0.45, 0, x, H * 0.45, r);
      gr.addColorStop(0, 'rgba(255,200,120,' + bell + ')'); gr.addColorStop(0.4, 'rgba(255,110,50,' + bell * 0.7 + ')'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.globalAlpha = 1; g.fillStyle = gr; g.fillRect(0, 0, W, H);
      break;
    }
    default: full(prev); full(cur, p);
  }
  g.restore();
}

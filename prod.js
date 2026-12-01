// 商品動態：讓靜態的商品照「動起來」（不是生成新畫面，是把商品去背後做出鏡頭和光影的動態）
// float 浮起：乾淨的漸層背景，商品輕輕上下浮動、底下有影子
// depth 景深：背景模糊，商品清楚，鏡頭移動時商品和背景分層移動（視差）
// shine 光澤：照片不變，一道光從商品表面掃過
// 三種都會加光澤掃過；在智能剪輯選，剪好後在手動剪輯點片段也能換
// extend 伸縮拉開：伸縮桌、伸縮櫃這類家具，從收合的照片做出「拉開變長」的動畫（指令提到、或手動剪輯點片段時用）
const PROD_MODES = [['none', '不要'], ['float', '浮起（乾淨背景）'], ['depth', '景深（背景模糊）'], ['shine', '只加光澤']];
const PROD_CLIP_MODES = PROD_MODES.concat([['extend', '伸縮拉開']]);

// 伸縮拉開：找一條從中間分開的線，右半邊往外滑，中間用分開處的桌面延伸；右半邊原本的位置用 AI 補成背景
async function prodPrepareExtend(c) {
  if (c.extData) return c.extData;
  const P = await prodPrepare(c);
  if (!P) return null;
  const cut = P.cut, bw = cut.width, bh = cut.height;
  // 分開的位置：家具寬度 25%～75% 之間，選「不透明的高度最矮（避開桌腳和桌上的東西）、左右顏色變化最少」的那一直條
  const k = Math.min(1, 600 / bw), sw = Math.max(8, Math.round(bw * k)), sh = Math.max(8, Math.round(bh * k));
  const sm = mk(sw, sh), sx = sm.getContext('2d', { willReadFrequently: true });
  sx.drawImage(cut, 0, 0, sw, sh);
  const d = sx.getImageData(0, 0, sw, sh).data, hgt = new Float32Array(sw), en = new Float32Array(sw), tp = new Int32Array(sw).fill(-1), bt = new Int32Array(sw).fill(-1);
  for (let x = 0; x < sw - 1; x++) for (let y = 0; y < sh; y++) {
    const i = (y * sw + x) * 4, j = i + 4;
    if (d[i + 3] > 128) { hgt[x]++; if (tp[x] < 0) tp[x] = y; bt[x] = y; }
    if (d[i + 3] > 128 || d[j + 3] > 128) en[x] += Math.abs(d[i + 3] - d[j + 3]) + Math.abs(d[i] - d[j]) + Math.abs(d[i + 1] - d[j + 1]) + Math.abs(d[i + 2] - d[j + 2]);
  }
  // 每一直條從最上面到最下面的距離（花枝這種稀疏的東西，不透明的點不多，但範圍很高）
  const span = new Float32Array(sw); for (let x = 0; x < sw; x++) span[x] = tp[x] < 0 ? 0 : bt[x] - tp[x] + 1;
  // 先找桌腳（一路碰到地面的直條），接縫放在「兩支桌腳之間最寬的那一段」：斜角拍時才不會切到桌子的短邊
  const legs = [];
  for (let x = 0; x < sw - 1; x++) {
    if (!(bt[x] > sh * 0.6 && hgt[x] > sh * 0.25)) continue;   // 後面的桌腳因為透視看起來比較短
    const L = legs[legs.length - 1];
    if (L && x - L[1] <= Math.max(2, sw * 0.02)) L[1] = x; else legs.push([x, x]);
  }
  let g0 = sw * 0.25, g1 = sw * 0.75;
  if (legs.length >= 2) {
    let bgw = 0;
    for (let i = 1; i < legs.length; i++) { const a = legs[i - 1][1], b = legs[i][0]; if (b - a > bgw) { bgw = b - a; g0 = a; g1 = b; } }
    if (bgw < sw * 0.2) { g0 = sw * 0.25; g1 = sw * 0.75; }
  }
  const rad = Math.max(2, Math.round(sw * 0.025)), x0 = Math.round(g0 + (g1 - g0) * 0.12), x1 = Math.round(g1 - (g1 - g0) * 0.12), gc = (g0 + g1) / 2;
  const avg = (a, x) => { let s = 0, n = 0; for (let q = Math.max(0, x - rad); q <= Math.min(sw - 2, x + rad); q++) { s += a[q]; n++; } return s / Math.max(1, n); };
  let mh = 1, me = 1;
  for (let x = x0; x <= x1; x++) { mh = Math.max(mh, avg(span, x)); me = Math.max(me, avg(en, x)); }
  let best = Math.round(sw / 2), bs = Infinity;
  for (let x = x0; x <= x1; x++) { const s = avg(span, x) / mh + 0.6 * avg(en, x) / me + 0.3 * Math.abs(x - gc) / sw; if (s < bs) { bs = s; best = x; } }
  const seam = Math.round(best / k);
  // 家具在照片裡的方向（斜角拍時桌子是斜的）：分開處左右、只有桌面和側板的直條，量上緣和下緣的斜率，右半邊沿著這個方向滑出去
  // 只量兩支桌腳之間那一段（桌角的上緣會轉彎）；桌上的東西會讓上緣變高，只用高度接近一般的直條；
  // 上緣、下緣各自取「兩兩之間斜率的中位數」，不會被少數歪掉的點拉走
  const hs = []; for (let x = x0; x <= x1; x++) if (span[x] > 0) hs.push(span[x]);
  hs.sort((a, b) => a - b);
  const lowH = hs.length ? hs[Math.floor(hs.length * 0.15)] : 0, px = [];
  for (let x = x0; x <= x1; x++) if (span[x] > 0 && span[x] <= lowH * 1.25) px.push(x);
  const medSlope = arr => {
    const ss = [];
    for (let i = 0; i < px.length; i += 2) for (let j = i + 4; j < px.length; j += 3) ss.push((arr[px[j]] - arr[px[i]]) / (px[j] - px[i]));
    ss.sort((a, b) => a - b);
    return ss.length ? ss[ss.length >> 1] : 0;
  };
  const slope = px.length >= 8 ? clamp((medSlope(tp) + medSlope(bt)) / 2, -0.35, 0.35) : 0;
  // 桌面上方懸空的小碎塊（例如花枝伸過接縫的末端）：不是放在桌上的，跟著另一半一起移動，不然會留在空中
  const ts = px.length >= 8 ? medSlope(tp) : 0, line = x => tp[best] + ts * (x - best);
  const lab = new Int32Array(sw * sh).fill(-1), mvR = mk(sw, sh), mvL = mk(sw, sh), mrx = mvR.getContext('2d'), mlx = mvL.getContext('2d');
  mrx.fillStyle = mlx.fillStyle = '#fff';
  let moved = 0;
  const above = (x, y) => x >= 0 && x < sw && y >= 0 && y < line(x) - 2 && d[(y * sw + x) * 4 + 3] > 100;
  for (let y0 = 0; y0 < sh; y0++) for (let xx = 0; xx < sw; xx++) {
    const i0 = y0 * sw + xx;
    if (lab[i0] >= 0 || !above(xx, y0)) continue;
    const left = xx < best, st = [i0], pts = []; lab[i0] = 1; let rests = false;
    while (st.length) {
      const j = st.pop(), x = j % sw, y = (j - x) / sw; pts.push(j);
      if (y >= line(x) - 5) rests = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if ((nx < best) !== left || !above(nx, ny)) continue;
        const q = ny * sw + nx; if (lab[q] < 0) { lab[q] = 1; st.push(q); }
      }
    }
    if (rests) continue;
    const g = left ? mrx : mlx;
    for (const j of pts) g.fillRect(j % sw - 1, Math.floor(j / sw) - 1, 3, 3);
    moved++;
  }
  // 分成左右兩塊去背圖
  const up = small => { const o = mk(bw, bh), ox2 = o.getContext('2d'); ox2.imageSmoothingQuality = 'high'; ox2.drawImage(small, 0, 0, bw, bh); return o; };
  const R2 = up(mvR), L2 = up(mvL);
  const part = (x0p, w, add, sub) => {
    const o = mk(bw, bh), g = o.getContext('2d');
    g.drawImage(cut, x0p, 0, w, bh, x0p, 0, w, bh);
    if (moved) {
      g.globalCompositeOperation = 'destination-out'; g.drawImage(sub, 0, 0);
      const t = mk(bw, bh), tg = t.getContext('2d'); tg.drawImage(add, 0, 0); tg.globalCompositeOperation = 'source-in'; tg.drawImage(cut, 0, 0);
      g.globalCompositeOperation = 'source-over'; g.drawImage(t, 0, 0);
    }
    return o;
  };
  const leftCut = part(0, seam, L2, R2), rightCut = part(seam, bw - seam, R2, L2);
  // 右半邊原本的位置補成背景
  const W = c.el.width, H = c.el.height, mark = mk(W, H);
  const mg = mark.getContext('2d');
  mg.drawImage(rightCut, P.box.x, P.box.y);
  // 桌面上的東西（花、擺飾）周圍多補一圈：去背時被當成雜點的細枝末端也一起補掉，不會留在牆上
  const oc = mk(bw, bh), og = oc.getContext('2d');
  og.drawImage(rightCut, 0, 0); og.globalCompositeOperation = 'destination-in';
  og.beginPath(); og.moveTo(0, 0); og.lineTo(bw, 0); og.lineTo(bw, (line(sw) - 3) / k); og.lineTo(0, (line(0) - 3) / k); og.closePath(); og.fill();
  const rr = Math.max(4, bw * 0.025);
  for (let a = 0; a < 16; a++) mg.drawImage(oc, P.box.x + Math.cos(a / 8 * Math.PI) * rr, P.box.y + Math.sin(a / 8 * Math.PI) * rr);
  let plate = null;
  try { plate = await aiInpaint(c.el, mark); } catch (e) { if (e.message === 'cancelled') throw e; plate = null; }
  // 背景縮到 2400 像素以內：每一格都要畫，原圖太大匯出會很慢
  let pl = plate || c.el; const pk = Math.min(1, 2400 / Math.max(W, H));
  if (pk < 1) { const q = mk(Math.round(W * pk), Math.round(H * pk)), qx = q.getContext('2d'); qx.imageSmoothingQuality = 'high'; qx.drawImage(pl, 0, 0, q.width, q.height); pl = q; }
  c.extData = { seam, slope, leftCut, rightCut, plate: pl, maxD: (P.box.w / 1.08) * 0.3 };
  return c.extData;
}
function prodDrawExtend(ctx, c, local, W, H, css) {
  const P = c.prodData, X = c.extData, src = X.plate, sw = c.el.width, sh = c.el.height, d = clipDur(c), prog = d > 0 ? clamp(local / d, 0, 1) : 0;
  // 前 12% 停住讓人看清楚收合的樣子，接著慢慢拉開，最後停住
  const u = clamp((prog - 0.12) / 0.6, 0, 1), D = X.maxD * (u * u * (3 - 2 * u));
  // 取景：拉開後整張家具都要在畫面裡
  const rw = P.box.w + X.maxD + P.box.w * 0.3, rh = P.box.h * 1.7, cxr = P.box.x + (P.box.w + X.maxD) / 2, cyr = P.box.y + P.box.h * 0.45;
  const cover = Math.max(W / sw, H / sh), contain = Math.min(W / sw, H / sh);
  const s = clamp(Math.min(W / rw, H / rh), contain, cover * 1.6) * (1 + 0.03 * prog);
  const iw = sw * s, ih = sh * s;
  const ox = iw >= W ? clamp(W / 2 - cxr * s, W - iw, 0) : (W - iw) / 2, oy = ih >= H ? clamp(H / 2 - cyr * s, H - ih, 0) : (H - ih) / 2;
  if (iw < W || ih < H) { const bs = cover * 1.05; ctx.filter = css; ctx.drawImage(P.blur, W / 2 - sw * bs / 2, H / 2 - sh * bs / 2, sw * bs, sh * bs); ctx.filter = 'none'; ctx.fillStyle = 'rgba(0,0,0,0.15)'; ctx.fillRect(0, 0, W, H); }
  ctx.filter = css;
  ctx.drawImage(src, ox, oy, iw, ih);
  const cut = P.cut, bw = cut.width, bh = cut.height, sm = X.seam, tx = ox + P.box.x * s, ty = oy + P.box.y * s;
  const sl = X.slope || 0;
  ctx.drawImage(X.leftCut, tx, ty, bw * s, bh * s);
  // 中間延伸出來的桌面：分開處那一直條沿著家具的方向斜斜地拉寬
  if (D > 0.5) { ctx.save(); ctx.translate(tx + sm * s, ty); ctx.transform(1, sl, 0, 1, 0, 0); ctx.drawImage(X.leftCut, sm - 1, 0, 1, bh, -1, 0, D * s + 2, bh * s); ctx.restore(); }
  ctx.drawImage(X.rightCut, tx + D * s, ty + D * sl * s, bw * s, bh * s);
  ctx.filter = 'none';
}

// 找出商品、裁出去背的商品和背景（每張照片做一次）
async function prodPrepare(c) {
  if (c.prodData) return c.prodData;
  const src = c.el, W = src.width, H = src.height;
  const mask = prodCleanMask(await aiMatte(src, PX.model));
  const box = productBox(mask, W, H);
  if (!box || box.w * box.h < W * H * 0.01 || box.w * box.h > W * H * 0.92) return null;
  // 去背的商品：只裁商品附近，省記憶體
  const pad = Math.round(Math.max(box.w, box.h) * 0.04), bx = Math.max(0, Math.floor(box.x - pad)), by = Math.max(0, Math.floor(box.y - pad));
  const bw = Math.min(W - bx, Math.ceil(box.w + pad * 2)), bh = Math.min(H - by, Math.ceil(box.h + pad * 2));
  const cut = mk(bw, bh), cx = cut.getContext('2d');
  cx.drawImage(mask, bx, by, bw, bh, 0, 0, bw, bh);
  cx.globalCompositeOperation = 'source-in';
  cx.drawImage(src, bx, by, bw, bh, 0, 0, bw, bh);
  // 商品的平均顏色：浮起的背景用同色系的淡色
  const sm = mk(24, 24), sx = sm.getContext('2d'); sx.drawImage(cut, 0, 0, 24, 24);
  const d = sx.getImageData(0, 0, 24, 24).data;
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
  const hue = n ? rgbHue(r / n, g / n, b / n) : 30, sat = n ? rgbSat(r / n, g / n, b / n) : 0;
  // 景深用的背景：整張照片模糊、稍微壓暗，商品留在原位也會被糊掉，鏡頭小幅移動時看不出殘影
  const k = Math.min(1, 1280 / Math.max(W, H)), bl = mk(Math.round(W * k), Math.round(H * k));
  bl.getContext('2d').drawImage(src, 0, 0, bl.width, bl.height);
  const blur = blurCanvas(bl, Math.max(10, bl.width * 0.025));
  // 景深用的影子：先做好一張模糊的黑色剪影，每一格直接貼上（即時算模糊很慢）
  const sk = Math.min(1, 400 / Math.max(bw, bh)), sp = Math.round(Math.max(bw, bh) * sk * 0.12), sil = mk(Math.round(bw * sk) + sp * 2, Math.round(bh * sk) + sp * 2), slx = sil.getContext('2d');
  slx.drawImage(cut, sp, sp, bw * sk, bh * sk); slx.globalCompositeOperation = 'source-in'; slx.fillStyle = 'rgba(0,0,0,0.55)'; slx.fillRect(0, 0, sil.width, sil.height);
  const shadow = blurCanvas(sil, sp * 0.45);
  c.prodData = { cut, box: { x: bx, y: by, w: bw, h: bh }, blur, hue, sat, shadow, shadowPad: sp / sk };
  return c.prodData;
}
// 去背後留下的零碎小塊（背景的線條、斑點）去掉：只留跟最大那塊差不多大的區塊
function prodCleanMask(mask) {
  const W = mask.width, H = mask.height, k = Math.min(1, 400 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k));
  const sm = mk(w, hh), sx = sm.getContext('2d', { willReadFrequently: true });
  sx.drawImage(mask, 0, 0, w, hh);
  const id = sx.getImageData(0, 0, w, hh), d = id.data, lab = new Int32Array(w * hh).fill(-1), area = [];
  for (let i = 0; i < w * hh; i++) {
    if (lab[i] >= 0 || d[i * 4 + 3] < 128) continue;
    const c = area.length, st = [i]; lab[i] = c; let n = 0;
    while (st.length) {
      const j = st.pop(), x = j % w; n++;
      for (const q of [x > 0 ? j - 1 : -1, x < w - 1 ? j + 1 : -1, j - w, j + w]) if (q >= 0 && q < w * hh && lab[q] < 0 && d[q * 4 + 3] >= 128) { lab[q] = c; st.push(q); }
    }
    area.push(n);
  }
  if (area.length < 2) return mask;
  const big = Math.max(...area);
  // 保留的區塊往外多留一點（半透明的邊緣也要），其他地方清掉
  for (let i = 0; i < w * hh; i++) d[i * 4 + 3] = lab[i] >= 0 && area[lab[i]] >= big * 0.08 ? 255 : 0;
  sx.putImageData(id, 0, 0);
  const keep = blurCanvas(sm, 1.5), kc = mk(W, H), kx = kc.getContext('2d');
  kx.imageSmoothingQuality = 'high';
  for (let r = 0; r < 3; r++) kx.drawImage(keep, 0, 0, W, H);
  const out = mk(W, H), ox = out.getContext('2d');
  ox.drawImage(mask, 0, 0); ox.globalCompositeOperation = 'destination-in'; ox.drawImage(kc, 0, 0);
  return out;
}
function rgbHue(r, g, b) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), dd = mx - mn;
  if (!dd) return 30;
  let hh = mx === r ? ((g - b) / dd) % 6 : mx === g ? (b - r) / dd + 2 : (r - g) / dd + 4;
  return Math.round(hh * 60 + 360) % 360;
}
function rgbSat(r, g, b) { const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx ? (mx - mn) / mx : 0; }

// 光澤：一道斜斜的亮光從左到右掃過商品（只亮在商品上）
function prodShine(ctx, P, x, y, w, hh, prog, W, H) {
  const u = (prog - 0.18) / 0.5;
  if (u <= 0 || u >= 1) return;
  const cw = Math.max(1, Math.ceil(w)), ch = Math.max(1, Math.ceil(hh));
  if (!V.shineCv || V.shineCv.width < cw || V.shineCv.height < ch) V.shineCv = mk(Math.max(cw, V.shineCv ? V.shineCv.width : 0), Math.max(ch, V.shineCv ? V.shineCv.height : 0));
  const s = V.shineCv.getContext('2d');
  s.globalCompositeOperation = 'source-over';
  s.clearRect(0, 0, cw, ch);
  s.drawImage(P.cut, 0, 0, w, hh);
  s.globalCompositeOperation = 'source-in';
  const span = w + hh * 0.6, cxp = -hh * 0.3 + span * u, band = Math.max(w, hh) * 0.16;
  const g = s.createLinearGradient(cxp - band, 0, cxp + band, hh * 0.35);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,0.75)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  s.fillStyle = g; s.fillRect(0, 0, cw, ch);
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  ctx.globalAlpha *= Math.sin(Math.PI * u) * 0.9;
  ctx.drawImage(V.shineCv, 0, 0, cw, ch, x, y, cw, ch);
  ctx.restore();
}

// 畫一格（取代一般圖片片段的畫法）
function prodDraw(ctx, c, local, W, H, f) {
  const P = c.prodData, src = c.el, sw = src.width, sh = src.height, d = clipDur(c), prog = d > 0 ? clamp(local / d, 0, 1) : 0;
  const css = HAS_FILTER && f.css ? f.css : 'none';
  if (c.prod === 'extend') { if (c.extData) prodDrawExtend(ctx, c, local, W, H, css); else ctx.drawImage(src, 0, 0, W, H); return; }
  if (c.prod === 'float') {
    // 背景：商品同色系的淡色漸層
    const sat = Math.min(30, 8 + P.sat * 40), g = ctx.createRadialGradient(W / 2, H * 0.42, Math.min(W, H) * 0.1, W / 2, H * 0.5, Math.hypot(W, H) * 0.62);
    g.addColorStop(0, 'hsl(' + P.hue + ',' + sat + '%,97%)'); g.addColorStop(1, 'hsl(' + P.hue + ',' + (sat + 6) + '%,80%)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const s = Math.min(W * 0.74 / P.box.w, H * 0.6 / P.box.h) * (1 + 0.05 * prog);
    const w = P.box.w * s, hh = P.box.h * s, bob = Math.sin(local * Math.PI * 2 / 2.6);
    const x = W / 2 - w / 2, y = H * 0.47 - hh / 2 - bob * H * 0.018;
    // 影子：商品升高時影子變小變淡
    const shy = H * 0.47 + hh / 2 + H * 0.035, shw = w * (0.42 - bob * 0.04);
    const sg = ctx.createRadialGradient(W / 2, shy, 0, W / 2, shy, shw);
    sg.addColorStop(0, 'rgba(0,0,0,' + (0.28 - bob * 0.06) + ')'); sg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save(); ctx.translate(W / 2, shy); ctx.scale(1, 0.16); ctx.translate(-W / 2, -shy);
    ctx.fillStyle = sg; ctx.fillRect(W / 2 - shw, shy - shw, shw * 2, shw * 2); ctx.restore();
    ctx.save();
    ctx.translate(W / 2, y + hh / 2); ctx.rotate(Math.sin(local * 1.3) * 0.012); ctx.translate(-W / 2, -(y + hh / 2));
    ctx.filter = css; ctx.drawImage(P.cut, x, y, w, hh); ctx.filter = 'none';
    ctx.restore();
    prodShine(ctx, P, x, y, w, hh, prog, W, H);
    return;
  }
  // 景深和光澤：照片鋪滿畫面，鏡頭慢慢移動
  const cover = Math.max(W / sw, H / sh), pan = (prog - 0.5) * 2;
  if (c.prod === 'depth') {
    // 背景移動得少、商品移動得多：看起來有前後距離
    const sb = cover * 1.1, bw = sw * sb, bh = sh * sb;
    ctx.filter = css; ctx.drawImage(P.blur, W / 2 - bw / 2 - pan * W * 0.012, H / 2 - bh / 2, bw, bh); ctx.filter = 'none';
    ctx.fillStyle = 'rgba(0,0,0,0.2)'; ctx.fillRect(0, 0, W, H);
    // 商品一定整個放進畫面（直式畫面放橫的照片時，不能被裁掉），放在畫面中間
    const s = Math.min(cover * 1.04, W * 0.86 / P.box.w, H * 0.66 / P.box.h) * (1 + 0.05 * prog);
    const w = P.box.w * s, hh = P.box.h * s, x = W / 2 - w / 2 - pan * W * 0.035, y = H * 0.5 - hh / 2;
    const k = w / P.box.w, pd = P.shadowPad * k;
    ctx.drawImage(P.shadow, x - pd, y - pd + H * 0.012, w + pd * 2, hh + pd * 2);
    ctx.filter = css; ctx.drawImage(P.cut, x, y, w, hh); ctx.filter = 'none';
    prodShine(ctx, P, x, y, w, hh, prog, W, H);
    return;
  }
  const s = cover * (1 + 0.1 * prog), ox = W / 2 - sw * s / 2, oy = H / 2 - sh * s / 2;
  ctx.filter = css; ctx.drawImage(src, ox, oy, sw * s, sh * s); ctx.filter = 'none';
  if (f.overlay) { ctx.save(); ctx.globalCompositeOperation = 'soft-light'; ctx.fillStyle = f.overlay; ctx.fillRect(0, 0, W, H); ctx.restore(); }
  prodShine(ctx, P, ox + P.box.x * s, oy + P.box.y * s, P.box.w * s, P.box.h * s, prog, W, H);
}

// 智能剪輯：每張照片都找出商品（找不到的照片照一般方式剪）
async function prodApply(clips, mode) {
  const imgs = clips.filter(c => c.kind === 'image');
  let ok = 0;
  for (let i = 0; i < imgs.length; i++) {
    aiStatus('正在找出商品 ' + (i + 1) + ' / ' + imgs.length + '…（第一次要下載約 170MB 的 AI 模型）', i / imgs.length);
    let P = null;
    try { P = await prodPrepare(imgs[i]); } catch (e) { if (e.message === 'cancelled') throw e; P = null; }
    if (P) { imgs[i].prod = mode; imgs[i].kb = 'none'; ok++; }
  }
  aiStatus(null);
  return { ok, total: imgs.length };
}
// 手動剪輯：點片段時的切換
function prodClipPanel(root, clip) {
  if (clip.kind !== 'image') return;
  const el = group(root, 'clip.prod', '商品動態');
  chips(el, PROD_CLIP_MODES, clip.prod || 'none', async v => {
    if (v !== 'none' && (!clip.prodData || (v === 'extend' && !clip.extData))) {
      try { if (!(await (v === 'extend' ? prodPrepareExtend(clip) : prodPrepare(clip)))) { toast('找不到商品主體，這張照片沒辦法做商品動態'); vPanel(); return; } }
      catch (e) { aiErrorToast(e); vPanel(); return; }
      finally { aiStatus(null); }
    }
    clip.prod = v === 'none' ? null : v;
    if (clip.prod) clip.kb = 'none';
    if (clip.prod === 'extend' && clip.out < 4.5) clip.out = 4.5;
    vCommit(); drawFrame();
  });
  el.append(h('p', { class: 'hint', text: '把商品去背後做出浮起、景深移動和光澤掃過的效果，讓靜態的商品照動起來。「伸縮拉開」用在伸縮桌這類家具：選收合時的照片，會做出從中間拉開變長的動畫。' }));
}

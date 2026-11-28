// 修圖的「商品圖」（去背後放到乾淨背景、加陰影，做成電商主圖）和「文字辨識」（OCR）
const PX = {
  ratio: '1:1', bg: 'white', shadow: 'soft', fill: 80, model: 'onnx-community/ISNet-ONNX',
  src: null, mask: null, out: null, ocrLang: 'chi_tra+eng', ocrText: '', ocrBusy: false, tess: null, tessLang: ''
};
const PX_RATIOS = [['1:1', '方形 1:1'], ['4:5', '4:5'], ['3:4', '3:4'], ['16:9', '橫式 16:9']];
const PX_BGS = [['white', '純白'], ['gray', '淺灰'], ['cream', '米色'], ['pink', '粉色漸層'], ['blue', '藍色漸層'], ['dark', '深色質感']];
const PX_BG_COL = { white: ['#ffffff', '#ffffff'], gray: ['#f4f4f6', '#e3e3e8'], cream: ['#fbf6ee', '#eadfcd'], pink: ['#fff1f4', '#ffc9d6'], blue: ['#eef5ff', '#c4dbff'], dark: ['#3a3a44', '#16161c'] };

// 遮罩裡主體的範圍（像素座標，跟 src 一樣大）
function productBox(mask, W, H) {
  const k = Math.min(1, 600 / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), hh = Math.max(1, Math.round(H * k));
  const c = mk(w, hh), x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(mask, 0, 0, w, hh);
  const d = x.getImageData(0, 0, w, hh).data;
  let x0 = w, y0 = hh, x1 = -1, y1 = -1;
  for (let y = 0; y < hh; y++) for (let i = 0; i < w; i++) if (d[(y * w + i) * 4 + 3] > 60) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  return { x: x0 / k, y: y0 / k, w: (x1 - x0 + 1) / k, h: (y1 - y0 + 1) / k };
}
function renderProduct() {
  const src = PX.src, mask = PX.mask, box = productBox(mask, src.width, src.height);
  if (!box) return null;
  const [a, b] = PX.ratio.split(':').map(Number), L = 2000;
  const W = a >= b ? L : Math.round(L * a / b), H = a >= b ? Math.round(L * b / a) : L;
  const out = mk(W, H), o = out.getContext('2d');
  // 背景：上淺下深的柔和漸層，像攝影棚
  const [c1, c2] = PX_BG_COL[PX.bg], g = o.createRadialGradient(W / 2, H * 0.38, 0, W / 2, H * 0.45, Math.hypot(W, H) * 0.65);
  g.addColorStop(0, c1); g.addColorStop(1, c2);
  o.fillStyle = g; o.fillRect(0, 0, W, H);
  // 只留下主體
  const sub = mk(Math.ceil(box.w), Math.ceil(box.h)), sx = sub.getContext('2d');
  sx.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, sub.width, sub.height);
  sx.globalCompositeOperation = 'destination-in';
  sx.drawImage(mask, box.x * mask.width / src.width, box.y * mask.height / src.height, box.w * mask.width / src.width, box.h * mask.height / src.height, 0, 0, sub.width, sub.height);
  const f = PX.fill / 100, s = Math.min(W * f / box.w, H * f / box.h), dw = box.w * s, dh = box.h * s;
  const dx = (W - dw) / 2, dy = (H - dh) / 2 - (PX.shadow === 'reflect' ? H * 0.06 : 0);
  const dark = PX.bg === 'dark';
  if (PX.shadow === 'soft') {
    // 地面的橢圓陰影＋主體本身往下的柔和投影
    const fy = dy + dh, rg = o.createRadialGradient(W / 2, fy, 0, W / 2, fy, dw * 0.55);
    rg.addColorStop(0, dark ? 'rgba(0,0,0,.55)' : 'rgba(0,0,0,.28)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
    o.save(); o.translate(W / 2, fy); o.scale(1, 0.12); o.translate(-W / 2, -fy); o.fillStyle = rg; o.fillRect(W / 2 - dw, fy - dw, dw * 2, dw * 2); o.restore();
    o.save(); o.shadowColor = dark ? 'rgba(0,0,0,.6)' : 'rgba(0,0,0,.22)'; o.shadowBlur = Math.max(W, H) * 0.025; o.shadowOffsetY = Math.max(W, H) * 0.012;
    o.drawImage(sub, dx, dy, dw, dh); o.restore();
  } else if (PX.shadow === 'reflect') {
    o.save(); o.translate(0, (dy + dh) * 2); o.scale(1, -1); o.globalAlpha = 0.28;
    o.drawImage(sub, dx, dy, dw, dh); o.restore();
    // 倒影往下慢慢淡掉
    const fade = o.createLinearGradient(0, dy + dh, 0, dy + dh + dh * 0.45);
    fade.addColorStop(0, 'rgba(0,0,0,0)'); fade.addColorStop(1, c2);
    o.fillStyle = fade; o.fillRect(0, dy + dh, W, H - dy - dh);
    o.drawImage(sub, dx, dy, dw, dh);
  } else o.drawImage(sub, dx, dy, dw, dh);
  return out;
}
function setPhotoBase(cv) {
  pushHistory();
  P.base = cv; P.paint = mk(cv.width, cv.height); P.objects = [];
  P.cut = null; P.sky = null; P.tints = []; P.mark = null; P.restore = null; P.crop = { x: 0, y: 0, w: 1, h: 1 };
  requestRender();
}
async function makeProduct() {
  // 已經做過商品圖、還在調整：用原圖和遮罩重新排版就好，不用再跑一次 AI
  if (!(PX.out && P.base === PX.out)) {
    const base = P.base;
    try { PX.mask = await aiMatte(base, PX.model); } catch (e) { aiErrorToast(e); return; }
    if (P.base !== base) return;
    PX.src = base;
  }
  const out = renderProduct();
  if (!out) { toast('找不到商品主體，請換一張商品比較清楚的照片'); return; }
  const again = PX.out && P.base === PX.out;
  if (again) { P.base = out; P.paint = mk(out.width, out.height); requestRender(); } else setPhotoBase(out);
  PX.out = out;
  showTool('product');
  toast(again ? '已更新商品圖' : '商品圖完成！可以換背景、比例和陰影，滿意後按右上角「匯出」');
}
PANELS.product = function (el) {
  el.append(h('h2', { text: '商品圖' }));
  const live = PX.out && P.base === PX.out;
  el.append(h('p', { text: live ? '調整下面的設定會直接更新。' : '自動去背，把商品放在乾淨的背景中間，加上自然的陰影，適合網拍、電商主圖。' }));
  const redo = () => { if (live) makeProduct(); };
  el.append(h('h3', { text: '比例' }));
  chips(el, PX_RATIOS, PX.ratio, v => { PX.ratio = v; redo(); });
  el.append(h('h3', { text: '背景' }));
  chips(el, PX_BGS, PX.bg, v => { PX.bg = v; redo(); });
  el.append(h('h3', { text: '陰影' }));
  chips(el, [['soft', '自然陰影'], ['reflect', '倒影'], ['none', '不要陰影']], PX.shadow, v => { PX.shadow = v; redo(); });
  slider(el, { label: '商品大小', min: 50, max: 95, value: PX.fill, def: 80, fmt: v => v + '%', onInput: v => { PX.fill = v; }, onEnd: redo });
  if (!live) {
    el.append(h('h3', { text: '照片裡的主體是' }));
    chips(el, [['onnx-community/ISNet-ONNX', '商品、物品'], ['Xenova/modnet', '人、寵物']], PX.model, v => { PX.model = v; });
    el.append(h('button', { class: 'btn primary wide', text: '產生商品圖', onclick: makeProduct }));
    el.append(h('p', { class: 'hint', text: '第一次使用要下載去背模型（物品約 176MB），之後就不用了。照片只在你的裝置上處理。' }));
  } else el.append(h('button', { class: 'btn wide', text: '回到原本的照片', onclick: () => { setPhotoBase(PX.src); PX.out = null; showTool('product'); } }));
};

// ── 文字辨識 ──
const OCR_LANGS = [['chi_tra+eng', '繁中＋英文'], ['chi_sim+eng', '簡中＋英文'], ['jpn+eng', '日文'], ['kor+eng', '韓文'], ['eng', '英文']];
async function runOcr() {
  if (PX.ocrBusy) return;
  PX.ocrBusy = true; showTool('ocr');
  try {
    if (!window.Tesseract) await new Promise((res, rej) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
    if (!PX.tess || PX.tessLang !== PX.ocrLang) {
      if (PX.tess) await PX.tess.terminate();
      aiStatus('第一次使用這個語言，正在下載文字辨識資料…', 0);
      PX.tess = await Tesseract.createWorker(PX.ocrLang.split('+'), 1, {
        logger: m => { if (m.status && typeof m.progress === 'number') aiStatus(/recogn/.test(m.status) ? '正在辨識文字…' : '正在準備文字辨識…', m.progress); }
      });
      PX.tessLang = PX.ocrLang;
    }
    // 小圖放大一點比較認得出來；太大的圖縮小，速度快很多
    const b = P.base, k = clamp(2000 / Math.max(b.width, b.height), 0.5, 2), c = mk(Math.round(b.width * k), Math.round(b.height * k));
    c.getContext('2d').drawImage(b, 0, 0, c.width, c.height);
    const r = await PX.tess.recognize(c);
    let t = (r.data && r.data.text) || '';
    // 中日文字之間多出來的空白拿掉
    t = t.replace(/([　-ヿ㐀-鿿가-힯＀-￯])[ \t]+(?=[　-ヿ㐀-鿿가-힯＀-￯])/g, '$1').replace(/\n{3,}/g, '\n\n').trim();
    PX.ocrText = t;
    toast(t ? '辨識完成，可以直接修改或複製' : '沒有找到文字');
  } catch (e) {
    toast('文字辨識無法啟動：下載不到辨識資料。請確認網路；在 Claude 頁面裡請改用獨立網址版本。', 6000);
  }
  aiStatus(null);
  PX.ocrBusy = false;
  if (P.tool === 'ocr') showTool('ocr');
}
PANELS.ocr = function (el) {
  el.append(h('h2', { text: '文字辨識' }));
  el.append(h('p', { text: '把照片裡的文字變成可以複製的文字，名片、文件、菜單、截圖都可以。' }));
  el.append(h('h3', { text: '照片裡的文字是' }));
  chips(el, OCR_LANGS, PX.ocrLang, v => { PX.ocrLang = v; });
  el.append(h('button', { class: 'btn primary wide', disabled: PX.ocrBusy, text: PX.ocrBusy ? '辨識中…' : PX.ocrText ? '重新辨識' : '辨識文字', onclick: runOcr }));
  if (PX.ocrText) {
    const ta = h('textarea', { id: 'ocrText', rows: 10 });
    ta.value = PX.ocrText;
    ta.addEventListener('input', () => { PX.ocrText = ta.value; });
    el.append(h('label', { class: 'field', for: 'ocrText' }, '辨識結果（可以修改）', ta));
    el.append(h('div', { class: 'btn-row two' },
      h('button', { class: 'btn', text: '複製全部', onclick: () => { const ok = () => toast('已複製'), no = () => { ta.select(); toast('請長按選取後複製'); }; try { navigator.clipboard.writeText(PX.ocrText).then(ok, no); } catch (e) { no(); } } }),
      h('button', { class: 'btn', text: '存成文字檔', onclick: () => saveFile('辨識文字.txt', new Blob([PX.ocrText], { type: 'text/plain' })) })));
  }
  el.append(h('p', { class: 'hint', text: '第一次使用要下載文字辨識資料（中文約 10MB）。照片只在你的裝置上處理。' }));
};

(function () {
  const at = (after, item) => PHOTO_TOOLS.splice(PHOTO_TOOLS.findIndex(t => t[0] === after) + 1, 0, item);
  at('idphoto', ['product', '商品圖']);
  at('product', ['ocr', '文字辨識']);
  Object.assign(TOOL_ICONS, {
    product: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>',
    ocr: '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M8 9h8M12 9v7"/>'
  });
})();

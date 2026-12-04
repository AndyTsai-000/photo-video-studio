// 轉檔：iPhone 的 HEIC 和各種圖片 → JPG／PNG／WebP，或全部合成一個 PDF
// 都在瀏覽器裡轉，照片不會上傳。HEIC 一般瀏覽器（Chrome、Edge）讀不了，用 heic-to（libheif）解碼
const CONV = { items: [], fmt: 'jpg', q: 92, size: 0, busy: false, zipUrl: null };
const CONV_FMTS = [['jpg', 'JPG'], ['png', 'PNG'], ['webp', 'WebP'], ['pdf', 'PDF（合成一份）']];
const CONV_SIZES = [[0, '原尺寸'], [4096, '長邊 4096'], [2048, '長邊 2048'], [1080, '長邊 1080']];
const HEIC_URL = 'https://cdn.jsdelivr.net/npm/heic-to@1.6.7/dist/csp/heic-to.js';
try { const s = JSON.parse(localStorage.getItem('convOpt') || '{}'); if (CONV_FMTS.some(f => f[0] === s.fmt)) CONV.fmt = s.fmt; if (s.q >= 50 && s.q <= 100) CONV.q = s.q; if (CONV_SIZES.some(z => z[0] === s.size)) CONV.size = s.size; } catch (e) { /* 略過 */ }
const convSaveOpt = () => { try { localStorage.setItem('convOpt', JSON.stringify({ fmt: CONV.fmt, q: CONV.q, size: CONV.size })); } catch (e) { /* 略過 */ } };

function isHeicFile(f) { return /\.(heic|heif)$/i.test(f.name || '') || /heic|heif/i.test(f.type || ''); }
function isImageFile(f) { return (f.type || '').startsWith('image/') || isHeicFile(f) || /\.(jpe?g|png|webp|gif|bmp|avif|svg|ico|tiff?)$/i.test(f.name || ''); }
let heicLibP = null;
function heicLib() {
  if (!heicLibP) heicLibP = import(HEIC_URL).catch(e => { heicLibP = null; throw e; });
  return heicLibP;
}
// HEIC 解碼成 ImageBitmap（Safari 本身讀得了，其他瀏覽器靠 libheif）
async function heicToBitmap(file) {
  const lib = await heicLib();
  return lib.heicTo({ blob: file, type: 'bitmap' });
}

// 讀成畫布：先試瀏覽器自己讀，讀不了而且是 HEIC 再用 libheif
async function convDecode(file, maxSide) {
  let src = null;
  try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { src = null; }
  if (!src && isHeicFile(file)) src = await heicToBitmap(file);
  if (!src) {
    src = await new Promise((res, rej) => {
      const img = new Image(), url = URL.createObjectURL(file);
      img.onload = () => { URL.revokeObjectURL(url); res(img); };
      img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('format')); };
      img.src = url;
    });
  }
  const w = src.width || src.naturalWidth, hh = src.height || src.naturalHeight;
  if (!w || !hh) throw new Error('format');
  const s = maxSide ? Math.min(1, maxSide / Math.max(w, hh)) : 1, c = mk(Math.round(w * s), Math.round(hh * s)), x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(src, 0, 0, c.width, c.height);
  if (src.close) src.close();
  return c;
}
const convBlob = (c, mime, q) => new Promise((res, rej) => c.toBlob(b => (b ? res(b) : rej(new Error('size'))), mime, q));
// JPG 沒有透明：透明的地方鋪白色（不鋪會變黑）
function convFlatten(c) {
  const o = mk(c.width, c.height), x = o.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, o.width, o.height); x.drawImage(c, 0, 0);
  return o;
}
const convBase = name => (name || '圖片').replace(/\.[^.]+$/, '') || '圖片';

// ── PDF：每張圖一頁 A4（橫的圖用橫向），圖片置中放滿、留一點邊 ──
async function convMakePdf(pages) {
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const add = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length; };
  const n = pages.length, objCount = 2 + n * 3;
  add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const obj = (id, body, stream) => {
    offs[id] = len;
    add(id + ' 0 obj\n' + body);
    if (stream) { add('\nstream\n'); add(stream); add('\nendstream'); }
    add('\nendobj\n');
  };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Count ' + n + ' /Kids [' + pages.map((_, i) => (3 + i * 3) + ' 0 R').join(' ') + '] >>');
  pages.forEach((p, i) => {
    const land = p.w > p.h, PW = land ? 841.89 : 595.28, PH = land ? 595.28 : 841.89, m = 18;
    const s = Math.min((PW - m * 2) / p.w, (PH - m * 2) / p.h), dw = p.w * s, dh = p.h * s, dx = (PW - dw) / 2, dy = (PH - dh) / 2;
    const pid = 3 + i * 3, cid = pid + 1, iid = pid + 2, cs = 'q ' + dw.toFixed(2) + ' 0 0 ' + dh.toFixed(2) + ' ' + dx.toFixed(2) + ' ' + dy.toFixed(2) + ' cm /Im0 Do Q';
    obj(pid, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PW + ' ' + PH + '] /Resources << /XObject << /Im0 ' + iid + ' 0 R >> >> /Contents ' + cid + ' 0 R >>');
    obj(cid, '<< /Length ' + cs.length + ' >>', enc.encode(cs));
    obj(iid, '<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + p.jpg.length + ' >>', p.jpg);
  });
  const xref = len;
  let x = 'xref\n0 ' + (objCount + 1) + '\n0000000000 65535 f \n';
  for (let i = 1; i <= objCount; i++) x += String(offs[i]).padStart(10, '0') + ' 00000 n \n';
  add(x + 'trailer\n<< /Size ' + (objCount + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Blob(parts, { type: 'application/pdf' });
}

// ── ZIP（不壓縮；圖片本來就壓縮過）：一次下載很多張用 ──
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
async function convMakeZip(files) {
  const enc = new TextEncoder(), parts = [], central = [], used = new Set();
  let off = 0;
  for (const f of files) {
    let name = f.name, k = 2;
    while (used.has(name)) name = f.name.replace(/(\.[^.]+)?$/, m => ' (' + (k++) + ')' + m);
    used.add(name);
    const data = new Uint8Array(await f.blob.arrayBuffer()), nm = enc.encode(name), crc = crc32(data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
    lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, nm.length, true);
    parts.push(lh.buffer, nm, data);
    const ch = new DataView(new ArrayBuffer(46));
    ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true);
    ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, nm.length, true); ch.setUint32(42, off, true);
    central.push(ch.buffer, nm);
    off += 30 + nm.length + data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.byteLength, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
}

function addConvFiles(files) {
  let skipped = 0;
  for (const f of files) {
    if (typeof isVideoConvFile === 'function' && isVideoConvFile(f)) { addVconvFile(f); continue; }
    if (!isImageFile(f)) { skipped++; continue; }
    CONV.items.push({ file: f, out: null, err: '', thumb: null });
  }
  if (skipped) toast('有 ' + skipped + ' 個檔案不是圖片或影片，已略過');
  convPanel();
  convThumbs();
}
// 縮圖：HEIC 也要先解碼才看得到
async function convThumbs() {
  for (const it of CONV.items) {
    if (it.thumb || it.thumbBusy) continue;
    it.thumbBusy = true;
    try { const c = convFlatten(await convDecode(it.file, 240)); it.thumb = c.toDataURL('image/jpeg', 0.8); }
    catch (e) { it.err = isHeicFile(it.file) ? '讀不了這個 HEIC（可能是網路連不到解碼程式）' : '瀏覽器讀不了這種格式'; }
    it.thumbBusy = false;
    if (MODE === 'conv') convPanel();
  }
}
async function runConvert() {
  if (CONV.busy || !CONV.items.length) return;
  CONV.busy = true; convPanel();
  const fmt = CONV.fmt, mime = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'image/jpeg' }[fmt], q = fmt === 'png' ? undefined : CONV.q / 100;
  const pages = [];
  let fail = 0;
  for (let i = 0; i < CONV.items.length; i++) {
    const it = CONV.items[i];
    aiStatus('正在轉檔 ' + (i + 1) + ' / ' + CONV.items.length + '…', i / CONV.items.length);
    it.out = null; it.err = '';
    try {
      let c = await convDecode(it.file, CONV.size || 0);
      if (fmt === 'jpg' || fmt === 'pdf') c = convFlatten(c);
      let b = await convBlob(c, mime, q);
      // 有些瀏覽器（舊 Safari）不會產生 WebP，會偷偷給 PNG：照實際格式命名
      const ext = b.type === 'image/jpeg' ? 'jpg' : b.type === 'image/webp' ? 'webp' : 'png';
      if (fmt === 'pdf') pages.push({ w: c.width, h: c.height, jpg: new Uint8Array(await b.arrayBuffer()) });
      else it.out = { name: convBase(it.file.name) + '.' + ext, blob: b };
      it.outSize = b.size; it.dim = c.width + '×' + c.height;
      c.width = c.height = 1;
      b = null;
    } catch (e) {
      fail++;
      it.err = e.message === 'size' ? '圖片太大，請選小一點的尺寸' : isHeicFile(it.file) ? '這個 HEIC 解不開' : '瀏覽器讀不了這種格式';
    }
    await new Promise(r => setTimeout(r, 0));
  }
  CONV.pdf = null;
  if (fmt === 'pdf' && pages.length) {
    aiStatus('正在合成 PDF…', 1);
    const name = (CONV.items.length === 1 ? convBase(CONV.items[0].file.name) : '圖片合輯') + '.pdf';
    CONV.pdf = { name, blob: await convMakePdf(pages) };
  }
  aiStatus(null);
  CONV.busy = false;
  convPanel();
  const done = fmt === 'pdf' ? (CONV.pdf ? 1 : 0) : CONV.items.filter(it => it.out).length;
  if (done) toast('轉好了' + (fail ? '，有 ' + fail + ' 張失敗' : '') + '，按下面的按鈕存檔', 4000);
  else toast('轉檔失敗：' + (CONV.items[0] && CONV.items[0].err || '未知原因'), 5000);
}
const convOuts = () => (CONV.fmt === 'pdf' ? (CONV.pdf ? [CONV.pdf] : []) : CONV.items.filter(it => it.out).map(it => it.out)).concat(typeof VCONV !== 'undefined' ? VCONV.items.filter(it => it.out).map(it => it.out) : []);
async function convSaveAll() {
  const outs = convOuts();
  if (!outs.length) return;
  if (outs.length === 1) { saveFile(outs[0].name, outs[0].blob); return; }
  // 手機：多張圖用系統分享選單一次存進相簿；電腦或不能分享時打包成 ZIP
  const files = outs.map(o => new File([o.blob], o.name, { type: o.blob.type }));
  let canShare = false;
  try { canShare = isTouchDevice() && !window.claude && !!(navigator.share && navigator.canShare && navigator.canShare({ files })); } catch (e) { canShare = false; }
  if (canShare) {
    try { await navigator.share({ files }); toast('完成'); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  aiStatus('正在打包…', 1);
  const zip = await convMakeZip(outs);
  aiStatus(null);
  saveFile('轉檔結果.zip', zip);
}
const fmtSize = b => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB');

function convPanel() {
  const el = $('#convInner');
  if (!el) return;
  el.replaceChildren();
  const card = (title, hint) => { const c = h('section', { class: 'auto-card' }, h('h2', { text: title }), hint ? h('p', { text: hint }) : null); el.append(c); return c; };
  el.append(h('h1', { text: '轉檔、壓縮' }), h('p', { class: 'home-lead', text: '圖片：iPhone 的 HEIC、PNG、WebP 轉成 JPG、PNG、WebP，或合成一個 PDF。影片：MOV 轉 MP4、壓縮成小檔方便傳 LINE、取出聲音存成 MP3。都在你的裝置上轉，不會上傳。' }));
  const nV = typeof VCONV !== 'undefined' ? VCONV.items.length : 0, busyAll = CONV.busy || (nV && VCONV.busy);

  let c = card('1　選檔案', CONV.items.length || nV ? '已加入' + (CONV.items.length ? ' ' + CONV.items.length + ' 張圖片' : '') + (nV ? ' ' + nV + ' 支影片' : '') + '。' : '可以一次選很多個，也可以直接拖進來。圖片支援 HEIC、JPG、PNG、WebP、GIF、BMP、AVIF、SVG；影片支援 MP4、MOV、M4V、WebM。');
  if (CONV.items.length) {
    c.append(h('div', { class: 'conv-list' }, CONV.items.map((it, i) => h('div', { class: 'conv-row' },
      it.thumb ? h('img', { src: it.thumb, alt: '' }) : h('span', { class: 'conv-ph', text: it.err ? '!' : '…' }),
      h('div', { class: 'conv-meta' },
        h('strong', { text: it.file.name }),
        h('span', { class: it.err ? 'warn' : '', text: it.err || (fmtSize(it.file.size) + (it.out ? '　→　' + it.out.name.split('.').pop().toUpperCase() + ' ' + fmtSize(it.outSize) + '・' + it.dim : CONV.fmt === 'pdf' && CONV.pdf && it.dim ? '　→　PDF 第 ' + (CONV.items.filter(x => x.dim && !x.err).indexOf(it) + 1) + ' 頁' : '')) })),
      it.out && CONV.items.filter(x => x.out).length > 1 ? h('button', { class: 'btn', text: '下載', onclick: () => saveFile(it.out.name, it.out.blob) }) : null,
      h('button', { class: 'btn conv-x', 'aria-label': '移除 ' + it.file.name, text: '×', disabled: CONV.busy, onclick: () => { CONV.items.splice(i, 1); CONV.pdf = null; convPanel(); } })))));
  }
  if (nV) vconvRows(c);
  const pick = h('input', { type: 'file', accept: 'image/*,video/*,.heic,.heif,.mov,.m4v', multiple: true, hidden: true });
  const has = CONV.items.length || nV;
  c.append(pick, h('div', { class: 'btn-row' },
    h('button', { class: 'btn ' + (has ? '' : 'primary ') + 'wide', text: has ? '再加入檔案' : '選擇圖片或影片', disabled: busyAll, onclick: async () => addConvFiles(await pickFiles(pick)) }),
    has ? h('button', { class: 'btn wide', text: '全部清掉', disabled: busyAll, onclick: () => { CONV.items = []; CONV.pdf = null; if (nV) VCONV.items = []; convPanel(); } }) : null));

  if (nV) vconvCard(card);
  if (!CONV.items.length && nV) { convStartCard(card); return; }
  c = card((nV ? '3' : '2') + '　圖片轉成什麼格式？');
  chips(c, CONV_FMTS, CONV.fmt, v => { CONV.fmt = v; convSaveOpt(); convClearOut(); convPanel(); });
  c.append(h('p', { class: 'hint', text: {
    jpg: 'JPG 最通用，檔案小，LINE、臉書、Word 都能用。透明的地方會變白色。',
    png: 'PNG 不失真、保留透明，但檔案比較大。',
    webp: 'WebP 檔案最小、畫質好，適合放網站；有些舊軟體開不了。',
    pdf: '每張圖一頁 A4（橫的圖自動用橫向），照上面的順序合成一份 PDF。'
  }[CONV.fmt] }));
  if (CONV.fmt !== 'png') slider(c, { label: '畫質', min: 50, max: 100, step: 1, value: CONV.q, def: 92, fmt: v => v + '%', onInput: v => { CONV.q = v; }, onEnd: () => { convSaveOpt(); convClearOut(true); } });
  c.append(h('h3', { text: '尺寸' }));
  chips(c, CONV_SIZES, CONV.size, v => { CONV.size = v; convSaveOpt(); convClearOut(); convPanel(); });

  convStartCard(card);
}
function convStartCard(card) {
  const nV = typeof VCONV !== 'undefined' ? VCONV.items.length : 0, busyAll = CONV.busy || (nV && VCONV.busy);
  const c = card((nV && CONV.items.length ? '4' : '3') + '　轉檔');
  const outs = convOuts();
  c.append(h('button', { class: 'btn primary wide big', text: busyAll ? '轉檔中…' : '開始轉檔', disabled: busyAll || !(CONV.items.length || nV), onclick: async () => { if (CONV.items.length) await runConvert(); if (nV) await runVconv(); } }));
  if (outs.length) c.append(h('button', {
    class: 'btn wide big', text: outs.length === 1 ? '下載 ' + outs[0].name : isTouchDevice() && !window.claude ? '全部存到相簿／分享（' + outs.length + ' 個）' : '全部下載（ZIP，' + outs.length + ' 個檔案）', onclick: convSaveAll
  }));
  if (outs.length > 1 && isTouchDevice() && !window.claude) c.append(h('p', { class: 'hint', text: 'iPhone 按下後選「儲存 ' + outs.length + ' 張影像」就會進相簿。' }));
}
// 換了格式或尺寸，舊的結果就不算數了
function convClearOut(quiet) {
  const had = CONV.items.some(it => it.out) || CONV.pdf;
  CONV.items.forEach(it => { it.out = null; it.dim = null; });
  CONV.pdf = null;
  if (had && quiet) convPanel();
}

// 其他模式（修圖、拼圖、剪輯…）收到 HEIC：先轉成高畫質 JPG 再交給它們，縮圖、影片、拼圖才都看得到
// 瀏覽器本身讀得了（Safari）就不轉；轉檔頁面要保留原檔，也不轉
async function heicToJpegFiles(files) {
  if (typeof MODE !== 'undefined' && MODE === 'conv') return files;
  const heics = files.filter(isHeicFile);
  if (!heics.length) return files;
  const out = [];
  let n = 0, fail = 0;
  for (const f of files) {
    if (!isHeicFile(f)) { out.push(f); continue; }
    let native = false;
    try { const b = await createImageBitmap(f); b.close(); native = true; } catch (e) { native = false; }
    if (native) { out.push(f.type ? f : new File([f], f.name, { type: 'image/heic', lastModified: f.lastModified })); continue; }
    aiStatus('正在讀取 iPhone 的 HEIC 照片 ' + (++n) + ' / ' + heics.length + '…', n / heics.length);
    try {
      const c = convFlatten(await convDecode(f, 0)), b = await convBlob(c, 'image/jpeg', 0.95);
      out.push(new File([b], convBase(f.name) + '.jpg', { type: 'image/jpeg', lastModified: f.lastModified }));
    } catch (e) { fail++; }
  }
  aiStatus(null);
  if (fail) toast('有 ' + fail + ' 張 HEIC 照片讀不了（可能是網路連不到解碼程式）', 5000);
  return out;
}

// 作品互傳（v81）：電腦做到一半，用手機掃 QR Code（或輸入 6 位數代碼）就能接著做，反過來也可以。
// 做法：把草稿（draft.js 存在這台裝置的作品）打包成一個檔案，透過 WebRTC 兩台裝置直接傳，不經過我們的伺服器。
// 連線配對用 PeerJS 的免費配對服務；連不上時可以改用「存成專案檔」，用 LINE、雲端硬碟傳過去再開啟。
const XF = { peer: null, conn: null, cancel: false };
const PEER_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const QR_URL = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
const XF_MAGIC = 'YKP1', XF_CHUNK = 64 * 1024;
const XF_NAMES = { photo: '修圖', collage: '拼圖', video: '剪輯' };

// ── 打包／解開 ──
// 草稿裡的 ArrayBuffer、TypedArray（防手震、追蹤的分析結果）放到檔案後面，JSON 裡只留編號
function xfEncode(v, bins) {
  if (v == null || typeof v !== 'object') return v;
  if (v instanceof Date) return { __date: v.getTime() };
  if (v instanceof ArrayBuffer) { bins.push(v); return { __bin: bins.length - 1, t: 'ArrayBuffer' }; }
  if (ArrayBuffer.isView(v)) { bins.push(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)); return { __bin: bins.length - 1, t: v.constructor.name }; }
  if (Array.isArray(v)) return v.map(x => xfEncode(x, bins));
  const o = {};
  for (const k of Object.keys(v)) o[k] = xfEncode(v[k], bins);
  return o;
}
function xfDecode(v, bins) {
  if (v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map(x => xfDecode(x, bins));
  if (v.__date != null) return new Date(v.__date);
  if (v.__bin != null) { const b = bins[v.__bin], C = window[v.t]; return v.t === 'ArrayBuffer' || typeof C !== 'function' ? b : new C(b); }
  const o = {};
  for (const k of Object.keys(v)) o[k] = xfDecode(v[k], bins);
  return o;
}
async function xfPack(mode) {
  for (let i = 0; i < 100 && DR.busy; i++) await new Promise(r => setTimeout(r, 100));
  DR.sig[mode] = '';   // 一定重新存一次，拿到最新的狀態
  await drSave(mode, true);
  const d = await drGet('draft:' + mode);
  if (!d) throw new Error('nowork');
  const bins = [], head = { app: 'yingke', v: 1, mode, meta: xfEncode(d, bins), blobs: [], bins: [] }, parts = [];
  for (const k of d.refs || []) {
    const b = await drGet('blob:' + k);
    if (b) { head.blobs.push({ k, type: b.type, size: b.size }); parts.push(b); }
  }
  for (const b of bins) { head.bins.push(b.byteLength); parts.push(b); }
  const hb = new TextEncoder().encode(JSON.stringify(head)), len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, hb.length, true);
  return new Blob([XF_MAGIC, len, hb, ...parts], { type: 'application/octet-stream' });
}
async function xfReadHead(blob) {
  const pre = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
  if (String.fromCharCode(...pre.slice(0, 4)) !== XF_MAGIC) throw new Error('notproj');
  const hl = new DataView(pre.buffer).getUint32(4, true);
  const head = JSON.parse(await blob.slice(8, 8 + hl).text());
  if (head.app !== 'yingke' || !XF_NAMES[head.mode]) throw new Error('notproj');
  return { head, off: 8 + hl };
}
// 收到的專案：寫進這台裝置的草稿，再打開
async function xfImport(blob) {
  const { head, off } = await xfReadHead(blob);
  const ok = await xfConfirmReplace(head.mode);
  if (!ok) return false;
  aiStatus('正在打開收到的' + XF_NAMES[head.mode] + '…', 0.9);
  let p = off;
  for (const b of head.blobs) { await drPut('blob:' + b.k, blob.slice(p, p + b.size, b.type)); p += b.size; }
  const bins = [];
  for (const n of head.bins) { bins.push(await blob.slice(p, p + n).arrayBuffer()); p += n; }
  const meta = xfDecode(head.meta, bins);
  meta.time = Date.now();
  await drPut('draft:' + head.mode, meta);
  aiStatus(null);
  DR.live[head.mode] = false; DR.sig[head.mode] = '';
  DR.meta[head.mode] = { time: meta.time, info: meta.info, thumb: meta.thumb };
  await drRestore(head.mode);
  return true;
}
function xfConfirmReplace(mode) {
  if (!hasWork(mode) && !DR.meta[mode]) return Promise.resolve(true);
  return new Promise(res => {
    const card = $('#dlgCard'), go = ok => { $('#dlg').hidden = true; res(ok); };
    card.style.maxWidth = '';
    card.replaceChildren(h('h2', { text: '收到一份' + XF_NAMES[mode] + '作品' }),
      h('p', { text: '這台裝置上原本的' + XF_NAMES[mode] + '（或草稿）會被取代。還沒匯出的話，可以先按「取消」去匯出。' }),
      h('div', { class: 'actions' }, h('button', { class: 'btn', text: '取消', onclick: () => go(false) }), h('button', { class: 'btn primary', text: '打開收到的作品', onclick: () => go(true) })));
    $('#dlg').hidden = false;
  });
}
const xfSize = n => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(n > 1e8 ? 0 : 1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
const xfOnline = () => /github\.io$|^localhost$|^127\.0\.0\.1$/.test(location.hostname);

// ── 傳送 ──
function xfDialog(title, ...body) {
  const card = $('#dlgCard');
  card.style.maxWidth = '';
  card.replaceChildren(h('h2', { text: title }), ...body);
  $('#dlg').hidden = false;
  return card;
}
function xfClose() {
  XF.cancel = true;
  try { if (XF.conn) XF.conn.close(); } catch (e) { /* 略過 */ }
  try { if (XF.peer) XF.peer.destroy(); } catch (e) { /* 略過 */ }
  XF.conn = XF.peer = null;
  $('#dlg').hidden = true;
}
async function xfSaveFile(blob, mode) {
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  const name = '映刻' + XF_NAMES[mode] + '_' + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + '_' + pad(d.getHours()) + pad(d.getMinutes()) + '.yingke';
  // 手機：直接叫出分享選單，可以用 LINE、AirDrop 傳出去
  const file = new File([blob], name, { type: 'application/octet-stream' });
  if (isTouchDevice() && !(window.claude && window.claude.use) && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
  }
  await saveFile(name, blob);
}
async function xfSend() {
  const mode = MODE;
  if (!XF_NAMES[mode]) { toast('修圖、拼圖、手動剪輯的作品才能傳'); return; }
  if (!hasWork(mode)) { toast('目前沒有作品可以傳'); return; }
  if (DR.broken) { toast('這個瀏覽器不能存作品，沒辦法傳送'); return; }
  if (mode === 'video') pause();
  XF.cancel = false;
  xfDialog('傳到另一台裝置', h('p', { text: '正在整理作品…' }));
  let blob;
  try { blob = await xfPack(mode); } catch (e) { xfDialog('傳不了', h('p', { text: e && /quota/i.test(e.name + e.message) ? '裝置的儲存空間不夠，作品沒辦法打包。' : '作品打包失敗，請再試一次。' }), h('div', { class: 'actions' }, h('button', { class: 'btn primary', text: '關閉', onclick: xfClose }))); return; }
  if (XF.cancel) return;
  const fileBtn = h('button', { class: 'btn', text: '改成存成專案檔', onclick: () => { xfClose(); xfSaveFile(blob, mode); } });
  if (!xfOnline() || !window.RTCPeerConnection) {
    xfDialog('存成專案檔', h('p', { text: '這裡不能直接連線傳送。可以把作品存成一個專案檔（' + xfSize(blob.size) + '），用 LINE、AirDrop 或雲端硬碟傳到另一台，在那台的首頁按「開啟專案檔」。' }),
      h('div', { class: 'actions' }, h('button', { class: 'btn', text: '取消', onclick: xfClose }), h('button', { class: 'btn primary', text: '存成專案檔', onclick: () => { xfClose(); xfSaveFile(blob, mode); } })));
    return;
  }
  const status = h('p', { class: 'xf-status', text: '正在建立連線…' }), qrBox = h('div', { class: 'xf-qr' }), codeEl = h('div', { class: 'xf-code' });
  xfDialog('傳到另一台裝置', h('p', { text: '用另一台的相機掃這個 QR Code，或在那台的首頁按「接收作品」輸入代碼。作品 ' + xfSize(blob.size) + '。' }), qrBox, codeEl, status,
    h('div', { class: 'actions' }, fileBtn, h('button', { class: 'btn primary', text: '完成', onclick: xfClose })));
  try { await Promise.all([loadScriptOnce(PEER_URL), loadScriptOnce(QR_URL)]); } catch (e) { status.textContent = '下載不到連線程式，請確認網路，或改成存成專案檔。'; return; }
  if (XF.cancel) return;
  const start = tries => {
    const code = String(100000 + Math.floor(Math.random() * 900000));
    const peer = new Peer('yingke-' + code, { debug: 0 });
    XF.peer = peer;
    peer.on('open', () => {
      const url = location.origin + location.pathname + '?get=' + code;
      try { const qr = qrcode(0, 'M'); qr.addData(url); qr.make(); qrBox.innerHTML = qr.createSvgTag({ cellSize: 5, margin: 2, scalable: true }); } catch (e) { qrBox.textContent = ''; }
      codeEl.textContent = code.slice(0, 3) + ' ' + code.slice(3);
      status.textContent = '等待另一台連線…（這個畫面請先不要關）';
    });
    peer.on('connection', conn => {
      XF.conn = conn;
      conn.on('open', () => xfPush(conn, blob, mode, status));
      conn.on('data', d => { if (typeof d === 'string' && d.includes('"ok"')) { status.textContent = '傳送完成！另一台已經打開作品了。'; } });
    });
    peer.on('error', e => {
      if (XF.cancel) return;
      if (e.type === 'unavailable-id' && tries < 3) { peer.destroy(); start(tries + 1); return; }
      status.textContent = '連線服務暫時連不上（' + (e.type || '錯誤') + '）。請改成存成專案檔。';
    });
  };
  start(0);
}
async function xfPush(conn, blob, mode, status) {
  try {
    conn.send(JSON.stringify({ t: 'hdr', size: blob.size, mode }));
    const t0 = performance.now();
    for (let off = 0; off < blob.size; off += XF_CHUNK) {
      if (XF.cancel || !conn.open) return;
      const ab = await blob.slice(off, off + XF_CHUNK).arrayBuffer();
      const dc = conn.dataChannel;
      while (dc && dc.bufferedAmount > 4 * 1024 * 1024) { await new Promise(r => setTimeout(r, 15)); if (!conn.open) return; }
      conn.send(ab);
      if ((off / XF_CHUNK) % 16 === 0) {
        const p = off / blob.size, left = p > 0.03 ? (performance.now() - t0) / p * (1 - p) / 1000 : 0;
        status.textContent = '傳送中… ' + Math.round(p * 100) + '%' + (left > 5 ? '（約剩 ' + Math.ceil(left) + ' 秒）' : '');
      }
    }
    conn.send(JSON.stringify({ t: 'end' }));
    status.textContent = '已送出，等另一台打開…';
  } catch (e) { status.textContent = '傳送中斷了，請再試一次，或改成存成專案檔。'; }
}

// ── 接收 ──
function xfAskCode() {
  const inp = h('input', { type: 'text', inputmode: 'numeric', maxlength: 7, placeholder: '6 位數代碼', class: 'xf-input', autocomplete: 'off' });
  const go = () => { const c = inp.value.replace(/\D/g, ''); if (c.length !== 6) { toast('請輸入另一台畫面上的 6 位數代碼'); return; } xfReceive(c); };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  xfDialog('接收作品', h('p', { text: '在另一台的修圖、拼圖或剪輯畫面按「匯出」→「傳到另一台裝置」，用這台的相機掃 QR Code；或輸入畫面上的代碼。' }), inp,
    h('div', { class: 'actions' }, h('button', { class: 'btn', text: '開啟專案檔', onclick: () => { xfClose(); xfOpenFile(); } }), h('button', { class: 'btn primary', text: '接收', onclick: go })));
  setTimeout(() => inp.focus(), 50);
}
async function xfReceive(code) {
  XF.cancel = false;
  const status = h('p', { class: 'xf-status', text: '正在連線…' }), bar = h('div', { class: 'xf-bar' }, h('i'));
  xfDialog('接收作品', h('p', { text: '代碼 ' + code.slice(0, 3) + ' ' + code.slice(3) }), bar, status,
    h('div', { class: 'actions' }, h('button', { class: 'btn', text: '取消', onclick: () => { xfClose(); xfClearUrl(); } })));
  if (!xfOnline() || !window.RTCPeerConnection) { status.textContent = '這裡不能直接連線接收，請請對方存成專案檔傳給你，再按「開啟專案檔」。'; return; }
  try { await loadScriptOnce(PEER_URL); } catch (e) { status.textContent = '下載不到連線程式，請確認網路。'; return; }
  const peer = new Peer({ debug: 0 });
  XF.peer = peer;
  let total = 0, got = 0, parts = [], mode = '', timer = setTimeout(() => { if (!total && !XF.cancel) status.textContent = '連不上另一台。請確認代碼正確、另一台的傳送畫面還開著；也可以請對方改成存成專案檔。'; }, 20000);
  peer.on('error', e => { if (!XF.cancel) status.textContent = e.type === 'peer-unavailable' ? '找不到這個代碼。請確認另一台的傳送畫面還開著，代碼有沒有打錯。' : '連線失敗（' + (e.type || '錯誤') + '），可以請對方改成存成專案檔。'; });
  peer.on('open', () => {
    const conn = peer.connect('yingke-' + code, { reliable: true, serialization: 'raw' });
    XF.conn = conn;
    conn.on('open', () => { status.textContent = '已連線，等待傳送…'; });
    conn.on('data', async d => {
      if (typeof d === 'string') {
        let m = null;
        try { m = JSON.parse(d); } catch (e) { return; }
        if (m.t === 'hdr') { total = m.size; mode = m.mode; got = 0; parts = []; clearTimeout(timer); status.textContent = '正在接收' + (XF_NAMES[mode] || '') + '作品（' + xfSize(total) + '）…'; }
        else if (m.t === 'end') {
          const blob = new Blob(parts, { type: 'application/octet-stream' });
          parts = [];
          if (blob.size !== total) { status.textContent = '資料不完整，請再傳一次。'; return; }
          status.textContent = '收到了，正在打開…';
          try { conn.send(JSON.stringify({ t: 'ok' })); } catch (e) { /* 略過 */ }
          setTimeout(async () => {
            xfClose(); xfClearUrl();
            try { if (!(await xfImport(blob))) toast('已取消，收到的作品沒有打開'); } catch (e) { aiStatus(null); toast('收到的作品打不開，請再傳一次', 5000); }
          }, 300);
        }
        return;
      }
      const ab = d instanceof ArrayBuffer ? d : d && d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : null;
      if (!ab) return;
      parts.push(ab); got += ab.byteLength;
      if (total) { bar.firstChild.style.width = (got / total * 100).toFixed(1) + '%'; if (parts.length % 16 === 0) status.textContent = '正在接收… ' + Math.round(got / total * 100) + '%'; }
    });
    conn.on('close', () => { if (total && got < total && !XF.cancel) status.textContent = '連線中斷了，請再傳一次。'; });
  });
}
function xfClearUrl() { if (/[?&]get=/.test(location.search)) history.replaceState(null, '', location.pathname); }
async function xfOpenFile() {
  const inp = h('input', { type: 'file', accept: '.yingke,application/octet-stream' });
  inp.style.display = 'none';
  document.body.append(inp);
  const f = await new Promise(r => { inp.onchange = () => r(inp.files[0] || null); inp.click(); });
  inp.remove();
  if (!f) return;
  try { if (!(await xfImport(f))) toast('已取消'); }
  catch (e) { aiStatus(null); toast(e.message === 'notproj' ? '這不是映刻的專案檔' : '專案檔打不開，可能檔案不完整', 5000); }
}

// ── 入口：匯出視窗多「傳到另一台裝置」；首頁多「接收作品」「開啟專案檔」 ──
const _openExport81 = openExportDialog;
openExportDialog = function () {
  const r = _openExport81.apply(this, arguments);
  const card = $('#dlgCard');
  if (!$('#dlg').hidden && XF_NAMES[MODE] && !$('#xfSendBtn') && window.indexedDB) {
    card.append(h('button', { id: 'xfSendBtn', class: 'btn ghost wide xf-send', text: '📱 傳到另一台裝置接著做', onclick: () => { closeExportDialog(); xfSend(); } }));
  }
  return r;
};
const _drHome81 = drRenderHome;
drRenderHome = function () {
  const r = _drHome81.apply(this, arguments);
  const quick = $('#quickGrid');
  if (quick && !$('#xferHome') && window.indexedDB) {
    const row = h('div', { id: 'xferHome', class: 'xf-home' },
      h('button', { class: 'btn ghost', text: '📲 接收另一台傳來的作品', onclick: xfAskCode }),
      h('button', { class: 'btn ghost', text: '開啟專案檔', onclick: xfOpenFile }));
    quick.previousElementSibling.before(row);
  }
  return r;
};
if (window.indexedDB) drRenderHome();
// 用相機掃 QR Code 打開的網址：?get=代碼
(function () {
  const m = /[?&]get=(\d{6})/.exec(location.search);
  if (m && window.indexedDB) setTimeout(() => xfReceive(m[1]), 400);
})();

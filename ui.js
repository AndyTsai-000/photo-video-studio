// 首頁的「快速開始」：常用和新功能一鍵直達
const QUICK = [
  ['conv', 'conv', '圖片轉檔', '<path d="M14 3H7a2 2 0 0 0-2 2v6M14 3l5 5v11a2 2 0 0 1-2 2h-5"/><path d="M14 3v5h5"/><path d="M3 17h7M7.5 14.5L10 17l-2.5 2.5"/>'],
  ['photo', 'cutout', '一鍵去背', '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><circle cx="12" cy="10" r="2.6"/><path d="M7.6 17.2c.7-2.3 2.2-3.5 4.4-3.5s3.7 1.2 4.4 3.5"/>'],
  ['photo', 'product', '商品圖', '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>'],
  ['photo', 'idphoto', '證件照', '<rect x="4.5" y="3" width="15" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M7.5 18c.8-2.4 2.4-3.6 4.5-3.6s3.7 1.2 4.5 3.6"/>'],
  ['photo', 'restore', '老照片修復', '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5v3.5h3.5"/><path d="M12 8.5v4l2.6 1.6"/>'],
  ['photo', 'remove', '清除路人', '<path d="M7 20h10M6.5 14.5l6-6 4 4-6 6H6.5z"/><path d="M12.5 8.5l2-2a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2l-2 2"/>'],
  ['photo', 'ocr', '文字辨識', '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M8 9h8M12 9v7"/>'],
  ['video', 'narrate', '口播', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>'],
  ['video', 'cut', '剪掉停頓', '<circle cx="6" cy="6.5" r="2.5"/><circle cx="6" cy="17.5" r="2.5"/><path d="M8.2 7.7L20 16M8.2 16.3L20 8"/>'],
  ['video', 'reframe', '智慧直式裁切', '<rect x="7.5" y="3" width="9" height="18" rx="2"/><path d="M3 8v8M21 8v8"/><circle cx="12" cy="10" r="2"/>'],
  ['video', 'sep', '人聲分離', '<path d="M4 12h2l2-5 3 10 3-12 3 9 2-2h1"/>'],
  ['video', 'dn', '人聲降噪', '<path d="M3 12h3l3-7v14l-3-7"/><path d="M14 9.5a3.5 3.5 0 0 1 0 5M17 7a7 7 0 0 1 0 10"/>'],
  ['video', 'over', '畫中畫綠幕', '<rect x="3" y="4.5" width="18" height="15" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1.2"/>']
];
function quickVideoAction(k) {
  const vids = V.clips.filter(c => c.kind === 'video');
  const needVideo = () => { if (!vids.length) { toast('這個功能要用影片，請再加入一支有聲音的影片'); return true; } return false; };
  if (k === 'narrate') openNarrateDialog();
  else if (k === 'cut') { if (!needVideo()) cutPausesUI(vids, V.gapLen || 0.7); }
  else if (k === 'reframe') { V.aspect = '9:16'; setVideoSize(); smartReframe(V.clips.slice()); }
  else if (k === 'over') addOverlayFile();
  else if (k === 'sep' || k === 'dn') {
    if (needVideo()) return;
    const c = vids[0];
    V.sel = c.id; V.selText = V.selVoice = V.selOver = null;
    GROUP_OPEN['clip.afx'] = true;
    setPanelOff('video', false);
    rebuildTL();
    if (k === 'dn') setClipAfx(c, { dn: true });
    else { vPanel(); toast('在右邊「聲音處理」選「只留人聲」或「去掉人聲」', 5000); }
  }
}
function runQuick(mode, k) {
  if (mode === 'conv') { setMode('conv'); return; }
  if (mode === 'photo') {
    setMode('photo');
    P.tool = k;
    setPanelOff('photo', false);
    if (P.base) showTool(k); else openForMode();
    return;
  }
  setMode('video');
  if (V.clips.length) { quickVideoAction(k); return; }
  V.onAdded = () => quickVideoAction(k);
  toast(k === 'over' ? '先加入主要的影片' : '先選要處理的影片', 3000);
  openForMode();
}
{ const b = $('#homeCmd'); if (b) b.addEventListener('click', () => runQuick('photo', 'aicmd')); }
(function buildQuick() {
  const box = $('#quickGrid');
  if (!box) return;
  for (const [mode, k, label, icon] of QUICK) {
    const b = h('button', { class: 'quick-tile', 'data-quick': mode + ':' + k, onclick: () => runQuick(mode, k) });
    b.innerHTML = '<span class="qi"><svg viewBox="0 0 24 24" aria-hidden="true">' + icon + '</svg></span>';
    b.append(h('span', { class: 'ql', text: label }));
    box.append(b);
  }
})();

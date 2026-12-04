// 首頁的「快速開始」：常用和新功能一鍵直達
const QUICK = [
  ['conv', 'conv', '轉檔、壓縮', '<path d="M14 3H7a2 2 0 0 0-2 2v6M14 3l5 5v11a2 2 0 0 1-2 2h-5"/><path d="M14 3v5h5"/><path d="M3 17h7M7.5 14.5L10 17l-2.5 2.5"/>'],
  ['photo', 'cutout', '一鍵去背', '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><circle cx="12" cy="10" r="2.6"/><path d="M7.6 17.2c.7-2.3 2.2-3.5 4.4-3.5s3.7 1.2 4.4 3.5"/>'],
  ['photo', 'product', '商品圖', '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M4 7.5l8 4.5 8-4.5M12 12v9"/>'],
  ['photo', 'idphoto', '證件照', '<rect x="4.5" y="3" width="15" height="18" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M7.5 18c.8-2.4 2.4-3.6 4.5-3.6s3.7 1.2 4.5 3.6"/>'],
  ['photo', 'restore', '老照片修復', '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4.5v3.5h3.5"/><path d="M12 8.5v4l2.6 1.6"/>'],
  ['photo', 'anime', '照片變動漫', '<path d="M5 19c1.5-5 4.5-8 7-8s5.5 3 7 8"/><path d="M8.5 9.5l-2-5 4 2.5M15.5 9.5l2-5-4 2.5"/><circle cx="10" cy="14.5" r=".9"/><circle cx="14" cy="14.5" r=".9"/>'],
  ['photo', 'remove', '清除路人', '<path d="M7 20h10M6.5 14.5l6-6 4 4-6 6H6.5z"/><path d="M12.5 8.5l2-2a1.4 1.4 0 0 1 2 0l2 2a1.4 1.4 0 0 1 0 2l-2 2"/>'],
  ['photo', 'tpl', '貼文模板', '<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="M3.5 13.5h17M8 17h8"/><circle cx="9" cy="8.5" r="1.6"/>'],
  ['photo', 'batchcut', '批次去背', '<rect x="3" y="7" width="11" height="13" rx="2"/><path d="M7 4h11a2 2 0 0 1 2 2v11"/><circle cx="8.5" cy="12" r="2"/><path d="M5.5 18c.6-1.8 1.6-2.6 3-2.6s2.4.8 3 2.6"/>'],
  ['photo', 'acne', '去痘美牙', '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 14.5c1 1.2 2.2 1.8 3.5 1.8s2.5-.6 3.5-1.8"/><path d="M15.5 8l2-2M17.5 8l-2-2"/>'],
  ['photo', 'ocr', '文字辨識', '<path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4"/><path d="M8 9h8M12 9v7"/>'],
  ['video', 'narrate', '口播', '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>'],
  ['video', 'cut', '剪掉停頓', '<circle cx="6" cy="6.5" r="2.5"/><circle cx="6" cy="17.5" r="2.5"/><path d="M8.2 7.7L20 16M8.2 16.3L20 8"/>'],
  ['video', 'reframe', '智慧直式裁切', '<rect x="7.5" y="3" width="9" height="18" rx="2"/><path d="M3 8v8M21 8v8"/><circle cx="12" cy="10" r="2"/>'],
  ['video', 'blur', '影片自動打碼', '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 9.3h16M4 14.6h16M9.3 4v16M14.6 4v16"/>'],
  ['video', 'stab', '影片防手震', '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M3 9V5a2 2 0 0 1 2-2h4M21 15v4a2 2 0 0 1-2 2h-4"/><circle cx="12" cy="12" r="2"/>'],
  ['video', 'slow', 'AI 慢動作', '<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l2.5 1.5M9.5 2.5h5"/>'],
  ['video', 'boom', '來回播放', '<path d="M4 9h12a4 4 0 0 1 0 8H9"/><path d="M7.5 5.5L4 9l3.5 3.5"/>'],
  ['video', 'dub', '翻譯配音', '<path d="M4 5h8M8 3v2M5.5 5c.6 3 2.6 5 5 6M10.5 5c-.6 3-2.6 5-5 6"/><path d="M13 21l4-10 4 10M14.5 17.5h5"/>'],
  ['video', 'dewm', '影片去浮水印', '<rect x="3" y="5" width="18" height="14" rx="2"/><rect x="13" y="12.5" width="5.5" height="4" rx="1" stroke-dasharray="2 1.6"/><path d="M6 9l2 2 4-4"/>'],
  ['video', 'hq', '畫質提升 60 格', '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 15V9l2.5 3L12 9v6M15 9h2.5a1.5 1.5 0 0 1 0 3H15v3"/>'],
  ['video', 'rec', '錄影錄螢幕', '<rect x="3" y="5" width="13" height="12" rx="2"/><path d="M16 9.5l5-3v10l-5-3"/><circle cx="9.5" cy="11" r="1.6" fill="currentColor"/>'],
  ['video', 'sep', '人聲分離', '<path d="M4 12h2l2-5 3 10 3-12 3 9 2-2h1"/>'],
  ['video', 'dn', '人聲降噪', '<path d="M3 12h3l3-7v14l-3-7"/><path d="M14 9.5a3.5 3.5 0 0 1 0 5M17 7a7 7 0 0 1 0 10"/>'],
];
function quickVideoAction(k) {
  const vids = V.clips.filter(c => c.kind === 'video');
  const needVideo = () => { if (!vids.length) { toast('這個功能要用影片，請再加入一支有聲音的影片'); return true; } return false; };
  if (typeof paidQuick === 'function' && ['dub', 'dewm', 'hq'].includes(k)) { paidQuick(k, vids); return; }
  if (k === 'narrate') openNarrateDialog();
  else if (k === 'cut') { if (!needVideo()) cutPausesUI(vids, V.gapLen || 0.7); }
  else if (k === 'reframe') { V.aspect = '9:16'; setVideoSize(); smartReframe(V.clips.slice()); }
  else if (k === 'over') addOverlayFile();
  else if (k === 'blur') {
    if (needVideo()) return;
    (async () => { for (const c of vids.filter((c, i, a) => a.findIndex(x => x.el === c.el) === i)) { await blurFaces(c); if (VP.cancel) break; } })();
  }
  else if (k === 'stab') { if (!needVideo()) stabilizeClips(vids, 'mid'); }
  else if (k === 'slow' || k === 'boom') {
    if (needVideo()) return;
    const c = vids[0], len = c.out - c.in;
    V.sel = c.id; V.selText = V.selVoice = V.selOver = null;
    GROUP_OPEN[k === 'slow' ? 'clip.trim' : 'clip.smart'] = true;
    setPanelOff('video', false);
    rebuildTL(); vPanel();
    if (k === 'boom') { if (len <= 30) reverseClip(c, 'boom'); else toast('影片太長了：先把片段修剪到 30 秒以內，再按右邊的「來回播放」', 6000); }
    else if (len <= (isTouchDevice() ? 6 : 12)) slowmoClip(c, 2);
    else toast('AI 慢動作一次最多 ' + (isTouchDevice() ? 6 : 12) + ' 秒：先在右邊把片段修剪短一點，再選「2 倍」或「4 倍慢動作」', 6500);
  }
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
  if (k === 'rec') { setMode('video'); openRecorder(); return; }
  if (k === 'batchcut') { batchCutoutDialog(); return; }
  if (k === 'acne') { k = 'beauty'; GROUP_OPEN['beauty.blem'] = true; }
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

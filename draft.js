// 作品自動存檔（草稿）：修圖、拼圖、手動剪輯邊做邊存到這台裝置的瀏覽器裡（IndexedDB），
// 重新整理、手機把網頁關掉、不小心關分頁，下次打開首頁都可以「繼續上次的作品」。檔案不會上傳。
const DR = { db: null, keys: new WeakMap(), saved: new Set(), seq: 0, sig: {}, busy: false, broken: false, live: {}, alt: new WeakMap(), meta: {} };
const DR_MODES = [['video', '手動剪輯'], ['photo', '修圖'], ['collage', '拼圖']];
function drDb() {
  if (!DR.db) DR.db = new Promise((res, rej) => {
    const r = indexedDB.open('yingke-drafts', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return DR.db;
}
const idbReq = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
async function drGet(k) { const db = await drDb(); return idbReq(db.transaction('kv').objectStore('kv').get(k)); }
async function drPut(k, v) { const db = await drDb(); return idbReq(db.transaction('kv', 'readwrite').objectStore('kv').put(v, k)); }
async function drDel(k) { const db = await drDb(); return idbReq(db.transaction('kv', 'readwrite').objectStore('kv').delete(k)); }
async function drAllKeys() { const db = await drDb(); return idbReq(db.transaction('kv').objectStore('kv').getAllKeys()); }

// ── 打包：畫布、圖片、檔案另外存成一個個檔案，其他設定照原樣存 ──
function drKey(o) {
  let k = DR.keys.get(o);
  if (!k) { k = Date.now().toString(36) + '_' + (++DR.seq); DR.keys.set(o, k); }
  return k;
}
function drHasAlpha(cv) {
  try {
    const s = mk(64, 64), x = s.getContext('2d', { willReadFrequently: true });
    x.drawImage(cv, 0, 0, 64, 64);
    const d = x.getImageData(0, 0, 64, 64).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 252) return true;
    return false;
  } catch (e) { return true; }
}
function drCanvasBlob(cv) {
  // 有透明的（塗鴉、遮罩）存 PNG；照片存高品質 JPEG，檔案小很多
  const alpha = drHasAlpha(cv);
  return new Promise(r => cv.toBlob(b => r(b), alpha ? 'image/png' : 'image/jpeg', 0.95));
}
const isImgLike = v => v instanceof HTMLCanvasElement || v instanceof HTMLImageElement || (window.ImageBitmap && v instanceof ImageBitmap) || (window.OffscreenCanvas && v instanceof OffscreenCanvas);
async function drPack(v, refs, depth) {
  depth = depth || 0;
  if (v == null) return v;
  if (typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (typeof v !== 'object') return v;
  if (depth > 8) return undefined;
  if (isImgLike(v)) {
    const w = v.naturalWidth || v.width, hh = v.naturalHeight || v.height;
    if (!w || !hh) return undefined;
    const k = drKey(v);
    refs.add(k);
    if (!DR.saved.has(k)) {
      let cv = v;
      if (!(v instanceof HTMLCanvasElement)) { cv = mk(w, hh); cv.getContext('2d').drawImage(v, 0, 0); }
      const b = await drCanvasBlob(cv);
      if (!b) return undefined;
      await drPut('blob:' + k, b);
      DR.saved.add(k);
    }
    return { __cv: k };
  }
  if (v instanceof Blob) {
    const k = drKey(v);
    refs.add(k);
    if (!DR.saved.has(k)) { await drPut('blob:' + k, v); DR.saved.add(k); }
    return { __blob: k };
  }
  if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer || v instanceof Date) return v;
  if (v instanceof Node || v instanceof Map || v instanceof Set || v instanceof WeakMap || (window.AudioBuffer && v instanceof AudioBuffer)) return undefined;
  if (Array.isArray(v)) { const out = []; for (const x of v) { const p = await drPack(x, refs, depth + 1); out.push(p === undefined ? null : p); } return out; }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return undefined;
  const o = {};
  for (const key of Object.keys(v)) { const p = await drPack(v[key], refs, depth + 1); if (p !== undefined) o[key] = p; }
  return o;
}
const DR_CACHE = new Map();
async function drUnpack(v) {
  if (v == null || typeof v !== 'object') return v;
  if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer || v instanceof Blob || v instanceof Date) return v;
  if (v.__cv) {
    if (DR_CACHE.has(v.__cv)) return DR_CACHE.get(v.__cv);
    const b = await drGet('blob:' + v.__cv);
    if (!b) return null;
    const bm = await createImageBitmap(b), c = mk(bm.width, bm.height);
    c.getContext('2d').drawImage(bm, 0, 0); bm.close && bm.close();
    DR.keys.set(c, v.__cv); DR.saved.add(v.__cv); DR_CACHE.set(v.__cv, c);
    return c;
  }
  if (v.__blob) {
    if (DR_CACHE.has(v.__blob)) return DR_CACHE.get(v.__blob);
    const b = await drGet('blob:' + v.__blob);
    if (b) { DR.keys.set(b, v.__blob); DR.saved.add(v.__blob); DR_CACHE.set(v.__blob, b); }
    return b || null;
  }
  if (Array.isArray(v)) { const out = []; for (const x of v) out.push(await drUnpack(x)); return out; }
  const o = {};
  for (const k of Object.keys(v)) o[k] = await drUnpack(v[k]);
  return o;
}
function drThumb(src, w) {
  try {
    const sw = src.videoWidth || src.width, sh = src.videoHeight || src.height;
    if (!sw || !sh) return '';
    const c = mk(w || 160, Math.round((w || 160) * sh / sw));
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7);
  } catch (e) { return ''; }
}

// ── 各模式要存什麼 ──
const drElId = o => (o ? drKey(o) : '');
function drSig(mode) {
  try {
    if (mode === 'video') {
      if (!V.clips.length) return '';
      return vKey() + JSON.stringify([V.music && [V.music.name, V.music.vol, V.music.offset, V.music.fadeOut], V.voices.map(v => [v.id, v.start, v.vol, v.fx]), V.overlays.map(o => [o.id, o.start, o.in, o.out, o.x, o.y, o.size, o.key, o.shape, o.vol]),
        V.mark && [V.mark.pos, V.mark.size, V.mark.alpha, drElId(V.mark.cv)], V.capShow, V.clips.map(c => [c.follow, c.bgx && c.bgx.mode, c.afx, drElId(c.alt), c.beauty, c.ramp]), V.duck]);
    }
    if (mode === 'photo') {
      if (!P.base) return '';
      return JSON.stringify([drElId(P.base), drElId(P.paint), P.hist.length, P.redo.length, P.adj, P.preset, P.presetAmt, P.beauty, P.frame, P.fx, P.shape, P.makeup, P.hsl, P.objects.map(o => JSON.stringify(o, (k, x) => isImgLike(x) ? drElId(x) : x)), P.cut && drElId(P.cut.mask), P.tool, typeof paidPhotoSig === 'function' ? paidPhotoSig() : '']);
    }
    if (mode === 'collage') {
      if (!C.imgs.length) return '';
      const { imgs, sel, exporting, ...rest } = C;
      return JSON.stringify([rest, imgs.map(it => [drElId(it.file || it.cv), it.ox, it.oy, it.zoom])], (k, x) => isImgLike(x) ? drElId(x) : x);
    }
  } catch (e) { return ''; }
  return '';
}
async function drBuild(mode, refs) {
  if (mode === 'video') {
    const clips = [];
    for (const c of V.clips) {
      const { el, alt, orig, file, ...rest } = c;
      const d = await drPack(rest, refs);
      if (c.kind === 'video') {
        if (!file) continue;
        d.__file = (await drPack(file, refs)).__blob;
        const st = typeof STAB !== 'undefined' && STAB.get(el);
        if (st) { const { cache, ...s } = st; d.__stab = s; }
        const tr = typeof TRACKS !== 'undefined' && TRACKS.get(el);
        if (tr) d.__track = tr;
      } else { const p = await drPack(el, refs); if (!p) continue; d.__el = p.__cv; }
      if (orig) { const p = await drPack(orig, refs); if (p) d.__orig = p.__cv; }
      if (alt && alt.src) {
        let b = DR.alt.get(alt);
        if (!b) { try { b = await (await fetch(alt.src)).blob(); DR.alt.set(alt, b); } catch (e) { b = null; } }
        if (b) d.__alt = (await drPack(b, refs)).__blob;
      }
      clips.push(d);
    }
    const music = V.music ? await drPack({ ...V.music, el: undefined, dur: undefined }, refs) : null;
    const voices = [];
    for (const v of V.voices) voices.push(await drPack({ ...v, el: undefined }, refs));
    const overlays = [];
    for (const o of V.overlays) { const d = await drPack({ ...o, el: o.kind === 'video' ? undefined : o.el }, refs); overlays.push(d); }
    const L = V.clips[0];
    return {
      data: { clips, texts: await drPack(V.texts, refs), music, voices, overlays, mark: V.mark ? await drPack(V.mark, refs) : null, aspect: V.aspect, capShow: V.capShow, trLang: V.trLang, gapLen: V.gapLen, duck: V.duck },
      info: V.clips.length + ' 個片段・' + fmtTime(totalDur()).replace(/\.\d$/, ''), thumb: (L && L.thumb) || ''
    };
  }
  if (mode === 'photo') {
    const s = snapshot();
    return { data: await drPack({ ...s, tool: P.tool }, refs), info: P.base.width + '×' + P.base.height, thumb: drThumb(P.base) };
  }
  if (mode === 'collage') {
    const { imgs, sel, exporting, ...rest } = C;
    const items = [];
    for (const it of imgs) items.push(await drPack({ ...it, vid: undefined, cv: it.file ? undefined : it.cv }, refs));
    const cv = mk(160, 160);
    try { renderCollage(cv, 160 / COLLAGE_SIDE, false); } catch (e) { /* 縮圖失敗沒關係 */ }
    return { data: { rest: await drPack(rest, refs), items }, info: imgs.length + ' 個素材', thumb: drThumb(cv) };
  }
}
async function drSave(mode, force) {
  if (DR.broken || DR.busy) return;
  const sig = drSig(mode);
  if (!sig || (sig === DR.sig[mode] && !force)) return;
  if ((mode === 'video' && V.exporting) || (mode === 'collage' && C.exporting)) return;
  DR.busy = true;
  try {
    const refs = new Set(), b = await drBuild(mode, refs);
    const meta = { mode, time: Date.now(), info: b.info, thumb: b.thumb, refs: [...refs], data: b.data };
    await drPut('draft:' + mode, meta);
    DR.sig[mode] = sig; DR.live[mode] = true; DR.meta[mode] = { time: meta.time, info: meta.info, thumb: meta.thumb };
    if (!DR.persisted && navigator.storage && navigator.storage.persist) { DR.persisted = true; navigator.storage.persist().catch(() => {}); }
    await drGc();
  } catch (e) {
    if (e && /quota/i.test(e.name + e.message) && !DR.warned) { DR.warned = true; toast('裝置的儲存空間不夠，作品沒辦法自動存檔。請記得匯出。', 6000); }
  }
  DR.busy = false;
}
// 清掉已經沒有草稿用到的檔案
async function drGc() {
  const keep = new Set();
  for (const [m] of DR_MODES) { const d = await drGet('draft:' + m); if (d && d.refs) d.refs.forEach(k => keep.add(k)); }
  for (const k of await drAllKeys()) if (typeof k === 'string' && k.startsWith('blob:') && !keep.has(k.slice(5))) { await drDel(k); DR.saved.delete(k.slice(5)); }
}
async function drDiscard(mode) {
  await drDel('draft:' + mode);
  DR.meta[mode] = null; DR.sig[mode] = '';
  await drGc();
  drRenderHome();
}

// ── 把草稿放回來 ──
async function drRestore(mode) {
  const d = await drGet('draft:' + mode);
  if (!d) { toast('找不到這份草稿'); drRenderHome(); return; }
  DR.busy = true;
  aiStatus('正在打開上次的' + DR_MODES.find(m => m[0] === mode)[1] + '…', 1);
  try {
    if (mode === 'photo') {
      const s = await drUnpack(d.data);
      setMode('photo');
      setPhotoImage(s.base);
      restore(s);
      P.hist = []; P.redo = []; syncHistButtons();
      if (s.tool && PANELS[s.tool]) showTool(s.tool);
    } else if (mode === 'collage') {
      collageReset();
      const rest = await drUnpack(d.data.rest);
      for (const pd of d.data.items) {
        const it = await drUnpack(pd);
        if (it.file) { try { const v = await collageVideoItem(it.file); Object.assign(v, { ox: it.ox, oy: it.oy, zoom: it.zoom }); C.imgs.push(v); } catch (e) { /* 讀不到就略過 */ } }
        else if (it.cv) C.imgs.push(it);
      }
      Object.assign(C, rest, { sel: -1 });
      setMode('collage');
      collagePanel(); drawCollage();
    } else if (mode === 'video') {
      setMode('video');
      newVideoProject();
      const D = d.data, stt = STT.auto, els = new Map();
      STT.auto = false;
      let maxId = 0;
      try {
        for (const cd of D.clips) {
          const { __file, __el, __orig, __alt, __stab, __track, ...rest } = cd;
          const c = await drUnpack(rest);
          if (c.kind === 'video') {
            let ent = els.get(__file);
            if (!ent) {
              const f = await drUnpack({ __blob: __file });
              if (!f) continue;
              const file = f instanceof File ? f : new File([f], c.name || '影片.mp4', { type: f.type || 'video/mp4' });
              try { await addVideoFile(file); } catch (e) { continue; }
              const nc = V.clips.pop();
              ent = { el: nc.el, file: nc.file };
              els.set(__file, ent);
              if (__stab && typeof STAB !== 'undefined') STAB.set(ent.el, { ...__stab, cache: {} });
              if (__track && typeof TRACKS !== 'undefined') TRACKS.set(ent.el, __track);
            }
            c.el = ent.el; c.file = ent.file;
          } else {
            c.el = await drUnpack({ __cv: __el });
            if (!c.el) continue;
          }
          if (__orig) c.orig = await drUnpack({ __cv: __orig });
          if (__alt) {
            let a = els.get('alt' + __alt);
            if (!a) { const b = await drUnpack({ __blob: __alt }); if (b) { a = new Audio(); a.preload = 'auto'; a.src = URL.createObjectURL(b); DR.alt.set(a, b); els.set('alt' + __alt, a); } }
            if (a) c.alt = a;
          }
          maxId = Math.max(maxId, c.id || 0);
          V.clips.push(c);
        }
        V.texts = (await drUnpack(D.texts)) || [];
        for (const t of V.texts) maxId = Math.max(maxId, t.id || 0);
        if (D.music) {
          const m = await drUnpack(D.music);
          if (m.file) { setMusicFile(m.file, { title: m.name, credit: m.credit }); Object.assign(V.music, { vol: m.vol, offset: m.offset, fadeOut: m.fadeOut }); }
        }
        for (const vd of D.voices || []) {
          const v = await drUnpack(vd);
          if (!v.pcm0) continue;
          v.el = new Audio(); v.el.preload = 'auto';
          v.el.src = URL.createObjectURL(pcmToWav(v.fx && v.fx !== 'none' ? voiceFx(v.pcm0, v.fx, 48000) : v.pcm0, 48000));
          maxId = Math.max(maxId, v.id || 0);
          V.voices.push(v);
        }
        for (const od of D.overlays || []) {
          const o = await drUnpack(od);
          maxId = Math.max(maxId, o.id || 0);
          if (o.kind === 'video' && o.file) { const { file, ...props } = o; await addOverlayFile(file, props); }
          else if (o.el) V.overlays.push(o);
        }
        V.mark = D.mark ? await drUnpack(D.mark) : null;
        V.aspect = D.aspect || V.aspect; V.capShow = D.capShow || 'orig'; V.trLang = D.trLang || null;
        if (D.gapLen) V.gapLen = D.gapLen;
        if (D.duck != null) V.duck = D.duck;
      } finally { STT.auto = stt; }
      vid = Math.max(vid, maxId) + 1;
      V.sel = V.selText = V.selVoice = V.selOver = null;
      setVideoSize(); rebuildTL(); vPanel(); seek(0);
      VH.undo = []; VH.redo = []; VH.last = null; VH.key = '';
      vCommit();
    }
    DR.sig[mode] = drSig(mode); DR.live[mode] = true;
    aiStatus(null);
    toast('已打開上次的作品，可以接著做', 3500);
  } catch (e) {
    aiStatus(null);
    toast('草稿打不開：' + ((e && e.message) || '資料可能已經損壞'), 5000);
  }
  DR.busy = false;
}

// ── 首頁的「繼續上次的作品」 ──
async function drLoadMeta() {
  for (const [m] of DR_MODES) {
    try { const d = await drGet('draft:' + m); DR.meta[m] = d ? { time: d.time, info: d.info, thumb: d.thumb } : null; } catch (e) { DR.broken = true; }
  }
}
function drWhen(t) {
  const d = new Date(t), now = new Date(), pad = n => String(n).padStart(2, '0'), hm = pad(d.getHours()) + ':' + pad(d.getMinutes());
  if (d.toDateString() === now.toDateString()) return '今天 ' + hm;
  if (new Date(now - 864e5).toDateString() === d.toDateString()) return '昨天 ' + hm;
  return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + hm;
}
function drOpen(mode) {
  // 這次開網頁後做的作品還在畫面上：直接回去就好
  if (DR.live[mode] && hasWork(mode)) { setMode(mode); return; }
  if (hasWork(mode)) {
    const card = $('#dlgCard'), go = ok => { $('#dlg').hidden = true; if (ok) drRestore(mode); };
    card.replaceChildren(h('h2', { text: '要打開草稿嗎？' }), h('p', { text: '現在的' + DR_MODES.find(m => m[0] === mode)[1] + '會被草稿取代。' }),
      h('div', { class: 'actions' }, h('button', { class: 'btn', text: '取消', onclick: () => go(false) }), h('button', { class: 'btn primary', text: '打開草稿', onclick: () => go(true) })));
    $('#dlg').hidden = false;
    return;
  }
  drRestore(mode);
}
function drRenderHome() {
  const quick = $('#quickGrid');
  if (!quick) return;
  let box = $('#draftBox');
  if (!box) {
    box = h('section', { id: 'draftBox', class: 'draft-box', 'aria-label': '繼續上次的作品' });
    quick.previousElementSibling.before(box);
  }
  const list = DR_MODES.filter(([m]) => DR.meta[m]);
  box.hidden = !list.length;
  box.replaceChildren();
  if (!list.length) return;
  box.append(h('h2', { class: 'home-sub', text: '繼續上次的作品' }));
  const row = h('div', { class: 'draft-row' });
  for (const [m, name] of list) {
    const d = DR.meta[m], card = h('div', { class: 'draft-card' });
    const open = h('button', { class: 'draft-open', title: '繼續編輯', onclick: () => drOpen(m) });
    if (d.thumb) open.append(h('img', { src: d.thumb, alt: '' })); else open.append(h('span', { class: 'draft-ph' }));
    open.append(h('span', { class: 'draft-t' }, h('b', { text: name }), h('small', { text: drWhen(d.time) + '・' + d.info })));
    card.append(open, h('button', { class: 'draft-x', 'aria-label': '刪除這份草稿', title: '刪除這份草稿', text: '×', onclick: () => drAskDiscard(m, name) }));
    row.append(card);
  }
  box.append(row);
}
function drAskDiscard(mode, name) {
  const card = $('#dlgCard'), go = ok => { $('#dlg').hidden = true; if (ok) drDiscard(mode); };
  card.replaceChildren(h('h2', { text: '刪除' + name + '草稿？' }), h('p', { text: '刪除後就找不回來了。已經匯出的作品不受影響。' }),
    h('div', { class: 'actions' }, h('button', { class: 'btn', text: '取消', onclick: () => go(false) }), h('button', { class: 'btn danger', text: '刪除', onclick: () => go(true) })));
  $('#dlg').hidden = false;
}
// 定時檢查有沒有改變，有就存；切到背景、關分頁前也存一次
async function drTick(force) {
  if (DR.broken) return;
  for (const [m] of DR_MODES) await drSave(m, force);
}
if (window.indexedDB) {
  drLoadMeta().then(drRenderHome);
  setInterval(() => { if (!document.hidden) drTick(); }, 5000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) drTick(); });
  window.addEventListener('pagehide', () => drTick());
  // 回到首頁時更新卡片
  const _setMode = setMode;
  setMode = function (m) { const r = _setMode.apply(this, arguments); if (m === 'home') { drTick().then(drRenderHome); drRenderHome(); } return r; };
} else DR.broken = true;

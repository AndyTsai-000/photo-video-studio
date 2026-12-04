// 影片轉檔、壓縮、取出聲音（轉檔頁）
// MP4／MOV：mp4box.js 拆出每一格 → WebCodecs 解碼、縮放、重新編碼 H.264 → mp4-muxer 包成 MP4，聲音（AAC）直接搬過去不重新壓縮。
// 比即時播放快很多，也不會掉格。其他格式（WebM 等）退回「播放一次、邊播邊錄」。
const VCONV = { items: [], fmt: 'mp4', res: 720, q: 'mid', busy: false };
const VCONV_FMTS = [['mp4', 'MP4 影片（壓縮）'], ['mp3', '只要聲音（MP3）'], ['m4a', '只要聲音（M4A）']];
const VCONV_RES = [[0, '原尺寸'], [1080, '1080p'], [720, '720p'], [480, '480p']];
const VCONV_Q = [['high', '高畫質'], ['mid', '一般（推薦）'], ['low', '最小檔案']];
const VCONV_BPP = { high: 0.13, mid: 0.075, low: 0.042 };
const MP4BOX_URL = 'mp4box.all.min.js';   // mp4box@0.5.2，放在網站裡（Claude 版也能用）
const LAME_URL = 'lame.min.js';   // lamejs@1.2.1
try { const s = JSON.parse(localStorage.getItem('vconvOpt') || '{}'); if (VCONV_FMTS.some(f => f[0] === s.fmt)) VCONV.fmt = s.fmt; if (VCONV_RES.some(r => r[0] === s.res)) VCONV.res = s.res; if (VCONV_Q.some(q => q[0] === s.q)) VCONV.q = s.q; } catch (e) { /* 略過 */ }
const vconvSaveOpt = () => { try { localStorage.setItem('vconvOpt', JSON.stringify({ fmt: VCONV.fmt, res: VCONV.res, q: VCONV.q })); } catch (e) { /* 略過 */ } };
function isVideoConvFile(f) { return (f.type || '').startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|3gp)$/i.test(f.name || ''); }
const SCRIPTS = {};
function loadScriptOnce(url) {
  if (!SCRIPTS[url]) SCRIPTS[url] = new Promise((res, rej) => { const s = document.createElement('script'); s.crossOrigin = 'anonymous'; s.src = url; s.onload = res; s.onerror = () => { delete SCRIPTS[url]; rej(new Error('load')); }; document.head.append(s); });
  return SCRIPTS[url];
}

function addVconvFile(f) {
  const it = { file: f, out: null, err: '', thumb: null, dur: 0, w: 0, h: 0 };
  VCONV.items.push(it);
  vconvProbe(it);
}
// 讀影片長度、尺寸、縮圖（只是顯示用，讀不到也不一定不能轉）
function vconvProbe(it) {
  const v = document.createElement('video'), url = URL.createObjectURL(it.file);
  v.muted = true; v.playsInline = true; v.preload = 'auto';
  const done = () => { URL.revokeObjectURL(url); v.removeAttribute('src'); v.load(); if (MODE === 'conv') convPanel(); };
  v.onloadedmetadata = () => {
    it.dur = isFinite(v.duration) ? v.duration : 0; it.w = v.videoWidth; it.h = v.videoHeight;
    if (!it.w && !/^audio/.test(it.file.type)) it.note = '瀏覽器播不了這個影片（可能是 iPhone 的 HEVC），會試著直接轉';
    v.currentTime = Math.min(0.5, it.dur / 3 || 0);
  };
  v.onseeked = () => {
    try { const c = mk(160, Math.max(1, Math.round(160 * v.videoHeight / v.videoWidth))); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); it.thumb = c.toDataURL('image/jpeg', 0.7); } catch (e) { /* 略過 */ }
    done();
  };
  v.onerror = () => { it.note = '瀏覽器播不了這個影片，會試著直接轉'; done(); };
  setTimeout(() => { if (!it.thumb && v.src) done(); }, 8000);
  v.src = url;
}
function vconvOutSize(it) {
  if (!it.dur) return '';
  if (VCONV.fmt !== 'mp4') return '約 ' + fmtSize(it.dur * (VCONV.fmt === 'mp3' ? 192000 : 160000) / 8);
  const [w, hh] = vconvDims(it.w || 1920, it.h || 1080);
  return '約 ' + fmtSize(it.dur * (vconvBitrate(w, hh, 30) + 160000) / 8);
}
function vconvDims(w, hh) {
  const short = Math.min(w, hh), k = VCONV.res && short > VCONV.res ? VCONV.res / short : 1;
  return [Math.max(2, Math.round(w * k / 2) * 2), Math.max(2, Math.round(hh * k / 2) * 2)];
}
const vconvBitrate = (w, hh, fps) => Math.max(400000, Math.round(w * hh * Math.min(fps, 60) * VCONV_BPP[VCONV.q]));
function vconvRows(c) {
  c.append(h('div', { class: 'conv-list' }, VCONV.items.map((it, i) => h('div', { class: 'conv-row' },
    it.thumb ? h('img', { src: it.thumb, alt: '' }) : h('span', { class: 'conv-ph', text: it.err ? '!' : '▶' }),
    h('div', { class: 'conv-meta' },
      h('strong', { text: it.file.name }),
      h('span', { class: it.err ? 'warn' : '', text: it.err || (fmtSize(it.file.size) + (it.dur ? '・' + fmtTime(it.dur).replace(/\.\d$/, '') : '') + (it.out ? '　→　' + it.out.name.split('.').pop().toUpperCase() + ' ' + fmtSize(it.out.blob.size) : it.dur ? '　→　' + vconvOutSize(it) : '')) }),
      it.note && !it.out && !it.err ? h('span', { class: 'hint', text: it.note }) : null),
    it.out && convOuts().length > 1 ? h('button', { class: 'btn', text: '下載', onclick: () => saveFile(it.out.name, it.out.blob) }) : null,
    h('button', { class: 'btn conv-x', 'aria-label': '移除 ' + it.file.name, text: '×', disabled: VCONV.busy, onclick: () => { VCONV.items.splice(i, 1); convPanel(); } })))));
}
function vconvClear() { VCONV.items.forEach(it => { it.out = null; it.err = ''; }); }
function vconvCard(card) {
  const c = card('2　影片要轉成什麼？');
  chips(c, VCONV_FMTS, VCONV.fmt, v => { VCONV.fmt = v; vconvSaveOpt(); vconvClear(); convPanel(); });
  if (VCONV.fmt === 'mp4') {
    c.append(h('h3', { text: '解析度' }));
    chips(c, VCONV_RES, VCONV.res, v => { VCONV.res = v; vconvSaveOpt(); vconvClear(); convPanel(); });
    c.append(h('h3', { text: '檔案大小' }));
    chips(c, VCONV_Q, VCONV.q, v => { VCONV.q = v; vconvSaveOpt(); vconvClear(); convPanel(); });
    c.append(h('p', { class: 'hint', text: '轉成 H.264 的 MP4：LINE、手機相簿、Windows、Mac 都能直接播。要傳 LINE 或 Email 選「720p」＋「一般」大多就夠小了。' }));
  } else c.append(h('p', { class: 'hint', text: VCONV.fmt === 'mp3' ? 'MP3 最通用，手機、電腦、車用音響都能播。' : 'M4A 保留影片原本的音質，檔案也小；iPhone、Mac 常用。' }));
}

// ── 轉檔 ──
async function runVconv() {
  if (VCONV.busy || !VCONV.items.length) return;
  if (!window.VideoEncoder && VCONV.fmt === 'mp4') { toast('這個瀏覽器不支援影片轉檔，請改用電腦或手機的 Chrome、Edge、Safari 最新版', 6000); return; }
  VCONV.busy = true; VP.cancel = false; convPanel();
  let ok = 0, fail = 0;
  for (let i = 0; i < VCONV.items.length; i++) {
    const it = VCONV.items[i];
    if (it.out) { ok++; continue; }
    it.err = '';
    const label = (VCONV.items.length > 1 ? '第 ' + (i + 1) + '／' + VCONV.items.length + ' 支：' : '');
    try {
      const prog = (p, txt) => aiStatus(label + (txt || '正在轉檔…') + (p > 0.03 ? '（' + Math.round(p * 100) + '%）' : ''), p);
      let blob, ext;
      // 瀏覽器自己解不開（多半是 HEVC）：改用相容模式（網頁版 FFmpeg）
      const compat = async (e, fn) => { if (!/^(codec|noaudio|demux)$/.test(e.message)) throw e; return fn(); };
      if (VCONV.fmt === 'mp4') { try { blob = await vconvVideo(it.file, prog); } catch (e) { blob = await compat(e, () => ffmpegTranscode(it.file, { res: VCONV.res, q: VCONV.q, w: it.w, h: it.h }, prog)); } ext = 'mp4'; }
      else if (VCONV.fmt === 'm4a') { try { blob = await vconvM4a(it.file, prog); } catch (e) { blob = await compat(e, () => ffmpegAudio(it.file, 'm4a', prog)); } ext = 'm4a'; }
      else { try { blob = await vconvMp3(it.file, prog); } catch (e) { blob = await compat(e, () => ffmpegAudio(it.file, 'mp3', prog)); } ext = 'mp3'; }
      let name = convBase(it.file.name) + '.' + ext;
      if (name.toLowerCase() === it.file.name.toLowerCase()) name = convBase(it.file.name) + '_壓縮.' + ext;
      it.out = { name, blob };
      ok++;
    } catch (e) {
      if (e.message === 'cancelled') { it.err = ''; break; }
      fail++;
      it.err = { codec: '這支影片的編碼這台裝置解不開，相容模式也轉不了。請在 iPhone「設定 > 相機 > 格式」改成「最相容」再拍，或用 Safari 開這個網站轉。', ffload: '下載不到相容模式的轉檔程式（約 31MB），請確認網路後再試一次', ffmem: '影片太大，相容模式轉不了（最多約 1.5GB），請先剪短一點', noaudio: '這個檔案沒有聲音', novideo: '這個檔案沒有畫面', load: '下載不到轉檔程式，請確認網路' }[e.message] || '轉檔失敗：瀏覽器讀不了這個影片';
      console.warn(e);
    }
    if (MODE === 'conv') convPanel();
  }
  aiStatus(null);
  VCONV.busy = false;
  convPanel();
  if (ok) toast('轉好了' + (fail ? '，有 ' + fail + ' 支失敗' : '') + '，按下面的按鈕存檔', 4000);
}

// 讀 MP4／MOV 的結構，回傳 { mp4, info }，之後再開始取樣本
async function vconvOpen(file) {
  // 不是 MP4／MOV 結構的檔案（WebM 等）直接走退路，免得整個檔案讀進來
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer()), tag = String.fromCharCode(...head.subarray(4, 8));
  if (!/^(ftyp|wide|mdat|moov|free|skip|pnot)$/.test(tag)) throw new Error('demux');
  await loadScriptOnce(MP4BOX_URL);
  const mp4 = MP4Box.createFile();
  let info = null, err = null, off = 0;
  mp4.onReady = i => { info = i; };
  mp4.onError = e => { err = e || 'demux'; };
  const CH = 4 << 20;
  // 只讀到拿到檔頭（moov）為止；檔頭在最後的檔案會讀完整個檔案
  while (!info && !err && off < file.size) {
    const buf = await file.slice(off, off + CH).arrayBuffer();
    buf.fileStart = off; off += buf.byteLength;
    mp4.appendBuffer(buf);
  }
  if (!info) { try { mp4.flush(); } catch (e) { /* 略過 */ } }
  if (!info || err) throw new Error('demux');
  return { mp4, info, off };
}
function vconvDesc(mp4, track) {
  const trak = mp4.getTrackById(track.id), entry = trak.mdia.minf.stbl.stsd.entries[0];
  const box = entry.avcC || entry.hvcC || entry.vpcC || entry.av1C;
  if (box) {
    const ds = new DataStream(undefined, 0, DataStream.BIG_ENDIAN);
    box.write(ds);
    return new Uint8Array(ds.buffer, 8);
  }
  if (entry.esds && entry.esds.esd) {
    const d = entry.esds.esd.descs && entry.esds.esd.descs[0] && entry.esds.esd.descs[0].descs && entry.esds.esd.descs[0].descs[0];
    if (d && d.data) return new Uint8Array(d.data);
  }
  return undefined;
}
// 把整個檔案餵完，邊餵邊等解碼／編碼跟上（不會一次塞爆記憶體）
async function vconvFeed(file, mp4, off, busy) {
  const CH = 4 << 20;
  while (off < file.size) {
    if (VP.cancel) throw new Error('cancelled');
    while (busy()) { if (VP.cancel) throw new Error('cancelled'); await new Promise(r => setTimeout(r, 10)); }
    const buf = await file.slice(off, off + CH).arrayBuffer();
    buf.fileStart = off; off += buf.byteLength;
    mp4.appendBuffer(buf);
  }
  mp4.flush();
}
async function vconvVideo(file, prog) {
  await loadMuxer();
  let D;
  try { D = await vconvOpen(file); } catch (e) { if (e.message === 'load') throw e; return vconvByPlayback(file, prog); }
  const { mp4, info } = D, vt = info.videoTracks[0], at = info.audioTracks[0];
  if (!vt) throw new Error('novideo');
  const dcfg = { codec: vt.codec, codedWidth: vt.video.width, codedHeight: vt.video.height, description: vconvDesc(mp4, vt) };
  let sup = false;
  try { sup = (await VideoDecoder.isConfigSupported(dcfg)).supported; } catch (e) { sup = false; }
  if (!sup) throw new Error(/^(hvc|hev)/.test(vt.codec) ? 'codec' : 'codec');
  // 直拍的影片是橫的畫面加上「轉 90 度」的標記，要自己轉正
  const M = vt.matrix || [65536, 0, 0, 0, 65536, 0, 0, 0, 1 << 30], rot = ((Math.round(Math.atan2(M[1], M[0]) * 180 / Math.PI) % 360) + 360) % 360;
  const turned = rot === 90 || rot === 270, srcW = vt.video.width, srcH = vt.video.height;
  const [ow, oh] = vconvDims(turned ? srcH : srcW, turned ? srcW : srcH);
  const durS = (vt.duration || info.duration) / (vt.timescale || info.timescale) || 1, fps = Math.min(60, Math.max(10, Math.round(vt.nb_samples / durS))) || 30;
  // 編碼器
  let vcfg = null;
  for (const lv of ow * oh > 2228224 ? ['640033', '640034'] : ['640028', '64002A', '640033']) {
    const cfg = { codec: 'avc1.' + lv, width: ow, height: oh, bitrate: vconvBitrate(ow, oh, fps), framerate: fps, avc: { format: 'avc' } };
    try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) { vcfg = cfg; break; } } catch (e) { /* 試下一個 */ }
  }
  if (!vcfg) throw new Error('enc');
  if (!(await encoderWorks(vcfg))) vcfg = { ...vcfg, hardwareAcceleration: 'prefer-software' };
  // 聲音：AAC 直接搬過去；其他格式解碼後重新壓成 AAC
  const aacPass = at && /^mp4a/.test(at.codec) && vconvDesc(mp4, at);
  const target = new Mp4Muxer.ArrayBufferTarget();
  const muxer = new Mp4Muxer.Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', video: { codec: 'avc', width: ow, height: oh, frameRate: fps },
    ...(at ? { audio: { codec: 'aac', numberOfChannels: aacPass ? at.audio.channel_count : 2, sampleRate: aacPass ? at.audio.sample_rate : 48000 } } : {}) });
  let err = null, lastKey = -1e9, done = 0;
  const enc = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: e => { err = e; } });
  enc.configure(vcfg);
  const cv = mk(ow, oh), cx = cv.getContext('2d');
  cx.imageSmoothingQuality = 'high';
  const dec = new VideoDecoder({
    output: frame => {
      try {
        cx.save();
        cx.translate(ow / 2, oh / 2); cx.rotate(rot * Math.PI / 180);
        const dw = turned ? oh : ow, dh = turned ? ow : oh;
        cx.drawImage(frame, -dw / 2, -dh / 2, dw, dh);
        cx.restore();
        const ts = frame.timestamp, nf = new VideoFrame(cv, { timestamp: ts, duration: frame.duration || Math.round(1e6 / fps) });
        const key = ts - lastKey >= 2e6;
        if (key) lastKey = ts;
        enc.encode(nf, { keyFrame: key }); nf.close();
        done++;
        if (done % 10 === 0) prog(Math.min(0.99, done / vt.nb_samples), '正在轉成 MP4…');
      } catch (e) { err = e; }
      frame.close();
    },
    error: e => { err = e; }
  });
  dec.configure(dcfg);
  let audioCfgSent = false;
  mp4.onSamples = (id, user, samples) => {
    for (const s of samples) {
      const ts = Math.round(s.cts * 1e6 / s.timescale), du = Math.round(s.duration * 1e6 / s.timescale);
      if (user === 'v') dec.decode(new EncodedVideoChunk({ type: s.is_sync ? 'key' : 'delta', timestamp: ts, duration: du, data: s.data }));
      else if (aacPass) {
        const meta = audioCfgSent ? undefined : { decoderConfig: { codec: at.codec, sampleRate: at.audio.sample_rate, numberOfChannels: at.audio.channel_count, description: aacPass } };
        muxer.addAudioChunk(new EncodedAudioChunk({ type: 'key', timestamp: ts, duration: du, data: s.data }), meta);
        audioCfgSent = true;
      }
    }
    mp4.releaseUsedSamples(id, samples[samples.length - 1].number + 1);
  };
  mp4.setExtractionOptions(vt.id, 'v', { nbSamples: 30 });
  if (aacPass) mp4.setExtractionOptions(at.id, 'a', { nbSamples: 100 });
  mp4.start();
  await vconvFeed(file, mp4, D.off, () => dec.decodeQueueSize > 24 || enc.encodeQueueSize > 12);
  // 樣本可能在 start() 後才陸續送出：等解碼器把所有東西吐完
  for (let i = 0; i < 2000 && (dec.decodeQueueSize || enc.encodeQueueSize); i++) await new Promise(r => setTimeout(r, 10));
  await dec.flush();
  await enc.flush();
  if (err) throw err;
  if (at && !aacPass) await vconvEncodeAudio(file, muxer);
  muxer.finalize();
  dec.close(); enc.close();
  return new Blob([target.buffer], { type: 'video/mp4' });
}
// 聲音解碼後壓成 AAC（不是 AAC 的影片，或「播放錄製」的退路用）
async function vconvEncodeAudio(file, muxer) {
  let pcm;
  try { pcm = await decodeStereo(file, 48000); } catch (e) { return; }
  const acfg = { codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 };
  let err = null;
  const ae = new AudioEncoder({ output: (ch, meta) => muxer.addAudioChunk(ch, meta), error: e => { err = e; } });
  ae.configure(acfg);
  for (let k = 0; k < pcm[0].length; k += 4800) {
    const m = Math.min(4800, pcm[0].length - k), d = new Float32Array(m * 2);
    d.set(pcm[0].subarray(k, k + m), 0); d.set(pcm[1].subarray(k, k + m), m);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: m, numberOfChannels: 2, timestamp: Math.round(k / 48000 * 1e6), data: d });
    ae.encode(ad); ad.close();
  }
  await ae.flush(); ae.close();
  if (err) throw err;
}
// 退路：不是 MP4／MOV（例如 WebM）時，播放一次、每一格畫下來重新編碼
async function vconvByPlayback(file, prog) {
  const v = document.createElement('video'), url = URL.createObjectURL(file);
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('codec')); setTimeout(() => rej(new Error('codec')), 15000); });
  if (!v.videoWidth || !v.requestVideoFrameCallback) { URL.revokeObjectURL(url); throw new Error('codec'); }
  let dur = v.duration;
  if (!isFinite(dur)) { v.currentTime = 1e9; await new Promise(r => { v.onseeked = r; setTimeout(r, 3000); }); dur = v.duration; v.currentTime = 0; await new Promise(r => { v.onseeked = r; setTimeout(r, 2000); }); }
  const [ow, oh] = vconvDims(v.videoWidth, v.videoHeight), fps = 30;
  let pcmOk = true;
  try { await AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2', sampleRate: 48000, numberOfChannels: 2, bitrate: 160000 }); } catch (e) { pcmOk = false; }
  const target = new Mp4Muxer.ArrayBufferTarget();
  const muxer = new Mp4Muxer.Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', video: { codec: 'avc', width: ow, height: oh, frameRate: fps }, ...(pcmOk ? { audio: { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 } } : {}) });
  let vcfg = { codec: 'avc1.640028', width: ow, height: oh, bitrate: vconvBitrate(ow, oh, fps), framerate: fps, avc: { format: 'avc' } };
  if (!(await encoderWorks(vcfg))) vcfg = { ...vcfg, hardwareAcceleration: 'prefer-software' };
  let err = null, lastKey = -1e9;
  const enc = new VideoEncoder({ output: (ch, meta) => muxer.addVideoChunk(ch, meta), error: e => { err = e; } });
  enc.configure(vcfg);
  const cv = mk(ow, oh), cx = cv.getContext('2d');
  await new Promise((res, rej) => {
    const step = (now, meta) => {
      if (VP.cancel) { v.pause(); rej(new Error('cancelled')); return; }
      cx.drawImage(v, 0, 0, ow, oh);
      const ts = Math.round(meta.mediaTime * 1e6), f = new VideoFrame(cv, { timestamp: ts, duration: Math.round(1e6 / fps) });
      const key = ts - lastKey >= 2e6; if (key) lastKey = ts;
      enc.encode(f, { keyFrame: key }); f.close();
      prog(Math.min(0.99, meta.mediaTime / (dur || 1)), '正在轉檔（播放一次）…');
      if (!v.ended) v.requestVideoFrameCallback(step);
    };
    v.requestVideoFrameCallback(step);
    v.onended = res; v.onerror = () => rej(new Error('codec'));
    v.play().catch(rej);
  });
  await enc.flush();
  if (err) throw err;
  if (pcmOk) await vconvEncodeAudio(file, muxer);
  muxer.finalize();
  URL.revokeObjectURL(url);
  return new Blob([target.buffer], { type: 'video/mp4' });
}
// 只要聲音（M4A）：MP4 裡的 AAC 直接搬出來，音質不變；其他格式解碼後重新壓
async function vconvM4a(file, prog) {
  await loadMuxer();
  let D = null;
  try { D = await vconvOpen(file); } catch (e) { if (e.message === 'load') throw e; D = null; }
  const at = D && D.info.audioTracks[0], pass = at && /^mp4a/.test(at.codec) && vconvDesc(D.mp4, at);
  const target = new Mp4Muxer.ArrayBufferTarget();
  if (pass) {
    const muxer = new Mp4Muxer.Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', audio: { codec: 'aac', numberOfChannels: at.audio.channel_count, sampleRate: at.audio.sample_rate } });
    let sent = false, n = 0;
    D.mp4.onSamples = (id, user, samples) => {
      for (const s of samples) {
        muxer.addAudioChunk(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(s.cts * 1e6 / s.timescale), duration: Math.round(s.duration * 1e6 / s.timescale), data: s.data }), sent ? undefined : { decoderConfig: { codec: at.codec, sampleRate: at.audio.sample_rate, numberOfChannels: at.audio.channel_count, description: pass } });
        sent = true; n++;
      }
      prog(Math.min(0.99, n / at.nb_samples), '正在取出聲音…');
      D.mp4.releaseUsedSamples(id, samples[samples.length - 1].number + 1);
    };
    D.mp4.setExtractionOptions(at.id, 'a', { nbSamples: 500 });
    D.mp4.start();
    await vconvFeed(file, D.mp4, D.off, () => false);
    if (!sent) throw new Error('noaudio');
    muxer.finalize();
    return new Blob([target.buffer], { type: 'audio/mp4' });
  }
  if (D && !D.info.audioTracks.length) throw new Error('noaudio');
  if (!window.AudioEncoder) throw new Error('enc');
  prog(0.3, '正在取出聲音…');
  const muxer = new Mp4Muxer.Muxer({ target, fastStart: 'in-memory', firstTimestampBehavior: 'offset', audio: { codec: 'aac', numberOfChannels: 2, sampleRate: 48000 } });
  await vconvEncodeAudio(file, muxer);
  muxer.finalize();
  return new Blob([target.buffer], { type: 'audio/mp4' });
}
async function vconvMp3(file, prog) {
  prog(0.05, '正在讀取聲音…');
  let pcm;
  try { pcm = await decodeStereo(file, 44100); } catch (e) { throw new Error('noaudio'); }
  await loadScriptOnce(LAME_URL);
  const enc = new lamejs.Mp3Encoder(2, 44100, 192), parts = [], N = pcm[0].length, B = 1152 * 20;
  const toI16 = (a, s, e) => { const o = new Int16Array(e - s); for (let i = s; i < e; i++) o[i - s] = Math.max(-32768, Math.min(32767, a[i] * 32767)); return o; };
  for (let k = 0; k < N; k += B) {
    if (VP.cancel) throw new Error('cancelled');
    const e = Math.min(N, k + B), buf = enc.encodeBuffer(toI16(pcm[0], k, e), toI16(pcm[1], k, e));
    if (buf.length) parts.push(new Uint8Array(buf));
    if ((k / B) % 20 === 0) { prog(0.1 + 0.88 * k / N, '正在壓成 MP3…'); await new Promise(r => setTimeout(r, 0)); }
  }
  const end = enc.flush();
  if (end.length) parts.push(new Uint8Array(end));
  return new Blob(parts, { type: 'audio/mpeg' });
}

// ── 相容模式：網頁版 FFmpeg（瀏覽器自己解不開的影片，例如 Windows 上的 iPhone HEVC 影片）──
// 第一次使用要下載約 31MB，之後存在瀏覽器裡。速度比一般轉檔慢（影片長度的 1～3 倍），所以只在需要時才用
const FFM = { ff: null, loading: null, url: 'https://cdn.jsdelivr.net/npm/@ffmpeg/ffmpeg@0.12.10/dist/esm/', core: 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm/' };
async function ffmFetch(url, type, onProg) {
  let cache = null;
  try { cache = await caches.open('yingke-ffmpeg'); const hit = await cache.match(url); if (hit) return URL.createObjectURL(new Blob([await hit.arrayBuffer()], { type })); } catch (e) { cache = null; }
  const res = await fetch(url);
  if (!res.ok) throw new Error('ffload');
  const total = +res.headers.get('content-length') || 0, rd = res.body.getReader(), parts = [];
  let got = 0;
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; if (onProg && total) onProg(got / total); }
  const blob = new Blob(parts, { type });
  if (cache) cache.put(url, new Response(blob)).catch(() => {});
  return URL.createObjectURL(blob);
}
async function ffmpegLoad() {
  if (FFM.ff) return FFM.ff;
  if (!FFM.loading) FFM.loading = (async () => {
    try {
      const { FFmpeg } = await import(FFM.url + 'index.js');
      const ff = new FFmpeg();
      // 跨網域的 worker 不能直接開：用一個小 blob 去 import
      const worker = URL.createObjectURL(new Blob(['import "' + FFM.url + 'worker.js";'], { type: 'text/javascript' }));
      const coreURL = await ffmFetch(FFM.core + 'ffmpeg-core.js', 'text/javascript');
      const wasmURL = await ffmFetch(FFM.core + 'ffmpeg-core.wasm', 'application/wasm', p => aiStatus('第一次使用相容模式，正在下載轉檔程式…（約 31MB，之後不用再下載）', p));
      await ff.load({ classWorkerURL: worker, coreURL, wasmURL });
      FFM.ff = ff;
      return ff;
    } catch (e) { FFM.loading = null; console.warn(e); throw new Error('ffload'); }
  })();
  return FFM.loading;
}
async function ffmpegRun(file, args, outName, prog, label) {
  if (file.size > 1.5e9) throw new Error('ffmem');
  const ff = await ffmpegLoad();
  const inName = 'in.' + ((file.name || '').split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
  const onP = ({ progress }) => { if (progress >= 0 && progress <= 1) prog(progress, label); };
  ff.on('progress', onP);
  const stop = setInterval(() => { if (VP.cancel) ff.terminate(); }, 300);
  try {
    prog(0.01, label);
    await ff.writeFile(inName, new Uint8Array(await file.arrayBuffer()));
    const code = await ff.exec(['-i', inName, ...args, outName]);
    if (VP.cancel) throw new Error('cancelled');
    const data = await ff.readFile(outName);
    if (code !== 0 || !data || !data.length) throw new Error('codec');
    return data;
  } catch (e) {
    if (VP.cancel) { FFM.ff = null; FFM.loading = null; throw new Error('cancelled'); }
    if (/terminate|memory|OOM/i.test(e && e.message)) { FFM.ff = null; FFM.loading = null; }
    throw e.message === 'ffload' || e.message === 'ffmem' ? e : new Error('codec');
  } finally {
    clearInterval(stop);
    try { ff.off('progress', onP); } catch (e) { /* 略過 */ }
    if (FFM.ff) { try { await ff.deleteFile(inName); } catch (e) { /* 略過 */ } try { await ff.deleteFile(outName); } catch (e) { /* 略過 */ } }
  }
}
// 轉成 H.264 MP4（會自動轉正直拍的影片）
async function ffmpegTranscode(file, opt, prog) {
  const r = opt.res || 0, crf = { high: 21, mid: 25, low: 29 }[opt.q || 'mid'];
  const vf = r ? ['-vf', "scale='if(lt(iw,ih),min(iw," + r + "),-2)':'if(lt(iw,ih),-2,min(ih," + r + "))'"] : [];
  // 檔案大小上限跟一般轉檔一樣（ultrafast 不限制的話檔案會很大）
  const [mw, mh] = opt.w ? vconvDims(opt.w, opt.h) : (r ? [Math.round(r * 16 / 9), r] : [1920, 1080]);
  const VQ = VCONV.q; VCONV.q = opt.q || 'mid';
  const maxr = Math.round(vconvBitrate(mw, mh, 30) * 1.3);
  VCONV.q = VQ;
  const data = await ffmpegRun(file, [...vf, '-c:v', 'libx264', '-preset', 'superfast', '-crf', String(crf), '-maxrate', String(maxr), '-bufsize', String(maxr * 2), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'], 'out.mp4', prog, '相容模式轉檔中（比較慢，請稍等）…');
  return new Blob([data], { type: 'video/mp4' });
}
async function ffmpegAudio(file, fmt, prog) {
  if (fmt === 'm4a') {
    const data = await ffmpegRun(file, ['-vn', '-c:a', 'aac', '-b:a', '160k'], 'out.m4a', prog, '相容模式取出聲音中…');
    return new Blob([data], { type: 'audio/mp4' });
  }
  // MP3：FFmpeg 先解成 WAV，再用 lamejs 壓成 MP3
  const wav = await ffmpegRun(file, ['-vn', '-ac', '2', '-ar', '44100', '-c:a', 'pcm_s16le'], 'out.wav', prog, '相容模式取出聲音中…');
  return vconvMp3(new File([wav], 'a.wav', { type: 'audio/wav' }), prog);
}
// 剪輯、拼圖加入瀏覽器解不開的影片：問要不要轉一份相容的再加入
const COMPAT_Q = [];
function offerCompat(f) {
  COMPAT_Q.push(f);
  if (COMPAT_Q.length > 1) return;
  const next = () => {
    const file = COMPAT_Q[0];
    if (!file) return;
    const card = $('#dlgCard'), done = () => { $('#dlg').hidden = true; COMPAT_Q.shift(); setTimeout(next, 50); };
    card.replaceChildren(h('h2', { text: '這支影片要先轉換' }),
      h('p', { text: '「' + file.name + '」的格式（多半是 iPhone 的 HEVC）這個瀏覽器播放不了。可以用「相容模式」在你的裝置上轉成一般的 MP4 再加入，畫質幾乎一樣。' }),
      h('p', { class: 'hint', text: '第一次要下載約 31MB 的轉檔程式；轉換時間大約是影片長度的 1～3 倍，轉的時候可以繼續做別的事。' }),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', text: '不要', onclick: done }),
        h('button', { class: 'btn primary', text: '轉換後加入', onclick: async () => {
          $('#dlg').hidden = true;
          if (VP.busy) { toast('上一個處理還在進行，請等它完成再試一次'); COMPAT_Q.shift(); setTimeout(next, 50); return; }
          VP.busy = true; VP.cancel = false;
          const t0 = performance.now();
          try {
            const b = await ffmpegTranscode(file, { res: 1080, q: 'high' }, (p, lb) => aiStatus(lb.replace('…', '') + '（' + Math.round(p * 100) + '%）' + vpEta(t0, p), p));
            aiStatus(null);
            VP.busy = false;
            const nf = new File([b], file.name.replace(/\.[^.]+$/, '') + '.mp4', { type: 'video/mp4' });
            if (MODE === 'collage' && typeof addCollageFiles === 'function') await addCollageFiles([nf]);
            else await addMedia([nf]);
            toast('已轉換並加入「' + nf.name + '」', 4000);
          } catch (e) {
            aiStatus(null);
            if (e.message !== 'cancelled') toast(e.message === 'ffload' ? '下載不到相容模式的轉檔程式，請確認網路後再試一次' : e.message === 'ffmem' ? '影片太大（超過 1.5GB），相容模式轉不了' : '相容模式也轉不了這支影片', 6000);
          }
          VP.busy = false;
          COMPAT_Q.shift(); setTimeout(next, 50);
        } })));
    $('#dlg').hidden = false;
  };
  next();
}

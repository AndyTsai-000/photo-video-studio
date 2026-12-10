// 付費軟體級的剪輯功能：
//   影片美顏加上瘦臉、大眼（每一格自動找臉）；調色檔（LUT）
//   AI 畫質提升（Real-ESRGAN 每格放大）、補幀到 60 格（RIFE）
//   翻譯配音：字幕翻成外語 → AI 聲音念 → 可保留背景音
//   AI 去浮水印：框住的位置每一格用 LaMa 補背景
// 美顏、瘦臉大眼、調色檔在同一個 WebGL 步驟裡做完（每格 1 次）

// ── 影片每一格的臉（MediaPipe，只找最大的一張）──
const VF = { lm: null, loading: false, failed: false, cache: new Map(), last: null, lastRun: 0 };
async function vfLoad() {
  if (VF.lm || VF.loading || VF.failed) return;
  VF.loading = true;
  try {
    const v = await mpVision();
    VF.lm = await v.FaceLandmarker.createFromOptions(PRO.files, { baseOptions: { modelAssetPath: FACE_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', numFaces: 1, minFaceDetectionConfidence: 0.4, minFacePresenceConfidence: 0.4 });
    if (MODE === 'video') drawFrame();
  } catch (e) { VF.failed = true; aiErrorToast(e); }
  VF.loading = false;
}
function vfFaces(c, w, hh) {
  if (!VF.lm) { vfLoad(); return null; }
  const el = c.el, t = c.kind === 'video' ? el.currentTime : 0, key = elId(el) + '|' + t.toFixed(3) + '|' + w;
  if (VF.cache.has(key)) return VF.cache.get(key);
  // 預覽播放時最多每 1/20 秒找一次（找臉要 10～20 毫秒），匯出時每一格都找
  const now = performance.now();
  if (V.playing && !V.exporting && VF.last && VF.last.el === el && now - VF.lastRun < 50) return VF.last.f;
  VF.lastRun = now;
  const sw = c.kind === 'video' ? el.videoWidth : el.width, sh = c.kind === 'video' ? el.videoHeight : el.height, k = Math.min(1, 480 / Math.max(sw, sh));
  if (!VF.small) VF.small = mk(4, 4);
  const s = VF.small, sx = s.getContext('2d', { willReadFrequently: true });
  if (s.width !== Math.round(sw * k) || s.height !== Math.round(sh * k)) { s.width = Math.round(sw * k); s.height = Math.round(sh * k); }
  sx.drawImage(el, 0, 0, s.width, s.height);
  let f = null;
  try { const res = VF.lm.detect(s); const lm = res.faceLandmarks && res.faceLandmarks[0]; if (lm) f = lm.map(p => ({ x: p.x * w, y: p.y * hh })); } catch (e) { f = null; }
  // 跟上一格時間很近就混一點上一格的位置，臉的形狀才不會抖
  if (f && VF.last && VF.last.f && VF.last.el === el && VF.last.w === w && Math.abs(VF.last.t - t) < 0.15 && Math.abs(VF.last.t - t) > 0) f = f.map((p, i) => ({ x: p.x * 0.65 + VF.last.f[i].x * 0.35, y: p.y * 0.65 + VF.last.f[i].y * 0.35 }));
  VF.last = { el, t, f, w };
  if (VF.cache.size > 400) VF.cache.clear();
  VF.cache.set(key, f);
  return f;
}
// 瘦臉、大眼的推移（跟修圖的五官微調同一套算法）
function vidFaceOps(f, slim, eye) {
  const fw = dist(f[234], f[454]), top = f[10], chin = f[152], fh = dist(top, chin), ops = [];
  const ax = { x: (chin.x - top.x) / fh, y: (chin.y - top.y) / fh };
  if (eye) for (const [c, a, b] of [[468, 33, 133], [473, 362, 263]]) ops.push({ t: 0, x: f[c].x, y: f[c].y, r: dist(f[a], f[b]) * 1.05, a: eye / 100 * 0.2 });
  if (slim) {
    const mid = q => { const t = (q.x - top.x) * ax.x + (q.y - top.y) * ax.y; return { x: top.x + ax.x * t, y: top.y + ax.y * t }; };
    for (const [i, wgt] of [[93, 0.5], [132, 1], [58, 1], [172, 0.9], [136, 0.55], [150, 0.3], [323, 0.5], [361, 1], [288, 1], [397, 0.9], [365, 0.55], [379, 0.3]]) {
      const q = f[i], m = mid(q), d = dist(q, m) || 1, amt = fw * 0.05 * wgt * slim / 100;
      ops.push({ t: 1, x: q.x, y: q.y, r: fw * 0.13, vx: (m.x - q.x) / d * amt, vy: (m.y - q.y) / d * amt });
    }
  }
  return ops;
}

// ── 每格後製（WebGL）：瘦臉大眼 → 保邊磨皮、美白 → 調色檔 ──
const PF = { gl: null, cv: null, failed: false, key: '', lutFor: null };
const PF_FS = `precision highp float;
uniform sampler2D u; uniform sampler2D lt; uniform vec2 px, px2, sz; uniform float sm, wh, ln, la, sh, dn; uniform int no; uniform vec4 oa[16]; uniform vec4 ob[16];
varying vec2 v;
float skin(vec3 c) {
  float y = dot(c, vec3(.299, .587, .114)), cb = (c.b - y) * .564 + .5, cr = (c.r - y) * .713 + .5;
  float a = smoothstep(.36, .41, cr) * (1. - smoothstep(.60, .66, cr));
  float b = smoothstep(.28, .33, cb) * (1. - smoothstep(.50, .55, cb));
  return a * b * smoothstep(.12, .25, y);
}
vec2 warp(vec2 q) {
  vec2 d = vec2(0.);
  for (int i = 0; i < 16; i++) {
    if (i >= no) break;
    vec4 a = oa[i], b = ob[i];
    if (a.w < .5) { vec2 e = q - a.xy; float r2 = dot(e, e), R2 = a.z * a.z; if (r2 < R2) { float t = 1. - r2 / R2; d += e * (-b.z * t * t); } }
    else { vec2 e = q - a.xy - b.xy; float w = exp(-dot(e, e) / (2. * a.z * a.z)); d -= b.xy * w; }
  }
  return q + d;
}
vec3 lut3(vec3 c) {
  float n = ln; vec3 s = clamp(c, 0., 1.) * (n - 1.);
  float b0 = floor(s.b), b1 = min(n - 1., b0 + 1.), f = s.b - b0;
  vec2 p0 = vec2((s.r + .5 + b0 * n) / (n * n), (s.g + .5) / n), p1 = vec2((s.r + .5 + b1 * n) / (n * n), (s.g + .5) / n);
  return mix(texture2D(lt, p0).rgb, texture2D(lt, p1).rgb, f);
}
void main() {
  vec2 sv = no > 0 ? warp(v * sz) / sz : v;
  vec3 c = texture2D(u, sv).rgb;
  if (sh > 0. || dn > 0.) {
    // 快速清晰：保邊降噪（相近顏色才平均）＋銳利化（加回細節）
    vec3 acc2 = c, bl = vec3(0.); float ws2 = 1.;
    for (int i = 0; i < 12; i++) {
      float a = float(i) * 2.39996, r = 1. + float(i) * .25;
      vec3 s = texture2D(u, sv + vec2(cos(a), sin(a)) * r * px2).rgb;
      float d = distance(s, c), w = exp(-d * d * 40.);
      acc2 += s * w; ws2 += w; bl += s;
    }
    bl /= 12.;
    vec3 den = mix(c, acc2 / ws2, dn);
    c = clamp(den + (den - bl) * sh * 1.6, 0., 1.);
  }
  if (sm > 0. || wh > 0.) {
    float k = skin(c);
    vec3 acc = c; float ws = 1.;
    for (int i = 0; i < 16; i++) {
      float a = float(i) * 2.39996, r = (1.5 + float(i) * .45);
      vec3 s = texture2D(u, sv + vec2(cos(a), sin(a)) * r * px).rgb;
      float d = distance(s, c), w = exp(-d * d * 60.);
      acc += s * w; ws += w;
    }
    vec3 o2 = mix(c, acc / ws, clamp(sm * k * 1.15, 0., 1.));
    o2 = mix(o2, 1. - (1. - o2) * (1. - .28 * wh), k * wh);
    c = mix(o2, vec3(dot(o2, vec3(.333))), k * wh * .08);
  }
  if (la > 0.) c = mix(c, lut3(c), la);
  gl_FragColor = vec4(c, 1.);
}`;
function pfInit() {
  const cv = document.createElement('canvas'), gl = cv.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: false, antialias: false });
  if (!gl) throw new Error('no webgl');
  const sh = (t, src) => { const s2 = gl.createShader(t); gl.shaderSource(s2, src); gl.compileShader(s2); if (!gl.getShaderParameter(s2, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s2)); return s2; };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, 'attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x * .5 + .5, .5 - p.y * .5); gl_Position = vec4(p, 0., 1.); }'));
  gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, PF_FS));
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error('link');
  gl.useProgram(pr);
  const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k2, v2] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k2, v2); return t; };
  gl.activeTexture(gl.TEXTURE1); PF.lutTex = tex();
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array(3));
  gl.activeTexture(gl.TEXTURE0); PF.frameTex = tex();
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  const U = n => gl.getUniformLocation(pr, n);
  PF.u = { u: U('u'), lt: U('lt'), px: U('px'), px2: U('px2'), sh: U('sh'), dn: U('dn'), sz: U('sz'), sm: U('sm'), wh: U('wh'), ln: U('ln'), la: U('la'), no: U('no'), oa: U('oa'), ob: U('ob') };
  gl.uniform1i(PF.u.u, 0); gl.uniform1i(PF.u.lt, 1);
  PF.gl = gl; PF.cv = cv;
}
// 調色檔換成 WebGL 能讀的平面貼圖：寬 n×n、高 n，第 b 片放在 x = b×n 的位置
function pfLut(lut) {
  if (PF.lutFor === lut.d) return;
  const n = lut.n, d = lut.d, t = new Uint8Array(n * n * n * 3);
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) {
    const s = ((b * n + g) * n + r) * 3, o = (g * n * n + b * n + r) * 3;
    t[o] = d[s]; t[o + 1] = d[s + 1]; t[o + 2] = d[s + 2];
  }
  const gl = PF.gl;
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, PF.lutTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, n * n, n, 0, gl.RGB, gl.UNSIGNED_BYTE, t);
  gl.activeTexture(gl.TEXTURE0);
  PF.lutFor = d;
}
function clipPostFrame(c) {
  const b = c.beauty || {}, lut = c.lut && c.lut.amt > 0 ? c.lut : null, shape = (b.slim || 0) + (b.eye || 0) > 0, cl = c.clar || {};
  if (!b.smooth && !b.white && !shape && !lut && !cl.sh && !cl.dn) return null;
  if (PF.failed) return typeof beautyFrame === 'function' && (b.smooth || b.white) ? beautyFrame(c) : null;
  try {
    if (!PF.gl) pfInit();
    const el = c.el, sw = c.kind === 'video' ? el.videoWidth : el.width, sh = c.kind === 'video' ? el.videoHeight : el.height;
    if (!sw || !sh || (c.kind === 'video' && el.readyState < 2)) return null;
    const k = Math.min(1, 1440 / Math.max(sw, sh)), w = Math.round(sw * k), hh = Math.round(sh * k);
    const f = shape ? vfFaces(c, w, hh) : null, ops = f ? vidFaceOps(f, b.slim || 0, b.eye || 0) : [];
    const key = elId(el) + '|' + (c.kind === 'video' ? el.currentTime : 0) + '|' + (b.smooth || 0) + '|' + (b.white || 0) + '|' + (b.slim || 0) + '|' + (b.eye || 0) + '|' + ops.length + '|' + (f ? f[1].x.toFixed(1) : '') + '|' + (lut ? lut.name + lut.amt : '') + '|' + (cl.sh || 0) + '/' + (cl.dn || 0) + '|' + w;
    if (key === PF.key) return PF.cv;
    const gl = PF.gl;
    if (PF.cv.width !== w || PF.cv.height !== hh) { PF.cv.width = w; PF.cv.height = hh; }
    gl.viewport(0, 0, w, hh);
    gl.bindTexture(gl.TEXTURE_2D, PF.frameTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, el);
    if (lut) { pfLut(lut); gl.uniform1f(PF.u.ln, lut.n); }
    gl.uniform1f(PF.u.la, lut ? lut.amt / 100 : 0);
    const r = Math.max(1, Math.max(w, hh) / 1280) * (0.6 + (b.smooth || 0) / 100 * 0.9);
    gl.uniform2f(PF.u.px, r / w, r / hh); gl.uniform2f(PF.u.sz, w, hh);
    const r2 = Math.max(1, Math.max(w, hh) / 1280);
    gl.uniform2f(PF.u.px2, r2 / w, r2 / hh); gl.uniform1f(PF.u.sh, (cl.sh || 0) / 100); gl.uniform1f(PF.u.dn, (cl.dn || 0) / 100);
    gl.uniform1f(PF.u.sm, (b.smooth || 0) / 100); gl.uniform1f(PF.u.wh, (b.white || 0) / 100);
    const A = new Float32Array(64), B = new Float32Array(64), n = Math.min(16, ops.length);
    for (let i = 0; i < n; i++) {
      const o = ops[i];
      A.set([o.x, o.y, o.r, o.t], i * 4);
      B.set(o.t ? [o.vx, o.vy, 0, 0] : [0, 0, o.a, 0], i * 4);
    }
    gl.uniform1i(PF.u.no, n); gl.uniform4fv(PF.u.oa, A); gl.uniform4fv(PF.u.ob, B);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    PF.key = key;
    return PF.cv;
  } catch (e) { console.warn(e); PF.failed = true; return null; }
}
// 美顏面板：磨皮、美白之外多了瘦臉、大眼
beautyPanel = function (root, clip) {
  const b = { smooth: 0, white: 0, slim: 0, eye: 0, ...(clip.beauty || {}) }, on = b.smooth || b.white || b.slim || b.eye;
  const el = group(root, 'clip.beauty', '美顏（磨皮、美白、瘦臉、大眼）' + (on ? '（已開啟）' : ''));
  const set = (k, v) => { clip.beauty = { ...b, ...(clip.beauty || {}), [k]: v }; if ((k === 'slim' || k === 'eye') && v) vfLoad(); drawFrame(); };
  for (const [k, label] of [['smooth', '磨皮'], ['white', '美白'], ['slim', '瘦臉'], ['eye', '大眼']]) slider(el, { label, min: 0, max: 100, value: b[k], def: 0, onInput: v => set(k, v), onEnd: vCommit });
  el.append(h('div', { class: 'chips' },
    h('button', { class: 'btn', text: '一鍵美顏', onclick: () => { clip.beauty = { smooth: 55, white: 30, slim: 35, eye: 25 }; vfLoad(); vPanel(); drawFrame(); vCommit(); } }),
    h('button', { class: 'btn', text: '套用到全部片段', onclick: () => { for (const x of V.clips) x.beauty = { ...(clip.beauty || b) }; drawFrame(); vCommit(); toast('全部片段都套用了一樣的美顏'); } })));
  el.append(h('p', { class: 'hint', text: '瘦臉、大眼會每一格自動找臉跟著調整（第一次要下載臉部模型）。只柔化皮膚，眼睛、頭髮、背景的細節會保留。' }));
};

// ── 片段面板：調色檔、畫質提升、AI 去浮水印 ──
{
  const _vPanel = vPanel;
  vPanel = function () { _vPanel(); try { paidClipPanel(); } catch (e) { console.warn(e); } };
}
function paidClipPanel() {
  const clip = V.sel && !V.selText && !V.selVoice && !V.selOver ? V.clips.find(c => c.id === V.sel) : null;
  if (!clip || MODE !== 'video') return;
  const det = $$('#videoPanel details.group').find(d => (d.querySelector('summary') || {}).textContent === '濾鏡與色彩');
  if (!det) return;
  const body = det.querySelector('.group-body');
  body.append(h('h3', { text: '調色檔（LUT）' + (clip.lut ? '：' + clip.lut.name : '') }));
  const setLut = l => { clip.lut = l ? { ...l, amt: clip.lut ? clip.lut.amt : 100 } : null; GROUP_OPEN['clip.filter'] = true; vPanel(); drawFrame(); vCommit(); };
  body.append(h('button', { class: 'btn wide', text: '匯入 .cube 調色檔', onclick: async () => { const l = await importLut(); if (l) setLut(l); } }));
  lutChips(body, clip.lut, setLut);
  if (clip.lut) {
    slider(body, { label: '調色強度', min: 0, max: 100, value: clip.lut.amt, def: 100, fmt: v => v + '%', onInput: v => { clip.lut = { ...clip.lut, amt: v }; drawFrame(); }, onEnd: vCommit });
    if (V.clips.length > 1) body.append(h('button', { class: 'btn', text: '套用到全部片段', onclick: () => { for (const x of V.clips) x.lut = { ...clip.lut }; drawFrame(); vCommit(); toast('全部片段都套用了「' + clip.lut.name + '」'); } }));
  }
}
{
  const _smart = smartPanel;
  smartPanel = function (root, clip) {
    _smart(root, clip);
    const cl = { sh: 0, dn: 0, ...(clip.clar || {}) };
    const el = group(root, 'clip.hq', '畫質（快速清晰、AI 提升、60 格）' + (cl.sh || cl.dn ? '（已開啟）' : ''));
    const setCl = (k, v) => { clip.clar = { ...cl, ...(clip.clar || {}), [k]: v }; drawFrame(); };
    slider(el, { label: '清晰', min: 0, max: 100, value: cl.sh, def: 0, onInput: v => setCl('sh', v), onEnd: vCommit });
    slider(el, { label: '降噪', min: 0, max: 100, value: cl.dn, def: 0, onInput: v => setCl('dn', v), onEnd: vCommit });
    el.append(h('div', { class: 'chips' },
      h('button', { class: 'btn', text: '快速清晰', title: '馬上套用，不用等', onclick: () => { clip.clar = { sh: 55, dn: 35 }; vPanel(); drawFrame(); vCommit(); } }),
      h('button', { class: 'btn', text: '套用到全部片段', onclick: () => { for (const x of V.clips) x.clar = { ...(clip.clar || cl) }; drawFrame(); vCommit(); toast('全部片段都套用了一樣的清晰度'); } })));
    if (clip.kind !== 'video') { el.append(h('p', { class: 'hint', text: '馬上套用、不用等，預覽和匯出都有效果。' })); return; }
    el.append(h('h3', { text: '更模糊的舊影片：AI 處理（要等一下）' }));
    el.append(h('div', { class: 'btn-row two' },
      h('button', { class: 'btn', text: 'AI 畫質提升', title: '模糊、解析度低的影片變清楚', onclick: () => upscaleClip(clip) }),
      h('button', { class: 'btn', text: '補幀到 60 格', title: '每兩格中間用 AI 補一格，動作更順', onclick: () => smooth60Clip(clip) })));
    el.append(h('p', { class: 'hint', text: '「快速清晰」馬上套用；AI 畫質提升適合 720p 以下的舊影片，補幀適合動作多的畫面，這兩個會重新產生這一段，處理時可以繼續剪別的地方。' }));
  };
}
{
  const _blur = blurPanel;
  blurPanel = function (root, clip) {
    _blur(root, clip);
    const B = clip.blur, fixed = B && (B.boxes || []).some(t => t.fixed);
    if (!fixed || clip.kind !== 'video' || (VP.pick && VP.pick.clip === clip)) return;
    const body = $$('details.group', root).map(d => d.querySelector('.group-body')).pop();
    if (!body) return;
    body.append(h('button', { class: 'btn primary wide', text: 'AI 去除浮水印（補得更自然）', title: '固定位置的框，每一格用 AI 補上背景', onclick: () => dewmClip(clip) }));
  };
}

// ── AI 畫質提升：每一格用 Real-ESRGAN 放大 4 倍，再縮到 1080p ──
// 有沒有顯示卡可以加速：第一次要問瀏覽器（可能要幾秒），結果記下來
let GPU_OK = null;
function gpuAvailable() {
  if (!GPU_OK) GPU_OK = (async () => { try { return !!(navigator.gpu && await navigator.gpu.requestAdapter()); } catch (e) { return false; } })();
  return GPU_OK;
}
async function upscaleClip(c) {
  if (c.kind !== 'video') { toast('照片請用修圖的「AI 修復」提升畫質'); return; }
  if (!canReencode() || vpBusy()) return;
  const sw = c.el.videoWidth, sh = c.el.videoHeight;
  if (Math.min(sw, sh) >= 1000) { toast('這段影片已經是 1080p 的高畫質了，不需要再提升', 4500); return; }
  const mob = isTouchDevice();
  if (!mob && GPU_OK === null) aiStatus('正在準備 AI 畫質提升…', 0);
  const gpu = !mob && await gpuAvailable(), maxLen = mob ? 5 : gpu ? 30 : 10, len = c.out - c.in;
  if (!VP.busy) aiStatus(null);
  if (len > maxLen + 0.05) { toast('AI 畫質提升一次最多 ' + maxLen + ' 秒，請先把片段修剪短一點或分割', 5500); return; }
  pause();
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  try {
    const v = await vpVideo(c), fps = 30, n = Math.max(1, Math.round(len * fps));
    // 模型的輸入：手機或沒有顯示卡時小一點，不然太慢
    const inL = Math.min(Math.max(sw, sh), mob ? 480 : gpu ? 720 : 640), ki = inL / Math.max(sw, sh);
    const iw = Math.round(sw * ki), ih = Math.round(sh * ki);
    const ko = Math.min(1920 / Math.max(iw * 4, ih * 4), 1), ow = Math.round(iw * 4 * ko / 2) * 2, oh = Math.round(ih * 4 * ko / 2) * 2;
    const inp = mk(iw, ih), ix = inp.getContext('2d', { willReadFrequently: true }), out = mk(ow, oh), ox = out.getContext('2d');
    ix.imageSmoothingQuality = 'high'; ox.imageSmoothingQuality = 'high';
    const pcm = await clipPcm(c), enc = await mp4Writer(ow, oh, fps, !!pcm);
    let ep = '';
    try {
      for (let i = 0; i < n; i++) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, c.in + (i + 0.5) / fps);
        ix.drawImage(v, 0, 0, iw, ih);
        const t = tensorFrom(inp, '01');
        const m = await aiCall({ type: 'run', url: MODEL_DIR + 'esrgan_x4.onnx', quiet: true, gpu: !mob, feeds: { input: { data: t, dims: [1, 3, ih, iw] } } }, [t.buffer]);
        ep = m.ep || ep;
        const o = m.out.output;
        ox.drawImage(canvasFrom(o.data, o.dims[3], o.dims[2], '01'), 0, 0, ow, oh);
        await enc.add(out);
        const p = (i + 1) / n;
        aiStatus('AI 正在提升每一格的畫質（' + (i + 1) + '／' + n + '）' + (ep === 'webgpu' ? '，用顯示卡加速' : '') + '…' + vpEta(t0, p), p);
      }
    } finally { vpDrop(v); }
    const buf = await enc.finish(pcm);
    aiStatus(null);
    await replaceClip(c, buf, '高畫質_' + c.name.replace(/\.[^.]+$/, '') + '.mp4', t => { t.at = Math.max(0, t.at - c.in); return true; });
    toast('畫質提升完成（' + ow + '×' + oh + '）。不滿意可以按復原。', 5000);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') { if (/load|http|busy|AI|session|run/i.test(e.message)) aiErrorToast(e); else toast('畫質提升失敗：這個影片格式沒辦法逐格讀取，或瀏覽器不支援影片編碼。', 6000); }
  }
  VP.busy = false;
}

// ── 補幀到 60 格：原本的每一格保留原畫質，中間那格用 RIFE 補 ──
async function smooth60Clip(c) {
  if (c.kind !== 'video') { toast('補幀只能用在影片片段'); return; }
  if (!canReencode() || vpBusy()) return;
  const mob = isTouchDevice(), len = c.out - c.in, maxLen = mob ? 5 : 15;
  if (len > maxLen + 0.05) { toast('補幀一次最多 ' + maxLen + ' 秒，請先把片段修剪短一點或分割', 5000); return; }
  pause();
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  try {
    const v = await vpVideo(c), fps = 30, n = Math.max(2, Math.round(len * fps));
    const sw = v.videoWidth, sh = v.videoHeight, ko = Math.min(1, 1920 / Math.max(sw, sh)), w = Math.round(sw * ko / 2) * 2, hh = Math.round(sh * ko / 2) * 2;
    const L = mob ? 480 : 960, k = Math.min(1, L / Math.max(sw, sh));
    const W32 = Math.max(32, Math.round(sw * k / 32) * 32), H32 = Math.max(32, Math.round(sh * k / 32) * 32);
    const grab = mk(W32, H32), gx = grab.getContext('2d', { willReadFrequently: true }), mid = mk(W32, H32), out = mk(w, hh), ox = out.getContext('2d');
    gx.imageSmoothingQuality = 'high'; ox.imageSmoothingQuality = 'high';
    const pcm = await clipPcm(c), enc = await mp4Writer(w, hh, 60, !!pcm);
    let prev = null, ep = '';
    try {
      for (let i = 0; i < n; i++) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, c.in + (i + 0.5) / fps);
        gx.drawImage(v, 0, 0, W32, H32);
        const cur = tensorOf(grab);
        if (prev) {
          const a = prev.slice(), b = cur.slice();
          const m = await aiCall({ type: 'run', url: MODEL_DIR + 'rife.onnx', quiet: true, gpu: !mob, feeds: { img0: { data: a, dims: [1, 3, H32, W32] }, img1: { data: b, dims: [1, 3, H32, W32] }, timestep: { data: new Float32Array([0.5]), dims: [1] } } }, [a.buffer, b.buffer]);
          ep = m.ep || ep;
          ox.drawImage(canvasOf(m.out.output.data, W32, H32, mid), 0, 0, w, hh);
          await enc.add(out);
        }
        ox.drawImage(v, 0, 0, w, hh);
        await enc.add(out);
        prev = cur;
        const p = (i + 1) / n;
        aiStatus('AI 正在補出中間的畫面（' + (i + 1) + '／' + n + '）' + (ep === 'webgpu' ? '，用顯示卡加速' : '') + '…' + vpEta(t0, p), p);
      }
      await enc.add(out);   // 最後補一格，長度剛好跟原本一樣
    } finally { vpDrop(v); }
    const buf = await enc.finish(pcm);
    aiStatus(null);
    await replaceClip(c, buf, '60格_' + c.name.replace(/\.[^.]+$/, '') + '.mp4', t => { t.at = Math.max(0, t.at - c.in); return true; });
    if (EXP.video.fps !== '60') { EXP.video.fps = '60'; saveExp(); }
    toast('已補到每秒 60 格，匯出也改成 60 格了。不滿意可以按復原。', 5500);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') { if (/load|http|busy|AI|session|run/i.test(e.message)) aiErrorToast(e); else toast('補幀失敗：這個影片格式沒辦法逐格讀取，或瀏覽器不支援影片編碼。', 6000); }
  }
  VP.busy = false;
}

// ── AI 去浮水印：框住的固定位置，每一格用 LaMa 補背景 ──
async function dewmClip(c) {
  if (!canReencode() || vpBusy()) return;
  const rects = ((c.blur && c.blur.boxes) || []).filter(t => t.fixed).map(t => t.list[0]);
  if (!rects.length) { toast('先框選浮水印的位置，選「固定位置」'); return; }
  const mob = isTouchDevice(), len = c.out - c.in, maxLen = mob ? 8 : 30;
  if (len > maxLen + 0.05) { toast('AI 去浮水印一次最多 ' + maxLen + ' 秒，請先把片段修剪短一點或分割。比較長的影片可以直接用「抹除」，不用等。', 6500); return; }
  pause();
  VP.busy = true; VP.cancel = false;
  const t0 = performance.now();
  aiStatus('正在準備去浮水印…', 0);
  try {
    const v = await vpVideo(c), fps = 30, n = Math.max(1, Math.round(len * fps)), N = 512;
    const sw = v.videoWidth, sh = v.videoHeight, ko = Math.min(1, 1920 / Math.max(sw, sh)), w = Math.round(sw * ko / 2) * 2, hh = Math.round(sh * ko / 2) * 2;
    const F = mk(w, hh), fx = F.getContext('2d', { willReadFrequently: true });
    fx.imageSmoothingQuality = 'high';
    // 每個框：周圍取一塊正方形給模型參考
    const jobs = rects.map(r => {
      const bx = r[0] * w, by = r[1] * hh, bw = r[2] * w, bh = r[3] * hh;
      const side = Math.round(Math.min(Math.min(w, hh), Math.max(bw, bh) * 2.4 + 48));
      const cx = Math.round(clamp(bx + bw / 2 - side / 2, 0, w - side)), cy = Math.round(clamp(by + bh / 2 - side / 2, 0, hh - side));
      const sc = N / side, pad = 4, hole = new Uint8Array(N * N);
      const hx0 = Math.max(0, Math.floor((bx - cx - pad) * sc)), hy0 = Math.max(0, Math.floor((by - cy - pad) * sc)), hx1 = Math.min(N, Math.ceil((bx + bw - cx + pad) * sc)), hy1 = Math.min(N, Math.ceil((by + bh - cy + pad) * sc));
      for (let y = hy0; y < hy1; y++) for (let x = hx0; x < hx1; x++) hole[y * N + x] = 1;
      // 貼回去用的柔邊遮罩（原尺寸）
      const m = mk(side, side), mx = m.getContext('2d');
      if (HAS_FILTER) mx.filter = 'blur(' + Math.max(1, side * 0.006).toFixed(1) + 'px)';
      mx.fillStyle = '#fff'; mx.fillRect(hx0 / sc - 1, hy0 / sc - 1, (hx1 - hx0) / sc + 2, (hy1 - hy0) / sc + 2);
      return { cx, cy, side, hole, mask: m, inC: mk(N, N) };
    });
    // 看浮水印周圍的畫面動多少決定 AI 要多久算一次：幾乎不動就沿用上一次的結果，動得多才算得密；
    // 中間的格子用前後兩次結果淡入淡出，畫面比較不會閃
    const MAXGAP = mob ? 8 : 15, SIG = 16, sigC = mk(SIG, SIG), sigX = sigC.getContext('2d', { willReadFrequently: true });
    const sigOf = g => jobs.map(J => { sigX.drawImage(g, J.cx, J.cy, J.side, J.side, 0, 0, SIG, SIG); return sigX.getImageData(0, 0, SIG, SIG).data.slice(); });
    const sigDiff = (a, b) => { let d = 0, n2 = 0; a.forEach((x, k) => { for (let q = 0; q < x.length; q += 4) { d += Math.abs(x[q] - b[k][q]) + Math.abs(x[q + 1] - b[k][q + 1]) + Math.abs(x[q + 2] - b[k][q + 2]); n2 += 3; } }); return d / n2; };
    const fillAt = async () => {
      const out = [];
      for (const J of jobs) {
        const ix = J.inC.getContext('2d', { willReadFrequently: true });
        ix.imageSmoothingQuality = 'high';
        ix.drawImage(F, J.cx, J.cy, J.side, J.side, 0, 0, N, N);
        const id = ix.getImageData(0, 0, N, N);
        const m = await aiCall({ type: 'inpaint', quiet: true, data: id.data.buffer, mask: J.hole.buffer.slice(0) }, [id.data.buffer]);
        ix.putImageData(new ImageData(new Uint8ClampedArray(m.data), N, N), 0, 0);
        const comp = mk(J.side, J.side), cx2 = comp.getContext('2d');
        cx2.imageSmoothingQuality = 'high';
        cx2.drawImage(J.inC, 0, 0, J.side, J.side);
        cx2.globalCompositeOperation = 'destination-in'; cx2.drawImage(J.mask, 0, 0);
        out.push(comp);
      }
      return out;
    };
    const pcm = await clipPcm(c), enc = await mp4Writer(w, hh, fps, !!pcm);
    const pending = [];
    let prevKey = -1, prevFill = null, keySig = null, done = 0, aiRuns = 0;
    const emit = async (frame, a, b, t) => {
      fx.drawImage(frame, 0, 0);
      jobs.forEach((J, k) => {
        if (a) fx.drawImage(a[k], J.cx, J.cy);
        if (b && b !== a && t > 0) { fx.globalAlpha = a ? t : 1; fx.drawImage(b[k], J.cx, J.cy); fx.globalAlpha = 1; }
      });
      await enc.add(F);
      done++;
    };
    try {
      for (let i = 0; i < n; i++) {
        if (VP.cancel) throw new Error('cancelled');
        await vpSeek(v, c.in + (i + 0.5) / fps);
        const g = mk(w, hh); g.getContext('2d').drawImage(v, 0, 0, w, hh);
        const sig = sigOf(g), gap = i - prevKey, diff = keySig ? sigDiff(sig, keySig) : 999;
        pending.push([i, g]);
        // 什麼時候要再請 AI 算一次：第一格、畫面跟上次算的時候差很多、或隔太久
        const moved = diff > 5, key = i === 0 || i === n - 1 || gap >= MAXGAP || (moved && gap >= 2);
        if (!key) continue;
        let fill;
        if (prevFill && diff < 1.5) fill = prevFill;   // 幾乎沒動：直接沿用，不用再算
        else { fx.drawImage(g, 0, 0); fill = await fillAt(); aiRuns++; keySig = sig; }
        for (const [k2, gg] of pending) await emit(gg, prevFill, fill, prevKey < 0 ? 1 : (k2 - prevKey) / (i - prevKey));
        pending.length = 0;
        prevKey = i; prevFill = fill;
        const p = done / n;
        aiStatus('AI 正在補上浮水印底下的畫面（' + done + '／' + n + '）…' + vpEta(t0, p), p);
      }
      VP.lastAiRuns = aiRuns;
    } finally { vpDrop(v); }
    const buf = await enc.finish(pcm);
    aiStatus(null);
    const other = ((c.blur && c.blur.boxes) || []).some(t => !t.fixed) || (c.blur && c.blur.faces);
    await replaceClip(c, buf, '去浮水印_' + c.name.replace(/\.[^.]+$/, '') + '.mp4', t => { t.at = Math.max(0, t.at - c.in); return true; });
    toast('浮水印去掉了。' + (other ? '原本的臉部打碼要再設定一次。' : '') + '不滿意可以按復原。', 5500);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') { if (/load|http|busy|AI|session|run|inpaint/i.test(e.message)) aiErrorToast(e); else toast('去浮水印失敗：這個影片格式沒辦法逐格讀取，或瀏覽器不支援影片編碼。', 6000); }
  }
  VP.busy = false;
}

// ── 翻譯配音 ──
const DUB = { lang: 'en', gender: 'f', bg: 'bg', busy: false };
const DUB_LANGS = [['en', '英文'], ['zh', '中文'], ['es', '西班牙文'], ['fr', '法文'], ['de', '德文']];
const TR_EXTRA = { es: ['es', '西班牙文', 'Spanish（Español）'], fr: ['fr', '法文', 'French（Français）'], de: ['de', '德文', 'German（Deutsch）'] };
function dubDialog() {
  const card = $('#dlgCard'), mob = isTouchDevice();
  if (mob && DUB.bg === 'bg') DUB.bg = 'mute';
  card.replaceChildren(h('h2', { text: '翻譯配音' }), h('p', { text: '把影片裡說的話翻成外語，用 AI 聲音念出來，字幕也會換成翻譯。還沒有字幕的話會先自動產生。' }), h('h3', { text: '翻成' }));
  chips(card, DUB_LANGS, DUB.lang, v => { DUB.lang = v; });
  card.append(h('h3', { text: '聲音' }));
  chips(card, [['f', '女聲'], ['m', '男聲']], DUB.gender, v => { DUB.gender = v; });
  card.append(h('h3', { text: '原本的聲音' }));
  chips(card, (mob ? [] : [['bg', '保留背景音（AI 去掉原本的人聲）']]).concat([['mute', '全部關掉'], ['low', '調小聲當背景']]), DUB.bg, v => { DUB.bg = v; });
  if (V.voices.some(x => x.dub)) card.append(h('button', { class: 'btn wide', text: '移除配音，還原原本的聲音', onclick: () => { $('#dlg').hidden = true; dubRemove(); } }));
  card.append(h('p', { class: 'hint', text: (window.claude && window.claude.use ? '翻譯由 Claude 處理；' : '翻譯用瀏覽器裡的 AI（第一次下載約 570MB）；') + 'AI 聲音第一次要下載語音模型（約 60MB）。' }),
    h('div', { class: 'actions' }, h('button', { class: 'btn', text: '取消', onclick: () => { $('#dlg').hidden = true; } }), h('button', { class: 'btn primary', text: '開始翻譯配音', onclick: () => { $('#dlg').hidden = true; dubVideo(); } })));
  $('#dlg').hidden = false;
}
async function dubRemove() {
  V.voices = V.voices.filter(x => { if (x.dub) { x.el.pause(); return false; } return true; });
  for (const c of V.clips) {
    if (c.dubVol != null) { c.vol = c.dubVol; delete c.dubVol; }
    if (c.dubSep) { delete c.dubSep; if (c.afx && c.afx.sep === 'mus' && V.clips.find(k => k.el === c.el) === c) await setClipAfx(c, { sep: 'none' }); }
  }
  V.capShow = 'orig';
  rebuildTL(); vPanel(); drawFrame(); vCommit();
  toast('已移除配音，還原原本的聲音');
}
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
async function dubVideo() {
  if (DUB.busy || vpBusy()) return;
  const vids = V.clips.filter(c => c.kind === 'video');
  if (!vids.length) { toast('要有影片片段才能翻譯配音'); return; }
  const voice = voiceFor(DUB.lang, DUB.gender);
  if (!voice) { toast('這個語言沒有 AI 聲音'); return; }
  pause();
  DUB.busy = true; VP.cancel = false;
  try {
    // 1. 字幕：沒有就先產生
    let autos = V.texts.filter(t => t.auto && t.text.trim());
    if (!autos.length) {
      for (const c of vids.filter((c, i, a) => a.findIndex(x => x.el === c.el) === i)) queueCaptions(c);
      toast('先聽影片的聲音產生字幕…', 3000);
      for (let i = 0; i < 2400 && (STT.job || STT.queue.length); i++) { if (VP.cancel) throw new Error('cancelled'); await sleepMs(250); }
      autos = V.texts.filter(t => t.auto && t.text.trim());
      if (!autos.length) { toast('影片裡沒有聽到說話的聲音，沒辦法配音', 5000); return; }
    }
    for (const c of vids) c.capOn = true;
    // 2. 翻譯（已經翻成同一種語言就不用再翻）
    if (V.trLang !== DUB.lang || autos.some(t => !t.tr)) {
      if (TR_EXTRA[DUB.lang] && !TR_LANGS.some(l => l[0] === DUB.lang)) TR_LANGS.push(TR_EXTRA[DUB.lang]);
      await translateCaptions(DUB.lang);
      autos = V.texts.filter(t => t.auto && t.text.trim());
      if (!autos.some(t => t.tr)) return;
    }
    // 3. 每句在整支影片的時間
    const items = [];
    for (const c of V.clips) {
      if (c.kind !== 'video') continue;
      const cs = clipStart(c);
      for (const t of V.texts) {
        if (t.clip !== c.id || !t.auto || !t.tr) continue;
        const sp = textLocal(t, c);
        if (sp) items.push({ s: cs + sp.s, e: cs + sp.e, text: t.tr.replace(/\n/g, ' ') });
      }
    }
    items.sort((a, b) => a.s - b.s);
    if (!items.length) { toast('沒有可以配音的字幕'); return; }
    // 4. 一句一句念（同一個語音模型重複用），太長就稍微加快，才對得上原本的時間
    aiStatus('正在準備語音…', 0);
    if (!AV.tts) AV.tts = await import(PIPER_URL);
    const lib = AV.tts;
    lib.TtsSession._instance = null;
    const session = await lib.TtsSession.create({ voiceId: voice.id, wasmPaths: PIPER_PATHS, progress: p => { if (p && p.total) aiStatus('第一次使用這個聲音，正在下載語音模型…（之後不用再下載）', p.loaded / p.total); } });
    const SR = 48000, start0 = items[0].s, total = Math.ceil((items[items.length - 1].e + 6 - start0) * SR), out = new Float32Array(total);
    let cursor = 0, maxEnd = 0;
    for (let i = 0; i < items.length; i++) {
      if (VP.cancel) throw new Error('cancelled');
      aiStatus('AI 正在念第 ' + (i + 1) + '／' + items.length + ' 句…', i / items.length);
      const it = items[i], say = DUB.lang === 'zh' ? await toSimp(it.text) : it.text;
      let pcm = await decodeMono48k(await session.predict(say));
      if (voice.shift !== 1) pcm = pitchShift(pcm, voice.shift);
      // 頭尾的空白去掉
      let a = 0, b = pcm.length - 1;
      while (a < b && Math.abs(pcm[a]) < 0.01) a++;
      while (b > a && Math.abs(pcm[b]) < 0.01) b--;
      pcm = pcm.subarray(Math.max(0, a - 960), Math.min(pcm.length, b + 2400));
      const next = items[i + 1], room = (next ? next.s : it.e + 1.2) - it.s - 0.06, dur = pcm.length / SR;
      if (dur > room && room > 0.3) pcm = timeStretch(pcm, Math.min(1.45, dur / room));
      const at = Math.max(Math.round((it.s - start0) * SR), cursor);
      for (let k = 0; k < pcm.length && at + k < total; k++) out[at + k] += pcm[k];
      cursor = at + pcm.length; maxEnd = Math.max(maxEnd, cursor);
    }
    aiStatus(null);
    // 5. 換掉原本的配音、處理原聲
    V.voices = V.voices.filter(x => { if (x.dub) { x.el.pause(); return false; } return true; });
    const name = '配音（' + DUB_LANGS.find(l => l[0] === DUB.lang)[1] + '）';
    const v = await addVoice(pcmToWav(out.subarray(0, maxEnd), SR), name, 'tts', start0, items.map(x => x.text).join(' '));
    v.dub = DUB.lang;
    const used = vids.filter(c => V.texts.some(t => t.clip === c.id && t.auto));
    for (const c of used) {
      if (c.dubVol == null) c.dubVol = c.vol;
      if (DUB.bg === 'mute') c.vol = 0;
      else if (DUB.bg === 'low') c.vol = Math.min(c.dubVol, 0.25);
      else c.vol = c.dubVol;
    }
    if (DUB.bg === 'bg') {
      for (const c of used.filter((c, i, a) => a.findIndex(x => x.el === c.el) === i)) {
        if (VP.cancel) break;
        c.dubSep = true;
        if (!(c.afx && c.afx.sep === 'mus')) await setClipAfx(c, { sep: 'mus' });
      }
    }
    V.capShow = 'tr';
    V.sel = V.selText = V.selOver = null; V.selVoice = null;
    rebuildTL(); vPanel(); drawFrame(); vCommit();
    seek(start0);
    toast('翻譯配音完成！字幕也換成翻譯了，按播放聽聽看。想還原可以再按一次「翻譯配音」選「移除配音」。', 7000);
  } catch (e) {
    aiStatus(null);
    if (e.message !== 'cancelled') toast('翻譯配音沒有完成：' + (/novoice/.test(e.message) ? '這個語言沒有 AI 聲音。' : '下載不到語音模型，請確認網路；在 Claude 頁面裡請改用獨立網址版本。'), 6500);
  } finally { DUB.busy = false; }
}
{
  const _tp = translatePanel;
  translatePanel = function (el) {
    _tp(el);
    el.append(h('h3', { text: '翻譯配音' }), h('button', { class: 'btn wide', text: '翻譯配音（換成外語發音）', onclick: dubDialog }));
  };
}

// ── 首頁快速開始 ──
function paidQuick(k, vids) {
  const first = vids[0];
  const openClip = (grp) => { V.sel = first.id; V.selText = V.selVoice = V.selOver = null; GROUP_OPEN[grp] = true; setPanelOff('video', false); rebuildTL(); vPanel(); };
  if (!vids.length) { toast('這個功能要用影片，請再加入一支影片'); return true; }
  if (k === 'dub') { dubDialog(); return true; }
  if (k === 'dewm') {
    openClip('clip.blur');
    startBoxPick(first);
    toast('把框拖到浮水印上（拉右下角改大小），再按右邊的「固定位置」', 6500);
    return true;
  }
  if (k === 'hq') { openClip('clip.hq'); toast('在右邊選「AI 畫質提升」或「補幀到 60 格」', 5000); return true; }
  return false;
}

// ── 長時間的處理可以縮小到角落，繼續剪輯；做完會通知 ──
{
  const bar = $('#aiBar'), mini = $('#aiMini');
  const _st = aiStatus;
  aiStatus = function (text, progress) {
    _st(text, progress);
    if (text == null) { bar.classList.remove('mini'); mini.hidden = true; return; }
    mini.hidden = !(VP.busy && MODE === 'video') || bar.classList.contains('mini');
    if (bar.classList.contains('mini')) bar.title = text;
  };
  mini.addEventListener('click', e => { e.stopPropagation(); bar.classList.add('mini'); mini.hidden = true; toast('在背景處理中，可以繼續剪其他片段；做好會通知你', 4000); });
  bar.addEventListener('click', e => { if (bar.classList.contains('mini') && e.target.id !== 'aiCancel') { bar.classList.remove('mini'); if (VP.busy) mini.hidden = false; } });
}

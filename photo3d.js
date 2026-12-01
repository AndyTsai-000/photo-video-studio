// 3D 立體動態照片（參考小影的「照片動起來」）：AI 估出照片每個地方的遠近，
// 播放時鏡頭慢慢平移／推進，近的東西移動得比遠的多，平面照片就有立體的視差感。
// 不是生成式 AI：畫面內容不變，只是依遠近重新取樣；只有獨立網址能下載景深模型。
const P3 = { depth: new WeakMap(), gl: null, tex: new Map(), busy: false };

// 一張照片算一次景深（約 2～5 秒），結果依照片本身記住，換模板重剪時不用重算
async function p3Prepare(c) {
  if (c.kind !== 'image') return null;
  if (P3.depth.has(c.el)) return P3.depth.get(c.el);
  const src = c.el, s = Math.min(1, 640 / Math.max(src.width, src.height));
  const sm = mk(Math.max(8, Math.round(src.width * s)), Math.max(8, Math.round(src.height * s))), x = sm.getContext('2d');
  x.drawImage(src, 0, 0, sm.width, sm.height);
  const id = x.getImageData(0, 0, sm.width, sm.height);
  const m = await aiCall({ type: 'depth', data: id.data.buffer, w: sm.width, h: sm.height }, [id.data.buffer], '正在分析照片的遠近…');
  const d = m.depth, n = m.w * m.h;
  // 用 2%～98% 的範圍正規化，少數極端值才不會把整張壓扁
  const sorted = Float32Array.from(d).sort(), lo = sorted[Math.floor(n * 0.02)], hi = sorted[Math.floor(n * 0.98)], k = hi > lo ? 1 / (hi - lo) : 0;
  const g = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) g[i] = clamp((d[i] - lo) * k, 0, 1) * 255;
  // 近的東西往外擴一點：邊緣拉扯時拉到的是背景，不會把人或物體的輪廓切開
  const r = Math.max(1, Math.round(Math.max(m.w, m.h) / 160)), dil = new Uint8ClampedArray(n), tmp = new Uint8ClampedArray(n);
  for (let y = 0; y < m.h; y++) for (let xx = 0; xx < m.w; xx++) { let v = 0; for (let j = Math.max(0, xx - r); j <= Math.min(m.w - 1, xx + r); j++) v = Math.max(v, g[y * m.w + j]); tmp[y * m.w + xx] = v; }
  for (let y = 0; y < m.h; y++) for (let xx = 0; xx < m.w; xx++) { let v = 0; for (let j = Math.max(0, y - r); j <= Math.min(m.h - 1, y + r); j++) v = Math.max(v, tmp[j * m.w + xx]); dil[y * m.w + xx] = v; }
  const raw = mk(m.w, m.h), rx = raw.getContext('2d'), out = rx.createImageData(m.w, m.h);
  for (let i = 0; i < n; i++) { const v = dil[i]; out.data[i * 4] = out.data[i * 4 + 1] = out.data[i * 4 + 2] = v; out.data[i * 4 + 3] = 255; }
  rx.putImageData(out, 0, 0);
  // 再柔化一下，移動時才不會出現階梯
  const dm = mk(m.w, m.h), dx = dm.getContext('2d');
  if (HAS_FILTER) dx.filter = 'blur(' + Math.max(1, r * 0.8) + 'px)';
  dx.drawImage(raw, 0, 0);
  dx.filter = 'none';
  P3.depth.set(c.el, dm);
  return dm;
}
function p3Ready(c) { return c.kind === 'image' && P3.depth.has(c.el); }

const P3_VS = 'attribute vec2 p;varying vec2 uv;void main(){uv=vec2(p.x*.5+.5,.5-p.y*.5);gl_Position=vec4(p,0.,1.);}';
// 每個點反推「原照片的哪裡會移到這裡」：近的（景深大）位移多。迭代幾次讓前景擋住背景的關係大致正確
const P3_FS = 'precision highp float;uniform sampler2D img,dep;uniform vec2 off;uniform float zm,base,foc;varying vec2 uv;' +
  'void main(){vec2 c=vec2(.5);vec2 s=uv;for(int i=0;i<10;i++){float d=texture2D(dep,s).r;vec2 n=c+(uv-c)/(base+zm*d)-off*(d-foc);s=mix(s,n,.7);}' +
  'gl_FragColor=texture2D(img,clamp(s,0.,1.));}';
function p3Gl() {
  if (P3.gl) return P3.gl;
  const cv = mk(16, 16), gl = cv.getContext('webgl', { preserveDrawingBuffer: true, premultipliedAlpha: false });
  if (!gl) return (P3.gl = { fail: true });
  const sh = (t, src) => { const o = gl.createShader(t); gl.shaderSource(o, src); gl.compileShader(o); return o; };
  const pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, P3_VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, P3_FS)); gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return (P3.gl = { fail: true });
  gl.useProgram(pr);
  const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1i(gl.getUniformLocation(pr, 'img'), 0); gl.uniform1i(gl.getUniformLocation(pr, 'dep'), 1);
  const u = n => gl.getUniformLocation(pr, n);
  return (P3.gl = { cv, gl, off: u('off'), zm: u('zm'), base: u('base'), foc: u('foc') });
}
// 照片和景深圖各一張貼圖；最近用過的幾張留著（轉場時兩段會交替畫）
function p3Tex(G, key, src) {
  let t = P3.tex.get(key);
  if (t) { P3.tex.delete(key); P3.tex.set(key, t); return t; }
  const gl = G.gl;
  t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  P3.tex.set(key, t);
  while (P3.tex.size > 6) { const [k0, t0] = P3.tex.entries().next().value; gl.deleteTexture(t0); P3.tex.delete(k0); }
  return t;
}
// 鏡頭路線：每段照片輪流用「橫移」「推進」「弧線」，同一段每次播放都一樣（匯出才一致）
const P3_MOVES = ['sweep', 'push', 'arc'];
function p3Move(c, prog) {
  const e = prog * prog * (3 - 2 * prog), mv = c.p3move || P3_MOVES[c.id % 3], dir = c.id % 2 ? 1 : -1;
  if (mv === 'push') return { ox: 0, oy: -0.008 * e, zm: 0.13 * e, foc: 0.2 };
  if (mv === 'arc') { const a = (e - 0.5) * Math.PI * 0.9; return { ox: Math.sin(a) * 0.024 * dir, oy: (Math.cos(a) - 0.85) * 0.02, zm: 0.05 * e, foc: 0.45 }; }
  return { ox: (e - 0.5) * 0.05 * dir, oy: 0, zm: 0.04 * e, foc: 0.45 };
}
// 回傳這一格的立體畫面（同照片比例），還沒算好景深或不支援 WebGL 時回傳 null
function p3Frame(c, prog) {
  const dm = P3.depth.get(c.el);
  if (!dm) return null;
  const G = p3Gl();
  if (G.fail) return null;
  const gl = G.gl, sw = c.el.width, sh = c.el.height, k = Math.min(1, 1920 / Math.max(sw, sh)), w = Math.round(sw * k), hh = Math.round(sh * k);
  if (G.cv.width !== w || G.cv.height !== hh) { G.cv.width = w; G.cv.height = hh; }
  gl.viewport(0, 0, w, hh);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, p3Tex(G, c.el, c.el));
  gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, p3Tex(G, dm, dm));
  const m = p3Move(c, prog);
  gl.uniform2f(G.off, m.ox, m.oy); gl.uniform1f(G.zm, m.zm); gl.uniform1f(G.base, 1.07); gl.uniform1f(G.foc, m.foc);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  return G.cv;
}
// 智能剪輯：把要 3D 的照片一張一張算景深；做不到（例如 Claude 版下載不了模型）就改回慢慢推近
async function p3Apply(clips) {
  const imgs = clips.filter(c => c.kind === 'image' && c.kb === '3d');
  let ok = 0;
  for (let i = 0; i < imgs.length; i++) {
    aiStatus('正在把照片變立體 ' + (i + 1) + ' / ' + imgs.length + '…（第一次要下載約 27MB 的 AI 模型）', i / imgs.length);
    try { if (await p3Prepare(imgs[i])) ok++; else imgs[i].kb = 'in'; } catch (e) {
      if (e.message === 'cancelled') throw e;
      for (const c of imgs.slice(i)) if (!p3Ready(c)) c.kb = 'in';
      break;
    }
  }
  aiStatus(null);
  return { ok, total: imgs.length };
}
// 手動剪輯選了「3D 立體」：還沒算過景深就先算
async function p3Pick(clip, done) {
  if (p3Ready(clip)) { done(); return; }
  try { await p3Prepare(clip); done(); }
  catch (e) { clip.kb = 'in'; done(); aiErrorToast(e); }
}

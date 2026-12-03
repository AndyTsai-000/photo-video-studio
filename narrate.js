// 口播：自動寫腳本（Claude 版用 Claude、獨立網址用瀏覽器裡的小型 AI、寫不出來用範本），
// 再用虛擬人聲念或自己對著提詞器錄，並且可以同時把腳本放成字幕
const SC = {
  topic: '', style: 'intro', lines: [], clipIds: [], how: 'tts', gender: 'f', caps: true,
  engine: '', busy: false, partial: '', worker: null, idle: 0, ctl: null
};
const SC_CPS = 4;   // 一般口播一秒大約念 4 個中文字
const SC_STYLES = [['intro', '介紹'], ['promo', '推銷'], ['vlog', 'Vlog'], ['teach', '教學'], ['story', '故事']];
const SC_STYLE_HINT = {
  intro: '介紹：清楚說明特色和好處，語氣親切',
  promo: '推銷：熱情有感染力，強調賣點與優惠，最後要有行動呼籲',
  vlog: 'Vlog：像跟朋友聊天，分享當下的心情和感受',
  teach: '教學：一步一步說明，簡單好懂',
  story: '故事：有開頭、轉折和結尾，引起好奇心'
};
const SC_MODEL = 'onnx-community/Qwen3-0.6B-ONNX';
try {
  const s = JSON.parse(localStorage.getItem('narrate') || '{}');
  if (SC_STYLES.some(x => x[0] === s.style)) SC.style = s.style;
  if (s.how === 'tts' || s.how === 'rec') SC.how = s.how;
  if (s.gender === 'f' || s.gender === 'm') SC.gender = s.gender;
  if (typeof s.caps === 'boolean') SC.caps = s.caps;
  if (s.engine === 'ai' || s.engine === 'tpl') SC.engine = s.engine;
} catch (e) { /* 沒有儲存空間就用預設值 */ }
function saveScPrefs() {
  try { localStorage.setItem('narrate', JSON.stringify({ style: SC.style, how: SC.how, gender: SC.gender, caps: SC.caps, engine: SC.engine })); } catch (e) { /* 略過 */ }
}
// 手機預設用範本（小型 AI 要下載約 570MB、手機也跑得很慢）；電腦預設用 AI
const scEngine = () => SC.engine || (isTouchDevice() ? 'tpl' : 'ai');
const scHasClaude = () => !!(window.claude && window.claude.use);

// 把時間軸切成幾段，每段對到一個或幾個片段（太短的片段合併，最多約 8 段）
function scSegments() {
  const total = totalDur(), minLen = Math.max(3, total / 8), segs = [];
  let t = 0, cur = null;
  for (const c of V.clips) {
    const d = clipDur(c);
    if (!cur) cur = { start: t, end: t + d, clips: [] };
    cur.end = t + d; cur.clips.push(c);
    t += d;
    if (cur.end - cur.start >= minLen) { segs.push(cur); cur = null; }
  }
  if (cur) {
    if (segs.length && cur.end - cur.start < minLen * 0.5) { const last = segs[segs.length - 1]; last.end = cur.end; last.clips.push(...cur.clips); }
    else segs.push(cur);
  }
  for (const s of segs) s.target = Math.max(6, Math.round((s.end - s.start) * SC_CPS * 0.9));
  return segs;
}
// 影片裡本來就有人說話的話（自動字幕），依時間分到每一段，給寫腳本參考
function scSpoken(segs) {
  const out = segs.map(() => []);
  for (const tx of V.texts) {
    if (!tx.auto || tx.vo) continue;
    const c = V.clips.find(x => x.id === tx.clip);
    if (!c) continue;
    const k = c.kind === 'video' ? c.speed : 1, base = c.kind === 'video' ? c.in : 0;
    const t = clipStart(c) + (tx.at - base) / k;
    if (t < 0 || t > clipStart(c) + clipDur(c)) continue;
    const i = segs.findIndex(s => t < s.end);
    out[i < 0 ? segs.length - 1 : i].push([t, tx.text]);
  }
  return out.map(a => a.sort((x, y) => x[0] - y[0]).map(x => x[1]).join('，'));
}

const scSentences = text => String(text || '').replace(/\s*\n+\s*/g, '\n').split(/(?<=[。！？!?；;\n])/).map(s => s.trim()).filter(Boolean);
// 依每段的建議字數比例，把句子照順序分到各段
function scAllocate(sentences, segs) {
  // 句子照順序切成 K 組，讓每組字數最接近該段的建議字數（字比建議少時照比例縮小）；空段扣很多分，盡量每段都有話
  const K = segs.length, n = sentences.length;
  const total = sentences.reduce((a, s) => a + s.length, 0), want = segs.reduce((a, s) => a + s.target, 0) || 1;
  const scale = Math.min(1, total / want), pre = [0];
  for (const s of sentences) pre.push(pre[pre.length - 1] + s.length);
  const cost = (k, a, b) => {
    const len = pre[b] - pre[a], tgt = segs[k].target * scale;
    if (!len) return n >= K ? 1e6 : tgt * tgt;
    return (len > tgt ? 2 : 1) * (len - tgt) * (len - tgt);   // 太長念不完，比太短更糟
  };
  const best = Array.from({ length: K + 1 }, () => new Array(n + 1).fill(Infinity)), from = Array.from({ length: K + 1 }, () => new Array(n + 1).fill(0));
  best[0][0] = 0;
  for (let k = 1; k <= K; k++) for (let b = 0; b <= n; b++) for (let a = 0; a <= b; a++) {
    const v = best[k - 1][a] + cost(k - 1, a, b);
    if (v < best[k][b]) { best[k][b] = v; from[k][b] = a; }
  }
  const lines = new Array(K).fill('');
  for (let k = K, b = n; k > 0; k--) { const a = from[k][b]; lines[k - 1] = sentences.slice(a, b).join(''); b = a; }
  return lines;
}
// 太長就在句子結尾截掉；第一句就太長時在逗號截
function scTrim(text, max) {
  if (text.length <= max) return text;
  let out = '';
  for (const s of scSentences(text)) { if ((out + s).length > max) break; out += s; }
  if (!out) {
    const cut = text.slice(0, max), i = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('、'));
    out = (i > max * 0.4 ? cut.slice(0, i) : cut) + '。';
  }
  return out;
}
// 整理 AI 寫出來的字：去掉思考過程、標題、編號、表情符號
function scClean(text) {
  return String(text || '')
    .replace(/<think>[\s\S]*?(<\/think>|$)/g, '')
    // AI 偶爾會加「*聲音輕快*」「（微笑）」這種動作描述，念出來很怪，拿掉
    .replace(/\*[^*\n]{1,24}\*|（[^）\n]{1,24}）|\([^)\n]{1,24}\)|【[^】\n]{1,24}】|\[[^\]\n]{1,24}\]/g, '')
    .replace(/\*\*|__|`/g, '')
    .replace(/\p{Extended_Pictographic}|️/gu, '')
    .split('\n')
    .map(l => l.trim().replace(/^#+\s*.*$/, '').replace(/^(第\s*[0-9０-９一二三四五六七八九十]+\s*段|段落\s*\d+|\d+[.、．)]|[-•*])\s*[:：]?\s*/, '').replace(/^["「『“]|["」』”]$/g, '').trim())
    .filter(l => l && !/^(口播稿|腳本|稿子)\s*[:：]?$/.test(l))
    .join('\n');
}
async function scFit(text, segs) {
  const tidy = await toTrad(scClean(text));
  let paras = tidy.split('\n').map(s => s.trim()).filter(Boolean);
  let lines = paras.length === segs.length ? paras : scAllocate(scSentences(tidy), segs);
  lines = lines.map((l, i) => scTrim(fullWidthPunct(l), Math.round(segs[i].target * 1.25)));
  return lines;
}

// ── 範本：拆主題成重點，套各風格的句型 ──
const SC_TPL = {
  intro: {
    open: ['跟大家介紹{T}。', '今天要介紹的是{T}。', '來看看{T}。'],
    point: ['{P}，是它最大的特色。', '再來是{P}，用起來很安心。', '還有{P}，細節做得很到位。', '{P}，這點真的很加分。'],
    fill: ['不管外觀還是質感，都看得出用心。', '實際用過，才知道有多方便。', '很多人看過都說好。', '每個細節都經得起比較。'],
    close: ['喜歡的話記得收藏起來。', '有任何問題，歡迎留言問我。', '想了解更多，歡迎跟我們聯絡。']
  },
  promo: {
    open: ['還在找{T}嗎？看這裡！', '{T}，現在來了！', '注意！{T}登場！'],
    point: ['{P}，一試就知道差別。', '而且{P}，真的很超值。', '重點是，{P}！', '{P}，錯過可惜。'],
    fill: ['用過的人都回購。', '這個價錢，真的很難找到第二家。', '品質跟價格一次滿足。', '買過的人都說值得。'],
    close: ['數量有限，手刀下單！', '心動不如馬上行動，現在就來看看。', '趕快點連結，把握機會！']
  },
  vlog: {
    open: ['嗨大家好，今天帶大家{T}。', '今天的行程是{T}。', '跟我一起{T}吧。'],
    point: ['先來看看{P}。', '接著是{P}，真的很棒。', '再來是{P}，我超喜歡。', '還有{P}，一定要分享給你們。'],
    fill: ['今天的天氣也很配合。', '這一段我真的很喜歡。', '整個氣氛很放鬆。', '有機會你們也一定要來試試。'],
    close: ['今天就分享到這裡，我們下次見！', '喜歡的話記得按讚追蹤喔。', '你們最喜歡哪一段？留言告訴我。']
  },
  teach: {
    open: ['教大家{T}，一學就會。', '今天來教{T}。', '{T}其實很簡單，跟著做就好。'],
    point: ['第一步，{P}。', '第二步，{P}。', '接著，{P}。', '最後，{P}。'],
    fill: ['這個步驟不要急，慢慢來。', '做到這裡，就完成一大半了。', '記得注意細節，效果會更好。', '如果失敗了，再試一次就好。'],
    close: ['學會了嗎？趕快試試看。', '照著做就沒問題，收藏起來慢慢看。', '有問題的話歡迎留言。']
  },
  story: {
    open: ['你有沒有想過，{T}？', '這是一個關於{T}的故事。', '說起{T}，要從那一天開始。'],
    point: ['那時候，{P}。', '後來，{P}。', '沒想到，{P}。', '就這樣，{P}。'],
    fill: ['那種感覺，到現在還記得。', '一切都在不知不覺中改變了。', '回頭看，每一步都很值得。', '原來，答案一直都在身邊。'],
    close: ['這就是我想分享的故事。', '希望你也會喜歡。', '你也有類似的經驗嗎？']
  }
};
const scPick = (arr, used) => { const left = arr.filter(x => !used.has(x)), list = left.length ? left : arr, x = list[Math.floor(Math.random() * list.length)]; used.add(x); return x; };
function scTemplate(segs, spoken) {
  const parts = SC.topic.split(/[，,、;；\n。！!？?]+/).map(s => s.trim()).filter(Boolean);
  if (!parts.length) return spoken.map((s, i) => scTrim(s ? s + '。' : '', Math.round(segs[i].target * 1.35)));
  const B = SC_TPL[SC.style], used = new Set(), T = parts[0], want = segs.reduce((n, s) => n + s.target, 0);
  const sents = [scPick(B.open, used).replace('{T}', T)];
  const pts = parts.slice(1), NUM = '一二三四五六七八九十';
  pts.forEach((p, i) => {
    // 教學照步驟念：第一步、第二步……最後一點用「最後」
    const pat = SC.style !== 'teach' ? scPick(B.point, used) : i === pts.length - 1 && i > 0 ? '最後，{P}。' : '第' + NUM[Math.min(i, 9)] + '步，{P}。';
    sents.push(pat.replace('{P}', p));
  });
  const close = scPick(B.close, used);
  const len = () => sents.join('').length + close.length;
  for (let n = 0; len() < want * 0.85 && n < B.fill.length; n++) sents.push(scPick(B.fill, used));
  sents.push(close);
  return scAllocate(sents.filter(Boolean), segs).map((l, i) => scTrim(l, Math.round(segs[i].target * 1.3)));
}

// ── AI 寫腳本 ──
function scPrompt(segs, spoken) {
  const said = spoken.join('　').trim().slice(0, 400);
  return '主題與重點：' + (SC.topic.trim() || '（沒有提供，請依影片裡說的話整理）') +
    '\n風格：' + SC_STYLE_HINT[SC.style] +
    (said ? '\n影片裡說的話：' + said : '') +
    '\n影片長 ' + Math.round(totalDur()) + ' 秒，請寫 ' + segs.length + ' 段口播稿，依序對應影片的 ' + segs.length + ' 個畫面：\n' +
    segs.map((s, i) => '第' + (i + 1) + '段：約 ' + s.target + ' 字' + (spoken[i] ? '（這段畫面裡說：' + spoken[i].slice(0, 80) + '）' : '')).join('\n');
}
async function scWriteClaude(segs, spoken, sample) {
  const prompt = '你是短影音口播文案寫手。用台灣繁體中文寫口語、自然、句子短、可以直接念出來的口播稿。' +
    '只能用下面提供的資訊，不要編造價格、數字或沒提到的功能。不要表情符號、標題或編號。\n\n' + scPrompt(segs, spoken) +
    '\n\n只回覆一個 JSON 陣列，裡面是 ' + segs.length + ' 個字串，依序是每一段的稿子，例如 ["第一段……", "第二段……"]。';
  SC.ctl = new AbortController();
  const arr = await sample.json(prompt, { signal: SC.ctl.signal, cache: false });
  if (!Array.isArray(arr)) throw new Error('format');
  return scFit(arr.map(x => String(x == null ? '' : x).replace(/\n+/g, '')).join('\n'), segs);
}

const SC_WORKER_SRC = `
import { pipeline, TextStreamer, env } from 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1';
try { env.backends.onnx.wasm.numThreads = (self.crossOriginIsolated ? (/Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 2 : Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 2))) : 1); } catch (e) { /* 舊版沒有 */ }
let gen = null;
async function load(model) {
  const progress_callback = p => { if (p.status === 'progress' && p.file && p.file.endsWith('.onnx')) self.postMessage({ type: 'download', progress: p.progress || 0 }); };
  let gpu = false;
  try { const a = navigator.gpu && await navigator.gpu.requestAdapter(); gpu = !!(a && a.features.has('shader-f16')); } catch (e) { gpu = false; }
  if (gpu) {
    try { return await pipeline('text-generation', model, { dtype: 'q4f16', device: 'webgpu', progress_callback }); }
    catch (e) { /* 顯示卡跑不起來就改用處理器 */ }
  }
  return pipeline('text-generation', model, { dtype: 'q8', device: 'wasm', progress_callback });
}
self.onmessage = async e => {
  const { model, messages, maxTokens, greedy } = e.data;
  try {
    if (!gen) gen = await load(model);
    self.postMessage({ type: 'start' });
    let text = '';
    const streamer = new TextStreamer(gen.tokenizer, { skip_prompt: true, skip_special_tokens: true, callback_function: t => { text += t; self.postMessage({ type: 'text', text }); } });
    const out = await gen(messages, greedy ? { max_new_tokens: maxTokens, do_sample: false, repetition_penalty: 1.05, streamer } : { max_new_tokens: maxTokens, do_sample: true, temperature: 0.8, top_p: 0.9, repetition_penalty: 1.1, streamer });
    self.postMessage({ type: 'done', text: out[0].generated_text.at(-1).content });
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
`;
// 小型 AI 自己寫容易離題、亂編價格，所以先用範本寫出內容正確的初稿，再請它改寫得自然
function scWriteLocal(segs, spoken) {
  const draft = scTemplate(segs, spoken);
  clearTimeout(SC.idle);
  return new Promise((resolve, reject) => {
    if (!SC.worker) SC.worker = new Worker(URL.createObjectURL(new Blob([SC_WORKER_SRC], { type: 'text/javascript' })), { type: 'module' });
    const w = SC.worker, want = segs.reduce((n, s) => n + s.target, 0);
    SC.abort = () => { scDropWorker(); reject(new Error('cancelled')); };
    w.onmessage = e => {
      const m = e.data;
      if (m.type === 'download') aiStatus('第一次使用，正在下載寫稿 AI…（約 570MB，之後不用再下載）', m.progress / 100);
      else if (m.type === 'start') aiStatus('AI 正在寫腳本…', 1);
      else if (m.type === 'text') { SC.partial = scClean(m.text); const el = $('#scLive'); if (el) el.textContent = SC.partial; }
      else if (m.type === 'done') resolve(m.text);
      else if (m.type === 'error') reject(new Error(m.message));
    };
    w.onerror = e => { e.preventDefault(); reject(new Error('load')); };
    w.postMessage({
      model: SC_MODEL, maxTokens: Math.min(700, Math.round(want * 1.6) + 40),
      messages: [
        { role: 'system', content: '你是短影音口播文案寫手。只用台灣繁體中文，口語、自然、句子短。不要標題、表情符號、編號、引號或動作描述，直接輸出可以念的稿子。每段一行。' },
        {
          role: 'user', content: '主題與重點：' + (SC.topic.trim() || '（依影片裡說的話）') + '\n風格：' + SC_STYLE_HINT[SC.style] +
            '\n下面是初稿，請改寫得更生動自然、像真人在說話，保留所有重點，不要加入初稿沒有的資訊（價格、數字、功能都不能編）。一樣寫 ' + segs.length + ' 段，每段一行：\n' +
            draft.map((d, i) => '第' + (i + 1) + '段（約 ' + segs[i].target + ' 字）：' + (d || '（這段不用念）')).join('\n') + '\n /no_think'
        }
      ]
    });
  }).then(text => scFit(text, segs)).finally(() => {
    SC.abort = null;
    // 閒置 2 分鐘就把模型放掉，記憶體還給剪輯
    clearTimeout(SC.idle);
    SC.idle = setTimeout(scDropWorker, 120000);
  });
}
function scDropWorker() { if (SC.worker) SC.worker.terminate(); SC.worker = null; }
// 通用：用同一個瀏覽器 AI 跑一段對話（字幕翻譯也用這個），回傳原始文字
function llmLocal(messages, maxTokens, greedy) {
  clearTimeout(SC.idle);
  return new Promise((resolve, reject) => {
    if (!SC.worker) SC.worker = new Worker(URL.createObjectURL(new Blob([SC_WORKER_SRC], { type: 'text/javascript' })), { type: 'module' });
    const w = SC.worker;
    w.onmessage = e => {
      const m = e.data;
      if (m.type === 'download') aiStatus('第一次使用，正在下載 AI…（約 570MB，之後不用再下載）', m.progress / 100);
      else if (m.type === 'done') resolve(m.text);
      else if (m.type === 'error') reject(new Error(m.message));
    };
    w.onerror = e => { e.preventDefault(); scDropWorker(); reject(new Error('load')); };
    w.postMessage({ model: SC_MODEL, maxTokens, messages, greedy: !!greedy });
  }).finally(() => { clearTimeout(SC.idle); SC.idle = setTimeout(scDropWorker, 120000); });
}

async function scWrite() {
  if (SC.busy) return;
  const segs = scSegments(), spoken = scSpoken(segs);
  if (!SC.topic.trim() && !spoken.some(Boolean)) { toast('先寫下主題或重點，例如：新品沙發、透氣布料、限時 85 折', 4000); $('#scTopic') && $('#scTopic').focus(); return; }
  SC.busy = true; SC.partial = '';
  renderNarrateDialog();
  let lines = null, note = '';
  try {
    let sample = null;
    if (scHasClaude()) { try { sample = await window.claude.use('sample'); } catch (e) { sample = null; } }
    if (sample) {
      try { lines = await scWriteClaude(segs, spoken, sample); }
      catch (e) { if (e && e.code === 'cancelled') throw e; note = 'Claude 這次沒有寫出來，先用範本產生。'; }
    } else if (scEngine() === 'ai') {
      try { lines = await scWriteLocal(segs, spoken); }
      catch (e) { if (e && e.message === 'cancelled') throw e; scDropWorker(); note = '下載不到寫稿 AI（或這台裝置跑不動），先用範本產生。'; }
    }
    if (!lines || !lines.some(Boolean)) lines = scTemplate(segs, spoken);
    SC.lines = lines; SC.clipIds = V.clips.map(c => c.id);
    if (note) toast(note, 5000);
  } catch (e) { /* 使用者按了停止 */ }
  SC.busy = false; SC.ctl = null;
  aiStatus(null);
  if (!$('#dlg').hidden && $('#scBox')) renderNarrateDialog();
}
function scStop() {
  if (SC.ctl) SC.ctl.abort();
  if (SC.abort) SC.abort();
}

// ── 視窗 ──
function openNarrateDialog() {
  if (!V.clips.length) { toast('先加入影片或圖片'); return; }
  pause();
  const segs = scSegments(), ids = V.clips.map(c => c.id);
  // 換了一支新影片就清掉舊腳本；片段增減過的話，把原本的字重新分到新的段落
  if (!SC.clipIds.some(id => ids.includes(id))) SC.lines = [];
  else if (SC.lines.length !== segs.length) SC.lines = scAllocate(scSentences(SC.lines.join('\n')), segs);
  SC.clipIds = ids;
  renderNarrateDialog();
  $('#dlg').hidden = false;
}
function renderNarrateDialog() {
  const card = $('#dlgCard'), segs = scSegments(), spoken = scSpoken(segs);
  card.style.maxWidth = '620px';
  card.replaceChildren();
  const box = h('div', { id: 'scBox', class: 'narrate' });
  card.append(h('h2', { text: '口播' }), box);
  const topic = h('textarea', { id: 'scTopic', rows: 2, maxlength: 300, placeholder: '例如：新品三人座沙發，透氣貓抓布，坐墊可拆洗，限時 85 折' });
  topic.value = SC.topic;
  topic.addEventListener('input', () => { SC.topic = topic.value; });
  box.append(h('label', { class: 'field', for: 'scTopic' }, '主題與重點（用逗號分開）', topic));
  box.append(h('h3', { text: '風格' }));
  chips(box, SC_STYLES, SC.style, v => { SC.style = v; saveScPrefs(); });
  const want = segs.reduce((n, s) => n + s.target, 0);
  box.append(h('p', { class: 'hint', text: '影片 ' + fmtTime(totalDur()) + '，分成 ' + segs.length + ' 段，腳本約 ' + want + ' 字' + (spoken.some(Boolean) ? '，會參考影片裡說的話。' : '。') }));
  if (!scHasClaude()) {
    chips(box, [['ai', 'AI 寫'], ['tpl', '範本（馬上好）']], scEngine(), v => { SC.engine = v; saveScPrefs(); renderNarrateDialog(); });
    if (scEngine() === 'ai') box.append(h('p', { class: 'hint', text: isTouchDevice() ? '第一次要下載約 570MB，手機會寫得比較慢，記憶體不夠時網頁可能重新整理。' : '第一次要下載約 570MB，之後不用再下載。' }));
  }
  if (SC.busy) {
    box.append(h('p', { id: 'scLive', class: 'sc-live', text: SC.partial || '正在寫腳本…' }));
    box.append(h('button', { class: 'btn wide', text: '停止', onclick: scStop }));
    return;
  }
  box.append(h('button', { class: 'btn primary wide', text: SC.lines.some(Boolean) ? '重新寫一次' : '自動寫腳本', onclick: scWrite }));
  if (!SC.lines.some(Boolean)) {
    box.append(h('p', { class: 'hint', text: '也可以直接在下面自己寫。' }));
  }
  box.append(h('h3', { text: '腳本（可以直接修改）' }));
  segs.forEach((s, i) => {
    const ta = h('textarea', { id: 'scLine' + i, rows: 2, maxlength: 400 });
    ta.value = SC.lines[i] || '';
    const lab = h('span', { class: 'sc-lab' });
    const count = () => {
      const n = ta.value.replace(/\s/g, '').length, over = n > s.target * 1.3;
      lab.textContent = '第 ' + (i + 1) + ' 段　' + fmtTime(s.start) + '–' + fmtTime(s.end) + '　' + n + '／約 ' + s.target + ' 字' + (over ? '（偏長，念不完）' : '');
      lab.classList.toggle('over', over);
    };
    ta.addEventListener('input', () => { SC.lines[i] = ta.value; count(); });
    count();
    box.append(h('label', { class: 'field', for: 'scLine' + i }, lab, ta));
  });
  box.append(h('h3', { text: '念稿方式' }));
  chips(box, [['tts', '虛擬人聲念'], ['rec', '提詞器自己錄']], SC.how, v => { SC.how = v; saveScPrefs(); renderNarrateDialog(); });
  if (SC.how === 'tts') chips(box, [['f', '女聲'], ['m', '男聲']], SC.gender, v => { SC.gender = v; saveScPrefs(); });
  else box.append(h('p', { class: 'hint', text: '影片會從頭靜音播放，畫面上顯示現在這段要念的稿子，播完自動停止。' }));
  box.append(h('button', { class: 'btn wide', 'aria-pressed': String(SC.caps), text: SC.caps ? '同時加上字幕：開' : '同時加上字幕：關', onclick: () => { SC.caps = !SC.caps; saveScPrefs(); renderNarrateDialog(); } }));
  if (V.voices.some(v => v.vo)) box.append(h('p', { class: 'hint', text: '會取代上一次加入的口播。' }));
  card.append(h('div', { class: 'actions' },
    h('button', { class: 'btn', text: '關閉', onclick: closeVoiceDialog }),
    h('button', { class: 'btn primary', disabled: SC.adding, text: SC.adding ? '產生中…' : SC.how === 'tts' ? '加入影片' : '開始錄音', onclick: () => SC.how === 'tts' ? scAddTts() : scRecord() })));
}

// 拿掉上一次的口播（聲音和字幕）
function scRemoveOld(keep) {
  for (const v of V.voices) if (v.vo && v !== keep) v.el.pause();
  V.voices = V.voices.filter(v => !v.vo || v === keep);
  V.texts = V.texts.filter(t => !t.vo);
}
// 把一段稿子放成字幕（全域時間 s～e），跨片段的就拆給各片段
function scAddCaptions(text, s, e) {
  for (const line of splitCaption({ start: s, end: e, text })) {
    let cs = 0;
    for (const c of V.clips) {
      const d = clipDur(c), os = Math.max(line.start, cs), oe = Math.min(line.end, cs + d);
      if (oe - os > 0.05) {
        // 影片裡原本的自動字幕會跟口播字幕疊在一起，換成口播的
        if (!c.voCap) { V.texts = V.texts.filter(t => !(t.clip === c.id && t.auto && !t.vo)); c.voCap = true; }
        const k = c.kind === 'video' ? c.speed : 1, base = c.kind === 'video' ? c.in : 0;
        V.texts.push({ id: ++vid, clip: c.id, at: base + (os - cs) * k, dur: (oe - os) * k, text: line.text, auto: true, vo: true });
        c.capOn = true;
      }
      cs += d;
    }
  }
}
function scReady() {
  const segs = scSegments(), lines = segs.map((s, i) => (SC.lines[i] || '').trim());
  if (!lines.some(Boolean)) { toast('先按「自動寫腳本」，或自己在腳本欄裡寫'); return null; }
  return { segs, lines };
}
async function scAddTts() {
  const r = scReady();
  if (!r || SC.adding) return;
  SC.adding = true; renderNarrateDialog();
  const { segs, lines } = r, made = [];
  let late = 0;
  try {
    const n = lines.filter(Boolean).length;
    let prevEnd = 0, k = 0;
    for (let i = 0; i < segs.length; i++) {
      if (!lines[i]) continue;
      const wav = await synthSpeech(lines[i], 'zh', SC.gender);
      aiStatus('正在產生口播（' + (++k) + '／' + n + '）…', k / n);
      made.push({ i, wav, start: Math.max(segs[i].start + 0.15, prevEnd + 0.2) });
      // 先估長度決定下一段從哪裡開始：解碼後才知道正確長度，所以這裡只算大概
      const pcm = await decodeMono48k(wav);
      prevEnd = made[made.length - 1].start + pcm.length / 48000;
      if (prevEnd > segs[i].end + 0.4) late++;
    }
    scRemoveOld();
    for (const c of V.clips) c.voCap = false;
    for (const m of made) {
      const v = await addVoice(m.wav, '口播 ' + (m.i + 1), 'tts', m.start, lines[m.i]);
      v.vo = true;
      if (SC.caps) scAddCaptions(lines[m.i], v.start, v.start + v.dur);
    }
    aiStatus(null);
    SC.adding = false;
    $('#dlg').hidden = true;
    V.selVoice = null;
    rebuildTL(); vPanel(); drawFrame(); vCommit();
    seek(0);
    toast(late ? '已加入口播。有 ' + late + ' 段念完比畫面長，想對齊可以刪減那幾段的字數。' : '已加入口播，按播放聽聽看', late ? 6000 : 3500);
  } catch (e) {
    aiStatus(null);
    SC.adding = false;
    renderNarrateDialog();
    toast('語音無法產生：下載不到語音模型。請確認網路；在 Claude 頁面裡請改用獨立網址版本。', 6500);
  }
}
// 自己錄：交給錄音功能，錄音視窗換成提詞器
function scRecord() {
  const r = scReady();
  if (!r) return;
  VO.tele = { segs: r.segs, lines: r.lines, now: -1 };
  VO.sync = true;
  VO.onRecorded = v => {
    scRemoveOld(v);
    v.vo = true; v.name = '口播錄音';
    for (const c of V.clips) c.voCap = false;
    if (SC.caps) r.segs.forEach((s, i) => {
      const e = Math.min(s.end, v.start + v.dur);
      if (r.lines[i] && e - s.start > 0.3) scAddCaptions(r.lines[i], s.start, e);
    });
    rebuildTL(); vPanel(); drawFrame(); vCommit();
  };
  seek(r.segs[0].start);
  startVoiceRecording();
}
// 錄音中每 0.1 秒更新提詞器：標出現在這段，播完就自動停止
function scTeleTick() {
  const T = VO.tele;
  if (!T || !VO.rec) return;
  let i = T.segs.findIndex(s => V.t < s.end);
  if (i < 0) i = T.segs.length - 1;
  if (i !== T.now) {
    T.now = i;
    $$('.tele p').forEach((p, k) => p.classList.toggle('now', k === i));
    const p = $('#tele' + i);
    if (p) p.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  if (!V.playing && performance.now() - VO.t0 > 1200 && !VO.rec.stopping) { VO.rec.stopping = true; VO.rec.stop(); }
}
function renderTeleprompter(card) {
  const T = VO.tele;
  card.append(h('p', { class: 'rec-time', id: 'recTime', text: '錄音中　0:00.0' }));
  card.append(h('div', { class: 'tele' }, T.segs.map((s, i) => h('p', { id: 'tele' + i, class: i === T.now ? 'now' : '', text: T.lines[i] || '（這段不用念）' }))));
  card.append(h('button', { class: 'btn primary wide big', text: '停止並加入影片', onclick: () => VO.rec.stop() }));
  card.append(h('button', { class: 'btn wide', text: '放棄這次錄音', onclick: closeVoiceDialog }));
}

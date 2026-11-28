// AI 生成 MV：放照片和影片 → 看內容寫歌詞、作曲、虛擬歌手演唱 → 跟著節拍剪成有 MV 感的影片（片頭、黑邊、閃光、KTV 歌詞）
// 也可以不要音樂，只做 MV 畫面。做好的結果放進「手動剪輯」，可以再微調後匯出。
const MV = {
  items: [], theme: '', lyrics: '', music: true, singer: 'ai', male: false, style: 'auto', mood: 'auto',
  look: 'film', aspect: '9:16', busy: false, step: '', note: '', ana: null, writing: false
};
const MV_LOOKS = {
  film: { name: '電影感', desc: '寬銀幕黑邊、膠片色調', filter: 'film', vig: 35, bars: 0.12, grain: 0.07, leak: 0.18, pulse: 0.025, flash: '255,255,255', font: 'ming', hl: '#ffd38a' },
  retro: { name: '復古膠片', desc: '暖色漏光、懷舊顆粒', filter: 'vintage', vig: 45, bars: 0.06, grain: 0.13, leak: 0.32, pulse: 0.02, flash: '255,214,160', font: 'kai', hl: '#ffb36b' },
  fresh: { name: '清新日系', desc: '明亮柔和、淡淡光暈', filter: 'fresh', vig: 0, bars: 0, grain: 0, leak: 0.2, pulse: 0.015, flash: '255,255,255', font: 'kai', hl: '#8fd8ff' },
  neon: { name: '霓虹動感', desc: '鮮豔、跟著節拍閃光放大', filter: 'vivid', vig: 25, bars: 0, grain: 0.04, leak: 0.1, pulse: 0.05, flash: '255,80,170', font: 'hei', hl: '#ff6fd8' }
};
// ── 歌詞庫（獨立網址用；Claude 版由 AI 看照片寫） ──
const MV_THEMES = {
  sea: { name: '海邊', re: /海|沙灘|浪|島|潛水|衝浪|海灘/, title: ['夏天的海', '浪花之歌', '藍色日記'], verse: ['陽光灑在海邊的小路', '浪花輕輕拍著腳步', '風把頭髮吹得好亂', '我們笑著不怕曬傷', '貝殼藏著夏天的秘密', '藍色的天空好遙遠'], chorus: ['就讓海風帶走煩惱', '這一刻我們都很好', '大聲唱出心裡的話', '夏天的海永遠記得'] },
  nature: { name: '山林戶外', re: /山|森林|露營|健行|登山|花|草原|樹|湖|公園|野餐/, title: ['山的那一邊', '綠色的風', '慢慢走'], verse: ['走進綠色的小山路', '樹葉輕輕在跳舞', '溪水唱著快樂的歌', '我們慢慢往前走', '雲朵停在山的肩上', '空氣甜得像糖'], chorus: ['讓風吹過我的臉', '世界安靜在眼前', '一起走到山的那邊', '把這片綠收進心間'] },
  city: { name: '城市夜景', re: /夜|城市|街|霓虹|燈|夜市|跨年|煙火/, title: ['城市的光', '午夜霓虹', '不睡的夜'], verse: ['城市的燈一盞盞亮', '霓虹映在你的臉上', '街角的風有點涼', '我們走在夜的中央', '人潮像河流一樣', '心跳跟著音樂搖晃'], chorus: ['今夜我們不想回家', '讓燈光把夢點亮', '牽著手往前方', '這城市為我們發光'] },
  travel: { name: '旅行', re: /旅行|旅遊|出國|出發|飛機|火車|自由行|vlog|日本|韓國|歐洲/i, title: ['出發吧', '在路上', '旅行的意義'], verse: ['背起行囊去遠方', '地圖上畫滿希望', '陌生的街好漂亮', '每一步都在發光', '車窗外的風景在跑', '我們拍下每個微笑'], chorus: ['出發吧不要回頭望', '世界那麼大那麼亮', '把回憶裝進行李箱', '下一站還要一起闖'] },
  family: { name: '家人', re: /家|爸|媽|阿嬤|阿公|爺爺|奶奶|寶寶|孩子|小孩|生日|壽/, title: ['回家的路', '最溫暖的地方', '謝謝你'], verse: ['餐桌上飄著飯菜香', '你的笑容最溫暖', '小時候牽著你的手', '一步一步慢慢走', '日子平凡卻很珍貴', '有你在就不會累'], chorus: ['謝謝你一直在身旁', '家是最溫暖的地方', '不管走得多遠', '心裡都有你的光'] },
  friends: { name: '朋友', re: /朋友|同學|派對|聚會|好友|閨蜜|兄弟|社團|團隊/, title: ['我們這一班', '好朋友', '乾杯'], verse: ['一群人笑得好大聲', '說著誰也不懂的梗', '一起瘋一起淋過雨', '日子因為你們有趣', '舉起杯子大聲說', '青春就該這樣過'], chorus: ['好朋友就在身邊', '這份快樂不會變', '就算以後各奔東西', '也要記得今天'] },
  love: { name: '愛情', re: /愛|戀|情人|約會|婚禮|求婚|紀念日|老公|老婆|男友|女友|結婚/, title: ['剛好遇見你', '一輩子', '心動'], verse: ['第一次遇見你那天', '陽光剛好落在肩', '你的笑像一首歌', '輕輕唱進我心窩', '牽著手走過四季', '每天都想更靠近'], chorus: ['我想和你一直走下去', '把每天都變成甜蜜', '不管風雨有多大', '我都會在你身邊'] },
  pet: { name: '寵物', re: /貓|狗|寵物|毛孩|喵|汪|兔/, title: ['毛孩日記', '你是我的小太陽', '喵生快樂'], verse: ['你在門口等我回家', '尾巴搖得像朵花', '偷偷爬上我的床', '把我叫醒在早上', '圓圓眼睛看著我', '整天陪著我生活'], chorus: ['你是我的小太陽', '每天都讓我發光', '有你在就不孤單', '我們一起慢慢長'] },
  food: { name: '美食', re: /美食|吃|餐廳|咖啡|甜點|蛋糕|料理|火鍋|早餐/, title: ['好好吃', '幸福的味道', '今天吃什麼'], verse: ['熱騰騰的香味飄來', '肚子已經餓得發呆', '一口咬下好滿足', '幸福就在這一碗', '甜點排成一整排', '今天先不管身材'], chorus: ['好吃的東西要分享', '幸福的味道剛剛好', '和你一起慢慢嚐', '這就是最美的時光'] },
  grad: { name: '畢業回憶', re: /畢業|回憶|紀念|青春|學校|校園|告別|再見/, title: ['再見青春', '那些年', '下一站見'], verse: ['教室窗外的那棵樹', '陪我們走過好多路', '黑板寫滿了夢想', '笑聲還在走廊迴盪', '照片裡的我們好傻', '卻是最真的模樣'], chorus: ['再見了我的青春', '謝謝你們陪我成長', '不管未來在哪裡', '都別忘記今天的光'] },
  sport: { name: '運動熱血', re: /運動|比賽|籃球|足球|跑步|馬拉松|健身|球賽|冠軍|騎車|單車/, title: ['衝刺', '不放棄', '冠軍之路'], verse: ['汗水滴在起跑線上', '心跳快得像在飛翔', '每一次跌倒再站起', '我們從來不會放棄', '聽見全場的歡呼聲', '這一刻屬於我們'], chorus: ['衝吧衝吧不要停', '燃燒所有的勇氣', '超越昨天的自己', '勝利就在下一秒'] },
  daily: { name: '日常', re: /./, title: ['小日子', '今天也很好', '平凡的幸福'], verse: ['早晨的光照進窗台', '新的一天慢慢展開', '路邊的花開得正好', '風吹過來好舒服', '把小事都記下來', '平凡也能很精彩'], chorus: ['今天也是好日子', '微笑掛在嘴角邊', '簡單的幸福最真實', '就是這樣的每一天'] }
};
function mvThemeFromText(t) {
  for (const k in MV_THEMES) if (k !== 'daily' && MV_THEMES[k].re.test(t || '')) return k;
  return null;
}
function mvTemplateLyrics(theme, seed) {
  const T = MV_THEMES[theme] || MV_THEMES.daily, rnd = songRng(seed || 1), v = T.verse, a = Math.floor(rnd() * 2) * 2;
  const verse = [v[a], v[a + 1], v[(a + 2) % 6], v[(a + 3) % 6]];
  return '[主歌]\n' + verse.join('\n') + '\n[副歌]\n' + T.chorus.join('\n');
}

// ── 看素材：每個素材取一張縮圖，量亮度、色彩、冷暖、動態 ──
async function mvThumb(it, size) {
  if (it.kind === 'image') {
    const bmp = await createImageBitmap(it.file), s = size / Math.max(bmp.width, bmp.height), c = mk(Math.max(1, Math.round(bmp.width * s)), Math.max(1, Math.round(bmp.height * s)));
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
    return { cv: c, motion: 0 };
  }
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = it.url;
  await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = rej; setTimeout(res, 6000); });
  const dur = isFinite(v.duration) ? v.duration : 4;
  it.dur = dur;
  const grab = async t => { await waitSeek(v, t); const s = size / Math.max(v.videoWidth || 16, v.videoHeight || 9), c = mk(Math.max(1, Math.round((v.videoWidth || 16) * s)), Math.max(1, Math.round((v.videoHeight || 9) * s))); c.getContext('2d').drawImage(v, 0, 0, c.width, c.height); return c; };
  const a = await grab(dur * 0.3), b = await grab(Math.min(dur - 0.05, dur * 0.3 + 0.5));
  const da = a.getContext('2d').getImageData(0, 0, a.width, a.height).data, db = b.getContext('2d').getImageData(0, 0, b.width, b.height).data;
  let m = 0;
  for (let i = 0; i < da.length; i += 16) m += Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]);
  v.removeAttribute('src'); v.load();
  return { cv: a, motion: m / (da.length / 16) / 2 / 255 };
}
async function mvAnalyze() {
  const its = MV.items.slice(0, 12), feats = [];
  for (let i = 0; i < its.length; i++) {
    MV.step = '正在看素材 ' + (i + 1) + ' / ' + its.length + '…'; mvStep();
    try {
      const { cv, motion } = await mvThumb(its[i], 96), d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data;
      let L = 0, S = 0, warm = 0, g = 0, bl = 0, n = 0;
      for (let k = 0; k < d.length; k += 4) {
        const r = d[k], gg = d[k + 1], b = d[k + 2], mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
        L += (r * 0.3 + gg * 0.59 + b * 0.11) / 255; S += mx ? (mx - mn) / mx : 0; warm += (r - b) / 255;
        if (gg > r * 1.08 && gg > b * 1.05) g++; if (b > r * 1.15 && b > gg) bl++; n++;
      }
      feats.push({ lum: L / n, sat: S / n, warm: warm / n, green: g / n, blue: bl / n, motion });
    } catch (e) { /* 讀不了的素材略過 */ }
  }
  const avg = k => feats.length ? feats.reduce((a, f) => a + f[k], 0) / feats.length : 0;
  const A = { lum: avg('lum'), sat: avg('sat'), warm: avg('warm'), green: avg('green'), blue: avg('blue'), motion: avg('motion'), n: feats.length };
  // 主題：使用者有寫就照寫的，否則看顏色
  let theme = mvThemeFromText(MV.theme);
  if (!theme) theme = A.lum < 0.3 ? 'city' : A.blue > 0.25 && A.lum > 0.45 ? 'sea' : A.green > 0.22 ? 'nature' : A.motion > 0.08 ? 'friends' : A.warm > 0.12 ? 'family' : 'daily';
  let style = 'pop', mood = 'happy';
  if (A.motion > 0.12 && A.sat > 0.35) { style = A.lum < 0.35 ? 'edm' : 'rock'; mood = 'epic'; }
  else if (A.lum < 0.3) { style = 'lofi'; mood = 'chill'; }
  else if (A.sat < 0.15) { style = 'piano'; mood = 'touch'; }
  else if (theme === 'nature' || theme === 'travel') { style = 'acoustic'; mood = 'warm'; }
  else if (theme === 'family' || theme === 'love' || theme === 'grad') { style = 'piano'; mood = 'touch'; }
  else if (theme === 'sport') { style = 'rock'; mood = 'epic'; }
  else if (theme === 'pet' || theme === 'food') { style = 'kids'; mood = 'happy'; }
  const p = songParse(MV.theme);
  if (p.style) style = p.style;
  if (p.mood) mood = p.mood;
  const look = A.motion > 0.12 && A.sat > 0.35 ? 'neon' : A.lum > 0.55 && A.sat < 0.35 ? 'fresh' : mood === 'touch' || A.warm > 0.15 ? 'retro' : 'film';
  return { A, theme, style, mood, look, title: songPick(songRng(Date.now() >>> 0), MV_THEMES[theme].title), engine: 'local' };
}
// Claude 版：讓 AI 看縮圖，挑風格並寫歌詞
async function mvAskClaude(sample) {
  let images = false;
  try { images = !!(sample.limits && (await sample.limits()).images); } catch (e) { images = false; }
  const blobs = [];
  if (images) for (const it of MV.items.slice(0, 6)) { try { const { cv } = await mvThumb(it, 512); blobs.push(await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.8))); } catch (e) { /* 略過 */ } }
  const styles = Object.entries(SONG_STYLES).map(([k, s]) => k + '=' + s.name).join('、');
  const prompt = '你是 MV 導演兼作詞人。' + (blobs.length ? '附上的是要做成 MV 的照片和影片畫面，請先看懂內容（地點、人物、氣氛、發生的事）。' : '看不到素材，請依使用者的說明。') +
    (MV.theme ? '使用者說這支影片是：「' + MV.theme + '」。' : '') +
    '\n請寫一首台灣繁體中文的歌詞：主歌 4 句、副歌 4 句，每句 6 到 9 個中文字，不要標點，內容要貼近畫面，副歌要好記、句尾押韻，不要出現英文或數字。' +
    '\n再挑配樂：style 只能是 ' + styles + '；mood 只能是 ' + SONG_MOODS.filter(m => m[0] !== 'auto').map(m => m[0] + '=' + m[1]).join('、') +
    '；look（MV 畫面風格）只能是 film=電影感、retro=復古膠片、fresh=清新日系、neon=霓虹動感；title 是 2 到 6 個字的歌名。' +
    '\n只回覆 JSON：{"scene":"一句話描述畫面","style":"…","mood":"…","look":"…","title":"…","verse":["…","…","…","…"],"chorus":["…","…","…","…"]}';
  const r = await sample.json(prompt, { cache: false, modelTier: 'default', images: blobs.length ? blobs : undefined });
  if (!r || !Array.isArray(r.verse) || !Array.isArray(r.chorus)) throw new Error('format');
  const clean = a => a.map(x => String(x).replace(/[^㐀-鿿豈-﫿，]/g, '')).filter(x => songSyl(x).length >= 3).slice(0, 4);
  return {
    style: SONG_STYLES[r.style] ? r.style : 'pop', mood: SONG_MOODS.some(m => m[0] === r.mood) ? r.mood : 'happy', look: MV_LOOKS[r.look] ? r.look : 'film',
    title: String(r.title || '').slice(0, 12) || '我們的故事', scene: String(r.scene || ''), lyrics: '[主歌]\n' + clean(r.verse).join('\n') + '\n[副歌]\n' + clean(r.chorus).join('\n'), engine: 'claude'
  };
}
async function mvClaude() {
  if (!(window.claude && window.claude.use)) return null;
  try { return await window.claude.use('sample'); } catch (e) { return null; }
}
// 「AI 看素材寫歌詞」：只寫歌詞，不做 MV
async function mvWriteLyrics() {
  if (MV.writing || MV.busy) return;
  if (!MV.items.length) { toast('先加入照片或影片'); return; }
  MV.writing = true; MV.step = '正在看素材…'; mvRender();
  try {
    const sample = await mvClaude();
    let got = null;
    if (sample) { MV.step = 'AI 正在看素材寫歌詞…'; mvStep(); try { got = await mvAskClaude(sample); } catch (e) { got = null; } }
    if (!got) { const a = await mvAnalyze(); got = { ...a, lyrics: mvTemplateLyrics(a.theme, Date.now() >>> 0) }; }
    MV.ana = got; MV.lyrics = got.lyrics;
    if (!MV.lookSet && got.look) MV.look = got.look;   // 沒自己選過樣式就用 AI 建議的
    MV.note = got.engine === 'claude' ? (got.scene ? 'AI 看到的是：' + got.scene : '') : '依畫面判斷主題是「' + MV_THEMES[got.theme].name + '」，可以直接改成你想說的話。';
  } catch (e) { toast('寫歌詞時出了問題，請再試一次', 4000); }
  MV.writing = false; MV.step = '';
  mvRender();
}

// ── 生成 MV ──
async function mvBuild() {
  if (MV.busy) return;
  if (!MV.items.length) { toast('先加入照片或影片'); return; }
  MV.busy = true; MV.step = '準備中…'; mvRender();
  const sttWas = STT.auto;
  try {
    stopSong();
    // 1 看素材（挑風格、主題、MV 樣式）
    let ana = MV.ana;
    if (!ana) {
      const sample = MV.music ? await mvClaude() : null;
      if (sample && !MV.lyrics.trim()) { MV.step = 'AI 正在看素材、寫歌詞…'; mvStep(); try { ana = await mvAskClaude(sample); } catch (e) { ana = null; } }
      if (!ana) ana = await mvAnalyze();
      MV.ana = ana;
      if (!MV.lookSet && ana.look) MV.look = ana.look;
      if (MV.music && !MV.lyrics.trim()) MV.lyrics = ana.lyrics || mvTemplateLyrics(ana.theme, Date.now() >>> 0);
    }
    const look = MV.look in MV_LOOKS ? MV.look : 'film', style = MV.style === 'auto' ? ana.style : MV.style, mood = MV.mood === 'auto' ? ana.mood : MV.mood;
    const title = (ana.title || '我們的故事').trim();
    // 素材大約多長
    for (const it of MV.items) if (it.kind === 'video' && !it.dur) { try { await mvThumb(it, 32); } catch (e) { it.dur = 4; } }
    const mediaLen = MV.items.reduce((a, it) => a + (it.kind === 'video' ? Math.min(it.dur || 4, 8) : 2.6), 0);
    // 2 作曲＋演唱
    let song = null, file = null, beat, bar, secs, lyrics = [], dur;
    if (MV.music) {
      const lyr = songParseLyrics(MV.lyrics);
      const singer = lyr.length ? MV.singer : 'none';
      MV.step = '正在作曲…'; mvStep();
      const seed = (Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0;
      const p = { seed, style, mood, tempo: 'auto', lead: 'auto', end: 'end', secs: Math.max(20, mediaLen), drums: true, bass: true, melody: true, vocal: false, lyrics: lyr, singer, sing: singFor(singer, MV.male) };
      SING.fast = (navigator.hardwareConcurrency || 4) <= 4 || matchMedia('(pointer: coarse)').matches;
      song = await songRender(p, st => { MV.step = st; mvStep(); });
      if (p.singError) toast('歌手這次沒辦法唱（' + (/http|load|fetch/i.test(p.singError.message || '') ? '下載不到模型' : '這台裝置跑不動') + '），已改成樂器演奏旋律＋KTV 歌詞。', 7000);
      aiStatus(null);
      file = new File([songWav(song.L, song.R)], title + '.wav', { type: 'audio/wav' });
      beat = song.beat; bar = song.bar; secs = song.secTimes; lyrics = song.lyrics; dur = song.dur;
      rememberMusic(file, { title: title + '（AI 生成 MV）', credit: '' });
    } else {
      const bpm = look === 'neon' ? 112 : look === 'fresh' ? 92 : 96;
      beat = 60 / bpm; bar = beat * 4;
      const nb = Math.max(4, Math.round(clamp(mediaLen, 10, 120) / bar));
      dur = nb * bar;
      const a = Math.max(1, Math.round(nb * 0.15)), c0 = Math.round(nb * 0.45), c1 = Math.round(nb * 0.8);
      secs = [{ kind: 'intro', t0: 0, t1: a * bar }, { kind: 'verse', t0: a * bar, t1: c0 * bar }, { kind: 'chorus', t0: c0 * bar, t1: c1 * bar }, { kind: 'outro', t0: c1 * bar, t1: dur }];
    }
    // 3 讀素材
    MV.step = '正在剪輯…'; mvStep();
    pause();
    if (V.music) V.music.el.pause();
    for (const v of V.voices) v.el.pause();
    V.clips = []; V.texts = []; V.music = null; V.voices = []; V.overlays = []; V.sel = V.selText = V.selVoice = V.selOver = null; V.t = 0;
    V.aspect = MV.aspect;
    STT.auto = false;
    const base = [];
    for (let i = 0; i < MV.items.length; i++) {
      const it = MV.items[i];
      aiStatus('正在讀取素材 ' + (i + 1) + ' / ' + MV.items.length + '…', i / MV.items.length);
      try {
        if (it.kind === 'video') { await addVideoFile(it.file); base.push(V.clips.pop()); }
        else { const cv = await fileToCanvas(it.file, 3840); base.push(newClip('image', cv, it.file.name, 3, thumbOf(cv, cv.width, cv.height))); }
      } catch (e) { /* 讀不了的略過 */ }
    }
    aiStatus(null);
    if (!base.length) throw new Error('empty');
    // 4 照節拍切：前奏一小節一段、主歌一小節、副歌半小節（更快）、尾奏兩小節
    const L = MV_LOOKS[look], cuts = [];
    for (const s of secs) {
      const step = s.kind === 'chorus' ? (look === 'fresh' ? bar : bar / 2) : s.kind === 'outro' ? bar * 2 : bar;
      for (let t = s.t0; t < s.t1 - 0.05; t += step) cuts.push({ t0: t, t1: Math.min(s.t1, t + step), kind: s.kind, first: t === s.t0 });
    }
    if (cuts.length) cuts[cuts.length - 1].t1 = dur;
    // 每支影片會被用幾次：先挑好不同的精彩片段
    const uses = new Map();
    cuts.forEach((c, i) => { const b = base[i % base.length]; uses.set(b, (uses.get(b) || 0) + 1); });
    const starts = new Map();
    for (const [b, n] of uses) if (b.kind === 'video') { try { starts.set(b, await pickSegments(b, Math.min(b.srcDur, bar * 0.75), Math.min(n, Math.max(1, Math.floor(b.srcDur / (bar * 0.6)))))); } catch (e) { starts.set(b, [0]); } }
    const usedCount = new Map(), out = [];
    cuts.forEach((cut, i) => {
      const b = base[i % base.length], k = usedCount.get(b) || 0;
      usedCount.set(b, k + 1);
      const c = k ? { ...b, id: ++vid, cap: { ...b.cap } } : b;
      const len = cut.t1 - cut.t0;
      if (c.kind === 'video') {
        const ss = starts.get(b) || [0], s0 = ss[k % ss.length] || 0;
        // 主歌和前奏的影片放慢一點，比較有 MV 的感覺
        let speed = (cut.kind === 'verse' || cut.kind === 'intro') && look !== 'neon' ? 0.7 : 1;
        const avail = c.srcDur - s0;
        if (avail < len * speed) speed = Math.max(0.35, avail / len);
        c.in = Math.max(0, Math.min(s0, c.srcDur - len * speed)); c.speed = speed; c.out = Math.min(c.srcDur, c.in + len * speed);
        c.vol = MV.music ? 0 : 1;
      } else { c.in = 0; c.out = len; c.speed = 1; }
      c.filter = L.filter; c.vig = L.vig;
      c.kb = c.kind === 'image' ? (i % 3 === 0 ? 'in' : i % 3 === 1 ? 'out' : 'in') : 'none';
      c.trans = !i ? 'none' : cut.first ? (cut.kind === 'chorus' ? 'zoom' : 'fade') : look === 'fresh' ? 'fade' : cut.kind === 'verse' && i % 4 === 0 ? 'fade' : 'none';
      c.fit = 'cover';   // MV 一律滿版（直式畫面放橫的素材會裁掉兩邊）
      c.fadeIn = c.fadeOut = c.fade = false;
      out.push(c);
    });
    out[out.length - 1].fadeOut = true;
    V.clips = out;
    // 5 音樂、MV 效果
    if (file) { setMusicFile(file, { title: title + '（AI 生成 MV）', credit: '' }); V.music.vol = 1; V.music.fadeOut = false; }
    V.mv = {
      look, beat, bar, secs, lyrics, title, sub: MV.ana && MV.ana.engine === 'claude' && MV.ana.scene ? '' : '',
      credit: MV.music ? (lyrics.length && MV.singer === 'ai' ? 'Vocal：幻晓伊（AI 歌聲，旋转P 製作）' : lyrics.length && MV.singer === 'tts' ? 'Vocal：光影工作室調音歌手' : '') : '',
      music: !!file, flags: { bars: L.bars > 0, flash: true, pulse: true, leak: L.leak > 0, grain: L.grain > 0, lyrics: true, title: true }
    };
    STT.auto = sttWas;
    MV.busy = false; MV.step = '';
    setMode('video');
    setVideoSize(); rebuildTL(); vPanel(); seek(0);
    vCommit();
    toast('MV 做好了：' + fmtTime(totalDur()).replace(/\.\d$/, '') + '。按「播放」看看，右邊「MV 效果」可以調整，滿意就按「匯出」。', 7000);
  } catch (e) {
    STT.auto = sttWas;
    aiStatus(null);
    MV.busy = false; MV.step = '';
    toast(e.message === 'empty' ? '這些檔案都讀不了，可能是瀏覽器不支援的格式。' : /http|load|fetch/i.test(e.message || '') ? 'AI 歌手下載失敗：請確認網路；Claude 版請改用獨立網址，或改選「調音歌手」。' : '做 MV 時發生問題：' + (e.message || '未知原因'), 6000);
    mvRender();
  }
}

// ── MV 效果（畫在剪輯的每一格上；預覽和匯出都一樣） ──
let mvGrainCv = null;
function mvSecAt(t) { const M = V.mv; return M.secs.find(s => t >= s.t0 && t < s.t1) || M.secs[M.secs.length - 1] || { kind: 'verse', t0: 0, t1: 1e9 }; }
function mvDraw(ctx, W, H) {
  const M = V.mv;
  if (!M) return;
  const L = MV_LOOKS[M.look] || MV_LOOKS.film, F = M.flags, t = V.t, beat = M.beat;
  const bi = Math.floor(t / beat + 1e-6), bt = t - bi * beat, sec = mvSecAt(t), chorus = sec.kind === 'chorus';
  // 節拍放大：副歌每一拍（霓虹每一拍都放大）
  if (F.pulse && (chorus || M.look === 'neon') && L.pulse) {
    const k = 1 + L.pulse * (chorus ? 1 : 0.5) * Math.exp(-bt / 0.11);
    if (k > 1.002) {
      if (!V.mvTmp || V.mvTmp.width !== W || V.mvTmp.height !== H) V.mvTmp = mk(W, H);
      const x = V.mvTmp.getContext('2d');
      x.clearRect(0, 0, W, H); x.drawImage(ctx.canvas, 0, 0);
      ctx.drawImage(V.mvTmp, -(W * k - W) / 2, -(H * k - H) / 2, W * k, H * k);
    }
  }
  // 漏光：兩團暖色光慢慢飄，段落開頭比較亮
  if (F.leak && L.leak) {
    const since = t - sec.t0, boost = Math.exp(-since / 1.2) * 0.6;
    ctx.save(); ctx.globalCompositeOperation = 'screen';
    for (let i = 0; i < 2; i++) {
      const px = W * (0.5 + 0.55 * Math.sin(t * 0.21 + i * 2.4)), py = H * (0.35 + 0.4 * Math.cos(t * 0.17 + i * 1.7)), r = Math.max(W, H) * (0.55 + 0.1 * i);
      const g = ctx.createRadialGradient(px, py, 0, px, py, r), a = L.leak * (0.6 + 0.4 * Math.sin(t * 0.5 + i)) + L.leak * boost;
      const col = M.look === 'neon' ? (i ? '120,80,255' : '255,60,170') : M.look === 'fresh' ? (i ? '255,230,200' : '200,230,255') : (i ? '255,120,60' : '255,190,110');
      g.addColorStop(0, 'rgba(' + col + ',' + a.toFixed(3) + ')'); g.addColorStop(1, 'rgba(' + col + ',0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }
  // 閃光：段落開頭一下大的；副歌每小節一下小的
  if (F.flash) {
    const since = t - sec.t0;
    let a = sec.t0 > 0 && since < 0.5 && (sec.kind === 'chorus' || sec.kind === 'bridge') ? 0.55 * Math.exp(-since / 0.12) : 0;
    if (chorus) { const barT = (t - sec.t0) % M.bar; if (barT < 0.3) a = Math.max(a, 0.16 * Math.exp(-barT / 0.08)); }
    if (a > 0.01) { ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.fillStyle = 'rgba(' + L.flash + ',' + a.toFixed(3) + ')'; ctx.fillRect(0, 0, W, H); ctx.restore(); }
  }
  // 底片顆粒
  if (F.grain && L.grain) {
    if (!mvGrainCv) {
      mvGrainCv = mk(160, 160);
      const x = mvGrainCv.getContext('2d'), d = x.createImageData(160, 160), rnd = songRng(99);
      for (let i = 0; i < d.data.length; i += 4) { const v = 128 + (rnd() - 0.5) * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
      x.putImageData(d, 0, 0);
    }
    const fr = Math.floor(t * 24), ox = (fr * 37) % 160, oy = (fr * 61) % 160;
    ctx.save(); ctx.globalCompositeOperation = 'overlay'; ctx.globalAlpha = L.grain;
    const sc = Math.max(1, Math.round(Math.min(W, H) / 540));
    for (let y = -oy * sc; y < H; y += 160 * sc) for (let x = -ox * sc; x < W; x += 160 * sc) ctx.drawImage(mvGrainCv, x, y, 160 * sc, 160 * sc);
    ctx.restore();
  }
  // 寬銀幕黑邊
  if (F.bars && L.bars) {
    const bh = Math.round(H * (W > H ? Math.max(L.bars, (H - W / 2.35) / 2 / H) : L.bars * 0.7));
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, bh); ctx.fillRect(0, H - bh, W, bh);
  }
}
function mvBarH(W, H) { const M = V.mv, L = MV_LOOKS[M.look]; return M.flags.bars && L.bars ? Math.round(H * (W > H ? Math.max(L.bars, (H - W / 2.35) / 2 / H) : L.bars * 0.7)) : 0; }
// 片頭、KTV 歌詞、片尾
function mvDrawText(ctx, W, H) {
  const M = V.mv;
  if (!M) return;
  const L = MV_LOOKS[M.look] || MV_LOOKS.film, t = V.t, total = totalDur(), fam = FONTS[L.font][1], u = Math.min(W, H);
  const card = (lines, a, spread) => {
    ctx.save(); ctx.globalAlpha = a; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    lines.forEach(([txt, size, y, col, weight]) => {
      ctx.font = (weight || 700) + ' ' + size + 'px ' + fam;
      if ('letterSpacing' in ctx) ctx.letterSpacing = (spread * size * 0.35).toFixed(1) + 'px';
      ctx.shadowColor = 'rgba(0,0,0,.6)'; ctx.shadowBlur = size * 0.3;
      ctx.fillStyle = col || '#fff'; ctx.fillText(txt, W / 2, y);
    });
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.restore();
  };
  // 片頭：前 3.5 秒
  if (M.flags.title && t < 3.6) {
    const a = Math.min(1, t / 0.6, (3.6 - t) / 0.7), sp = 0.2 + 0.8 * easeOut(Math.min(1, t / 3));
    const ts = u * 0.1;
    card([[M.title, ts, H * 0.47], ['— ' + (M.music ? 'AI MUSIC VIDEO' : 'MUSIC VIDEO') + ' —', u * 0.028, H * 0.47 + ts * 0.95, 'rgba(255,255,255,.8)', 500]], a, sp);
  }
  // 片尾：最後 3 秒
  if (M.flags.title && total > 8 && t > total - 3) {
    const a = Math.min(1, (t - (total - 3)) / 0.6);
    const lines = [[M.title, u * 0.075, H * 0.44]];
    if (M.credit) lines.push([M.credit, u * 0.03, H * 0.44 + u * 0.09, 'rgba(255,255,255,.85)', 500]);
    if (M.music) lines.push(['Music：光影工作室 AI 作曲', u * 0.03, H * 0.44 + u * (M.credit ? 0.135 : 0.09), 'rgba(255,255,255,.85)', 500]);
    card(lines, a, 0.4);
  }
  // KTV 歌詞：唱到哪個字，那個字就變色
  if (M.flags.lyrics && M.lyrics && M.lyrics.length) {
    const ln = M.lyrics.find(l => t >= l.t0 - 0.45 && t <= l.t1 + 0.35);
    if (ln) {
      const size = u * (W > H ? 0.06 : 0.058), y = H - mvBarH(W, H) - size * (W > H ? 1.1 : 2.2);
      const a = Math.min(1, (t - (ln.t0 - 0.45)) / 0.3, (ln.t1 + 0.35 - t) / 0.3);
      ctx.save();
      ctx.font = '700 ' + size + 'px ' + fam; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
      const tw = ctx.measureText(ln.text).width, x0 = (W - tw) / 2;
      // 已經唱到第幾個字（含正在唱的那個字唱了幾成）
      const syl = [...ln.text];
      let k = 0, part = 0;
      for (let i = 0; i < ln.chars.length; i++) { const c = ln.chars[i]; if (t >= c.t + c.d) k = i + 1; else if (t >= c.t) { k = i; part = (t - c.t) / c.d; break; } else break; }
      // 對到文字裡的位置（標點不唱，跟著前一個字）
      let seen = 0, idx = syl.length;
      for (let i = 0; i < syl.length; i++) { if (/[㐀-鿿豈-﫿]/.test(syl[i])) { if (seen === k) { idx = i; break; } seen++; } }
      const wDone = ctx.measureText(syl.slice(0, idx).join('')).width, wCur = idx < syl.length ? ctx.measureText(syl[idx]).width : 0, fillW = wDone + wCur * part;
      ctx.globalAlpha = a;
      ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.16; ctx.strokeStyle = 'rgba(0,0,0,.75)';
      ctx.strokeText(ln.text, x0, y);
      ctx.fillStyle = '#ffffff'; ctx.fillText(ln.text, x0, y);
      if (fillW > 0) { ctx.save(); ctx.beginPath(); ctx.rect(x0 - 2, y - size, fillW + 2, size * 2); ctx.clip(); ctx.fillStyle = L.hl; ctx.fillText(ln.text, x0, y); ctx.restore(); }
      ctx.restore();
    }
  }
}
// 手動剪輯右邊的「MV 效果」
function mvVideoPanel(root) {
  const M = V.mv;
  if (!M) return;
  const el = group(root, 'proj.mv', 'MV 效果', true);
  chips(el, Object.entries(MV_LOOKS).map(([k, l]) => [k, l.name]), M.look, v => {
    M.look = v; const L = MV_LOOKS[v];
    for (const c of V.clips) { c.filter = L.filter; c.vig = L.vig; }
    M.flags.bars = L.bars > 0; M.flags.grain = L.grain > 0; M.flags.leak = L.leak > 0;
    vPanel(); drawFrame();
  });
  el.append(h('div', { class: 'chips' }, [['title', '片頭片尾字'], ['lyrics', 'KTV 歌詞'], ['bars', '寬銀幕黑邊'], ['flash', '節拍閃光'], ['pulse', '節拍放大'], ['leak', '漏光'], ['grain', '底片顆粒']]
    .filter(([k]) => k !== 'lyrics' || (M.lyrics && M.lyrics.length))
    .map(([k, label]) => h('button', { class: 'btn', 'aria-pressed': String(!!M.flags[k]), text: label, onclick: e => { M.flags[k] = !M.flags[k]; e.currentTarget.setAttribute('aria-pressed', String(M.flags[k])); drawFrame(); } }))));
  const ti = h('input', { type: 'text', id: 'mvTitle', maxlength: 16, value: M.title });
  ti.addEventListener('input', () => { M.title = ti.value; drawFrame(); });
  el.append(h('label', { class: 'field', for: 'mvTitle' }, '片名', ti));
  el.append(h('p', { text: '效果跟著音樂的節拍。換掉配樂或大幅改動片段長度後，節拍可能會對不上。' }));
  el.append(h('button', { class: 'btn ghost wide', text: '移除 MV 效果', onclick: () => { V.mv = null; vPanel(); drawFrame(); } }));
}

// ── 畫面（放在 AI 作曲頁的「AI 生成 MV」分頁） ──
function addMvFiles(files) {
  let skipped = 0;
  for (const f of files) {
    if (f.type.startsWith('image/') || f.type.startsWith('video/')) MV.items.push({ file: f, url: URL.createObjectURL(f), kind: f.type.startsWith('video/') ? 'video' : 'image' });
    else skipped++;
  }
  if (skipped) toast('有 ' + skipped + ' 個檔案不是圖片或影片，已略過');
  MV.ana = null;
  mvRender();
}
let mvStepEl = null;
function mvStep() { if (mvStepEl) mvStepEl.textContent = MV.step; }
function mvRender() { if (MODE === 'music' && SONG.page === 'mv') songPanel(); }
function mvPanel(el) {
  const card = (title, hint, cls) => { const c = h('section', { class: 'auto-card' + (cls ? ' ' + cls : '') }, title ? h('h2', { text: title }) : null, hint ? h('p', { text: hint }) : null); el.append(c); return c; };
  el.append(h('div', { class: 'song-hero' }, h('h1', { text: 'AI 生成 MV' }),
    h('p', { class: 'home-lead', text: '放進照片和影片，AI 看內容寫歌詞、作曲、找歌手唱，再跟著節拍剪成有 MV 感的影片。也可以不要音樂，只做 MV 畫面。' })));
  // 1 素材
  let c = card('1　素材', MV.items.length ? '已加入 ' + MV.items.length + ' 個。按住縮圖拖曳可以換順序。' : '照片、影片都可以，建議 5 到 20 個。');
  if (MV.items.length) {
    const grid = h('div', { class: 'auto-thumbs' }, MV.items.map((it, i) => {
      const media = it.kind === 'image' ? h('img', { src: it.url, alt: '', draggable: 'false' }) : h('video', { src: it.url + '#t=0.3', muted: true, preload: 'metadata', playsinline: true });
      return h('div', { class: 'auto-thumb', title: it.file.name }, media, it.kind === 'video' ? h('span', { text: '影片' }) : null,
        h('button', { 'aria-label': '移除 ' + it.file.name, text: '×', onclick: () => { if (!AU.items.some(a => a.url === it.url)) URL.revokeObjectURL(it.url); MV.items.splice(i, 1); MV.ana = null; mvRender(); } }));
    }));
    c.append(grid);
    sortableThumbs(grid, MV.items, () => mvRender());
  }
  const addRow = h('div', { class: 'chips' }, h('button', { class: 'btn ' + (MV.items.length ? '' : 'primary'), text: MV.items.length ? '再加入照片或影片' : '加入照片或影片', onclick: async () => addMvFiles(await pickFiles($('#fileMedia'))) }));
  if (!MV.items.length && AU.items.length) addRow.append(h('button', { class: 'btn', text: '用智能剪輯的素材（' + AU.items.length + ' 個）', onclick: () => { MV.items = AU.items.map(it => ({ ...it })); mvRender(); } }));
  c.append(addRow);
  // 2 主題
  c = card('2　這支影片在說什麼？（可不填）');
  const th = h('input', { type: 'text', id: 'mvTheme', maxlength: 40, placeholder: '例如：畢業旅行、阿嬤八十大壽、和毛孩的週末' });
  th.value = MV.theme;
  th.addEventListener('input', () => { MV.theme = th.value; MV.ana = null; });
  c.append(th);
  // 3 音樂
  c = card('3　音樂');
  chips(c, [['yes', '有音樂（作曲＋演唱）'], ['no', '不要音樂（只做 MV 畫面）']], MV.music ? 'yes' : 'no', v => { MV.music = v === 'yes'; mvRender(); });
  if (MV.music) {
    c.append(h('h3', { text: '歌詞' }));
    const ta = h('textarea', { id: 'mvLyrics', rows: 6, placeholder: '[主歌]\n陽光灑在海邊的小路\n我們笑著一起奔跑\n[副歌]\n就讓海風帶走煩惱\n這一刻我們都很好' });
    ta.value = MV.lyrics;
    ta.addEventListener('input', () => { MV.lyrics = ta.value; });
    c.append(ta);
    c.append(h('div', { class: 'chips' },
      h('button', { class: 'btn', disabled: MV.writing || MV.busy, text: MV.writing ? '正在寫…' : 'AI 看素材寫歌詞', onclick: mvWriteLyrics }),
      MV.lyrics ? h('button', { class: 'btn ghost', text: '清空（只要伴奏）', onclick: () => { MV.lyrics = ''; mvRender(); } }) : null));
    c.append(h('p', { class: 'hint', text: MV.note || '可以自己寫，也可以讓 AI 寫好再改。每一行是一句，最好 6 到 9 個字；用 [主歌]、[副歌] 分段。不填會自動寫。' }));
    c.append(h('h3', { text: '誰來唱' }));
    chips(c, SING_SINGERS, MV.singer, v => { MV.singer = v; mvRender(); });
    if (MV.singer === 'tts') chips(c, [['f', '女聲'], ['m', '男聲']], MV.male ? 'm' : 'f', v => { MV.male = v === 'm'; });
    if (MV.singer !== 'none' && window.claude && window.claude.use) c.append(h('p', { class: 'warn', text: '演唱要下載歌手模型，只有在獨立網址能用。在這裡會改成樂器演奏旋律＋KTV 歌詞。' }));
    c.append(h('p', { class: 'hint', text: MV.singer === 'ai' ? 'AI 歌手（幻晓伊）唱得比較自然。第一次要下載約 85MB，唱一首大約 1 到 3 分鐘，建議用電腦。' : MV.singer === 'tts' ? '調音歌手用語音念出每個字再調成旋律，像機器人在唱，速度快、手機也能用。' : '不唱：只有伴奏，歌詞會變成跟著旋律跑的 KTV 字幕，可以自己跟著唱。' }));
    const more = group(c, 'mv.more', '配樂風格');
    more.append(h('h3', { text: '風格' }));
    chips(more, [['auto', '依素材自動']].concat(Object.entries(SONG_STYLES).map(([k, s]) => [k, s.name])), MV.style, v => { MV.style = v; });
    more.append(h('h3', { text: '情緒' }));
    chips(more, SONG_MOODS.map(m => m[0] === 'auto' ? ['auto', '依素材自動'] : m), MV.mood, v => { MV.mood = v; });
  }
  // 4 MV 樣式
  c = card('4　MV 樣式');
  c.append(h('div', { class: 'song-styles' }, Object.entries(MV_LOOKS).map(([k, l]) => h('button', {
    class: 'song-style mv-look', 'aria-pressed': String(MV.look === k), 'data-look': k, onclick: () => { MV.look = k; MV.lookSet = true; mvRender(); }
  }, h('i'), h('strong', { text: l.name }), h('span', { text: l.desc })))));
  c.append(h('h3', { text: '比例' }));
  chips(c, [['9:16', '直式 9:16'], ['16:9', '橫式 16:9'], ['1:1', '方形 1:1'], ['4:5', '4:5']], MV.aspect, v => { MV.aspect = v; });
  // 開始
  const go = h('section', { class: 'auto-card auto-go song-go' });
  if (V.clips.length) go.append(h('p', { text: '「手動剪輯」裡目前有 ' + V.clips.length + ' 個片段，生成後會被這支 MV 取代（可以在手動剪輯按「復原」找回來）。' }));
  go.append(h('button', { class: 'btn primary wide big', disabled: MV.busy || !MV.items.length, text: MV.busy ? '正在生成 MV…' : '生成 MV', onclick: mvBuild }));
  if (MV.busy || MV.writing) { mvStepEl = h('p', { class: 'song-step', text: MV.step }); go.append(h('div', { class: 'progress song-prog' }, h('div')), mvStepEl); }
  else { mvStepEl = null; go.append(h('p', { text: '完成後會切到「手動剪輯」，可以預覽、微調，再按「匯出」。' })); }
  el.append(go);
}

// 首頁「AI 生成 MV」卡片直接打開 MV 分頁
{ const b = $('.home-music'); if (b) b.addEventListener('click', () => { SONG.page = 'mv'; }); }

// Claude 版不能下載歌手模型：預設不唱
if (window.claude && window.claude.use) MV.singer = 'none';

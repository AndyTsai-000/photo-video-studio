// AI 指令：打一句話，自動用修圖裡已經有的工具幫你修。
// Claude 版：把照片縮圖和指令交給 Claude，它看過照片再決定要用哪些工具、數值多少、要清除的東西在哪裡。
// 獨立網址：用關鍵字比對聽懂常見說法，數值依照片的明暗、鮮豔程度自動估；比對不出來時（電腦上）可以請瀏覽器裡的小型 AI 幫忙理解。
// 不管哪一種，最後都變成同一份「步驟清單」，一步一步套用，每一步都能復原。
const AIC = { text: '', busy: false, steps: null, before: null, unknown: false, engine: '' };
const AIC_EXAMPLES = ['照片太暗，調亮一點，顏色鮮豔些', '皮膚磨皮、美白，臉瘦一點', '背景模糊，像單眼拍的', '天空換成藍天', '把右下角的路人去掉', '改成復古底片風', '裁成 IG 正方形，下面加一行字「週年慶」'];
const AIC_COLORS = [['酒紅', '#7b1f32'], ['淺藍', '#9cc7f0'], ['粉紅', '#ff8fb1'], ['咖啡', '#6b3e26'], ['白', '#ffffff'], ['黑', '#1a1a1a'], ['紅', '#e53935'], ['粉', '#ff8fb1'], ['橘', '#ff8a3d'], ['黃', '#ffd24a'], ['綠', '#43a047'], ['藍', '#3b7fd4'], ['紫', '#7d5ba6'], ['灰', '#9e9e9e'], ['銀', '#c7c9cc'], ['棕', '#6b3e26'], ['金', '#c9a36b'], ['米', '#f3e9dc']];
const AIC_HAIR = { '#ffffff': '#c7c9cc', '#1a1a1a': '#1d1a1a', '#e53935': '#7b1f32', '#ff8fb1': '#e58fb0', '#3b7fd4': '#6f8fb8', '#9e9e9e': '#c7c9cc', '#ffd24a': '#c9a36b' };
const AIC_ADJ_NAMES = Object.fromEntries(ADJ.map(a => [a[0], a[1]]));

// ── 照片量測：獨立網址看不到照片內容，至少依明暗和鮮豔程度決定要調多少 ──
function aicMeasure() {
  const s = Math.min(1, 160 / Math.max(P.base.width, P.base.height)), c = mk(P.base.width * s, P.base.height * s), x = c.getContext('2d');
  x.drawImage(P.base, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  let sl = 0, ss = 0, n = 0;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b);
    sl += 0.299 * r + 0.587 * g + 0.114 * b; ss += mx ? (mx - Math.min(r, g, b)) / mx : 0; n++;
  }
  return { lum: sl / n / 255, sat: ss / n };
}

// ── 關鍵字比對 ──
// 一句話先切成幾個小句，每個小句各自判斷「要做什麼」和「做多少」
function aicClauses(text) {
  return String(text).replace(/[「『“"][^」』”"]*[」』”"]/g, m => m.replace(/[，,。；;、]/g, '\u0001'))
    .split(/[，,。；;！!？?\n]+|然後|並且|而且|接著|另外|還有/).map(s => s.replace(/\u0001/g, '，').trim()).filter(Boolean);
}
function aicStrength(c) {
  if (/一點點|一丁點|微微|稍稍/.test(c)) return 0.45;
  if (/非常|超級|超|很多|大幅|明顯|強烈|一點都不|太.*了.*很/.test(c)) return 1.6;
  if (/很|更|多一點|再多|加強/.test(c)) return 1.25;
  if (/一點|一些|稍微|有點|略/.test(c)) return 0.7;
  return 1;
}
function aicColor(c) {
  for (const [name, hex] of AIC_COLORS) if (c.includes(name)) return hex;
  return null;
}
function aicPos(c) {
  if (/上面|上方|頂端|最上|頂部|上緣/.test(c)) return 'top';
  if (/下面|下方|底部|最下|下緣|底下/.test(c)) return 'bottom';
  if (/中間|正中|中央/.test(c)) return 'center';
  return null;
}
// 「右下角」「左邊」這類位置 → 0～1 的範圍 [x, y, w, h]
function aicRegion(c) {
  const corner = aicCorner(c);
  if (corner) return [corner[1] === 'r' ? 0.5 : 0, corner[0] === 'b' ? 0.5 : 0, 0.5, 0.5];
  if (/左(邊|側|方)/.test(c)) return [0, 0, 0.5, 1];
  if (/右(邊|側|方)/.test(c)) return [0.5, 0, 0.5, 1];
  if (/上(面|方)|頂/.test(c)) return [0, 0, 1, 0.5];
  if (/下(面|方)|底下/.test(c)) return [0, 0.5, 1, 0.5];
  if (/中間|正中/.test(c)) return [0.2, 0.2, 0.6, 0.6];
  return null;
}
// 「路人」「車」「狗」…… → 物件偵測模型（COCO）的類別
const AIC_THINGS = [[/路人|人/, ['person']], [/機車|摩托車/, ['motorcycle']], [/腳踏車|單車|自行車/, ['bicycle']], [/車/, ['car', 'truck', 'bus', 'motorcycle']], [/狗/, ['dog']], [/貓/, ['cat']], [/鳥|鴿子/, ['bird']], [/椅子/, ['chair']], [/瓶子|寶特瓶/, ['bottle']], [/傘/, ['umbrella']], [/包包|背包/, ['handbag', 'backpack', 'suitcase']]];
function aicTargets(c) { for (const [re, cats] of AIC_THINGS) if (re.test(c)) return cats; return null; }
const DET_MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
// 找出要清除的東西：先用物件偵測框出位置，再用「自動選取」選出整個形狀。
// 清路人時，畫面裡最大的那個人當作主角不清除
async function aicFindObjects(base, region, cats) {
  const v = await mpVision();
  if (!PRO.det) PRO.det = await v.ObjectDetector.createFromOptions(PRO.files, { baseOptions: { modelAssetPath: DET_MODEL, delegate: 'CPU' }, runningMode: 'IMAGE', scoreThreshold: 0.25, maxResults: 20 });
  const { c, s: k } = smallCopy(base, 1280), res = PRO.det.detect(c), W = base.width, H = base.height;
  let boxes = res.detections.filter(d => d.categories.some(x => cats.includes(x.categoryName))).map(d => {
    const b = d.boundingBox;
    return { x: b.originX / k, y: b.originY / k, w: b.width / k, h: b.height / k };
  }).sort((p, q) => q.w * q.h - p.w * p.h);
  if (!boxes.length) return null;
  if (cats.includes('person')) boxes = boxes.length === 1 ? boxes.filter(b => b.w * b.h < W * H * 0.12) : boxes.slice(1);
  const r = region || [0, 0, 1, 1];
  boxes = boxes.filter(b => { const cx = (b.x + b.w / 2) / W, cy = (b.y + b.h / 2) / H; return cx >= r[0] && cx <= r[0] + r[2] && cy >= r[1] && cy <= r[1] + r[3]; });
  if (!boxes.length) return null;
  const out = mk(W, H), ox = out.getContext('2d');
  for (const b of boxes.slice(0, 6)) {
    let sel = null;
    const pts = [[0.5, 0.5], [0.5, 0.3], [0.5, 0.7]].map(([u, w]) => ({ x: b.x + b.w * u, y: b.y + b.h * w }));
    try { sel = await aiSegment(base, pts); } catch (e) { sel = null; }
    // 選出來的範圍要在框附近、而且不能比框大太多，不然就直接清整個框
    let ok = false;
    if (sel) {
      const sx = sel.getContext('2d'), bx = Math.max(0, Math.floor(b.x - b.w * 0.3)), by = Math.max(0, Math.floor(b.y - b.h * 0.3)), bw = Math.min(W - bx, Math.ceil(b.w * 1.6)), bh = Math.min(H - by, Math.ceil(b.h * 1.6));
      const inside = sx.getImageData(bx, by, bw, bh).data, all = sx.getImageData(0, 0, W, H).data;
      let a = 0, t = 0;
      for (let i = 3; i < inside.length; i += 16) if (inside[i] > 127) a++;
      for (let i = 3; i < all.length; i += 16) if (all[i] > 127) t++;
      ok = a > 20 && a >= t * 0.85 && a * 16 < b.w * b.h * 1.5;
    }
    if (ok) { ox.filter = 'blur(' + Math.max(2, Math.round(Math.min(b.w, b.h) * 0.03)) + 'px)'; ox.drawImage(sel, 0, 0); ox.drawImage(sel, 0, 0); ox.filter = 'none'; }
    else { ox.fillStyle = '#ff3c5a'; ox.fillRect(b.x - b.w * 0.05, b.y - b.h * 0.04, b.w * 1.1, b.h * 1.08); }
  }
  return { mask: out, count: boxes.length };
}
function aicCorner(c) {
  const b = /下/.test(c), t = /上/.test(c), r = /右/.test(c), l = /左/.test(c);
  if ((b || t) && (r || l)) return (b ? 'b' : 't') + (r ? 'r' : 'l');
  return null;
}
// 回傳步驟清單（每一步是 { do: 種類, ... }，和 Claude 回覆的格式一樣）
function aicParse(text) {
  const ops = [], m = P.base ? aicMeasure() : { lum: 0.5, sat: 0.4 };
  const adj = {}, beauty = {}, face = {}, body = {};
  // 同一句話裡說了兩次（「太暗了，調亮一點」）不要加兩次：同方向取比較大的那個，反方向才相加
  const add = (o, k, v) => { const a = o[k] || 0; o[k] = a && Math.sign(a) === Math.sign(v) ? (Math.abs(v) > Math.abs(a) ? v : a) : a + v; };
  const want = (re, c) => re.test(c);
  let filterDone = false, matched = false;
  for (const c of aicClauses(text)) {
    const k = aicStrength(c), less = /不要那麼|不要太|少一點|降低|減少|淡一點|弱一點|小一點|太.{0,3}了/.test(c);
    const before = ops.length + Object.keys(adj).length + Object.keys(beauty).length + Object.keys(face).length + Object.keys(body).length;
    // 復原
    if (want(/恢復原圖|還原|回到原本|重來|全部取消|全部重設/, c)) { ops.push({ do: 'reset' }); matched = true; continue; }
    // 修復、上色（「改成黑白」是濾鏡，「黑白照變彩色」才是上色）
    if (want(/上色|變彩色|變成彩色|黑白照.*(彩色|顏色)/, c)) ops.push({ do: 'restore', kind: 'color' });
    else if (want(/修復|老照片|舊照片|高清|解析度|畫質|模糊.*(清楚|清晰)|(清楚|清晰).*模糊|很糊|拍糊/, c)) ops.push({ do: 'restore', kind: want(/臉/, c) && !want(/畫質|解析度/, c) ? 'face' : 'all' });
    // 動漫風、臉打碼
    else if (want(/動漫|動畫風|卡通風|卡通化|漫畫|線稿|二次元|日漫|宮崎|新海/, c) && (filterDone = true)) ops.push({ do: 'anime', style: want(/黑白漫畫|漫畫/, c) && !want(/動漫/, c) ? 'manga' : want(/線稿|素描/, c) ? 'sketch' : want(/日系|二次元|日漫|大眼/, c) ? 'face' : 'anime' });
    else if (want(/(臉|人臉|路人).{0,6}(馬賽克|打碼|模糊掉|遮住|遮起來)|(馬賽克|打碼).{0,6}臉/, c)) ops.push({ do: 'mosaicFaces', kind: want(/模糊/, c) ? 'blur' : 'mosaic' });
    // 浮水印、清除
    else if (want(/浮水印|水印|logo|LOGO|Logo/, c)) ops.push({ do: 'watermark', corner: aicCorner(c) });
    else if (want(/路人|電線|垃圾|雜物|(去掉|去除|移除|清除|刪掉|拿掉|P掉|p掉).*(人|東西|物品|物件|車|招牌)/, c) && !want(/背景/, c)) ops.push({ do: 'remove', hint: c, region: aicRegion(c), targets: aicTargets(c) });
    // 天空
    if (want(/天空|藍天|晚霞|星空|夜空|白雲/, c) && !want(/天空.*(太亮|過曝)/, c)) {
      const type = want(/星|夜/, c) ? 'night' : want(/晚霞|夕陽|日落/, c) ? 'sunset' : want(/黃昏|粉紫/, c) ? 'dusk' : want(/晴|萬里無雲|沒有雲/, c) ? 'clear' : 'clouds';
      ops.push({ do: 'sky', type });
    }
    // 去背、背景
    if (want(/背景.*(模糊|糊|散景|虛化)|(模糊|虛化).*背景|單眼|淺景深|景深|人像模式|散景/, c)) ops.push({ do: 'cutout', bg: 'blur' });
    else if (want(/去背|摳圖|背景(去掉|拿掉|刪掉|透明|移除)|(去掉|拿掉|移除)背景|透明背景/, c)) ops.push({ do: 'cutout', bg: 'transparent' });
    else if (want(/背景.*(換|改|變)|(換|改).*背景/, c)) { const col = aicColor(c.slice(c.indexOf('背景'))); ops.push({ do: 'cutout', bg: col ? 'color' : 'transparent', color: col }); }
    // 換色（頭髮、衣服）
    if (want(/頭髮|髮色|染髮|染成/, c) && aicColor(c)) ops.push({ do: 'recolor', part: 'hair', color: AIC_HAIR[aicColor(c)] || aicColor(c) });
    else if (want(/衣服|上衣|外套|襯衫|洋裝|T恤/, c) && aicColor(c)) ops.push({ do: 'recolor', part: 'clothes', color: aicColor(c) });
    // 美體
    if (want(/長腿|腿長|腿.*長/, c)) add(body, 'legs', 40 * k);
    if (want(/增高|長高|變高|高一點|個子/, c)) add(body, 'height', 40 * k);
    if (want(/瘦身|瘦腰|腰.*細|細腰|身材|瘦一點|變瘦/, c) && !want(/臉/, c)) add(body, 'slim', 40 * k);
    // 五官
    if (want(/大眼|眼睛.*大|放大眼/, c)) add(face, 'eye', 35 * k);
    if (want(/瘦臉|臉.*(小|瘦)|小臉|v臉|V臉/, c)) add(face, 'slim', 35 * k);
    if (want(/瘦鼻|鼻子.*(小|挺|瘦)/, c)) add(face, 'nose', 35 * k);
    if (want(/微笑|笑一點|笑容|嘴角|開心一點/, c)) add(face, 'smile', 40 * k);
    if (want(/下巴/, c)) add(face, 'chin', (want(/短|收/, c) ? -30 : 30) * k);
    // 化妝
    if (want(/卸妝|素顏/, c)) ops.push({ do: 'makeup', preset: 'none' });
    else if (want(/紅唇|正紅/, c)) ops.push({ do: 'makeup', preset: 'red' });
    else if (want(/甜美妝|甜甜的妝/, c)) ops.push({ do: 'makeup', preset: 'sweet' });
    else if (want(/口紅|唇色|塗唇/, c)) ops.push({ do: 'makeup', lip: Math.round(50 * k), lipColor: aicColor(c) && aicColor(c) !== '#ffffff' ? aicColor(c) : null });
    else if (want(/化妝|上妝|妝容|淡妝|化個妝/, c)) ops.push({ do: 'makeup', preset: 'natural' });
    if (want(/腮紅/, c)) ops.push({ do: 'makeup', blush: Math.round(35 * k) });
    if (want(/眼影/, c)) ops.push({ do: 'makeup', shadow: Math.round(30 * k) });
    // 膚質
    if (want(/磨皮|皮膚.*(光滑|細|好|嫩|乾淨)|去痘|痘|斑|皺紋|毛孔|膚質/, c)) add(beauty, 'smooth', 45 * k);
    if (want(/美白|白一點|白皙|皮膚.*白|膚色.*亮/, c) && !want(/背景|天空|牆/, c)) add(beauty, 'whiten', 35 * k);
    if (want(/紅潤|氣色/, c)) add(beauty, 'rosy', 30 * k);
    if (want(/^美顏$|美顏一下|幫我美顏|修.*漂亮.*臉|臉.*修.*漂亮/, c)) { add(beauty, 'smooth', 40); add(beauty, 'whiten', 20); add(beauty, 'rosy', 15); }
    // 濾鏡（一個指令只套一種）
    if (!filterDone) {
      const F = [[/黑白/, 'bw'], [/復古|懷舊|老派/, 'vintage'], [/底片|膠片|菲林/, 'film'], [/日系/, 'japan'], [/清新/, 'fresh'], [/暖陽/, 'warm'], [/冷調/, 'cool'], [/戲劇|電影感/, 'drama'], [/甜美/, 'sweet'], [/夜景/, 'night'], [/摩卡/, 'mocha'], [/薄荷/, 'mint'], [/霓虹|賽博/, 'neon'], [/高級灰|灰調|莫蘭迪/, 'grey'], [/HDR|hdr/, 'hdr'], [/夕陽(風|色|濾鏡|感)/, 'sunset'], [/鮮豔(風|濾鏡)/, 'vivid']];
      const hit = F.find(([re]) => re.test(c) && !(re.source === '黑白' && /上色|彩色/.test(c)) && !(re.source === '甜美' && /妝/.test(c)));
      if (hit) { ops.push({ do: 'filter', name: hit[1] }); filterDone = true; }
    }
    const FX = [[/素描/, 'sketch'], [/柔光|夢幻|光暈/, 'glow'], [/故障/, 'glitch'], [/像素風|像素化/, 'pixel'], [/移軸|微縮/, 'tilt'], [/鏡像|對稱/, 'mirror']].find(([re]) => re.test(c));
    if (FX) ops.push({ do: 'effect', name: FX[1] });
    // 光線
    if (want(/一鍵|自動調|幫我調好|自動修|自動優化|修好看|調好看|看起來好看/, c)) ops.push({ do: 'auto' });
    const darkWords = /太暗|很暗|暗暗|偏暗|不夠亮|調亮|變亮|亮一點|亮一些|提亮|更亮|亮度(高|加|提|調高)|明亮|亮起來/;
    const brightWords = /太亮|過曝|曝光過度|調暗|變暗|暗一點|暗一些|亮度(低|降|調低)|不要那麼亮|刺眼/;
    if (want(/逆光|背光|臉.*(黑|暗)/, c)) { add(adj, 'shadows', 35 * k); add(adj, 'highlights', -15 * k); }
    else if (want(/陰影|暗部/, c) && want(/亮|提|看清楚/, c)) add(adj, 'shadows', 30 * k);
    else if (want(/高光|亮部|天空.*(太亮|過曝)/, c)) add(adj, 'highlights', -30 * k);
    else if (want(darkWords, c) && !want(/背景|天空/, c) && !want(/皮膚|膚/, c)) {
      const v = m.lum < 0.5 ? clamp((0.52 - m.lum) * 160, 15, 40) : 15;
      add(adj, 'brightness', Math.round(v * k)); if (m.lum < 0.4) add(adj, 'shadows', Math.round(15 * k));
    } else if (want(brightWords, c)) {
      const v = m.lum > 0.55 ? clamp((m.lum - 0.5) * 140, 14, 35) : 14;
      add(adj, 'brightness', -Math.round(v * k)); add(adj, 'highlights', -Math.round(12 * k));
    }
    if (want(/鮮豔|飽和|色彩.*(濃|豐富|飽滿)|顏色.*(濃|鮮|飽滿|漂亮|好看)|有活力/, c) && !want(/鮮豔(風|濾鏡)/, c)) {
      const v = less ? -20 : clamp((0.5 - m.sat) * 70, 12, 30);
      add(adj, 'saturation', Math.round(v * k)); if (!less) add(adj, 'vibrance', Math.round(12 * k));
    } else if (want(/低飽和|顏色.*淡|淡雅|不要那麼鮮豔|降低飽和|素一點/, c)) add(adj, 'saturation', -Math.round(22 * k));
    if (want(/對比/, c)) add(adj, 'contrast', (want(/太低|太弱|不夠|太淡/, c) ? 18 : want(/太強|太高|太重|降低|減少|小一點|弱一點|低一點|柔/, c) ? -15 : 18) * k);
    else if (want(/立體|層次|通透/, c)) { add(adj, 'contrast', 12 * k); add(adj, 'clarity', 15 * k); }
    else if (want(/柔和|柔一點|朦朧/, c)) add(adj, 'contrast', -12 * k);
    if (want(/暖|溫暖|偏黃|黃一點|溫馨/, c) && !want(/太暖|太黃/, c)) add(adj, 'temp', 20 * k);
    if (want(/冷色|冷一點|清冷|偏藍|藍一點|冷冷|太暖|太黃/, c) && !want(/天空/, c)) add(adj, 'temp', -20 * k);
    if (want(/太綠|偏綠/, c)) add(adj, 'tint', 15 * k);
    if (want(/太紅|偏紅|偏紫/, c)) add(adj, 'tint', -15 * k);
    if (want(/銳利|銳化|清晰|清楚一點|細節/, c) && !ops.some(o => o.do === 'restore')) { add(adj, 'sharpen', 30 * k); add(adj, 'clarity', 12 * k); }
    if (want(/降噪|雜訊|噪點|顆粒太多/, c)) add(adj, 'denoise', 40 * k);
    else if (want(/顆粒|底片感/, c) && !filterDone) add(adj, 'grain', 25 * k);
    if (want(/暗角/, c)) add(adj, 'vignette', (less ? -30 : 30) * k);
    if (want(/褪色|霧面|霧霧/, c)) add(adj, 'fade', 25 * k);
    if (want(/柔焦/, c)) add(adj, 'blur', 25 * k);
    // 構圖
    const R = [[/IG.*直|4\s*[:：比]\s*5/, '4:5'], [/正方形|方形|1\s*[:：比]\s*1|IG|ig|Instagram/, '1:1'], [/限動|限時動態|直式|9\s*[:：比]\s*16|桌布|Reels|reels|抖音|短影音/, '9:16'], [/橫式|16\s*[:：比]\s*9|YouTube|youtube|封面|寬螢幕/, '16:9'], [/3\s*[:：比]\s*4/, '3:4'], [/4\s*[:：比]\s*3/, '4:3']];
    if (want(/裁|剪成|切成|比例|尺寸|改成.*(正方形|直式|橫式)/, c)) { const r = R.find(([re]) => re.test(c)); if (r) ops.push({ do: 'crop', ratio: r[1] }); }
    if (want(/向右轉|順時針|右轉|轉向右|往右轉/, c)) ops.push({ do: 'rotate', dir: 'cw' });
    else if (want(/向左轉|逆時針|左轉|轉向左|往左轉/, c)) ops.push({ do: 'rotate', dir: 'ccw' });
    else if (want(/轉正|轉90|轉 90/, c)) ops.push({ do: 'rotate', dir: 'cw' });
    if (want(/左右翻|水平翻/, c)) ops.push({ do: 'flip', dir: 'h' });
    else if (want(/上下翻|垂直翻|倒過來/, c)) ops.push({ do: 'flip', dir: 'v' });
    // 文字、貼圖、邊框
    const q = c.match(/[「『“"]([^」』”"]+)[」』”"]/), tm = c.match(/(?:加|寫|打|放)(?:上|一行|一段|個|些)*(?:字|文字|標題|標語)[：:，, ]*(.*)$/);
    if (q || tm) {
      const col = aicColor(c.replace(q ? q[0] : '', ''));
      ops.push({ do: 'text', text: (q ? q[1] : tm[1].replace(/(在|到)?(上面|下面|中間|上方|下方|底部)$/, '')).trim() || '輸入文字', pos: aicPos(c.replace(q ? q[0] : '', '')) || 'bottom', color: col });
    }
    const S = [[/愛心/, '❤️'], [/星星/, '⭐'], [/皇冠/, '👑'], [/閃亮|亮晶晶/, '✨'], [/花/, '🌸'], [/蝴蝶結/, '🎀']].find(([re]) => re.test(c) && /貼|加/.test(c));
    if (S) ops.push({ do: 'sticker', emoji: S[1], pos: aicPos(c) || 'corner' });
    const FR = [[/拍立得/, 'polaroid'], [/底片框|底片邊/, 'film'], [/圓角/, 'round'], [/圓形/, 'circle'], [/白邊|白框/, 'solid'], [/相角/, 'corner'], [/細線框/, 'line'], [/陰影框|立體/, 'shadow'], [/邊框|相框|框/, 'solid']].find(([re]) => re.test(c) && /框|邊|拍立得|圓角|圓形|相角/.test(c));
    if (FR) ops.push({ do: 'frame', type: FR[1] });
    const after = ops.length + Object.keys(adj).length + Object.keys(beauty).length + Object.keys(face).length + Object.keys(body).length;
    if (after > before) matched = true;
  }
  const round = o => { for (const key in o) o[key] = Math.round(o[key]); return o; };
  if (Object.keys(adj).length) ops.push({ do: 'adjust', add: true, ...round(adj) });
  if (Object.keys(beauty).length) ops.push({ do: 'beauty', add: true, ...round(beauty) });
  if (Object.keys(face).length) ops.push({ do: 'face', add: true, ...round(face) });
  if (Object.keys(body).length) ops.push({ do: 'body', add: true, ...round(body) });
  // 同一種工具只留第一次（「背景模糊，像單眼拍的」只要做一次）
  const once = new Set(['anime', 'mosaicFaces', 'cutout', 'sky', 'restore', 'filter', 'effect', 'crop', 'auto', 'watermark', 'remove', 'reset', 'frame']), seen = new Set();
  const out = ops.filter(o => { if (!once.has(o.do)) return true; if (seen.has(o.do)) return false; seen.add(o.do); return true; });
  return matched ? out : [];
}

// ── Claude 版：看照片再決定 ──
const AIC_SCHEMA = `每一步是一個物件，"do" 是種類：
{"do":"adjust", 亮度等數值是「在目前數值上加減」的量（-60～60）：brightness 亮度, contrast 對比, saturation 飽和度, vibrance 自然飽和, exposure 曝光, temp 色溫(+暖), tint 色調(+洋紅/-綠), highlights 高光, shadows 陰影, fade 褪色, clarity 清晰度, sharpen 銳利, blur 柔焦, vignette 暗角, grain 顆粒, denoise 降噪}
{"do":"auto"} 一鍵自動調整光線色彩
{"do":"filter","name":"fresh|warm|cool|japan|film|vintage|bw|drama|vivid|sweet|night|mocha|mint|sunset|neon|grey|hdr|none"} 濾鏡
{"do":"effect","name":"sketch|glow|glitch|pixel|tilt|mirror|none"} 特效
{"do":"beauty","smooth":0-100,"whiten":0-100,"rosy":0-100} 磨皮美白紅潤（目標值）
{"do":"face","eye":0-100,"slim":0-100,"nose":0-100,"smile":0-100,"chin":-100~100} 大眼瘦臉瘦鼻微笑下巴（目標值，只在有臉時用）
{"do":"makeup","preset":"none|natural|sweet|fresh|red"} 或 {"do":"makeup","lip":0-100,"lipColor":"#hex","blush":0-100,"shadow":0-100}
{"do":"body","legs":0-100,"height":0-100,"slim":0-100} 長腿增高瘦身（目標值，建議不超過 50）
{"do":"cutout","bg":"transparent|blur|color","color":"#hex"} 去背；blur 是人像模式背景模糊
{"do":"sky","type":"clouds|clear|sunset|dusk|night"} 換天空
{"do":"recolor","part":"hair|clothes","color":"#hex"} 頭髮或衣服換色
{"do":"remove","box":[x,y,w,h]} 清除照片裡的人或物品，box 是 0～1 的相對位置，要框住整個物件
{"do":"watermark","box":[x,y,w,h]} 去除浮水印或文字
{"do":"restore","kind":"all|face|sr|color"} AI 修復：all 畫質＋臉、face 只修臉、sr 只提升畫質、color 黑白照上色
{"do":"anime","style":"anime|face|sketch|manga"} 動漫風：anime 動畫（風景、全身）、face 日系人像（臉部近照）、sketch 素描線稿、manga 黑白漫畫
{"do":"mosaicFaces","kind":"mosaic|blur"} 把照片裡所有人的臉打上馬賽克或模糊（保護隱私）
{"do":"crop","ratio":"1:1|4:5|3:4|9:16|16:9|4:3"} 裁切比例
{"do":"rotate","dir":"cw|ccw"}、{"do":"flip","dir":"h|v"}
{"do":"text","text":"文字","pos":"top|center|bottom","color":"#hex"} 加文字
{"do":"sticker","emoji":"❤️","pos":"top|center|bottom|corner"}
{"do":"frame","type":"none|solid|line|double|corner|shadow|polaroid|film|round|circle|gradient"} 邊框
{"do":"reset"} 回到原本的樣子（取消調整、濾鏡、美顏）`;
async function aicAskClaude(text, sample) {
  let images = false;
  try { images = !!(sample.limits && (await sample.limits()).images); } catch (e) { images = false; }
  const cur = Object.entries(P.adj).filter(([, v]) => v).map(([k, v]) => k + '=' + v).join(', ') || '全部是 0';
  const prompt = '你是修圖助理。使用者用一句話描述想怎麼修這張照片，請把它換成修圖工具的步驟。' +
    (images ? '附上的是照片的縮圖，請先看照片再決定數值（例如照片偏暗多少就補多少、要清除的東西在哪裡）。' : '看不到照片，數值用保守的中間值。') +
    '只做使用者要求的事，不要自己加別的效果。數值要自然，不要誇張。\n\n' + AIC_SCHEMA +
    '\n\n目前的調整數值：' + cur + '；照片 ' + P.base.width + '×' + P.base.height + '。' +
    '\n使用者說：「' + text + '」\n\n只回覆 JSON：{"ops":[步驟…],"note":"一句話說明你做了什麼，或哪些做不到（台灣繁體中文）"}';
  const opts = { cache: false, modelTier: 'default' };
  if (images) {
    const s = Math.min(1, 1024 / Math.max(P.base.width, P.base.height)), c = mk(Math.round(P.base.width * s), Math.round(P.base.height * s));
    c.getContext('2d').drawImage(P.base, 0, 0, c.width, c.height);
    opts.images = [await new Promise(r => c.toBlob(r, 'image/jpeg', 0.85))];
  }
  const res = await sample.json(prompt, opts);
  if (!res || !Array.isArray(res.ops)) throw new Error('format');
  return { ops: res.ops.filter(o => o && typeof o.do === 'string'), note: typeof res.note === 'string' ? res.note : '' };
}
// 獨立網址的備援：比對不出來時，請瀏覽器裡的小型 AI 把這句話對應到標準說法，再交給關鍵字比對
const AIC_CANON = ['調亮', '調暗', '顏色鮮豔', '顏色淡一點', '對比強一點', '暖色調', '冷色調', '銳利一點', '降噪', '一鍵自動調整', '磨皮', '美白', '紅潤', '大眼', '瘦臉', '微笑', '化淡妝', '長腿', '增高', '瘦身', '去背', '背景模糊', '換藍天', '換晚霞天空', '頭髮染成棕色', '修復模糊照片', '黑白照上色', '改成黑白', '變成動漫風', '變成日系動漫人物', '變成黑白漫畫', '把臉打馬賽克', '復古風', '日系風', '底片風', '清新風', '裁成正方形', '裁成直式 9:16', '加拍立得邊框'];
async function aicAskLocal(text) {
  const out = await llmLocal([
    { role: 'system', content: '你把使用者的修圖要求對應到清單裡的編號。只回覆編號，用逗號分開，最多 6 個。清單裡沒有對應的就回覆 0。' },
    { role: 'user', content: '清單：\n' + AIC_CANON.map((s, i) => (i + 1) + '. ' + s).join('\n') + '\n\n要求：「' + text + '」\n編號： /no_think' }
  ], 40, true);
  const nums = [...String(out).replace(/<think>[\s\S]*?<\/think>/g, '').matchAll(/\d+/g)].map(x => +x[0]).filter(n => n >= 1 && n <= AIC_CANON.length);
  return [...new Set(nums)].slice(0, 6).map(n => AIC_CANON[n - 1]).join('，');
}

// ── 執行 ──
const AIC_ORDER = ['reset', 'restore', 'watermark', 'remove', 'mosaicFaces', 'body', 'sky', 'cutout', 'recolor', 'auto', 'adjust', 'filter', 'effect', 'beauty', 'face', 'makeup', 'anime', 'rotate', 'flip', 'crop', 'text', 'sticker', 'frame'];
const AIC_LABEL = { anime: '動漫風', mosaicFaces: '臉部打碼', reset: '回到原本的樣子', restore: 'AI 修復', watermark: '去除浮水印', remove: '清除', body: '美體', sky: '換天空', cutout: '去背', recolor: '換色', auto: '一鍵自動調整', adjust: '調整', filter: '濾鏡', effect: '特效', beauty: '美顏', face: '五官', makeup: '化妝', rotate: '旋轉', flip: '翻轉', crop: '裁切', text: '加文字', sticker: '加貼圖', frame: '邊框' };
const aicNum = (v, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? clamp(Math.round(n), lo, hi) : null; };
const aicHex = v => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : null;
const aicBox = b => Array.isArray(b) && b.length === 4 && b.every(v => Number.isFinite(+v)) ? b.map(v => clamp(+v, 0, 1)) : null;
const aicSign = v => (v > 0 ? '+' : '') + v;
// 每一步回傳說明文字；做不到就丟出錯誤（訊息會顯示在清單上）
async function aicRun(o) {
  const base0 = P.base, fail = msg => { throw new Error(msg); };
  const changed = () => P.base !== base0;
  switch (o.do) {
    case 'reset': {
      pushHistory(); resetAdj(); P.preset = 'none'; P.presetAmt = 100; P.fx = { type: 'none', amt: 60 };
      P.beauty = { smooth: 0, whiten: 0, rosy: 0 }; P.shape = { eye: 0, slim: 0, nose: 0, smile: 0, chin: 0 }; P.makeup = { ...P.makeup, lip: 0, blush: 0, shadow: 0, preset: 'none' };
      P.frame = { ...P.frame, type: 'none' }; P.hsl = {};
      return '取消調整、濾鏡、美顏和邊框';
    }
    case 'adjust': {
      const parts = [];
      pushHistory();
      for (const [k, , mn, mx] of ADJ) {
        if (o[k] == null) continue;
        const v = aicNum(o[k], -100, 100);
        if (!v) continue;
        P.adj[k] = clamp((o.add === false ? 0 : P.adj[k]) + v, mn, mx);
        parts.push(AIC_ADJ_NAMES[k] + ' ' + aicSign(v));
      }
      if (!parts.length) { P.hist.pop(); syncHistButtons(); fail('沒有要調的數值'); }
      return parts.join('、');
    }
    case 'auto': autoAdjust(); return '依照片的明暗和色偏自動調整';
    case 'filter': {
      const p = PRESETS.find(x => x[0] === o.name);
      if (!p) fail('沒有這個濾鏡');
      pushHistory(); P.preset = p[0]; P.presetAmt = aicNum(o.amt, 10, 100) || 100;
      return p[1];
    }
    case 'effect': {
      const f = PHOTO_FX.find(x => x[0] === o.name);
      if (!f) fail('沒有這個特效');
      pushHistory(); P.fx = { type: f[0], amt: aicNum(o.amt, 10, 100) || 60 };
      return f[1];
    }
    case 'beauty': {
      const parts = [];
      pushHistory();
      for (const [k, n] of [['smooth', '磨皮'], ['whiten', '美白'], ['rosy', '紅潤']]) {
        if (o[k] == null) continue;
        const v = clamp(o.add ? P.beauty[k] + (+o[k] || 0) : (+o[k] || 0), 0, 100) | 0;
        P.beauty[k] = v; parts.push(n + ' ' + v);
      }
      return parts.join('、');
    }
    case 'face': case 'makeup': {
      const faces = await ensureFaces(P.base);
      if (!faces || !faces.length) fail('照片裡找不到臉');
      pushHistory();
      if (o.do === 'face') {
        const parts = [];
        for (const [k, n, mn, mx] of SHAPE_KEYS) {
          if (o[k] == null) continue;
          const v = clamp(Math.round(o.add ? P.shape[k] + (+o[k] || 0) : (+o[k] || 0)), mn, mx);
          P.shape[k] = v; parts.push(n.replace(/（.*$/, '') + ' ' + v);
        }
        return parts.join('、');
      }
      const pr = MAKEUP_PRESETS.find(p => p[0] === o.preset);
      if (pr) { Object.assign(P.makeup, pr[2], { preset: pr[0] }); return pr[1] + '妝容'; }
      const parts = [];
      if (o.lip != null) { P.makeup.lip = aicNum(o.lip, 0, 100); if (aicHex(o.lipColor)) P.makeup.lipColor = aicHex(o.lipColor); parts.push('口紅 ' + P.makeup.lip); }
      if (o.blush != null) { P.makeup.blush = aicNum(o.blush, 0, 100); parts.push('腮紅 ' + P.makeup.blush); }
      if (o.shadow != null) { P.makeup.shadow = aicNum(o.shadow, 0, 100); parts.push('眼影 ' + P.makeup.shadow); }
      return parts.join('、');
    }
    case 'body': {
      const B = await prepareBody();
      if (!B || B.none) fail('找不到人的身體（要拍到肩膀和腰）');
      pushHistory();
      const parts = [];
      for (const [k, n] of [['legs', '長腿'], ['height', '增高'], ['slim', '瘦身']]) {
        if (o[k] == null) continue;
        B[k] = clamp(Math.round(o.add ? B[k] + (+o[k] || 0) : (+o[k] || 0)), 0, 100); parts.push(n + ' ' + B[k]);
      }
      applyBody();
      return parts.join('、');
    }
    case 'cutout': {
      const portrait = o.bg === 'blur';
      if (!P.cut) { await runCutout({ portrait }); if (!P.cut) fail('去背沒有成功'); }
      else pushHistory();
      if (portrait) { P.cut.bg.type = 'blur'; P.cut.bg.blur = Math.max(P.cut.bg.blur || 0, 45); P.cut.feather = Math.max(P.cut.feather, 1.5); return '人像模式：背景模糊'; }
      if (o.bg === 'color' && aicHex(o.color)) { P.cut.bg.type = 'color'; P.cut.bg.color = aicHex(o.color); return '背景換成純色'; }
      P.cut.bg.type = 'transparent';
      return '背景改成透明（匯出 PNG 才會保留透明）';
    }
    case 'sky': {
      const type = SKY_TYPES.some(t => t[0] === o.type && t[0] !== 'image') ? o.type : 'clouds';
      if (!P.sky) {
        const mask = await skySegment(P.base);
        if (changed()) fail('照片在處理期間被改過了');
        const b = maskBox(mask);
        if (!b || b.frac < 0.02) fail('這張照片找不到天空');
        pushHistory();
        P.sky = { mask, type, harmon: 40, img: null, imgId: 0 };
      } else { pushHistory(); P.sky.type = type; }
      return SKY_TYPES.find(t => t[0] === type)[1];
    }
    case 'recolor': {
      const part = o.part === 'clothes' ? 'clothes' : 'hair', color = aicHex(o.color) || TINT_COLORS[0];
      const mask = await partMask(P.base, part === 'hair' ? 1 : 4);
      if (changed()) fail('照片在處理期間被改過了');
      if (!mask) fail(part === 'hair' ? '找不到頭髮' : '找不到衣服');
      P.tintColor = color;
      addTint(part, mask);
      return (part === 'hair' ? '頭髮' : '衣服') + '換色';
    }
    case 'remove': case 'watermark': {
      const box = aicBox(o.box), W = P.base.width, H = P.base.height;
      if (o.do === 'watermark' && !box && o.corner) { P.mark = null; markCorner(o.corner); }
      else if (box) {
        P.mark = mk(W, H);
        const x = P.mark.getContext('2d'), bx = box[0] * W, by = box[1] * H, bw = box[2] * W, bh = box[3] * H;
        let sel = null;
        if (o.do === 'remove') {
          // 用方框中間幾個點自動選出整個物件；選不到就清除整個方框
          const pts = [[0.5, 0.5], [0.5, 0.35], [0.5, 0.65], [0.4, 0.5], [0.6, 0.5]].map(([u, v]) => ({ x: bx + bw * u, y: by + bh * v }));
          try { sel = await aiSegment(P.base, pts); } catch (e) { sel = null; }
        }
        if (sel) x.drawImage(sel, 0, 0);
        else { x.fillStyle = '#ff3c5a'; x.fillRect(bx - bw * 0.04, by - bh * 0.04, bw * 1.08, bh * 1.08); }
      } else if (o.do === 'remove' && o.targets && o.targets.length) {
        // 沒有框：自己找（Claude 沒回位置、或是獨立網址的規則判斷）
        const what = o.targets.includes('person') ? '路人' : '要清除的東西';
        let got = null;
        try { aiStatus('正在找照片裡的' + what + '…', 1); got = await aicFindObjects(P.base, aicBox(o.region), o.targets); } catch (e) { got = null; }
        aiStatus(null);
        if (!got) { AIC.paint = 'remove'; fail('找不到' + (o.region ? '那個位置的' : '') + what + '，請在照片上塗一下要清除的地方，再按「清除塗紅的地方」'); }
        P.mark = got.mask;
      } else {
        AIC.paint = o.do === 'remove' ? 'remove' : 'wm';
        fail(o.do === 'remove' ? '需要你在照片上塗一下要清除的東西，再按「清除塗紅的地方」' : '需要你把浮水印框起來或塗起來，再按清除');
      }
      await runRemove();
      if (!changed()) fail('清除沒有成功');
      return o.do === 'remove' ? '清除指定的人或物品' : '去除浮水印';
    }
    case 'anime': {
      const st = ANIME_STYLES.some(a => a[0] === o.style) ? o.style : 'anime';
      await runAnime(st);
      if (!changed()) fail('動漫風沒有完成');
      return ANIME_STYLES.find(a => a[0] === st)[1];
    }
    case 'mosaicFaces': {
      await autoMosaicFaces(o.kind === 'blur' ? 'blur' : 'mosaic');
      if (!changed()) fail('照片裡找不到臉');
      return o.kind === 'blur' ? '臉部模糊' : '臉部馬賽克';
    }
    case 'restore': {
      const kind = ['all', 'face', 'sr', 'color'].includes(o.kind) ? o.kind : 'all';
      await runRestore(kind);
      if (!changed()) fail('修復沒有完成');
      return { all: '畫質＋臉部', face: '臉部', sr: '畫質', color: '黑白照上色' }[kind];
    }
    case 'crop': {
      const m = String(o.ratio || '').match(/^(\d+)\s*:\s*(\d+)$/);
      if (!m) fail('看不懂裁切比例');
      const r = +m[1] / +m[2], cur = P.base.width / P.base.height;
      if (Math.abs(cur - r) < 0.01) return '已經是 ' + o.ratio + '，不用裁';
      setCropRatio(r); applyCrop(); P.cropRatio = 0;
      return '比例 ' + o.ratio;
    }
    case 'rotate': rotate90(o.dir !== 'ccw'); return o.dir === 'ccw' ? '向左轉 90°' : '向右轉 90°';
    case 'flip': flip(o.dir !== 'v'); return o.dir === 'v' ? '上下翻轉' : '左右翻轉';
    case 'text': case 'sticker': {
      const W = P.base.width, H = P.base.height, m = Math.min(W, H), pos = o.pos || 'bottom';
      const y = pos === 'top' ? H * 0.12 : pos === 'center' ? H / 2 : H * 0.88;
      pushHistory();
      if (o.do === 'text') {
        const text = String(o.text || '輸入文字').slice(0, 80), size = Math.min(m * 0.1, W * 0.86 / Math.max(2, text.length));
        const color = aicHex(o.color) || '#ffffff';
        const t = { type: 'text', text, x: W / 2, y, size, rot: 0, color, stroke: true, strokeColor: contrastOf(color), font: 'hei', bold: true };
        P.objects.push(t); loadFontFor(t); P.sel = t;
        return '「' + text + '」';
      }
      const s = { type: 'sticker', text: String(o.emoji || '❤️').slice(0, 4), x: pos === 'corner' ? W * 0.85 : W / 2, y: pos === 'corner' ? H * 0.15 : y, size: m * 0.18, rot: 0 };
      P.objects.push(s); P.sel = s;
      return s.text;
    }
    case 'frame': {
      const types = ['none', 'solid', 'line', 'double', 'corner', 'shadow', 'polaroid', 'film', 'round', 'circle', 'gradient'];
      if (!types.includes(o.type)) fail('沒有這種邊框');
      pushHistory(); P.frame.type = o.type;
      if (o.type === 'film' && P.frame.color === '#ffffff') P.frame.color = '#1a1a1a';
      return { none: '取消邊框', solid: '純色邊', line: '細線', double: '雙線', corner: '相角', shadow: '立體陰影', polaroid: '拍立得', film: '底片', round: '圓角', circle: '圓形', gradient: '漸層' }[o.type];
    }
  }
  fail('這一步看不懂');
}
async function aicStart(fromLocalAi) {
  const text = AIC.text.trim();
  if (AIC.busy || !P.base) return;
  if (!text) { toast('先打字說說想怎麼修，例如：照片太暗，調亮一點'); $('#aicText') && $('#aicText').focus(); return; }
  AIC.busy = true; AIC.steps = null; AIC.unknown = false; AIC.note = ''; AIC.paint = null;
  showTool('aicmd');
  let ops = [], note = '';
  try {
    let sample = null;
    if (!fromLocalAi && window.claude && window.claude.use) { try { sample = await window.claude.use('sample'); } catch (e) { sample = null; } }
    if (sample) {
      aiStatus('AI 正在看照片、想要怎麼修…', 1);
      try { const r = await aicAskClaude(text, sample); ops = r.ops; note = r.note; AIC.engine = 'claude'; }
      catch (e) { ops = []; }
      aiStatus(null);
    }
    if (!ops.length && fromLocalAi) {
      aiStatus('瀏覽器裡的 AI 正在理解這句話…', 1);
      try { const canon = await aicAskLocal(text); if (canon) ops = aicParse(canon); } catch (e) { ops = []; }
      aiStatus(null);
      if (!ops.length) note = 'AI 也看不懂這句話，換個說法試試看，例如「調亮一點」「背景模糊」。';
    }
    if (!ops.length && !fromLocalAi) { ops = aicParse(text); AIC.engine = sample && ops.length ? 'rules' : AIC.engine; }
  } catch (e) { ops = []; }
  if (!ops.length) {
    AIC.busy = false; AIC.unknown = true; AIC.note = note;
    showTool('aicmd');
    return;
  }
  ops.sort((a, b) => AIC_ORDER.indexOf(a.do) - AIC_ORDER.indexOf(b.do));
  AIC.before = snapshot(); AIC.beforeBase = P.base;
  AIC.steps = ops.map(o => ({ o, label: AIC_LABEL[o.do] || o.do, state: 'wait', msg: '' }));
  AIC.note = note;
  showTool('aicmd');
  // 執行期間各工具會跳出提示，先收起來，改成顯示在步驟清單上
  const realToast = window.toast;
  let said = '';
  window.toast = msg => { said = String(msg || ''); };
  try {
    for (const s of AIC.steps) {
      s.state = 'run'; said = ''; aicRenderSteps();
      try { s.msg = await aicRun(s.o) || ''; s.state = 'ok'; }
      catch (e) {
        s.state = 'fail';
        const own = e && e.message && !/^[a-z_]+$/i.test(e.message) ? e.message : '這一步沒有成功';
        // 工具本身有說明原因（例如下載不到模型）就一起顯示
        s.msg = said && !/完成|成功/.test(said) && !/^需要你/.test(own) ? own + '：' + said : own;
      }
      requestRender();
      await new Promise(r => setTimeout(r, 30));
    }
  } finally { window.toast = realToast; aiStatus(null); }
  AIC.busy = false;
  const ok = AIC.steps.filter(s => s.state === 'ok').length;
  if (MODE === 'photo') { P.sel = null; showTool('aicmd'); requestRender(); }
  toast(ok ? '修好了！按住右上角「對比」可以看修圖前' : '這次沒有修改成功', 3500);
}
function aicUndoAll() {
  if (!AIC.before) return;
  pushHistory();
  restore(AIC.before);
  AIC.before = null; AIC.steps = null;
  showTool('aicmd');
  toast('已回到這次指令之前的樣子');
}
function aicRenderSteps() {
  const box = $('#aicSteps');
  if (!box || !AIC.steps) return;
  box.replaceChildren(...AIC.steps.map(s => h('li', { class: 'aic-step ' + s.state },
    h('span', { class: 'aic-ico', text: { wait: '○', run: '…', ok: '✓', fail: '!' }[s.state] }),
    h('span', {}, h('b', { text: s.label }), s.msg ? h('small', { text: s.msg }) : null))));
}
PANELS.aicmd = function (el) {
  el.append(h('h2', { text: 'AI 指令' }));
  const ta = h('textarea', { id: 'aicText', rows: 3, maxlength: 300, placeholder: '說說你想怎麼修，例如：照片太暗調亮一點，皮膚磨皮，背景模糊' });
  ta.value = AIC.text;
  ta.addEventListener('input', () => { AIC.text = ta.value; });
  ta.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); aicStart(false); } });
  el.append(h('label', { class: 'field', for: 'aicText' }, '想怎麼修？', ta));
  el.append(h('button', { class: 'btn primary wide', disabled: AIC.busy, text: AIC.busy ? '正在修圖…' : '開始修圖', onclick: () => aicStart(false) }));
  if (AIC.unknown) {
    el.append(h('p', { class: 'warn', text: AIC.note || '這句話我還聽不懂。換個說法試試看，例如「調亮一點」「皮膚磨皮」「背景模糊」「換藍天」。' }));
    if (!AIC.note && !(window.claude && window.claude.use) && !isTouchDevice()) el.append(h('button', { class: 'btn wide', text: '請瀏覽器裡的 AI 幫忙理解（第一次要下載約 570MB）', onclick: () => aicStart(true) }));
  }
  if (AIC.steps) {
    el.append(h('h3', { text: '這次做了這些事' }));
    el.append(h('ol', { id: 'aicSteps', class: 'aic-steps' }));
    if (AIC.note) el.append(h('p', { text: AIC.note }));
    if (!AIC.busy && AIC.paint) el.append(h('button', { class: 'btn primary wide', text: AIC.paint === 'remove' ? '去「清除」塗抹要清掉的東西' : '去「去除浮水印」框選浮水印', onclick: () => { const t = AIC.paint; AIC.paint = null; showTool(t); } }));
    if (!AIC.busy && AIC.before) el.append(h('div', { class: 'btn-row' },
      h('button', { class: 'btn', text: '取消這次', onclick: aicUndoAll }),
      h('button', { class: 'btn', text: '再說一次', onclick: () => { AIC.text = ''; AIC.steps = null; showTool('aicmd'); setTimeout(() => $('#aicText') && $('#aicText').focus(), 0); } })));
    if (!AIC.busy) el.append(h('p', { text: '還想再改，可以接著說「再亮一點」「磨皮少一點」，或到左邊的工具手動微調。按上方的復原可以一步一步退回。' }));
  }
  const g = group(el, 'aic.examples', '可以這樣說', !AIC.steps);
  g.append(h('div', { class: 'aic-ex' }, AIC_EXAMPLES.map(t => h('button', { class: 'btn', text: t, disabled: AIC.busy, onclick: () => { AIC.text = t; showTool('aicmd'); } }))));
  g.append(h('p', {
    text: window.claude && window.claude.use ? 'AI 會先看照片再決定要用哪些工具、數值調多少。需要下載模型的功能（去背、換天空、清除等）只有在獨立網址才能用。'
      : '會依照片的明暗自動決定數值。說「把右下角的路人去掉」「去掉左邊的車」會自動找出來清除，找不到時再請你塗一下位置。網站本來沒有的效果（例如幫人戴眼鏡、加一隻貓）做不到。'
  }));
  setTimeout(aicRenderSteps, 0);
};
(() => {
  PHOTO_TOOLS.unshift(['aicmd', 'AI 指令']);
  TOOL_ICONS.aicmd = '<path d="M4 20L14.5 9.5M12.8 7.8l3.4 3.4"/><path d="M18 3l.9 2.1L21 6l-2.1.9L18 9l-.9-2.1L15 6l2.1-.9zM8 3.5l.6 1.4 1.4.6-1.4.6L8 7.5l-.6-1.4L6 5.5l1.4-.6zM19 13.5l.6 1.4 1.4.6-1.4.6-.6 1.4-.6-1.4-1.4-.6 1.4-.6z"/>';
  const g = PHOTO_GROUPS.find(x => x[0] === 'AI 工具');
  if (g) g[1].unshift('aicmd');
})();

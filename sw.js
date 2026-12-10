// 映刻 Studio 的 Service Worker：
// 1. 幫網頁加上「跨來源隔離」標頭（COOP / COEP credentialless）：AI 模型才能用多核心一起算，快 2～4 倍
//    （GitHub Pages 不能自己設定標頭，只能在這裡加）
// 2. 網站可以安裝成 App；沒有網路時用上次存下來的版本開啟
// 首頁一律「先上網拿最新的」，拿不到才用存下來的，所以改版不會卡在舊版；
// 帶版本號（?v=81）的程式檔內容不會變，直接用存下來的，再次打開網站時不用等網路

const SHELL = 'yingke-shell-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('yingke-shell-') && k !== SHELL) await caches.delete(k);
  await self.clients.claim();
})()));
function withIsolation(res) {
  if (!res || res.status === 0 || res.type === 'opaque') return res;
  const h = new Headers(res.headers);
  h.set('Cross-Origin-Embedder-Policy', 'credentialless');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // 別的網站的檔案、AI 模型（很大，另外有自己的快取）、影片片段請求都不經過這裡
  if (url.origin !== location.origin || url.pathname.includes('/models/') || req.headers.has('range')) return;
  e.respondWith((async () => {
    if (/[?&]v=\d+/.test(url.search)) {
      const hit = await caches.match(req);
      if (hit) return withIsolation(hit);
    }
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic' && /(\.(html|js|css|webmanifest|png|svg)|\/)$/.test(url.pathname)) {
        const c = await caches.open(SHELL);
        c.put(req, res.clone()).then(async () => {
          // 同一個檔案的舊版本刪掉，快取不會越積越多
          if (!/[?&]v=\d+/.test(url.search)) return;
          for (const k of await c.keys()) { const u = new URL(k.url); if (u.pathname === url.pathname && u.search !== url.search) c.delete(k); }
        }).catch(() => {});
      }
      return withIsolation(res);
    } catch (err) {
      const hit = await caches.match(req) || await caches.match(req, { ignoreSearch: true }) || (req.mode === 'navigate' ? await caches.match('./index.html', { ignoreSearch: true }) || await caches.match('./', { ignoreSearch: true }) : null);
      if (hit) return withIsolation(hit);
      throw err;
    }
  })());
});

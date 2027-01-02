// 一度開いたあとは、電波がなくても使えるようにするための裏方。
// つながっているときは必ず新しいファイルを取りに行くので、更新しても古いまま残ることはない。

const CACHE = 'wanicut-2';
const CORE = [
  './', 'style.css', 'manifest.webmanifest', 'icons/icon.svg', 'vendor/mediabunny.min.mjs',
  ...['actions', 'adopt', 'analyze', 'anim', 'app', 'audio', 'auto', 'auto-pic', 'bake', 'bin', 'cams', 'caps', 'chapters', 'cmds', 'color', 'cutview', 'desk', 'dialogs', 'dock', 'dsp',
    'export-job', 'export-ui', 'exporter', 'files', 'flow', 'fonts', 'fx', 'gif', 'gpu', 'grade', 'home', 'icons', 'job', 'keys', 'lane', 'legacy', 'library', 'lists',
    'main', 'match', 'media', 'meters', 'mixer', 'mobile', 'model', 'monitor', 'motion', 'multi', 'ops', 'pack', 'player', 'presets', 'probe', 'program',
    'props', 'proxy', 'queue', 'quick', 'rec', 'remix', 'render', 'ride', 'samples', 'scene', 'scopes', 'shape', 'song', 'source', 'speech', 'stab', 'storage', 'store', 'subs',
    'text', 'time', 'timeline', 'touch', 'trans', 'ui', 'util', 'wheels', 'xml'].map((n) => `js/${n}.js`),
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CORE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  // 同じ場所にある、ほかのアプリの保存分には触らない
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('wanicut-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const keep = async (req, res) => {
  if (res.ok || res.type === 'opaque') await (await caches.open(CACHE)).put(req, res.clone());
  return res;
};

/** 新しいものを優先。つながらないときだけ保存してあるものを使う */
async function fresh(req, options) {
  try {
    return await keep(req, await fetch(req, options));
  } catch (err) {
    const hit = await caches.match(req, { ignoreSearch: req.mode === 'navigate' });
    if (hit) return hit;
    throw err;
  }
}

/** 中身が変わらないもの（書体）は、保存してあるものを優先 */
const kept = async (req) => (await caches.match(req)) || keep(req, await fetch(req));

self.addEventListener('fetch', (e) => {
  const { request: req } = e, url = new URL(req.url);
  if (req.method !== 'GET' || req.headers.has('range')) return;
  if (req.url.startsWith(self.registration.scope)) e.respondWith(fresh(req, { cache: 'no-cache' }));
  else if (url.hostname === 'fonts.gstatic.com') e.respondWith(kept(req));
  else if (url.hostname === 'fonts.googleapis.com') e.respondWith(fresh(req));
});

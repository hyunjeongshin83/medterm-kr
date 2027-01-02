// 점수를 잴 때 쓰는 작은 서버: GitHub Pages 처럼 글 파일을 gzip 으로 보낸다. 사용: node tools/serve_gzip.cjs <폴더> <포트>
const http = require('http'), fs = require('fs'), path = require('path'), zlib = require('zlib');
const [DIR, PORT] = process.argv.slice(2); const ROOT = path.resolve(DIR);
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.css': 'text/css', '.woff2': 'font/woff2' };
const cache = new Map();
http.createServer((q, r) => {
  let f = path.join(ROOT, decodeURIComponent(q.url.split(/[?#]/)[0])); if (!f.startsWith(ROOT)) { r.writeHead(403).end(); return; }
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { r.writeHead(404).end(); return; }
  const ext = path.extname(f); const zip = !['.png', '.woff2'].includes(ext) && /gzip/.test(q.headers['accept-encoding'] || '');
  const key = f + zip; if (!cache.has(key)) { const b = fs.readFileSync(f); cache.set(key, zip ? zlib.gzipSync(b) : b); }
  const b = cache.get(key);
  r.writeHead(200, { 'content-type': TYPE[ext] || 'application/octet-stream', 'content-length': b.length, 'cache-control': 'max-age=600', ...(zip ? { 'content-encoding': 'gzip' } : {}) }); r.end(b);
}).listen(Number(PORT));

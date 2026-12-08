import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// Standalone demos use their installed published package. Root E2E explicitly
// selects the local build so it continues to test the source under review.
const { parse, parseAll, lint, computeStats } = await import(
  process.env.NGX_META_LOCAL_BUILD === '1'
    ? '../dist/index.js'
    : '@nacho-labs/ngx-component-meta'
);

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const TMP_DIR = path.join(__dirname, '.tmp');

fs.mkdirSync(TMP_DIR, { recursive: true });

const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
};

function servStatic(res, filePath) {
  const ext = path.extname(filePath);
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  try {
    const content = fs.readFileSync(filePath, 'utf-8');
    res.writeHead(200, { 'Content-Type': contentType });
    res.end(content);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString()));
    req.on('error', reject);
  });
}

const ALLOWED_ORIGINS = (
  process.env.CORS_ORIGIN || `http://localhost:${PORT},http://127.0.0.1:${PORT}`
).split(',');

const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'POST' && req.url === '/api/parse') {
    try {
      const body = JSON.parse(await readBody(req));
      const source = body.source || '';

      const tmpFile = path.join(TMP_DIR, 'input.component.ts');
      fs.writeFileSync(tmpFile, source, 'utf-8');

      const docs = parse(tmpFile, {
        shouldIncludeMethods: true,
        shouldIncludeInherited: true,
        shouldIncludeQueries: true,
      });

      const allDocs = parseAll(tmpFile, {
        shouldIncludeMethods: true,
        shouldIncludeInherited: true,
        shouldIncludeQueries: true,
      });

      const lintResult = lint(allDocs);
      const stats = computeStats(allDocs);

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ docs, allDocs, lintResult, stats }, null, 2));
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
    return;
  }

  if (req.method === 'GET') {
    const urlPath = req.url === '/' ? '/index.html' : req.url;
    servStatic(res, path.join(__dirname, urlPath));
    return;
  }

  res.writeHead(404);
  res.end('Not found');
});

server.listen(PORT, () => {
  console.log(`Demo running at http://localhost:${server.address().port}`);
});

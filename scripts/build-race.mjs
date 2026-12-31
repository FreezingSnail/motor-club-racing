#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as viteBuild } from 'vite';

export const POC_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DEFAULT_OUT_DIR = path.join(POC_ROOT, 'dist', 'motor-club-racing');

const APP_ID = 'motor-club-racing';
const MARKER_FILE = '.motor-club-racing-build.json';
const SW_FILE = 'sw.js';
const MANIFEST_FILE = 'manifest.webmanifest';
const THEME_COLOR = '#101816';
const BACKGROUND = [0x10, 0x18, 0x16];
const STRIPES = [
  [0xed, 0x78, 0x56], // coral
  [0xff, 0xad, 0x58], // amber
  [0xff, 0xd2, 0x6e], // gold
];
const ICONS = [
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-maskable-512.png', size: 512, maskable: true },
  { file: 'icon-180.png', size: 180, maskable: false },
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(width, height, rgb) {
  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgb.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB, fully opaque
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// Three wide forward-slanted racing stripes (coral, amber, gold) on evergreen.
// Matches the header mark geometry: 24% stripe, 12% gap, 26% stripe, 12% gap, 26% stripe.
function renderIconPng(size, { maskable = false } = {}) {
  const pixels = Buffer.alloc(size * size * 3);
  const backgroundRow = Buffer.alloc(size * 3);
  for (let x = 0; x < size; x++) {
    backgroundRow[x * 3] = BACKGROUND[0];
    backgroundRow[x * 3 + 1] = BACKGROUND[1];
    backgroundRow[x * 3 + 2] = BACKGROUND[2];
  }
  for (let y = 0; y < size; y++) backgroundRow.copy(pixels, y * size * 3);

  // Maskable content stays inside the 80% circular safe zone.
  const groupWidth = size * (maskable ? 0.48 : 0.58);
  const groupHeight = size * (maskable ? 0.30 : 0.36);
  const shear = Math.tan((21 * Math.PI) / 180);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    const dy = y + 0.5 - half;
    if (Math.abs(dy) > groupHeight / 2) continue;
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - half;
      const baseX = dx + dy * shear;
      const t = (baseX + groupWidth / 2) / groupWidth;
      let stripe = null;
      if (t >= 0 && t < 0.24) stripe = STRIPES[0];
      else if (t >= 0.36 && t < 0.62) stripe = STRIPES[1];
      else if (t >= 0.74 && t <= 1) stripe = STRIPES[2];
      if (!stripe) continue;
      const offset = (y * size + x) * 3;
      pixels[offset] = stripe[0];
      pixels[offset + 1] = stripe[1];
      pixels[offset + 2] = stripe[2];
    }
  }
  return encodePng(size, size, pixels);
}

function buildManifest() {
  return {
    id: './',
    name: 'Motor Club Racing',
    short_name: 'Motor Club',
    description: 'Motor Club Racing — a standalone arcade driving demo.',
    start_url: './',
    scope: './',
    display: 'standalone',
    orientation: 'landscape',
    background_color: THEME_COLOR,
    theme_color: THEME_COLOR,
    icons: [
      { src: './icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: './icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

const PWA_HEAD_TAGS = [
  '<meta name="motor-club-pwa" content="1">',
  '<link rel="manifest" href="./manifest.webmanifest">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
  '<meta name="apple-mobile-web-app-title" content="Motor Club">',
  '<link rel="apple-touch-icon" sizes="180x180" href="./icon-180.png">',
  '<link rel="icon" type="image/png" sizes="192x192" href="./icon-192.png">',
  '<link rel="icon" type="image/png" sizes="512x512" href="./icon-512.png">',
];

function injectPwaMetadata(html) {
  let out = html;
  const managedTags = [
    /[ \t]*<meta\b[^>]*\bname=["']motor-club-pwa["'][^>]*>\s*/gi,
    /[ \t]*<link\b[^>]*\brel=["']manifest["'][^>]*>\s*/gi,
    /[ \t]*<meta\b[^>]*\bname=["']mobile-web-app-capable["'][^>]*>\s*/gi,
    /[ \t]*<meta\b[^>]*\bname=["']apple-mobile-web-app-capable["'][^>]*>\s*/gi,
    /[ \t]*<meta\b[^>]*\bname=["']apple-mobile-web-app-status-bar-style["'][^>]*>\s*/gi,
    /[ \t]*<meta\b[^>]*\bname=["']apple-mobile-web-app-title["'][^>]*>\s*/gi,
    /[ \t]*<link\b[^>]*\brel=["']apple-touch-icon["'][^>]*>\s*/gi,
    /[ \t]*<link\b[^>]*\brel=["'](?:icon|shortcut icon)["'][^>]*>\s*/gi,
  ];
  for (const pattern of managedTags) out = out.replace(pattern, '');

  const tags = [];
  if (!/<meta\b[^>]*\bname=["']theme-color["'][^>]*>/i.test(out)) {
    tags.push(`<meta name="theme-color" content="${THEME_COLOR}">`);
  }
  tags.push(...PWA_HEAD_TAGS);
  if (!/<\/head>/i.test(out)) throw new Error('race.html build output is missing </head>');
  const injected = tags.map((tag) => `    ${tag}`).join('\n');
  out = /^[ \t]*<\/head>/im.test(out)
    ? out.replace(/^[ \t]*<\/head>/im, `${injected}\n  </head>`)
    : out.replace(/<\/head>/i, `${injected}\n</head>`);
  return out;
}

function renderServiceWorker(version, precache) {
  return `/* motor-club-racing service worker — generated by poc/scripts/build-race.mjs */
const APP = ${JSON.stringify(APP_ID)};
const VERSION = ${JSON.stringify(version)};
const PRECACHE = ${JSON.stringify(precache, null, 2)};
const SCOPE = new URL(self.registration.scope);
const SCOPE_ROOT_PATH = SCOPE.pathname.endsWith('/') ? SCOPE.pathname : SCOPE.pathname + '/';
const INDEX_PATH = SCOPE_ROOT_PATH + 'index.html';
const INDEX_URL = new URL('./index.html', SCOPE).href;
const SW_URL = new URL('./sw.js', SCOPE).href;
const PRECACHE_URLS = PRECACHE.map(function (entry) { return new URL(entry, SCOPE).href; });
const PRECACHE_SET = new Set(PRECACHE_URLS);

function scopeKey(href) {
  let hash = 2166136261;
  for (let i = 0; i < href.length; i++) {
    hash ^= href.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

const SCOPE_KEY = scopeKey(SCOPE.href);
const CACHE_PREFIX = APP + '-' + SCOPE_KEY + '-';
const ASSET_CACHE = CACHE_PREFIX + VERSION;

function inScope(url) {
  return url.origin === SCOPE.origin && url.pathname.indexOf(SCOPE_ROOT_PATH) === 0;
}

function isAppNavigation(url) {
  return url.pathname === SCOPE_ROOT_PATH || url.pathname === INDEX_PATH;
}

async function isCacheComplete(cache) {
  const keys = await cache.keys();
  if (keys.length !== PRECACHE_URLS.length) return false;
  const present = new Set();
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    present.add(typeof key === 'string' ? key : key.url);
  }
  for (let i = 0; i < PRECACHE_URLS.length; i++) {
    if (!present.has(PRECACHE_URLS[i])) return false;
  }
  return true;
}

async function handleNavigation(request) {
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response && response.ok) return response;
  } catch (error) {}
  const cache = await caches.open(ASSET_CACHE);
  const fallback = await cache.match(INDEX_URL);
  if (fallback) return fallback;
  return new Response('Motor Club Racing is offline and not cached yet.', {
    status: 503,
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
}

async function handleAsset(request, url) {
  const key = url.origin + url.pathname;
  if (PRECACHE_SET.has(key)) {
    const cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(key);
    if (cached) return cached;
  }
  return fetch(request);
}

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    if (await caches.has(ASSET_CACHE)) {
      const existing = await caches.open(ASSET_CACHE);
      if (await isCacheComplete(existing)) {
        await self.skipWaiting();
        return;
      }
      await caches.delete(ASSET_CACHE);
    }
    const cache = await caches.open(ASSET_CACHE);
    try {
      await cache.addAll(PRECACHE_URLS.map(function (url) {
        return new Request(url, { cache: 'reload' });
      }));
      if (!(await isCacheComplete(cache))) throw new Error('Precache incomplete');
    } catch (error) {
      await caches.delete(ASSET_CACHE);
      throw error;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    const names = await caches.keys();
    await Promise.all(names.filter(function (name) {
      return name.indexOf(CACHE_PREFIX) === 0 && name !== ASSET_CACHE;
    }).map(function (name) { return caches.delete(name); }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', function (event) {
  const request = event.request;
  if (!request || request.method !== 'GET') return;
  const url = new URL(request.url);
  if (!inScope(url)) return;
  if (url.origin + url.pathname === SW_URL) return;
  if (request.mode === 'navigate' || request.destination === 'document') {
    if (isAppNavigation(url)) event.respondWith(handleNavigation(request));
    return;
  }
  if (PRECACHE_SET.has(url.origin + url.pathname)) {
    event.respondWith(handleAsset(request, url));
  }
});
`;
}

function assertSafeOutDir(outDir) {
  if (typeof outDir !== 'string' || outDir.trim() === '') {
    throw new Error('outDir must be a non-empty path');
  }
  const resolved = path.resolve(outDir);
  const root = path.parse(resolved).root;
  const home = path.resolve(os.homedir());
  if (resolved === root) throw new Error(`Refusing dangerous outDir: ${resolved}`);
  if (resolved === POC_ROOT || POC_ROOT.startsWith(resolved + path.sep)) {
    throw new Error(`Refusing outDir that contains the project: ${resolved}`);
  }
  if (resolved === home || home.startsWith(resolved + path.sep)) {
    throw new Error(`Refusing outDir that contains the home directory: ${resolved}`);
  }
  const segments = resolved.split(path.sep);
  if (segments.includes('.git') || segments.includes('node_modules')) {
    throw new Error(`Refusing outDir inside protected metadata/dependencies: ${resolved}`);
  }
  return resolved;
}

function normalizeOwnedFiles(files, outDir) {
  const resolvedOut = path.resolve(outDir);
  const owned = [];
  for (const file of files) {
    if (typeof file !== 'string' || file === '' || path.isAbsolute(file)) continue;
    const normalized = file.split(path.sep).join('/');
    const segments = normalized.split('/');
    if (segments.some((segment) => segment === '' || segment === '.' || segment === '..')) continue;
    const full = path.resolve(resolvedOut, ...segments);
    if (full === resolvedOut || !full.startsWith(resolvedOut + path.sep)) continue;
    owned.push(normalized);
  }
  return owned;
}

async function readBuildMarker(outDir) {
  let raw;
  try {
    raw = await fs.readFile(path.join(outDir, MARKER_FILE), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    const marker = JSON.parse(raw);
    if (marker && marker.app === APP_ID && Array.isArray(marker.files)) {
      return normalizeOwnedFiles(marker.files, outDir);
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return null;
}

async function readLegacyOutput(outDir) {
  let sw;
  try {
    sw = await fs.readFile(path.join(outDir, SW_FILE), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (!sw.startsWith('/* motor-club-racing service worker')) return null;
  const owned = [SW_FILE, MANIFEST_FILE, '.nojekyll', 'THREE-LICENSE.txt', 'index.html', ...ICONS.map((icon) => icon.file)];
  const match = sw.match(/const PRECACHE = (\[[\s\S]*?\]);/);
  if (match) {
    try {
      for (const entry of JSON.parse(match[1])) {
        if (typeof entry === 'string' && entry.startsWith('./')) owned.push(entry.slice(2));
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  return normalizeOwnedFiles(owned, outDir);
}

async function inspectOutDir(outDir) {
  let stat;
  try {
    stat = await fs.stat(outDir);
  } catch (error) {
    if (error.code === 'ENOENT') return new Set();
    throw error;
  }
  if (!stat.isDirectory()) {
    throw new Error(`Refusing to replace non-directory output path: ${outDir}`);
  }
  const entries = await fs.readdir(outDir);
  if (entries.length === 0) return new Set();
  const marker = await readBuildMarker(outDir);
  if (marker) return new Set(marker);
  const legacy = await readLegacyOutput(outDir);
  if (legacy) return new Set(legacy);
  throw new Error(`Refusing to write into non-empty directory not created by build-race: ${outDir}`);
}

async function listFiles(root, dir = root) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(root, full)));
    else if (entry.isFile()) files.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return files.sort();
}

async function computeVersion(stageDir, files) {
  const hash = createHash('sha256');
  for (const file of files) {
    hash.update(file, 'utf8');
    hash.update('\0');
    hash.update(await fs.readFile(path.join(stageDir, file)));
    hash.update('\0');
  }
  return hash.digest('hex').slice(0, 16);
}

function threeLicensePath() {
  const require = createRequire(path.join(POC_ROOT, 'package.json'));
  const entry = require.resolve('three');
  return path.join(path.dirname(entry), '..', 'LICENSE');
}

function isPrecacheFile(file) {
  if (file === SW_FILE || file === MARKER_FILE || file === '.nojekyll' || file === 'THREE-LICENSE.txt') return false;
  if (file.endsWith('.map')) return false;
  return true;
}

async function pruneEmptyParents(outDir, file) {
  let dir = path.dirname(path.resolve(outDir, ...file.split('/')));
  while (dir !== outDir && dir.startsWith(outDir + path.sep)) {
    try {
      await fs.rmdir(dir);
    } catch (error) {
      if (error.code === 'ENOTEMPTY' || error.code === 'ENOENT') return;
      throw error;
    }
    dir = path.dirname(dir);
  }
}

async function syncOutput(stageDir, outDir, newFiles, ownedOldFiles) {
  await fs.mkdir(outDir, { recursive: true });
  const newSet = new Set(newFiles);
  for (const file of newFiles) {
    if (file === MARKER_FILE) continue;
    const target = path.join(outDir, ...file.split('/'));
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(path.join(stageDir, ...file.split('/')), target);
  }
  for (const file of ownedOldFiles) {
    if (newSet.has(file)) continue;
    const target = path.join(outDir, ...file.split('/'));
    try {
      await fs.unlink(target);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await pruneEmptyParents(outDir, file);
  }
  await fs.copyFile(path.join(stageDir, MARKER_FILE), path.join(outDir, MARKER_FILE));
}

// The shared viewer stylesheet imports Google Fonts. Strip that remote @import
// in memory for the race build only so the offline release uses local fallbacks.
function raceLocalFontCssPlugin() {
  return {
    name: 'race-local-font-css',
    enforce: 'pre',
    transform(code, id) {
      const cleanId = id.replace(/[?#].*$/, '').replace(/\\/g, '/');
      if (!cleanId.endsWith('/src/style.css')) return null;
      if (!/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(code)) return null;
      const stripped = code.replace(
        /@import\s+(?:url\(\s*(?:'[^']*'|"[^"]*"|[^)]*)\s*\)|'[^']*'|"[^"]*")\s*;\s*/g,
        (statement) => (/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(statement) ? '' : statement),
      );
      return { code: stripped, map: null };
    },
  };
}

export async function buildRace({ outDir = DEFAULT_OUT_DIR, plugins = [] } = {}) {
  const resolvedOut = assertSafeOutDir(outDir);
  const ownedOldFiles = await inspectOutDir(resolvedOut);
  const extraPlugins = Array.isArray(plugins) ? plugins : [];
  await fs.mkdir(path.dirname(resolvedOut), { recursive: true });
  const stageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'motor-club-race-build-'));
  try {
    await viteBuild({
      configFile: false,
      root: POC_ROOT,
      base: './',
      publicDir: false,
      logLevel: 'warn',
      plugins: [raceLocalFontCssPlugin(), ...extraPlugins],
      build: {
        outDir: stageDir,
        emptyOutDir: true,
        sourcemap: false,
        rollupOptions: {
          input: fileURLToPath(new URL('../race.html', import.meta.url)),
        },
      },
    });

    const builtRaceHtml = path.join(stageDir, 'race.html');
    const builtIndexHtml = path.join(stageDir, 'index.html');
    let html;
    try {
      html = await fs.readFile(builtRaceHtml, 'utf8');
      await fs.rename(builtRaceHtml, builtIndexHtml);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      html = await fs.readFile(builtIndexHtml, 'utf8');
    }
    await fs.writeFile(builtIndexHtml, injectPwaMetadata(html));

    for (const icon of ICONS) {
      await fs.writeFile(path.join(stageDir, icon.file), renderIconPng(icon.size, { maskable: icon.maskable }));
    }
    await fs.writeFile(path.join(stageDir, MANIFEST_FILE), `${JSON.stringify(buildManifest(), null, 2)}\n`);
    await fs.writeFile(path.join(stageDir, '.nojekyll'), '');
    await fs.copyFile(threeLicensePath(), path.join(stageDir, 'THREE-LICENSE.txt'));

    const beforeWorker = await listFiles(stageDir);
    const precacheFiles = beforeWorker.filter(isPrecacheFile);
    const version = await computeVersion(stageDir, precacheFiles);
    const precache = precacheFiles.map((file) => `./${file}`);
    await fs.writeFile(path.join(stageDir, SW_FILE), renderServiceWorker(version, precache));

    const generatedFiles = await listFiles(stageDir);
    const ownedFiles = [...new Set([...generatedFiles, MARKER_FILE])].sort();
    const marker = { app: APP_ID, version, files: ownedFiles };
    await fs.writeFile(path.join(stageDir, MARKER_FILE), `${JSON.stringify(marker, null, 2)}\n`);
    const finalFiles = await listFiles(stageDir);

    await syncOutput(stageDir, resolvedOut, finalFiles, ownedOldFiles);
    return { outDir: resolvedOut, version, files: finalFiles, precache };
  } finally {
    await fs.rm(stageDir, { recursive: true, force: true });
  }
}

function parseCli(argv) {
  let outDir = DEFAULT_OUT_DIR;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--outDir') {
      const value = argv[++i];
      if (!value) throw new Error('--outDir requires a path');
      outDir = value;
    } else if (arg.startsWith('--outDir=')) {
      const value = arg.slice('--outDir='.length);
      if (!value) throw new Error('--outDir requires a path');
      outDir = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { outDir };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    const { outDir } = parseCli(process.argv.slice(2));
    const result = await buildRace({ outDir });
    console.log(`Motor Club Racing built: ${result.outDir} (${result.version})`);
  } catch (error) {
    console.error(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  }
}

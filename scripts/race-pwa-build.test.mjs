import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { inflateSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import vm from 'node:vm';
import os from 'node:os';
import path from 'node:path';
import { buildRace, POC_ROOT, DEFAULT_OUT_DIR } from './build-race.mjs';

const {
  mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile,
} = fs;

const fixture = {};
let tempRoot;

function fixturePlugin(tag) {
  return {
    name: `race-pwa-test-${tag}`,
    transform(code, id) {
      if (id.replace(/[?#].*$/, '').endsWith('/src/race.js')) {
        return { code: `${code}\n;globalThis.__racePwaBuildFixture = ${JSON.stringify(tag)};\n`, map: null };
      }
      return null;
    },
    transformIndexHtml(html) {
      return html.replace(/<\/head>/i, `    <meta name="shell-injected" content="${tag}">\n  </head>`);
    },
  };
}

async function readTree(root, dir = root, files = new Map()) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) await readTree(root, full, files);
    else if (entry.isFile()) files.set(path.relative(root, full).split(path.sep).join('/'), await readFile(full));
  }
  return files;
}

function parseServiceWorker(source) {
  const version = source.match(/const VERSION = "([0-9a-f]+)";/)?.[1];
  const precacheJson = source.match(/const PRECACHE = (\[[\s\S]*?\]);/)?.[1];
  const precache = precacheJson ? JSON.parse(precacheJson) : null;
  return { version, precache };
}

function parsePng(buffer) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', 'PNG signature');
  let offset = 8;
  let ihdr = null;
  const idat = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('ascii', offset + 4, offset + 8);
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') ihdr = data;
    if (type === 'IDAT') idat.push(data);
    offset += 12 + length;
  }
  assert.ok(ihdr, 'IHDR chunk');
  const width = ihdr.readUInt32BE(0);
  const height = ihdr.readUInt32BE(4);
  const bitDepth = ihdr[8];
  const colorType = ihdr[9];
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 3 + 1;
  assert.equal(raw.length, stride * height, 'scanline size');
  const colors = new Map();
  const bbox = { minX: width, minY: height, maxX: -1, maxY: -1 };
  const pixels = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * stride], 0, 'filter type 0');
    for (let x = 0; x < width; x++) {
      const source = y * stride + 1 + x * 3;
      const target = (y * width + x) * 3;
      pixels[target] = raw[source];
      pixels[target + 1] = raw[source + 1];
      pixels[target + 2] = raw[source + 2];
      const key = `${raw[source]},${raw[source + 1]},${raw[source + 2]}`;
      colors.set(key, (colors.get(key) || 0) + 1);
      if (key !== '16,24,22') {
        bbox.minX = Math.min(bbox.minX, x);
        bbox.maxX = Math.max(bbox.maxX, x);
        bbox.minY = Math.min(bbox.minY, y);
        bbox.maxY = Math.max(bbox.maxY, y);
      }
    }
  }
  return { width, height, bitDepth, colorType, pixels, colors, bbox };
}

function keyUrl(key) {
  return typeof key === 'string' ? key : key.url;
}

class MemoryCache {
  constructor(caches) {
    this.caches = caches;
    this.entries = new Map();
  }
  async match(request) {
    const response = this.entries.get(keyUrl(request));
    return response ? response.clone() : undefined;
  }
  async put(request, response) {
    this.entries.set(keyUrl(request), response.clone());
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async addAll(requests) {
    const list = [...requests].map((request) => (typeof request === 'string' ? new Request(request) : request));
    this.caches.addAllCalls.push({
      requests: list.map((request) => ({ url: request.url, cache: request.cache, method: request.method })),
    });
    const fetched = [];
    for (const request of list) {
      const response = await this.caches.fetchImpl(request.url, request, undefined);
      if (!response || !response.ok) throw new TypeError(`Failed to fetch ${request.url}`);
      fetched.push([request.url, response]);
    }
    for (const [url, response] of fetched) this.entries.set(url, response.clone());
  }
}

class MemoryCaches {
  constructor() {
    this.stores = new Map();
    this.addAllCalls = [];
    this.fetchImpl = async () => { throw new TypeError('no fetch mock'); };
  }
  async open(name) {
    if (!this.stores.has(name)) this.stores.set(name, new MemoryCache(this));
    return this.stores.get(name);
  }
  async has(name) {
    return this.stores.has(name);
  }
  async delete(name) {
    return this.stores.delete(name);
  }
  async keys() {
    return [...this.stores.keys()];
  }
}

function createServiceWorker({ source, scopeUrl, fetchImpl, caches = new MemoryCaches() }) {
  caches.fetchImpl = fetchImpl;
  const listeners = new Map();
  const lifecycle = { skipWaiting: 0, claim: 0 };
  const calls = { fetch: [] };
  const self = {
    registration: { scope: scopeUrl },
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    skipWaiting: async () => { lifecycle.skipWaiting++; },
    clients: { claim: async () => { lifecycle.claim++; } },
  };
  const context = vm.createContext({
    self,
    caches,
    URL,
    Request,
    Response,
    Headers,
    Set,
    Map,
    Promise,
    Error,
    console,
    fetch: async (input, init) => {
      const url = typeof input === 'string' ? input : input.url;
      calls.fetch.push({ url, init, inputCache: input && typeof input === 'object' ? input.cache : undefined });
      return fetchImpl(url, input, init);
    },
  });
  vm.runInContext(source, context, { filename: 'sw.js' });

  async function dispatchLifecycle(type) {
    const waits = [];
    const event = { waitUntil(promise) { waits.push(Promise.resolve(promise)); } };
    for (const listener of listeners.get(type) || []) listener(event);
    await Promise.all(waits);
  }

  async function dispatchFetch(request) {
    let responded = false;
    let responsePromise;
    const waits = [];
    const event = {
      request,
      respondWith(promise) { responded = true; responsePromise = Promise.resolve(promise); },
      waitUntil(promise) { waits.push(Promise.resolve(promise)); },
    };
    for (const listener of listeners.get('fetch') || []) listener(event);
    const response = responded ? await responsePromise : null;
    await Promise.all(waits);
    return { responded, response };
  }

  return { caches, calls, lifecycle, dispatchLifecycle, dispatchFetch };
}

function fetchFromOutputs(getOutputs, scope) {
  const scopeUrl = new URL(scope);
  return async (url) => {
    const target = new URL(url);
    if (target.pathname === scopeUrl.pathname || target.pathname === `${scopeUrl.pathname}index.html`) {
      const data = getOutputs().get('index.html');
      return data === undefined ? new Response('missing', { status: 404 }) : new Response(data, { status: 200 });
    }
    if (target.origin !== scopeUrl.origin || !target.pathname.startsWith(scopeUrl.pathname)) {
      return new Response('outside', { status: 404 });
    }
    const rel = target.pathname.slice(scopeUrl.pathname.length);
    const data = getOutputs().get(rel);
    return data === undefined ? new Response('missing', { status: 404 }) : new Response(data, { status: 200 });
  };
}

before(async () => {
  tempRoot = await mkdtemp(path.join(os.tmpdir(), 'race-pwa-test-'));
  const outDir = path.join(tempRoot, 'out');
  const first = await buildRace({ outDir, plugins: [fixturePlugin('v1')] });
  const v1Outputs = await readTree(outDir);
  const v1SwSource = (await readFile(path.join(outDir, 'sw.js'), 'utf8'));
  const v1 = { outDir, result: first, outputs: v1Outputs, swSource: v1SwSource, ...parseServiceWorker(v1SwSource) };

  await writeFile(path.join(outDir, 'keep-me.txt'), 'unrelated root file\n');
  await writeFile(path.join(outDir, 'assets', 'keep-asset.txt'), 'unrelated asset file\n');
  const second = await buildRace({ outDir, plugins: [fixturePlugin('v2')] });
  const v2Outputs = await readTree(outDir);
  const v2SwSource = await readFile(path.join(outDir, 'sw.js'), 'utf8');
  const v2 = { outDir, result: second, outputs: v2Outputs, swSource: v2SwSource, ...parseServiceWorker(v2SwSource) };

  fixture.v1 = v1;
  fixture.v2 = v2;
});

after(async () => {
  if (tempRoot) await rm(tempRoot, { recursive: true, force: true });
});

test('buildRace emits relative, metadata-complete PWA artifacts after shell injection', async () => {
  const { v2 } = fixture;
  assert.equal(DEFAULT_OUT_DIR, path.join(POC_ROOT, 'dist', 'motor-club-racing'));
  assert.equal(v2.result.outDir, v2.outDir);
  assert.equal(await fs.access(path.join(v2.outDir, 'race.html')).then(() => true, () => false), false);
  assert.ok(v2.outputs.has('index.html'));
  assert.ok(v2.outputs.has('THREE-LICENSE.txt'));
  assert.ok(v2.outputs.has('.nojekyll'));
  assert.equal(v2.outputs.get('.nojekyll').length, 0);

  const license = await readFile(path.join(POC_ROOT, 'node_modules', 'three', 'LICENSE'));
  assert.deepEqual(v2.outputs.get('THREE-LICENSE.txt'), license);

  const html = v2.outputs.get('index.html').toString('utf8');
  assert.equal((html.match(/<meta name="motor-club-pwa" content="1">/g) || []).length, 1);
  assert.equal((html.match(/name="theme-color"/g) || []).length, 1);
  assert.match(html, /<meta name="theme-color" content="#101816"\s*\/?>/);
  assert.equal((html.match(/rel="manifest"/g) || []).length, 1);
  assert.match(html, /<link rel="manifest" href="\.\/manifest\.webmanifest">/);
  assert.match(html, /<meta name="mobile-web-app-capable" content="yes">/);
  assert.match(html, /<meta name="apple-mobile-web-app-capable" content="yes">/);
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="Motor Club">/);
  assert.match(html, /<link rel="apple-touch-icon" sizes="180x180" href="\.\/icon-180\.png">/);
  assert.match(html, /<link rel="icon" type="image\/png" sizes="192x192" href="\.\/icon-192\.png">/);
  assert.match(html, /<meta name="shell-injected" content="v2">/);
  assert.match(html, /src="\.\/assets\/race-[^"]+\.js"/);
  assert.match(html, /href="\.\/assets\/race-[^"]+\.css"/);
  assert.doesNotMatch(html, /\bsrc="\/assets\//);
  assert.doesNotMatch(html, /sourceMappingURL/);
  assert.equal([...v2.outputs.keys()].some((file) => file.endsWith('.map')), false);

  const cssFile = [...v2.outputs.keys()].find((file) => /^assets\/race-.+\.css$/.test(file));
  assert.ok(cssFile, 'emitted race stylesheet');
  const css = v2.outputs.get(cssFile).toString('utf8');
  assert.doesNotMatch(css, /fonts\.googleapis\.com|fonts\.gstatic\.com/);
  assert.doesNotMatch(css, /@import\s+(?:url\()?\s*['"]?https?:\/\//, 'no remote stylesheet imports');
  assert.doesNotMatch(css, /DM\+Serif\+Display/);
  assert.match(css, /DM Sans/, 'local fallback font stack preserved');

  const manifest = JSON.parse(v2.outputs.get('manifest.webmanifest').toString('utf8'));
  assert.equal(manifest.name, 'Motor Club Racing');
  assert.equal(manifest.short_name, 'Motor Club');
  assert.equal(manifest.id, './');
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'landscape');
  assert.equal(manifest.background_color, '#101816');
  assert.equal(manifest.theme_color, '#101816');
  const icons = new Map(manifest.icons.map((icon) => [icon.src, icon]));
  assert.deepEqual(icons.get('./icon-192.png'), {
    src: './icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any',
  });
  assert.deepEqual(icons.get('./icon-512.png'), {
    src: './icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any',
  });
  assert.deepEqual(icons.get('./icon-maskable-512.png'), {
    src: './icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable',
  });

  const expectedIcons = [
    ['icon-180.png', 180, false],
    ['icon-192.png', 192, false],
    ['icon-512.png', 512, false],
    ['icon-maskable-512.png', 512, true],
  ];
  for (const [file, size, maskable] of expectedIcons) {
    assert.ok(v2.outputs.has(file), file);
    const png = parsePng(v2.outputs.get(file));
    assert.equal(png.width, size, `${file} width`);
    assert.equal(png.height, size, `${file} height`);
    assert.equal(png.bitDepth, 8, `${file} depth`);
    assert.equal(png.colorType, 2, `${file} opaque RGB`);
    for (const color of ['16,24,22', '237,120,86', '255,173,88', '255,210,110']) {
      assert.ok(png.colors.get(color) > 0, `${file} has ${color}`);
    }
    const { bbox } = png;
    const centerX = (bbox.minX + bbox.maxX + 1) / 2;
    const centerY = (bbox.minY + bbox.maxY + 1) / 2;
    assert.ok(Math.abs(centerX - size / 2) <= 1, `${file} centered x (${centerX})`);
    assert.ok(Math.abs(centerY - size / 2) <= 1, `${file} centered y (${centerY})`);
    assert.ok(bbox.minX >= size * 0.08 && size - 1 - bbox.maxX >= size * 0.08, `${file} horizontal padding`);
    assert.ok(bbox.minY >= size * 0.2 && size - 1 - bbox.maxY >= size * 0.2, `${file} vertical padding`);
    if (maskable) {
      const half = size / 2;
      for (let y = bbox.minY; y <= bbox.maxY; y++) {
        for (let x = bbox.minX; x <= bbox.maxX; x++) {
          const offset = (y * size + x) * 3;
          if (png.pixels[offset] === 16 && png.pixels[offset + 1] === 24 && png.pixels[offset + 2] === 22) continue;
          const dx = x + 0.5 - half;
          const dy = y + 0.5 - half;
          assert.ok(Math.hypot(dx, dy) <= size * 0.4, `maskable safe circle at ${x},${y}`);
        }
      }
    }
    // The tops of the slanted stripes sit to the right of their bottoms.
    const coralLeftAt = (y) => {
      for (let x = 0; x < size; x++) {
        const offset = (y * size + x) * 3;
        if (png.pixels[offset] === 237 && png.pixels[offset + 1] === 120 && png.pixels[offset + 2] === 86) return x;
      }
      return -1;
    };
    const topX = coralLeftAt(bbox.minY + 1);
    const bottomX = coralLeftAt(bbox.maxY - 1);
    assert.ok(topX > bottomX + size * 0.03, `${file} forward lean (${topX} > ${bottomX})`);
  }
});

test('produced service worker precache is deterministic, content-versioned and complete', async () => {
  const { v1, v2 } = fixture;
  assert.match(v2.version, /^[0-9a-f]{16}$/);
  assert.notEqual(v1.version, v2.version);
  assert.ok(Array.isArray(v2.precache));
  assert.deepEqual(v2.precache, [...new Set(v2.precache)].sort(), 'sorted unique precache');
  assert.deepEqual(v2.precache, v2.result.precache);
  for (const file of v2.precache) {
    assert.match(file, /^\.\//);
    assert.ok(v2.outputs.has(file.slice(2)), `precache file exists: ${file}`);
    assert.ok(!['./sw.js', './.nojekyll', './THREE-LICENSE.txt', './.motor-club-racing-build.json'].includes(file));
  }
  for (const file of v2.result.files) {
    if (file === 'sw.js' || file === '.motor-club-racing-build.json') continue;
    if (file.endsWith('.js') || file.endsWith('.css') || file.endsWith('.png')) {
      assert.ok(v2.precache.includes(`./${file}`), `precache includes ${file}`);
    }
  }
  assert.ok(v2.precache.includes('./index.html'));
  assert.ok(v2.precache.includes('./manifest.webmanifest'));
  for (const icon of ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']) {
    assert.ok(v2.precache.includes(`./${icon}`), icon);
  }
  assert.ok(v2.precache.some((file) => /^\.\/assets\/race-.+\.js$/.test(file)));
  assert.ok(v2.precache.some((file) => /^\.\/assets\/race-.+\.css$/.test(file)));
  assert.ok(v2.precache.some((file) => /^\.\/assets\/.*\.png$/.test(file)));

  const hash = createHash('sha256');
  for (const entry of v2.precache) {
    const rel = entry.slice(2);
    hash.update(rel, 'utf8');
    hash.update('\0');
    hash.update(v2.outputs.get(rel));
    hash.update('\0');
  }
  assert.equal(hash.digest('hex').slice(0, 16), v2.version);
  assert.equal(v1.outputs.get('sw.js').toString('utf8'), v1.swSource);
  assert.doesNotMatch(v2.swSource, /\.reload\s*\(/);
  assert.doesNotMatch(v2.swSource, /clients\.matchAll/);
});

test('rebuild removes stale generated assets and preserves unrelated files', async () => {
  const { v1, v2 } = fixture;
  const oldJs = [...v1.outputs.keys()].find((file) => /^assets\/race-.+\.js$/.test(file));
  const newJs = [...v2.result.files].find((file) => /^assets\/race-.+\.js$/.test(file));
  assert.ok(oldJs);
  assert.ok(newJs);
  assert.notEqual(oldJs, newJs);
  assert.equal(v2.outputs.has(oldJs), false, 'stale hashed JS removed');
  assert.equal(v2.outputs.has(newJs), true, 'new hashed JS present');
  assert.equal(v2.outputs.get('keep-me.txt').toString('utf8'), 'unrelated root file\n');
  assert.equal(v2.outputs.get('assets/keep-asset.txt').toString('utf8'), 'unrelated asset file\n');
  const marker = JSON.parse(v2.outputs.get('.motor-club-racing-build.json').toString('utf8'));
  assert.equal(marker.app, 'motor-club-racing');
  assert.equal(marker.version, v2.version);
  assert.ok(marker.files.includes(newJs));
  assert.ok(!marker.files.includes(oldJs));
  assert.ok(!marker.files.includes('keep-me.txt'));
  assert.ok(!marker.files.includes('assets/keep-asset.txt'));
  assert.ok(marker.files.includes('.motor-club-racing-build.json'));
});

test('service worker handles scoped caching, offline navigation, updates and failures', async () => {
  const { v1, v2 } = fixture;
  const scope = 'https://example.test/motor-club-racing/';
  let activeOutputs = v1.outputs;
  let offline = false;
  const fetchImpl = async (url) => {
    if (offline) throw new TypeError('Failed to fetch');
    return fetchFromOutputs(() => activeOutputs, scope)(url);
  };

  const worker1 = createServiceWorker({ source: v1.swSource, scopeUrl: scope, fetchImpl });
  const otherScopeCache = 'motor-club-racing-deadbeef-0000000000000000';
  await worker1.caches.open('unrelated-app-cache');
  await worker1.caches.open(otherScopeCache);
  await worker1.dispatchLifecycle('install');
  assert.equal(worker1.lifecycle.skipWaiting, 1);
  assert.equal(worker1.caches.addAllCalls.length, 1);
  assert.equal(worker1.caches.addAllCalls[0].requests.length, v1.precache.length);
  assert.ok(worker1.caches.addAllCalls[0].requests.every((request) => request.cache === 'reload' && request.method === 'GET'));
  const v1CacheName = (await worker1.caches.keys()).find((name) => name.startsWith('motor-club-racing-') && name !== otherScopeCache && name.endsWith(`-${v1.version}`));
  assert.ok(v1CacheName);
  assert.match(v1CacheName, /^motor-club-racing-[0-9a-f]{8}-[0-9a-f]{16}$/);
  const v1Cache = await worker1.caches.open(v1CacheName);
  const v1Keys = (await v1Cache.keys()).map((key) => new URL(keyUrl(key)).pathname.slice(new URL(scope).pathname.length));
  assert.deepEqual(v1Keys.sort(), v1.precache.map((entry) => entry.slice(2)).sort());
  assert.equal((await (await v1Cache.match(`${scope}index.html`)).text()), v1.outputs.get('index.html').toString());

  const oldSameScopeCache = `${v1CacheName.slice(0, v1CacheName.lastIndexOf('-') + 1)}0000000000000000`;
  await worker1.caches.open(oldSameScopeCache);
  await worker1.dispatchLifecycle('activate');
  assert.equal(worker1.lifecycle.claim, 1);
  let names = await worker1.caches.keys();
  assert.ok(!names.includes(oldSameScopeCache), 'old same-scope cache removed');
  assert.ok(names.includes(v1CacheName), 'current cache retained');
  assert.ok(names.includes('unrelated-app-cache'), 'unrelated cache retained');
  assert.ok(names.includes(otherScopeCache), 'other scope cache retained');

  const onlineNav = await worker1.dispatchFetch({
    method: 'GET',
    url: `${scope}?mode=drift&track=ridge`,
    mode: 'navigate',
    destination: 'document',
  });
  assert.equal(onlineNav.responded, true);
  assert.equal(onlineNav.response.status, 200);
  assert.equal(await onlineNav.response.text(), v1.outputs.get('index.html').toString());
  assert.equal(worker1.calls.fetch.at(-1).init?.cache, 'no-store');
  assert.equal(await (await v1Cache.match(`${scope}index.html`)).text(), v1.outputs.get('index.html').toString());

  offline = true;
  for (const navUrl of [
    `${scope}`,
    `${scope}index.html?mode=race&track=coastal`,
    `${scope}?mode=solo`,
  ]) {
    const offlineNav = await worker1.dispatchFetch({
      method: 'GET', url: navUrl, mode: 'navigate', destination: 'document',
    });
    assert.equal(offlineNav.responded, true, navUrl);
    assert.equal(offlineNav.response.status, 200, navUrl);
    assert.equal(await offlineNav.response.text(), v1.outputs.get('index.html').toString(), navUrl);
  }
  offline = false;

  const v1JsRel = v1.precache.find((entry) => /assets\/race-.+\.js$/.test(entry)).slice(2);
  const fetchCountBefore = worker1.calls.fetch.length;
  const cachedAsset = await worker1.dispatchFetch({
    method: 'GET',
    url: `${scope}${v1JsRel}?cache-bust=1`,
    destination: 'script',
  });
  assert.equal(cachedAsset.responded, true);
  assert.equal(cachedAsset.response.status, 200);
  assert.deepEqual(Buffer.from(await cachedAsset.response.arrayBuffer()), v1.outputs.get(v1JsRel));
  assert.equal(worker1.calls.fetch.length, fetchCountBefore, 'precached asset served without network');

  for (const request of [
    { method: 'GET', url: 'https://example.test/other/app.js', destination: 'script' },
    { method: 'GET', url: 'https://example.test/other/', mode: 'navigate', destination: 'document' },
    { method: 'GET', url: 'https://cdn.example.test/motor-club-racing/assets/x.js', destination: 'script' },
    { method: 'GET', url: `${scope}sw.js`, destination: 'serviceworker' },
    { method: 'POST', url: `${scope}index.html`, mode: 'navigate', destination: 'document' },
    { method: 'GET', url: `${scope}not-precached.txt`, destination: '' },
    { method: 'GET', url: `${scope}some/subpath`, mode: 'navigate', destination: 'document' },
    { method: 'GET', url: `${scope}index.html/extra`, mode: 'navigate', destination: 'document' },
    { method: 'GET', url: `${scope}assets/race-missing.js`, mode: 'navigate', destination: 'document' },
    { method: 'GET', url: `${scope}icon-192.png`, mode: 'navigate', destination: 'document' },
    { method: 'GET', url: `${scope}manifest.webmanifest`, mode: 'navigate', destination: 'document' },
  ]) {
    const result = await worker1.dispatchFetch(request);
    assert.equal(result.responded, false, `${request.method} ${request.url} not intercepted`);
  }

  // A missing precached asset fetched while offline fails without caching an error response.
  const failingFetchWorker = createServiceWorker({
    source: v2.swSource,
    scopeUrl: 'https://example.test/empty/',
    fetchImpl: async () => { throw new TypeError('offline'); },
  });
  const missingRequest = `${'https://example.test/empty/'}${v2.precache.find((entry) => /assets\/race-.+\.js$/.test(entry)).slice(2)}`;
  await assert.rejects(() => failingFetchWorker.dispatchFetch({
    method: 'GET', url: missingRequest, destination: 'script',
  }), /offline/);
  for (const cacheName of await failingFetchWorker.caches.keys()) {
    assert.deepEqual(await (await failingFetchWorker.caches.open(cacheName)).keys(), [], 'failure not cached');
  }

  // New build: install new version, activate removes old version cache, offline reload serves new shell.
  activeOutputs = v2.outputs;
  const worker2 = createServiceWorker({ source: v2.swSource, scopeUrl: scope, fetchImpl, caches: worker1.caches });
  await worker2.dispatchLifecycle('install');
  assert.equal(worker2.lifecycle.skipWaiting, 1);
  await worker2.dispatchLifecycle('activate');
  assert.equal(worker2.lifecycle.claim, 1);
  names = await worker2.caches.keys();
  const v2CacheName = names.find((name) => name.startsWith('motor-club-racing-') && name.endsWith(`-${v2.version}`));
  assert.ok(v2CacheName);
  assert.notEqual(v2CacheName, v1CacheName);
  assert.ok(!names.includes(v1CacheName), 'previous version cache removed');
  assert.ok(!names.includes(oldSameScopeCache), 'no stale same-scope caches');
  assert.ok(names.includes('unrelated-app-cache'), 'unrelated cache survives update');
  assert.ok(names.includes(otherScopeCache), 'other scope survives update');
  const v2Cache = await worker2.caches.open(v2CacheName);
  const v2Keys = (await v2Cache.keys()).map((key) => new URL(keyUrl(key)).pathname.slice(new URL(scope).pathname.length));
  const v2JsRel = v2.precache.find((entry) => /assets\/race-.+\.js$/.test(entry)).slice(2);
  assert.ok(v2Keys.includes(v2JsRel));
  assert.ok(!v2Keys.includes(v1JsRel));
  assert.ok(!(await worker2.caches.keys()).includes(oldSameScopeCache));

  const reload = await worker2.dispatchFetch({
    method: 'GET', url: `${scope}?mode=race`, mode: 'navigate', destination: 'document',
  });
  assert.equal(await reload.response.text(), v2.outputs.get('index.html').toString());
  offline = true;
  const offlineReload = await worker2.dispatchFetch({
    method: 'GET', url: `${scope}?mode=race`, mode: 'navigate', destination: 'document',
  });
  assert.equal(await offlineReload.response.text(), v2.outputs.get('index.html').toString());
  const newAsset = await worker2.dispatchFetch({
    method: 'GET', url: `${scope}${v2JsRel}`, destination: 'script',
  });
  assert.equal(newAsset.response.status, 200);
  assert.deepEqual(Buffer.from(await newAsset.response.arrayBuffer()), v2.outputs.get(v2JsRel));
  offline = false;

  // Failed precache install leaves no partial version cache and does not activate.
  let installCalls = 0;
  const failingInstall = createServiceWorker({
    source: v2.swSource,
    scopeUrl: 'https://example.test/install-fail/',
    fetchImpl: async () => {
      installCalls++;
      return installCalls === 2 ? new Response('nope', { status: 500 }) : new Response('ok', { status: 200 });
    },
  });
  await assert.rejects(() => failingInstall.dispatchLifecycle('install'), /Failed to fetch/);
  assert.deepEqual(await failingInstall.caches.keys(), []);
  assert.equal(failingInstall.lifecycle.skipWaiting, 0);
});

test('service worker retries incomplete installs and preserves prior good caches on failure', async () => {
  const { v1, v2 } = fixture;
  const scope = 'https://example.test/motor-club-racing/';
  const scopePath = new URL(scope).pathname;
  let activeOutputs = v1.outputs;
  let failureMode = null;
  const fetchImpl = async (url) => {
    if (failureMode === 'offline') throw new TypeError('offline');
    if (failureMode === 'bad-response' && new URL(url).pathname.endsWith('.js')) {
      return new Response('bad', { status: 500 });
    }
    return fetchFromOutputs(() => activeOutputs, scope)(url);
  };
  const sharedCaches = new MemoryCaches();

  const worker1 = createServiceWorker({ source: v1.swSource, scopeUrl: scope, fetchImpl, caches: sharedCaches });
  await worker1.dispatchLifecycle('install');
  await worker1.dispatchLifecycle('activate');
  const v1CacheName = (await sharedCaches.keys()).find((name) => name.endsWith(`-${v1.version}`));
  assert.ok(v1CacheName);
  const v2CacheName = `${v1CacheName.slice(0, v1CacheName.length - v1.version.length)}${v2.version}`;
  assert.notEqual(v2CacheName, v1CacheName);

  // Simulate a killed browser install that left a partial version cache behind.
  activeOutputs = v2.outputs;
  const stalePartial = await sharedCaches.open(v2CacheName);
  await stalePartial.put(new URL(v2.precache[0], scope).href, new Response('partial', { status: 200 }));

  // Bad response install: atomic addAll rejects, partial new cache is removed, prior good cache survives.
  failureMode = 'bad-response';
  const workerBad = createServiceWorker({ source: v2.swSource, scopeUrl: scope, fetchImpl, caches: sharedCaches });
  await assert.rejects(() => workerBad.dispatchLifecycle('install'), /Failed to fetch/);
  assert.equal(workerBad.lifecycle.skipWaiting, 0);
  let names = await sharedCaches.keys();
  assert.ok(!names.includes(v2CacheName), 'partial/failed new cache removed');
  assert.ok(names.includes(v1CacheName), 'previous good cache preserved after bad response');

  // Offline install: same safety, stale partial new cache does not satisfy install.
  const partialAgain = await sharedCaches.open(v2CacheName);
  await partialAgain.put(new URL(v2.precache[0], scope).href, new Response('partial', { status: 200 }));
  failureMode = 'offline';
  const workerOffline = createServiceWorker({ source: v2.swSource, scopeUrl: scope, fetchImpl, caches: sharedCaches });
  await assert.rejects(() => workerOffline.dispatchLifecycle('install'), /offline/);
  assert.equal(workerOffline.lifecycle.skipWaiting, 0);
  names = await sharedCaches.keys();
  assert.ok(!names.includes(v2CacheName), 'failed offline cache removed');
  assert.ok(names.includes(v1CacheName), 'previous good cache preserved after offline');

  // A later online retry succeeds, precaches every file and activates cleanly.
  failureMode = null;
  const addAllBefore = sharedCaches.addAllCalls.length;
  const worker2 = createServiceWorker({ source: v2.swSource, scopeUrl: scope, fetchImpl, caches: sharedCaches });
  await worker2.dispatchLifecycle('install');
  assert.equal(worker2.lifecycle.skipWaiting, 1);
  assert.equal(sharedCaches.addAllCalls.length, addAllBefore + 1);
  const retryCall = sharedCaches.addAllCalls.at(-1);
  assert.equal(retryCall.requests.length, v2.precache.length);
  assert.ok(retryCall.requests.every((request) => request.cache === 'reload' && request.method === 'GET'));
  await worker2.dispatchLifecycle('activate');
  names = await sharedCaches.keys();
  assert.ok(!names.includes(v1CacheName), 'old version removed after successful activation');
  assert.ok(names.includes(v2CacheName), 'new version active');
  const v2Cache = await sharedCaches.open(v2CacheName);
  const v2Keys = (await v2Cache.keys())
    .map((key) => new URL(keyUrl(key)).pathname.slice(scopePath.length))
    .sort();
  assert.deepEqual(v2Keys, v2.precache.map((entry) => entry.slice(2)).sort());
  const firstRel = v2.precache[0].slice(2);
  const cachedFirst = await v2Cache.match(`${scope}${firstRel}`);
  assert.ok(cachedFirst);
  assert.deepEqual(Buffer.from(await cachedFirst.arrayBuffer()), v2.outputs.get(firstRel));

  // Existing complete cache: no new download, install succeeds immediately.
  const addAllBeforeComplete = sharedCaches.addAllCalls.length;
  const workerComplete = createServiceWorker({ source: v2.swSource, scopeUrl: scope, fetchImpl, caches: sharedCaches });
  await workerComplete.dispatchLifecycle('install');
  assert.equal(workerComplete.lifecycle.skipWaiting, 1);
  assert.equal(sharedCaches.addAllCalls.length, addAllBeforeComplete, 'complete existing cache reused without addAll');
  assert.ok((await sharedCaches.keys()).includes(v2CacheName));

  // Existing incomplete cache (killed install with the current version name): must retry, not skip.
  await sharedCaches.delete(v2CacheName);
  const aborted = await sharedCaches.open(v2CacheName);
  await aborted.put(new URL(v2.precache[0], scope).href, new Response('partial', { status: 200 }));
  const addAllBeforeRetry = sharedCaches.addAllCalls.length;
  const workerRetry = createServiceWorker({ source: v2.swSource, scopeUrl: scope, fetchImpl, caches: sharedCaches });
  await workerRetry.dispatchLifecycle('install');
  assert.equal(workerRetry.lifecycle.skipWaiting, 1);
  assert.equal(sharedCaches.addAllCalls.length, addAllBeforeRetry + 1, 'incomplete existing cache retried');
  await workerRetry.dispatchLifecycle('activate');
  const repairedCache = await sharedCaches.open(v2CacheName);
  const repairedKeys = (await repairedCache.keys())
    .map((key) => new URL(keyUrl(key)).pathname.slice(scopePath.length))
    .sort();
  assert.deepEqual(repairedKeys, v2.precache.map((entry) => entry.slice(2)).sort());
  const repairedFirst = await repairedCache.match(`${scope}${firstRel}`);
  assert.deepEqual(Buffer.from(await repairedFirst.arrayBuffer()), v2.outputs.get(firstRel));
});

test('guards dangerous or unowned output directories without deleting files', async () => {
  await assert.rejects(() => buildRace({ outDir: POC_ROOT }), /Refusing/);
  await assert.rejects(() => buildRace({ outDir: path.parse(POC_ROOT).root }), /Refusing/);
  await assert.rejects(() => buildRace({ outDir: path.join(POC_ROOT, 'node_modules', 'out') }), /Refusing/);
  const unowned = path.join(tempRoot, 'unowned');
  await mkdir(unowned, { recursive: true });
  await writeFile(path.join(unowned, 'keep.txt'), 'keep\n');
  await assert.rejects(() => buildRace({ outDir: unowned }), /Refusing to write into non-empty directory/);
  assert.equal(await readFile(path.join(unowned, 'keep.txt'), 'utf8'), 'keep\n');
});

test('CLI accepts --outDir from an unrelated working directory', async () => {
  const cwd = path.join(tempRoot, 'cli-cwd');
  await mkdir(cwd, { recursive: true });
  const result = spawnSync(
    process.execPath,
    [path.join(POC_ROOT, 'scripts', 'build-race.mjs'), '--outDir', 'relative-out'],
    { cwd, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Motor Club Racing built:/);
  const outDir = path.join(cwd, 'relative-out');
  const outStat = await stat(path.join(outDir, 'index.html'));
  assert.ok(outStat.isFile());
  const html = await readFile(path.join(outDir, 'index.html'), 'utf8');
  assert.equal((html.match(/<meta name="motor-club-pwa" content="1">/g) || []).length, 1);
  assert.match(html, /<link rel="manifest" href="\.\/manifest\.webmanifest">/);
  assert.ok(await stat(path.join(outDir, 'sw.js')).then(() => true));
});

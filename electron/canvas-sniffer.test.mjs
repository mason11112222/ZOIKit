import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Script, createContext } from 'node:vm';
import {
  CANVAS_SNIFF_SCRIPT_CHANNEL,
  allowedResponse,
  buildMainWorldSnifferScript,
  extractCanvasId,
  extractDependenciesFromLinks,
  extractDependenciesFromPayload,
  extractDependenciesFromText,
  mergeDependencySnapshot,
} from './canvas-sniffer.mjs';

const root = 'https://canvas.playinzoi.com';
const first = root + '/en-US/canvas/gal-260301-abc';
const slug = 'star-skin-bdd19347';
const slugUrl = 'https://www.curseforge.com/inzoi/createzoi/' + slug;
const dependency = (ugcId, name = null, url = null) => ({ ugcId, name, url });

test('recognizes detail routes on Canvas only', () => {
  assert.equal(extractCanvasId(first + '?from=home'), 'gal-260301-abc');
  assert.equal(extractCanvasId(root + '/canvas/gal-123/'), 'gal-123');
  assert.equal(extractCanvasId(root + '/zh-CN/creation/gal-261128-132444-5800000'), 'gal-261128-132444-5800000');
  assert.equal(extractCanvasId(root + '/fil-PH/canvas/gal-123'), 'gal-123');
  for (const url of [root, root + '/en-US/canvas/list', root + '.example/canvas/gal-123', 'about:blank']) {
    assert.equal(extractCanvasId(url), null);
  }
});

test('extracts and enriches IDs from structured data and trusted links', () => {
  const url = 'https://www.curseforge.com/projects/21';
  const payload = {
    dependencies: [{ platformId: '21' }, { mod_id: 22, friendlyName: 'Shirt' }],
    link: { websiteUrl: url, name: 'Hair' },
    resource: { platform: 'CurseForge', platformId: 23 },
    more: [{ ugcId: 24 }, { ugc_id: '25' }, { curseForgeId: 26 }, { curseforge_id: 27 }],
    ignored: [{ platformId: 30 }, { ugcId: 0 }, { modId: 31 }, { ugc_id: 1e15 }, { ugc_id: 1.2 }],
  };
  payload.circular = payload;
  assert.deepEqual(extractDependenciesFromPayload(payload), [
    dependency(21, 'Hair', url), dependency(22, 'Shirt'), dependency(23), dependency(24),
    dependency(25), dependency(26), dependency(27),
  ]);
  assert.deepEqual(extractDependenciesFromPayload(payload, { maxDepth: 1 }), [dependency(23)]);
  assert.deepEqual(extractDependenciesFromPayload(payload, { maxNodes: 1 }), []);
});

test('ignores related gal-* creations and generic items arrays', () => {
  const payload = {
    creation: {
      id: 'gal-261128-132444-5800000',
      usedMods: [{ ugcId: 101, name: 'Real Mod' }],
    },
    relatedCreations: [
      { id: 'gal-261120-000000-1111111', usedMods: [{ ugcId: 999, name: 'Other Creation Mod' }] },
      { galleryNo: 'gal-261118-000000-3333333', usedMods: [{ ugcId: 777, name: 'Unknown Key Creation Mod' }] },
      { thumbnailUrl: 'https://cdn.canvas.playinzoi.com/gal-261117-000000-4444444/thumb.jpg', mods: [{ ugcId: 666, name: 'Thumb URL Creation Mod' }] },
    ],
    items: [
      { slug: 'not-a-mod-tag', name: 'Random Tag' },
      { creationId: 'gal-261119-000000-2222222', mods: [{ ugcId: 888, name: 'Another Mod' }] },
    ],
  };
  assert.deepEqual(
    extractDependenciesFromPayload(payload, { canvasId: 'gal-261128-132444-5800000' }),
    [dependency(101, 'Real Mod')],
  );
});

test('extracts query IDs and rejects spoofed or non-HTTP links', () => {
  const url = 'https://www.curseforge.com/inzoi?modId=42';
  assert.deepEqual(extractDependenciesFromLinks([
    url, { href: url, text: '  Work shirt  ' },
    'https://curseforge.com.evil.example/projects/43',
    'https://notcurseforge.com/projects/44',
    'ftp://curseforge.com/projects/45',
    'https://curseforge.com@evil.example/projects/46',
  ]), [dependency(42, 'Work shirt', url)]);
});

test('deduplicates CurseForge URLs in Socket.IO and decoded UTF-8 text', () => {
  const frame = '42["作品",' + JSON.stringify({ links: [slugUrl, '/projects/12345', slugUrl] }) + ']';
  const expected = [
    { ...dependency(null, null, slugUrl), slug },
    dependency(12345, null, 'https://www.curseforge.com/projects/12345'),
  ];
  assert.deepEqual(extractDependenciesFromText(frame), expected);
  assert.deepEqual(extractDependenciesFromText(new TextDecoder().decode(new TextEncoder().encode(frame))), expected);
  assert.deepEqual(extractDependenciesFromText('https://curseforge.com.example/projects/666'), []);
});

test('reads PascalCase ModInfo dependencies', () => {
  assert.deepEqual(extractDependenciesFromPayload({
    ModInfo: { PlatformId: '42', FriendlyName: 'Shirt' },
    Resource: { Platform: 'CurseForge', PlatformId: 43, Name: 'Hair' },
    RequiredMods: [{ ModId: 44, WebsiteUrl: slugUrl }],
    Items: [{ UgcId: 45 }, { CurseForgeId: 46 }],
  }), [dependency(42, 'Shirt'), dependency(43, 'Hair'),
    { ...dependency(44, null, slugUrl), slug }, dependency(45), dependency(46)]);
});

test('allows Canvas CDN and trusted WebSocket hosts', () => {
  assert.equal(allowedResponse('wss://api.canvas.playinzoi.com', root), true);
  assert.equal(allowedResponse('ws://api.krafton.com', root), true);
  assert.equal(allowedResponse('https://cdn.canvas.playinzoi.com', root), true);
  assert.equal(allowedResponse('wss://api.canvas.playinzoi.com.example', root), false);
  assert.equal(allowedResponse('wss://user@api.canvas.playinzoi.com', root), false);
});

test('merges increments and clears on a different work or a list page', () => {
  const initial = mergeDependencySnapshot(null, { canvasId: 'gal-1', dependencies: [dependency(10)] });
  const next = mergeDependencySnapshot(initial, {
    canvasId: 'gal-1', canvasUrl: first, title: 'Canvas',
    dependencies: [dependency(10, 'Dress'), dependency(11)],
  });
  assert.deepEqual(next.dependencies, [dependency(10, 'Dress'), dependency(11)]);
  assert.deepEqual(mergeDependencySnapshot(next, { canvasId: 'gal-2' }).dependencies, []);
  assert.deepEqual(mergeDependencySnapshot(next, { canvasId: null, dependencies: [dependency(12)] }), {
    canvasId: null, canvasUrl: null, title: '', dependencies: [],
  });
});

test('matches CurseForge slug links and merges them with resolved IDs', () => {
  const slug = 'star-skin-bdd19347';
  const url = 'https://www.curseforge.com/inzoi/createzoi/' + slug;
  const dependencies = extractDependenciesFromLinks([
    { href: url, text: 'Star Skin' },
    url.toUpperCase(),
    url + '/files',
    'https://www.curseforge.com/inzoi/search/star-skin',
  ]);
  assert.deepEqual(dependencies, [{ ugcId: null, slug, name: 'Star Skin', url }]);

  const resolved = extractDependenciesFromPayload({ mods: [{ ugcId: 34 }, { ugcId: 34, slug: slug.toUpperCase() }] });
  for (const [before, after] of [[dependencies, resolved], [resolved, dependencies]]) {
    const initial = mergeDependencySnapshot(null, { canvasId: 'gal-1', dependencies: before });
    const next = mergeDependencySnapshot(initial, { canvasId: 'gal-1', dependencies: after });
    assert.deepEqual(next.dependencies, [{ ugcId: 34, slug, name: 'Star Skin', url }]);
  }
});

test('generated page script is idempotent and sends only extracted dependencies', async () => {
  const script = new Script(buildMainWorldSnifferScript('test-token'));
  const sent = [];
  const requests = [];
  const response = new Response(JSON.stringify({ usedMods: [{ modId: 37 }], unrelated: 'page data' }), {
    headers: { 'content-type': 'text/plain; charset=UTF-8' },
  });
  Object.defineProperty(response, 'url', { value: 'https://cdn.canvas.playinzoi.com/api/detail' });
  const window = {
    fetch(...args) {
      requests.push(args);
      return Promise.resolve(response);
    },
    postMessage(message, target) {
      sent.push({ ...JSON.parse(JSON.stringify(message)), target });
    },
  };
  const context = {
    window, URL, TextDecoder, XMLHttpRequest: class {}, MutationObserver: class { observe() {} },
    location: new URL(root), document: { body: {} }, setTimeout: () => 1,
  };
  // Both executions run in the same page global.
  const world = createContext(context);
  script.runInContext(world);
  const wrapped = window.fetch;
  script.runInContext(world);
  assert.equal(window.fetch, wrapped);
  const request = window.fetch('/api/detail');
  context.location.href = first;
  assert.equal(await request, response);
  assert.deepEqual(requests, [['/api/detail']]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(sent, [{
    __zoikitSniff: 'test-token', pageUrl: first, dependencies: [dependency(37)], target: root,
  }]);
});

test('observes WebSocket frames while preserving native construction and message delivery', async () => {
  class NativeSocket extends EventTarget {
    constructor(url, protocols) {
      super();
      this.url = url;
      this.protocols = protocols;
    }
  }
  for (const [index, state] of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].entries()) {
    Object.defineProperty(NativeSocket, state, { value: index });
  }
  const sent = [];
  const location = new URL(first);
  const window = {
    WebSocket: NativeSocket,
    postMessage(message) { sent.push(JSON.parse(JSON.stringify(message)).dependencies); },
  };
  const world = createContext({
    window, location, URL, ArrayBuffer, Blob, TextDecoder, XMLHttpRequest: class {},
    MutationObserver: class { observe() {} }, document: { body: {} }, setTimeout: () => 1,
  });
  const script = new Script(buildMainWorldSnifferScript('test-token'));
  script.runInContext(world);
  const Socket = window.WebSocket;
  script.runInContext(world);
  assert.equal(window.WebSocket, Socket);
  assert.equal(Socket.prototype, NativeSocket.prototype);
  for (const state of ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED']) {
    assert.equal(Socket[state], NativeSocket[state]);
  }
  const ws = new Socket('wss://api.canvas.playinzoi.com', ['protocol']);
  assert.ok(ws instanceof Socket);
  assert.ok(ws instanceof NativeSocket);
  assert.deepEqual(ws.protocols, ['protocol']);
  const deliver = (socket, data) => socket.dispatchEvent(new MessageEvent('message', { data }));
  const structured = '42["作品",{"ModInfo":{"Platform":"CurseForge","PlatformId":43}}]';
  let received;
  ws.addEventListener('message', (event) => { received = event.data; });
  deliver(ws, structured);
  assert.equal(received, structured);
  const binary = new TextEncoder().encode('作品 ' + slugUrl);
  deliver(ws, binary);
  deliver(ws, binary.buffer);
  deliver(ws, new Blob([binary]));
  deliver(ws, new ArrayBuffer(1024 * 1024 + 1));
  deliver(new Socket('wss://example.com'), structured);
  await new Promise((resolve) => setImmediate(resolve));
  location.href = root;
  deliver(ws, structured);
  assert.deepEqual(sent, [[dependency(43)], ...Array.from({ length: 3 }, () => [
    { ...dependency(null, null, slugUrl), slug },
  ])]);
});

test('forwards asynchronously rendered slug links through the Canvas preload', () => {
  const pageUrl = root + '/zh-CN/creation/gal-261128-132444-5800000';
  const url = 'https://www.curseforge.com/inzoi/createzoi/star-skin-bdd19347';
  const delivered = [];
  const timers = [];
  let onMessage;
  let onMutation;
  let links = [];
  const window = {
    location: new URL(pageUrl),
    fetch() {},
    addEventListener(_type, listener) { onMessage = listener; },
    postMessage(data, origin) { onMessage({ source: window, origin, data }); },
  };
  const preload = readFileSync(new URL('./canvas-preload.cjs', import.meta.url), 'utf8');
  const mainWorld = createContext({
    window, location: window.location, URL, XMLHttpRequest: class {},
    MutationObserver: class {
      constructor(callback) { onMutation = callback; }
      observe() {}
    },
    document: { body: {}, getElementById: () => null, querySelectorAll: () => links },
    setTimeout: (callback) => timers.push(callback),
  });
  new Script(preload).runInContext(createContext({
    window,
    process: { argv: ['--zoikit-canvas-sniff-token=test-token'], isMainFrame: true },
    require: () => ({
      ipcRenderer: {
        sendSync(channel) {
          assert.equal(channel, CANVAS_SNIFF_SCRIPT_CHANNEL);
          assert.equal(typeof onMessage, 'function');
          return buildMainWorldSnifferScript('test-token');
        },
        send: (...args) => delivered.push(JSON.parse(JSON.stringify(args))),
      },
      webFrame: {
        executeJavaScript(script) {
          new Script(script).runInContext(mainWorld);
          return Promise.resolve();
        },
      },
    }),
  }));

  timers.shift()();
  assert.deepEqual(delivered, []);
  links = [{ href: url, textContent: 'Star Skin' }];
  onMutation();
  onMutation();
  assert.equal(timers.length, 1);
  timers.shift()();
  assert.deepEqual(delivered, [['zoikit:canvas:sniff-raw', {
    pageUrl,
    dependencies: [{ ugcId: null, slug: 'star-skin-bdd19347', name: 'Star Skin', url }],
  }]]);
});

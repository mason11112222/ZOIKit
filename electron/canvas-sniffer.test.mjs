import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Script, createContext } from 'node:vm';
import {
  CANVAS_SNIFF_SCRIPT_CHANNEL,
  allowedResponse,
  buildMainWorldSnifferScript,
  extractCanvasId,
  extractDependenciesFromLinks,
  extractDependenciesFromPayload,
  extractDependencySnapshotFromPayload,
  extractDependenciesFromText,
  mergeDependencySnapshot,
  matchesCanvasSniff,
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

test('counts unavailable mod objects only under the matching creation', () => {
  const snapshot = extractDependencySnapshotFromPayload({
    creation: {
      canvasId: 'gal-current',
      ModInfos: [
        {}, { Name: '', Url: '' }, { modId: 51, isDeleted: true }, { restricted: true },
        { ModId: 52, IsAvailable: false }, { modId: 53, State: 'PRIVATE' },
        { modId: 54 }, { Name: 'Named mod' }, { slug: 'slug-only' },
      ],
      requiredMods: [{ available: false }],
    },
    recommended: [{ canvasId: 'gal-other', ModInfos: Array.from({ length: 10 }, () => ({})) }],
  }, { canvasId: 'gal-current', requireOwner: true });
  assert.deepEqual(snapshot, { dependencies: [dependency(54)], unavailableCount: 6, authorName: '' });
});

test('extracts a sanitized author only from the requested creation', () => {
  const payload = {
    authorName: 'Frame username',
    recommendedCreations: [
      { canvasId: 'gal-current', authorName: 'Recommendation for current' },
      { canvasId: 'gal-other', creatorName: 'Other creator' },
    ],
    creation: {
      canvasId: 'GAL-CURRENT',
      author: { nickname: '  Alice\u0000\u202E  ' },
      mods: [{ nickname: 'Mod creator' }],
    },
  };
  const options = { canvasId: 'gal-current', requireOwner: true };
  const snapshot = extractDependencySnapshotFromPayload(payload, options);
  assert.equal(snapshot.authorName, 'Alice');
  assert.equal(extractDependencySnapshotFromPayload(payload, { ...options, canvasId: 'gal-other' }).authorName, '');
  assert.equal(extractDependencySnapshotFromPayload({
    creation: { canvasId: 'gal-current', authorName: 'x'.repeat(100) },
  }, options).authorName, 'x'.repeat(80));
  const cached = mergeDependencySnapshot(null, { ...snapshot, canvasId: 'gal-current' });
  assert.equal(mergeDependencySnapshot(cached, { canvasId: 'gal-current' }).authorName, 'Alice');
  assert.equal(mergeDependencySnapshot(cached, { canvasId: 'gal-other' }).authorName, '');
});

test('merges increments and clears on a different work or a list page', () => {
  const initial = mergeDependencySnapshot(null, { canvasId: 'gal-1', dependencies: [dependency(10)], unavailableCount: 3 });
  const next = mergeDependencySnapshot(initial, {
    canvasId: 'gal-1', canvasUrl: first, title: 'Canvas',
    dependencies: [dependency(10, 'Dress'), dependency(11)], unavailableCount: 1,
  });
  assert.deepEqual(next.dependencies, [dependency(10, 'Dress'), dependency(11)]);
  assert.equal(next.unavailableCount, 3);
  assert.equal(mergeDependencySnapshot(next, { canvasId: 'gal-2', unavailableCount: -5 }).unavailableCount, 0);
  assert.deepEqual(mergeDependencySnapshot(next, { canvasId: 'gal-2' }).dependencies, []);
  assert.deepEqual(mergeDependencySnapshot(next, { canvasId: null, dependencies: [dependency(12)] }), {
    canvasId: null, canvasUrl: null, title: '', authorName: '', dependencies: [], unavailableCount: 0,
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
  const makeResponse = (endpoint, ugcId = 37) => {
    const response = new Response(JSON.stringify({ usedMods: [{ modId: ugcId }], unrelated: 'page data' }), {
      headers: { 'content-type': 'text/plain; charset=UTF-8' },
    });
    Object.defineProperty(response, 'url', { value: new URL(endpoint, root).href });
    return response;
  };
  const response = makeResponse('/api/detail');
  let nextResponse = response;
  const window = {
    fetch(...args) {
      requests.push(args);
      return Promise.resolve(nextResponse);
    },
    postMessage(message, target) {
      if (message.dependencies) sent.push({ ...JSON.parse(JSON.stringify(message)), target });
    },
  };
  const context = {
    window, URL, TextDecoder, XMLHttpRequest: class {}, MutationObserver: class { observe() {} },
    location: new URL(first), document: { body: {} }, setTimeout: () => 1, clearTimeout() {},
  };
  // Both executions run in the same page global.
  const world = createContext(context);
  script.runInContext(world);
  const wrapped = window.fetch;
  script.runInContext(world);
  assert.equal(window.fetch, wrapped);
  const request = window.fetch('/api/detail');
  context.location.hash = '#description';
  assert.equal(await request, response);
  assert.deepEqual(requests, [['/api/detail']]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(sent, [{
    __zoikitSniff: 'test-token', pageUrl: first + '#description', dependencies: [dependency(37)], unavailableCount: 0, authorName: '', target: root,
  }]);
  nextResponse = makeResponse('/api/detail', 38);
  await window.fetch('/api/detail');
  context.location.href = second;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 1, 'anonymous response from A must not attach to B');
  nextResponse = makeResponse('/api/detail/gal-bbb', 39);
  context.location.href = first;
  await window.fetch('/api/detail/gal-bbb');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sent.length, 1, 'B prefetch must not attach to A');
  context.location.href = second;
  script.runInContext(world);
  assert.deepEqual(sent.at(-1).dependencies, [dependency(39)]);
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
    postMessage(message) {
      if (message.dependencies) sent.push(JSON.parse(JSON.stringify(message)).dependencies);
    },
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
  assert.deepEqual(sent, [[dependency(43)], [
    dependency(43),
    { ...dependency(null, null, slugUrl), slug },
  ]]);
});

test('forwards the current DOM author, asynchronous notices, and slug links through the Canvas preload', () => {
  const pageUrl = root + '/zh-CN/creation/gal-261128-132444-5800000';
  const url = 'https://www.curseforge.com/inzoi/createzoi/star-skin-bdd19347';
  const delivered = [];
  const timers = [];
  let onMessage;
  let onMutation;
  let links = [];
  let notices = [];
  let badges = [];
  const window = {
    location: new URL(pageUrl),
    getComputedStyle: (element) => ({ visibility: element.visibility ?? 'visible' }),
    fetch() {},
    addEventListener(type, listener) { if (type === 'message') onMessage = listener; },
    postMessage(data, origin) { onMessage({ source: window, origin, data }); },
  };
  const preload = readFileSync(new URL('./canvas-preload.cjs', import.meta.url), 'utf8');
  const mainWorld = createContext({
    window, location: window.location, URL, XMLHttpRequest: class {},
    MutationObserver: class {
      constructor(callback) { onMutation = callback; }
      observe() {}
    },
    document: {
      body: { querySelectorAll: (selector) => selector.startsWith('*') ? notices : badges },
      getElementById: () => null, querySelectorAll: () => links,
    },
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
        send: (...args) => {
          if (args[1].dependencies) delivered.push(JSON.parse(JSON.stringify(args)));
        },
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
  const element = (text, props = {}) => ({
    innerText: text, textContent: text, getClientRects: () => [1], querySelectorAll: () => [], ...props,
  });
  badges = [
    element('Recommended author', {
      closest: (selector) => selector.startsWith('[data-canvas-id]') ? { dataset: { canvasId: 'gal-foreign' } } : null,
    }),
    element('  Alice\u202E  ', { closest: () => null }),
  ];
  onMutation();
  timers.shift()();
  assert.deepEqual(delivered.shift(), ['zoikit:canvas:sniff-raw', {
    pageUrl, dependencies: [], unavailableCount: 0, authorName: 'Alice',
  }]);
  const chinese = '该 CurseForge 模组已被删除或访问受限';
  const wrapper = element(chinese);
  const foreignCard = element('deleted or restricted', { dataset: { canvasId: 'gal-foreign' } });
  notices = [
    wrapper, element(chinese, { parentElement: wrapper }),
    element('삭제되었거나 접근이 제한'),
    element('deleted or restricted', { visibility: 'hidden' }),
    foreignCard, element(foreignCard.innerText, { parentElement: foreignCard }),
  ];
  onMutation();
  timers.shift()();
  assert.deepEqual(delivered.shift(), ['zoikit:canvas:sniff-raw', {
    pageUrl, dependencies: [], unavailableCount: 2, authorName: 'Alice',
  }]);
  links = [{ href: url, textContent: 'Star Skin' }];
  onMutation();
  onMutation();
  assert.equal(timers.length, 1);
  timers.shift()();
  assert.deepEqual(delivered, [['zoikit:canvas:sniff-raw', {
    pageUrl,
    dependencies: [{ ugcId: null, slug: 'star-skin-bdd19347', name: 'Star Skin', url }],
    unavailableCount: 2,
    authorName: 'Alice',
  }]]);
});

const second = root + '/zh-CN/creation/gal-bbb';

for (const source of ['ws', 'fetch']) {
  for (const beforeNavigation of [true, false]) {
    test(`keeps recommendation dependencies isolated with ${source} arriving ${beforeNavigation ? 'before' : 'after'} pushState`, async () => {
      class Socket extends EventTarget {
        url = 'wss://api.canvas.playinzoi.com';
      }
      const sent = [];
      const diagnostics = [];
      const location = new URL(first);
      const timers = new Map();
      let timerId = 0;
      let links = [{ href: 'https://www.curseforge.com/projects/10' }];
      const recommendation = {
        referer: first,
        sourceId: extractCanvasId(first),
        list: [{ creationId: 'gal-bbb', mods: [{ ugcId: 22 }] }],
      };
      const window = {
        WebSocket: Socket,
        history: {
          pushState(_state, _title, href) { location.href = href; },
          replaceState(_state, _title, href) { location.href = href; },
        },
        fetch() {
          const response = new Response(JSON.stringify(recommendation), {
            headers: { 'content-type': 'application/json' },
          });
          Object.defineProperty(response, 'url', { value: root + '/api/detail' });
          return Promise.resolve(response);
        },
        postMessage(message) {
          if (message.dependencies) sent.push(JSON.parse(JSON.stringify(message)));
          if (message.diagnostic) diagnostics.push(message.diagnostic.event);
        },
      };
      const world = createContext({
        window, location, URL, TextDecoder, XMLHttpRequest: class {},
        MutationObserver: class { observe() {} },
        document: { body: {}, getElementById: () => null, querySelectorAll: () => links },
        setTimeout(callback) { timers.set(++timerId, callback); return timerId; },
        clearTimeout(id) { timers.delete(id); },
      });
      const runTimers = () => {
        for (const [id, callback] of timers) {
          timers.delete(id);
          callback();
        }
      };
      new Script(buildMainWorldSnifferScript('test-token')).runInContext(world);
      runTimers();
      const socket = new window.WebSocket();
      const deliver = async () => {
        if (source === 'ws') {
          socket.dispatchEvent(new MessageEvent('message', { data: '42["detail",' + JSON.stringify(recommendation) + ']' }));
        } else {
          await window.fetch('/api/detail');
          await new Promise((resolve) => setImmediate(resolve));
        }
      };
      if (beforeNavigation) await deliver();
      assert.deepEqual(sent.flatMap(({ dependencies }) => dependencies.map(({ ugcId }) => ugcId)), [10]);
      window.history.pushState({}, '', second);
      if (!beforeNavigation) await deliver();
      runTimers();
      assert.deepEqual(sent.filter(({ pageUrl }) => matchesCanvasSniff(second, pageUrl))
        .flatMap(({ dependencies }) => dependencies.map(({ ugcId }) => ugcId)), [22]);
      assert.ok(diagnostics.includes('route-change'));
      if (beforeNavigation) assert.ok(diagnostics.includes('cache-hit'));
      links = [];
      window.history.replaceState({}, '', first);
      assert.equal(sent.at(-1).dependencies[0].ugcId, 10);
    });
  }
}

test('main process preserves early IPC and replays IPC rejected before the URL catches up', async () => {
  const userData = await mkdtemp(path.join(tmpdir(), 'zoikit-canvas-'));
  const stub = `
    import { EventEmitter } from 'node:events';
    export const app = { getPath: () => ${JSON.stringify(userData)} };
    export const session = { fromPartition: () => ({ getUserAgent: () => '', setUserAgent() {} }) };
    export const shell = {};
    export class WebContentsView {
      webContents = Object.assign(new EventEmitter(), {
        url: ${JSON.stringify(first)},
        getURL() { return this.url; },
        getTitle: () => '',
        mainFrame: {},
        isDestroyed: () => false,
        setUserAgent() {},
        setWindowOpenHandler() {},
      });
      setBackgroundColor() {}
      setVisible() {}
    }
  `;
  const moduleUrl = (source) => 'data:text/javascript,' + encodeURIComponent(source);
  const viewUrl = new URL('./canvas-view.mjs', import.meta.url);
  const source = (await readFile(viewUrl, 'utf8'))
    .replace("'electron'", JSON.stringify(moduleUrl(stub)))
    .replace("'./canvas-sniffer.mjs'", JSON.stringify(new URL('./canvas-sniffer.mjs', viewUrl).href))
    .replace('import.meta.url', JSON.stringify(viewUrl.href));
  try {
    const { CanvasViewManager } = await import(moduleUrl(source));
    const manager = new CanvasViewManager({
      mainWindow: { isDestroyed: () => false, contentView: { addChildView() {} }, webContents: { send() {} } },
    });
    const { webContents } = manager._ensureView();
    const event = { sender: webContents, senderFrame: webContents.mainFrame };
    const payload = { pageUrl: second + '/?session=private#comment', dependencies: [dependency(22)] };
    let replays = 0;
    webContents.executeJavaScript = async () => {
      replays += 1;
      manager.acceptSniff(event, payload);
    };
    manager.acceptSniff(event, { pageUrl: first, dependencies: [dependency(10)], unavailableCount: 1 });
    assert.equal(manager.getDependencies().unavailableCount, 1);
    assert.equal(manager.getLogs(), null);
    assert.equal(manager.logEntries.length, 0);
    await assert.rejects(readFile(manager.logPath), { code: 'ENOENT' });
    assert.equal(manager.setLoggingEnabled(true), true);
    manager.acceptSniff(event, payload);
    assert.deepEqual(manager.getDependencies().dependencies, [dependency(10)]);
    webContents.url = second + '?from=recommendations';
    webContents.emit('did-navigate-in-page', {}, webContents.url, true);
    assert.equal(replays, 1);
    assert.equal(manager.getDependencies().unavailableCount, 0);
    assert.deepEqual(manager.getDependencies().dependencies, [dependency(22)]);
    manager.acceptSniff(event, { ...payload, dependencies: [dependency(23)] });
    webContents.emit('did-navigate-in-page', {}, webContents.url, true);
    assert.deepEqual(manager.getDependencies().dependencies, [dependency(22), dependency(23)]);
    manager.acceptSniff(event, { pageUrl: root + '.example/creation/gal-bbb', dependencies: [dependency(666)] });
    assert.equal(manager.getDependencies().dependencies.length, 2);
    manager.acceptSniff(event, {
      pageUrl: payload.pageUrl,
      diagnostic: { event: 'ws-frame', keys: ['data', 'private-user@example.test', 'Authorization'] },
    });
    const logs = manager.getLogs();
    assert.deepEqual(logs.entries.at(-1).keys, ['data', '(other)', '(other)']);
    assert.doesNotMatch(logs.text, /session=|private-user|Authorization|#comment/);
    while (manager.writingLogs) await new Promise((resolve) => setImmediate(resolve));
    assert.equal((await readFile(logs.logPath, 'utf8')).trim(), logs.text);
    await writeFile(logs.logPath, 'x'.repeat(1024 * 1024));
    for (let index = 0; index < 205; index += 1) manager.acceptSniff(event, { pageUrl: first });
    assert.equal(manager.getLogs().entries.length, 200);
    while (manager.writingLogs) await new Promise((resolve) => setImmediate(resolve));
    const rotated = await readFile(logs.logPath, 'utf8');
    assert.equal(rotated.trim(), manager.getLogs().text);
    assert.equal(manager.setLoggingEnabled(false), false);
    manager.acceptSniff(event, { ...payload, dependencies: [], unavailableCount: 3 });
    assert.equal(manager.getDependencies().unavailableCount, 3);
    assert.equal(manager.getLogs(), null);
    assert.equal(await readFile(logs.logPath, 'utf8'), rotated);
  } finally {
    await rm(userData, { recursive: true, force: true });
  }
});

test('correlates anonymous JSON-RPC WebSocket responses to their requested gal-* owner', () => {
  const first = 'https://canvas.playinzoi.com/zh-CN/creation/gal-261123-183309-8290000';
  const second = 'https://canvas.playinzoi.com/zh-CN/creation/gal-261202-210348-0660000';
  const messages = [];
  const sockets = [];
  class FakeWebSocket {
    constructor(url) {
      this.url = url;
      this.listeners = [];
      sockets.push(this);
    }
    addEventListener(type, listener) {
      if (type === 'message') this.listeners.push(listener);
    }
    send() {}
    emit(data) {
      for (const listener of this.listeners) listener({ data });
    }
  }
  const location = { href: first, origin: 'https://canvas.playinzoi.com' };
  const window = {
    location,
    fetch: async () => ({}),
    XMLHttpRequest: { prototype: { send() {} } },
    WebSocket: FakeWebSocket,
    MutationObserver: class { observe() {} },
    history: {
      pushState(_state, _title, url) {
        location.href = new URL(url, location.origin).href;
      },
      replaceState() {},
    },
    addEventListener() {},
    postMessage(data) {
      if (Array.isArray(data.dependencies)) messages.push(data);
    },
  };
  const context = {
    window,
    location,
    history: window.history,
    document: { documentElement: {}, body: {}, addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
    XMLHttpRequest: window.XMLHttpRequest,
    MutationObserver: window.MutationObserver,
    Blob,
    TextDecoder,
    URL,
    setTimeout: () => 1,
    clearTimeout() {},
  };
  new Script(buildMainWorldSnifferScript('rpc-token')).runInContext(createContext(context));

  const socket = new window.WebSocket('wss://api.canvas.playinzoi.com/socket');
  // 1. Request + anonymous JSON-RPC response for current creation (4 mods)
  socket.send(JSON.stringify({ jsonrpc: '2.0', id: 101, method: 'getMods', params: { galleryId: 'gal-261123-183309-8290000' } }));
  socket.emit(JSON.stringify({
    jsonrpc: '2.0',
    id: 101,
    result: {
      ModInfos: [
        { Url: 'https://www.curseforge.com/inzoi/createzoi/softandcomfytop-61359418' },
        { Url: 'https://www.curseforge.com/inzoi/createzoi/w-short-shorts-0df2e27f' },
      ],
    },
  }));
  assert.deepEqual(
    [...messages.at(-1).dependencies.map((d) => d.slug)],
    ['softandcomfytop-61359418', 'w-short-shorts-0df2e27f'],
  );

  // 2. Request + anonymous JSON-RPC response for a recommended creation (must NOT pollute current creation)
  socket.send(JSON.stringify({ jsonrpc: '2.0', id: 102, method: 'getMods', params: { galleryId: 'gal-261202-210348-0660000' } }));
  socket.emit(JSON.stringify({
    jsonrpc: '2.0',
    id: 102,
    result: {
      ModInfos: [
        { Url: 'https://www.curseforge.com/inzoi/createzoi/pwloonaskin-4871e329' },
        { IsRestricted: true }, {},
      ],
    },
  }));
  assert.equal(messages.length, 1);

  // 3. Unowned JSON-RPC list/recommendation response (must NOT pollute current creation)
  socket.send(JSON.stringify({ jsonrpc: '2.0', id: 103, method: 'getRecommended', params: { page: 2 } }));
  socket.emit(JSON.stringify({
    jsonrpc: '2.0',
    id: 103,
    result: {
      ModInfos: [
        { Url: 'https://www.curseforge.com/inzoi/createzoi/stranger-mod-99999999' },
      ],
    },
  }));
  assert.equal(messages.length, 1);

  // 4. Navigating to the recommended creation immediately replays its cached RPC mods
  window.history.pushState({}, '', second);
  assert.equal(messages.length, 2);
  assert.equal(messages.at(-1).unavailableCount, 2);
  assert.deepEqual(
    [...messages.at(-1).dependencies.map((d) => d.slug)],
    ['pwloonaskin-4871e329'],
  );
});

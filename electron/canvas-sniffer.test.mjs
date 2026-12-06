import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Script, createContext } from 'node:vm';
import {
  buildMainWorldSnifferScript,
  extractCanvasId,
  extractDependenciesFromLinks,
  extractDependenciesFromPayload,
  mergeDependencySnapshot,
} from './canvas-sniffer.mjs';

const root = 'https://canvas.playinzoi.com';
const first = root + '/en-US/canvas/gal-260301-abc';
const dependency = (ugcId, name = null, url = null) => ({ ugcId, name, url });

test('recognizes detail routes on Canvas only', () => {
  assert.equal(extractCanvasId(first + '?from=home'), 'gal-260301-abc');
  assert.equal(extractCanvasId(root + '/canvas/gal-123/'), 'gal-123');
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

test('generated page script is idempotent and sends only extracted dependencies', async () => {
  const script = new Script(buildMainWorldSnifferScript('test-token'));
  const sent = [];
  const requests = [];
  const response = new Response(JSON.stringify({ usedMods: [{ modId: 37 }], unrelated: 'page data' }), {
    headers: { 'content-type': 'application/json' },
  });
  Object.defineProperty(response, 'url', { value: root + '/api/detail' });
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
    location: new URL(first), document: {}, setTimeout: () => 1,
  };
  // Both executions run in the same page global.
  const world = createContext(context);
  script.runInContext(world);
  const wrapped = window.fetch;
  script.runInContext(world);
  assert.equal(window.fetch, wrapped);
  assert.equal(await window.fetch('/api/detail'), response);
  assert.deepEqual(requests, [['/api/detail']]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(sent, [{
    __zoikitSniff: 'test-token', pageUrl: first, dependencies: [dependency(37)], target: root,
  }]);
});

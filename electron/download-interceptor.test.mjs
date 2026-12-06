import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DOWNLOAD_EVENT_CHANNEL,
  extractCurseForgeUgcId,
  ingestDownloadedFile,
  installDownloadInterceptor,
  isSupportedModDownload,
  sanitizeTempFilename,
} from './download-interceptor.mjs';

const backendUrl = 'http://127.0.0.1:12345';
const record = { item_id: 'item-1', project_name: 'Project', display_name: 'My Mod' };

async function temporaryRoot(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'zoikit-download-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('only zip and pak files are intercepted, with URL fallback for extensionless names', () => {
  assert.equal(isSupportedModDownload('mod.ZIP'), true);
  assert.equal(isSupportedModDownload('Mod.PaK'), true);
  assert.equal(isSupportedModDownload('download', 'https://example.test/My%20Mod%2EZIP?x=1'), true);
  assert.equal(isSupportedModDownload('image.png', 'https://example.test/mod.zip'), false);
  assert.equal(isSupportedModDownload('metadata.json'), false);
  assert.equal(isSupportedModDownload('', 'https://example.test/?filename=mod.pak'), false);
  assert.equal(isSupportedModDownload('', 'invalid'), false);
});

test('UGC IDs come from an unambiguous CurseForge project URL or modId', () => {
  assert.equal(extractCurseForgeUgcId([
    'https://www.curseforge.com/projects/123/files',
    'https://api.curseforge.com/download?modId=123',
  ]), 123);
  assert.equal(extractCurseForgeUgcId(['https://www.curseforge.com/?modId=456']), 456);
  assert.equal(extractCurseForgeUgcId([
    'bad url',
    'https://curseforge.com.example.test/projects/123',
    'https://example.test/?modId=123',
    'https://edge.forgecdn.net/files/123/456/mod.zip',
    'https://www.curseforge.com/projects/123abc',
    'https://curseforge.com/?modId=9007199254740992',
  ]), null);
  assert.equal(extractCurseForgeUgcId(['https://curseforge.com/projects/123?modId=456']), null);
});

test('temporary filenames remove path components and Windows reserved characters', () => {
  assert.equal(sanitizeTempFilename('..\\..\\mod:<test>.ZIP'), 'mod__test_.ZIP');
  assert.equal(sanitizeTempFilename('../../CON.pak'), '_CON.pak');
  assert.equal(sanitizeTempFilename('..'), 'download');
  assert.match(sanitizeTempFilename('x'.repeat(300) + '.pak'), /^x{120}\.pak$/);
});

test('upload passes the file and optional metadata in multipart form', async (t) => {
  const filePath = path.join(await temporaryRoot(t), 'Mod.zip');
  await writeFile(filePath, 'mod bytes');
  assert.deepEqual(await ingestDownloadedFile({
    backendUrl: backendUrl + '/',
    filePath,
    filename: 'Mod.zip',
    ugcId: 123,
    displayName: 'My Mod',
    fetchImpl: async (url, request) => {
      assert.equal(url, backendUrl + '/api/vault/ingest-upload');
      assert.equal(request.method, 'POST');
      assert.equal(request.body.get('file').name, 'Mod.zip');
      assert.equal(await request.body.get('file').text(), 'mod bytes');
      assert.equal(request.body.get('ugc_id'), '123');
      assert.equal(request.body.get('display_name'), 'My Mod');
      return Response.json(record);
    },
  }), record);
});

class DownloadItem extends EventEmitter {
  constructor(filename) {
    super();
    this.filename = filename;
  }

  getFilename() { return this.filename; }
  getURL() { return 'https://edge.forgecdn.net/files/1/2/download'; }
  getURLChain() { return ['https://www.curseforge.com/download?modId=123', this.getURL()]; }
  getReceivedBytes() { return 5; }
  getTotalBytes() { return 10; }
  setSavePath(savePath) { this.savePath = savePath; }
  cancel() { this.emit('done', {}, 'cancelled'); }
}

async function setup(t, fetchImpl) {
  const tempRootDir = await temporaryRoot(t);
  const webSession = new EventEmitter();
  const events = [];
  const terminal = new EventEmitter();
  const mainWindow = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      send(channel, event) {
        assert.equal(channel, DOWNLOAD_EVENT_CHANNEL);
        events.push(event);
        if (event.type === 'completed' || event.type === 'failed') terminal.emit('done', event);
      },
    },
  };
  const options = { webSession, mainWindow, backendUrl, tempRootDir, fetchImpl, logger: {} };
  const dispose = installDownloadInterceptor(options);
  t.after(dispose);
  return { webSession, events, terminal, tempRootDir, options, dispose };
}

test('session handler leaves unrelated files alone, emits throttled progress and ingests one file', async (t) => {
  const fixture = await setup(t, async (_url, request) => {
    assert.equal(await request.body.get('file').text(), 'mod');
    assert.equal(request.body.get('ugc_id'), '123');
    assert.equal(request.body.has('display_name'), false);
    return Response.json(record);
  });
  const { webSession, events, terminal, tempRootDir, options, dispose } = fixture;
  assert.equal(installDownloadInterceptor(options), dispose);
  assert.equal(webSession.listenerCount('will-download'), 1);
  const event = { preventDefault: () => assert.fail('download should not be blocked') };
  const image = new DownloadItem('image.png');
  webSession.emit('will-download', event, image);
  assert.equal(image.savePath, undefined);
  assert.deepEqual(events, []);

  const item = new DownloadItem('mod.zip');
  webSession.emit('will-download', event, item);
  assert.equal(path.dirname(path.dirname(item.savePath)), tempRootDir);
  await writeFile(item.savePath, 'mod');
  item.emit('updated', {}, 'progressing');
  item.emit('updated', {}, 'progressing');
  const finished = once(terminal, 'done');
  item.emit('done', {}, 'completed');
  assert.deepEqual((await finished)[0], {
    type: 'completed', filename: 'mod.zip', vaultItemId: 'item-1', projectName: 'Project', displayName: 'My Mod',
  });
  assert.deepEqual(events.map(({ type }) => type), ['started', 'progress', 'ingesting', 'completed']);
  assert.deepEqual(events[1], { type: 'progress', filename: 'mod.zip', receivedBytes: 5, totalBytes: 10 });
  assert.deepEqual(await readdir(tempRootDir), []);
  dispose();
  assert.equal(webSession.listenerCount('will-download'), 0);
});

for (const state of ['interrupted', 'completed']) {
  test(`failure for ${state} download reports an error and removes temporary files`, async (t) => {
    let uploaded = false;
    const { webSession, terminal, tempRootDir } = await setup(t, async (_url, request) => {
      uploaded = true;
      await request.body.get('file').text();
      return Response.json({ detail: '压缩包无效' }, { status: 400 });
    });
    const item = new DownloadItem('mod.pak');
    webSession.emit('will-download', {}, item);
    await writeFile(item.savePath, 'partial');
    const finished = once(terminal, 'done');
    item.emit('done', {}, state);
    const [event] = await finished;
    assert.equal(event.type, 'failed');
    assert.match(event.error, state === 'completed' ? /HTTP 400.*压缩包无效/ : /下载中断/);
    assert.equal(uploaded, state === 'completed');
    assert.deepEqual(await readdir(tempRootDir), []);
  });
}

test('disposing cancels unfinished downloads and removes their temporary files', async (t) => {
  const { webSession, events, tempRootDir, dispose } = await setup(t, () => assert.fail('unexpected upload'));
  const item = new DownloadItem('mod.zip');
  webSession.emit('will-download', {}, item);
  await writeFile(item.savePath, 'partial');
  dispose();
  assert.deepEqual(await readdir(tempRootDir), []);
  assert.deepEqual(events.map(({ type }) => type), ['started']);
});


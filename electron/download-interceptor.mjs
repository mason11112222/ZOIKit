import { mkdirSync, mkdtempSync, openAsBlob, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import path from 'node:path';

export const DOWNLOAD_EVENT_CHANNEL = 'zoikit:download:event';

const MOD_EXTENSION = /\.(zip|pak)$/i;
const PROGRESS_INTERVAL_MS = 250;
const installations = new WeakMap();

function urlFilename(rawUrl) {
  try {
    return decodeURIComponent(new URL(rawUrl).pathname.split('/').pop());
  } catch {
    return '';
  }
}

export function isSupportedModDownload(filename, url) {
  const name = filename?.trim() || '';
  return MOD_EXTENSION.test(name) || (!path.win32.extname(name) && MOD_EXTENSION.test(urlFilename(url)));
}

export function extractCurseForgeUgcId(urls) {
  const ids = new Set();
  for (const rawUrl of urls) {
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      continue;
    }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) continue;
    if (url.hostname !== 'curseforge.com' && !url.hostname.endsWith('.curseforge.com')) continue;

    const projectId = url.pathname.match(/^\/projects\/(\d+)(?:\/|$)/i)?.[1];
    for (const candidate of [projectId, ...url.searchParams.getAll('modId')]) {
      if (!/^\d+$/.test(candidate ?? '')) continue;
      const id = Number(candidate);
      if (Number.isSafeInteger(id) && id > 0) ids.add(id);
    }
  }
  return ids.size === 1 ? ids.values().next().value : null;
}

export function sanitizeTempFilename(filename) {
  const name = path.win32.basename(filename || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .trim()
    .replace(/[. ]+$/, '');
  if (!name) return 'download';
  // Leave space for the temporary directory while preserving the archive suffix.
  const suffix = name.match(MOD_EXTENSION)?.[0] || '';
  const stem = name.slice(0, name.length - suffix.length).slice(0, 120);
  const prefix = !stem || /^\.*$|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/i.test(stem)
    ? '_'
    : '';
  return prefix + stem + suffix;
}

export async function ingestDownloadedFile({
  backendUrl, filePath, filename, ugcId, displayName, fetchImpl = globalThis.fetch,
}) {
  const form = new FormData();
  form.set('file', await openAsBlob(filePath), filename);
  if (ugcId != null) form.set('ugc_id', String(ugcId));
  if (displayName) form.set('display_name', displayName);

  const response = await fetchImpl(`${backendUrl.replace(/\/+$/, '')}/api/vault/ingest-upload`, {
    method: 'POST',
    body: form,
    redirect: 'error',
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const detail = Array.isArray(payload?.detail)
      ? payload.detail.map((entry) => entry?.msg || JSON.stringify(entry)).join('；')
      : payload?.detail;
    throw new Error(`备份至安全库失败（HTTP ${response.status}）${detail ? `：${detail}` : '。'}`);
  }
  return response.json();
}

export function installDownloadInterceptor({
  webSession, mainWindow, backendUrl, tempRootDir, fetchImpl, logger = console,
}) {
  const existing = installations.get(webSession);
  if (existing) return existing;

  let disposed = false;
  const activeDownloads = new Map();
  function send(type, filename, fields = {}) {
    if (disposed || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
    try {
      mainWindow.webContents.send(DOWNLOAD_EVENT_CHANNEL, { type, filename, ...fields });
    } catch (error) {
      logger.warn?.('[download] IPC delivery failed:', error);
    }
  }

  async function cleanup(directory) {
    if (!directory) return;
    try {
      await rm(directory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch (error) {
      logger.warn?.('[download] Temporary file cleanup failed:', error);
    }
  }

  function onDownload(event, item, source) {
    const suggestedName = item.getFilename();
    const url = item.getURL();
    if (!isSupportedModDownload(suggestedName, url)) return;

    const originalName = suggestedName?.trim();
    const downloadName = MOD_EXTENSION.test(originalName || '') ? originalName : urlFilename(url);
    const filename = sanitizeTempFilename(downloadName);
    let directory;
    let filePath;
    try {
      mkdirSync(tempRootDir, { recursive: true });
      directory = mkdtempSync(path.join(tempRootDir, 'mod-'));
      filePath = path.join(directory, filename);
      item.setSavePath(filePath);
    } catch (error) {
      event.preventDefault();
      logger.warn?.('[download] Temporary save setup failed:', error);
      send('failed', filename, { error: '无法创建临时下载文件。' });
      void cleanup(directory);
      return;
    }

    const pageUrl = source && !source.isDestroyed() ? source.getURL() : null;
    const ugcId = extractCurseForgeUgcId([pageUrl, ...item.getURLChain(), url]);
    let lastProgress = -Infinity;
    function onUpdated(_event, state) {
      const now = performance.now();
      if (state !== 'progressing' || now - lastProgress < PROGRESS_INTERVAL_MS) return;
      lastProgress = now;
      send('progress', filename, {
        receivedBytes: item.getReceivedBytes(),
        totalBytes: item.getTotalBytes(),
      });
    }
    item.on('updated', onUpdated);
    activeDownloads.set(directory, item);
    item.once('done', async (_event, state) => {
      activeDownloads.set(directory, null);
      item.removeListener('updated', onUpdated);
      let result;
      try {
        if (state !== 'completed') {
          throw new Error(state === 'cancelled' ? '下载已取消。' : '下载中断。');
        }
        send('ingesting', filename);
        const record = await ingestDownloadedFile({ backendUrl, filePath, filename, ugcId, fetchImpl });
        result = ['completed', {
          vaultItemId: record.item_id,
          projectName: record.project_name,
          displayName: record.display_name,
        }];
      } catch (error) {
        logger.warn?.('[download] Download or import failed:', error);
        result = ['failed', { error: error instanceof Error ? error.message : '未知错误' }];
      } finally {
        await cleanup(directory);
        activeDownloads.delete(directory);
      }
      send(result[0], filename, result[1]);
    });
    send('started', filename);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    webSession.removeListener('will-download', onDownload);
    installations.delete(webSession);
    // The app can quit as soon as the last window closes.
    for (const [directory, item] of activeDownloads) {
      try {
        item?.cancel();
        rmSync(directory, { recursive: true, force: true });
      } catch (error) {
        logger.warn?.('[download] Temporary file cleanup on close failed:', error);
      }
    }
  }

  webSession.on('will-download', onDownload);
  installations.set(webSession, dispose);
  return dispose;
}


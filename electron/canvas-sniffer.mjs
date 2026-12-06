export const CANVAS_DEPS_CHANNEL = 'zoikit:canvas:dependencies';
export const CANVAS_SNIFF_RAW_CHANNEL = 'zoikit:canvas:sniff-raw';

const MAX_DEPENDENCIES = 256;
const MOD_ARRAYS = new Set(['mods', 'usedmods', 'dependencies', 'modlist', 'resourcemods']);

function httpUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function isInzoiUrl(value) {
  const url = httpUrl(value);
  return Boolean(url && (url.hostname === 'playinzoi.com' || url.hostname.endsWith('.playinzoi.com')));
}

export function extractCanvasId(rawUrl) {
  const url = httpUrl(rawUrl);
  if (url?.hostname !== 'canvas.playinzoi.com') return null;
  return url.pathname.match(/^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?canvas\/(gal-[a-z0-9][a-z0-9_-]{0,127})\/?$/i)?.[1] ?? null;
}

function modId(value) {
  const number = typeof value === 'string' && /^\d{1,10}$/.test(value) ? Number(value) : value;
  return Number.isInteger(number) && number > 0 && number <= 2147483647 ? number : null;
}

function curseForgeUrl(value) {
  const url = httpUrl(value);
  if (!url || (url.hostname !== 'curseforge.com' && !url.hostname.endsWith('.curseforge.com'))) {
    return null;
  }
  return url;
}

function dependencyFromLink(value, name) {
  const url = curseForgeUrl(value);
  if (!url) return null;
  const id = modId(url.pathname.match(/(?:^|\/)projects\/(\d+)(?:\/|$)/i)?.[1])
    ?? modId(url.searchParams.get('modId'));
  return id ? { ugcId: id, name, url: url.href } : null;
}

function shortText(value) {
  return typeof value === 'string' ? value.slice(0, 256).trim() || null : null;
}

function addDependency(found, dependency) {
  if (!dependency) return;
  const ugcId = modId(dependency.ugcId);
  if (!ugcId) return;
  const prior = found.get(ugcId);
  if (!prior && found.size >= MAX_DEPENDENCIES) return;
  found.set(ugcId, {
    ugcId,
    name: prior?.name ?? shortText(dependency.name),
    url: prior?.url ?? curseForgeUrl(dependency.url)?.href ?? null,
  });
}

export function extractDependenciesFromLinks(links) {
  const found = new Map();
  if (!Array.isArray(links)) return [];
  for (const link of links.slice(0, 1000)) {
    addDependency(found, typeof link === 'string'
      ? dependencyFromLink(link)
      : dependencyFromLink(link?.href, link?.text));
  }
  return [...found.values()];
}

export function extractDependenciesFromPayload(payload, { maxDepth = 16, maxNodes = 10000 } = {}) {
  const found = new Map();
  const seen = new WeakSet();
  let remaining = Math.min(maxNodes, 10000);

  function visit(value, depth, inMods, name) {
    if (remaining-- <= 0 || depth > Math.min(maxDepth, 32) || found.size >= MAX_DEPENDENCIES) return;
    if (typeof value === 'string') {
      addDependency(found, dependencyFromLink(value, name));
      return;
    }
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (remaining <= 0 || found.size >= MAX_DEPENDENCIES) break;
        visit(entry, depth + 1, inMods, null);
      }
      return;
    }

    const label = value.name ?? value.title ?? value.friendlyName;
    const url = value.url ?? value.websiteUrl;
    const platform = typeof value.platform === 'string' ? value.platform.toLowerCase() : '';
    const isCurseForge = platform.includes('curseforge');
    const isMod = inMods || isCurseForge || Boolean(label) || Boolean(curseForgeUrl(url));
    const id = [
      value.ugcId, value.ugc_id, value.curseForgeId, value.curseforge_id,
      ...(isMod ? [value.modId, value.mod_id] : []),
      ...(inMods || isCurseForge ? [value.platformId] : []),
    ].map(modId).find(Boolean);
    if (id) addDependency(found, { ugcId: id, name: label, url });

    for (const key in value) {
      if (remaining <= 0 || found.size >= MAX_DEPENDENCIES) break;
      if (!Object.hasOwn(value, key)) continue;
      const entry = value[key];
      visit(
        entry,
        depth + 1,
        inMods || (Array.isArray(entry) && MOD_ARRAYS.has(key.toLowerCase())),
        label,
      );
    }
  }

  visit(payload, 0, false, null);
  return [...found.values()];
}

export function mergeDependencySnapshot(prev, incoming) {
  const { canvasId, canvasUrl = null, title = '', dependencies = [] } = incoming;
  const sameCanvas = Boolean(canvasId && canvasId === prev?.canvasId);
  const found = new Map();
  if (sameCanvas) {
    for (const dependency of prev.dependencies) addDependency(found, dependency);
  }
  if (canvasId) {
    for (const dependency of dependencies) addDependency(found, dependency);
  }
  return {
    canvasId: canvasId || null,
    canvasUrl: canvasId ? canvasUrl : null,
    title: canvasId ? title || (sameCanvas ? prev.title : '') : '',
    dependencies: [...found.values()],
  };
}

function installSniffer(token) {
  const key = Symbol.for('zoikit.canvas.sniffer');
  if (window[key]) {
    window[key]();
    return;
  }

  const maxJsonBytes = 1024 * 1024;
  const documentCanvasId = extractCanvasId(location.href);
  const send = (pageUrl, dependencies) => {
    if (!dependencies.length || pageUrl !== location.href) return;
    window.postMessage({ __zoikitSniff: token, pageUrl, dependencies }, location.origin);
  };
  const inspect = (pageUrl, raw) => {
    if (typeof raw !== 'string' || raw.length > maxJsonBytes || pageUrl !== location.href) return;
    try {
      send(pageUrl, extractDependenciesFromPayload(JSON.parse(raw)));
    } catch {}
  };
  const allowedResponse = (url) => {
    const parsed = httpUrl(url);
    return parsed && (parsed.origin === location.origin || isInzoiUrl(url));
  };
  const isJson = (contentType) => /(?:\/|\+)json\b/i.test(contentType || '');

  async function inspectFetch(pageUrl, response) {
    if (pageUrl !== location.href || !allowedResponse(response.url)
      || !isJson(response.headers.get('content-type'))
      || Number(response.headers.get('content-length')) > maxJsonBytes || !response.body) return;
    const reader = response.clone().body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let raw = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxJsonBytes || pageUrl !== location.href) {
          void reader.cancel().catch(() => {});
          return;
        }
        raw += decoder.decode(value, { stream: true });
      }
      inspect(pageUrl, raw + decoder.decode());
    } finally {
      reader.releaseLock();
    }
  }

  const fetchOriginal = window.fetch;
  window.fetch = function (...args) {
    const pageUrl = location.href;
    const promise = Reflect.apply(fetchOriginal, this, args);
    if (extractCanvasId(pageUrl)) {
      void promise.then((response) => inspectFetch(pageUrl, response)).catch(() => {});
    }
    return promise;
  };

  const sendOriginal = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    const pageUrl = location.href;
    const inspectResponse = () => {
      try {
        if (pageUrl !== location.href || !allowedResponse(this.responseURL)
          || !isJson(this.getResponseHeader('content-type'))) return;
        if (this.responseType === 'json') {
          send(pageUrl, extractDependenciesFromPayload(this.response));
        } else if (!this.responseType || this.responseType === 'text') {
          inspect(pageUrl, this.responseText);
        }
      } catch {}
    };
    if (extractCanvasId(pageUrl)) this.addEventListener('loadend', inspectResponse, { once: true });
    try {
      return Reflect.apply(sendOriginal, this, args);
    } catch (error) {
      this.removeEventListener('loadend', inspectResponse);
      throw error;
    }
  };

  let scannedNextData = false;
  let timer;
  let pendingUrl;
  const readPage = () => {
    const pageUrl = location.href;
    if (timer !== undefined) {
      if (pageUrl === pendingUrl) return;
      clearTimeout(timer);
    }
    pendingUrl = pageUrl;
    timer = setTimeout(() => {
      timer = undefined;
      if (pageUrl !== location.href) return;
      const canvasId = extractCanvasId(pageUrl);
      if (!canvasId) return;
      const nextData = document.getElementById('__NEXT_DATA__');
      if (!scannedNextData && canvasId === documentCanvasId && nextData?.textContent) {
        scannedNextData = true;
        inspect(pageUrl, nextData.textContent);
      }
      const links = [];
      for (const link of document.querySelectorAll('a[href*="curseforge.com" i]')) {
        if (links.length >= 1000) break;
        links.push({ href: link.href, text: link.textContent });
      }
      send(pageUrl, extractDependenciesFromLinks(links));
    }, 150);
  };
  window[key] = readPage;
  const observer = new MutationObserver(readPage);
  observer.observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] });
  readPage();
}

export function buildMainWorldSnifferScript(token) {
  const helpers = [
    httpUrl, isInzoiUrl, extractCanvasId, modId, curseForgeUrl, dependencyFromLink, shortText,
    addDependency, extractDependenciesFromLinks, extractDependenciesFromPayload,
  ];
  return '(() => {\n'
    + 'const MAX_DEPENDENCIES = ' + MAX_DEPENDENCIES + ';\n'
    + 'const MOD_ARRAYS = new Set(' + JSON.stringify([...MOD_ARRAYS]) + ');\n'
    + helpers.map((fn) => fn.toString()).join('\n') + '\n'
    + '(' + installSniffer.toString() + ')(' + JSON.stringify(token) + ');\n'
    + '})()';
}

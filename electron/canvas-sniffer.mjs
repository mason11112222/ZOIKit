export const CANVAS_DEPS_CHANNEL = 'zoikit:canvas:dependencies';
export const CANVAS_SNIFF_RAW_CHANNEL = 'zoikit:canvas:sniff-raw';
export const CANVAS_SNIFF_SCRIPT_CHANNEL = 'zoikit:canvas:get-sniffer-script';

const MAX_DEPENDENCIES = 256;
const MOD_ARRAYS = new Set([
  'mods', 'usedmods', 'dependencies', 'modlist', 'resourcemods', 'modinfo',
  'usedmodlist', 'requiredmods', 'ugclist', 'ugcmods', 'cfmods',
]);
const CANVAS_ID_PATTERN = /^gal-[a-z0-9][a-z0-9_-]{0,127}$/i;
const CANVAS_ID_TOKEN = /\bgal-[a-z0-9][a-z0-9_-]{0,127}\b/gi;

function ownCanvasIds(obj) {
  const ids = new Set();
  for (const key in obj) {
    if (!Object.hasOwn(obj, key)) continue;
    const val = obj[key];
    if (typeof val !== 'string' || val.length > 2048) continue;
    if (CANVAS_ID_PATTERN.test(val)) {
      ids.add(val.toLowerCase());
    } else if (val.includes('gal-') || val.includes('GAL-')) {
      for (const [token] of val.matchAll(CANVAS_ID_TOKEN)) {
        ids.add(token.toLowerCase());
      }
    }
  }
  return ids;
}

function isForeignCanvasObject(obj, targetCanvasId) {
  if (!targetCanvasId) return false;
  const ids = ownCanvasIds(obj);
  return ids.size > 0 && !ids.has(targetCanvasId);
}

function httpUrl(value, protocols = /^https?:$/) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    return protocols.test(url.protocol) && !url.username && !url.password ? url : null;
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
  return url.pathname.match(/^\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,4})?\/)?(?:creation|canvas)\/(gal-[a-z0-9][a-z0-9_-]{0,127})\/?$/i)?.[1] ?? null;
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
  const path = url.pathname.match(/^\/inzoi\/([a-z0-9_-]+)\/([a-z0-9][a-z0-9_-]{0,255})\/?$/i);
  const slug = path && !path.slice(1).some((segment) => /^(search|files)$/i.test(segment)) ? path[2] : null;
  if (!id && !slug) return null;
  return { ugcId: id, ...(slug && { slug }), name, url: url.href };
}

function shortText(value) {
  return typeof value === 'string' ? value.slice(0, 256).trim() || null : null;
}

function addDependency(found, dependency) {
  if (!dependency) return;
  const link = dependencyFromLink(dependency.url);
  const ugcId = modId(dependency.ugcId) ?? link?.ugcId ?? null;
  const slug = typeof dependency.slug === 'string' && /^[a-z0-9][a-z0-9_-]{0,255}$/i.test(dependency.slug)
    ? dependency.slug.toLowerCase() : link?.slug?.toLowerCase();
  if (!ugcId && !slug) return;
  const slugKey = 'slug:' + slug;
  const idKey = ugcId ? 'id:' + ugcId : [...found.keys()].find((key) =>
    key.startsWith('id:') && found.get(key).slug === slug);
  const byId = found.get(idKey);
  const bySlug = found.get(slugKey);
  if (!byId && !bySlug && found.size >= MAX_DEPENDENCIES) return;
  if (idKey) found.delete(slugKey);
  const mergedSlug = slug ?? byId?.slug;
  found.set(idKey ?? slugKey, {
    ugcId: ugcId ?? byId?.ugcId ?? null,
    ...(mergedSlug && { slug: mergedSlug }),
    name: byId?.name ?? bySlug?.name ?? shortText(dependency.name),
    url: byId?.url ?? bySlug?.url ?? curseForgeUrl(dependency.url)?.href ?? null,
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

export function extractDependenciesFromText(text) {
  if (typeof text !== 'string') return [];
  const found = new Map();
  const urls = /(?:https?:\/\/(?:www\.)?curseforge\.com\/(?:projects\/\d+|inzoi\/[a-z0-9_-]+\/[a-z0-9_-]+)|(?:^|(?<=[\s"'(\[]))\/projects\/\d+)[^\s"'<>\\)\]},]*/gi;
  for (const [link] of text.matchAll(urls)) {
    addDependency(found, dependencyFromLink(
      link.startsWith('/') ? 'https://www.curseforge.com' + link : link,
      null,
    ));
    if (found.size >= MAX_DEPENDENCIES) break;
  }
  return [...found.values()];
}

export function extractDependenciesFromPayload(
  payload,
  { maxDepth = 16, maxNodes = 10000, canvasId = null } = {},
) {
  const found = new Map();
  const seen = new WeakSet();
  let remaining = Math.min(maxNodes, 10000);
  const targetCanvasId = typeof canvasId === 'string' && CANVAS_ID_PATTERN.test(canvasId)
    ? canvasId.toLowerCase()
    : null;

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
    if (isForeignCanvasObject(value, targetCanvasId)) return;

    const label = value.name ?? value.Name ?? value.title ?? value.Title ?? value.friendlyName ?? value.FriendlyName;
    const url = value.url ?? value.Url ?? value.websiteUrl ?? value.WebsiteUrl;
    const platformValue = value.platform ?? value.Platform;
    const platform = typeof platformValue === 'string' ? platformValue.toLowerCase() : '';
    const isCurseForge = platform.includes('curseforge');
    const cfUrl = curseForgeUrl(url);
    const isMod = inMods || isCurseForge || Boolean(label) || Boolean(cfUrl);
    const id = [
      value.ugcId, value.UgcId, value.ugc_id, value.curseForgeId, value.CurseForgeId, value.curseforge_id,
      ...(isMod ? [value.modId, value.ModId, value.mod_id] : []),
      ...(inMods || isCurseForge ? [value.platformId, value.PlatformId] : []),
    ].map(modId).find(Boolean);
    if (id || isCurseForge) {
      addDependency(found, {
        ugcId: id,
        slug: value.slug ?? value.Slug,
        name: label,
        url,
      });
    }

    for (const key in value) {
      if (remaining <= 0 || found.size >= MAX_DEPENDENCIES) break;
      if (!Object.hasOwn(value, key)) continue;
      const entry = value[key];
      visit(
        entry,
        depth + 1,
        inMods || MOD_ARRAYS.has(key.toLowerCase()),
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

export function allowedResponse(url, origin) {
  const parsed = httpUrl(url, /^(?:https?|wss?):$/);
  if (!parsed) return false;
  const trustedSubdomain = /\.(?:playinzoi|krafton)\.com$/.test(parsed.hostname);
  if (/^wss?:$/.test(parsed.protocol)) return trustedSubdomain;
  return parsed.origin === origin || parsed.hostname === 'playinzoi.com' || trustedSubdomain;
}

function installSniffer(token) {
  const key = Symbol.for('zoikit.canvas.sniffer');
  if (window[key]) {
    window[key]();
    return;
  }

  const maxJsonBytes = 1024 * 1024;
  const maxCachedCreations = 32;
  const cacheByCanvasId = new Map();
  const documentCanvasId = extractCanvasId(location.href);
  const rememberForCanvas = (canvasId, dependencies) => {
    if (!canvasId || !dependencies.length) return;
    const idKey = canvasId.toLowerCase();
    const merged = new Map();
    for (const dep of cacheByCanvasId.get(idKey) || []) addDependency(merged, dep);
    for (const dep of dependencies) addDependency(merged, dep);
    cacheByCanvasId.delete(idKey);
    cacheByCanvasId.set(idKey, [...merged.values()]);
    if (cacheByCanvasId.size > maxCachedCreations) {
      cacheByCanvasId.delete(cacheByCanvasId.keys().next().value);
    }
  };
  const send = (pageUrl, dependencies) => {
    const currentId = extractCanvasId(pageUrl);
    if (!dependencies.length || pageUrl !== location.href || !currentId) return;
    rememberForCanvas(currentId, dependencies);
    window.postMessage({ __zoikitSniff: token, pageUrl, dependencies }, location.origin);
  };
  const inspect = (pageUrl, raw, socketFrame = false) => {
    if (typeof raw !== 'string' || raw.length > maxJsonBytes) return;
    const liveUrl = location.href;
    const currentCanvasId = extractCanvasId(liveUrl);
    const mentionedSet = new Set();
    for (const [tokenMatch] of raw.matchAll(CANVAS_ID_TOKEN)) {
      mentionedSet.add(tokenMatch.toLowerCase());
      if (mentionedSet.size >= 32) break;
    }

    let parsed;
    try {
      const start = socketFrame ? raw.search(/[\[{]/) : 0;
      if (start >= 0) parsed = JSON.parse(raw.slice(start));
    } catch {}

    if (parsed !== undefined) {
      if (mentionedSet.size > 0) {
        // Cache each creation mentioned in the payload under its own gal-* ID so
        // pre-navigation responses are ready the instant location.href updates,
        // while recommended creations never leak into the current creation.
        for (const id of mentionedSet) {
          const deps = extractDependenciesFromPayload(parsed, { canvasId: id });
          if (deps.length) rememberForCanvas(id, deps);
        }
        if (currentCanvasId && mentionedSet.has(currentCanvasId.toLowerCase())) {
          const currentDeps = cacheByCanvasId.get(currentCanvasId.toLowerCase()) || [];
          if (currentDeps.length) send(liveUrl, currentDeps);
        }
        return;
      }
      if (currentCanvasId && pageUrl === liveUrl) {
        send(liveUrl, extractDependenciesFromPayload(parsed, { canvasId: currentCanvasId }));
      }
      return;
    }

    if (!currentCanvasId || pageUrl !== liveUrl) return;
    if (mentionedSet.size > 0 && !mentionedSet.has(currentCanvasId.toLowerCase())) return;
    send(liveUrl, extractDependenciesFromText(raw));
  };
  const isInspectable = (contentType, url) =>
    /(?:\/|\+)json\b|^\s*text\/plain\b/i.test(contentType || '') || /\.json\b/i.test(url);

  async function inspectFetch(pageUrl, response) {
    if (!allowedResponse(response.url, location.origin)
      || !isInspectable(response.headers.get('content-type'), response.url)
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
        if (size > maxJsonBytes) {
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
    const promise = Reflect.apply(fetchOriginal, this, args);
    void promise.then((response) => inspectFetch(location.href, response)).catch(() => {});
    return promise;
  };

  const sendOriginal = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    const inspectResponse = () => {
      const pageUrl = location.href;
      try {
        if (!allowedResponse(this.responseURL, location.origin)
          || !isInspectable(this.getResponseHeader('content-type'), this.responseURL)) return;
        if (this.responseType === 'json') {
          if (extractCanvasId(pageUrl)) {
            send(pageUrl, extractDependenciesFromPayload(this.response, { canvasId: extractCanvasId(pageUrl) }));
          }
        } else if (!this.responseType || this.responseType === 'text') {
          inspect(pageUrl, this.responseText);
        }
      } catch {}
    };
    this.addEventListener('loadend', inspectResponse, { once: true });
    try {
      return Reflect.apply(sendOriginal, this, args);
    } catch (error) {
      this.removeEventListener('loadend', inspectResponse);
      throw error;
    }
  };

  async function inspectSocketMessage(pageUrl, data) {
    if (typeof data === 'string') {
      inspect(pageUrl, data, true);
      return;
    }
    if (data instanceof Blob) {
      if (data.size > maxJsonBytes) return;
      data = await data.arrayBuffer();
    }
    if ((data instanceof ArrayBuffer || ArrayBuffer.isView(data)) && data.byteLength <= maxJsonBytes) {
      inspect(pageUrl, new TextDecoder().decode(data), true);
    }
  }

  if (typeof window.WebSocket === 'function') {
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(target, args, newTarget) {
        const socket = Reflect.construct(target, args, newTarget);
        if (allowedResponse(socket.url, location.origin)) {
          socket.addEventListener('message', (event) => {
            void inspectSocketMessage(location.href, event.data).catch(() => {});
          });
        }
        return socket;
      },
    });
  }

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
      const cached = cacheByCanvasId.get(canvasId.toLowerCase());
      if (cached?.length) send(pageUrl, cached);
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
  const observeBody = () => {
    const observer = new MutationObserver(() => {
      if (extractCanvasId(location.href)) readPage();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['href'] });
    readPage();
  };
  if (document.body) observeBody();
  else document.addEventListener('DOMContentLoaded', observeBody, { once: true });
  readPage();
}

export function buildMainWorldSnifferScript(token) {
  const helpers = [
    ownCanvasIds, isForeignCanvasObject,
    httpUrl, extractCanvasId, modId, curseForgeUrl, dependencyFromLink, shortText,
    addDependency, extractDependenciesFromLinks, extractDependenciesFromText, extractDependenciesFromPayload,
    allowedResponse,
  ];
  return '(() => {\n'
    + 'const MAX_DEPENDENCIES = ' + MAX_DEPENDENCIES + ';\n'
    + 'const MOD_ARRAYS = new Set(' + JSON.stringify([...MOD_ARRAYS]) + ');\n'
    + 'const CANVAS_ID_PATTERN = ' + CANVAS_ID_PATTERN.toString() + ';\n'
    + 'const CANVAS_ID_TOKEN = ' + CANVAS_ID_TOKEN.toString() + ';\n'
    + helpers.map((fn) => fn.toString()).join('\n') + '\n'
    + '(' + installSniffer.toString() + ')(' + JSON.stringify(token) + ');\n'
    + '})()';
}

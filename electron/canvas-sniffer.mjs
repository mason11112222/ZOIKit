export const CANVAS_DEPS_CHANNEL = 'zoikit:canvas:dependencies';
export const CANVAS_SNIFF_RAW_CHANNEL = 'zoikit:canvas:sniff-raw';
export const CANVAS_SNIFF_SCRIPT_CHANNEL = 'zoikit:canvas:get-sniffer-script';
export const CANVAS_LOGS_CHANNEL = 'zoikit:canvas:get-logs';

const MAX_DEPENDENCIES = 256;
const MOD_ARRAYS = new Set([
  'mods', 'usedmods', 'dependencies', 'modlist', 'resourcemods', 'modinfo', 'modinfos',
  'usedmodlist', 'requiredmods', 'ugclist', 'ugcmods', 'cfmods',
]);
const CANVAS_ID_PATTERN = /^gal-[a-z0-9][a-z0-9_-]{0,127}$/i;
const CANVAS_ID_TOKEN = /\bgal-[a-z0-9][a-z0-9_-]{0,127}\b/gi;

function ownCanvasIds(obj) {
  const ids = new Set();
  for (const key in obj) {
    if (!Object.hasOwn(obj, key)) continue;
    if (/^(?:refer(?:er|rer|ence)|source|parent|related|recommend|previous|origin|list)/i.test(key)) continue;
    const val = obj[key];
    if (typeof val !== 'string' || val.length > 2048) continue;
    if (/(?:id|no|number|key)$/i.test(key) && CANVAS_ID_PATTERN.test(val)) {
      ids.add(val.toLowerCase());
    } else if (/^(?:href|url|thumbnailUrl|creationUrl|canvasUrl)$/i.test(key)) {
      const path = httpUrl(val)?.pathname ?? (val.startsWith('/') ? val.split(/[?#]/, 1)[0] : '');
      if (curseForgeUrl(val)) continue;
      for (const [token] of path.matchAll(CANVAS_ID_TOKEN)) {
        ids.add(token.toLowerCase());
      }
    }
  }
  return ids;
}

function payloadCanvasIds(payload) {
  const ids = new Set();
  let remaining = 10000;
  function visit(value, depth) {
    if (remaining-- <= 0 || depth > 16 || !value || typeof value !== 'object') return;
    if (!Array.isArray(value)) {
      for (const id of ownCanvasIds(value)) {
        ids.add(id);
        if (ids.size >= 32) return;
      }
    }
    for (const key in value) {
      if (remaining <= 0 || ids.size >= 32) break;
      if (Object.hasOwn(value, key)) visit(value[key], depth + 1);
    }
  }
  visit(payload, 0);
  return ids;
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
  return url.pathname.match(/^\/(?:[a-z]{2,3}(?:-[a-z0-9]{2,4})?\/)?(?:creation|canvas)\/(gal-[a-z0-9][a-z0-9_-]{0,127})\/?$/i)?.[1]?.toLowerCase() ?? null;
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

export function extractDependenciesFromPayload(payload, options) {
  return extractDependencySnapshotFromPayload(payload, options).dependencies;
}

export function extractDependencySnapshotFromPayload(
  payload,
  { maxDepth = 16, maxNodes = 10000, canvasId = null, requireOwner = false } = {},
) {
  const found = new Map();
  const seen = new WeakSet();
  let remaining = Math.min(maxNodes, 10000);
  let unavailableCount = 0;
  let authorName = '';
  const targetCanvasId = typeof canvasId === 'string' && CANVAS_ID_PATTERN.test(canvasId)
    ? canvasId.toLowerCase()
    : null;

  function visit(value, depth, inMods, name, belongs, modEntries = null, inRecommendations = false) {
    if (remaining-- <= 0 || depth > Math.min(maxDepth, 32)) return;
    if (typeof value === 'string') {
      if (belongs) addDependency(found, dependencyFromLink(value, name));
      return;
    }
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      const count = { value: 0 };
      for (const entry of value) {
        if (remaining <= 0) break;
        visit(entry, depth + 1, inMods, null, belongs, modEntries ? count : null, inRecommendations);
      }
      unavailableCount = Math.max(unavailableCount, count.value);
      return;
    }
    if (targetCanvasId) {
      const owners = ownCanvasIds(value);
      if (owners.size) {
        belongs = owners.size === 1 && owners.has(targetCanvasId);
        if (belongs && !inMods && !inRecommendations && !authorName) {
          authorName = [
            value.authorName, value.creatorName, value.nickname, value.userName,
            value.author?.nickname, value.author?.name, value.creator?.nickname, value.creator?.name,
          ].map(sanitizeAuthorName).find(Boolean) ?? '';
        }
      }
    }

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
    const slug = value.slug ?? value.Slug;
    if (belongs && modEntries) {
      const flags = Object.entries(value).filter(([key]) =>
        /^(?:is)?(?:deleted|restricted|available)$|^(?:status|state)$/i.test(key));
      const unavailable = flags.some(([key, flag]) =>
        (/available$/i.test(key) && flag === false)
        || (/(?:deleted|restricted)$/i.test(key) && flag === true)
        || (/^(?:status|state)$/i.test(key) && typeof flag === 'string'
          && /deleted|removed|restricted|unavailable|private|hidden/i.test(flag)));
      const identified = id || dependencyFromLink(url) || shortText(label)
        || (typeof slug === 'string' && /^[a-z0-9][a-z0-9_-]{0,255}$/i.test(slug));
      if (unavailable || !identified) {
        modEntries.value += 1;
        return;
      }
    }
    if (belongs && (id || isCurseForge)) {
      addDependency(found, {
        ugcId: id,
        slug: value.slug ?? value.Slug,
        name: label,
        url,
      });
    }

    for (const key in value) {
      if (remaining <= 0) break;
      if (!Object.hasOwn(value, key)) continue;
      const entry = value[key];
      const recommended = /^(?:recommend(?:ed|ations?)|related|suggested)(?:creations|items|works|list)?$/i.test(key);
      visit(
        entry,
        depth + 1,
        inMods || MOD_ARRAYS.has(key.toLowerCase()),
        label,
        belongs && !recommended,
        Array.isArray(entry) && MOD_ARRAYS.has(key.toLowerCase()),
        inRecommendations || /^(?:recommend|related|suggested)/i.test(key),
      );
    }
  }

  visit(payload, 0, false, null, !requireOwner);
  return { dependencies: [...found.values()], unavailableCount, authorName };
}

function sanitizeAuthorName(value) {
  return typeof value === 'string'
    ? Array.from(value.replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim()).slice(0, 80).join('').trim()
    : '';
}

function sanitizeUnavailableCount(count) {
  return Number.isSafeInteger(count) && count > 0 ? Math.min(count, 10000) : 0;
}

export function mergeDependencySnapshot(prev, incoming) {
  const { canvasId, canvasUrl = null, title = '', dependencies = [], unavailableCount = 0, authorName } = incoming;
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
    authorName: canvasId ? sanitizeAuthorName(authorName) || (sameCanvas ? prev.authorName ?? '' : '') : '',
    dependencies: [...found.values()],
    unavailableCount: canvasId ? Math.max(
      sameCanvas ? sanitizeUnavailableCount(prev.unavailableCount) : 0,
      sanitizeUnavailableCount(unavailableCount),
    ) : 0,
  };
}

export function matchesCanvasSniff(currentUrl, pageUrl) {
  const id = extractCanvasId(currentUrl);
  return Boolean(id && id === extractCanvasId(pageUrl));
}

export function allowedResponse(url, origin) {
  const parsed = httpUrl(url, /^(?:https?|wss?):$/);
  if (!parsed) return false;
  const trustedSubdomain = /\.(?:playinzoi|krafton)\.com$/.test(parsed.hostname);
  if (/^wss?:$/.test(parsed.protocol)) return trustedSubdomain;
  return parsed.origin === origin || parsed.hostname === 'playinzoi.com' || trustedSubdomain;
}

function readUnavailableNotices(canvasId) {
  const notices = new Map();
  if (!canvasId || !document.body?.querySelectorAll) return notices;
  const pattern = /该\s*CurseForge\s*模组已被删除或访问受限|模组已被删除|已被删除或访问受限|mod has been deleted or (?:access )?restricted|deleted or restricted|삭제되었거나\s*접근이\s*제한/i;
  const candidates = document.body.querySelectorAll('*:not(script):not(style)');
  const countedAncestors = new Set();
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const element = candidates[i];
    if (countedAncestors.has(element) || !pattern.test(element.textContent ?? '')
        || !element.getClientRects().length
        || window.getComputedStyle(element).visibility !== 'visible') continue;
    const text = element.innerText?.trim();
    if (!text || !pattern.test(text)) continue;
    if (Array.from(element.querySelectorAll('a[href*="/creation/"]')).some((link) => {
      const owner = extractCanvasId(link.href);
      return owner && owner !== canvasId;
    })) continue;
    let foreignOwner = false;
    for (let parent = element; parent && parent !== document.body; parent = parent.parentElement) {
      const owner = parent.dataset?.canvasId ?? parent.dataset?.creationId ?? extractCanvasId(parent.href);
      if (owner && owner.toLowerCase() !== canvasId) foreignOwner = true;
    }
    // A rejected child must also prevent its enclosing containers from reporting the same notice.
    for (let parent = element.parentElement; parent; parent = parent.parentElement) countedAncestors.add(parent);
    if (!foreignOwner) notices.set(element, text);
  }
  return notices;
}

function readAuthorBadge(canvasId, documentCanvasId) {
  const selectors = '[data-author-name], [data-creator-name], [data-testid="creation-author"], [rel="author"]';
  for (const badge of document.body?.querySelectorAll?.(selectors) ?? []) {
    if (!badge.getClientRects().length) continue;
    const owner = badge.closest?.('[data-canvas-id], [data-creation-id], a[href*="/creation/"]');
    const id = owner?.dataset.canvasId ?? owner?.dataset.creationId ?? extractCanvasId(owner?.href);
    if (id ? id.toLowerCase() !== canvasId : canvasId !== documentCanvasId) continue;
    if (badge.closest?.('[data-testid*="recommend" i], [data-testid*="related" i], [aria-label*="recommend" i]')) continue;
    const authorName = sanitizeAuthorName(badge.dataset?.authorName || badge.dataset?.creatorName || badge.textContent);
    if (authorName) return authorName;
  }
  return '';
}

function installSniffer(token) {
  const key = Symbol.for('zoikit.canvas.sniffer');
  if (window[key]) {
    window[key]();
    return;
  }

  const maxJsonBytes = 1024 * 1024;
  const maxCachedCreations = 32;
  const maxTrackedRpc = 200;
  const cacheByCanvasId = new Map();
  const wsRpcOwners = new Map();
  const documentCanvasId = extractCanvasId(location.href);
  const trackWsRequest = (raw) => {
    if (typeof raw !== 'string' || raw.length > maxJsonBytes) return;
    let parsed;
    try {
      const start = raw.search(/[\[{]/);
      if (start >= 0) parsed = JSON.parse(raw.slice(start));
    } catch {
      return;
    }
    const items = Array.isArray(parsed) ? parsed : [parsed];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const rpcId = item.id;
      if (typeof rpcId !== 'string' && typeof rpcId !== 'number') continue;
      const rpcKey = String(rpcId);
      const reqOwners = payloadCanvasIds(item);
      const owner = reqOwners.size === 1 ? [...reqOwners][0] : null;
      const method = typeof item.method === 'string' ? item.method.slice(0, 64) : undefined;
      wsRpcOwners.delete(rpcKey);
      wsRpcOwners.set(rpcKey, { owner, ownersCount: reqOwners.size, method });
      if (wsRpcOwners.size > maxTrackedRpc) {
        wsRpcOwners.delete(wsRpcOwners.keys().next().value);
      }
    }
  };
  let lastSent;
  const lastDiagnostic = new Map();
  const report = (event, source, rawCount, acceptedCount, droppedReason, keys) => {
    const pageUrl = location.href;
    const id = extractCanvasId(pageUrl);
    if (!id && event !== 'route-change') return;
    const now = Date.now();
    const previous = lastDiagnostic.get(event);
    if (event !== 'route-change' && previous?.id === id && now - previous.time < 250) return;
    lastDiagnostic.set(event, { id, time: now });
    window.postMessage({
      __zoikitSniff: token, pageUrl,
      diagnostic: { event, source, rawCount, acceptedCount, droppedReason, keys },
    }, location.origin);
  };
  const rememberForCanvas = (canvasId, snapshot) => {
    if (!canvasId || (!snapshot.dependencies.length && !snapshot.unavailableCount && !snapshot.authorName)) return;
    const idKey = canvasId.toLowerCase();
    const merged = mergeDependencySnapshot(cacheByCanvasId.get(idKey), { ...snapshot, canvasId: idKey });
    cacheByCanvasId.delete(idKey);
    cacheByCanvasId.set(idKey, merged);
    if (cacheByCanvasId.size > maxCachedCreations) {
      cacheByCanvasId.delete(cacheByCanvasId.keys().next().value);
    }
  };
  const send = (pageUrl, incoming, replay = false) => {
    const currentId = extractCanvasId(pageUrl);
    if (pageUrl !== location.href || !currentId) return;
    rememberForCanvas(currentId, incoming);
    const snapshot = cacheByCanvasId.get(currentId);
    if (!snapshot) return;
    const serialized = JSON.stringify(snapshot);
    if (!replay && lastSent?.id === currentId && lastSent.serialized === serialized) return;
    lastSent = { id: currentId, serialized };
    window.postMessage({
      __zoikitSniff: token, pageUrl, dependencies: snapshot.dependencies,
      unavailableCount: snapshot.unavailableCount, authorName: snapshot.authorName,
    }, location.origin);
  };
  const inspectPayload = (pageUrl, parsed, source, responseUrl) => {
    const liveUrl = location.href;
    const currentId = extractCanvasId(liveUrl);
    const owners = payloadCanvasIds(parsed);
    let snapshot = { dependencies: [], unavailableCount: 0 };
    let droppedReason;
    if (owners.size) {
      // Only explicitly owned subtrees may populate a prefetched creation's cache.
      for (const id of owners) {
        const deps = extractDependencySnapshotFromPayload(parsed, { canvasId: id, requireOwner: true });
        rememberForCanvas(id, deps);
        if (id === currentId) snapshot = deps;
      }
    } else {
      // Check if this is a JSON-RPC WebSocket response whose request carried a specific gal-* owner.
      const rpcId = source === 'ws' && parsed && !Array.isArray(parsed) && typeof parsed === 'object'
        ? parsed.id
        : undefined;
      const hasRpcId = typeof rpcId === 'string' || typeof rpcId === 'number';
      if (hasRpcId) {
        const rpcKey = String(rpcId);
        const tracked = wsRpcOwners.get(rpcKey);
        if (tracked) {
          wsRpcOwners.delete(rpcKey);
          if (tracked.owner) {
            const deps = extractDependencySnapshotFromPayload(parsed);
            rememberForCanvas(tracked.owner, deps);
            if (tracked.owner === currentId) {
              snapshot = deps;
            } else if (deps.dependencies.length || deps.unavailableCount) {
              droppedReason = 'ws-rpc-foreign-owner';
            }
          } else {
            droppedReason = 'ws-rpc-unowned';
          }
        } else if (currentId && !cacheByCanvasId.get(currentId)?.dependencies.length
          && !cacheByCanvasId.get(currentId)?.unavailableCount && matchesCanvasSniff(liveUrl, pageUrl)) {
          snapshot = extractDependencySnapshotFromPayload(parsed);
        } else {
          droppedReason = 'ws-rpc-untracked';
        }
      } else {
        // A detail endpoint can identify an otherwise anonymous prefetched response.
        const target = httpUrl(responseUrl);
        const ids = new Set([
          ...(target?.pathname.split('/') ?? []),
          ...['canvasId', 'creationId', 'galleryId'].map((key) => target?.searchParams.get(key)),
        ].filter((value) => typeof value === 'string' && CANVAS_ID_PATTERN.test(value))
          .map((value) => value.toLowerCase()));
        if (ids.size === 1) {
          const [id] = ids;
          const deps = extractDependencySnapshotFromPayload(parsed);
          rememberForCanvas(id, deps);
          if (id === currentId) snapshot = deps;
        } else if (!ids.size && matchesCanvasSniff(liveUrl, pageUrl)) {
          snapshot = extractDependencySnapshotFromPayload(parsed);
        }
      }
    }
    send(liveUrl, snapshot);
    const { dependencies, unavailableCount, authorName } = snapshot;
    const top = Array.isArray(parsed) ? parsed.find((entry) => entry && typeof entry === 'object') : parsed;
    const keys = !dependencies.length && top && typeof top === 'object' ? Object.keys(top) : [];
    report(source === 'ws' ? 'ws-frame' : source + '-response', source, owners.size,
      dependencies.length, (dependencies.length || unavailableCount || authorName) ? undefined : (droppedReason || 'no-current-dependencies'), keys.slice(0, 16));
  };
  const inspect = (pageUrl, raw, source, responseUrl) => {
    if (typeof raw !== 'string' || raw.length > maxJsonBytes) return;
    const liveUrl = location.href;
    let parsed;
    try {
      const start = source === 'ws' ? raw.search(/[\[{]/) : 0;
      if (start >= 0) parsed = JSON.parse(raw.slice(start));
    } catch {}

    if (parsed !== undefined) {
      inspectPayload(pageUrl, parsed, source, responseUrl);
      return;
    }

    const mentionedSet = new Set();
    for (const [tokenMatch] of raw.matchAll(CANVAS_ID_TOKEN)) {
      mentionedSet.add(tokenMatch.toLowerCase());
      if (mentionedSet.size > 1) break;
    }
    const currentId = extractCanvasId(liveUrl);
    const dependencies = matchesCanvasSniff(liveUrl, pageUrl)
      && (!mentionedSet.size || (mentionedSet.size === 1 && mentionedSet.has(currentId)))
      ? extractDependenciesFromText(raw) : [];
    send(liveUrl, { dependencies });
    report(source === 'ws' ? 'ws-frame' : source + '-response', source, mentionedSet.size,
      dependencies.length, dependencies.length ? undefined : 'unmatched-text');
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
      inspect(pageUrl, raw + decoder.decode(), 'fetch', response.url);
    } finally {
      reader.releaseLock();
    }
  }

  const fetchOriginal = window.fetch;
  window.fetch = function (...args) {
    const pageUrl = location.href;
    const promise = Reflect.apply(fetchOriginal, this, args);
    void promise.then((response) => inspectFetch(pageUrl, response)).catch(() => {});
    return promise;
  };

  const sendOriginal = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    const pageUrl = location.href;
    const inspectResponse = () => {
      try {
        if (!allowedResponse(this.responseURL, location.origin)
          || !isInspectable(this.getResponseHeader('content-type'), this.responseURL)) return;
        if (this.responseType === 'json') {
          const raw = JSON.stringify(this.response);
          inspect(pageUrl, raw, 'xhr', this.responseURL);
        } else if (!this.responseType || this.responseType === 'text') {
          inspect(pageUrl, this.responseText, 'xhr', this.responseURL);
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
      inspect(pageUrl, data, 'ws');
      return;
    }
    if (data instanceof Blob) {
      if (data.size > maxJsonBytes) return;
      data = await data.arrayBuffer();
    }
    if ((data instanceof ArrayBuffer || ArrayBuffer.isView(data)) && data.byteLength <= maxJsonBytes) {
      inspect(pageUrl, new TextDecoder().decode(data), 'ws');
    }
  }

  if (typeof window.WebSocket === 'function') {
    const wsSendOriginal = window.WebSocket.prototype?.send;
    if (typeof wsSendOriginal === 'function') {
      window.WebSocket.prototype.send = function (data, ...rest) {
        try {
          if (allowedResponse(this.url, location.origin)) {
            if (typeof data === 'string') {
              trackWsRequest(data);
            } else if ((data instanceof ArrayBuffer || ArrayBuffer.isView(data)) && data.byteLength <= maxJsonBytes) {
              trackWsRequest(new TextDecoder().decode(data));
            }
          }
        } catch {}
        return Reflect.apply(wsSendOriginal, this, [data, ...rest]);
      };
    }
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
  let activeId = documentCanvasId;
  let observedLinks = new Map();
  const previousLinks = new WeakMap();
  const previousNotices = new WeakMap();
  let observedNotices = new Map();
  const readLinks = () => {
    const links = new Map();
    for (const link of document.querySelectorAll('a[href*="curseforge.com" i]')) {
      if (links.size >= 1000) break;
      links.set(link, link.href);
    }
    return links;
  };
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
        inspect(pageUrl, nextData.textContent, 'dom');
      }
      const links = [];
      observedLinks = readLinks();
      for (const [link, href] of observedLinks) {
        if (previousLinks.get(link) === href) continue;
        // A nested recommendation's link belongs to that card's creation.
        const card = link.closest?.('[data-canvas-id], [data-creation-id], a[href*="/creation/"]');
        const owner = card?.dataset.canvasId ?? card?.dataset.creationId ?? extractCanvasId(card?.href);
        if (owner && owner.toLowerCase() !== canvasId) continue;
        links.push({ href, text: link.textContent });
      }
      const dependencies = extractDependenciesFromLinks(links);
      observedNotices = readUnavailableNotices(canvasId);
      let unavailableCount = 0;
      for (const [notice, text] of observedNotices) {
        if (previousNotices.get(notice) !== text) unavailableCount += 1;
      }
      const authorName = cacheByCanvasId.get(canvasId)?.authorName ? '' : readAuthorBadge(canvasId, documentCanvasId);
      send(pageUrl, { dependencies, unavailableCount, authorName });
      report('dom-scan', 'dom', links.length, dependencies.length);
    }, 150);
  };
  const onRouteChange = (outgoing = observedLinks, outgoingNotices = observedNotices) => {
    const pageUrl = location.href;
    const id = extractCanvasId(pageUrl);
    if (id !== activeId) {
      for (const [link, href] of outgoing) previousLinks.set(link, href);
      for (const [notice, text] of outgoingNotices) previousNotices.set(notice, text);
      activeId = id;
      observedLinks = new Map();
      observedNotices = new Map();
      report('route-change', 'dom');
    }
    const cached = cacheByCanvasId.get(id);
    if (cached) {
      send(pageUrl, cached, true);
      report('cache-hit', 'cache', cached.dependencies.length, cached.dependencies.length);
    }
    readPage();
  };
  window[key] = onRouteChange;
  for (const method of ['pushState', 'replaceState']) {
    const original = window.history?.[method];
    if (typeof original !== 'function') continue;
    window.history[method] = function (...args) {
      const outgoing = readLinks();
      const outgoingNotices = readUnavailableNotices(activeId);
      const result = Reflect.apply(original, this, args);
      if (activeId !== extractCanvasId(location.href)) onRouteChange(outgoing, outgoingNotices);
      return result;
    };
  }
  for (const event of ['popstate', 'hashchange']) {
    window.addEventListener?.(event, () => onRouteChange(), true);
  }
  const observeBody = () => {
    const observer = new MutationObserver(() => {
      if (activeId !== extractCanvasId(location.href)) onRouteChange();
      else if (activeId) readPage();
    });
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true, attributeFilter: ['href', 'hidden', 'class', 'style'] });
    readPage();
  };
  if (document.body) observeBody();
  else document.addEventListener('DOMContentLoaded', observeBody, { once: true });
  readPage();
}

export function buildMainWorldSnifferScript(token) {
  const helpers = [
    ownCanvasIds, payloadCanvasIds,
    httpUrl, extractCanvasId, matchesCanvasSniff, modId, curseForgeUrl, dependencyFromLink, shortText,
    addDependency, extractDependenciesFromLinks, extractDependenciesFromText, extractDependenciesFromPayload,
    sanitizeAuthorName, sanitizeUnavailableCount, mergeDependencySnapshot, extractDependencySnapshotFromPayload,
    readUnavailableNotices, readAuthorBadge, allowedResponse,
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

const sharp = require('sharp');
const {parseManifest} = require('./library.cjs');

const DEFAULT_CATALOG_URL = 'https://codexpet.top/pets.json';
const DEFAULT_PREVIEW_BASE = 'https://codexpet.top/assets/previews/';
const DEFAULT_RAW_BASE = 'https://raw.githubusercontent.com/legeling/awesome-codex-pet/main/pets/';

const MAX_CATALOG_BYTES = 16 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 64 * 1024;
const MAX_SPRITE_BYTES = 32 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024;
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_PREVIEW_CACHE = 64;
const REQUEST_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 30000;

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,120}$/;

function validateSlug(slug) {
  if (typeof slug !== 'string' || !SLUG_RE.test(slug)) {
    throw Object.assign(new Error('Invalid catalog pet identifier.'), {key: 'catalogInvalid'});
  }
  return slug;
}

async function readBoundedResponse(response, maxBytes) {
  if (!response.ok) {
    await response.body?.cancel();
    throw Object.assign(new Error(`Catalog request failed (${response.status}).`), {key: 'catalogNetwork'});
  }
  const declared = Number(response.headers?.get?.('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel();
    throw Object.assign(new Error('The remote file is too large.'), {key: 'catalogInvalid'});
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw Object.assign(new Error('The remote file is too large.'), {key: 'catalogInvalid'});
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function normalizeEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const slug = typeof raw.slug === 'string' ? raw.slug.trim() : '';
  if (!SLUG_RE.test(slug)) return null;
  const name = String(raw.name || raw.displayName || slug).trim().slice(0, 80);
  const displayName = String(raw.displayName || name).trim().slice(0, 80);
  const labels = (source, limit) => Object.fromEntries(
    Object.entries(source || {}).filter(([k, v]) =>
      /^[a-z]{2}(-[a-zA-Z]{2,4})?$/.test(k) && typeof v === 'string' && v.trim()
    ).slice(0, 24).map(([k, v]) => [k, v.trim().slice(0, limit)])
  );
  const localizedNames = {...labels(raw.localized_names, 80), ...labels(raw.localizedNames, 80)};
  const categoryLabel = labels(raw.categoryLabel, 60);
  const category = String(raw.primary_category || 'Others').trim().slice(0, 60) || 'Others';
  const tags = Array.isArray(raw.tags)
    ? raw.tags.filter(t => typeof t === 'string' && t.trim()).map(t => t.trim().slice(0, 40)).slice(0, 20)
    : [];
  const spriteVersionNumber = raw.spriteVersionNumber ?? 1;
  if (![1, 2].includes(spriteVersionNumber)) return null;
  return {
    slug,
    name,
    displayName,
    localizedNames,
    author: String(raw.author || raw.author_handle || '').trim().slice(0, 60),
    category,
    categoryLabel,
    description: String(raw.description || raw.runtimeDescription || '').trim().slice(0, 300),
    license: String(raw.license || '').trim().slice(0, 2048),
    spriteVersionNumber,
    tags,
  };
}

function invalid() {
  return Object.assign(new Error('Invalid catalog data.'), {key: 'catalogInvalid'});
}

class PublicCatalog {
  constructor({fetchImpl = globalThis.fetch} = {}) {
    this.fetch = fetchImpl;
    this.entries = new Map();
    this.previews = new Map();
    this.cacheAt = 0;
    this.controller = new AbortController();
  }

  close() {
    this.controller.abort();
    this.entries.clear();
    this.previews.clear();
    this.cacheAt = 0;
  }

  async request(url, limit, timeout = REQUEST_TIMEOUT_MS) {
    const signal = AbortSignal.any([this.controller.signal, AbortSignal.timeout(timeout)]);
    try {
      signal.throwIfAborted();
      const response = await this.fetch(url, {
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', cache: 'no-store', signal,
      });
      const bytes = await readBoundedResponse(response, limit);
      signal.throwIfAborted();
      return bytes;
    } catch (error) {
      if (error.key) throw error;
      throw Object.assign(new Error('Could not reach the catalogue.'), {key: 'catalogNetwork'});
    }
  }

  async list({force = false} = {}) {
    if (!force && this.cacheAt && Date.now() - this.cacheAt < CACHE_TTL_MS) {
      return [...this.entries.values()];
    }
    const bytes = await this.request(DEFAULT_CATALOG_URL, MAX_CATALOG_BYTES);
    this.controller.signal.throwIfAborted();
    let parsed;
    try { parsed = JSON.parse(bytes.toString('utf8')); } catch { throw invalid(); }
    const list = Array.isArray(parsed) ? parsed : parsed?.pets;
    if (!Array.isArray(list) || list.length > 10000) throw invalid();
    const entries = new Map();
    for (const raw of list) {
      const item = normalizeEntry(raw);
      if (item && !entries.has(item.slug)) entries.set(item.slug, item);
    }
    if (list.length && !entries.size) throw invalid();
    this.entries = entries;
    this.previews.clear();
    this.cacheAt = Date.now();
    return [...entries.values()];
  }

  entry(slug) {
    const item = this.entries.get(validateSlug(slug));
    if (!item) throw invalid();
    return item;
  }

  async fetchPreview(slug) {
    const item = this.entry(slug);
    if (this.previews.has(slug)) return this.previews.get(slug);
    const bytes = await this.request(DEFAULT_PREVIEW_BASE + slug + '/thumbnail.webp', MAX_PREVIEW_BYTES);
    // Decode only a small static raster. Never hand arbitrary response bodies to the renderer.
    const image = sharp(bytes, {limitInputPixels: 1024 * 1024});
    const meta = await image.metadata();
    if (!['webp', 'png'].includes(meta.format) || meta.pages > 1) throw invalid();
    const png = await image.resize(192, 208, {fit:'inside', withoutEnlargement:true}).png().toBuffer();
    if (this.entries.get(slug) !== item) throw invalid();
    if (this.previews.size >= MAX_PREVIEW_CACHE) this.previews.delete(this.previews.keys().next().value);
    this.previews.set(slug, png);
    return png;
  }

  async download(slug) {
    const item = this.entry(slug);
    const base = DEFAULT_RAW_BASE + slug + '/';
    const manifest = parseManifest(await this.request(base + 'pet.json', MAX_MANIFEST_BYTES));
    const parts = manifest.spritesheetPath.split('/');
    if (parts.some(part => !part) || !/\.(png|webp)$/i.test(manifest.spritesheetPath)) throw invalid();
    const path = parts.map(encodeURIComponent).join('/');
    const bytes = await this.request(base + path, MAX_SPRITE_BYTES, DOWNLOAD_TIMEOUT_MS);
    if (this.entries.get(slug) !== item) throw invalid();
    return {manifest, bytes, source: {catalogSlug: slug, author: item.author, license: item.license}};
  }
}

module.exports = {PublicCatalog, validateSlug, normalizeEntry};

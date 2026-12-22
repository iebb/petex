export function localizedValue(map, locale, fallback) {
  if (!map || typeof map !== 'object') return fallback;
  if (map[locale]) return map[locale];
  const lang = String(locale || 'en').toLowerCase();
  if (lang.startsWith('zh') && typeof map.zh === 'string' && map.zh.trim()) return map.zh.trim();
  const short = lang.split('-')[0];
  if (typeof map[short] === 'string' && map[short].trim()) return map[short].trim();
  if (typeof map.en === 'string' && map.en.trim()) return map.en.trim();
  return fallback;
}

export function searchCatalog(items, {query = '', category = '', version = 0, locale = 'en-GB'} = {}) {
  const q = String(query || '').trim().toLocaleLowerCase();
  const terms = q ? q.split(/\s+/).filter(Boolean) : [];
  const cat = String(category || '').trim();
  const ver = Number(version) || 0;
  return items.filter(item => {
    if (cat && item.category !== cat) return false;
    if (ver && item.spriteVersionNumber !== ver) return false;
    if (!terms.length) return true;
    const haystack = [
      item.name,
      item.displayName,
      item.slug,
      item.author,
      item.category,
      localizedValue(item.categoryLabel, locale, ''),
      item.description,
      ...Object.values(item.localizedNames || {}),
      ...(item.tags || []),
    ].join(' ').toLocaleLowerCase();
    return terms.every(term => haystack.includes(term));
  });
}

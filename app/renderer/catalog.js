import '../catalog-locales.js';
import {localizedValue, searchCatalog} from './catalog-search.mjs';

const $ = id => document.getElementById(id);
const PAGE = 24;

export function setupCatalog({api,t,toast,update}) {
  const style = document.createElement('link');
  style.rel = 'stylesheet';
  style.href = 'catalog.css';
  document.head.append(style);
  document.querySelector('.feature-switches').insertAdjacentHTML('beforeend', `
    <div id="catalog-setting" class="setting">
      <label class="toggle-setting">
        <span><span data-i18n="catalogFeature"></span>
          <span class="setting-description" id="catalog-hint" data-i18n="catalogHint"></span>
        </span>
        <input id="feature-catalog" type="checkbox" role="switch" aria-describedby="catalog-hint">
        <span class="switch" aria-hidden="true"></span>
      </label>
      <button type="button" id="browse-here" data-i18n="catalog" hidden></button>
    </div>`);
  $('import-builtins').insertAdjacentHTML('beforebegin',
    '<button type="button" id="open-catalog" class="text-button" data-i18n="catalog" hidden></button>');
  document.body.insertAdjacentHTML('beforeend', `
    <dialog id="catalog-dialog" aria-labelledby="catalog-title">
      <header>
        <div>
          <h2 id="catalog-title" data-i18n="catalogTitle"></h2>
          <p class="muted" data-i18n="catalogProvider"></p>
        </div>
        <button id="catalog-refresh" class="text-button" data-i18n="catalogRefresh"></button>
        <button id="catalog-close" data-i18n="catalogClose"></button>
      </header>
      <div id="catalog-browser">
        <div class="catalog-filters">
          <input id="catalog-search" type="search" maxlength="100" data-i18n-placeholder="catalogSearch" data-i18n-aria="catalogSearch">
          <select id="catalog-category" data-i18n-aria="catalogAllCategories"></select>
          <label><input type="checkbox" id="catalog-v2"><span data-i18n="catalogV2Only"></span></label>
        </div>
        <div id="catalog-scroll">
          <div id="catalog-grid"></div>
          <div id="catalog-status" role="status"></div>
          <button id="catalog-retry" data-i18n="catalogRetry" hidden></button>
          <button id="catalog-clear" data-i18n="catalogClear" hidden></button>
          <button id="catalog-more" data-i18n="catalogMore" hidden></button>
        </div>
        <p id="catalog-meta" class="muted" aria-live="polite"></p>
      </div>
      <section id="catalog-detail" hidden>
        <button class="text-button" id="catalog-back" data-i18n="catalogBack"></button>
        <div class="catalog-intro">
          <div class="catalog-art" id="catalog-portrait"></div>
          <div>
            <h3 id="catalog-name"></h3>
            <p class="muted" id="catalog-credit"></p>
            <button id="catalog-install"></button>
          </div>
        </div>
        <p role="alert" id="catalog-error"></p>
        <p id="catalog-description"></p>
        <h4 data-i18n="catalogLicense"></h4>
        <p class="muted" id="catalog-license"></p>
      </section>
    </dialog>`);

  const dialog = $('catalog-dialog');
  const grid = $('catalog-grid');
  const search = $('catalog-search');
  const category = $('catalog-category');
  const gaze = $('catalog-v2');
  const install = $('catalog-install');
  let state, items = [], matches = [], selected, returnFocus;
  let generation = 0, loading = false, downloading = false;
  const name = item => localizedValue(item.localizedNames, state.locale, item.displayName);
  const group = item => localizedValue(item.categoryLabel, state.locale, item.category);
  const installed = item => state.pets.find(p => p.catalogSlug === item.slug);

  // Keep off-screen results out of the network queue, even after showing more pages.
  const queue = new Set();
  let fetching = 0;
  const observer = new IntersectionObserver(entries => {
    for (const {target,isIntersecting} of entries) {
      if (!isIntersecting || !target.isConnected) queue.delete(target);
      else if (!target.dataset.started) queue.add(target);
    }
    pump();
  }, {root:$('catalog-scroll'),rootMargin:'64px'});

  function pump() {
    while (queue.size && fetching < 4 && dialog.open && !selected) {
      const target = queue.values().next().value;
      queue.delete(target);
      if (!target.isConnected) continue;
      observer.unobserve(target);
      target.dataset.started = 'true';
      fetching++;
      preview(target, target.dataset.slug).finally(() => { fetching--; pump(); });
    }
  }

  async function preview(target, slug) {
    const token = generation;
    try {
      const url = await api.previewCatalogPet(slug);
      if (token !== generation || !target.isConnected || target.dataset.slug !== slug) return;
      const img = document.createElement('img');
      img.alt = '';
      img.src = url;
      target.replaceChildren(img);
    } catch {
      if (token === generation && target.dataset.slug === slug) target.textContent = t('catalogNoPreview');
    }
  }

  function resetGrid() {
    observer.disconnect();
    queue.clear();
    grid.replaceChildren();
    $('catalog-scroll').scrollTop = 0;
    $('catalog-meta').textContent = '';
    for (const key of ['more','retry','clear']) $('catalog-'+key).hidden = true;
  }

  function appendPage() {
    const start = grid.childElementCount;
    const fragment = document.createDocumentFragment();
    for (const item of matches.slice(start,start+PAGE)) {
      const card = document.createElement('button');
      card.className = 'catalog-card';
      card.innerHTML = '<span class="catalog-art"></span><strong></strong><span class="muted"></span>';
      card.title = name(item);
      const art = card.firstChild;
      art.dataset.slug = item.slug;
      card.children[1].textContent = name(item);
      card.lastChild.textContent = installed(item) ? '✓ ' + t('catalogInstalled') : item.author || group(item);
      card.onclick = () => details(item,card);
      fragment.append(card);
      observer.observe(art);
    }
    grid.append(fragment);
    const shown = grid.childElementCount;
    $('catalog-meta').textContent = shown ? t('catalogCount',{shown,total:matches.length}) : '';
    $('catalog-more').hidden = shown >= matches.length;
    if (start) grid.children[start]?.focus();
  }

  function filter() {
    if (loading) return;
    resetGrid();
    matches = searchCatalog(items, {query:search.value, category:category.value, version:gaze.checked?2:0, locale:state.locale});
    $('catalog-status').textContent = matches.length ? '' : t('catalogEmpty');
    $('catalog-clear').hidden = !!matches.length || !(search.value || category.value || gaze.checked);
    appendPage();
  }

  function categories() {
    const previous = category.value;
    const groups = new Map(items.map(p => [p.category, group(p)]));
    category.replaceChildren(new Option(t('catalogAllCategories'),''));
    for (const [value,label] of [...groups].sort((a,b)=>a[1].localeCompare(b[1],state.locale))) {
      category.add(new Option(label,value));
    }
    if (groups.has(previous)) category.value = previous;
  }

  async function load(force) {
    const token = ++generation;
    loading = true;
    resetGrid();
    $('catalog-refresh').disabled = true;
    $('catalog-status').textContent = t('catalogLoading');
    try {
      const results = await api.listCatalog(force);
      if (token !== generation) return;
      items = results;
      categories();
      loading = false;
      filter();
    } catch (error) {
      if (token !== generation) return;
      $('catalog-status').textContent = error.message || t('catalogNetwork');
      $('catalog-retry').hidden = false;
    } finally {
      if (token === generation) $('catalog-refresh').disabled = false;
    }
  }

  function details(item,card) {
    selected = item;
    returnFocus = card;
    $('catalog-browser').hidden = $('catalog-refresh').hidden = true;
    $('catalog-detail').hidden = false;
    $('catalog-detail').scrollTop = 0;
    $('catalog-name').textContent = name(item);
    $('catalog-credit').textContent = [item.author,group(item),item.spriteVersionNumber===2?t('catalogV2Only'):''].filter(Boolean).join(' · ');
    $('catalog-description').textContent = item.description;
    $('catalog-license').textContent = item.license || t('catalogNoLicense');
    $('catalog-error').textContent = '';
    const art = $('catalog-portrait');
    art.dataset.slug = item.slug;
    art.replaceChildren();
    const img = card.querySelector('img');
    if (img) art.append(img.cloneNode());
    else preview(art,item.slug);
    install.disabled = false;
    install.textContent = t(installed(item)?'showPet':'catalogInstall');
    install.setAttribute('aria-label',t(installed(item)?'catalogShowNamed':'catalogGetNamed',{name:name(item)}));
    $('catalog-back').focus();
  }

  function back() {
    selected = null;
    $('catalog-browser').hidden = $('catalog-refresh').hidden = false;
    $('catalog-detail').hidden = true;
    if (dialog.open) returnFocus?.focus({preventScroll:true});
    returnFocus = null;
    pump();
  }

  install.onclick = async () => {
    const token = generation;
    const item = selected;
    const pet = installed(item);
    if (pet) {
      dialog.close();
      await update({petId:pet.id,visible:true});
      return;
    }
    downloading = install.disabled = $('catalog-back').disabled = true;
    install.textContent = t('catalogInstalling');
    $('catalog-error').textContent = '';
    try {
      const result = await api.installCatalogPet(item.slug);
      if (token !== generation) return;
      dialog.close();
      toast(result.duplicate ? t('duplicate') : t('catalogDownloaded',{name:result.pet.displayName}));
    } catch (error) {
      if (token !== generation) return;
      $('catalog-error').textContent = error.message || t('catalogDownloadError');
      install.textContent = t('catalogInstall');
    } finally {
      if (token === generation) downloading = install.disabled = $('catalog-back').disabled = false;
    }
  };

  $('open-catalog').onclick = $('browse-here').onclick = () => {
    dialog.showModal();
    categories();
    search.focus();
    load(false);
  };
  dialog.oncancel = event => {
    if (selected && !downloading) { event.preventDefault(); back(); }
  };
  $('catalog-close').onclick = () => dialog.close();
  dialog.onclose = () => {
    generation++;
    api.closeCatalog().catch(()=>{});
    downloading = install.disabled = $('catalog-back').disabled = false;
    items = matches = [];
    back();
    resetGrid();
    $('catalog-portrait').replaceChildren();
    search.value = '';
    category.value = '';
    gaze.checked = false;
  };
  $('catalog-refresh').onclick = $('catalog-retry').onclick = () => load(true);
  $('catalog-back').onclick = back;
  $('catalog-more').onclick = appendPage;
  $('catalog-clear').onclick = () => {
    search.value = category.value = '';
    gaze.checked = false;
    filter();
    search.focus();
  };
  search.oninput = category.onchange = gaze.onchange = filter;
  return {
    render(next) {
      const wasEnabled = state?.settings.features.catalog;
      state = next;
      const available = state.catalogAvailable === true;
      const enabled = available && state.settings.features.catalog;
      $('catalog-setting').hidden = !available;
      $('open-catalog').hidden = $('browse-here').hidden = !enabled;
      if (enabled && wasEnabled === false && $('more').open) $('catalog-setting').scrollIntoView({block:'nearest'});
      if (!enabled && dialog.open) dialog.close();
    },
  };
}

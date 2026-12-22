const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const sharp = require('sharp');
const {Library} = require('../app/library.cjs');
const {PublicCatalog, validateSlug, normalizeEntry} = require('../app/catalog.cjs');

test('validates catalog slugs and rejects path traversal or unsafe identifiers', () => {
  assert.equal(validateSlug('firefly--lingxiaotian'), 'firefly--lingxiaotian');
  assert.equal(validateSlug('miso_v2'), 'miso_v2');
  for (const bad of ['', '../secret', 'foo/bar', 'UPPER', 'bad slug', '-leading']) {
    assert.throws(() => validateSlug(bad), /Invalid catalog/);
  }
});

test('normalizes and searches catalog entries across names, tags, authors, categories, and versions', async () => {
  const {searchCatalog} = await import('../app/renderer/catalog-search.mjs');
  const entries = [
    normalizeEntry({
      slug: 'firefly--lingxiaotian',
      name: 'Firefly',
      displayName: '流萤',
      localized_names: {en: 'Firefly', zh: '流萤'},
      author: 'legeling',
      primary_category: 'Game Characters',
      categoryLabel: {en: 'Game Characters', zh: '游戏角色'},
      description: 'Mint and gold palette companion.',
      spriteVersionNumber: 1,
      tags: ['anime', 'honkai-star-rail'],
    }),
    normalizeEntry({
      slug: 'agamemnon--kazecreator',
      name: 'Agamemnon',
      displayName: 'Agamemnon',
      author: 'kazecreator',
      primary_category: 'Others',
      description: 'Greek mythology armor pet with 16 look directions.',
      spriteVersionNumber: 2,
      tags: ['mythology', 'v2'],
    }),
    normalizeEntry({slug: '../bad', name: 'Bad'}),
  ].filter(Boolean);

  assert.equal(entries.length, 2);
  assert.equal(normalizeEntry({slug:'broken',spriteVersionNumber:99}),null);
  assert.equal(searchCatalog(entries, {query: '流萤'}).length, 1);
  assert.equal(searchCatalog(entries, {query: 'honkai legeling'}).length, 1);
  assert.equal(searchCatalog(entries, {query: 'armor', version: 2}).length, 1);
  assert.equal(searchCatalog(entries, {category: 'Game Characters'}).length, 1);
  assert.equal(searchCatalog(entries, {version: 2}).length, 1);
  assert.equal(searchCatalog(entries, {query: 'nonexistent'}).length, 0);
});

test('fetches, caches, previews, and downloads a catalog pet into Library with deduplication', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pedex-catalog-'));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const library = new Library(root);
  await library.init();

  const atlas = await sharp({create: {width: 1536, height: 2288, channels: 4, background: {r: 80, g: 160, b: 120, alpha: 1}}}).webp().toBuffer();
  const thumb = await sharp({create: {width: 64, height: 64, channels: 4, background: {r: 80, g: 160, b: 120, alpha: 1}}}).webp().toBuffer();
  const manifest = {id: 'moss--tester', displayName: 'Moss', description: 'A mossy friend.', spriteVersionNumber: 2, spritesheetPath: 'spritesheet.webp'};
  const catalogData = [{slug: 'moss--tester', name: 'Moss', displayName: 'Moss', author: 'tester', primary_category: 'Animals', license:'MIT', spriteVersionNumber: 2, tags: ['green']}];

  let calls = 0;
  const fetchImpl = async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    calls++;
    if (url === 'https://codexpet.top/pets.json') {
      return new Response(JSON.stringify(catalogData), {status: 200, headers: {'content-type': 'application/json'}});
    }
    if (url === 'https://codexpet.top/assets/previews/moss--tester/thumbnail.webp') {
      return new Response(thumb, {status: 200, headers: {'content-type': 'image/webp'}});
    }
    if (url === 'https://raw.githubusercontent.com/legeling/awesome-codex-pet/main/pets/moss--tester/pet.json') {
      return new Response(JSON.stringify(manifest), {status: 200, headers: {'content-type': 'application/json'}});
    }
    if (url === 'https://raw.githubusercontent.com/legeling/awesome-codex-pet/main/pets/moss--tester/spritesheet.webp') {
      return new Response(atlas, {status: 200, headers: {'content-type': 'image/webp'}});
    }
    return new Response('Not found', {status: 404});
  };

  const catalog = new PublicCatalog({fetchImpl});
  await assert.rejects(catalog.fetchPreview('moss--tester'), {key:'catalogInvalid'});
  await assert.rejects(catalog.download('moss--tester'), {key:'catalogInvalid'});
  assert.equal(calls,0);

  const firstList = await catalog.list();
  assert.equal(firstList.length, 1);
  const secondList = await catalog.list();
  assert.equal(secondList.length, 1);
  assert.equal(calls, 1, 'catalog list should be cached');

  const preview1 = await catalog.fetchPreview('moss--tester');
  assert.equal((await sharp(preview1).metadata()).format,'png');
  const preview2 = await catalog.fetchPreview('moss--tester');
  assert.equal(preview2, preview1);
  assert.equal(calls, 2, 'preview should be cached');

  const download = async () => {
    const {manifest,bytes,source} = await catalog.download('moss--tester');
    return library.importSprite(manifest,bytes,source);
  };
  const imported = await download();
  assert.equal(imported.duplicate, false);
  assert.equal(imported.pet.displayName, 'Moss');
  assert.equal(imported.pet.catalogSlug, 'moss--tester');

  const listed = await library.list();
  assert.equal(listed.length, 2);
  assert.equal(listed.find(p => p.id === imported.pet.id)?.catalogSlug, 'moss--tester');

  const again = await download();
  assert.equal(again.duplicate, true);
  assert.equal((await library.list()).length, 2);
  const file=path.join(root,'library.zip');
  await fs.writeFile(file,await library.exportBytes());
  await library.remove(imported.pet.id);
  const [restored]=await library.importMany(file);
  assert.equal(restored.pet.catalogSlug,'moss--tester');
  assert.equal(restored.pet.author,'tester');
  assert.equal(restored.pet.license,'MIT');
  catalog.close();
  await assert.rejects(catalog.download('moss--tester'),{key:'catalogInvalid'});
});

test('closed sessions abort incomplete downloads and cannot start another request',async()=>{
  let calls=0;
  const catalog=new PublicCatalog({fetchImpl:async (url,{signal})=>{
    if (++calls===1) return Response.json([{slug:'example'}]);
    return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
  }});
  await catalog.list();
  const pending=catalog.download('example');
  catalog.close();
  await assert.rejects(pending,{key:'catalogNetwork'});
  await assert.rejects(catalog.list(),{key:'catalogNetwork'});
  assert.equal(calls,2);
});

test('only listed entries can fetch images, metadata cannot redirect a download, and limits are enforced',async()=>{
  let response,requested=[];
  const catalog=new PublicCatalog({fetchImpl:async url=>{
    requested.push(url);
    return response;
  }});
  response=Response.json({pets:[{slug:'moss',previewImage:'https://invalid.test/a',repositoryPath:'https://invalid.test/b',installCommand:'unused'}, {slug:'moss'}, {slug:'../bad'}]});
  const [item,...more]=await catalog.list();
  assert.equal(more.length,0);
  assert.equal(item.installCommand,undefined);
  await assert.rejects(catalog.fetchPreview('not-listed'));
  await assert.rejects(catalog.download('not-listed'));
  assert.equal(requested.length,1);
  response=new Response('<svg></svg>', {headers:{'content-type':'image/webp'}});
  await assert.rejects(catalog.fetchPreview('moss'));
  assert.equal(requested.at(-1),'https://codexpet.top/assets/previews/moss/thumbnail.webp');
  response=Response.json({spritesheetPath:'../bad.png'});
  await assert.rejects(catalog.download('moss'),/unsafe/);
  assert.equal(requested.at(-1),'https://raw.githubusercontent.com/legeling/awesome-codex-pet/main/pets/moss/pet.json');
  response=new Response('bad', {headers:{'content-length':'99999999'}});
  await assert.rejects(catalog.download('moss'),{key:'catalogInvalid'});
  response=new Response(new Uint8Array(65537));
  await assert.rejects(catalog.download('moss'),{key:'catalogInvalid'});
  response=new Response('not json');
  await assert.rejects(catalog.list({force:true}),{key:'catalogInvalid'});
  response=new Response('',{status:503});
  await assert.rejects(catalog.list({force:true}),{key:'catalogNetwork'});
  response=Response.json([{slug:'another'}]);
  await catalog.list({force:true});
  await assert.rejects(catalog.download('moss'),{key:'catalogInvalid'});
});

test('catalogue access requires a literal opt-in and is removed from Store settings',()=>{
  const {normalizeSettings}=require('../app/library.cjs');
  const read=value=>normalizeSettings({features:{catalog:value}}).features.catalog;
  assert.equal(read(true),true);
  for(const value of [undefined,false,1,'true',{}])assert.equal(read(value),false);
  try {process.mas=true;assert.equal(read(true),undefined);}
  finally {delete process.mas;}
});

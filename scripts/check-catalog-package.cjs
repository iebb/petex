const path = require('node:path');
const asar = require('@electron/asar');

module.exports = async ({appOutDir, electronPlatformName, packager}) => {
  const archive = path.join(packager.getResourcesDir(appOutDir), 'app.asar');
  const files = asar.listPackage(archive).map(name => name.replaceAll('\\','/'));
  const store = electronPlatformName === 'mas';
  if (store && files.some(name => /\/catalog[^/]*$/.test(name) && !name.includes('/node_modules/'))) {
    throw new Error('Mac App Store package includes catalogue files.');
  }
  if (!store) {
    for (const file of ['catalog.cjs','catalog-locales.js','renderer/catalog.js','renderer/catalog-search.mjs','renderer/catalog.css']) {
      if (!files.includes('/app/' + file)) throw new Error('Missing catalogue file ' + file);
    }
  }
};

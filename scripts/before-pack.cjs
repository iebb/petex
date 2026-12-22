const fs = require('node:fs');
const path = require('node:path');
const {Arch} = require('builder-util');
module.exports = async context => {
  const arch = Arch[context.arch];
  // A separate mas.files matcher is additive in electron-builder. Put the
  // exclusions on the same matcher that includes app/**/*.
  const filters = context.packager.config.files[0].filter;
  const exclusions = ['!app/catalog*', '!app/renderer/catalog*'];
  const rules = filters.filter(pattern => !exclusions.includes(pattern));
  if (context.electronPlatformName === 'mas') rules.push(...exclusions);
  context.packager.config.files[0].filter = rules;
  const platform = context.electronPlatformName === 'mas' ? 'darwin' : context.electronPlatformName;
  require('./build-native.cjs').build(platform, arch);
  const packageName = `@img/sharp-${platform}-${arch}`;
  if (!fs.existsSync(path.join(context.packager.info.appDir, 'node_modules', packageName, 'package.json'))) {
    throw new Error(`Missing ${packageName}. Before cross-packaging, run npm install --no-save --os=${platform} --cpu=${arch} sharp. Build on the target OS in CI for native verification.`);
  }
};

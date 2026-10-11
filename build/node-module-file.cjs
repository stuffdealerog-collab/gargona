// electron-builder onNodeModuleFile hook (electron-builder.yml): force-include package files that its
// default rules drop. three.js addons live in three/examples/jsm, and electron-builder skips every
// package's top-level "examples" folder; compositions import them as three/addons/… (motion-host.ts).
module.exports = function onNodeModuleFile(file) {
  return /[\\/]node_modules[\\/]three[\\/]examples([\\/]|$)/i.test(file);
};

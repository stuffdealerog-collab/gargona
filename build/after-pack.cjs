// electron-builder afterPack hook (electron-builder.yml): tidy the unpacked app before the installer
// is made. electronDist copies Electron's own dist folder, which carries default_app.asar (Electron's
// demo page, shown when no app loads): a shipped Gargona never needs it.
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(context) {
  for (const f of ["default_app.asar"]) fs.rmSync(path.join(context.appOutDir, "resources", f), { force: true });
};

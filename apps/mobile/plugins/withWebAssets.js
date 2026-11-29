/**
 * Keep the bundled web portal's `_next/` folder in the APK.
 *
 * aapt's default ignoreAssetsPattern contains `<dir>_*`, which silently drops every asset directory whose name starts
 * with "_" — i.e. Next.js's `_next/` (all JS/CSS of the portal). Without this the portal HTML loads but stays on
 * "Opening dashboard…" because every script 404s. Same default pattern minus `<dir>_*`.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const PATTERN = '!.svn:!.git:!.ds_store:!*.scc:.*:!CVS:!thumbs.db:!picasa.ini:!*~';
const MARKER = '// withWebAssets: keep _next/';

module.exports = function withWebAssets(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (!cfg.modResults.contents.includes(MARKER)) {
      cfg.modResults.contents = cfg.modResults.contents.replace(
        /\nandroid\s*\{\n/,
        `\nandroid {\n    ${MARKER}\n    androidResources {\n        ignoreAssetsPattern '${PATTERN}'\n    }\n`,
      );
      if (!cfg.modResults.contents.includes(MARKER)) throw new Error('withWebAssets: could not find the android { block');
    }
    return cfg;
  });
};

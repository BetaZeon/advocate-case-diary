/**
 * Sign release builds with the advocate's own key instead of the debug key.
 *
 * Reads a properties file (storeFile, storePassword, keyAlias, keyPassword):
 *   - $CASE_DIARY_SIGNING if set, else
 *   - <repo>/signing/keystore.properties (git-ignored; see signing/README.txt)
 * When the file is missing the release build falls back to the debug key and prints a warning, so a fresh clone
 * still builds. Debug builds are unchanged.
 */
const { withAppBuildGradle } = require('expo/config-plugins');

const MARKER = '// withReleaseSigning';

const HEADER = `${MARKER}: load the release key
def cdSigningFile = file(System.getenv('CASE_DIARY_SIGNING') ?: "\${rootDir}/../../../signing/keystore.properties")
def cdSigningProps = new Properties()
if (cdSigningFile.exists()) {
    cdSigningFile.withInputStream { cdSigningProps.load(it) }
} else {
    logger.warn("Case Diary: no release signing file at \${cdSigningFile}; release APK will use the DEBUG key.")
}
`;

const RELEASE_CONFIG = `
        release {
            if (cdSigningFile.exists()) {
                storeFile file(cdSigningProps['storeFile'])
                storePassword cdSigningProps['storePassword']
                keyAlias cdSigningProps['keyAlias']
                keyPassword cdSigningProps['keyPassword']
            }
        }`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    let s = cfg.modResults.contents;
    if (s.includes(MARKER)) return cfg;

    // 1. properties loader before `android {`
    s = s.replace(/\nandroid\s*\{\n/, `\n${HEADER}\nandroid {\n`);
    // 2. a `release` signing config after the debug one
    s = s.replace(/(signingConfigs\s*\{\s*\n\s*debug\s*\{[^}]*\})/, `$1${RELEASE_CONFIG}`);
    // 3. the release build type uses it (the second `signingConfig signingConfigs.debug`, inside buildTypes.release)
    s = s.replace(
      /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig signingConfigs\.debug/,
      '$1signingConfig cdSigningFile.exists() ? signingConfigs.release : signingConfigs.debug',
    );

    if (!s.includes('signingConfigs.release') || !s.includes('cdSigningProps.load')) {
      throw new Error('withReleaseSigning: build.gradle did not have the expected signingConfigs/buildTypes layout');
    }
    cfg.modResults.contents = s;
    return cfg;
  });
};

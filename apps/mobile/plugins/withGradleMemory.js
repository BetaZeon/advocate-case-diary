/**
 * More memory for the Android build: expo-updates compiles Room with KSP, which runs out of Metaspace with the
 * template default (-Xmx2048m -XX:MaxMetaspaceSize=512m).
 */
const { withGradleProperties } = require('expo/config-plugins');

const JVM_ARGS = '-Xmx4096m -XX:MaxMetaspaceSize=1536m -XX:+HeapDumpOnOutOfMemoryError -Dfile.encoding=UTF-8';

module.exports = function withGradleMemory(config) {
  return withGradleProperties(config, (cfg) => {
    cfg.modResults = cfg.modResults.filter((p) => !(p.type === 'property' && (p.key === 'org.gradle.jvmargs' || p.key === 'kotlin.daemon.jvmargs')));
    cfg.modResults.push({ type: 'property', key: 'org.gradle.jvmargs', value: JVM_ARGS });
    cfg.modResults.push({ type: 'property', key: 'kotlin.daemon.jvmargs', value: '-Xmx3072m -XX:MaxMetaspaceSize=1024m' });
    return cfg;
  });
};

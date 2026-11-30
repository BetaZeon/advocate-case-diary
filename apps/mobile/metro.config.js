// Expo configures Metro for monorepos automatically (watchFolders, nodeModulesPaths, pnpm isolated installs).
// A single React across the workspace is guaranteed by the root pnpm `overrides` (pnpm-workspace.yaml).
const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
// assets/web-portal.zip (the web portal, see scripts/bundle-web.mjs) ships with every bundle / OTA update.
config.resolver.assetExts = [...config.resolver.assetExts, 'zip'];

module.exports = config;

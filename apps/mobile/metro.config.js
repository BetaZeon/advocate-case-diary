// Expo configures Metro for monorepos automatically (watchFolders, nodeModulesPaths, pnpm isolated installs).
// A single React across the workspace is guaranteed by the root pnpm `overrides` (pnpm-workspace.yaml).
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);

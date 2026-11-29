// Expo configures Metro for monorepos automatically (SDK 52+: watchFolders, nodeModulesPaths,
// symlinks / pnpm isolated installs). The only addition: force a single copy of React-bound
// libraries. Workspace packages (packages/api) carry their own dev copies of react /
// @tanstack/react-query for their tests; if Metro resolved those from packages/*, the app would
// ship two Reacts and two QueryClient contexts ("Invalid hook call" / "No QueryClient set").
const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

const projectRoot = __dirname;
const workspacePackages = path.resolve(projectRoot, '../../packages') + path.sep;
const SINGLETONS = ['react', 'react-dom', 'react-native', '@tanstack/react-query', '@supabase/supabase-js', 'zod'];

const config = getDefaultConfig(projectRoot);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const isSingleton = SINGLETONS.some((s) => moduleName === s || moduleName.startsWith(`${s}/`));
  if (isSingleton && context.originModulePath.startsWith(workspacePackages)) {
    return context.resolveRequest(
      { ...context, originModulePath: path.join(projectRoot, 'package.json') },
      moduleName,
      platform,
    );
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;

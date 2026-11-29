import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  transpilePackages: ['@cms/shared', '@cms/api', '@cms/db-types'],
};

export default nextConfig;

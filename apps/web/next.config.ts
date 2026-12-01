import type { NextConfig } from 'next';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Workspace packages are shipped as TypeScript source and transpiled by Next.
  transpilePackages: ['@traceguard/shared-types', '@traceguard/shared-utils'],
  // Pin the monorepo root so Next doesn't warn about lockfiles in parent dirs.
  outputFileTracingRoot: repoRoot,
  output: 'standalone',
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;

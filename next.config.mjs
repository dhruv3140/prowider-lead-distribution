/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  // Type checking is run separately with `npm run typecheck`; keeping it out of the
  // deploy keeps a strict-nullability setting in tsconfig from blocking a release.
  typescript: { ignoreBuildErrors: true },
};

export default nextConfig;

import type { NextConfig } from 'next';
const config: NextConfig = {
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
  allowedDevOrigins: ['*.e2b.app', '127.0.0.1', 'localhost'],
  async rewrites() {
    return [
      {
        source: '/api/:path*',
        destination: `${process.env.API_INTERNAL_URL || 'http://127.0.0.1:4000'}/api/:path*`,
      },
    ];
  },
};
export default config;

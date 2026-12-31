import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingRoot: __dirname,
  ...(process.env.NODE_ENV === 'development' && process.env.NEXT_PUBLIC_CHAT_WIKI_LOCAL_DEMO === '1'
    ? { distDir: '.next-demo', devIndicators: false as const }
    : {}),
};

export default nextConfig;

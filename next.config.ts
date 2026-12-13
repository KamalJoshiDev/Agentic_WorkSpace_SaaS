import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Version history sends a copy of the canvas and doc to a Server Action (default limit: 1MB).
  experimental: { serverActions: { bodySizeLimit: "4mb" } },
  // Clerk serves user avatars from here (shown on the workspace board cards).
  images: {
    remotePatterns: [{ protocol: "https", hostname: "img.clerk.com" }],
  },
};

export default nextConfig;

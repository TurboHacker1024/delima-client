import type { NextConfig } from "next";
import { securityHeaders } from "./src/config/security-headers";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: true,
  images: { unoptimized: true },
  async headers() {
    return [{
      source: "/:path*",
      headers: Object.entries(securityHeaders(process.env.NODE_ENV === "development"))
        .map(([key, value]) => ({ key, value })),
    }];
  },
};

export default nextConfig;

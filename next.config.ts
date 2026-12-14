import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  compress: true,
  turbopack: {
    root: path.resolve(__dirname),
  },
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      { protocol: "https", hostname: "**.yahoo.com" },
      { protocol: "https", hostname: "**.yimg.com" },
      { protocol: "https", hostname: "**.finnhub.io" },
      { protocol: "https", hostname: "**.eodhd.com" },
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
      // Team badges, player headshots and venue photos on the game pages.
      // Listing the host rather than allowing any origin means a URL from
      // somewhere unexpected in an upstream payload fails to render instead of
      // loading whatever it points at.
      { protocol: "https", hostname: "**.espncdn.com" },
    ],
  },
  // Removed pages: keep old links and bookmarks working.
  async redirects() {
    return [
      // The old read-only pages. Everything they showed is answered on the one
      // screen now, and the only way anyone still arrives at them is a
      // bookmark, browser history or the back button — which is exactly how
      // the old interface kept reappearing after the app had moved on.
      //
      // Temporary (307), not permanent: a permanent redirect is cached by the
      // browser for good, and that is not a thing to do to a route while the
      // replacement is days old. The interactive tools are NOT here — a
      // journal or an order ticket redirected to a search box would be a
      // feature removed, not simplified.
      { source: "/market", destination: "/workspace", permanent: false },
      { source: "/explore", destination: "/workspace", permanent: false },
      { source: "/news", destination: "/workspace", permanent: false },
      { source: "/value", destination: "/workspace", permanent: false },
      { source: "/top-companies", destination: "/workspace", permanent: false },
      { source: "/market-sentiment", destination: "/workspace", permanent: false },
      { source: "/ipo", destination: "/workspace", permanent: false },
      { source: "/earnings", destination: "/workspace", permanent: false },
      { source: "/dashboard", destination: "/workspace", permanent: false },
      { source: "/chat", destination: "/workspace", permanent: false },
      { source: "/analysis", destination: "/workspace", permanent: false },
      { source: "/intelligence", destination: "/workspace", permanent: false },

      { source: "/wheel", destination: "/options", permanent: true },
      { source: "/futures-tutorial", destination: "/guide", permanent: true },
      { source: "/pricing", destination: "/", permanent: true },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
      {
        source: "/sitemap.xml",
        headers: [
          { key: "Content-Type", value: "text/xml; charset=utf-8" },
          { key: "Cache-Control", value: "public, max-age=3600, must-revalidate" },
        ],
      },
      {
        source: "/robots.txt",
        headers: [
          { key: "Content-Type", value: "text/plain; charset=utf-8" },
          { key: "Cache-Control", value: "public, max-age=3600, must-revalidate" },
        ],
      },
      {
        source: "/.well-known/assetlinks.json",
        headers: [
          { key: "Content-Type", value: "application/json" },
          { key: "Cache-Control", value: "public, max-age=3600" },
        ],
      },
      {
        source: "/api/(.*)",
        headers: [
          { key: "Cache-Control", value: "no-store, max-age=0" },
        ],
      },
    ];
  },
};

export default nextConfig;

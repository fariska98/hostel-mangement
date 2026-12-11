import type { NextConfig } from "next";

// Static export: the whole app is a client-side SPA served by Firebase Hosting.
// All data access goes straight to Firebase from the browser, guarded by Security Rules.
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

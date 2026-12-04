import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

// Loads ./src/i18n/request.ts for next-intl.
const withNextIntl = createNextIntlPlugin();

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // Personal invite links carry a secret in the URL: never send it on as a
  // Referer, and keep the pages out of search engines.
  async headers() {
    return [
      {
        source: "/:locale/j/:token",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);

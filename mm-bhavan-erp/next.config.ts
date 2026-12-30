import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The data layer (embedded Postgres or node-postgres) runs only on the server and must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pg", "exceljs"],
  async redirects() { return [{ source: "/", destination: "/login", permanent: false }]; },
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

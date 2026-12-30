import type { NextConfig } from "next";
import path from "node:path";

const nextConfig: NextConfig = {
  // The data layer (embedded Postgres or node-postgres) runs only on the server and must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pg", "exceljs"],
  // The app reads ../database/*.sql when it starts, so those files must be uploaded with the server functions.
  outputFileTracingRoot: path.join(__dirname, ".."),
  outputFileTracingIncludes: { "/api/**/*": ["../database/*.sql"] },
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

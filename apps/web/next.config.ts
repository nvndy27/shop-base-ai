import type { NextConfig } from "next";
import sharp from "../../node_modules/.pnpm/node_modules/sharp/package.json";

const hoisted = "../../node_modules/.pnpm/node_modules";
const config: NextConfig = {
  transpilePackages: ["@shop/contracts", "@shop/domain"],
  poweredByHeader: false,
  // images.ts resolves sharp through Next at run time, so tracing cannot see it and uploads fail on Vercel.
  // pnpm's hoisted folder is used because globs in the package store also match directory links, which break the build.
  outputFileTracingIncludes: {
    "/api/v1/**": ["sharp", "@img/*", ...Object.keys(sharp.dependencies)].map(name => `${hoisted}/${name}/**/*`),
  },
};

export default config;

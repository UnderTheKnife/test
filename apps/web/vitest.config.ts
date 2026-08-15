import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

// Vitest runs on Vite directly and does not read the "@/*" path mapping
// from tsconfig.json the way Next.js's own build does, so the alias has to
// be declared here too or any test importing through "@/..." fails to
// resolve even though the app itself builds and runs fine.
export default defineConfig({
  esbuild: {
    jsx: "automatic",
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    include: ["test/public/**/*.test.tsx"],
    environment: "jsdom",
    restoreMocks: true,
    clearMocks: true,
  },
});

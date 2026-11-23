import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    fsModuleCache: true,
    setupFiles: ["test/setup.ts"],
  },
});

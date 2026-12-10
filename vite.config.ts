import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  cacheDir: fileURLToPath(new URL(".vite", import.meta.url)),
});

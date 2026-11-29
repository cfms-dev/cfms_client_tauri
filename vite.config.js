// Tauri doesn't have a Node.js server to do proper SSR
// so we will use adapter-static to prerender the app (SSG)
// See: https://v2.tauri.app/start/frontend/sveltekit/ for more info
import adapter from "@sveltejs/adapter-static";

import { execFileSync } from "node:child_process";
import path from "node:path";
import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";
import tailwindcss from "@tailwindcss/vite";

const host = process.env.TAURI_DEV_HOST;
const iconRegistryPath = path.resolve("src/lib/shared/fluent/icon-registry.ts");
const duotoneAssetsDir = path.resolve("src/lib/shared/fluent/assets/duotone");

/** @returns {import('vite').Plugin} */
function fluentIconsDevSync() {
  const regenerate = () => {
    try {
      execFileSync(process.execPath, ["scripts/generate-fluent-icons.mjs"], {
        stdio: "inherit",
      });
    } catch (error) {
      console.error("[fluent-icons] Regeneration failed:", error instanceof Error ? error.message : error);
    }
  };

  return {
    name: "cfms-fluent-icons-sync",
    apply: "serve",
    buildStart() {
      regenerate();
    },
    configureServer(server) {
      server.watcher.add([iconRegistryPath, duotoneAssetsDir]);
      /** @param {string} file */
      const onChange = (file) => {
        const resolved = path.resolve(file);
        if (resolved === iconRegistryPath || resolved.startsWith(duotoneAssetsDir + path.sep)) {
          regenerate();
        }
      };
      server.watcher.on("add", onChange);
      server.watcher.on("change", onChange);
      server.watcher.on("unlink", onChange);
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  plugins: [
    fluentIconsDevSync(),
    tailwindcss(),
    sveltekit({ preprocess: vitePreprocess(), adapter: adapter() })
  ],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1909,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1910,
        }
      : undefined,
    watch: {
      // 3. tell vite to ignore watching `src-tauri` and Cargo workspace `target`
      ignored: ["**/src-tauri/**", "**/target/**"],
    },
  },
  build: {
    // Production source maps expose implementation details and are not shipped.
    sourcemap: false
  },
}));

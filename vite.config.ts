import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { cloudflare } from "@cloudflare/vite-plugin";

// A new id for every build. The app compares its own id with /version.json
// to tell when a newer version has been deployed.
const BUILD_ID = Date.now().toString(36);

function versionFile(): Plugin {
  return {
    name: "tansen-version-file",
    generateBundle() {
      // Only the browser build serves static files
      if (this.environment?.name !== "client") return;
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify({ version: BUILD_ID }),
      });
    },
  };
}

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(BUILD_ID) },
  plugins: [react(), tailwindcss(), cloudflare(), versionFile()],
});

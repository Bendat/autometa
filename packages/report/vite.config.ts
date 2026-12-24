import preact from "@preact/preset-vite";
import { defineConfig } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

// The report app: one HTML file with the script and styles inline and a marker where the data goes.
// `buildReport` fills the marker, so a report is that file plus one JSON block.
export default defineConfig({
  root: "src/app",
  base: "./",
  plugins: [preact(), viteSingleFile()],
  resolve: { alias: { react: "preact/compat", "react-dom": "preact/compat" } },
  build: {
    target: "es2022",
    outDir: "../../dist/app",
    emptyOutDir: true,
    chunkSizeWarningLimit: 800,
    // `@autometa/messages/internal` also exports a load's view reducer, which imports `@autometa/events`. The app uses
    // the words alone: nothing of an `@autometa` package is kept for its side effects, as the app needs none.
    rollupOptions: { treeshake: { moduleSideEffects: (id) => !/[\\/]packages[\\/](events|errors|messages)[\\/]/.test(id) } },
  },
});

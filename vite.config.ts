import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import { nodePolyfills } from "vite-plugin-node-polyfills";
import path from "path";


export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    proxy: {
      "/api": {
        target: "http://127.0.0.1:3001",
        ws: true,
      },
    },
  },
  plugins: [react(), nodePolyfills({
    // mumble-client (voice calls over the Mumble protocol) is a Node-style
    // stream library; these globals back its Buffer/process references.
    globals: { Buffer: true, global: true, process: true },
    protocolImports: true,
  })],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      // Browser-safe copy of mumble-streams: the npm package reads
      // Mumble.proto via fs at load time, which doesn't exist in browsers.
      "mumble-streams": path.resolve(__dirname, "./vendor/mumble-streams/index.js"),
    },
  },
}));

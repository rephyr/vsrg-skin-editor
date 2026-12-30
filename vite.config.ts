import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  // fengari checks for node through these
  define: { "process.env.FENGARICONF": "undefined", "typeof process": JSON.stringify("undefined") },
  build: { target: "es2022", chunkSizeWarningLimit: 700 },
});

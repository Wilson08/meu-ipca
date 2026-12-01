import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  server: {
    // `npm run dev` talks to the Python server for data.
    proxy: { "/api": "http://localhost:8765" },
  },
  test: { environment: "node" },
});

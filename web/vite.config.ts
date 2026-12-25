import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Relative base: the build works unchanged at any subpath (GitHub Pages serves it under /<repo>/).
// Override with VITE_BASE=/some/path/ if an absolute base is ever needed.
export default defineConfig({
  base: process.env.VITE_BASE ?? "./",
  plugins: [react()],
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});

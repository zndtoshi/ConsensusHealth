import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execFileSync } from 'node:child_process'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: "homepage-share-card",
      apply: "build",
      closeBundle() {
        execFileSync(process.execPath, ["--import", "tsx", "scripts/generate-og-card.mjs"], { stdio: "inherit" });
      },
    },
    {
      name: "avatars-cache-control",
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          if (req.url && req.url.startsWith("/avatars/")) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
          next();
        });
      },
    },
  ],
  server: {
    proxy: {
      "/api": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
      "/auth": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
      "/dev": {
        target: "http://localhost:8787",
        changeOrigin: true,
      },
    },
  },
})

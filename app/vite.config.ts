import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  server: {
    // Permet aussi d'utiliser http://localhost:5173 directement (sans la CLI SWA).
    proxy: { "/api": "http://localhost:7071" },
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      input: {
        index: resolve(__dirname, "index.html"),
        commande: resolve(__dirname, "commande.html"),
        confidentialite: resolve(__dirname, "confidentialite.html"),
        lienPerdu: resolve(__dirname, "lien-perdu.html"),
        admin: resolve(__dirname, "admin/index.html"),
        notFound: resolve(__dirname, "404.html"),
      },
    },
  },
});

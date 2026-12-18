import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const API = `http://127.0.0.1:${process.env.API_PORT || 3991}`;

export default defineConfig({
  root: here,
  plugins: [react()],
  server: {
    port: Number(process.env.PORT) || 5191,
    strictPort: true,
    proxy: { '/api': { target: API, changeOrigin: true }, '/files': { target: API, changeOrigin: true } },
  },
  build: { outDir: path.join(here, '..', 'dist'), emptyOutDir: true },
});

import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ mode }) => {
  // Shares NOVA_HOST with the server (server/.env): local-only unless you open it up
  const serverEnv = loadEnv(mode, fileURLToPath(new URL('../server', import.meta.url)), 'NOVA_');
  const host = process.env.NOVA_HOST || serverEnv.NOVA_HOST || 'localhost';
  const open = host !== 'localhost' && host !== '127.0.0.1' && host !== '::1';

  return {
    plugins: [react()],
    // The in-browser AI library (WebLLM) is a 6 MB chunk, loaded only when someone picks it
    build: { chunkSizeWarningLimit: 7000 },
    server: {
      host: open ? host : 'localhost',
      proxy: {
        '/socket.io': {
          target: 'http://localhost:3001',
          ws: true,
        },
        '/api': {
          target: 'http://localhost:3001',
        },
      },
    },
  };
});

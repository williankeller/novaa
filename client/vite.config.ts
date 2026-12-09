import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
/** A package's dist folder, resolved the way the package that uses it would see it. */
const distOf = (pkg: string, from?: string) => dirname(require.resolve(pkg, from ? { paths: [from] } : undefined));

/**
 * Serves the files on-device speech fetches at runtime (the speech detector's model and audio
 * worklet), so nothing comes from a CDN. The dev server also gets the AI runtime's WebAssembly,
 * which pre-bundling hides from it; builds already include that.
 */
function speechAssets(): Plugin {
  const vad = distOf('@ricky0123/vad-web');
  const vadRuntime = distOf('onnxruntime-web', vad);
  // transformers.js (Whisper, Moonshine, Kokoro) brings its own runtime version
  const speechRuntime = distOf('onnxruntime-web', distOf('@huggingface/transformers'));
  const shipped: Record<string, string> = {
    'vad/vad.worklet.bundle.min.js': join(vad, 'vad.worklet.bundle.min.js'),
    'vad/silero_vad_v5.onnx': join(vad, 'silero_vad_v5.onnx'),
  };
  const files: Record<string, string> = {
    ...shipped,
    'vad/ort-wasm-simd-threaded.mjs': join(vadRuntime, 'ort-wasm-simd-threaded.mjs'),
    'vad/ort-wasm-simd-threaded.wasm': join(vadRuntime, 'ort-wasm-simd-threaded.wasm'),
    'speech/ort-wasm-simd-threaded.jsep.mjs': join(speechRuntime, 'ort-wasm-simd-threaded.jsep.mjs'),
    'speech/ort-wasm-simd-threaded.jsep.wasm': join(speechRuntime, 'ort-wasm-simd-threaded.jsep.wasm'),
  };
  const types: Record<string, string> = { js: 'text/javascript', mjs: 'text/javascript', wasm: 'application/wasm' };
  return {
    name: 'novaa-speech-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0].replace(/^\//, '') ?? '';
        const file = files[path];
        if (!file) return next();
        res.setHeader('Content-Type', types[path.split('.').pop() ?? ''] ?? 'application/octet-stream');
        res.end(readFileSync(file));
      });
    },
    generateBundle() {
      for (const [fileName, file] of Object.entries(shipped)) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(file) });
      }
    },
  };
}

export default defineConfig(({ mode }) => {
  // Shares NOVA_HOST with the server (server/.env): local-only unless you open it up
  const serverEnv = loadEnv(mode, fileURLToPath(new URL('../server', import.meta.url)), 'NOVA_');
  const host = process.env.NOVA_HOST || serverEnv.NOVA_HOST || 'localhost';
  const open = host !== 'localhost' && host !== '127.0.0.1' && host !== '::1';

  return {
    plugins: [react(), speechAssets()],
    // The in-browser AI library (WebLLM) is a 6 MB chunk, loaded only when someone picks it
    build: { chunkSizeWarningLimit: 7000 },
    // Workers are ES modules: the speech libraries rely on import.meta
    worker: { format: 'es' },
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

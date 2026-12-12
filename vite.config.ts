import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  // watching the Rust build output fails on Windows file locks
  server: { port: 1420, strictPort: true, watch: { ignored: ['**/src-tauri/**'] } },
});

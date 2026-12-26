import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2023',
    // Only the game ships. The playground, creature, camera and audio pages exist on the development server alone.
    rollupOptions: { input: 'index.html' },
    chunkSizeWarningLimit: 1500,
  },
  // Tailscale serve proxies to this server under a *.ts.net host name.
  server: { allowedHosts: ['.ts.net'], hmr: process.env.TOLL_NO_HMR ? false : undefined },
});

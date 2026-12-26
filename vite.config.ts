import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2023',
    rollupOptions: { input: { game: 'index.html', playground: 'playground.html' } },
  },
  // Tailscale serve proxies to this server under a *.ts.net host name.
  server: { allowedHosts: ['.ts.net'], hmr: process.env.TOLL_NO_HMR ? false : undefined },
});

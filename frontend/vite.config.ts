import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Allow drills and alternate deployments to point the UI at a different API
// without editing source. The default stays the local development API.
const apiProxy = process.env.VITE_API_PROXY ?? 'http://127.0.0.1:3000';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiProxy,
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiProxy,
        changeOrigin: false,
      },
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          const antdModule = id.match(/node_modules[\\/]antd[\\/]es[\\/]([^\\/]+)/u);
          if (antdModule?.[1]) return `antd-${antdModule[1]}`;
          if (id.includes('/@ant-design/') || id.includes('/rc-')) return 'antd-support';
          if (id.includes('/@tanstack/')) return 'query';
          if (id.includes('/react-router')) return 'router';
          if (id.includes('/react/') || id.includes('/react-dom/') || id.includes('/scheduler/')) return 'react';
          return 'vendor';
        },
      },
    },
  },
});

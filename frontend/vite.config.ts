import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  // The trace contract lives in ../shared so the backend can use it too.
  server: { fs: { allow: ['..'] } },
});

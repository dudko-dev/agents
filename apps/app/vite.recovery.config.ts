// `recovery/entry.ts` as one script for the console of the app's page (MAINTAINERS.md).
import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: false,
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    outDir: 'dist-recovery',
    minify: false,
    lib: {
      entry: 'recovery/entry.ts',
      formats: ['iife'],
      name: 'agentAppRecoveryScript',
      fileName: () => 'recovery.js',
    },
  },
})

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /node_modules[\\/](react|react-dom|scheduler)/,
              priority: 20,
            },
            {
              name: 'vendor-firebase',
              test: /node_modules[\\/](firebase|@firebase)/,
              priority: 15,
            },
            {
              name: 'vendor-xlsx',
              test: /node_modules[\\/]xlsx/,
              priority: 15,
            },
          ],
        },
      },
    },
  },
})

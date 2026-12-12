import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rolldownOptions: {
      output: {
        // Librerías en archivos propios: el navegador las guarda en caché
        // y no se vuelven a descargar cuando solo cambia el código de la app.
        codeSplitting: {
          groups: [
            { name: 'firebase', test: /node_modules[\\/](@firebase|firebase)[\\/]/, priority: 20 },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 15 },
            { name: 'vendor', test: /node_modules[\\/]/, priority: 10 }
          ]
        }
      }
    },
    // Firebase (Firestore) pesa ~600 kB por sí solo y es un archivo de caché aparte
    chunkSizeWarningLimit: 700
  }
})

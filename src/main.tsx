import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './infrastructure/ui/motion.css'
import App from './App.tsx'
import { applyPreferences, loadPreferences } from './infrastructure/ui/preferences'

// Tema y tamaño de letra antes del primer cuadro (sin destello de tema claro)
applyPreferences(loadPreferences())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

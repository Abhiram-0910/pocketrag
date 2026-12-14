import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { LOCAL_STORAGE_KEYS } from './lib/privacyFacts'

// Settings left behind by removed features go, so the privacy page's list stays exact.
try {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('pocketrag:') && !LOCAL_STORAGE_KEYS.some((k) => k.key === key)) localStorage.removeItem(key)
  }
} catch {
  // Storage blocked: nothing is kept there anyway.
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

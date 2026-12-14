// Entrada de «Satori Conteo» (conteo/index.html). Sin router, sin sesión, sin el resto de la app.
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import '../styles/estandar.css'
import ConteoApp from './ConteoApp'
import { registrarSwConteo } from './rutaConteo'

if (import.meta.env.PROD) void registrarSwConteo(import.meta.env.BASE_URL, navigator.serviceWorker)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConteoApp />
  </StrictMode>,
)

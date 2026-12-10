import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './styles/estandar.css'   // tokens del estándar, acotados a .est (SPEC-caja-estandar §2)
import App from './App.tsx'
import { iniciarRecuperacion } from './shared/api/recuperarClave'
import { iniciarAvisoVersion } from './shared/pwa/versionNueva'

// «¿Olvidaste tu contraseña?»: el oyente de PASSWORD_RECOVERY tiene que estar puesto en esta misma pasada (antes de
// que supabase-js termine de leer el enlace de la URL). Ver shared/api/recuperarClave.ts.
iniciarRecuperacion()

// PWA: registro del SW y aviso «Hay una versión nueva de la app» (R47). El SW nuevo ESPERA (skipWaiting: false) y la
// recarga ocurre solo cuando la persona toca «Actualizar»: nada se recarga solo con un formulario a medio llenar.
// Revisa al abrir, al volver a primer plano, al volver la red y cada 10 min. Ver shared/pwa/versionNueva.ts.
iniciarAvisoVersion(import.meta.env.BASE_URL, __APP_COMMIT__)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

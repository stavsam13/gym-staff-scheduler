import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'
import App from './App.tsx'
import { config } from './config'

async function start() {
  // The static env check lets production builds drop the mock API entirely.
  if ((import.meta.env.DEV || import.meta.env.VITE_MOCK_API === '1') && config.mockApi) {
    const { startMockApi } = await import('./mocks/browser')
    await startMockApi()
  }
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void start()

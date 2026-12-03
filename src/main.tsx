import React from 'react'
import ReactDOM from 'react-dom/client'
import { HeroUIProvider } from '@heroui/react'
import App from './App'
import './styles.css'

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <HeroUIProvider className="h-full w-full" style={{ height: '100%', width: '100%' }}>
      <App />
    </HeroUIProvider>
  </React.StrictMode>,
)

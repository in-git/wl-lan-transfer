import React from 'react'
import ReactDOM from 'react-dom/client'
import { getCurrentWindow } from '@tauri-apps/api/window'
import App from './App'
import { TooltipProvider } from './components/ui/tooltip'
import ScreenshotOverlay from './views/screenshot'
import PinWindow from './views/screenshot/PinWindow'
import DragPanel from './views/drag-panel'
import { initI18n } from './i18n'
import '@fontsource/dm-sans/latin-400.css'
import '@fontsource/dm-sans/latin-500.css'
import '@fontsource/plus-jakarta-sans/latin-600.css'
import '@fontsource/plus-jakarta-sans/latin-700.css'
import '@fontsource/jetbrains-mono/latin-400.css'
import '@fontsource/jetbrains-mono/latin-500.css'
import './styles/index.css'

const windowLabel = (() => {
  try {
    return getCurrentWindow().label
  } catch {
    return 'main'
  }
})()

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
const syncTheme = () => {
  document.documentElement.classList.toggle('dark', darkQuery.matches)
}
syncTheme()
darkQuery.addEventListener('change', syncTheme)

const root = ReactDOM.createRoot(document.getElementById('root') as HTMLElement)

if (windowLabel === 'screenshot') {
  // 截图浮层先渲染，翻译就绪后再补文案，避免等待 i18n 阻塞首帧
  // 截图窗口整体透明，避免首帧黑屏（见 .screenshot-window 样式）
  document.documentElement.classList.add('screenshot-window')
  root.render(
    <React.StrictMode>
      <TooltipProvider>
        <ScreenshotOverlay />
      </TooltipProvider>
    </React.StrictMode>,
  )
  void initI18n()
} else if (windowLabel === 'drag-panel') {
  document.documentElement.classList.add('drag-panel-window')
  root.render(<DragPanel />)
  void initI18n()
} else if (windowLabel.startsWith('pin-')) {
  root.render(
    <TooltipProvider>
      <PinWindow />
    </TooltipProvider>,
  )
} else {
  void initI18n().finally(() => {
    // 不用 StrictMode：开发模式会把挂载 effect 双调用，回收站等重数据页面被拉取两次
    root.render(<App />)
  })
}

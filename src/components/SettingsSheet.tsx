import { useEffect, useState, type ReactNode } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { confirm, open as pickDirectory } from '@tauri-apps/plugin-dialog'
import { getCurrentWindow } from '@tauri-apps/api/window'
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from '@tauri-apps/plugin-autostart'
import {
  Bell,
  Check,
  Copy,
  Cpu,
  Info,
  Keyboard,
  Minus,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Square,
  X,
} from 'lucide-react'
import { isSoundEnabled, setSoundEnabled } from '../lib/sound'
import { version as APP_VERSION } from '../../package.json'

const SWIFTUI_SMOOTH = { type: 'spring' as const, stiffness: 300, damping: 20 }
const isAndroid = /Android/i.test(navigator.userAgent)

const APP_NAME = '局域快传'

type PageKey = 'general' | 'notification' | 'shortcuts' | 'login' | 'account' | 'about'

const NAV: { key: PageKey; label: string; icon: typeof Settings2 }[] = [
  { key: 'general', label: '通用', icon: SlidersHorizontal },
  { key: 'notification', label: '消息通知', icon: Bell },
  { key: 'shortcuts', label: '快捷键', icon: Keyboard },
  { key: 'login', label: '基本设置', icon: Settings2 },
  { key: 'account', label: '设备信息', icon: Cpu },
  { key: 'about', label: '关于', icon: Info },
]

const TITLES: Record<PageKey, string> = {
  general: '通用',
  notification: '消息通知',
  shortcuts: '快捷键',
  login: '基本设置',
  account: '设备信息',
  about: '关于',
}

function safeWindow() {
  try {
    return getCurrentWindow()
  } catch {
    return null
  }
}

const minimizeWindow = () => {
  void safeWindow()?.minimize().catch(() => {})
}

const toggleMaximize = () => {
  const win = safeWindow()
  if (!win) return
  void win
    .isMaximized()
    .then((maximized) => (maximized ? win.unmaximize() : win.maximize()))
    .catch(() => {})
}

interface SettingsSheetProps {
  open: boolean
  nickname: string
  deviceCode: string
  downloadDir: string
  onClose: () => void
  onSave: (path: string, nickname: string) => Promise<void>
  onReset: () => void
  onOpenDir: () => void
}

function QqRow({
  label,
  hint,
  children,
}: {
  label: string
  hint?: string
  children: ReactNode
}) {
  return (
    <div className="qq-row">
      <div className="qq-row-copy">
        <div className="qq-row-title">{label}</div>
        {hint && <div className="qq-row-hint">{hint}</div>}
      </div>
      <div className="qq-row-control">{children}</div>
    </div>
  )
}

function QqCard({ children }: { children: ReactNode }) {
  return <div className="qq-card">{children}</div>
}

function QqSwitch({
  checked,
  label,
  onChange,
}: {
  checked: boolean
  label: string
  onChange: (value: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      className={`qq-switch${checked ? ' on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span />
    </button>
  )
}

export default function SettingsSheet({
  open,
  nickname,
  deviceCode,
  downloadDir,
  onClose,
  onSave,
  onReset,
  onOpenDir,
}: SettingsSheetProps) {
  const [page, setPage] = useState<PageKey>('general')
  const [path, setPath] = useState(downloadDir)
  const [name, setName] = useState(nickname)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [sound, setSound] = useState(isSoundEnabled)
  const [autoStart, setAutoStart] = useState(false)

  useEffect(() => {
    if (open) {
      setPath(downloadDir)
      setName(nickname)
      setError('')
      setCopied(false)
      setSound(isSoundEnabled())
      isAutostartEnabled()
        .then(setAutoStart)
        .catch(() => setAutoStart(false))
    }
  }, [open, downloadDir, nickname])

  useEffect(() => {
    if (!open) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose])

  const chooseFolder = async () => {
    try {
      const selected = await pickDirectory({
        directory: true,
        multiple: false,
        title: '选择接收文件夹',
      })
      if (typeof selected === 'string') {
        setPath(selected)
        setError('')
      }
    } catch (err) {
      setError(String(err))
    }
  }

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(deviceCode)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    } catch {
      setError('复制失败，请手动选择设备码')
    }
  }

  const saveSettings = async (nextPath = path, nextName = name) => {
    const trimmedName = nextName.trim()
    const trimmedPath = nextPath.trim()
    if (!trimmedName) {
      setError('昵称不能为空')
      return
    }
    if (trimmedName.length > 16) {
      setError('昵称最多 16 个字符')
      return
    }
    if (!trimmedPath) {
      setError('请填写接收目录')
      return
    }
    if (trimmedName === nickname && trimmedPath === downloadDir) return
    setSaving(true)
    try {
      await onSave(trimmedPath, trimmedName)
      setError('')
    } catch (err) {
      setError(String(err))
    } finally {
      setSaving(false)
    }
  }

  const toggleAutoStart = async (value: boolean) => {
    setAutoStart(value)
    try {
      if (value) await enableAutostart()
      else await disableAutostart()
    } catch (err) {
      setAutoStart(!value)
      setError(String(err))
    }
  }

  const handleReset = async () => {
    try {
      const ok = await confirm('确定要重置应用吗？将清除昵称、接收目录、聊天记录与设备标识，并自动重启应用。', {
        title: '重置应用',
        kind: 'warning',
      })
      if (ok) onReset()
    } catch (err) {
      setError(String(err))
    }
  }

  const generalPage = (
    <>
      <h2 className="qq-section-title">文件</h2>
      <QqCard>
        <QqRow label="接收文件保存位置" hint="修改后自动生效">
          <span className="qq-inline">
            <input
              className="qq-input"
              aria-label="接收文件保存位置"
              value={path}
              disabled={saving}
              onChange={(event) => setPath(event.target.value)}
              onBlur={() => void saveSettings()}
            />
            {!isAndroid && (
              <button type="button" className="qq-outline-btn" onClick={() => void chooseFolder()}>
                选择
              </button>
            )}
          </span>
        </QqRow>
        <QqRow label="打开接收目录">
          <button type="button" className="qq-outline-btn" onClick={onOpenDir}>
            打开
          </button>
        </QqRow>
      </QqCard>
    </>
  )

  const otherPages: Record<Exclude<PageKey, 'general'>, ReactNode> = {
    notification: (
      <>
        <h2 className="qq-section-title">消息提醒</h2>
        <QqCard>
          <QqRow label="消息声音" hint="收到其他设备消息时播放轻柔提示音">
            <QqSwitch
              label="消息声音"
              checked={sound}
              onChange={(value) => {
                setSound(value)
                setSoundEnabled(value)
              }}
            />
          </QqRow>
        </QqCard>
      </>
    ),
    shortcuts: (
      <>
        <h2 className="qq-section-title">常用快捷键</h2>
        <QqCard>
          <QqRow label="发送消息">
            <span className="qq-readonly">Enter</span>
          </QqRow>
          <QqRow label="关闭设置">
            <span className="qq-readonly">Esc</span>
          </QqRow>
        </QqCard>
      </>
    ),
    login: (
      <>
        <h2 className="qq-section-title">基本设置</h2>
        <QqCard>
          <QqRow label="显示昵称" hint="局域网内的其他设备会看到这个名字">
            <input
              className="qq-input"
              aria-label="显示昵称"
              value={name}
              maxLength={16}
              disabled={saving}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => void saveSettings()}
            />
          </QqRow>
          {!isAndroid && (
            <QqRow label="开机启动" hint="登录系统后自动运行应用">
              <QqSwitch label="开机启动" checked={autoStart} onChange={(v) => void toggleAutoStart(v)} />
            </QqRow>
          )}
        </QqCard>
      </>
    ),
    account: (
      <>
        <h2 className="qq-section-title">设备信息</h2>
        <QqCard>
          <QqRow label="本机设备码" hint="用于确认和区分局域网中的不同设备">
            <span className="qq-inline">
              <code className="qq-code">{deviceCode}</code>
              <button type="button" className="qq-outline-btn" onClick={() => void copyCode()}>
                {copied ? <Check size={13} /> : <Copy size={13} />}
                {copied ? '已复制' : '复制'}
              </button>
            </span>
          </QqRow>
        </QqCard>
      </>
    ),
    about: (
      <>
        <h2 className="qq-section-title">关于</h2>
        <QqCard>
          <QqRow label="应用名称">
            <span className="qq-readonly">{APP_NAME}</span>
          </QqRow>
          <QqRow label="应用介绍">
            <span className="qq-readonly">局域网文件传输工具</span>
          </QqRow>
          <QqRow label="版本">
            <span className="qq-readonly">{APP_VERSION}</span>
          </QqRow>
          <QqRow label="重置应用" hint="清除本地配置与聊天记录，重启后恢复初始状态">
            <button type="button" className="qq-danger-btn" onClick={() => void handleReset()}>
              <RotateCcw size={13} />
              重置
            </button>
          </QqRow>
        </QqCard>
      </>
    ),
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="qq-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={SWIFTUI_SMOOTH}
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose()
          }}
        >
          <motion.section
            className="qq-page"
            role="dialog"
            aria-modal="true"
            aria-label="设置"
            initial={{ y: -16, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: -16, opacity: 0 }}
            transition={SWIFTUI_SMOOTH}
          >
            <div className="qq-window-controls" data-tauri-drag-region>
              <button
                type="button"
                className="qq-window-btn"
                aria-label="最小化窗口"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={minimizeWindow}
              >
                <Minus size={14} />
              </button>
              <button
                type="button"
                className="qq-window-btn"
                aria-label="最大化窗口"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={toggleMaximize}
              >
                <Square size={11} />
              </button>
              <button
                type="button"
                className="qq-window-btn close"
                aria-label="关闭设置"
                onMouseDown={(event) => event.stopPropagation()}
                onClick={onClose}
              >
                <X size={15} />
              </button>
            </div>

            <aside className="qq-nav">
              <nav className="qq-nav-list" aria-label="设置分类">
                {NAV.map(({ key, label, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    className={`qq-nav-item${page === key ? ' active' : ''}`}
                    aria-current={page === key ? 'page' : undefined}
                    onClick={() => setPage(key)}
                  >
                    <span className="qq-nav-icon">
                      <Icon size={18} strokeWidth={1.8} />
                    </span>
                    <span className="qq-nav-label">{label}</span>
                  </button>
                ))}
              </nav>
            </aside>

            <div className="qq-main">
              <header className="qq-head" data-tauri-drag-region>
                <h1>{TITLES[page]}</h1>
              </header>

              <div className="qq-body">
                {error && <div className="qq-error">{error}</div>}
                {page === 'general' ? generalPage : otherPages[page]}
              </div>
            </div>
          </motion.section>
        </motion.div>
      )}
    </AnimatePresence>
  )
}

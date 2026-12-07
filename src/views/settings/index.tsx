import { useEffect, useState, type ReactNode } from 'react'
import { listen } from '@tauri-apps/api/event'
import { confirm, open as pickDirectory } from '@tauri-apps/plugin-dialog'
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from '@tauri-apps/plugin-autostart'
import {
  Check,
  Copy,
  Download,
  Info,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { api } from '../../lib/api'
import { isAccessAlertEnabled, setAccessAlertEnabled } from '../../lib/accessAlert'
import { isSoundEnabled, setSoundEnabled } from '../../lib/sound'
import type { PcUpdateInfo } from '../../types'
import { version as APP_VERSION } from '../../../package.json'

const isAndroid = /Android/i.test(navigator.userAgent)

const APP_NAME = '文龙局域网传输'

type PageKey = 'general' | 'about'

const NAV: { key: PageKey; label: string; icon: typeof SlidersHorizontal }[] = [
  { key: 'general', label: '通用', icon: SlidersHorizontal },
  { key: 'about', label: '关于', icon: Info },
]

const TITLES: Record<PageKey, string> = {
  general: '通用',
  about: '关于',
}

interface SettingsViewProps {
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

export default function SettingsView({
  open,
  nickname,
  deviceCode,
  downloadDir,
  onClose,
  onSave,
  onReset,
  onOpenDir,
}: SettingsViewProps) {
  const [page, setPage] = useState<PageKey>('general')
  const [path, setPath] = useState(downloadDir)
  const [name, setName] = useState(nickname)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const [sound, setSound] = useState(isSoundEnabled)
  const [accessAlert, setAccessAlert] = useState(isAccessAlertEnabled)
  const [autoStart, setAutoStart] = useState(false)
  const [contextMenu, setContextMenu] = useState(true)
  const [updateInfo, setUpdateInfo] = useState<PcUpdateInfo | null>(null)
  const [updateChecked, setUpdateChecked] = useState(false)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateMessage, setUpdateMessage] = useState('')

  useEffect(() => {
    if (open) {
      setPath(downloadDir)
      setName(nickname)
      setError('')
      setCopied(false)
      setSound(isSoundEnabled())
      setAccessAlert(isAccessAlertEnabled())
      isAutostartEnabled()
        .then(setAutoStart)
        .catch(() => setAutoStart(false))
    }
  }, [open, downloadDir, nickname])

  useEffect(() => {
    if (!open || isAndroid) return
    api
      .getConfig()
      .then((config) => setContextMenu(config.contextMenuEnabled))
      .catch(() => {})
  }, [open])

  useEffect(() => {
    if (!open || isAndroid) return
    setUpdateInfo(null)
    setUpdateChecked(false)
    setUpdateMessage('')
    let cancelled = false
    void api
      .checkUpdate()
      .then((info) => {
        if (cancelled) return
        setUpdateInfo(info)
        setUpdateChecked(true)
      })
      .catch(() => {
        if (!cancelled) setUpdateChecked(true)
      })
    return () => {
      cancelled = true
    }
  }, [open])

  useEffect(() => {
    if (!open || isAndroid) return
    let unlisten: (() => void) | undefined
    void listen<{ transferred: number; total: number; stage: string }>('update-progress', (event) => {
      if (event.payload.stage === 'downloading' && event.payload.total > 0) {
        const percent = Math.min(100, Math.round((event.payload.transferred / event.payload.total) * 100))
        setUpdateMessage(`正在下载更新 ${percent}%`)
      } else if (event.payload.stage === 'restarting') {
        setUpdateMessage('下载完成，正在重启应用…')
      }
    }).then((stop) => {
      unlisten = stop
    })
    return () => unlisten?.()
  }, [open])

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
        await saveSettings(selected, name)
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

  const toggleContextMenu = async (value: boolean) => {
    setContextMenu(value)
    try {
      await api.setContextMenu(value)
    } catch (err) {
      setContextMenu(!value)
      setError(String(err))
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

  const handleCheckUpdate = async () => {
    setUpdateBusy(true)
    setUpdateMessage('正在检查更新…')
    try {
      const info = await api.checkUpdate()
      setUpdateInfo(info)
      setUpdateChecked(true)
      setUpdateMessage(info ? '' : '当前已是最新版本')
    } catch (err) {
      setUpdateMessage(String(err))
    } finally {
      setUpdateBusy(false)
    }
  }

  const handleInstallUpdate = async () => {
    if (!updateInfo) return
    setUpdateBusy(true)
    setUpdateMessage('正在准备更新…')
    try {
      await api.installUpdate(updateInfo)
    } catch (err) {
      setUpdateMessage(String(err))
      setUpdateBusy(false)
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
        <QqRow label="接收文件保存位置">
          <span className="qq-inline">
            <input
              className="qq-input"
              aria-label="接收文件保存位置"
              value={path}
              disabled={saving}
              onChange={(event) => setPath(event.target.value)}
              onBlur={(event) => void saveSettings(event.currentTarget.value, name)}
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

      <h2 className="qq-section-title">消息提醒</h2>
      <QqCard>
        <QqRow label="消息声音">
          <QqSwitch
            label="消息声音"
            checked={sound}
            onChange={(value) => {
              setSound(value)
              setSoundEnabled(value)
            }}
          />
        </QqRow>
        <QqRow
          label="访问请求自动提醒"
          hint="收到远程访问请求时自动打开窗口、震动并置顶，仅当前请求生效"
        >
          <QqSwitch
            label="访问请求自动提醒"
            checked={accessAlert}
            onChange={(value) => {
              setAccessAlert(value)
              setAccessAlertEnabled(value)
            }}
          />
        </QqRow>
      </QqCard>

      <h2 className="qq-section-title">基本设置</h2>
      <QqCard>
        <QqRow label="显示昵称">
          <input
            className="qq-input"
            aria-label="显示昵称"
            value={name}
            maxLength={16}
            disabled={saving}
            onChange={(event) => setName(event.target.value)}
            onBlur={(event) => void saveSettings(path, event.currentTarget.value)}
          />
        </QqRow>
        {!isAndroid && (
          <QqRow label="右键分享菜单" hint="在文件右键菜单中显示「分享到其他设备」">
            <QqSwitch
              label="右键分享菜单"
              checked={contextMenu}
              onChange={(v) => void toggleContextMenu(v)}
            />
          </QqRow>
        )}
        {!isAndroid && (
          <QqRow label="开机启动">
            <QqSwitch label="开机启动" checked={autoStart} onChange={(v) => void toggleAutoStart(v)} />
          </QqRow>
        )}
      </QqCard>

      <h2 className="qq-section-title">设备信息</h2>
      <QqCard>
        <QqRow label="本机设备码">
          <span className="qq-inline">
            <code className="qq-code">{deviceCode}</code>
            <button type="button" className="qq-outline-btn" onClick={() => void copyCode()}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? '已复制' : '复制'}
            </button>
          </span>
        </QqRow>
      </QqCard>

      <h2 className="qq-section-title">其他</h2>
      <QqCard>
        <QqRow label="重置应用">
          <button type="button" className="qq-danger-btn" onClick={() => void handleReset()}>
            <RotateCcw size={13} />
            重置
          </button>
        </QqRow>
      </QqCard>
    </>
  )

  const aboutPage = (
    <>
      <h2 className="qq-section-title">关于</h2>
      <QqCard>
        <QqRow label="应用名称">
          <span className="qq-readonly">{APP_NAME}</span>
        </QqRow>
        <QqRow label="版本">
          <span className="qq-readonly">{APP_VERSION}</span>
        </QqRow>
        {!isAndroid && (
          <QqRow label="软件更新">
            <span className="qq-inline">
              <button
                type="button"
                className="qq-outline-btn"
                disabled={updateBusy}
                onClick={() => void handleCheckUpdate()}
              >
                {updateBusy ? '请稍候…' : '检查更新'}
              </button>
              {updateInfo && (
                <button
                  type="button"
                  className="qq-outline-btn"
                  disabled={updateBusy}
                  onClick={() => void handleInstallUpdate()}
                >
                  <Download size={13} />
                  安装 {updateInfo.version}
                </button>
              )}
            </span>
          </QqRow>
        )}
        {updateInfo && (
          <QqRow label="更新内容">
            <span className="qq-readonly qq-stack">
              <span>版本 {updateInfo.version}</span>
              {updateInfo.releaseNotes.map((note, index) => (
                <span key={`${note}-${index}`} className="qq-row-hint">{note}</span>
              ))}
            </span>
          </QqRow>
        )}
        {updateMessage && <QqRow label="更新状态"><span className="qq-row-hint">{updateMessage}</span></QqRow>}
        {!updateInfo && updateChecked && !updateMessage && (
          <QqRow label="更新状态"><span className="qq-readonly">当前已是最新版本</span></QqRow>
        )}
      </QqCard>
    </>
  )

  return (
    <>
      {open && (
        <div
          className="qq-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose()
          }}
        >
          <section
            className="qq-page"
            role="dialog"
            aria-modal="true"
            aria-label="设置"
          >
            <div className="qq-window-controls">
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
              <header className="qq-head">
                <h1>{TITLES[page]}</h1>
              </header>

              <div className="qq-body">
                {error && <div className="qq-error">{error}</div>}
                {page === 'about' ? aboutPage : generalPage}
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  )
}

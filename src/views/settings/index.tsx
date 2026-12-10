import {
  useEffect,
  useState,
  type ReactNode,
} from 'react'
import { listenShared as listen } from '../../lib/tauriEvents'
import { confirm, open as pickDirectory } from '@tauri-apps/plugin-dialog'
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from '@tauri-apps/plugin-autostart'
import {
  Check,
  Copy,
  Database,
  Download,
  Info,
  Keyboard,
  Languages,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import { api } from '../../lib/api'
import { isAccessAlertEnabled, setAccessAlertEnabled } from '../../lib/accessAlert'
import { isSoundEnabled, setSoundEnabled } from '../../lib/sound'
import { useLang, useT } from '../../i18n'
import type { PcUpdateInfo } from '../../types'
import { version as APP_VERSION } from '../../../package.json'
import DataPanel from './DataPanel'

const isAndroid = /Android/i.test(navigator.userAgent)

const DEFAULT_HOTKEY = 'F3'
const MODIFIER_KEYS = ['Control', 'Shift', 'Alt', 'Meta']

function keyLabel(event: KeyboardEvent): string | null {
  const code = event.code
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code
  const map: Record<string, string> = {
    Space: 'Space',
    Tab: 'Tab',
    Enter: 'Enter',
    PrintScreen: 'PrintScreen',
    Insert: 'Insert',
    Delete: 'Delete',
    Home: 'Home',
    End: 'End',
    PageUp: 'PageUp',
    PageDown: 'PageDown',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    Backquote: '`',
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Backslash: '\\',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
  }
  return map[code] ?? null
}

/** 把键盘事件转成 "Ctrl+Shift+A" 形式的快捷键文本，无法成键时返回 null */
function hotkeyFromEvent(event: KeyboardEvent): string | null {
  const mods: string[] = []
  if (event.ctrlKey) mods.push('Ctrl')
  if (event.altKey) mods.push('Alt')
  if (event.shiftKey) mods.push('Shift')
  if (event.metaKey) mods.push('Win')
  const label = keyLabel(event)
  if (!label) return null
  return [...mods, label].join('+')
}

const MAX_HOTKEY_KEYS = 3

type PageKey = 'general' | 'shortcuts' | 'data' | 'language' | 'about'

const NAV: { key: PageKey; labelKey: string; icon: typeof SlidersHorizontal }[] = [
  { key: 'general', labelKey: 'settings.nav.general', icon: SlidersHorizontal },
  { key: 'shortcuts', labelKey: 'settings.nav.shortcuts', icon: Keyboard },
  { key: 'data', labelKey: 'settings.nav.data', icon: Database },
  { key: 'language', labelKey: 'settings.nav.language', icon: Languages },
  { key: 'about', labelKey: 'settings.nav.about', icon: Info },
]

const TITLE_KEYS: Record<PageKey, string> = {
  general: 'settings.title.general',
  shortcuts: 'settings.title.shortcuts',
  data: 'settings.title.data',
  language: 'settings.title.language',
  about: 'settings.title.about',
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
  onOpenTranslations: () => void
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
    <div className="settings-row">
      <div className="settings-row-copy">
        <div className="settings-row-title">{label}</div>
        {hint && <div className="settings-row-hint">{hint}</div>}
      </div>
      <div className="settings-row-control">{children}</div>
    </div>
  )
}

function QqCard({ children }: { children: ReactNode }) {
  return <div className="settings-card">{children}</div>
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
      className={`settings-switch${checked ? ' on' : ''}`}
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
  onOpenTranslations,
}: SettingsViewProps) {
  const t = useT()
  const [lang, setLang] = useLang()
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
  const [hotkey, setHotkey] = useState(DEFAULT_HOTKEY)
  const [draft, setDraft] = useState(DEFAULT_HOTKEY)
  const [recording, setRecording] = useState(false)
  const [globalEnabled, setGlobalEnabled] = useState(true)
  const [updateInfo, setUpdateInfo] = useState<PcUpdateInfo | null>(null)
  const [updateChecked, setUpdateChecked] = useState(false)
  const [updateBusy, setUpdateBusy] = useState(false)
  const [updateMessage, setUpdateMessage] = useState('')

  useEffect(() => {
    if (!open) {
      setRecording(false)
      return
    }
    setPath(downloadDir)
    setName(nickname)
    setError('')
    setCopied(false)
    setSound(isSoundEnabled())
    setAccessAlert(isAccessAlertEnabled())
    setRecording(false)
    isAutostartEnabled()
      .then(setAutoStart)
      .catch(() => setAutoStart(false))
  }, [open, downloadDir, nickname])

  useEffect(() => {
    if (!open || isAndroid) return
    api
      .getConfig()
      .then((config) => {
        setContextMenu(config.contextMenuEnabled)
        if (config.screenshotHotkey) {
          setHotkey(config.screenshotHotkey)
          setDraft(config.screenshotHotkey)
        }
        setGlobalEnabled(config.screenshotEnabled)
      })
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
        setUpdateMessage(t('settings.update.downloading', { percent }))
      } else if (event.payload.stage === 'restarting') {
        setUpdateMessage(t('settings.update.restarting'))
      }
    }).then((stop) => {
      unlisten = stop
    })
    return () => unlisten?.()
  }, [open])

  const commitHotkey = async (next: string) => {
    if (!next || next === hotkey) return
    try {
      await api.setScreenshotHotkey(next)
      setHotkey(next)
      setDraft(next)
      setError('')
    } catch (err) {
      setError(String(err))
      setDraft(hotkey)
    }
  }

  const toggleGlobal = async (value: boolean) => {
    setGlobalEnabled(value)
    try {
      await api.setScreenshotEnabled(value)
      setError('')
    } catch (err) {
      setGlobalEnabled(!value)
      setError(String(err))
    }
  }

  const setRecordingMode = async (recording: boolean) => {
    try {
      await api.setScreenshotHotkeyRecording(recording)
    } catch (err) {
      setError(String(err))
    }
  }

  useEffect(() => {
    if (!open || isAndroid) return
    if (!recording) return
    // 结束录制（失焦、Esc、关闭设置）时恢复全局热键
    return () => {
      void api.setScreenshotHotkeyRecording(false).catch(() => {})
    }
  }, [open, recording])

  const handleHotkeyKeyDown = (event: KeyboardEvent) => {
    if (!recording) return
    // 录制期间拦截按键所有阶段，取消 F5、Tab、Alt 菜单等默认行为
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    if (event.key === 'Escape') {
      // 取消录制，保持原快捷键
      setRecording(false)
      setDraft(hotkey)
      return
    }
    if (MODIFIER_KEYS.includes(event.key)) return
    const next = hotkeyFromEvent(event)
    if (!next) return
    if (next.split('+').length > MAX_HOTKEY_KEYS) {
      setError(t('settings.hotkey.tooManyKeys'))
      return
    }
    setDraft(next)
    setError('')
  }

  useEffect(() => {
    if (!recording) return
    const blockDefault = (event: KeyboardEvent) => {
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
    }
    window.addEventListener('keydown', handleHotkeyKeyDown, true)
    window.addEventListener('keyup', blockDefault, true)
    window.addEventListener('keypress', blockDefault, true)
    return () => {
      window.removeEventListener('keydown', handleHotkeyKeyDown, true)
      window.removeEventListener('keyup', blockDefault, true)
      window.removeEventListener('keypress', blockDefault, true)
    }
  }, [recording, hotkey])

  useEffect(() => {
    if (!open) return
    const handleKey = (event: KeyboardEvent) => {
      if (recording) return
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [open, onClose, recording])

  const chooseFolder = async () => {
    try {
      const selected = await pickDirectory({
        directory: true,
        multiple: false,
        title: t('settings.pickFolder'),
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
      setError(t('settings.copyFailed'))
    }
  }

  const saveSettings = async (nextPath = path, nextName = name) => {
    const trimmedName = nextName.trim()
    const trimmedPath = nextPath.trim()
    if (!trimmedName) {
      setError(t('settings.nicknameEmpty'))
      return
    }
    if (trimmedName.length > 16) {
      setError(t('settings.nicknameTooLong'))
      return
    }
    if (!trimmedPath) {
      setError(t('settings.pathEmpty'))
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
    setUpdateMessage(t('settings.update.checking'))
    try {
      const info = await api.checkUpdate()
      setUpdateInfo(info)
      setUpdateChecked(true)
      setUpdateMessage(info ? '' : t('settings.about.upToDate'))
    } catch (err) {
      setUpdateMessage(String(err))
    } finally {
      setUpdateBusy(false)
    }
  }

  const handleInstallUpdate = async () => {
    if (!updateInfo) return
    setUpdateBusy(true)
    setUpdateMessage(t('settings.update.preparing'))
    try {
      await api.installUpdate(updateInfo)
    } catch (err) {
      setUpdateMessage(String(err))
      setUpdateBusy(false)
    }
  }

  const handleReset = async () => {
    try {
      const ok = await confirm(t('settings.resetConfirm'), {
        title: t('settings.resetApp'),
        kind: 'warning',
      })
      if (ok) onReset()
    } catch (err) {
      setError(String(err))
    }
  }

  const generalPage = (
    <>
      <h2 className="settings-section-title">{t('settings.section.files')}</h2>
      <QqCard>
        <QqRow label={t('settings.savePath')}>
          <span className="settings-inline">
            <input
              className="settings-input"
              aria-label={t('settings.savePath')}
              value={path}
              disabled={saving}
              onChange={(event) => setPath(event.target.value)}
              onBlur={(event) => void saveSettings(event.currentTarget.value, name)}
            />
            {!isAndroid && (
              <button type="button" className="settings-outline-btn" onClick={() => void chooseFolder()}>
                {t('common.choose')}
              </button>
            )}
          </span>
        </QqRow>
        <QqRow label={t('settings.openDownloadDir')}>
          <button type="button" className="settings-outline-btn" onClick={onOpenDir}>
            {t('common.open')}
          </button>
        </QqRow>
      </QqCard>

      <h2 className="settings-section-title">{t('settings.section.reminders')}</h2>
      <QqCard>
        <QqRow label={t('settings.sound')}>
          <QqSwitch
            label={t('settings.sound')}
            checked={sound}
            onChange={(value) => {
              setSound(value)
              setSoundEnabled(value)
            }}
          />
        </QqRow>
        <QqRow label={t('settings.accessAlert')}>
          <QqSwitch
            label={t('settings.accessAlert')}
            checked={accessAlert}
            onChange={(value) => {
              setAccessAlert(value)
              setAccessAlertEnabled(value)
            }}
          />
        </QqRow>
      </QqCard>

      <h2 className="settings-section-title">{t('settings.section.basic')}</h2>
      <QqCard>
        <QqRow label={t('settings.nickname')}>
          <input
            className="settings-input"
            aria-label={t('settings.nickname')}
            value={name}
            maxLength={16}
            disabled={saving}
            onChange={(event) => setName(event.target.value)}
            onBlur={(event) => void saveSettings(path, event.currentTarget.value)}
          />
        </QqRow>
        {!isAndroid && (
          <QqRow label={t('settings.contextMenu')}>
            <QqSwitch
              label={t('settings.contextMenu')}
              checked={contextMenu}
              onChange={(v) => void toggleContextMenu(v)}
            />
          </QqRow>
        )}
        {!isAndroid && (
          <QqRow label={t('settings.autostart')}>
            <QqSwitch
              label={t('settings.autostart')}
              checked={autoStart}
              onChange={(v) => void toggleAutoStart(v)}
            />
          </QqRow>
        )}
      </QqCard>

      <h2 className="settings-section-title">{t('settings.section.device')}</h2>
      <QqCard>
        <QqRow label={t('settings.deviceCode')}>
          <span className="settings-inline">
            <code className="settings-code">{deviceCode}</code>
            <button type="button" className="settings-outline-btn" onClick={() => void copyCode()}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? t('common.copied') : t('common.copy')}
            </button>
          </span>
        </QqRow>
      </QqCard>

      <h2 className="settings-section-title">{t('settings.section.other')}</h2>
      <QqCard>
        <QqRow label={t('settings.resetApp')}>
          <button type="button" className="settings-danger-btn" onClick={() => void handleReset()}>
            <RotateCcw size={13} />
            {t('common.reset')}
          </button>
        </QqRow>
      </QqCard>
    </>
  )

  const shortcutsPage = (
    <>
      <h2 className="settings-section-title">{t('settings.section.shortcuts')}</h2>
      <QqCard>
        <QqRow label={t('settings.hotkey.global')} hint={t('settings.hotkey.globalHint')}>
          <QqSwitch
            label={t('settings.hotkey.global')}
            checked={globalEnabled}
            onChange={(value) => void toggleGlobal(value)}
          />
        </QqRow>
        <QqRow
          label={t('settings.hotkey.screenshot')}
          hint={
            recording
              ? t('settings.hotkey.recording')
              : globalEnabled
                ? t('settings.hotkey.screenshotHint')
                : t('settings.hotkey.disabledHint')
          }
        >
          <span className={`settings-hotkey-field${recording ? ' recording' : ''}`}>
            <div
              className={`settings-hotkey-input${globalEnabled ? '' : ' disabled'}${
                recording && !draft ? ' is-placeholder' : ''
              }`}
              role="textbox"
              aria-label={t('settings.hotkey.screenshot')}
              aria-disabled={!globalEnabled}
              tabIndex={globalEnabled ? 0 : -1}
              onFocus={() => {
                if (!globalEnabled) return
                setError('')
                setDraft('')
                setRecording(true)
                void setRecordingMode(true)
              }}
              onBlur={() => {
                if (!recording) return
                setRecording(false)
                void commitHotkey(draft)
              }}
            >
              {recording ? draft || t('settings.hotkey.rerecord') : hotkey}
            </div>
            {globalEnabled && !recording && hotkey !== DEFAULT_HOTKEY && (
              <button
                type="button"
                className="settings-hotkey-clear"
                aria-label={t('settings.hotkey.reset')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => {
                  setDraft(DEFAULT_HOTKEY)
                  void commitHotkey(DEFAULT_HOTKEY)
                }}
              >
                <X size={11} />
              </button>
            )}
          </span>
        </QqRow>
      </QqCard>
    </>
  )

  const aboutPage = (
    <>
      <h2 className="settings-section-title">{t('settings.nav.about')}</h2>
      <QqCard>
        <QqRow label={t('settings.about.appName')}>
          <span className="settings-readonly">{t('app.name')}</span>
        </QqRow>
        <QqRow label={t('settings.about.version')}>
          <span className="settings-readonly">{APP_VERSION}</span>
        </QqRow>
        {!isAndroid && (
          <QqRow label={t('settings.about.softwareUpdate')}>
            <span className="settings-inline">
              <button
                type="button"
                className="settings-outline-btn"
                disabled={updateBusy}
                onClick={() => void handleCheckUpdate()}
              >
                {updateBusy ? t('settings.about.wait') : t('settings.about.checkUpdate')}
              </button>
              {updateInfo && (
                <button
                  type="button"
                  className="settings-outline-btn"
                  disabled={updateBusy}
                  onClick={() => void handleInstallUpdate()}
                >
                  <Download size={13} />
                  {t('settings.about.install', { version: updateInfo.version })}
                </button>
              )}
            </span>
          </QqRow>
        )}
        {updateInfo && (
          <QqRow label={t('settings.about.releaseNotes')}>
            <span className="settings-readonly settings-stack">
              <span>{t('settings.about.versionLine', { version: updateInfo.version })}</span>
              {updateInfo.releaseNotes.map((note, index) => (
                <span key={`${note}-${index}`} className="settings-row-hint">{note}</span>
              ))}
            </span>
          </QqRow>
        )}
        {updateMessage && (
          <QqRow label={t('settings.about.status')}>
            <span className="settings-row-hint">{updateMessage}</span>
          </QqRow>
        )}
        {!updateInfo && updateChecked && !updateMessage && (
          <QqRow label={t('settings.about.status')}>
            <span className="settings-readonly">{t('settings.about.upToDate')}</span>
          </QqRow>
        )}
      </QqCard>
    </>
  )

  const languagePage = (
    <>
      <h2 className="settings-section-title">{t('settings.section.language')}</h2>
      <QqCard>
        <QqRow label={t('settings.language')} hint={t('settings.languageHint')}>
          <span className="settings-inline">
            <button
              type="button"
              className="settings-outline-btn"
              disabled={lang === 'zh-CN'}
              onClick={() => setLang('zh-CN')}
            >
              {t('settings.languageZh')}
            </button>
            <button
              type="button"
              className="settings-outline-btn"
              disabled={lang === 'en-US'}
              onClick={() => setLang('en-US')}
            >
              {t('settings.languageEn')}
            </button>
          </span>
        </QqRow>
      </QqCard>

      <h2 className="settings-section-title">{t('settings.section.translation')}</h2>
      <QqCard>
        <QqRow
          label={t('settings.translationManager')}
          hint={t('settings.translationManagerHint')}
        >
          <button type="button" className="settings-outline-btn" onClick={onOpenTranslations}>
            {t('common.open')}
          </button>
        </QqRow>
      </QqCard>
    </>
  )

  return (
    <>
      {open && (
        <div
          className="settings-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose()
          }}
        >
          <section
            className="settings-page"
            role="dialog"
            aria-modal="true"
            aria-label={t('settings.dialogTitle')}
          >
            <div className="settings-window-controls">
              <button
                type="button"
                className="settings-window-btn close"
                aria-label={t('settings.close')}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={onClose}
              >
                <X size={15} />
              </button>
            </div>

            <aside className="settings-nav">
              <nav className="settings-nav-list" aria-label={t('settings.sectionsAria')}>
                {NAV.filter((item) => !isAndroid || item.key !== 'data').map(
                  ({ key, labelKey, icon: Icon }) => (
                  <button
                    key={key}
                    type="button"
                    className={`settings-nav-item${page === key ? ' active' : ''}`}
                    aria-current={page === key ? 'page' : undefined}
                    onClick={() => setPage(key)}
                  >
                    <span className="settings-nav-icon">
                      <Icon size={18} strokeWidth={1.8} />
                    </span>
                    <span className="settings-nav-label">{t(labelKey)}</span>
                  </button>
                ))}
              </nav>
            </aside>

            <div className="settings-main">
              <header className="settings-head">
                <h1>{t(TITLE_KEYS[page])}</h1>
              </header>

              <div className="settings-body">
                {error && <div className="settings-error">{error}</div>}
{page === 'data' ? <DataPanel onReset={onReset} /> : page === 'about' ? aboutPage : page === 'language' ? languagePage : page === 'shortcuts' ? shortcutsPage : generalPage}
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  )
}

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

const isAndroid = /Android/i.test(navigator.userAgent)

type PageKey = 'general' | 'language' | 'about'

const NAV: { key: PageKey; labelKey: string; icon: typeof SlidersHorizontal }[] = [
  { key: 'general', labelKey: 'settings.nav.general', icon: SlidersHorizontal },
  { key: 'language', labelKey: 'settings.nav.language', icon: Languages },
  { key: 'about', labelKey: 'settings.nav.about', icon: Info },
]

const TITLE_KEYS: Record<PageKey, string> = {
  general: 'settings.title.general',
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
        setUpdateMessage(t('settings.update.downloading', { percent }))
      } else if (event.payload.stage === 'restarting') {
        setUpdateMessage(t('settings.update.restarting'))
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
      <h2 className="qq-section-title">{t('settings.section.files')}</h2>
      <QqCard>
        <QqRow label={t('settings.savePath')}>
          <span className="qq-inline">
            <input
              className="qq-input"
              aria-label={t('settings.savePath')}
              value={path}
              disabled={saving}
              onChange={(event) => setPath(event.target.value)}
              onBlur={(event) => void saveSettings(event.currentTarget.value, name)}
            />
            {!isAndroid && (
              <button type="button" className="qq-outline-btn" onClick={() => void chooseFolder()}>
                {t('common.choose')}
              </button>
            )}
          </span>
        </QqRow>
        <QqRow label={t('settings.openDownloadDir')}>
          <button type="button" className="qq-outline-btn" onClick={onOpenDir}>
            {t('common.open')}
          </button>
        </QqRow>
      </QqCard>

      <h2 className="qq-section-title">{t('settings.section.reminders')}</h2>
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

      <h2 className="qq-section-title">{t('settings.section.basic')}</h2>
      <QqCard>
        <QqRow label={t('settings.nickname')}>
          <input
            className="qq-input"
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

      <h2 className="qq-section-title">{t('settings.section.device')}</h2>
      <QqCard>
        <QqRow label={t('settings.deviceCode')}>
          <span className="qq-inline">
            <code className="qq-code">{deviceCode}</code>
            <button type="button" className="qq-outline-btn" onClick={() => void copyCode()}>
              {copied ? <Check size={13} /> : <Copy size={13} />}
              {copied ? t('common.copied') : t('common.copy')}
            </button>
          </span>
        </QqRow>
      </QqCard>

      <h2 className="qq-section-title">{t('settings.section.other')}</h2>
      <QqCard>
        <QqRow label={t('settings.resetApp')}>
          <button type="button" className="qq-danger-btn" onClick={() => void handleReset()}>
            <RotateCcw size={13} />
            {t('common.reset')}
          </button>
        </QqRow>
      </QqCard>
    </>
  )

  const aboutPage = (
    <>
      <h2 className="qq-section-title">{t('settings.nav.about')}</h2>
      <QqCard>
        <QqRow label={t('settings.about.appName')}>
          <span className="qq-readonly">{t('app.name')}</span>
        </QqRow>
        <QqRow label={t('settings.about.version')}>
          <span className="qq-readonly">{APP_VERSION}</span>
        </QqRow>
        {!isAndroid && (
          <QqRow label={t('settings.about.softwareUpdate')}>
            <span className="qq-inline">
              <button
                type="button"
                className="qq-outline-btn"
                disabled={updateBusy}
                onClick={() => void handleCheckUpdate()}
              >
                {updateBusy ? t('settings.about.wait') : t('settings.about.checkUpdate')}
              </button>
              {updateInfo && (
                <button
                  type="button"
                  className="qq-outline-btn"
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
            <span className="qq-readonly qq-stack">
              <span>{t('settings.about.versionLine', { version: updateInfo.version })}</span>
              {updateInfo.releaseNotes.map((note, index) => (
                <span key={`${note}-${index}`} className="qq-row-hint">{note}</span>
              ))}
            </span>
          </QqRow>
        )}
        {updateMessage && (
          <QqRow label={t('settings.about.status')}>
            <span className="qq-row-hint">{updateMessage}</span>
          </QqRow>
        )}
        {!updateInfo && updateChecked && !updateMessage && (
          <QqRow label={t('settings.about.status')}>
            <span className="qq-readonly">{t('settings.about.upToDate')}</span>
          </QqRow>
        )}
      </QqCard>
    </>
  )

  const languagePage = (
    <>
      <h2 className="qq-section-title">{t('settings.section.language')}</h2>
      <QqCard>
        <QqRow label={t('settings.language')} hint={t('settings.languageHint')}>
          <span className="qq-inline">
            <button
              type="button"
              className="qq-outline-btn"
              disabled={lang === 'zh-CN'}
              onClick={() => setLang('zh-CN')}
            >
              {t('settings.languageZh')}
            </button>
            <button
              type="button"
              className="qq-outline-btn"
              disabled={lang === 'en-US'}
              onClick={() => setLang('en-US')}
            >
              {t('settings.languageEn')}
            </button>
          </span>
        </QqRow>
      </QqCard>

      <h2 className="qq-section-title">{t('settings.section.translation')}</h2>
      <QqCard>
        <QqRow
          label={t('settings.translationManager')}
          hint={t('settings.translationManagerHint')}
        >
          <button type="button" className="qq-outline-btn" onClick={onOpenTranslations}>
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
          className="qq-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget) onClose()
          }}
        >
          <section
            className="qq-page"
            role="dialog"
            aria-modal="true"
            aria-label={t('settings.dialogTitle')}
          >
            <div className="qq-window-controls">
              <button
                type="button"
                className="qq-window-btn close"
                aria-label={t('settings.close')}
                onMouseDown={(event) => event.stopPropagation()}
                onClick={onClose}
              >
                <X size={15} />
              </button>
            </div>

            <aside className="qq-nav">
              <nav className="qq-nav-list" aria-label={t('settings.sectionsAria')}>
                {NAV.map(({ key, labelKey, icon: Icon }) => (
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
                    <span className="qq-nav-label">{t(labelKey)}</span>
                  </button>
                ))}
              </nav>
            </aside>

            <div className="qq-main">
              <header className="qq-head">
                <h1>{t(TITLE_KEYS[page])}</h1>
              </header>

              <div className="qq-body">
                {error && <div className="qq-error">{error}</div>}
{page === 'about' ? aboutPage : page === 'language' ? languagePage : generalPage}
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  )
}

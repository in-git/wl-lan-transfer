import { useEffect, useState } from 'react'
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
import { version as APP_VERSION } from '../../../package.json'
import DataPanel from './DataPanel'
import { DEFAULT_HOTKEY, useScreenshotHotkey } from './useScreenshotHotkey'
import { useAppUpdate } from './useAppUpdate'
import { QqCard, QqRow, QqSwitch, isAndroid } from './ui'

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
  const [storeBuild, setStoreBuild] = useState(false)

  const {
    hotkey,
    draft,
    recording,
    globalEnabled,
    setRecording,
    setDraft,
    commitHotkey,
    toggleGlobal,
    setRecordingMode,
    applyConfig,
  } = useScreenshotHotkey({ open, onError: setError })

  const {
    updateInfo,
    updateChecked,
    updateBusy,
    updateMessage,
    handleCheckUpdate,
    handleInstallUpdate,
  } = useAppUpdate({ open: open && !storeBuild })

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
    api
      .isStoreBuild()
      .then(setStoreBuild)
      .catch(() => setStoreBuild(false))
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
        applyConfig(config)
      })
      .catch(() => {})
  }, [open, applyConfig])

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
        {!isAndroid && !storeBuild && (
          <QqRow label={t('settings.contextMenu')}>
            <QqSwitch
              label={t('settings.contextMenu')}
              checked={contextMenu}
              onChange={(v) => void toggleContextMenu(v)}
            />
          </QqRow>
        )}
        {!isAndroid && !storeBuild && (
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
        {!isAndroid && !storeBuild && (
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
        {!storeBuild && updateInfo && (
          <QqRow label={t('settings.about.releaseNotes')}>
            <span className="settings-readonly settings-stack">
              <span>{t('settings.about.versionLine', { version: updateInfo.version })}</span>
              {updateInfo.releaseNotes.map((note, index) => (
                <span key={`${note}-${index}`} className="settings-row-hint">{note}</span>
              ))}
            </span>
          </QqRow>
        )}
        {!storeBuild && updateMessage && (
          <QqRow label={t('settings.about.status')}>
            <span className="settings-row-hint">{updateMessage}</span>
          </QqRow>
        )}
        {!storeBuild && !updateInfo && updateChecked && !updateMessage && (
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

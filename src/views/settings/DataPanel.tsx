import { useCallback, useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { listenShared as listen } from '../../lib/tauriEvents'
import { confirm, open, save } from '@tauri-apps/plugin-dialog'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import type { BackupInfo, DataUsage, ImportPreview } from '../../types'

type Progress = { stage: string; transferred: number; total: number }

type IncludeKey = 'history' | 'notes' | 'trust' | 'files'

const INCLUDE_KEYS: { key: IncludeKey; label: string }[] = [
  { key: 'history', label: 'settings.data.includeHistory' },
  { key: 'notes', label: 'settings.data.includeNotes' },
  { key: 'trust', label: 'settings.data.includeTrust' },
  { key: 'files', label: 'settings.data.includeFiles' },
]

function collectLocalStorage(): Record<string, string> {
  const out: Record<string, string> = {}
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index)
    if (key && key.startsWith('lanlink.')) {
      out[key] = localStorage.getItem(key) ?? ''
    }
  }
  return out
}

function applyLocalStorage(data: Record<string, string>, replace: boolean) {
  if (replace) {
    const stale = Object.keys(localStorage).filter((key) => key.startsWith('lanlink.'))
    stale.forEach((key) => localStorage.removeItem(key))
  }
  Object.entries(data || {}).forEach(([key, value]) => localStorage.setItem(key, value))
}

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${unit === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`
}

function formatTime(ms: number): string {
  if (!ms) return '—'
  const date = new Date(ms)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`
}

interface DataPanelProps {
  onReset: () => void
}

export default function DataPanel({ onReset }: DataPanelProps) {
  const t = useT()
  const [usage, setUsage] = useState<DataUsage | null>(null)
  const [include, setInclude] = useState<Record<IncludeKey, boolean>>({
    history: true,
    notes: true,
    trust: true,
    files: true,
  })
  const [password, setPassword] = useState('')
  const [passwordConfirm, setPasswordConfirm] = useState('')
  const [busy, setBusy] = useState<'' | 'export' | 'import' | 'restore'>('')
  const [percent, setPercent] = useState(0)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [importPath, setImportPath] = useState('')
  const [importPassword, setImportPassword] = useState('')
  const [mode, setMode] = useState<'replace' | 'merge'>('replace')
  const [restartMessage, setRestartMessage] = useState('')
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const refresh = useCallback(() => {
    api
      .dataUsage()
      .then(setUsage)
      .catch(() => {})
    api
      .listBackups()
      .then(setBackups)
      .catch(() => {})
  }, [])

  useEffect(() => {
    refresh()
  }, [refresh])

  useEffect(() => {
    let stop: (() => void) | undefined
    void listen<Progress>('backup://progress', (event) => {
      const { transferred, total } = event.payload
      if (total > 0) {
        setPercent(Math.min(100, Math.round((transferred / total) * 100)))
      }
    }).then((fn) => {
      stop = fn
    })
    return () => stop?.()
  }, [])

  const estimate = usage
    ? usage.dataBytes + (include.files ? usage.fileBytes : 0)
    : 0

  const handleExport = async () => {
    setError('')
    setNotice('')
    setRestartMessage('')
    if (password.length < 8) {
      setError(t('settings.data.passwordShort'))
      return
    }
    if (password !== passwordConfirm) {
      setError(t('settings.data.passwordMismatch'))
      return
    }
    try {
      const now = new Date()
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
        now.getDate(),
      ).padStart(2, '0')}`
      const target = await save({
        defaultPath: `LanLink-${stamp}.lanlink.zip`,
        filters: [{ name: 'LanLink backup', extensions: ['zip'] }],
      })
      if (typeof target !== 'string') return
      setBusy('export')
      setPercent(0)
      const result = await api.exportData(
        target,
        password,
        {
          includeHistory: include.history,
          includeNotes: include.notes,
          includeTrust: include.trust,
          includeFiles: include.files,
        },
        collectLocalStorage(),
      )
      setNotice(t('settings.data.exportDone', { path: result.path }))
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy('')
      setPercent(0)
      refresh()
    }
  }

  const handleChooseImport = async () => {
    setError('')
    setNotice('')
    setRestartMessage('')
    try {
      const selected = await open({
        multiple: false,
        filters: [{ name: 'LanLink backup', extensions: ['zip'] }],
      })
      if (typeof selected !== 'string') return
      const info = await api.previewImport(selected)
      setImportPath(selected)
      setPreview(info)
      setImportPassword('')
      setMode('replace')
    } catch (err) {
      setError(String(err))
    }
  }

  const handleStartImport = async () => {
    if (!preview) return
    setError('')
    if (preview.encrypted && !importPassword) {
      setError(t('settings.data.needPassword'))
      return
    }
    setBusy('import')
    setPercent(0)
    try {
      const result = await api.importData(
        importPath,
        preview.encrypted ? importPassword : null,
        mode,
        collectLocalStorage(),
      )
      applyLocalStorage(result.localStorage, mode === 'replace' && result.hasLocalStorage)
      setPreview(null)
      setNotice('')
      setRestartMessage(t('settings.data.importDone'))
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy('')
      setPercent(0)
      refresh()
    }
  }

  const handleRestore = async (info: BackupInfo) => {
    setError('')
    setNotice('')
    setRestartMessage('')
    const ok = await confirm(t('settings.data.restoreConfirm'), { kind: 'warning' })
    if (!ok) return
    setBusy('restore')
    setPercent(0)
    try {
      const result = await api.restoreBackup(info.name, collectLocalStorage())
      applyLocalStorage(result.localStorage, result.hasLocalStorage)
      setRestartMessage(t('settings.data.restoreDone'))
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy('')
      setPercent(0)
      refresh()
    }
  }

  const handleReset = async () => {
    const ok = await confirm(t('settings.resetConfirm'), {
      title: t('settings.resetApp'),
      kind: 'warning',
    })
    if (ok) onReset()
  }

  const statusText =
    busy === 'export'
      ? t('settings.data.exporting', { percent })
      : busy === 'import'
        ? t('settings.data.importing', { percent })
        : busy === 'restore'
          ? t('settings.data.restoring', { percent })
          : ''

  return (
    <>
      {error && !preview && <div className="settings-error">{error}</div>}
      {notice && <div className="data-notice">{notice}</div>}
      {restartMessage && (
        <div className="data-restart">
          <span className="settings-row-hint">{restartMessage}</span>
          <button type="button" className="settings-outline-btn" onClick={() => void api.restartApp()}>
            {t('settings.data.restartNow')}
          </button>
        </div>
      )}

      <h2 className="settings-section-title">{t('settings.section.data')}</h2>
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-title">{t('settings.data.export')}</div>
            <div className="settings-row-hint">{t('settings.data.exportHint')}</div>
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-title">{t('settings.data.range')}</div>
            {include.files && (
              <div className="settings-row-hint">{t('settings.data.includeFilesHint')}</div>
            )}
          </div>
          <div className="settings-row-control data-checks">
            {INCLUDE_KEYS.map(({ key, label }) => (
              <label className="data-check" key={key}>
                <input
                  type="checkbox"
                  checked={include[key]}
                  disabled={!!busy}
                  onChange={(event) =>
                    setInclude((current) => ({ ...current, [key]: event.target.checked }))
                  }
                />
                <span>{t(label)}</span>
              </label>
            ))}
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-title">{t('settings.data.advancedOptions')}</div>
            <div className="settings-row-hint">{t('settings.data.passwordHint')}</div>
          </div>
          <div className="settings-row-control">
            <button
              type="button"
              className="settings-outline-btn"
              disabled={!!busy}
              onClick={() => setAdvancedOpen((open) => !open)}
            >
              {advancedOpen ? t('settings.data.collapse') : t('settings.data.expand')}
            </button>
          </div>
        </div>
        {advancedOpen && (
          <>
            <div className="settings-row">
              <div className="settings-row-copy">
                <div className="settings-row-title">{t('settings.data.password')}</div>
              </div>
              <div className="settings-row-control">
                <input
                  className="settings-input data-password-input"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  disabled={!!busy}
                  onChange={(event) => setPassword(event.target.value)}
                />
              </div>
            </div>
            <div className="settings-row">
              <div className="settings-row-copy">
                <div className="settings-row-title">{t('settings.data.passwordConfirm')}</div>
              </div>
              <div className="settings-row-control">
                <input
                  className="settings-input data-password-input"
                  type="password"
                  autoComplete="new-password"
                  value={passwordConfirm}
                  disabled={!!busy}
                  onChange={(event) => setPasswordConfirm(event.target.value)}
                />
              </div>
            </div>
          </>
        )}
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-hint">
              {t('settings.data.estimate', { size: formatSize(estimate) })}
            </div>
          </div>
          <div className="settings-row-control">
            <button
              type="button"
              className="settings-outline-btn"
              disabled={!!busy}
              onClick={() => void handleExport()}
            >
              {busy === 'export' ? statusText : t('settings.data.exportAction')}
            </button>
          </div>
        </div>
      </div>

      <h2 className="settings-section-title">{t('settings.data.import')}</h2>
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-hint">{t('settings.data.importHint')}</div>
          </div>
          <div className="settings-row-control">
            <button
              type="button"
              className="settings-outline-btn"
              disabled={!!busy}
              onClick={() => void handleChooseImport()}
            >
              {t('settings.data.importAction')}
            </button>
          </div>
        </div>
      </div>

      <h2 className="settings-section-title">{t('settings.data.backups')}</h2>
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-hint">{t('settings.data.backupsHint')}</div>
          </div>
        </div>
        {backups.length === 0 ? (
          <div className="settings-row">
            <span className="settings-readonly">{t('settings.data.empty')}</span>
          </div>
        ) : (
          backups.map((item) => (
            <div className="settings-row" key={item.name}>
              <div className="settings-row-copy">
                <div className="settings-row-title">{formatTime(item.createdAt)}</div>
                <div className="settings-row-hint">{formatSize(item.size)}</div>
              </div>
              <div className="settings-row-control">
                <button
                  type="button"
                  className="settings-outline-btn"
                  disabled={!!busy}
                  onClick={() => void handleRestore(item)}
                >
                  {busy === 'restore' ? statusText : t('settings.data.restore')}
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <h2 className="settings-section-title">{t('settings.section.other')}</h2>
      <div className="settings-card">
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-title">{t('settings.resetApp')}</div>
            <div className="settings-row-hint">{t('settings.resetConfirm')}</div>
          </div>
          <div className="settings-row-control">
            <button
              type="button"
              className="settings-danger-btn"
              disabled={!!busy}
              onClick={() => void handleReset()}
            >
              <RotateCcw size={13} />
              {t('common.reset')}
            </button>
          </div>
        </div>
      </div>

      {preview && (
        <div
          className="data-modal-backdrop"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) setPreview(null)
          }}
        >
          <div className="data-modal" role="dialog" aria-modal="true">
            <h3>{t('settings.data.importTitle')}</h3>
            <div className="data-modal-summary">
              <div>
                {t('settings.data.importSummary', {
                  name: preview.deviceName || preview.deviceId,
                  time: formatTime(preview.exportedAt),
                })}
              </div>
              <div>
                {t('settings.data.importStats', {
                  messages: preview.messages,
                  files: preview.files,
                })}
              </div>
              <div className="settings-row-hint">
                {formatSize(preview.fileBytes)}
                {preview.encrypted ? ` · ${t('settings.data.encrypted')}` : ''}
              </div>
            </div>
            {error && <div className="settings-error">{error}</div>}
            {preview.encrypted && (
              <input
                className="settings-input data-modal-input"
                type="password"
                autoFocus
                autoComplete="current-password"
                placeholder={t('settings.data.password')}
                value={importPassword}
                onChange={(event) => setImportPassword(event.target.value)}
              />
            )}
            <div className="data-mode-group" role="radiogroup" aria-label={t('settings.data.mode')}>
              {(['replace', 'merge'] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  role="radio"
                  aria-checked={mode === value}
                  className={`data-mode${mode === value ? ' active' : ''}`}
                  disabled={!!busy}
                  onClick={() => setMode(value)}
                >
                  <span className="data-mode-title">
                    {t(value === 'replace' ? 'settings.data.modeReplace' : 'settings.data.modeMerge')}
                  </span>
                  <span className="data-mode-hint">
                    {t(
                      value === 'replace'
                        ? 'settings.data.modeReplaceHint'
                        : 'settings.data.modeMergeHint',
                    )}
                  </span>
                </button>
              ))}
            </div>
            <div className="data-modal-actions">
              <button
                type="button"
                className="settings-outline-btn"
                disabled={!!busy}
                onClick={() => setPreview(null)}
              >
                {t('settings.data.cancel')}
              </button>
              <button
                type="button"
                className="data-primary-btn"
                disabled={busy === 'import'}
                onClick={() => void handleStartImport()}
              >
                {busy === 'import' ? statusText : t('settings.data.startImport')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

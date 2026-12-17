import { useCallback, useEffect, useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { listenShared as listen } from '../../lib/tauriEvents'
import { confirm, open, save } from '@tauri-apps/plugin-dialog'
import { api } from '../../lib/api'
import { cn } from '../../lib/utils'
import { useT } from '../../i18n'
import type { BackupInfo, DataUsage, ImportPreview } from '../../types'
import ResetConfirmDialog from './ResetConfirmDialog'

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
  /** deleteFiles：重置确认弹窗里「删除所有文件」的勾选状态 */
  onReset: (deleteFiles: boolean) => void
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
  const [busy, setBusy] = useState<'' | 'export' | 'import' | 'restore'>('')
  const [percent, setPercent] = useState(0)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [backups, setBackups] = useState<BackupInfo[]>([])
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [importPath, setImportPath] = useState('')
  const [importPassword, setImportPassword] = useState('')
  const [resetOpen, setResetOpen] = useState(false)
  const [mode, setMode] = useState<'replace' | 'merge'>('replace')
  const [restartMessage, setRestartMessage] = useState('')
  const [tmpCleaning, setTmpCleaning] = useState(false)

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
    let disposed = false
    let stop: (() => void) | undefined
    void listen<Progress>('backup://progress', (event) => {
      const { transferred, total } = event.payload
      if (total > 0) {
        setPercent(Math.min(100, Math.round((transferred / total) * 100)))
      }
    }).then((fn) => {
      if (disposed) fn()
      else stop = fn
    })
    return () => {
      disposed = true
      stop?.()
    }
  }, [])

  const estimate = usage
    ? usage.dataBytes + (include.files ? usage.fileBytes : 0)
    : 0

  const handleExport = async () => {
    setError('')
    setNotice('')
    setRestartMessage('')
    try {
      const now = new Date()
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
        now.getDate(),
      ).padStart(2, '0')}`
      const target = await save({
        defaultPath: `WenlongFileTransfer-${stamp}.lanlink.zip`,
        filters: [{ name: 'Wenlong File Transfer backup', extensions: ['zip'] }],
      })
      if (typeof target !== 'string') return
      setBusy('export')
      setPercent(0)
      const result = await api.exportData(
        target,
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
        filters: [{ name: 'Wenlong File Transfer backup', extensions: ['zip'] }],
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

  const handleClearTmp = async () => {
    setError('')
    setTmpCleaning(true)
    try {
      await api.clearReceiveTmp()
      setNotice(t('ui.tmpCleared'))
    } catch (err) {
      setError(String(err))
    } finally {
      setTmpCleaning(false)
    }
  }

  const handleReset = () => {
    setResetOpen(true)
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
      {error &&
        !preview && (
          <div className="m-0 mb-4 ml-2.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}
      {notice && (
        <div className="mb-4 rounded-md bg-accent-soft px-3.5 py-2.5 text-[13px] text-foreground break-all">
          {notice}
        </div>
      )}
      {restartMessage && (
        <div className="mb-6 flex items-center justify-between gap-3 rounded-lg border border-settings-divider bg-settings-card px-4 py-3">
          <span className="settings-row-hint m-0">{restartMessage}</span>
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
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-title">{t('settings.data.range')}</div>
          </div>
          <div className="settings-row-control flex flex-wrap justify-end gap-x-4 gap-y-2 max-w-[420px]">
            {INCLUDE_KEYS.map(({ key, label }) => (
              <label
                className="inline-flex cursor-pointer select-none items-center gap-1.5 text-[13px] text-foreground"
                key={key}
              >
                <input
                  type="checkbox"
                  className="accent-primary"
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
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-title">{t('settings.data.import')}</div>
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
            <div className="settings-row-title">{t('ui.clearTmp')}</div>
            <div className="settings-row-hint">{t('ui.clearTmpDesc')}</div>
          </div>
          <div className="settings-row-control">
            <button
              type="button"
              className="settings-outline-btn"
              disabled={!!busy || tmpCleaning}
              onClick={() => void handleClearTmp()}
            >
              {t(tmpCleaning ? 'ui.cleaning' : 'ui.clearNow')}
            </button>
          </div>
        </div>
        <div className="settings-row">
          <div className="settings-row-copy">
            <div className="settings-row-title">{t('settings.resetApp')}</div>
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
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/32"
          onClick={(event) => {
            if (event.target === event.currentTarget && !busy) setPreview(null)
          }}
        >
          <div
            className="flex w-[420px] max-w-[calc(100vw-48px)] flex-col gap-3.5 rounded-xl bg-settings-card p-5 shadow-[0_20px_60px_rgba(0,0,0,0.28)]"
            role="dialog"
            aria-modal="true"
          >
            <h3 className="m-0 text-base font-semibold">{t('settings.data.importTitle')}</h3>
            <div className="flex flex-col gap-1 text-[13px] text-foreground">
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
              <div className="settings-row-hint m-0">
                {formatSize(preview.fileBytes)}
                {preview.encrypted ? ` · ${t('settings.data.encrypted')}` : ''}
              </div>
            </div>
            {error && (
              <div className="m-0 mb-4 ml-2.5 rounded-lg bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </div>
            )}
            {preview.encrypted && (
              <input
                className="settings-input w-full!"
                type="password"
                autoFocus
                autoComplete="current-password"
                placeholder={t('settings.data.password')}
                value={importPassword}
                onChange={(event) => setImportPassword(event.target.value)}
              />
            )}
            <div className="flex gap-2.5" role="radiogroup" aria-label={t('settings.data.mode')}>
              {(['replace', 'merge'] as const).map((value) => (
                <button
                  type="button"
                  key={value}
                  role="radio"
                  aria-checked={mode === value}
                  className={cn(
                    'flex flex-1 cursor-pointer flex-col gap-1 rounded-lg border! border-settings-divider! bg-transparent! px-3! py-2.5! text-left disabled:cursor-default disabled:opacity-60',
                    mode === value && 'border-primary! bg-accent-soft!',
                  )}
                  disabled={!!busy}
                  onClick={() => setMode(value)}
                >
                  <span className="text-[13px] font-semibold text-foreground">
                    {t(value === 'replace' ? 'settings.data.modeReplace' : 'settings.data.modeMerge')}
                  </span>
                  <span className="text-[11px] leading-[1.4] text-muted-foreground">
                    {t(
                      value === 'replace'
                        ? 'settings.data.modeReplaceHint'
                        : 'settings.data.modeMergeHint',
                    )}
                  </span>
                </button>
              ))}
            </div>
            <div className="flex justify-end gap-2">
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
                className="min-h-8 rounded-md bg-primary! px-3.5! text-[13px] font-semibold text-primary-foreground! disabled:cursor-default disabled:opacity-60"
                disabled={busy === 'import'}
                onClick={() => void handleStartImport()}
              >
                {busy === 'import' ? statusText : t('settings.data.startImport')}
              </button>
            </div>
          </div>
        </div>
      )}
      <ResetConfirmDialog
        open={resetOpen}
        onOpenChange={setResetOpen}
        onConfirm={(deleteFiles) => {
          setResetOpen(false)
          onReset(deleteFiles)
        }}
      />
    </>
  )
}

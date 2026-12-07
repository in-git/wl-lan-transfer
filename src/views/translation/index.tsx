import { useEffect, useMemo, useState } from 'react'
import { confirm, open as pickFile, save as pickSave } from '@tauri-apps/plugin-dialog'
import {
  ArrowLeft,
  Check,
  Download,
  Languages,
  Loader2,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { api } from '../../lib/api'
import { reloadI18n, useT } from '../../i18n'
import type { I18nRow } from '../../types'

interface TranslationViewProps {
  onBack: () => void
}

const emptyDraft: I18nRow = { key: '', module: '', zh: '', en: '' }

export default function TranslationView({ onBack }: TranslationViewProps) {
  const t = useT()
  const [rows, setRows] = useState<I18nRow[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [keyword, setKeyword] = useState('')
  const [module, setModule] = useState('')
  const [dirty, setDirty] = useState<Set<string>>(new Set())
  const [draft, setDraft] = useState<I18nRow | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    api
      .i18nLoad()
      .then((payload) => {
        if (alive) setRows(payload.rows)
      })
      .catch((err) => {
        if (alive) setError(String(err))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    if (!message) return
    const timer = window.setTimeout(() => setMessage(''), 3200)
    return () => window.clearTimeout(timer)
  }, [message])

  useEffect(() => {
    if (!error) return
    const timer = window.setTimeout(() => setError(''), 6000)
    return () => window.clearTimeout(timer)
  }, [error])

  const modules = useMemo(() => {
    const set = new Set<string>()
    rows.forEach((row) => {
      const name = (row.module ?? '').trim()
      if (name) set.add(name)
    })
    return Array.from(set).sort((a, b) => a.localeCompare(b))
  }, [rows])

  const filtered = useMemo(() => {
    const key = keyword.trim().toLowerCase()
    return rows.filter((row) => {
      const name = (row.module ?? '').trim()
      if (module && name !== module) return false
      if (!key) return true
      return (
        row.key.toLowerCase().includes(key) ||
        row.zh.toLowerCase().includes(key) ||
        row.en.toLowerCase().includes(key) ||
        name.toLowerCase().includes(key)
      )
    })
  }, [rows, keyword, module])

  const editRow = (key: string, patch: Partial<I18nRow>) => {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, ...patch } : row)))
    setDirty((prev) => {
      const next = new Set(prev)
      next.add(key)
      return next
    })
  }

  const saveDirty = async () => {
    if (dirty.size === 0) return
    setSaving(true)
    setError('')
    setMessage('')
    let saved = 0
    try {
      for (const key of dirty) {
        const row = rows.find((item) => item.key === key)
        if (!row) continue
        await api.i18nUpsertRow(row)
        saved += 1
      }
      await reloadI18n()
      setDirty(new Set())
      setMessage(t('translation.saved', { count: saved }))
    } catch (err) {
      setError(String(err))
    } finally {
      setSaving(false)
    }
  }

  const removeRow = async (row: I18nRow) => {
    try {
      const ok = await confirm(t('translation.deleteConfirm', { key: row.key }), {
        title: t('translation.delete'),
        kind: 'warning',
      })
      if (!ok) return
      setBusy(true)
      setError('')
      await api.i18nDeleteRow(row.key)
      setRows((prev) => prev.filter((item) => item.key !== row.key))
      setDirty((prev) => {
        const next = new Set(prev)
        next.delete(row.key)
        return next
      })
      await reloadI18n()
      setMessage(t('translation.deleted', { key: row.key }))
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }

  const addRow = async () => {
    if (!draft) return
    const key = draft.key.trim()
    if (!key) {
      setError(t('translation.keyRequired'))
      return
    }
    if (rows.some((row) => row.key === key)) {
      setError(t('translation.keyExists'))
      return
    }
    setBusy(true)
    setError('')
    try {
      await api.i18nUpsertRow({ ...draft, key, module: (draft.module ?? '').trim() })
      const payload = await api.i18nLoad()
      setRows(payload.rows)
      setDraft(null)
      await reloadI18n()
      setMessage(t('translation.added', { key }))
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleImport = async () => {
    try {
      const path = await pickFile({
        multiple: false,
        title: t('translation.import'),
        filters: [{ name: 'Excel', extensions: ['xlsx', 'xls'] }],
      })
      if (typeof path !== 'string') return
      setBusy(true)
      setError('')
      const result = await api.i18nImport(path)
      const payload = await api.i18nLoad()
      setRows(payload.rows)
      setDirty(new Set())
      await reloadI18n()
      setMessage(t('translation.imported', { added: result.added, updated: result.updated }))
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }

  const handleExport = async () => {
    try {
      const path = await pickSave({
        defaultPath: 'messages.xlsx',
        title: t('translation.export'),
        filters: [{ name: 'Excel', extensions: ['xlsx'] }],
      })
      if (typeof path !== 'string') return
      setBusy(true)
      setError('')
      await api.i18nExport(path)
      setMessage(t('translation.exported', { path }))
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="remote-module translation-module">
      <header className="remote-module-head">
        <div className="remote-module-title">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className="remote-module-back"
                aria-label={t('translation.back')}
                onClick={onBack}
              >
                <ArrowLeft size={16} />
              </button>
            </TooltipTrigger>
            <TooltipContent>{t('translation.back')}</TooltipContent>
          </Tooltip>
          <h1>{t('translation.title')}</h1>
        </div>
        <div className="remote-module-head-actions">
          <span className="remote-module-badge">
            <Languages size={15} />
            {t('translation.total', { count: filtered.length })}
          </span>
          <button
            type="button"
            className="translation-action"
            disabled={busy || saving}
            onClick={() => void handleImport()}
          >
            <Upload size={14} />
            {t('translation.import')}
          </button>
          <button
            type="button"
            className="translation-action"
            disabled={busy || saving}
            onClick={() => void handleExport()}
          >
            <Download size={14} />
            {t('translation.export')}
          </button>
          <button
            type="button"
            className="translation-action"
            disabled={busy || Boolean(draft)}
            onClick={() => {
              setError('')
              setDraft({ ...emptyDraft })
            }}
          >
            <Plus size={14} />
            {t('translation.add')}
          </button>
          <button
            type="button"
            className="translation-action primary"
            disabled={busy || saving || dirty.size === 0}
            onClick={() => void saveDirty()}
          >
            {saving ? <Loader2 size={14} className="spin" /> : <Check size={14} />}
            {dirty.size > 0 ? `${t('translation.save')} (${dirty.size})` : t('translation.save')}
          </button>
        </div>
      </header>

      <div className="translation-toolbar">
        <label className="translation-search">
          <Search size={14} />
          <input
            value={keyword}
            placeholder={t('translation.searchPlaceholder')}
            onChange={(event) => setKeyword(event.target.value)}
          />
        </label>
        <select
          className="translation-module-select"
          aria-label={t('translation.module')}
          value={module}
          onChange={(event) => setModule(event.target.value)}
        >
          <option value="">{t('translation.allModules')}</option>
          {modules.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </div>

      {message && <div className="translation-note success">{message}</div>}
      {error && <div className="translation-note error">{error}</div>}

      <div className="translation-list">
        {loading ? (
          <div className="translation-loading">
            <Loader2 size={18} className="spin" />
            {t('translation.loading')}
          </div>
        ) : (
          <>
            <div className="translation-grid translation-grid-head">
              <span>{t('translation.key')}</span>
              <span>{t('translation.module')}</span>
              <span>{t('translation.zh')}</span>
              <span>{t('translation.en')}</span>
              <span />
            </div>

            {draft && (
              <div className="translation-grid translation-grid-row translation-draft">
                <input
                  className="translation-field"
                  placeholder={t('translation.newKey')}
                  value={draft.key}
                  spellCheck={false}
                  onChange={(event) => setDraft({ ...draft, key: event.target.value })}
                />
                <input
                  className="translation-field"
                  placeholder={t('translation.module')}
                  value={draft.module}
                  spellCheck={false}
                  onChange={(event) => setDraft({ ...draft, module: event.target.value })}
                />
                <textarea
                  className="translation-field translation-area"
                  rows={1}
                  placeholder={t('translation.zh')}
                  value={draft.zh}
                  onChange={(event) => setDraft({ ...draft, zh: event.target.value })}
                />
                <textarea
                  className="translation-field translation-area"
                  rows={1}
                  placeholder={t('translation.en')}
                  value={draft.en}
                  onChange={(event) => setDraft({ ...draft, en: event.target.value })}
                />
                <div className="translation-row-actions">
                  <button
                    type="button"
                    className="translation-icon-btn"
                    aria-label={t('common.cancel')}
                    onClick={() => setDraft(null)}
                  >
                    <X size={14} />
                  </button>
                  <button
                    type="button"
                    className="translation-icon-btn confirm"
                    aria-label={t('common.confirm')}
                    disabled={busy}
                    onClick={() => void addRow()}
                  >
                    <Check size={14} />
                  </button>
                </div>
              </div>
            )}

            {filtered.map((row) => (
              <div
                key={row.key}
                className={`translation-grid translation-grid-row${dirty.has(row.key) ? ' dirty' : ''}`}
              >
                <code className="translation-key" title={row.key}>
                  {row.key}
                </code>
                <input
                  className="translation-field"
                  value={row.module ?? ''}
                  placeholder={t('translation.noModule')}
                  spellCheck={false}
                  onChange={(event) => editRow(row.key, { module: event.target.value })}
                />
                <textarea
                  className="translation-field translation-area"
                  rows={1}
                  value={row.zh}
                  title={row.zh}
                  onChange={(event) => editRow(row.key, { zh: event.target.value })}
                />
                <textarea
                  className="translation-field translation-area"
                  rows={1}
                  value={row.en}
                  title={row.en}
                  onChange={(event) => editRow(row.key, { en: event.target.value })}
                />
                <div className="translation-row-actions">
                  <button
                    type="button"
                    className="translation-icon-btn danger"
                    aria-label={t('translation.delete')}
                    disabled={busy || saving}
                    onClick={() => void removeRow(row)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}

            {filtered.length === 0 && !draft && (
              <div className="translation-empty">{t('translation.empty')}</div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

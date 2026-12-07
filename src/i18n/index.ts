import { useSyncExternalStore } from 'react'
import { api } from '../lib/api'
import type { I18nRow } from '../types'

export type Lang = 'zh-CN' | 'en-US'

const LANG_KEY = 'lanlink.lang'
const listeners = new Set<() => void>()

let lang = readInitialLang()
let dict = new Map<string, I18nRow>()
let version = 0
let filePath = ''

function readInitialLang(): Lang {
  const saved = localStorage.getItem(LANG_KEY)
  if (saved === 'zh-CN' || saved === 'en-US') return saved
  return 'zh-CN'
}

function emit() {
  version += 1
  listeners.forEach((listener) => listener())
}

function applyRows(rows: I18nRow[]) {
  dict = new Map(rows.filter((row) => row.key).map((row) => [row.key, row]))
  emit()
}

export function getLang(): Lang {
  return lang
}

export function getI18nPath(): string {
  return filePath
}

export function setLang(next: Lang) {
  if (next === lang) return
  lang = next
  localStorage.setItem(LANG_KEY, next)
  document.documentElement.lang = next
  emit()
  void api.i18nSetLang(next).catch(() => {})
}

export async function initI18n() {
  document.documentElement.lang = lang
  try {
    const payload = await api.i18nLoad()
    filePath = payload.path
    applyRows(payload.rows)
  } catch {
    // 浏览器预览或读取失败时使用代码内兜底文案
  }
  void api.i18nSetLang(lang).catch(() => {})
}

export async function reloadI18n() {
  const payload = await api.i18nLoad()
  filePath = payload.path
  applyRows(payload.rows)
  return payload
}

export function t(key: string, vars?: Record<string, string | number>): string {
  const row = dict.get(key)
  const zh = row?.zh?.trim()
  const en = row?.en?.trim()
  let text = lang === 'en-US' ? en || zh || key : zh || en || key
  if (vars) {
    text = text.replace(/\{(\w+)\}/g, (match, name: string) =>
      name in vars ? String(vars[name]) : match,
    )
  }
  return text
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useT() {
  useSyncExternalStore(subscribe, () => version, () => version)
  return t
}

export function useLang() {
  useSyncExternalStore(subscribe, () => lang, () => lang)
  return [lang, setLang] as const
}

import { useCallback, useEffect, useState } from 'react'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import { isAndroid } from './ui'

export const DEFAULT_HOTKEY = 'F3'
const MODIFIER_KEYS = ['Control', 'Shift', 'Alt', 'Meta']
const MAX_HOTKEY_KEYS = 3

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

interface UseScreenshotHotkeyOptions {
  open: boolean
  onError: (message: string) => void
}

/** 截图全局热键：开关 + 录制 + 持久化 */
export function useScreenshotHotkey({ open, onError }: UseScreenshotHotkeyOptions) {
  const t = useT()
  const [hotkey, setHotkey] = useState(DEFAULT_HOTKEY)
  const [draft, setDraft] = useState(DEFAULT_HOTKEY)
  const [recording, setRecording] = useState(false)
  const [globalEnabled, setGlobalEnabled] = useState(true)

  const commitHotkey = async (next: string) => {
    if (!next || next === hotkey) return
    try {
      await api.setScreenshotHotkey(next)
      setHotkey(next)
      setDraft(next)
      onError('')
    } catch (err) {
      onError(String(err))
      setDraft(hotkey)
    }
  }

  const toggleGlobal = async (value: boolean) => {
    setGlobalEnabled(value)
    try {
      await api.setScreenshotEnabled(value)
      onError('')
    } catch (err) {
      setGlobalEnabled(!value)
      onError(String(err))
    }
  }

  const setRecordingMode = async (recording: boolean) => {
    try {
      await api.setScreenshotHotkeyRecording(recording)
    } catch (err) {
      onError(String(err))
    }
  }

  /** 结束录制（失焦、Esc、关闭设置）时恢复全局热键 */
  useEffect(() => {
    if (!open || isAndroid) return
    if (!recording) return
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
      onError(t('settings.hotkey.tooManyKeys'))
      return
    }
    setDraft(next)
    onError('')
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recording, hotkey])

  /** 打开设置后应用后端配置中的热键与全局开关 */
  const applyConfig = useCallback(
    (config: { screenshotHotkey?: string; screenshotEnabled: boolean }) => {
      if (config.screenshotHotkey) {
        setHotkey(config.screenshotHotkey)
        setDraft(config.screenshotHotkey)
      }
      setGlobalEnabled(config.screenshotEnabled)
    },
    [],
  )

  return {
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
  }
}

import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { Check, Copy } from 'lucide-react'
import FileTypeIcon from './FileTypeIcon'
import { Button } from '../ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../ui/tooltip'
import { useT } from '../../i18n'

/** 已读取的文本预览，按文件路径缓存，避免重新挂载时重复请求 */
const textCache = new Map<string, string>()

/** 预览最多展示的行数 */
const PREVIEW_LINES = 5
const PREVIEW_BYTES = 8192

interface TextFileCardProps {
  path: string
  fileName?: string | null
  meta: ReactNode
  statusClassName?: string
  actions?: ReactNode
  children?: ReactNode
  draggable?: boolean
  onDragStart?: (event: DragEvent<HTMLDivElement>) => void
  onOpen?: () => void
}

/** 纯文本文件：纸页式正文预览 + 文件信息 */
export default function TextFileCard({
  path,
  fileName,
  meta,
  statusClassName,
  actions,
  children,
  draggable,
  onDragStart,
  onOpen,
}: TextFileCardProps) {
  const t = useT()
  const [text, setText] = useState<string | null>(() => textCache.get(path) ?? null)
  const rootRef = useRef<HTMLDivElement>(null)
  /** 卡片进入视口附近才读取文件，避免一次性发起大量 IPC */
  const [visible, setVisible] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  const clearCopyTimer = () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = null
    }
  }

  useEffect(() => {
    setCopied(false)
    clearCopyTimer()
  }, [path])

  useEffect(() => clearCopyTimer, [])

  useEffect(() => {
    setVisible(false)
    const element = rootRef.current
    if (!element || typeof IntersectionObserver === 'undefined') {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        setVisible(true)
        observer.disconnect()
      },
      { rootMargin: '300px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [path])

  useEffect(() => {
    if (!visible) return
    const cached = textCache.get(path)
    if (cached !== undefined) {
      setText(cached)
      return
    }
    setText(null)
    let cancelled = false
    invoke<string | null>('read_text_preview', { path, maxBytes: PREVIEW_BYTES })
      .then((raw) => {
        if (cancelled) return
        const clean = (raw ?? '').replace(/\uFFFD/g, '')
        textCache.set(path, clean)
        setText(clean)
      })
      .catch(() => {
        if (!cancelled) setText('')
      })
    return () => {
      cancelled = true
    }
  }, [path, visible])

  const lines = useMemo(() => {
    if (!text) return []
    const all = text
      .split(/\r\n|\r|\n/)
      .map((line) => line.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim())
      .filter(Boolean)
    if (!all.length) return []
    const preview = all.slice(0, PREVIEW_LINES)
    if (all.length > PREVIEW_LINES) {
      preview[preview.length - 1] = `${preview[preview.length - 1]}…`
    }
    return preview
  }, [text])

  const copyContent = async () => {
    let value = text ?? ''
    try {
      const response = await fetch(convertFileSrc(path))
      if (response.ok) value = await response.text()
    } catch {
      /* 读取失败时回退到已加载的预览内容 */
    }
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      const input = document.createElement('textarea')
      input.value = value
      input.style.position = 'fixed'
      input.style.opacity = '0'
      document.body.appendChild(input)
      input.select()
      document.execCommand('copy')
      input.remove()
    }
    setCopied(true)
    clearCopyTimer()
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null
      setCopied(false)
    }, 1500)
  }

  return (
    <div
      ref={rootRef}
      className="file-card kind-archive text-file-card"
      draggable={draggable}
      onDragStart={onDragStart}
      onClick={
        onOpen
          ? (event) => {
              if ((event.target as HTMLElement).closest('button, a, input, textarea')) return
              onOpen()
            }
          : undefined
      }
      role={onOpen ? 'button' : undefined}
      tabIndex={onOpen ? 0 : undefined}
      onKeyDown={
        onOpen
          ? (event) => {
              if (event.target !== event.currentTarget) return
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                onOpen()
              }
            }
          : undefined
      }
    >
      <div className="text-file-preview">
        {text === null ? (
          <div className="text-file-skeleton" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
        ) : (
          lines.map((line, index) => (
            <div className="text-file-line" key={index}>
              {line}
            </div>
          ))
        )}
      </div>
      <div className="text-file-foot">
        <div className="file-icon file-icon-mini text-file-icon">
          <FileTypeIcon fileName={fileName} size={18} />
        </div>
        <div className="text-file-info">
          <div className="file-name" title={fileName ?? ''}>
            {fileName ?? t('file.untitled')}
          </div>
          <div className={`file-sub${statusClassName ? ` ${statusClassName}` : ''}`}>{meta}</div>
        </div>
        {actions}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className={`file-icon-btn text-file-copy-btn${copied ? ' copied' : ''}`}
              aria-label={copied ? t('common.copied') : t('common.copy')}
              onClick={() => void copyContent()}
            >
              {copied ? <Check size={14} /> : <Copy size={14} />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>{copied ? t('common.copied') : t('common.copy')}</TooltipContent>
        </Tooltip>
      </div>
      {children}
    </div>
  )
}

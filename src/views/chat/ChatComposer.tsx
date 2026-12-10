import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { AlignLeft, Camera, ChevronDown, ChevronUp, Type, X } from 'lucide-react'
import { open } from '@tauri-apps/plugin-dialog'
import { convertFileSrc } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import FileTypeIcon from '../../components/file/FileTypeIcon'
import { IconPaperclip, IconSend } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { t as translate, useT } from '../../i18n'
import { api } from '../../lib/api'
import { fileExt, fileKind, formatSize } from '../../lib/format'
import { looksLikeMarkdown, markdownToHtml } from '../../lib/markdown'
import { sanitizeRichHtml, serializeRichHtml } from '../../lib/richHtml'
import { handlePasteFiles, type PendingFile } from './paste-files'
import type { ConversationTarget, DropRequest } from '../../types'

const HEIGHT_KEY = 'lanlink.composerHeight'
const MIN_HEIGHT = 120
// 输入框本体默认 200px，加上工具栏与内边距后容器约 262px
const DEFAULT_HEIGHT = 262

// 输入框级拖拽开关：PC 端富文本模式不需要接管 H5 拖拽事件。
// 关闭后拖拽交给窗口级 drop target 处理，避免在富文本输入框内直接内联图片。
const ENABLE_RICH_COMPOSER_DRAG_DROP = false

const readImageAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

const readClipboardImageFiles = (clipboard: DataTransfer | null): File[] => {
  if (!clipboard) return []
  const fromItems = Array.from(clipboard.items)
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file))
  if (fromItems.length) return fromItems
  return Array.from(clipboard.files).filter((file) => file.type.startsWith('image/'))
}

const focusRichInputAt = (el: HTMLDivElement, x?: number, y?: number) => {
  const selection = document.getSelection()
  if (x !== undefined && y !== undefined) {
    const range = document.caretRangeFromPoint?.(x, y)
    if (range && selection) {
      selection.removeAllRanges()
      selection.addRange(range)
    }
  }
  el.focus()
  if (selection?.anchorNode && !el.contains(selection.anchorNode)) {
    const end = document.createRange()
    end.selectNodeContents(el)
    end.collapse(false)
    selection.removeAllRanges()
    selection.addRange(end)
  }
}

const createComposerImage = (src: string): HTMLElement => {
  const wrapper = document.createElement('span')
  wrapper.className = 'composer-image-item'
  wrapper.contentEditable = 'false'

  const image = document.createElement('img')
  image.className = 'composer-image'
  image.src = src
  image.alt = translate('chat.imageAlt')
  image.draggable = false

  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'composer-image-remove'
  remove.contentEditable = 'false'
  remove.setAttribute('aria-label', translate('chat.removeImage'))

  wrapper.append(image, remove)
  return wrapper
}

const insertRichNode = (el: HTMLDivElement, node: Node, x?: number, y?: number) => {
  focusRichInputAt(el, x, y)
  const selection = document.getSelection()
  if (!selection || selection.rangeCount === 0) {
    el.append(node)
    return
  }
  const range = selection.getRangeAt(0)
  if (!el.contains(range.commonAncestorContainer)) {
    const end = document.createRange()
    end.selectNodeContents(el)
    end.collapse(false)
    selection.removeAllRanges()
    selection.addRange(end)
  }
  const target = selection.getRangeAt(0)
  target.deleteContents()
  target.insertNode(node)
  const after = document.createRange()
  after.setStartAfter(node)
  after.collapse(true)
  selection.removeAllRanges()
  selection.addRange(after)
}

const normalizeLocalPath = (value: string): string => {
  if (!value.toLowerCase().startsWith('file:///')) return value
  try {
    return decodeURIComponent(value.slice(8)).replace(/^\/([A-Za-z]:)/, '$1')
  } catch {
    return value.slice(8)
  }
}

interface ChatComposerProps {
  peer: ConversationTarget
  /** 外部文件是否悬停在输入框（composer）拖放区域 */
  dropOverComposer: boolean
  dropRequest?: DropRequest | null
  onSendText: (text: string, rich?: boolean) => void
  onSendFiles: (peerId: string, paths: string[]) => void
  onShowToast?: (msg: string) => void
}

export default function ChatComposer({
  peer,
  dropOverComposer,
  dropRequest,
  onSendText,
  onSendFiles,
  onShowToast,
}: ChatComposerProps) {
  const t = useT()
  const [text, setText] = useState('')
  const [richMode, setRichMode] = useState(false)
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(new Set())
  const [pastePreparing, setPastePreparing] = useState(false)
  const [previewsCollapsed, setPreviewsCollapsed] = useState(false)
  const [composerHeight, setComposerHeight] = useState(() => {
    const saved = Number(localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(saved) && saved >= MIN_HEIGHT ? Math.min(saved, 360) : DEFAULT_HEIGHT
  })
  const richInputRef = useRef<HTMLDivElement>(null)
  const heightRef = useRef(composerHeight)
  const drag = useRef<{ y: number; height: number } | null>(null)
  const stopDragRef = useRef<(() => void) | null>(null)
  const pendingFilesRef = useRef<PendingFile[]>([])
  const peerIdRef = useRef(peer.id)
  const pastePreparingRef = useRef(0)
  const handledDropIdRef = useRef(0)
  const richHtmlRef = useRef('')
  peerIdRef.current = peer.id
  pendingFilesRef.current = pendingFiles

  const syncRichComposer = () => {
    const el = richInputRef.current
    if (!el) return
    richHtmlRef.current = el.innerHTML
    setText(el.innerText.replace(/\n$/, ''))
  }

  const clearRichComposer = () => {
    richHtmlRef.current = ''
    if (richInputRef.current) richInputRef.current.innerHTML = ''
  }

  useEffect(() => {
    setText('')
    clearRichComposer()
    setPendingFiles([])
    pendingFilesRef.current = []
    setFailedThumbs(new Set())
    pastePreparingRef.current = 0
    setPastePreparing(false)
  }, [peer.id])

  const buildPending = async (paths: string[]): Promise<PendingFile[]> => {
    const seen = new Set(pendingFilesRef.current.map((f) => f.path))
    const added: PendingFile[] = []
    for (const rawPath of paths) {
      const p = normalizeLocalPath(rawPath)
      if (seen.has(p)) continue
      seen.add(p)
      const name = p.split(/[\\/]/).pop() ?? p
      const ext = fileExt(name).toLowerCase()
      const kind = fileKind(name)
      const isImage = kind === 'image'
      let size: number | undefined
      try {
        const s = await api.fileSize(p)
        if (s != null) size = s
      } catch { /* ignore */ }
      added.push({
        path: p,
        name,
        size,
        kind,
        ext,
        isImage,
        thumbSrc: isImage ? convertFileSrc(p) : undefined,
      })
    }
    return added
  }

  const beginPaste = () => {
    pastePreparingRef.current += 1
    setPastePreparing(true)
  }

  const endPaste = () => {
    pastePreparingRef.current = Math.max(0, pastePreparingRef.current - 1)
    if (pastePreparingRef.current === 0) setPastePreparing(false)
  }

  const appendPending = (incoming: PendingFile[], expectedPeerId: string) => {
    if (!incoming.length || peerIdRef.current !== expectedPeerId) return
    setPendingFiles((prev) => {
      const seen = new Set(prev.map((f) => f.path))
      const added = incoming.filter((f) => {
        if (seen.has(f.path)) return false
        seen.add(f.path)
        return true
      })
      if (!added.length) return prev
      const next = [...prev, ...added]
      pendingFilesRef.current = next
      return next
    })
  }

  const handleComposerDragOver = (event: ReactDragEvent<HTMLDivElement | HTMLTextAreaElement>) => {
    // 开关关闭时，富文本模式不处理输入框自身的 dragover，不拦截默认行为。
    if (richMode && !ENABLE_RICH_COMPOSER_DRAG_DROP) return
    const types = event.dataTransfer?.types
    if (!types) return
    if (types.includes('application/x-lanlink-files') || types.includes('Files')) {
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
  }

  const handleComposerDrop = (event: ReactDragEvent<HTMLDivElement | HTMLTextAreaElement>) => {
    // 开关关闭时，富文本模式不处理输入框自身的 drop，交由窗口级拖放逻辑处理。
    if (richMode && !ENABLE_RICH_COMPOSER_DRAG_DROP) return
    const transfer = event.dataTransfer
    if (!transfer) return
    const internal = transfer.types.includes('application/x-lanlink-files')
    const hasFiles =
      Array.from(transfer.items).some((item) => item.kind === 'file') ||
      (transfer.files?.length ?? 0) > 0
    const target = event.target as HTMLElement | null
    const isTextarea = target?.tagName === 'TEXTAREA'
    if (isTextarea) {
      console.log('[chat][textarea] drop dataTransfer', {
        types: Array.from(transfer.types),
        items: Array.from(transfer.items).map((item) => ({
          kind: item.kind,
          type: item.type,
        })),
        files: Array.from(transfer.files).map((file) => ({
          name: file.name,
          type: file.type,
          size: file.size,
        })),
        textPlain: transfer.getData('text/plain'),
        lanlinkFiles: transfer.getData('application/x-lanlink-files'),
        internal,
        hasFiles,
        richMode,
        currentText: text,
      })
    }
    if (!internal && !hasFiles) return
    event.preventDefault()
    event.stopPropagation()
    if (!peer.online) return

    // 事件开关：富文本直接内联图片，普通文本落盘副本并加入待发送区
    if (richMode) {
      const el = richInputRef.current
      if (!el) return
      const { clientX, clientY } = event
      focusRichInputAt(el, clientX, clientY)
      const imageFiles = Array.from(transfer.files).filter((file) => file.type.startsWith('image/'))
      void (async () => {
        const sources: string[] = []
        for (const file of imageFiles) {
          try {
            sources.push(await readImageAsDataUrl(file))
          } catch { /* ignore */ }
        }
        if (sources.length === 0 && internal) {
          try {
            const paths = JSON.parse(transfer.getData('application/x-lanlink-files')) as string[]
            if (Array.isArray(paths)) sources.push(...paths.map((path) => convertFileSrc(path)))
          } catch { /* ignore */ }
        }
        for (const src of sources) {
          insertRichNode(el, createComposerImage(src), clientX, clientY)
        }
        syncRichComposer()
      })()
      return
    }

    const handled = handlePasteFiles({
      clipboard: transfer,
      online: peer.online,
      expectedPeerId: peer.id,
      beginPaste,
      endPaste,
      buildPending,
      appendPending,
      showToast: onShowToast,
    })
    if (isTextarea) {
      console.log('[chat][textarea] handlePasteFiles result', {
        handled,
        internal,
        textAfter: text,
      })
    }
    if (handled || !internal) return

    // dataTransfer 里没有 File 对象时，退回用内部路径直接加入待发送区
    try {
      const paths = JSON.parse(transfer.getData('application/x-lanlink-files')) as string[]
      if (isTextarea) {
        console.log('[chat][textarea] fallback lanlink paths', paths)
      }
      if (!Array.isArray(paths) || paths.length === 0) return
      void (async () => {
        const added = await buildPending(paths)
        appendPending(added, peer.id)
        if (added.length > 0) onShowToast?.(t('chat.filesAdded', { count: added.length }))
      })()
    } catch { /* ignore */ }
  }

  const handleRichClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement
    const button = target.closest('.composer-image-remove')
    if (!button) return
    const item = button.closest('.composer-image-item')
    const el = richInputRef.current
    if (!item || !el?.contains(item)) return
    event.preventDefault()
    event.stopPropagation()
    item.remove()
    const hasMedia = Boolean(el.querySelector('img,hr,table,video,iframe'))
    const onlyBreaks = /^(?:<br\s*\/?>|<div><br\s*\/?><\/div>)*$/i.test(el.innerHTML.trim())
    if (!el.innerText.trim() && !hasMedia && onlyBreaks) clearRichComposer()
    else syncRichComposer()
  }

  const handleRichPaste = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const el = richInputRef.current
    const clipboard = event.clipboardData
    const html = clipboard?.getData('text/html') ?? ''
    const plain = clipboard?.getData('text/plain') ?? ''
    const images = readClipboardImageFiles(clipboard)
    if (el && images.length === 0 && looksLikeMarkdown(plain)) {
      event.preventDefault()
      focusRichInputAt(el)
      document.execCommand('insertHTML', false, markdownToHtml(plain))
      syncRichComposer()
      return
    }
    if (el && html) {
      event.preventDefault()
      focusRichInputAt(el)
      document.execCommand('insertHTML', false, sanitizeRichHtml(html))
      syncRichComposer()
      return
    }
    if (!el || images.length === 0) {
      const handled = handlePasteFiles({
        clipboard,
        online: peer.online,
        expectedPeerId: peer.id,
        beginPaste,
        endPaste,
        buildPending,
        appendPending,
        showToast: onShowToast,
      })
      if (handled) {
        event.preventDefault()
        return
      }
      event.preventDefault()
      if (plain) document.execCommand('insertText', false, plain)
      return
    }

    event.preventDefault()
    void (async () => {
      for (const file of images) {
        try {
          insertRichNode(el, createComposerImage(await readImageAsDataUrl(file)))
        } catch { /* ignore */ }
      }
      syncRichComposer()
    })()
  }

  useEffect(() => {
    if (!dropRequest || dropRequest.id === handledDropIdRef.current) return
    if (dropRequest.peerId !== peer.id) return
    handledDropIdRef.current = dropRequest.id
    void (async () => {
      const added = await buildPending(dropRequest.paths)
      appendPending(added, dropRequest.peerId)
      if (added.length > 0) onShowToast?.(t('chat.filesAdded', { count: added.length }))
    })()
  }, [dropRequest, peer.id, onShowToast, buildPending, appendPending])

  const pickAndPreview = async () => {
    const expectedPeerId = peer.id
    beginPaste()
    try {
      const selected = await open({ multiple: true, title: t('chat.pickFilesTitle') })
      if (!selected) return
      const paths = Array.isArray(selected) ? selected : [selected]
      const added = await buildPending(paths)
      appendPending(added, expectedPeerId)
    } catch (err) {
      onShowToast?.(String(err))
    } finally {
      endPaste()
    }
  }

  const takeScreenshot = async () => {
    try {
      await api.startScreenshot()
    } catch (err) {
      onShowToast?.(String(err))
    }
  }

  const screenshotHandlerRef = useRef<(path: string) => void>(() => {})
  screenshotHandlerRef.current = (path: string) => {
    void (async () => {
      const added = await buildPending([path])
      appendPending(added, peerIdRef.current)
    })()
  }

  // 框选截图完成后由后端通知主窗口，加入待发送预览
  useEffect(() => {
    let unlisten: (() => void) | undefined
    void listen<{ path: string }>('screenshot-captured', (event) => {
      const path = event.payload?.path
      if (path) screenshotHandlerRef.current(path)
    })
      .then((fn) => {
        unlisten = fn
      })
      .catch(() => {})
    return () => unlisten?.()
  }, [])

  const submit = async () => {
    const hasRichImages = richMode && Boolean(richInputRef.current?.querySelector('.composer-image-item'))
    const value = text.trim()
    if (pastePreparing || (!value && !hasRichImages)) return

    if (richMode) {
      const html = richHtmlRef.current || richInputRef.current?.innerHTML || ''
      if (!html.trim()) return
      setText('')
      clearRichComposer()
      onSendText(serializeRichHtml(html), true)
      return
    }

    setText('')
    onSendText(value, false)
  }

  // 切换回富文本时优先恢复 HTML；从文本模式编辑过则用纯文本重建
  useEffect(() => {
    if (!richMode) return
    const el = richInputRef.current
    if (!el) return
    if (richHtmlRef.current) {
      if (el.innerHTML !== richHtmlRef.current) el.innerHTML = richHtmlRef.current
    } else if (el.innerText.replace(/\n$/, '') !== text) {
      el.innerText = text
    }
    // 仅需在模式切换时同步一次，输入过程中不回写 DOM，避免光标跳动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [richMode])

  const submitPending = () => {
    if (pastePreparing || !canSendPending) return
    const paths = pendingFiles.map((f) => f.path)
    setPendingFiles([])
    pendingFilesRef.current = []
    // 文本框模式下输入内容与待发送文件一起发出；消息为空时仅发送文件
    if (!richMode) {
      const value = text.trim()
      setText('')
      if (value) onSendText(value, false)
    }
    onSendFiles(peer.id, paths)
  }

  const removePending = (path: string) => {
    setPendingFiles((prev) => {
      const next = prev.filter((f) => f.path !== path)
      pendingFilesRef.current = next
      return next
    })
    setFailedThumbs((prev) => {
      if (!prev.has(path)) return prev
      const next = new Set(prev)
      next.delete(path)
      return next
    })
  }

  useEffect(() => {
    const onResize = () => {
      const limit = Math.min(360, Math.max(MIN_HEIGHT, window.innerHeight * 0.6))
      if (heightRef.current > limit) {
        heightRef.current = limit
        setComposerHeight(limit)
      }
    }
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      stopDragRef.current?.()
    }
  }, [])

  const resetComposerHeight = () => {
    const limit = Math.min(360, Math.max(MIN_HEIGHT, window.innerHeight * 0.6))
    const next = Math.min(DEFAULT_HEIGHT, limit)
    heightRef.current = next
    setComposerHeight(next)
    localStorage.setItem(HEIGHT_KEY, String(Math.round(next)))
  }

  const beginResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation()
    drag.current = { y: event.clientY, height: heightRef.current }
    document.body.classList.add('composer-resizing')

    const move = (nativeEvent: PointerEvent) => {
      if (!drag.current) return
      const limit = Math.min(360, Math.max(MIN_HEIGHT, window.innerHeight * 0.6))
      const next = Math.max(
        MIN_HEIGHT,
        Math.min(limit, drag.current.height + drag.current.y - nativeEvent.clientY),
      )
      heightRef.current = next
      setComposerHeight(next)
    }
    const stop = () => {
      if (!drag.current) return
      drag.current = null
      document.body.classList.remove('composer-resizing')
      localStorage.setItem(HEIGHT_KEY, String(Math.round(heightRef.current)))
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      window.removeEventListener('pointercancel', stop)
      stopDragRef.current = null
    }
    stopDragRef.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
    window.addEventListener('pointercancel', stop)
  }

  const canSend = !pastePreparing && (
    text.trim().length > 0 || Boolean(richMode && richInputRef.current?.querySelector('.composer-image-item'))
  )
  const canSendPending = !pastePreparing && pendingFiles.length > 0

  return (
    <footer className="composer" style={{ height: composerHeight, minHeight: MIN_HEIGHT }}>
      {pendingFiles.length > 0 && (
        <div className="composer-previews" role="list" aria-label={t('chat.pendingPreview')}>
          <button
            type="button"
            className="previews-collapse-btn"
            aria-label={previewsCollapsed ? t('chat.expandPreview') : t('chat.collapsePreview')}
            onClick={() => setPreviewsCollapsed((v) => !v)}
            title={previewsCollapsed ? t('chat.expandPreview') : t('chat.collapsePreview')}
          >
            {previewsCollapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
          </button>
          {!previewsCollapsed && pendingFiles.map((pf) => (
            <div key={pf.path} className="pending-item pending-thumb-item" role="listitem" title={pf.name}>
              {pf.isImage && pf.thumbSrc && !failedThumbs.has(pf.path) ? (
                <img
                  className="pending-thumb-img"
                  src={pf.thumbSrc}
                  alt={pf.name}
                  draggable={false}
                  onError={() => setFailedThumbs((prev) => new Set(prev).add(pf.path))}
                />
              ) : (
                <div className="pending-file-tile">
                  {pf.size != null && (
                    <span className="pending-file-size">{formatSize(pf.size)}</span>
                  )}
                  <FileTypeIcon fileName={pf.name} size={30} />
                </div>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                className="pending-remove-abs"
                aria-label={t('chat.remove')}
                onClick={() => removePending(pf.path)}
              >
                <X size={12} />
              </Button>
            </div>
          ))}
        </div>
      )}
      <div
        className="composer-resizer"
        title={t('chat.resizeComposer')}
        onPointerDown={beginResize}
        onDoubleClick={resetComposerHeight}
      >
        <span />
      </div>
      <div className="composer-toolbar">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              className="composer-tool-btn send-attach-btn"
              size="icon"
              aria-label={t('chat.sendFiles')}
              onClick={pickAndPreview}
            >
              <IconPaperclip size={17} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('chat.sendFiles')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              className="composer-tool-btn screenshot-btn"
              size="icon"
              aria-label={t('chat.screenshot')}
              onClick={takeScreenshot}
            >
              <Camera size={17} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('chat.screenshot')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              className={`composer-tool-btn composer-mode-btn${richMode ? ' active' : ''}`}
              size="icon"
              aria-label={richMode ? t('chat.switchToText') : t('chat.switchToRich')}
              aria-pressed={richMode}
              onClick={() => setRichMode((prev) => !prev)}
            >
              {richMode ? <AlignLeft size={17} /> : <Type size={17} />}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            {richMode ? t('chat.switchToText') : t('chat.switchToRich')}
          </TooltipContent>
        </Tooltip>
      </div>
      <div className="composer-row">
        <div className="textarea-wrap">
          {dropOverComposer && (
            <div className="drop-overlay composer-drop-overlay">
              <div>
                <IconPaperclip size={22} />
                <span>{t('chat.dropToSend')}</span>
              </div>
            </div>
          )}
          {richMode ? (
            <div
              ref={richInputRef}
              className="composer-input composer-rich-input"
              role="textbox"
              aria-multiline="true"
              aria-label={peer.online ? t('chat.sendTo', { name: peer.name }) : t('chat.sendToOffline', { name: peer.name })}
              contentEditable
              suppressContentEditableWarning
              onDragOver={handleComposerDragOver}
              onDrop={handleComposerDrop}
              onClick={handleRichClick}
              data-placeholder={
                peer.online
                  ? t('chat.composerPlaceholder', { name: peer.name })
                  : t('chat.composerOffline')
              }
              onInput={(event) => {
                const el = event.currentTarget
                const value = el.innerText.replace(/\n$/, '')
                const hasMedia = Boolean(el.querySelector('img,hr,table,video,iframe'))
                const onlyBreaks = /^(?:<br\s*\/?>|<div><br\s*\/?><\/div>)*$/i.test(el.innerHTML.trim())
                // 只有真正空内容（仅剩 <br>）才清空；图片或样式节点不能按 innerText 判空
                if (!value && !hasMedia && onlyBreaks) {
                  clearRichComposer()
                } else {
                  richHtmlRef.current = el.innerHTML
                }
                setText(value)
              }}
              onPaste={handleRichPaste}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (pastePreparing) {
                    onShowToast?.(t('chat.imagePreparing'))
                    return
                  }
                  if (pendingFiles.length > 0) submitPending()
                  else submit()
                }
              }}
            />
          ) : (
            <textarea
              className="composer-input"
              value={text}
              rows={1}
              aria-label={peer.online ? t('chat.sendTo', { name: peer.name }) : t('chat.sendToOffline', { name: peer.name })}
              placeholder={
                peer.online
                  ? t('chat.composerPlaceholder', { name: peer.name })
                  : t('chat.composerOffline')
              }
              onChange={(event) => {
                richHtmlRef.current = ''
                setText(event.target.value)
              }}
              onDragOver={handleComposerDragOver}
              onDrop={handleComposerDrop}
              onPaste={(event) => {
                const handled = handlePasteFiles({
                  clipboard: event.clipboardData,
                  online: peer.online,
                  expectedPeerId: peer.id,
                  beginPaste,
                  endPaste,
                  buildPending,
                  appendPending,
                  showToast: onShowToast,
                })
                if (handled) event.preventDefault()
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault()
                  if (pastePreparing) {
                    onShowToast?.(t('chat.imagePreparing'))
                    return
                  }
                  if (pendingFiles.length > 0) submitPending()
                  else submit()
                }
              }}
            />
          )}
          <div className="composer-actions">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  className="send-btn"
                  size="icon"
                  disabled={!(canSend || canSendPending)}
                  aria-label={canSendPending ? t('chat.sendFileCount', { count: pendingFiles.length }) : t('common.send')}
                  onClick={() => {
                    if (canSendPending) submitPending()
                    else submit()
                  }}
                >
                  <IconSend size={19} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                {canSendPending ? t('chat.sendFileCount', { count: pendingFiles.length }) : canSend ? t('common.send') : t('chat.cannotSend')}
              </TooltipContent>
            </Tooltip>
          </div>
        </div>
      </div>
    </footer>
  )
}

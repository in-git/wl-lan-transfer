import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type FormEvent as ReactFormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { convertFileSrc } from '@tauri-apps/api/core'
import { listenShared as listen } from '../../lib/tauriEvents'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { fileExt, fileKind } from '../../lib/format'
import { looksLikeMarkdown, markdownToHtml } from '../../lib/markdown'
import { sanitizeRichHtml, serializeRichHtml } from '../../lib/richHtml'
import { handlePasteFiles, type PendingFile } from './paste-files'
import ComposerInput from './chat-composer/ComposerInput'
import ComposerPreviews from './chat-composer/ComposerPreviews'
import ComposerToolbar from './chat-composer/ComposerToolbar'
import {
  ENABLE_RICH_COMPOSER_DRAG_DROP,
  MIN_HEIGHT,
  createComposerImage,
  focusRichInputAt,
  insertRichNode,
  normalizeLocalPath,
  readClipboardImageFiles,
  readImageAsDataUrl,
} from './chat-composer/helpers'
import { useComposerHeight } from './chat-composer/useComposerHeight'
import type { ChatMessage, ConversationTarget, DropRequest, Note } from '../../types'

interface ChatComposerProps {
  peer: ConversationTarget
  /** 外部文件是否悬停在输入框（composer）拖放区域 */
  dropOverComposer: boolean
  dropRequest?: DropRequest | null
  /** 收藏文件（可点击发送或拖到输入框） */
  favoriteFiles: ChatMessage[]
  /** 收藏消息（便签，可复制） */
  favoriteNotes: Note[]
  onSendText: (text: string, rich?: boolean) => void
  onSendFiles: (peerId: string, paths: string[]) => void
  onSendMessages: (peerId: string, messages: ChatMessage[]) => void
  onShowToast?: (msg: string) => void
}

export default function ChatComposer({
  peer,
  dropOverComposer,
  dropRequest,
  favoriteFiles,
  favoriteNotes,
  onSendText,
  onSendFiles,
  onSendMessages,
  onShowToast,
}: ChatComposerProps) {
  const t = useT()
  const [text, setText] = useState('')
  const [richMode, setRichMode] = useState(false)
  const [richNonEmpty, setRichNonEmpty] = useState(false)
  const [favoritesSection, setFavoritesSection] = useState<'files' | 'messages' | null>(null)
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(new Set())
  const [pastePreparing, setPastePreparing] = useState(false)
  const [previewsCollapsed, setPreviewsCollapsed] = useState(false)
  const { composerHeight, beginResize, resetComposerHeight } = useComposerHeight()
  const richInputRef = useRef<HTMLDivElement>(null)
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
    setRichNonEmpty(Boolean(el.innerText.trim() || el.querySelector('img,hr,table,video,iframe')))
  }

  const clearRichComposer = () => {
    richHtmlRef.current = ''
    if (richInputRef.current) richInputRef.current.innerHTML = ''
    setRichNonEmpty(false)
  }

  useEffect(() => {
    setText('')
    clearRichComposer()
    setPendingFiles([])
    pendingFilesRef.current = []
    setFailedThumbs(new Set())
    pastePreparingRef.current = 0
    setPastePreparing(false)
    setFavoritesSection(null)
  }, [peer.id])

  const buildPending = async (paths: string[]): Promise<PendingFile[]> => {
    const seen = new Set(pendingFilesRef.current.map((f) => f.path))
    const unique: string[] = []
    for (const rawPath of paths) {
      const p = normalizeLocalPath(rawPath)
      if (seen.has(p)) continue
      seen.add(p)
      unique.push(p)
    }
    if (unique.length === 0) return []
    // 批量读取元信息，避免上千文件逐个 IPC 往返
    const metas = await api.inspectFiles(unique).catch(() => [])
    return metas.map((meta) => {
      const ext = fileExt(meta.name).toLowerCase()
      const kind = fileKind(meta.name)
      return {
        path: meta.path,
        name: meta.name,
        size: meta.exists ? meta.size : undefined,
        kind,
        ext,
        isImage: kind === 'image',
        thumbSrc: kind === 'image' ? convertFileSrc(meta.path) : undefined,
      }
    })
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
      // 富文本模式只处理文本与内联图片，不再把文件转成待发送附件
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

  const handleRichInput = (event: ReactFormEvent<HTMLDivElement>) => {
    const el = event.currentTarget
    const value = el.innerText.replace(/\n$/, '')
    const hasMedia = Boolean(el.querySelector('img,hr,table,video,iframe'))
    const onlyBreaks = /^(?:<br\s*\/?>|<div><br\s*\/?><\/div>)*$/i.test(el.innerHTML.trim())
    // 只有真正空内容（仅剩 <br>）才清空；图片或样式节点不能按 innerText 判空
    if (!value && !hasMedia && onlyBreaks) {
      clearRichComposer()
    } else {
      richHtmlRef.current = el.innerHTML
      setRichNonEmpty(Boolean(value || hasMedia))
    }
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
    if (pastePreparing) return

    if (richMode) {
      const html = richHtmlRef.current || richInputRef.current?.innerHTML || ''
      if (!richNonEmpty || !html.trim()) return
      clearRichComposer()
      onSendText(serializeRichHtml(html), true)
      return
    }

    const value = text.trim()
    if (!value) return
    setText('')
    onSendText(value, false)
  }

  // 富文本与普通文本互相独立：切回富文本时只恢复富文本自身内容
  useEffect(() => {
    if (!richMode) return
    const el = richInputRef.current
    if (!el) return
    if (richHtmlRef.current && el.innerHTML !== richHtmlRef.current) {
      el.innerHTML = richHtmlRef.current
    }
    const hasMedia = Boolean(el.querySelector('img,hr,table,video,iframe'))
    setRichNonEmpty(Boolean(el.innerText.trim() || hasMedia))
    // 仅需在模式切换时同步一次，输入过程中不回写 DOM，避免光标跳动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [richMode])

  const submitPending = () => {
    if (richMode || pastePreparing || !canSendPending) return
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

  const handleRichKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (pastePreparing) {
        onShowToast?.(t('chat.imagePreparing'))
        return
      }
      submit()
    }
  }

  const handleTextKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (pastePreparing) {
        onShowToast?.(t('chat.imagePreparing'))
        return
      }
      if (pendingFiles.length > 0) submitPending()
      else submit()
    }
  }

  const handleTextPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    const handled = handlePasteFiles({
      clipboard: event.clipboardData,
      expectedPeerId: peer.id,
      beginPaste,
      endPaste,
      buildPending,
      appendPending,
      showToast: onShowToast,
    })
    if (handled) event.preventDefault()
  }

  const toggleMode = () => {
    const next = !richMode
    if (next) {
      // 普通文本与附加文件属于文本模式，切到富文本时清空
      setText('')
      setPendingFiles([])
      pendingFilesRef.current = []
      setFailedThumbs(new Set())
    }
    setRichMode(next)
  }

  const toggleFavorites = (section: 'files' | 'messages') => {
    setFavoritesSection((current) => (current === section ? null : section))
  }

  const canSend = !pastePreparing && (richMode ? richNonEmpty : text.trim().length > 0)
  const canSendPending = !richMode && !pastePreparing && pendingFiles.length > 0

  return (
    <footer className="composer" style={{ height: composerHeight, minHeight: MIN_HEIGHT }}>
      {!richMode && pendingFiles.length > 0 && (
        <ComposerPreviews
          files={pendingFiles}
          collapsed={previewsCollapsed}
          failedThumbs={failedThumbs}
          onToggleCollapsed={() => setPreviewsCollapsed((v) => !v)}
          onThumbError={(path) => setFailedThumbs((prev) => new Set(prev).add(path))}
          onRemove={removePending}
        />
      )}
      <div
        className="composer-resizer"
        title={t('chat.resizeComposer')}
        onPointerDown={beginResize}
        onDoubleClick={resetComposerHeight}
      >
        <span />
      </div>
      <ComposerToolbar
        richMode={richMode}
        favoritesSection={favoritesSection}
        favoriteFiles={favoriteFiles}
        favoriteNotes={favoriteNotes}
        onPickFiles={pickAndPreview}
        onTakeScreenshot={takeScreenshot}
        onToggleMode={toggleMode}
        onToggleFavorites={toggleFavorites}
        onFavoritesSendFiles={(paths) => onSendFiles(peer.id, paths)}
        onFavoritesSendMessages={(messages) => onSendMessages(peer.id, messages)}
        onCloseFavorites={() => setFavoritesSection(null)}
      />
      <ComposerInput
        richMode={richMode}
        peer={peer}
        text={text}
        onTextChange={setText}
        richInputRef={richInputRef}
        dropOverComposer={dropOverComposer}
        onDragOver={handleComposerDragOver}
        onDrop={handleComposerDrop}
        onRichClick={handleRichClick}
        onRichPaste={handleRichPaste}
        onRichInput={handleRichInput}
        onRichKeyDown={handleRichKeyDown}
        onTextPaste={handleTextPaste}
        onTextKeyDown={handleTextKeyDown}
        canSend={canSend}
        canSendPending={canSendPending}
        pendingCount={pendingFiles.length}
        onSendClick={() => {
          if (canSendPending) submitPending()
          else submit()
        }}
      />
    </footer>
  )
}

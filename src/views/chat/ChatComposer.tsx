import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type FormEvent as ReactFormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { open } from '@tauri-apps/plugin-dialog'
import { convertFileSrc } from '@tauri-apps/api/core'
import { useT } from '../../i18n'
import { api, inspectFilesChunked } from '../../lib/api'
import { fileExt, fileKind } from '../../lib/format'
import { looksLikeMarkdown, markdownToHtml } from '../../lib/markdown'
import { plainTextFromRichHtml, sanitizeRichHtml, serializeRichHtml } from '../../lib/richHtml'
import { extractSvgImage, toSvgBase64DataUrl, type SvgImage } from '../../lib/svgImage'
import { handlePasteFiles, type PendingFile } from './paste-files'
import ComposerInput from './chat-composer/ComposerInput'
import ComposerPreviews from './chat-composer/ComposerPreviews'
import ComposerToolbar from './chat-composer/ComposerToolbar'
import {
  ENABLE_RICH_COMPOSER_DRAG_DROP,
  MIN_HEIGHT,
  beginImageMove,
  beginImageResize,
  createComposerImage,
  focusRichInputAt,
  insertRichImage,
  insertRichNode,
  normalizeLocalPath,
  readClipboardImageFiles,
  readImageAsDataUrl,
} from './chat-composer/helpers'
import { useComposerHeight } from './chat-composer/useComposerHeight'
import { DROP_BATCH_PREVIEW_THRESHOLD } from '../../hooks/lan-link/constants'
import type { ChatMessage, ConversationTarget, DropRequest, Note } from '../../types'

/** 撤回消息回填到输入框的草稿 */
export interface RecallDraft {
  /** 每次撤回的唯一标识，避免重复回填 */
  key: string
  peerId: string
  text: string
  rich: boolean
}

/** 拖入大批量文件时由 useSending 提供的预建会话操作 */
export interface BatchSessionActions {
  begin: (peerId: string, total: number) => string | null
  update: (
    sessionId: string,
    total: number,
    totalBytes: number,
    prepared?: number,
    preparedBytes?: number,
  ) => void
  drop: (sessionId: string) => void
}

interface ChatComposerProps {
  peer: ConversationTarget
  /** 外部文件是否悬停在输入框（composer）拖放区域 */
  dropOverComposer: boolean
  dropRequest?: DropRequest | null
  /** 撤回的消息内容，回填到输入框继续编辑 */
  recallDraft?: RecallDraft | null
  /** 收藏文件（可点击发送或拖到输入框） */
  favoriteFiles: ChatMessage[]
  /** 收藏消息（便签，可复制） */
  favoriteNotes: Note[]
  /** 打开收藏弹层时加载收藏文件 / 收藏消息 */
  onRequestFavorites: () => void
  /** 返回 Promise，供输入区串行等待，保证文本先于附件落库 */
  onSendText: (text: string, rich?: boolean) => Promise<void>
  onSendFiles: (
    peerId: string,
    paths: string[],
    viaDrop?: boolean,
    relPaths?: (string | null)[],
    knownFiles?: { path: string; size?: number }[],
    batchSessionId?: string,
  ) => Promise<boolean | void>
  onSendMessages: (peerId: string, messages: ChatMessage[]) => void
  onShowToast?: (msg: string) => void
  batchSessionActions: BatchSessionActions
}

export default function ChatComposer({
  peer,
  dropOverComposer,
  dropRequest,
  recallDraft,
  favoriteFiles,
  favoriteNotes,
  onRequestFavorites,
  onSendText,
  onSendFiles,
  onSendMessages,
  onShowToast,
  batchSessionActions,
}: ChatComposerProps) {
  const t = useT()
  const [text, setText] = useState('')
  const [richMode, setRichMode] = useState(false)
  const [richNonEmpty, setRichNonEmpty] = useState(false)
  const [favoritesSection, setFavoritesSection] = useState<'files' | 'messages' | null>(null)
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([])
  const pendingIndexRef = useRef<Map<string, PendingFile>>(new Map())
  const [failedThumbs, setFailedThumbs] = useState<Set<string>>(new Set())
  const [pastePreparing, setPastePreparing] = useState(false)
  const [previewsCollapsed, setPreviewsCollapsed] = useState(false)
  const { composerHeight, beginResize, resetComposerHeight } = useComposerHeight()
  const richInputRef = useRef<HTMLDivElement>(null)
  const textInputRef = useRef<HTMLTextAreaElement>(null)
  const pendingFilesRef = useRef<PendingFile[]>([])
  /** 外部剪贴板图片生成的临时文件路径，发送前移交、移除 / 切换会话时清理 */
  const tempClipboardPathsRef = useRef<Set<string>>(new Set())
  const peerIdRef = useRef(peer.id)
  const pastePreparingRef = useRef(0)
  const handledDropIdRef = useRef(0)
  /** 拖入时预建、尚未随发送移交的批量会话 */
  const preBatchSessionRef = useRef<string | null>(null)
  const batchActionsRef = useRef(batchSessionActions)
  batchActionsRef.current = batchSessionActions
  const lastRecallKeyRef = useRef('')
  const focusAfterRecallRef = useRef(false)
  const richHtmlRef = useRef('')
  peerIdRef.current = peer.id
  pendingFilesRef.current = pendingFiles

  const trackTempPaths = (paths: string[]) => {
    for (const path of paths) tempClipboardPathsRef.current.add(path)
  }

  const cleanupTempPaths = (paths: string[]) => {
    const removable: string[] = []
    for (const path of paths) {
      if (tempClipboardPathsRef.current.delete(path)) removable.push(path)
    }
    if (removable.length > 0) void api.cleanupClipboardImages(removable).catch(() => {})
  }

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

  /** 回填的富文本图片缺少删除/缩放手柄，按需补齐，保证可继续编辑 */
  const hydrateRichHandles = (el: HTMLDivElement) => {
    el.querySelectorAll('.composer-image-item').forEach((item) => {
      if (!(item instanceof HTMLElement) || item.querySelector('.composer-image-remove')) return
      item.contentEditable = 'false'
      const remove = document.createElement('button')
      remove.type = 'button'
      remove.className = 'composer-image-remove'
      remove.contentEditable = 'false'
      remove.setAttribute('aria-label', t('chat.removeImage'))
      const resize = document.createElement('span')
      resize.className = 'composer-image-resize'
      resize.contentEditable = 'false'
      item.append(remove, resize)
    })
  }

  /** 富文本光标移到末尾，方便撤回回填后继续输入 */
  const focusRichAtEnd = (el: HTMLDivElement) => {
    el.focus()
    const selection = document.getSelection()
    if (!selection) return
    const end = document.createRange()
    end.selectNodeContents(el)
    end.collapse(false)
    selection.removeAllRanges()
    selection.addRange(end)
  }

  // 撤回后把原消息内容回填到输入框：富文本还原为富文本，纯文本还原为纯文本
  useEffect(() => {
    if (!recallDraft || recallDraft.peerId !== peer.id) return
    if (lastRecallKeyRef.current === recallDraft.key) return
    lastRecallKeyRef.current = recallDraft.key
    if (recallDraft.rich) {
      const inner = sanitizeRichHtml(recallDraft.text)
      if (!inner.trim()) return
      richHtmlRef.current = inner
      const el = richInputRef.current
      if (!richMode || !el) {
        // 切到富文本模式后由模式同步逻辑写入 DOM 并聚焦
        focusAfterRecallRef.current = true
        setRichMode(true)
        return
      }
      el.innerHTML = inner
      hydrateRichHandles(el)
      syncRichComposer()
      focusRichAtEnd(el)
      return
    }
    setRichMode(false)
    setText(recallDraft.text)
    requestAnimationFrame(() => {
      const el = textInputRef.current
      if (!el) return
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recallDraft, peer.id])

  useEffect(() => {
    // 切换会话时丢掉尚未发送的预建批量会话，避免弹窗卡在"准备中"
    if (preBatchSessionRef.current) {
      batchActionsRef.current.drop(preBatchSessionRef.current)
      preBatchSessionRef.current = null
    }
    setText('')
    clearRichComposer()
    cleanupTempPaths(Array.from(tempClipboardPathsRef.current))
    setPendingFiles([])
    pendingFilesRef.current = []
    pendingIndexRef.current.clear()
    setFailedThumbs(new Set())
    pastePreparingRef.current = 0
    setPastePreparing(false)
    setFavoritesSection(null)
  }, [peer.id])

  useEffect(
    () => () => {
      if (preBatchSessionRef.current) {
        batchActionsRef.current.drop(preBatchSessionRef.current)
        preBatchSessionRef.current = null
      }
      cleanupTempPaths(Array.from(tempClipboardPathsRef.current))
    },
    [],
  )

  const buildPending = async (
    paths: string[],
    viaDrop = false,
    relPaths?: (string | null)[],
    onProgress?: (processed: number, bytes: number, total: number) => void,
  ): Promise<PendingFile[]> => {
    const unique: string[] = []
    const relByPath = new Map<string, string | null>()
    // 分片去重：每 5000 条让出一次事件循环，避免 80 万次同步循环阻塞模态框绘制
    const DEDUPE_CHUNK = 5000
    for (let start = 0; start < paths.length; start += DEDUPE_CHUNK) {
      const end = Math.min(start + DEDUPE_CHUNK, paths.length)
      for (let index = start; index < end; index++) {
        const p = normalizeLocalPath(paths[index])
        // 同时过滤已在待发送区的路径与本批重复路径，避免每次重建整份 Set
        if (pendingIndexRef.current.has(p) || relByPath.has(p)) continue
        relByPath.set(p, relPaths?.[index] ?? null)
        unique.push(p)
      }
      onProgress?.(unique.length, 0, paths.length)
      if (end < paths.length) await new Promise<void>((resolve) => setTimeout(resolve, 0))
    }
    if (unique.length === 0) return []
    // 分片批量读取元信息：上万路径拆成每批 500 条 IPC，避免单次超大 payload
    const metas = await inspectFilesChunked(unique, undefined, onProgress)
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
        viaDrop,
        relPath: relByPath.get(meta.path) ?? null,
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
    const index = pendingIndexRef.current
    const added: PendingFile[] = []
    for (const file of incoming) {
      if (index.has(file.path)) continue
      index.set(file.path, file)
      added.push(file)
    }
    if (!added.length) return
    // 顺序数组仍是渲染/发送的来源，但去重不再逐次重建整份 Set
    const next = [...pendingFilesRef.current, ...added]
    pendingFilesRef.current = next
    setPendingFiles(next)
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
      expectedPeerName: peer.name,
      beginPaste,
      endPaste,
      buildPending,
      appendPending,
      showToast: onShowToast,
      markTempPaths: trackTempPaths,
      viaDrop: true,
    })
    if (handled || !internal) return

    // dataTransfer 里没有 File 对象时，退回用内部路径直接加入待发送区
    try {
      const paths = JSON.parse(transfer.getData('application/x-lanlink-files')) as string[]
      if (!Array.isArray(paths) || paths.length === 0) return
      void (async () => {
        const added = await buildPending(paths, true)
        appendPending(added, peer.id)
        if (added.length > 0) onShowToast?.(t('chat.filesAdded', { count: added.length }))
      })()
    } catch { /* ignore */ }
  }

  /** 图片手柄缩放 / 图片本体拖动换位：事件委托到输入区，切换模式重建 DOM 后仍然有效 */
  const handleRichPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement | null
    const editor = richInputRef.current
    if (!target || !editor) return
    const handle = target.closest('.composer-image-resize')
    if (handle) {
      const item = handle.closest('.composer-image-item')
      if (!(item instanceof HTMLElement) || !editor.contains(item)) return
      beginImageResize(event.nativeEvent, item, syncRichComposer)
      return
    }
    const image = target.closest('.composer-image')
    if (!image) return
    const item = image.closest('.composer-image-item')
    if (!(item instanceof HTMLElement) || !editor.contains(item)) return
    beginImageMove(event.nativeEvent, item, editor, syncRichComposer)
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
    if (el && images.length === 0) {
      // 富文本模式同样支持粘贴文件：非图片文件进入待发送附件区，图片仍内联到正文
      const handled = handlePasteFiles({
        clipboard,
        expectedPeerId: peer.id,
        expectedPeerName: peer.name,
        beginPaste,
        endPaste,
        buildPending,
        appendPending,
        showToast: onShowToast,
        markTempPaths: trackTempPaths,
      })
      if (handled) {
        event.preventDefault()
        return
      }
    }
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
      // 没有可内联的图片时按纯文本插入
      event.preventDefault()
      if (plain) document.execCommand('insertText', false, plain)
      return
    }

    event.preventDefault()
    void (async () => {
      for (const file of images) {
        try {
          insertRichImage(el, await readImageAsDataUrl(file))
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
    // 优先复用拖入瞬间预建的会话（模态框已在文件展开期间显示），否则超过 50 个时在此补建
    let sessionId: string | null = dropRequest.preSessionId ?? null
    if (sessionId) {
      preBatchSessionRef.current = sessionId
    } else if (dropRequest.paths.length > DROP_BATCH_PREVIEW_THRESHOLD) {
      if (preBatchSessionRef.current) batchActionsRef.current.drop(preBatchSessionRef.current)
      sessionId = batchActionsRef.current.begin(dropRequest.peerId, dropRequest.paths.length)
      preBatchSessionRef.current = sessionId
    }
    void (async () => {
      try {
        // 先让出一次事件循环，确保 begin() 的 setState 已提交、模态框挂载后再做重活
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        const added = await buildPending(
          dropRequest.paths,
          true,
          dropRequest.relPaths,
          (processed, bytes, total) => {
            if (sessionId) {
              batchActionsRef.current.update(sessionId, total, bytes, processed, bytes)
            }
          },
        )
        if (sessionId) {
          if (added.length === 0) {
            batchActionsRef.current.drop(sessionId)
            if (preBatchSessionRef.current === sessionId) preBatchSessionRef.current = null
            return
          }
          const totalBytes = added.reduce((sum, file) => sum + (file.size ?? 0), 0)
          batchActionsRef.current.update(sessionId, added.length, totalBytes, added.length, totalBytes)
          // 全屏模态框已挡住输入框，扫描完成后直接发送并复用预建会话
          preBatchSessionRef.current = null
          onSendFiles(
            dropRequest.peerId,
            added.map((file) => file.path),
            true,
            added.map((file) => file.relPath ?? null),
            added.map((file) => ({ path: file.path, size: file.size })),
            sessionId,
          )
          return
        }
        appendPending(added, dropRequest.peerId)
        if (added.length > 0) onShowToast?.(t('chat.filesAdded', { count: added.length }))
      } catch (err) {
        if (sessionId) {
          batchActionsRef.current.drop(sessionId)
          if (preBatchSessionRef.current === sessionId) preBatchSessionRef.current = null
        }
        onShowToast?.(String(err))
      }
    })()
  }, [dropRequest, peer.id, onShowToast, onSendFiles, buildPending, appendPending])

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

  /** 识别为 SVG 的输入内容先落成 .svg 文件，再走图片文件发送 */
  const sendSvgContent = async (svg: SvgImage) => {
    let path = ''
    try {
      const dataUrl = toSvgBase64DataUrl(svg.svg)
      path = await api.saveClipboardImage(dataUrl, peer.id, peer.name)
      const sent = await onSendFiles(peer.id, [path])
      if (sent === false) void api.cleanupClipboardImages([path]).catch(() => {})
    } catch (err) {
      if (path) void api.cleanupClipboardImages([path]).catch(() => {})
      onShowToast?.(String(err))
    }
  }

  /** 发送输入区内容：SVG 源码按 SVG 文件发送，其余富文本按 HTML、纯文本按普通消息发送 */
  const sendComposerText = async () => {
    if (richMode) {
      const html = richHtmlRef.current || richInputRef.current?.innerHTML || ''
      if (!richNonEmpty || !html.trim()) return
      const serialized = serializeRichHtml(html)
      const svg = extractSvgImage(plainTextFromRichHtml(serialized))
      clearRichComposer()
      if (svg) {
        await sendSvgContent(svg)
        return
      }
      await onSendText(serialized, true)
      return
    }
    const value = text.trim()
    if (!value) return
    setText('')
    const svg = extractSvgImage(value)
    if (svg) {
      await sendSvgContent(svg)
      return
    }
    await onSendText(value, false)
  }

  /** 清空待发送附件并批量发出 */
  const sendPendingFiles = async () => {
    const files = pendingFilesRef.current
    if (files.length === 0) return
    const paths = files.map((f) => f.path)
    const relPaths = files.map((f) => f.relPath ?? null)
    // 只有整批都来自拖入才走全屏发送进度
    const viaDrop = files.every((file) => file.viaDrop)
    pendingFilesRef.current = []
    pendingIndexRef.current.clear()
    setPendingFiles([])
    // 预建会话随本次发送移交，由 sendFilesTo 复用，卸载/切会话时不再清理
    const batchSessionId = preBatchSessionRef.current ?? undefined
    preBatchSessionRef.current = null
    // 临时剪贴板图片随本次发送移交后端，成功后自动删除；未真正开始发送时由前端兜底清理
    const tempPaths = paths.filter((path) => tempClipboardPathsRef.current.has(path))
    for (const path of tempPaths) tempClipboardPathsRef.current.delete(path)
    // 把待发送区已扫描的元信息一并传出，避免发送前再次全量 inspect
    try {
      const sent = await onSendFiles(
        peer.id,
        paths,
        viaDrop,
        relPaths,
        files.map((file) => ({ path: file.path, size: file.size })),
        batchSessionId,
      )
      if (sent === false && tempPaths.length > 0) {
        void api.cleanupClipboardImages(tempPaths).catch(() => {})
      }
    } catch (err) {
      if (tempPaths.length > 0) void api.cleanupClipboardImages(tempPaths).catch(() => {})
      throw err
    }
  }

  /** 统一发送：先文本后附件串行落库，保证聊天顺序与提交顺序一致 */
  const submit = async () => {
    if (pastePreparing) return
    await sendComposerText()
    await sendPendingFiles()
  }

  // 富文本与普通文本互相独立：切回富文本时只恢复富文本自身内容
  useEffect(() => {
    if (!richMode) return
    const el = richInputRef.current
    if (!el) return
    if (richHtmlRef.current && el.innerHTML !== richHtmlRef.current) {
      el.innerHTML = richHtmlRef.current
      hydrateRichHandles(el)
    }
    if (focusAfterRecallRef.current) {
      focusAfterRecallRef.current = false
      focusRichAtEnd(el)
    }
    const hasMedia = Boolean(el.querySelector('img,hr,table,video,iframe'))
    setRichNonEmpty(Boolean(el.innerText.trim() || hasMedia))
    // 仅需在模式切换时同步一次，输入过程中不回写 DOM，避免光标跳动
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [richMode])

  const removePending = (path: string) => {
    if (!pendingIndexRef.current.has(path)) return
    cleanupTempPaths([path])
    pendingIndexRef.current.delete(path)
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
    // 富文本模式下 Enter 用于换行，只有 Ctrl+Enter（Mac 上 ⌘+Enter）才发送
    if (
      event.key === 'Enter' &&
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      if (pastePreparing) {
        onShowToast?.(t('chat.imagePreparing'))
        return
      }
      void submit()
    }
  }

  const handleTextKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      if (pastePreparing) {
        onShowToast?.(t('chat.imagePreparing'))
        return
      }
      void submit()
    }
  }

  const handleTextPaste = (event: ReactClipboardEvent<HTMLTextAreaElement>) => {
    // 文本模式粘贴图片时，若上方预览条处于收起状态则展开，避免新图片不可见
    if (readClipboardImageFiles(event.clipboardData).length > 0) {
      setPreviewsCollapsed(false)
    }
    const handled = handlePasteFiles({
      clipboard: event.clipboardData,
      expectedPeerId: peer.id,
      expectedPeerName: peer.name,
      beginPaste,
      endPaste,
      buildPending,
      appendPending,
      showToast: onShowToast,
      markTempPaths: trackTempPaths,
    })
    if (handled) event.preventDefault()
  }

  const toggleMode = () => {
    const next = !richMode
    // 待发送附件在两种模式间共享，切换时保留
    if (next) setText('')
    setRichMode(next)
  }

  const toggleFavorites = (section: 'files' | 'messages') => {
    // 打开收藏弹层时发起请求，确保收藏文件 / 消息为最新数据
    if (favoritesSection !== section) onRequestFavorites()
    setFavoritesSection((current) => (current === section ? null : section))
  }

  const canSend = !pastePreparing && (richMode ? richNonEmpty : text.trim().length > 0)
  const canSendPending = !pastePreparing && pendingFiles.length > 0

  return (
    <footer className="composer" style={{ height: composerHeight, minHeight: MIN_HEIGHT }}>
      {pendingFiles.length > 0 && (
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
        textInputRef={textInputRef}
        dropOverComposer={dropOverComposer}
        onDragOver={handleComposerDragOver}
        onDrop={handleComposerDrop}
        onRichPointerDown={handleRichPointerDown}
        onRichClick={handleRichClick}
        onRichPaste={handleRichPaste}
        onRichInput={handleRichInput}
        onRichKeyDown={handleRichKeyDown}
        onTextPaste={handleTextPaste}
        onTextKeyDown={handleTextKeyDown}
        canSend={canSend}
        canSendPending={canSendPending}
        pendingCount={pendingFiles.length}
        onSendClick={submit}
      />
    </footer>
  )
}

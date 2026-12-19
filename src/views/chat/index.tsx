import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ChatComposer, { type BatchSessionActions, type RecallDraft } from './ChatComposer'
import ChatHeader from './ChatHeader'
import ChatMessageList, { type ChatStreamEntry, type RecallNotice } from './ChatMessageList'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog'
import { useDevicePicker } from '../../components/DevicePicker'
import { useT } from '../../i18n'
import { api } from '../../lib/api'
import { groupFileMessages } from '../../lib/conversations'
import { fileKind } from '../../lib/format'
import { isRichHtmlMessage, plainTextFromRichHtml } from '../../lib/richHtml'
import type {
  BatchSummary,
  ChatMessage,
  ClearFolders,
  ConversationTarget,
  DropRequest,
  Note,
  RemoteAccessSessionState,
  SelfInfo,
  SystemNotice,
} from '../../types'

/** 模糊匹配：忽略大小写与空白，查询字符按顺序出现即可命中 */
const fuzzyMatch = (text: string, query: string) => {
  const target = query.toLowerCase().replace(/\s+/g, '')
  if (!target) return true
  const source = text.toLowerCase()
  let index = 0
  for (let i = 0; i < source.length && index < target.length; i += 1) {
    if (source[i] === target[index]) index += 1
  }
  return index === target.length
}

interface ChatViewProps {
  peer: ConversationTarget
  self: SelfInfo
  messages: ChatMessage[]
  batchFiles: Record<string, BatchSummary>
  hasMore: boolean
  loadingMore: boolean
  loadFailed: boolean
  onLoadMore: () => boolean
  dragging: boolean
  /** 外部文件是否悬停在输入框（composer）拖放区域 */
  dropOverComposer: boolean
  dropRequest?: DropRequest | null
  onBack: () => void
  onSendText: (text: string, rich?: boolean) => Promise<void>
  onSendFiles: (
    peerId: string,
    paths: string[],
    viaDrop?: boolean,
    relPaths?: (string | null)[],
    knownFiles?: { path: string; size?: number }[],
    batchSessionId?: string,
  ) => Promise<boolean | void>
  batchSessionActions: BatchSessionActions
  onOpen: (path: string) => void
  onFileOpening?: () => void
  onReveal: (path: string) => void
  onOpenFolder: (path: string) => void
  onOpenPeerFolder: (peerId: string, peerName: string) => void
  onOpenUrl: (url: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void | Promise<void>
  onDeleteMany: (ids: string[], peerId: string, recall: boolean) => void
  onDeleteBatch: (batchId: string, peerId: string, recall: boolean) => void
  /** 正在删除 / 撤回的消息与批次：对应卡片显示全卡 loading */
  deletingIds: Set<string>
  deletingBatchIds: Set<string>
  onDownload: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onCopyImage: (path: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onToggleFavorite: (id: string) => void
  /** 已整批收藏的批次 id 集合 */
  favoriteBatchIds: Set<string>
  onToggleBatchFavorite: (batchId: string, favorited: boolean) => void
  onToggleFilesFavorite: (ids: string[], favorited: boolean) => void
  onCancelReceive: (id: string, peerId: string) => void
  onSetSendPaused: (id: string, paused: boolean) => void
  onSetReceivePaused: (id: string, paused: boolean) => void
  onSetReceiveBatchPaused: (batchId: string, peerId: string, paused: boolean) => void
  onCancelReceiveBatch: (batchId: string, peerId: string) => void
  onSetSendBatchPaused: (batchId: string, paused: boolean) => void
  onCancelSendBatch: (batchId: string, peerId: string) => void
  onOpenBatchProgress: (peerId: string, batchId: string, total: number) => void
  onRetryBatch: (batchId: string, peerId: string, direction: 'in' | 'out') => void
  onSendMessages: (peerId: string, messages: ChatMessage[]) => void
  onRetrySend: (id: string) => void
  onRetryFile: (file: ChatMessage) => void
  onScanStatuses?: () => void
  onClear: (peerId: string, folders?: ClearFolders) => void
  onShowToast?: (msg: string) => void
  /** 当前设备信任级别，2 为绝对信任 */
  trustLevel: number
  /** 当前设备的远程访问会话 */
  remoteAccess: RemoteAccessSessionState | null
  onOpenRemoteFiles: (peerId: string) => void
  onStopRemoteAccess: (peerId: string) => void
  /** 对方正在访问本机时的共享状态 */
  sharedAccess: { peerName: string; roots: string[] } | null
  onOpenSharedAccess: (peerId: string) => void
  /** 共享流程系统提示，居中插入到消息流 */
  notices?: SystemNotice[]
  /** 收藏文件（输入框收藏弹层使用） */
  favoriteFiles: ChatMessage[]
  /** 收藏消息（输入框收藏弹层使用） */
  favoriteNotes: Note[]
  /** 打开输入框收藏弹层时加载收藏文件 / 消息 */
  onRequestFavorites: () => void
}

export default function ChatView({
  peer,
  self,
  messages,
  batchFiles,
  hasMore,
  loadingMore,
  loadFailed,
  onLoadMore,
  dragging,
  dropOverComposer,
  dropRequest,
  onBack,
  onSendText,
  onSendFiles,
  batchSessionActions,
  onOpen,
  onFileOpening,
  onReveal,
  onOpenFolder,
  onOpenPeerFolder,
  onOpenUrl,
  onDelete,
  onDeleteMany,
  onDeleteBatch,
  deletingIds,
  deletingBatchIds,
  onDownload,
  onSaveAs,
  onCopyImage,
  onNativeDrag,
  onToggleFavorite,
  favoriteBatchIds,
  onToggleBatchFavorite,
  onToggleFilesFavorite,
  onCancelReceive,
  onSetSendPaused,
  onSetReceivePaused,
  onSetReceiveBatchPaused,
  onCancelReceiveBatch,
  onSetSendBatchPaused,
  onCancelSendBatch,
  onOpenBatchProgress,
  onRetryBatch,
  onSendMessages,
  onRetrySend,
  onRetryFile,
  onScanStatuses,
  onClear,
  onShowToast,
  trustLevel,
  remoteAccess,
  onOpenRemoteFiles,
  onStopRemoteAccess,
  sharedAccess,
  onOpenSharedAccess,
  notices = [],
  favoriteFiles,
  favoriteNotes,
  onRequestFavorites,
}: ChatViewProps) {
  const t = useT()
  const [clearOpen, setClearOpen] = useState(false)
  const [clearFolders, setClearFolders] = useState<ClearFolders>({ received: false, shared: false, cache: false })
  const [unreadMessage, setUnreadMessage] = useState<{ id: string; count: number } | null>(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [recallDraft, setRecallDraft] = useState<RecallDraft | null>(null)
  const [recallNoticesByPeer, setRecallNoticesByPeer] = useState<
    Record<string, RecallNotice[]>
  >({})
  const recallNotices = useMemo(
    () => recallNoticesByPeer[peer.id] ?? [],
    [recallNoticesByPeer, peer.id],
  )
  const { pickDevice } = useDevicePicker()
  const scrollRef = useRef<HTMLDivElement>(null)

  const restoreRef = useRef<{ top: number; height: number; toTop?: boolean } | null>(null)
  const lastTailRef = useRef<{ peerId: string; id: string | undefined } | null>(null)
  const atBottomRef = useRef(true)
  const prevScrollTopRef = useRef(0)
  const unreadRef = useRef<{ id: string; count: number } | null>(null)
  unreadRef.current = unreadMessage

  const findMessageNode = (id: string): HTMLElement | null => {
    const el = scrollRef.current
    if (!el) return null
    return (
      Array.from(el.querySelectorAll<HTMLElement>('[data-message-ids]')).find((node) =>
        (node.dataset.messageIds ?? '').split(' ').includes(id),
      ) ?? null
    )
  }

  const isNodeVisible = (node: HTMLElement): boolean => {
    const el = scrollRef.current
    if (!el) return false
    const view = el.getBoundingClientRect()
    const box = node.getBoundingClientRect()
    return box.bottom > view.top && box.top < view.bottom
  }

  const clearUnread = () => {
    if (unreadRef.current) {
      unreadRef.current = null
      setUnreadMessage(null)
    }
  }

  useEffect(() => {
    restoreRef.current = null
    atBottomRef.current = true
    // 进入新设备时重置滚动方向基准，避免上一次会话残留的 scrollTop 被误判为“向上翻页”
    prevScrollTopRef.current = 0
    unreadRef.current = null
    setUnreadMessage(null)
    const el = scrollRef.current
    if (!el) return
    const scrollToBottom = () => {
      if (atBottomRef.current) {
        el.scrollTop = el.scrollHeight
        // 程序性贴底同样更新基准，避免被后续 scroll 事件当成用户上滑
        prevScrollTopRef.current = el.scrollTop
      }
    }
    scrollToBottom()
    const frame = requestAnimationFrame(scrollToBottom)
    const timer = window.setTimeout(scrollToBottom, 100)
    // 图片等异步内容加载后会撑高滚动区，仅靠定时器容易停在“差一点”的位置。
    // 首次进入时持续跟踪内容高度变化，只要仍在底部就重新贴底。
    const resizeObserver = new ResizeObserver(scrollToBottom)
    resizeObserver.observe(el)
    const observeChildren = () => {
      Array.from(el.children).forEach((child) => resizeObserver.observe(child))
    }
    observeChildren()
    const mutationObserver = new MutationObserver(() => {
      observeChildren()
      scrollToBottom()
    })
    mutationObserver.observe(el, { childList: true, subtree: true })
    return () => {
      cancelAnimationFrame(frame)
      window.clearTimeout(timer)
      resizeObserver.disconnect()
      mutationObserver.disconnect()
    }
  }, [peer.id])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const tailId = messages[messages.length - 1]?.id

    if (restoreRef.current) {
      const { top, height, toTop } = restoreRef.current
      restoreRef.current = null
      el.scrollTop = toTop ? 0 : top + (el.scrollHeight - height)
      prevScrollTopRef.current = el.scrollTop
      atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    } else if (lastTailRef.current?.peerId === peer.id && lastTailRef.current.id !== tailId) {
      const previousTailId = lastTailRef.current.id
      // 从尾部向前找上一条消息，新增量通常很小，避免每次全表 findIndex
      let previousIndex = -1
      if (previousTailId) {
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          if (messages[i].id === previousTailId) {
            previousIndex = i
            break
          }
        }
      }
      const added = messages.slice(previousIndex + 1)
      const incoming = added.filter((message) => message.direction === 'in')
      const outgoing = added.some((message) => message.direction === 'out')

      if (atBottomRef.current || outgoing) {
        el.scrollTop = el.scrollHeight
        prevScrollTopRef.current = el.scrollTop
        atBottomRef.current = true
        clearUnread()
      } else if (incoming.length) {
        const target = incoming[incoming.length - 1]
        requestAnimationFrame(() => {
          const node = findMessageNode(target.id)
          if (node && isNodeVisible(node)) {
            clearUnread()
          } else if (unreadRef.current?.id === target.id) {
            setUnreadMessage((prev) => ({ id: target.id, count: prev?.count ?? 1 }))
          } else {
            unreadRef.current = { id: target.id, count: incoming.length }
            setUnreadMessage({ id: target.id, count: incoming.length })
          }
        })
      }
    }

    lastTailRef.current = { peerId: peer.id, id: tailId }
  }, [messages, peer.id])

  const handleScroll = () => {
    const el = scrollRef.current
    if (!el) return
    // 只有“向上滚动”（scrollTop 变小）才可能是用户在翻历史。
    // 进入设备时的程序性贴底 / ResizeObserver 触发的 scrollTop 增大均不算，
    // 否则内容不足时 scrollTop 停在 0 会被误判为翻页，多打一次 get_history_page。
    const previousTop = prevScrollTopRef.current
    prevScrollTopRef.current = el.scrollTop
    const scrolledUp = el.scrollTop < previousTop
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    const unread = unreadRef.current
    if (unread) {
      const node = findMessageNode(unread.id)
      if ((node && isNodeVisible(node)) || atBottomRef.current) clearUnread()
    }
    if (!hasMore || loadingMore || el.scrollTop > 60 || !scrolledUp) return
    if (onLoadMore()) {
      restoreRef.current = { top: el.scrollTop, height: el.scrollHeight }
    }
  }

  const jumpToNewMessage = () => {
    const el = scrollRef.current
    const unread = unreadRef.current
    if (!el || !unread) return
    const node = findMessageNode(unread.id)
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'end' })
    } else {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
    clearUnread()
  }

  const handleLoadClick = () => {
    const el = scrollRef.current
    if (!el) return
    if (!onLoadMore()) return
    restoreRef.current = { top: 0, height: el.scrollHeight, toTop: true }
  }

  useEffect(() => {
    if (!loadingMore && restoreRef.current?.toTop) restoreRef.current = null
  }, [loadingMore])

  const messageGroups = useMemo(
    () => groupFileMessages(messages, batchFiles),
    [messages, batchFiles],
  )
  const searchActive = searchOpen && searchQuery.trim().length > 0
  const visibleGroups = useMemo(() => {
    if (!searchActive) return messageGroups
    const labelMatch = fuzzyMatch(t('chat.batchUpload'), searchQuery)
    const isGroup = (group: (typeof messageGroups)[number]) =>
      group.kind === 'batch'
    return messageGroups.filter((group) => {
      if (isGroup(group) && labelMatch) return true
      const items = isGroup(group) ? group.previewFiles : [group]
      return items.some((item) => {
        const content =
          item.kind === 'text' || item.kind === 'remote_import'
            ? isRichHtmlMessage(item.text)
              ? plainTextFromRichHtml(item.text as string)
              : (item.text ?? '')
            : `${item.fileName ?? ''} ${item.filePath ?? ''}`
        return fuzzyMatch(content, searchQuery)
      })
    })
  }, [messageGroups, searchActive, searchQuery, t])
  const searchCount = useMemo(
    () =>
      visibleGroups.reduce(
        (sum, group) =>
          sum + (group.kind === 'batch' ? group.total : 1),
        0,
      ),
    [visibleGroups],
  )
  /** 消息分组与系统提示按时间归并，提示居中展示 */
  const streamEntries = useMemo<ChatStreamEntry[]>(() => {
    const entries: ChatStreamEntry[] = []
    for (const group of visibleGroups) {
      entries.push({ key: group.id, ts: group.ts, group })
    }
    if (!searchActive) {
      for (const notice of notices) {
        entries.push({ key: notice.id, ts: notice.ts, notice })
      }
      for (const recallNotice of recallNotices) {
        entries.push({ key: recallNotice.id, ts: recallNotice.ts, recallNotice })
      }
    }
    entries.sort((a, b) => a.ts - b.ts)
    return entries
  }, [visibleGroups, notices, recallNotices, searchActive])
  // 当前页所有图片，点击任意图片时交给系统查看器统一翻看
  const pageImages = useMemo(() => {
    const seen = new Set<string>()
    const paths: string[] = []
    for (const item of messages) {
      if (item.kind !== 'file' || !item.filePath) continue
      if (fileKind(item.fileName ?? '') !== 'image') continue
      if (seen.has(item.filePath)) continue
      seen.add(item.filePath)
      paths.push(item.filePath)
    }
    return paths
  }, [messages])
  const openImage = (path: string) => {
    onFileOpening?.()
    void api.openImages(pageImages, path)
  }

  useEffect(() => {
    setSearchOpen(false)
    setSearchQuery('')
    setRecallDraft(null)
  }, [peer.id])

  /** 撤回消息：在聊天流中插入居中提示，点击「重新编辑」后再回填输入框 */
  const handleDelete = (id: string, peerId: string, recall: boolean) => {
    if (recall) {
      const target = messages.find((message) => message.id === id)
      const text = target?.text ?? ''
      if (target?.kind === 'text' && target.direction === 'out' && text) {
        const notice: RecallNotice = {
          id: `recall-${id}`,
          ts: target.ts,
          text,
          rich: Boolean(target.rich || isRichHtmlMessage(text)),
        }
        setRecallNoticesByPeer((prev) => ({
          ...prev,
          [peerId]: [...(prev[peerId] ?? []), notice],
        }))
      }
    }
    return onDelete(id, peerId, recall)
  }

  /** 撤回提示点击「重新编辑」：按原类型回填输入框，并收起本次入口 */
  const handleReeditRecall = (notice: RecallNotice) => {
    setRecallDraft({
      key: `${notice.id}-${Date.now()}`,
      peerId: peer.id,
      text: notice.text,
      rich: notice.rich,
    })
    setRecallNoticesByPeer((prev) => {
      const list = prev[peer.id]
      if (!list) return prev
      return {
        ...prev,
        [peer.id]: list.map((item) =>
          item.id === notice.id ? { ...item, reedited: true } : item,
        ),
      }
    })
  }

  const clearRecallNotices = (peerId: string) => {
    setRecallNoticesByPeer((prev) => {
      if (!(peerId in prev)) return prev
      const next = { ...prev }
      delete next[peerId]
      return next
    })
  }

  const sendToDevice = async (items: ChatMessage[]) => {
    const targetIds = await pickDevice({ currentPeerId: peer.id })
    targetIds?.forEach((targetId) => onSendMessages(targetId, items))
  }

  const toggleSearch = () => {
    setSearchOpen((open) => {
      if (open) setSearchQuery('')
      return !open
    })
  }

  const closeSearch = () => {
    setSearchOpen(false)
    setSearchQuery('')
  }

  const accessPending = remoteAccess?.status === 'pending'
  const accessDeadline = accessPending ? remoteAccess?.deadline ?? 0 : 0
  const [accessLeft, setAccessLeft] = useState(0)

  useEffect(() => {
    if (!accessDeadline) {
      setAccessLeft(0)
      return
    }
    const tick = () =>
      setAccessLeft(Math.max(0, Math.ceil((accessDeadline - Date.now()) / 1000)))
    tick()
    const timer = window.setInterval(tick, 500)
    return () => window.clearInterval(timer)
  }, [accessDeadline])

  return (
    <section className={`chat-panel${peer.online ? '' : ' offline'}`}>
      <ChatHeader
        peer={peer}
        hasMessages={messages.length > 0}
        trustLevel={trustLevel}
        remoteAccess={remoteAccess}
        accessLeft={accessLeft}
        sharedAccess={sharedAccess}
        searchOpen={searchOpen}
        searchQuery={searchQuery}
        searchActive={searchActive}
        searchCount={searchCount}
        onBack={onBack}
        onToggleSearch={toggleSearch}
        onSearchQueryChange={setSearchQuery}
        onCloseSearch={closeSearch}
        onRequestClear={() => setClearOpen(true)}
        onOpenPeerFolder={onOpenPeerFolder}
        onOpenRemoteFiles={onOpenRemoteFiles}
        onStopRemoteAccess={onStopRemoteAccess}
        onOpenSharedAccess={onOpenSharedAccess}
      />

      <ChatMessageList
        peer={peer}
        selfName={self.nickname}
        messagesCount={messages.length}
        noticesCount={notices.length + recallNotices.length}
        hasMore={hasMore}
        loadingMore={loadingMore}
        loadFailed={loadFailed}
        searchActive={searchActive}
        visibleGroups={visibleGroups}
        streamEntries={streamEntries}
        unreadMessage={unreadMessage}
        dragging={dragging}
        dropOverComposer={dropOverComposer}
        accessPending={accessPending}
        accessLeft={accessLeft}
        scrollRef={scrollRef}
        onScroll={handleScroll}
        onLoadClick={handleLoadClick}
        onJumpToNewMessage={jumpToNewMessage}
        onStopRemoteAccess={onStopRemoteAccess}
        onOpen={onOpen}
        onOpenImage={openImage}
        onReveal={onReveal}
        onOpenFolder={onOpenFolder}
        onOpenUrl={onOpenUrl}
        onDelete={handleDelete}
        onDeleteMany={onDeleteMany}
        onDeleteBatch={onDeleteBatch}
        onReeditRecall={handleReeditRecall}
        deletingIds={deletingIds}
        deletingBatchIds={deletingBatchIds}
        onDownload={onDownload}
        onSaveAs={onSaveAs}
        onCopyImage={onCopyImage}
        onNativeDrag={onNativeDrag}
        onToggleFavorite={onToggleFavorite}
        favoriteBatchIds={favoriteBatchIds}
        onToggleBatchFavorite={onToggleBatchFavorite}
        onToggleFilesFavorite={onToggleFilesFavorite}
        onCancelReceive={onCancelReceive}
        onSetSendPaused={onSetSendPaused}
        onSetReceivePaused={onSetReceivePaused}
        onSetReceiveBatchPaused={onSetReceiveBatchPaused}
        onCancelReceiveBatch={onCancelReceiveBatch}
        onSetSendBatchPaused={onSetSendBatchPaused}
        onCancelSendBatch={onCancelSendBatch}
        onOpenBatchProgress={onOpenBatchProgress}
        onRetryBatch={onRetryBatch}
        onSendToDevice={(items) => void sendToDevice(items)}
        onRetrySend={onRetrySend}
        onRetryFile={onRetryFile}
        onScanStatuses={onScanStatuses}
      />

      <ChatComposer
        peer={peer}
        dropOverComposer={dropOverComposer}
        dropRequest={dropRequest}
        recallDraft={recallDraft}
        favoriteFiles={favoriteFiles}
        favoriteNotes={favoriteNotes}
        onRequestFavorites={onRequestFavorites}
        onSendText={onSendText}
        onSendFiles={onSendFiles}
        onSendMessages={onSendMessages}
        onShowToast={onShowToast}
        batchSessionActions={batchSessionActions}
      />

      <AlertDialog
        open={clearOpen}
        onOpenChange={(open) => {
          setClearOpen(open)
          if (open) setClearFolders({ received: false, shared: false, cache: false })
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('chat.clearHistoryTitle')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('chat.clearHistoryDesc', { name: peer.name })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="clear-folders-options">
            {([
              ['received', 'ui.clearReceived'],
              ['shared', 'ui.clearShared'],
              ['cache', 'ui.clearCache'],
            ] as const).map(([key, labelKey]) => (
              <label key={key} className="delete-folder-option">
                <input
                  type="checkbox"
                  checked={clearFolders[key]}
                  onChange={(event) =>
                    setClearFolders((prev) => ({ ...prev, [key]: event.target.checked }))
                  }
                />
                <span>{t(labelKey)}</span>
              </label>
            ))}
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className="modal-danger-btn"
              onClick={() => {
                onClear(peer.id, clearFolders)
                clearRecallNotices(peer.id)
                setClearOpen(false)
              }}
            >
              {t('chat.clear')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}

import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { Loader2 } from 'lucide-react'
import FileGroupItem from './FileGroupItem'
import MessageItem from './MessageItem'
import { EmptyChatAnimation } from '../../components/animations'
import { IconPaperclip } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import { useT } from '../../i18n'
import type {
  BatchUploadMessage,
  ChatMessage,
  ConversationTarget,
  SystemNotice,
} from '../../types'

/** 本机撤回消息的居中提示：点击重新编辑后回填输入框 */
export interface RecallNotice {
  id: string
  ts: number
  text: string
  rich: boolean
  reedited?: boolean
}

export type ChatStreamEntry =
  | { key: string; ts: number; group: ChatMessage | BatchUploadMessage }
  | { key: string; ts: number; notice: SystemNotice }
  | { key: string; ts: number; recallNotice: RecallNotice }

interface ChatMessageListProps {
  peer: ConversationTarget
  selfName: string
  messagesCount: number
  noticesCount: number
  hasMore: boolean
  loadingMore: boolean
  loadFailed: boolean
  searchActive: boolean
  visibleGroups: Array<ChatMessage | BatchUploadMessage>
  streamEntries: ChatStreamEntry[]
  unreadMessage: { id: string; count: number } | null
  dragging: boolean
  dropOverComposer: boolean
  accessPending: boolean
  accessLeft: number
  scrollRef: RefObject<HTMLDivElement>
  onScroll: () => void
  onLoadClick: () => void
  onJumpToNewMessage: () => void
  onStopRemoteAccess: (peerId: string) => void
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onReveal: (path: string) => void
  onOpenFolder: (path: string) => void
  onOpenUrl: (url: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onDeleteMany: (ids: string[], peerId: string, recall: boolean) => void
  onDeleteBatch: (batchId: string, peerId: string, recall: boolean) => void
  /** 点击撤回提示中的「重新编辑」 */
  onReeditRecall: (notice: RecallNotice) => void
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
  onSendToDevice: (items: ChatMessage[]) => void
  onRetrySend: (id: string) => void
  onRetryFile: (file: ChatMessage) => void
  onScanStatuses?: () => void
}

export default function ChatMessageList({
  peer,
  selfName,
  messagesCount,
  noticesCount,
  hasMore,
  loadingMore,
  loadFailed,
  searchActive,
  visibleGroups,
  streamEntries,
  unreadMessage,
  dragging,
  dropOverComposer,
  accessPending,
  accessLeft,
  scrollRef,
  onScroll,
  onLoadClick,
  onJumpToNewMessage,
  onStopRemoteAccess,
  onOpen,
  onOpenImage,
  onReveal,
  onOpenFolder,
  onOpenUrl,
  onDelete,
  onDeleteMany,
  onDeleteBatch,
  onReeditRecall,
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
  onSendToDevice,
  onRetrySend,
  onRetryFile,
  onScanStatuses,
}: ChatMessageListProps) {
  const t = useT()
  const wrapRef = useRef<HTMLDivElement>(null)

  // 列表层统一批量检测文件是否失效，避免每条消息/分组各发一次 inspect_files
  const filePaths = useMemo(() => {
    const paths: string[] = []
    for (const entry of streamEntries) {
      if (!('group' in entry)) continue
      const group = entry.group
      if (group.kind === 'batch') {
        for (const file of group.previewFiles) if (file.filePath) paths.push(file.filePath)
      } else if (group.filePath) {
        paths.push(group.filePath)
      }
    }
    return paths
  }, [streamEntries])
  const missingFiles = useMissingFiles(filePaths)

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const apply = () => el.style.setProperty('--messages-wrap-height', `${el.clientHeight}px`)
    apply()
    const observer = new ResizeObserver(apply)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div className="messages-wrap relative flex min-h-0 flex-1 flex-col" ref={wrapRef}>
      {accessPending && (
        <div className="chat-access-countdown mx-6 mt-3 flex shrink-0 items-center gap-2 rounded-[10px] border border-separator bg-card px-3 py-2 text-[12px] leading-[1.4] text-muted-foreground" role="status" aria-live="polite">
          <Loader2 size={15} className="spin text-primary" />
          <span className="chat-access-countdown-text min-w-0 flex-1 truncate">
            {t('remote.waitingConfirm', { name: peer.name })}
          </span>
          <span className="chat-access-countdown-time font-semibold tabular-nums text-foreground">
            {t('format.seconds', { n: accessLeft })}
          </span>
          <button
            type="button"
            className="chat-access-countdown-cancel bg-transparent p-0 text-[12px] font-medium text-primary! hover:underline"
            onClick={() => onStopRemoteAccess(peer.id)}
          >
            {t('remote.cancelRequest')}
          </button>
        </div>
      )}
      <div
        className="messages relative min-h-0 flex-1 overflow-y-auto bg-background px-6 pt-5 pb-6"
        ref={scrollRef}
        role="log"
        aria-label={t('chat.chatWith', { name: peer.name })}
        onScroll={onScroll}
      >
        {(hasMore || loadingMore || loadFailed) && (
          <div className="chat-load-more flex justify-center pt-1 pb-3">
            <button
              type="button"
              className="settings-outline-btn"
              disabled={loadingMore}
              onClick={onLoadClick}
            >
              {loadingMore ? t('chat.loading') : t('chat.loadEarlier')}
            </button>
          </div>
        )}
        {messagesCount === 0 && noticesCount === 0 ? (
          <div className="chat-empty flex h-full flex-col items-center justify-center gap-2 text-label-3">
            <EmptyChatAnimation />
          </div>
        ) : visibleGroups.length === 0 && (searchActive || noticesCount === 0) ? (
          <div className="chat-empty flex h-full flex-col items-center justify-center gap-2 text-label-3">
            <p className="m-0 text-[15px] font-semibold text-muted-foreground">{t('chat.noMatches')}</p>
            <span className="text-[12px]">{t('chat.tryAnotherKeyword')}</span>
          </div>
        ) : (
          streamEntries.map((entry) =>
            'notice' in entry ? (
              <div key={entry.key} className="flex justify-center py-[3px]" role="status">
                <span className="max-w-[78%] rounded-full bg-[var(--fill)] px-2.5 py-[3px] text-center text-[11px] leading-[1.5] text-[color:var(--label-3)]">
                  {entry.notice.text}
                </span>
              </div>
            ) : 'recallNotice' in entry ? (
              <div key={entry.key} className="flex justify-center py-[3px]" role="status">
                <span className="inline-flex max-w-[78%] items-center gap-1.5 rounded-full bg-[var(--fill)] px-2.5 py-[3px] text-center text-[11px] leading-[1.5] text-[color:var(--label-3)]">
                  <span>{t('status.selfRecallNotice')}</span>
                  {!entry.recallNotice.reedited && (
                    <Button
                      variant="link"
                      className="h-auto p-0 text-[11px] leading-[1.5] font-normal"
                      onClick={() => onReeditRecall(entry.recallNotice)}
                    >
                      {t('chat.reedit')}
                    </Button>
                  )}
                </span>
              </div>
            ) : entry.group.kind === 'batch' ? (
              <FileGroupItem
                key={entry.key}
                batch={entry.group}
                selfName={selfName}
                peerOnline={peer.online}
                missingFiles={missingFiles}
                onOpen={onOpen}
                onOpenImage={onOpenImage}
                onDownload={onDownload}
                onSaveAs={onSaveAs}
                onShareFile={(file) => onSendToDevice([file])}
                onDelete={onDelete}
                onDeleteMany={onDeleteMany}
                onDeleteBatch={onDeleteBatch}
                deleting={
                  Boolean(entry.group.batchId && deletingBatchIds.has(entry.group.batchId)) ||
                  entry.group.previewFiles.some((file) => deletingIds.has(file.id))
                }
                onToggleFavorite={onToggleFavorite}
                batchFavorited={
                  entry.group.batchId ? favoriteBatchIds.has(entry.group.batchId) : false
                }
                onToggleBatchFavorite={onToggleBatchFavorite}
                onToggleFilesFavorite={onToggleFilesFavorite}
                onNativeDrag={onNativeDrag}
                onOpenFolder={onOpenFolder}
                onSend={() => onSendToDevice((entry.group as BatchUploadMessage).previewFiles)}
                onRetryFile={onRetryFile}
                onSetReceiveBatchPaused={onSetReceiveBatchPaused}
                onCancelReceiveBatch={onCancelReceiveBatch}
                onSetSendBatchPaused={onSetSendBatchPaused}
                onCancelSendBatch={onCancelSendBatch}
                onOpenBatchProgress={onOpenBatchProgress}
                onRetryBatch={onRetryBatch}
                onScanStatuses={onScanStatuses}
              />
            ) : (
              <MessageItem
                key={entry.key}
                message={entry.group}
                selfName={selfName}
                peerPlatform={peer.platform}
                peerOnline={peer.online}
                missingFiles={missingFiles}
                onOpen={onOpen}
                onOpenImage={onOpenImage}
                onReveal={onReveal}
                onOpenUrl={onOpenUrl}
                onDelete={onDelete}
                deleting={deletingIds.has(entry.group.id)}
                onDownload={onDownload}
                onSaveAs={onSaveAs}
                onCopyImage={onCopyImage}
                onNativeDrag={onNativeDrag}
                onToggleFavorite={onToggleFavorite}
                onCancelReceive={onCancelReceive}
                onSetSendPaused={onSetSendPaused}
                onSetReceivePaused={onSetReceivePaused}
                onSend={(message) => onSendToDevice([message])}
                onRetrySend={onRetrySend}
              />
            ),
          )
        )}
      </div>
      {unreadMessage && (
        <button type="button" className="new-message-pill absolute bottom-4 left-1/2 z-5 -translate-x-1/2 rounded-full border! border-[color-mix(in_srgb,var(--accent)_35%,transparent)]! bg-primary! px-3.5! py-1.5! text-[12px] font-medium leading-[1.4] text-white! shadow-[0_6px_18px_rgba(0,0,0,0.18)] hover:brightness-[1.06]" onClick={onJumpToNewMessage}>
          {unreadMessage.count > 1
            ? t('chat.newMessagesCount', { count: unreadMessage.count })
            : t('chat.newMessages')}
        </button>
      )}
      {dragging && !dropOverComposer && (
        <div className="drop-overlay">
          <div>
            <IconPaperclip size={28} />
            <span>{t('chat.dropToPending')}</span>
          </div>
        </div>
      )}
    </div>
  )
}

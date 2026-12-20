import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import {
  CircleStop,
  ExternalLink,
  FolderOpen,
  Pause,
  Play,
  RotateCcw,
  Star,
  Trash2,
} from 'lucide-react'
import Avatar from '../../components/Avatar'
import FileActions, { type FileAction } from '../../components/file/FileActions'
import FileCard from '../../components/file/FileCard'
import RichNoteCard from '../../components/file/RichNoteCard'
import TextFileCard from '../../components/file/TextFileCard'
import CardBusyOverlay from '../../components/ui/card-busy-overlay'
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
import {
  ContextMenu,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import AudioMessageCard from './AudioMessageCard'
import CanceledTransferCard from './CanceledTransferCard'
import ImageMessageCard from './ImageMessageCard'
import VideoCard from './VideoCard'
import {
  LARGE_FILE_THRESHOLD,
  fileKind,
  fileTier,
  formatSize,
  isPlainTextFile,
} from '../../lib/format'
import { isRichTextFileName } from '../../lib/richHtml'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

interface MessageItemFileProps {
  message: ChatMessage
  displayName: string
  time: string
  isOut: boolean
  /** 对方设备平台，用于传输动画 */
  peerPlatform?: string
  /** 对方是否在线，离线时禁用继续传输 */
  peerOnline?: boolean
  missing: boolean
  menu: ReactNode
  onShowQr: () => void
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onReveal: (path: string) => void
  onOpenUrl: (url: string) => void
  onDownload: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onCopyImage: (path: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onToggleFavorite: (id: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void | Promise<void>
  onCancelReceive: (id: string, peerId: string) => void
  onSetSendPaused: (id: string, paused: boolean) => void
  onSetReceivePaused: (id: string, paused: boolean) => void
  onSend: (message: ChatMessage) => void
  onRetrySend: (id: string) => void
  /** 正在删除 / 撤回：卡片显示全卡 loading */
  deleting?: boolean
}

/** 文件消息卡片 */
export default function MessageItemFile({
  message,
  displayName,
  time,
  isOut,
  peerPlatform,
  peerOnline = true,
  missing,
  menu,
  onShowQr,
  onOpen,
  onOpenImage,
  onReveal,
  onOpenUrl,
  onDownload,
  onSaveAs,
  onCopyImage,
  onNativeDrag,
  onToggleFavorite,
  onDelete,
  onCancelReceive,
  onSetSendPaused,
  onSetReceivePaused,
  onSend,
  onRetrySend,
  deleting = false,
}: MessageItemFileProps) {
  const t = useT()
  const [imageLoadFailed, setImageLoadFailed] = useState(false)
  /** 暂停/继续点击后的本地即时状态，等后端回执前先冻结动画 */
  const [pendingPaused, setPendingPaused] = useState<boolean | null>(null)
  /** 取消与重传需要二次确认 */
  const [pendingConfirm, setPendingConfirm] = useState<{
    kind: 'retry' | 'cancel'
    run: () => void
  } | null>(null)

  useEffect(() => setImageLoadFailed(false), [message.filePath])
  // 后端状态回执后以真实状态为准
  useEffect(() => setPendingPaused(null), [message.status])

  /** 暂停 / 继续点击后立即冻结动画与进度，不等后端回执 */
  const togglePaused = (paused: boolean, action: () => void | Promise<void>) => {
    setPendingPaused(paused)
    void Promise.resolve()
      .then(action)
      .catch(() => setPendingPaused(null))
  }

  const size = message.fileSize ?? 0
  const tier = fileTier(size)
  const transferred = message.transferred ?? (message.status === 'done' ? size : 0)
  const percent =
    size > 0
      ? Math.min(100, Math.round((transferred / size) * 100))
      : message.status === 'done'
        ? 100
        : 0
  const inProgress = message.status === 'sending' || message.status === 'receiving' || message.status === 'paused'
  /** 点击暂停后立即生效，不等后端回执，保证传输动画马上停下 */
  const pausedNow = pendingPaused ?? message.status === 'paused'
  const isLargeCard = tier === 'large'
  // 对方离线时，收发双方进行中的大文件都按暂停态展示：冻结动画、圆环显示暂停图标、不显示传输进度
  const offlineLargePaused =
    isLargeCard && !peerOnline && (inProgress || message.status === 'pending')
  // 合并真实暂停与离线暂停，对方恢复或收到后端回执后自动回到真实状态
  const displayPaused = pausedNow || offlineLargePaused
  const requestConfirm = (kind: 'retry' | 'cancel', run: () => void) =>
    setPendingConfirm({ kind, run })
  // 进度到 100% 后隐藏进度条与进度文本（状态可能尚未切到 done）
  const progressComplete = percent >= 100
  const showProgress = inProgress && !displayPaused && !progressComplete
  const showStatusText = !(inProgress && progressComplete)
  const statusText = (() => {
    if (missing || message.status === 'missing') return t('chat.fileExpired')
    if (message.status === 'abandoned') return t('chat.sendFailed')
    if (message.status === 'done' || message.status === 'confirm') return ''
    if (message.status === 'canceled') return message.errorMessage || t('chat.canceledShort')
    if (message.status === 'failed') {
      return isOut ? t('chat.sendFailed') : t('chat.receiveFailed')
    }
    if (displayPaused) return `${message.errorMessage || t('chat.paused')} · ${percent}%`
    if (message.status === 'pending') return t('chat.waitingForPeer')
    return ''
  })()
  const kind = fileKind(message.fileName)
  const canPreview = Boolean(message.filePath && !missing)
  // 视频 / 图片 / 音频各自独立卡片，其余文件走纸质文件卡
  const videoCard = kind === 'video' && canPreview
  const audioCard = kind === 'audio' && canPreview
  const imageOnly =
    kind === 'image' && canPreview && !imageLoadFailed
  // 富文本以 HTML 文件发送，使用独立的正文预览卡
  const isRichNote = message.kind === 'file' && isRichTextFileName(message.fileName)
  // 纯文本文件在传输完成后使用纸页式正文预览卡
  const isTextPreview =
    message.kind === 'file' &&
    isPlainTextFile(message.fileName) &&
    canPreview &&
    message.status === 'done' &&
    !isRichNote
  const fileMeta = (
    <>
      {formatSize(size)}
      {showStatusText && statusText ? ` · ${statusText}` : ''}
    </>
  )
  const fileProgress = showProgress ? (
    <div className="progress">
      <span style={{ width: `${percent}%` }} />
    </div>
  ) : null
  /** 传输被取消（发送方取消 / 接收方取消）：收发双方统一渲染「已取消」卡片，只保留删除入口 */
  const canceledFile = message.status === 'canceled'
  // 接收方在传输中 / 暂停时可控制暂停与继续；资源已失效时不显示继续
  const canPauseReceive =
    !isOut && (message.status === 'receiving' || (message.status === 'paused' && !missing))
  // 中文件传输中保留发送方暂停、继续按钮；资源已失效时不显示继续
  const canTogglePause =
    isOut &&
    tier === 'medium' &&
    (message.status === 'sending' || (message.status === 'paused' && !missing))
  const canRetry =
    isOut && message.status === 'failed' && Boolean(message.filePath) && !missing
  // 分片上传（≥100MB）中断后已落盘断点，重试即从断点继续
  const canResumeSend =
    canRetry && size >= LARGE_FILE_THRESHOLD && transferred > 0 && transferred < size
  const largePauseLabel = displayPaused
    ? isOut
      ? t('chat.resumeSend')
      : t('task.resume')
    : isOut
      ? t('chat.pauseSend')
      : t('task.pause')
  // 已取消的消息仅保留删除，不提供打开 / 定位 / 收藏等操作
  const showSharedActions =
    (isLargeCard || !inProgress) &&
    message.status !== 'confirm' &&
    message.status !== 'canceled' &&
    Boolean(message.filePath) &&
    !missing
  const receivePauseActions: FileAction[] = canPauseReceive
    ? [
        {
          icon: pausedNow ? Play : Pause,
          label: pausedNow ? t('task.resume') : t('task.pause'),
          tooltip: pausedNow ? t('task.resume') : t('task.pause'),
          disabled: !peerOnline,
          onClick: () =>
            togglePaused(!pausedNow, () => onSetReceivePaused(message.id, !pausedNow)),
        },
      ]
    : []
  const sharedActions: FileAction[] =
    showSharedActions
      ? [
          ...(canResumeSend
            ? [
                {
                  icon: Play,
                  label: t('chat.resumeSend'),
                  tooltip: t('chat.resumeSend'),
                  disabled: !peerOnline,
                  onClick: () => onRetrySend(message.id),
                },
              ]
            : []),
          ...(canRetry && !canResumeSend
            ? [
                {
                  icon: RotateCcw,
                  label: t('chat.resend'),
                  tooltip: t('chat.resend'),
                  onClick: () => requestConfirm('retry', () => onRetrySend(message.id)),
                  className: 'destructive',
                },
              ]
            : []),
          {
            icon: ExternalLink,
            label: t('common.open'),
            tooltip: t('chat.openFile'),
            onClick: () => onOpen(message.filePath as string),
          },
          {
            icon: FolderOpen,
            label: t('chat.showInFolder'),
            tooltip: t('chat.showInFolder'),
            onClick: () => onReveal(message.filePath as string),
          },
          {
            icon: Star,
            iconProps: { fill: message.favorited ? 'currentColor' : 'none' },
            label: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
            tooltip: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
            onClick: () => onToggleFavorite(message.id),
            className: message.favorited ? 'starred' : '',
          },
        ]
      : []
  // 接收方统一提供删除入口，文件已失效时也允许清理消息
  const receiverDeleteActions: FileAction[] =
    !isOut && !inProgress && !message.favorited && message.status !== 'confirm'
      ? [
          {
            icon: Trash2,
            label: t('common.delete'),
            tooltip: t('common.delete'),
            onClick: () => onDelete(message.id, message.peerId, false),
            className: 'destructive',
          },
        ]
      : []
  // 统一操作数据源：大文件渲染在底部栏，小 / 中文件渲染在页脚
  const cardActions: FileAction[] = [...sharedActions, ...receiverDeleteActions]
  if (inProgress && !isOut && !isLargeCard) {
    cardActions.push({
      icon: CircleStop,
      label: t('chat.cancelReceive'),
      tooltip: t('chat.cancelReceive'),
      onClick: () =>
        requestConfirm('cancel', () => onCancelReceive(message.id, message.peerId)),
      className: 'destructive',
    })
  }
  if (receivePauseActions.length > 0 && !isLargeCard) {
    cardActions.push(...receivePauseActions)
  }
  if (canTogglePause) {
    cardActions.push({
      icon: pausedNow ? Play : Pause,
      label: pausedNow ? t('chat.resumeSend') : t('chat.pauseSend'),
      tooltip: pausedNow ? t('chat.resumeSend') : t('chat.pauseSend'),
      disabled: !peerOnline,
      onClick: () => togglePaused(!pausedNow, () => onSetSendPaused(message.id, !pausedNow)),
    })
  }
  // 小 / 中文件发送中 / 暂停时可取消，不必只靠暂停
  if (isOut && !isLargeCard && inProgress) {
    cardActions.push({
      icon: CircleStop,
      label: t('chat.cancelSend'),
      tooltip: t('chat.cancelSend'),
      onClick: () =>
        requestConfirm('cancel', () => onCancelReceive(message.id, message.peerId)),
      className: 'destructive',
    })
  }
  // 大文件传输中：暂停 / 重传 / 取消并入卡片底部操作栏，与打开、定位、收藏同排
  const transferActions: FileAction[] =
    isLargeCard && inProgress
      ? [
          ...(pausedNow && missing
            ? []
            : [
                {
                  icon: displayPaused ? Play : Pause,
                  label: largePauseLabel,
                  tooltip: largePauseLabel,
                  disabled: !peerOnline,
                  onClick: () =>
                    togglePaused(!pausedNow, () => {
                      if (isOut) {
                        onSetSendPaused(message.id, !pausedNow)
                      } else {
                        onSetReceivePaused(message.id, !pausedNow)
                      }
                    }),
                } satisfies FileAction,
              ]),
          // 重传只在发送方显示，默认常驻底部栏
          ...(isOut
            ? [
                {
                  icon: RotateCcw,
                  label: t('chat.resend'),
                  tooltip: t('chat.resend'),
                  onClick: () => requestConfirm('retry', () => onRetrySend(message.id)),
                  className: 'destructive',
                } satisfies FileAction,
              ]
            : []),
          {
            icon: CircleStop,
            label: isOut ? t('chat.cancelSend') : t('chat.cancelReceive'),
            tooltip: isOut ? t('chat.cancelSend') : t('chat.cancelReceive'),
            onClick: () =>
              requestConfirm('cancel', () => onCancelReceive(message.id, message.peerId)),
            className: 'destructive',
          },
        ]
      : []
  const fileActions = (
    <>
      {inProgress && !isOut && (
        <FileActions
          actions={[
            ...receivePauseActions,
            {
              icon: CircleStop,
              label: t('chat.cancelReceive'),
              tooltip: t('chat.cancelReceive'),
              onClick: () =>
                requestConfirm('cancel', () => onCancelReceive(message.id, message.peerId)),
              className: 'destructive',
            },
          ]}
        />
      )}
      {(sharedActions.length > 0 || receiverDeleteActions.length > 0) && (
        <FileActions
          className={isRichNote ? 'rich-note-actions' : undefined}
          actions={[...sharedActions, ...receiverDeleteActions]}
        />
      )}
    </>
  )

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className={`msg-row flex items-start gap-2 mb-4 animate-[spring-in_320ms_var(--spring)_both] ${isOut ? 'out flex-row-reverse' : 'in'}${message.favorited ? ' favorited' : ''}`} data-message-ids={message.id}>
          <Avatar name={displayName} size={36} />
          <div className={`msg-body relative flex min-w-0 max-w-[min(560px,78%)] flex-col ${isOut ? 'items-end' : 'items-start'}`}>
            <div className={`msg-meta mx-1 mt-0 mb-1 text-[12px] text-muted-foreground${isOut ? ' text-right' : ''}`}>
              {isOut ? (
                <>
                  <span className="msg-time">{time} · </span>
                  {message.favorited && (
                    <>
                      <span className="msg-favorite inline-flex items-center [vertical-align:-2px] text-favorite" aria-label={t('chat.favorite')}>
                        <Star size={11} fill="currentColor" />
                      </span>
                      {' · '}
                    </>
                  )}
                  {message.favorited ? (
                    <>
                      <span className="msg-name-first font-semibold text-favorite">{displayName.slice(0, 1)}</span>
                      {displayName.slice(1)}
                    </>
                  ) : (
                    displayName
                  )}
                </>
              ) : (
                <>
                  {message.favorited ? (
                    <>
                      <span className="msg-name-first font-semibold text-favorite">{displayName.slice(0, 1)}</span>
                      {displayName.slice(1)}
                    </>
                  ) : (
                    displayName
                  )}
                  {message.favorited && (
                    <>
                      {' · '}
                      <span className="msg-favorite inline-flex items-center [vertical-align:-2px] text-favorite" aria-label={t('chat.favorite')}>
                        <Star size={11} fill="currentColor" />
                      </span>
                    </>
                  )}
                  <span className="msg-time"> · {time}</span>
                </>
              )}
            </div>
            <div className={`msg-hover-zone${isOut ? ' out' : ''}`}>
              {canceledFile ? (
                <CanceledTransferCard
                  subtitle={message.fileName ?? undefined}
                  onDelete={() => onDelete(message.id, message.peerId, false)}
                />
              ) : imageOnly ? (
                <ImageMessageCard
                  message={message}
                  missing={missing}
                  onOpenImage={onOpenImage}
                  onSaveAs={onSaveAs}
                  onReveal={onReveal}
                  onCopyImage={onCopyImage}
                  onShowQr={onShowQr}
                  onToggleFavorite={onToggleFavorite}
                  onDelete={onDelete}
                  onNativeDrag={onNativeDrag}
                  onLoadFailed={() => setImageLoadFailed(true)}
                />
              ) : videoCard ? (
                <VideoCard
                  message={message}
                  missing={missing}
                  isOut={isOut}
                  onSaveAs={onSaveAs}
                  onReveal={onReveal}
                  onShowQr={onShowQr}
                  onToggleFavorite={onToggleFavorite}
                  onDelete={onDelete}
                  onCancelReceive={onCancelReceive}
                  onSetReceivePaused={onSetReceivePaused}
                  onNativeDrag={onNativeDrag}
                />
              ) : audioCard ? (
                <AudioMessageCard
                  message={message}
                  missing={missing}
                  isOut={isOut}
                  peerOnline={peerOnline}
                  onOpen={onOpen}
                  onReveal={onReveal}
                  onToggleFavorite={onToggleFavorite}
                  onCancelReceive={onCancelReceive}
                  onSetReceivePaused={onSetReceivePaused}
                  onNativeDrag={onNativeDrag}
                  onDelete={onDelete}
                />
              ) : isTextPreview ? (
                <TextFileCard
                  path={message.filePath as string}
                  fileName={message.fileName}
                  meta={fileMeta}
                  statusClassName={message.status}
                  actions={fileActions}
                  draggable={Boolean(message.filePath && !missing)}
                  onDragStart={(event) => {
                    if (!message.filePath || missing) return
                    event.preventDefault()
                    onNativeDrag(message.filePath, false)
                  }}
                  onOpen={() => onOpen(message.filePath as string)}
                >
                  {fileProgress}
                </TextFileCard>
              ) : isRichNote ? (
                <RichNoteCard
                  message={message}
                  missing={missing}
                  meta={fileMeta}
                  statusClassName={message.status}
                  actions={fileActions}
                  draggable={Boolean(message.filePath && !missing)}
                  onDragStart={(event) => {
                    if (!message.filePath || missing) return
                    event.preventDefault()
                    onNativeDrag(message.filePath, false)
                  }}
                  onOpen={onOpen}
                  onOpenUrl={onOpenUrl}
                  onDownload={onDownload}
                  onSend={onSend}
                  onToggleFavorite={onToggleFavorite}
                >
                  {fileProgress}
                </RichNoteCard>
              ) : (
                <FileCard
                  fileName={message.fileName}
                  size={size}
                  tier={tier}
                  statusText={showStatusText ? statusText : ''}
                  statusClassName={message.status}
                  transferred={transferred}
                  durationMs={message.durationMs}
                  active={inProgress && !displayPaused}
                  paused={displayPaused}
                  offlinePaused={offlineLargePaused}
                  isOut={isOut}
                  peerPlatform={peerPlatform}
                  actions={cardActions}
                  transferActions={transferActions}
                  onClick={
                    !isLargeCard &&
                    message.status !== 'canceled' &&
                    message.filePath &&
                    !missing
                      ? () => onOpen(message.filePath as string)
                      : undefined
                  }
                  draggable={
                    Boolean(message.filePath && !missing) && message.status !== 'canceled'
                  }
                  onDragStart={(event) => {
                    if (!message.filePath || missing) return
                    event.preventDefault()
                    onNativeDrag(message.filePath, false)
                  }}
                />
              )}
              <CardBusyOverlay active={deleting} />
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      {!deleting && menu}
      {pendingConfirm && (
        <AlertDialog
          open
          onOpenChange={(open) => {
            if (!open) setPendingConfirm(null)
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {pendingConfirm.kind === 'retry'
                  ? t('chat.retryConfirmTitle')
                  : isOut
                    ? t('chat.cancelSendConfirmTitle')
                    : t('chat.cancelReceiveConfirmTitle')}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {pendingConfirm.kind === 'retry'
                  ? t('chat.resendProgressWarning')
                  : isOut
                    ? t('chat.cancelSendConfirmDesc', {
                        file: message.fileName ?? t('chat.unnamedFile'),
                      })
                    : t('chat.cancelReceiveConfirmDesc', {
                        file: message.fileName ?? t('chat.unnamedFile'),
                      })}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
              <AlertDialogAction
                onClick={() => {
                  const run = pendingConfirm.run
                  setPendingConfirm(null)
                  run()
                }}
              >
                {pendingConfirm.kind === 'retry'
                  ? t('chat.resend')
                  : isOut
                    ? t('chat.cancelSend')
                    : t('chat.cancelReceive')}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </ContextMenu>
  )
}

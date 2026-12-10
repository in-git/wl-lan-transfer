import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import {
  CircleStop,
  Copy,
  ExternalLink,
  FolderOpen,
  Pause,
  Play,
  QrCode,
  RotateCcw,
  Save,
  Send,
  Star,
  Undo2,
} from 'lucide-react'
import Avatar from '../../components/Avatar'
import FileActions, { type FileAction } from '../../components/file/FileActions'
import FileCard from '../../components/file/FileCard'
import RichNoteCard from '../../components/file/RichNoteCard'
import TextFileCard from '../../components/file/TextFileCard'
import { FilePreviewTile } from '../../components/file/FilePreview'
import IconActionBar from '../../components/ui/icon-action-bar'
import {
  ContextMenu,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import VideoCard from './VideoCard'
import { fileExt, fileKind, fileTier, formatSize, isPlainTextFile } from '../../lib/format'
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
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onCancelReceive: (id: string, peerId: string) => void
  onSetSendPaused: (id: string, paused: boolean) => void
  onSetReceivePaused: (id: string, paused: boolean) => void
  onSend: (message: ChatMessage) => void
  onRetrySend: (id: string) => void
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
}: MessageItemFileProps) {
  const t = useT()
  const [imageLoadFailed, setImageLoadFailed] = useState(false)
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null)

  useEffect(() => setImageLoadFailed(false), [message.filePath])
  useEffect(() => setImageSize(null), [message.filePath])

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
  // 进度到 100% 后隐藏进度条与进度文本（状态可能尚未切到 done）
  const progressComplete = percent >= 100
  const showProgress = inProgress && !progressComplete
  const showStatusText = !(inProgress && progressComplete)
  const statusText = missing
    ? t('chat.fileExpired')
    : message.status === 'done'
      ? ''
      : message.status === 'failed'
        ? isOut
          ? t('chat.sendFailed')
          : t('chat.receiveFailed')
        : message.status === 'paused'
          ? `${message.errorMessage || t('chat.paused')} · ${percent}%`
          : message.status === 'confirm'
            ? ''
            : message.status === 'pending'
              ? t('chat.waitingForPeer')
              : ''
  const kind = fileKind(message.fileName)
  // CSS 锚点：image / video / audio 各自独立，其余 archive / file / doc 统一走 kind-archive 样式
  const visualKind =
    kind === 'image' || kind === 'video' || kind === 'audio' ? kind : 'archive'
  const canPreview = Boolean(message.filePath && !missing)
  // 视频单独渲染为可直接播放的视频卡，其余可预览类型共用 FilePreviewTile 主体
  const videoCard = kind === 'video' && canPreview
  // 除图片 / 视频 / 音频外，其余文件（含 pdf / txt / 文档 / 代码 / 压缩包等）统一用迷你图标卡片
  const miniCard = kind !== 'image' && kind !== 'video' && kind !== 'audio'
  const usePreviewTile = canPreview && !videoCard && !miniCard
  const imageOnly =
    kind === 'image' && canPreview && !imageLoadFailed
  // 图片（加载失败回退）/ 音频统一走 FilePreviewTile 主体 + overlay
  const previewCard = usePreviewTile
  const isImage = kind === 'image'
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
  const isLargeCard = tier === 'large'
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
  // 大文件中断后已落盘断点，重试即从断点继续
  const canResumeSend = canRetry && isLargeCard && transferred > 0 && transferred < size
  const largePauseLabel =
    message.status === 'paused'
      ? isOut
        ? t('chat.resumeSend')
        : t('task.resume')
      : isOut
        ? t('chat.pauseSend')
        : t('task.pause')
  const showSharedActions =
    (isLargeCard || !inProgress) && message.status !== 'confirm' && Boolean(message.filePath) && !missing
  const receivePauseActions: FileAction[] = canPauseReceive
    ? [
        {
          icon: message.status === 'paused' ? Play : Pause,
          label: message.status === 'paused' ? t('task.resume') : t('task.pause'),
          tooltip: message.status === 'paused' ? t('task.resume') : t('task.pause'),
          disabled: !peerOnline,
          onClick: () => onSetReceivePaused(message.id, message.status !== 'paused'),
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
          ...(canRetry
            ? [
                {
                  icon: RotateCcw,
                  label: t('chat.resend'),
                  tooltip: t('chat.resend'),
                  onClick: () => onRetrySend(message.id),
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
  // 统一操作数据源：大文件渲染在底部栏，小 / 中文件渲染在页脚
  const cardActions: FileAction[] = [...sharedActions]
  if (inProgress && !isOut && !isLargeCard) {
    cardActions.push({
      icon: CircleStop,
      label: t('chat.cancelReceive'),
      tooltip: t('chat.cancelReceive'),
      onClick: () => onCancelReceive(message.id, message.peerId),
      className: 'destructive',
    })
  }
  if (receivePauseActions.length > 0 && !isLargeCard) {
    cardActions.push(...receivePauseActions)
  }
  if (canTogglePause) {
    cardActions.push({
      icon: message.status === 'paused' ? Play : Pause,
      label: message.status === 'paused' ? t('chat.resumeSend') : t('chat.pauseSend'),
      tooltip: message.status === 'paused' ? t('chat.resumeSend') : t('chat.pauseSend'),
      disabled: !peerOnline,
      onClick: () => onSetSendPaused(message.id, message.status !== 'paused'),
    })
  }
  // 大文件传输中：暂停 / 重传 / 取消并入卡片底部操作栏，与打开、定位、收藏同排
  const transferActions: FileAction[] =
    isLargeCard && inProgress
      ? [
          ...(message.status === 'paused' && missing
            ? []
            : [
                {
                  icon: message.status === 'paused' ? Play : Pause,
                  label: largePauseLabel,
                  tooltip: largePauseLabel,
                  disabled: !peerOnline,
                  onClick: () => {
                    if (isOut) {
                      onSetSendPaused(message.id, message.status !== 'paused')
                    } else {
                      onSetReceivePaused(message.id, message.status !== 'paused')
                    }
                  },
                } satisfies FileAction,
              ]),
          {
            icon: RotateCcw,
            label: t('chat.resend'),
            tooltip: t('chat.resend'),
            disabled: !canRetry,
            onClick: () => onRetrySend(message.id),
          },
          {
            icon: CircleStop,
            label: isOut ? t('chat.cancelSend') : t('chat.cancelReceive'),
            tooltip: isOut ? t('chat.cancelSend') : t('chat.cancelReceive'),
            onClick: () => onCancelReceive(message.id, message.peerId),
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
              onClick: () => onCancelReceive(message.id, message.peerId),
              className: 'destructive',
            },
          ]}
        />
      )}
      {sharedActions.length > 0 && (
        <FileActions
          className={isRichNote ? 'rich-note-actions' : undefined}
          actions={sharedActions}
        />
      )}
    </>
  )

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div className={`msg-row ${isOut ? 'out' : 'in'}${message.favorited ? ' favorited' : ''}`} data-message-ids={message.id}>
          <Avatar name={displayName} size={36} />
          <div className="msg-body">
            <div className="msg-meta">
              {isOut ? (
                <>
                  <span className="msg-time">{time} · </span>
                  {message.favorited && (
                    <>
                      <span className="msg-favorite" aria-label={t('chat.favorite')}>
                        <Star size={11} fill="currentColor" />
                      </span>
                      {' · '}
                    </>
                  )}
                  {message.favorited ? (
                    <>
                      <span className="msg-name-first">{displayName.slice(0, 1)}</span>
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
                      <span className="msg-name-first">{displayName.slice(0, 1)}</span>
                      {displayName.slice(1)}
                    </>
                  ) : (
                    displayName
                  )}
                  {message.favorited && (
                    <>
                      {' · '}
                      <span className="msg-favorite" aria-label={t('chat.favorite')}>
                        <Star size={11} fill="currentColor" />
                      </span>
                    </>
                  )}
                  <span className="msg-time"> · {time}</span>
                </>
              )}
            </div>
            <div className={`msg-hover-zone${isOut ? ' out' : ''}`}>
              {imageOnly ? (
                <div className="chat-image-stack">
                  <div
                    className="chat-image-only"
                    role="button"
                    tabIndex={0}
                    aria-label={t('chat.openImageWithViewer')}
                    draggable={Boolean(message.filePath && !missing)}
                    onDragStart={(event) => {
                      if (!message.filePath || missing) return
                      event.preventDefault()
                      onNativeDrag(message.filePath, false)
                    }}
                    onClick={() => onOpenImage(message.filePath as string)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        if (event.target !== event.currentTarget) return
                        event.preventDefault()
                        onOpenImage(message.filePath as string)
                      }
                    }}
                  >
                    <img
                      className="chat-image"
                      src={convertFileSrc(message.filePath as string)}
                      alt={message.fileName ?? t('chat.imageAlt')}
                      draggable={false}
                      onLoad={(event) => {
                        const image = event.currentTarget
                        setImageSize({ width: image.naturalWidth, height: image.naturalHeight })
                      }}
                      onError={() => setImageLoadFailed(true)}
                    />
                    {imageSize && (
                      <span className="chat-image-size">
                        {imageSize.width} × {imageSize.height}
                      </span>
                    )}
                  </div>
                  <IconActionBar
                    actions={[
                      {
                        icon: Save,
                        label: t('chat.saveAs'),
                        tooltip: t('chat.saveAs'),
                        onClick: () => onSaveAs(message.filePath as string, message.fileName ?? undefined),
                      },
                      {
                        icon: Copy,
                        label: t('chat.copyImage'),
                        tooltip: t('chat.copyImage'),
                        onClick: () => onCopyImage(message.filePath as string),
                      },
                      {
                        icon: QrCode,
                        label: t('chat.qrCode'),
                        tooltip: t('chat.qrCode'),
                        onClick: onShowQr,
                      },
                      {
                        icon: Star,
                        iconProps: { fill: message.favorited ? 'currentColor' : 'none' },
                        label: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                        tooltip: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                        onClick: () => onToggleFavorite(message.id),
                        className: message.favorited ? 'starred' : undefined,
                      },
                      ...(isOut && !message.favorited
                        ? [
                            {
                              icon: Undo2,
                              label: t('chat.recall'),
                              tooltip: t('chat.recall'),
                              onClick: () => onDelete(message.id, message.peerId, true),
                            },
                          ]
                        : []),
                    ]}
                  />
                </div>
              ) : videoCard ? (
                <VideoCard
                  message={message}
                  missing={missing}
                  isOut={isOut}
                  onOpen={onOpen}
                  onReveal={onReveal}
                  onToggleFavorite={onToggleFavorite}
                  onCancelReceive={onCancelReceive}
                  onSetReceivePaused={onSetReceivePaused}
                  onNativeDrag={onNativeDrag}
                />
              ) : previewCard ? (
                <div
                  className={`file-card kind-${visualKind} with-preview preview-card`}
                  draggable={Boolean(message.filePath && !missing)}
                  onDragStart={(event) => {
                    if (!message.filePath || missing) return
                    event.preventDefault()
                    onNativeDrag(message.filePath, false)
                  }}
                >
                  <FilePreviewTile
                    path={message.filePath as string}
                    fileName={message.fileName}
                    className="file-card-preview"
                    onPreview={() =>
                      isImage ? onOpenImage(message.filePath as string) : onOpen(message.filePath as string)
                    }
                  />
                  <div className="preview-overlay">
                      <span className="file-size-badge">{formatSize(size)}</span>
                      {showProgress && (
                        <div className="progress">
                          <span style={{ width: `${percent}%` }} />
                        </div>
                      )}
                      {inProgress && !isOut && (
                        <FileActions
                          as="span"
                          className="preview-actions"
                          actions={[
                            ...receivePauseActions,
                            {
                              icon: CircleStop,
                              label: t('chat.cancelReceive'),
                              tooltip: t('chat.cancelReceive'),
                              onClick: () => onCancelReceive(message.id, message.peerId),
                              className: 'destructive',
                            },
                          ]}
                        />
                      )}
                      {!inProgress && message.status !== 'confirm' && message.filePath && !missing && !isImage && (
                        <FileActions
                          as="span"
                          className="preview-actions"
                          actions={[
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
                          ]}
                        />
                      )}
                    </div>
                    <div className="file-ext">{fileExt(message.fileName)}</div>
                </div>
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
                  active={message.status === 'sending' || message.status === 'receiving'}
                  paused={message.status === 'paused'}
                  isOut={isOut}
                  peerPlatform={peerPlatform}
                  actions={cardActions}
                  transferActions={transferActions}
                  onClick={
                    !isLargeCard && message.filePath && !missing
                      ? () => onOpen(message.filePath as string)
                      : undefined
                  }
                  draggable={Boolean(message.filePath && !missing)}
                  onDragStart={(event) => {
                    if (!message.filePath || missing) return
                    event.preventDefault()
                    onNativeDrag(message.filePath, false)
                  }}
                />
              )}
            </div>
          </div>
        </div>
      </ContextMenuTrigger>
      {menu}
    </ContextMenu>
  )
}

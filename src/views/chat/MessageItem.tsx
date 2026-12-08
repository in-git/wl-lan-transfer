import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { convertFileSrc } from '@tauri-apps/api/core'
import {
  Ban,
  Copy,
  Download,
  ExternalLink,
  Save,
  FolderOpen,
  Pause,
  Play,
  QrCode,
  Send,
  Star,
  Trash2,
  Undo2,
} from 'lucide-react'
import Avatar from '../../components/Avatar'
import FileActions from '../../components/file/FileActions'
import FileCard from '../../components/file/FileCard'
import RichNoteCard from '../../components/file/RichNoteCard'
import TextFileCard from '../../components/file/TextFileCard'
import { FilePreviewTile } from '../../components/file/FilePreview'
import QrCodeModal from '../../components/QrCodeModal'
import IconActionBar from '../../components/ui/icon-action-bar'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import VideoCard from './VideoCard'
import { fileExt, fileKind, fileTier, formatSize, formatTime, isPlainTextFile } from '../../lib/format'
import { parseLinkText } from '../../lib/linkPreview'
import {
  isRichHtmlMessage,
  isRichTextFileName,
  plainTextFromRichHtml,
  richMarkupForClipboard,
  sanitizeRichHtml,
} from '../../lib/richHtml'
import { useMissingFiles } from '../../hooks/useMissingFiles'
import { useT } from '../../i18n'
import type { ChatMessage } from '../../types'

/** 文本消息超过该高度时折叠，并显示「展开全文」 */
const TEXT_CLAMP_HEIGHT = 200

interface MessageItemProps {
  message: ChatMessage
  selfName: string
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onReveal: (path: string) => void
  onOpenUrl: (url: string) => void
  onDelete: (id: string, peerId: string, recall: boolean) => void
  onDownload: (path: string) => void
  onSaveAs: (path: string, fileName?: string) => void
  onCopyImage: (path: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onToggleFavorite: (id: string) => void
  onCancelReceive: (id: string, peerId: string) => void
  onSetSendPaused: (id: string, paused: boolean) => void
  onConfirmSend: (id: string) => void
  onCancelSend: (id: string) => void
  onSend: (message: ChatMessage) => void
}

export default function MessageItem({
  message,
  selfName,
  onOpen,
  onOpenImage,
  onReveal,
  onOpenUrl,
  onDelete,
  onDownload,
  onSaveAs,
  onCopyImage,
  onNativeDrag,
  onToggleFavorite,
  onCancelReceive,
  onSetSendPaused,
  onConfirmSend,
  onCancelSend,
  onSend,
}: MessageItemProps) {
  const t = useT()
  const isOut = message.direction === 'out'
  const displayName = isOut ? selfName : message.peerName
  const time = formatTime(message.senderTs || message.ts)
  const [qrOpen, setQrOpen] = useState(false)
  const [imageLoadFailed, setImageLoadFailed] = useState(false)
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null)
  const [textHeight, setTextHeight] = useState(0)
  const [textExpanded, setTextExpanded] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => setImageLoadFailed(false), [message.filePath])
  useEffect(() => setImageSize(null), [message.filePath])
  useEffect(() => setTextExpanded(false), [message.id, message.text])

  useLayoutEffect(() => {
    if (message.kind !== 'text') return
    const el = contentRef.current
    if (!el) return
    const measure = () => setTextHeight(el.scrollHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [message.kind, message.text])

  const textOverflowing = textHeight > TEXT_CLAMP_HEIGHT + 2
  const textClamped = textOverflowing && !textExpanded
  const textClampStyle = !textOverflowing || textExpanded
    ? undefined
    : { maxHeight: TEXT_CLAMP_HEIGHT, overflow: 'hidden' as const }
  const moreButton = textOverflowing ? (
    <button
      type="button"
      className="msg-more-btn"
      onClick={() => setTextExpanded((expanded) => !expanded)}
    >
      {textExpanded ? t('chat.collapse') : t('chat.viewMore')}
    </button>
  ) : null
  const plainText =
    message.kind === 'text'
      ? isRichHtmlMessage(message.text)
        ? plainTextFromRichHtml(message.text as string)
        : (message.text ?? '')
      : ''
  const textLength = plainText.length
  const textFooterMeta =
    moreButton || textLength > 200 ? (
      <>
        {moreButton}
        {textLength > 200 && (
          <span className="msg-text-count">{t('chat.charCount', { count: textLength })}</span>
        )}
      </>
    ) : null

  const isFile = message.kind !== 'text'
  const isReceiving = isFile && !isOut && (message.status === 'receiving' || message.status === 'sending')
  const missingFiles = useMissingFiles(message.filePath ? [message.filePath] : [])
  const missing = Boolean(message.filePath && missingFiles.has(message.filePath))

  const richHtml = isRichHtmlMessage(message.text)
    ? sanitizeRichHtml(message.text as string)
    : ''
  const copyValue = isFile
    ? `${message.fileName ?? ''}\n${message.filePath ?? ''}`.trim()
    : richHtml
      ? plainTextFromRichHtml(message.text as string)
      : message.text ?? ''

  const copy = async () => {
    if (!copyValue) return
    if (richHtml && typeof ClipboardItem !== 'undefined') {
      try {
        const markup = richMarkupForClipboard(message.text as string)
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([markup], { type: 'text/html' }),
            'text/plain': new Blob([copyValue], { type: 'text/plain' }),
          }),
        ])
        return
      } catch { /* 退回纯文本复制 */ }
    }
    try {
      await navigator.clipboard.writeText(copyValue)
    } catch {
      const input = document.createElement('textarea')
      input.value = copyValue
      input.style.position = 'fixed'
      input.style.opacity = '0'
      document.body.appendChild(input)
      input.select()
      document.execCommand('copy')
      input.remove()
    }
  }

  const menu = (
    <ContextMenuContent>
      {!isFile && (
        <>
          <ContextMenuItem disabled={!copyValue} onSelect={() => void copy()}>
            <Copy size={14} />
            {t('chat.copyText')}
          </ContextMenuItem>
          <ContextMenuItem disabled={!message.text} onSelect={() => onSend(message)}>
            <Send size={14} />
            {t('common.send')}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onToggleFavorite(message.id)}>
            <Star size={14} fill={message.favorited ? 'currentColor' : 'none'} />
            {message.favorited ? t('chat.unfavorite') : t('chat.favorite')}
          </ContextMenuItem>
        </>
      )}

      {isFile && (
        <>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (message.filePath && !missing) onOpen(message.filePath)
            }}
          >
            <ExternalLink size={14} />
            {t('chat.openFile')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (message.filePath && !missing) onReveal(message.filePath)
            }}
          >
            <FolderOpen size={14} />
            {t('chat.showInFolder')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (message.filePath && !missing) onDownload(message.filePath)
            }}
          >
            <Download size={14} />
            {t('chat.download')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => {
              if (!missing) setQrOpen(true)
            }}
          >
            <QrCode size={14} />
            {t('chat.qrCode')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => onSend(message)}
          >
            <Send size={14} />
            {t('common.send')}
          </ContextMenuItem>
          <ContextMenuItem
            disabled={!message.filePath || missing}
            onSelect={() => onToggleFavorite(message.id)}
          >
            <Star size={14} fill={message.favorited ? 'currentColor' : 'none'} />
            {message.favorited ? t('chat.unfavorite') : t('chat.favorite')}
          </ContextMenuItem>
          {isReceiving && (
            <ContextMenuItem
              destructive
              onSelect={() => onCancelReceive(message.id, message.peerId)}
            >
              <Ban size={14} />
              {t('chat.cancelReceive')}
            </ContextMenuItem>
          )}
        </>
      )}

      {!message.favorited && (
        <>
          <ContextMenuSeparator />
          {isOut && (
            <ContextMenuItem onSelect={() => onDelete(message.id, message.peerId, true)}>
              <Undo2 size={14} />
              {t('chat.recall')}
            </ContextMenuItem>
          )}
          <ContextMenuItem destructive onSelect={() => onDelete(message.id, message.peerId, false)}>
            <Trash2 size={14} />
            {t('common.delete')}
          </ContextMenuItem>
        </>
      )}
    </ContextMenuContent>
  )

  if (message.kind === 'text') {
    const parts = parseLinkText(message.text ?? '')
    const renderedParts = parts.map((part, index) =>
      part.url ? (
        <a
          key={index}
          className="bubble-link"
          href={part.url}
          title={t('chat.openInBrowser')}
          onClick={(event) => {
            event.preventDefault()
            onOpenUrl(part.url as string)
          }}
        >
          {part.text}
        </a>
      ) : (
        <span key={index}>{part.text}</span>
      ),
    )
    return (
      <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
      <div className={`msg-row ${isOut ? 'out' : 'in'}${message.favorited ? ' favorited' : ''}`} data-message-ids={message.id}>
        <Avatar name={displayName} size={36} />
        <div className="msg-body">
          <div className="msg-meta">
            {displayName} · {time}
            {isOut && message.status === 'pending' ? ` · ${t('chat.waitingForPeer')}` : ''}
          </div>
          <div className={`msg-hover-zone${isOut ? ' out' : ''}`}>
            {message.rich ? (
              <div className="rich-text-card">
                <div
                  ref={contentRef}
                  className={`rich-text-content${textClamped ? ' is-clamped' : ''}`}
                  style={textClampStyle}
                  onDoubleClick={() => void copy()}
                  onClick={(event) => {
                    const link = (event.target as HTMLElement).closest('a[href]')
                    if (!link) return
                    event.preventDefault()
                    onOpenUrl(link.getAttribute('href') ?? '')
                  }}
                  dangerouslySetInnerHTML={richHtml ? { __html: richHtml } : undefined}
                >
                  {richHtml ? null : renderedParts}
                </div>
                <FileActions
                  actions={[
                    {
                      icon: Copy,
                      label: t('chat.copyText'),
                      tooltip: t('chat.copyText'),
                      iconSize: 15,
                      onClick: () => void copy(),
                    },
                    {
                      icon: Star,
                      iconProps: { fill: message.favorited ? 'currentColor' : 'none' },
                      label: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                      tooltip: message.favorited ? t('chat.unfavorite') : t('chat.favorite'),
                      iconSize: 15,
                      className: message.favorited ? 'starred' : '',
                      onClick: () => onToggleFavorite(message.id),
                    },
                  ]}
                />
              </div>
            ) : (
              <div
                ref={contentRef}
                className={`bubble text-bubble${textClamped ? ' is-clamped' : ''}`}
                style={textClampStyle}
                onDoubleClick={() => void copy()}
              >
                {renderedParts}
              </div>
            )}
            {(textFooterMeta || (!message.rich && textLength > 100)) && (
              <div className="msg-text-footer">
                <span className="msg-text-footer-meta">{textFooterMeta}</span>
                {!message.rich && textLength > 100 && (
                  <IconActionBar
                    className="msg-text-actions"
                    actions={[
                      {
                        icon: Copy,
                        label: t('chat.copyText'),
                        tooltip: t('chat.copyText'),
                        onClick: () => void copy(),
                      },
                      {
                        icon: Send,
                        label: t('common.send'),
                        tooltip: t('common.send'),
                        onClick: () => onSend(message),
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
                )}
              </div>
            )}
          </div>
        </div>
      </div>
        </ContextMenuTrigger>
        {menu}
      </ContextMenu>
      <QrCodeModal
        open={qrOpen}
        path={message.filePath ?? null}
        title={message.fileName ?? t('chat.file')}
        onClose={() => setQrOpen(false)}
      />
      </>
    )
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
  // 进度到 100% 后隐藏进度条与进度文本（状态可能尚未切到 done）
  const progressComplete = percent >= 100
  const showProgress = inProgress && !progressComplete
  const showStatusText = !(inProgress && progressComplete)
  const statusText = missing
    ? t('chat.fileExpired')
    : message.status === 'done'
      ? t('chat.completed')
      : message.status === 'failed'
        ? isOut
          ? t('chat.sendFailed')
          : t('chat.receiveFailed')
        : message.status === 'paused'
          ? `${message.errorMessage || t('chat.paused')} · ${percent}%`
          : message.status === 'confirm'
            ? ''
            : message.status === 'sending'
              ? t('chat.sendingProgress', { percent })
              : t('chat.receivingProgress', { percent })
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
  const fileActions = (
    <>
      {inProgress && !isOut && (
        <FileActions
          actions={[
            {
              icon: Ban,
              label: t('chat.cancelReceive'),
              tooltip: t('chat.cancelReceive'),
              onClick: () => onCancelReceive(message.id, message.peerId),
              className: 'destructive',
            },
          ]}
        />
      )}
      {!inProgress && message.status !== 'confirm' && message.filePath && !missing && (
        <FileActions
          className={isRichNote ? 'rich-note-actions' : undefined}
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
    </>
  )
  // 中 / 大文件传输中显示暂停、继续按钮
  const canTogglePause =
    isOut && tier !== 'small' && (message.status === 'sending' || message.status === 'paused')
  const pauseAction = canTogglePause ? (
    <FileActions
      actions={[
        {
          icon: message.status === 'paused' ? Play : Pause,
          label: message.status === 'paused' ? t('chat.resumeSend') : t('chat.pauseSend'),
          tooltip: message.status === 'paused' ? t('chat.resumeSend') : t('chat.pauseSend'),
          onClick: () => onSetSendPaused(message.id, message.status !== 'paused'),
        },
      ]}
    />
  ) : null

  return (
    <>
    <ContextMenu>
      <ContextMenuTrigger asChild>
    <div className={`msg-row ${isOut ? 'out' : 'in'}${message.favorited ? ' favorited' : ''}`} data-message-ids={message.id}>
      <Avatar name={displayName} size={36} />
      <div className="msg-body">
        <div className="msg-meta">
          {displayName} · {time}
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
                    onClick: () => setQrOpen(true),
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
                        {
                          icon: Ban,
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
              active={message.status === 'sending' || message.status === 'receiving'}
              paused={message.status === 'paused'}
              actions={canTogglePause ? pauseAction : fileActions}
              actionsAlways={canTogglePause}
              onClick={
                message.filePath && !missing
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
        {isFile && message.status === 'confirm' && (
          <div className={`file-conflict-footer${isOut ? ' out' : ''}`}>
            <span className="file-conflict-label">{t('sendConfirm.fileExistsTitle')}</span>
            <button
              type="button"
              className="file-conflict-action"
              onClick={() => onConfirmSend(message.id)}
            >
              {t('sendConfirm.retry')}
            </button>
            <button
              type="button"
              className="file-conflict-action destructive"
              onClick={() => onCancelSend(message.id)}
            >
              {t('common.cancel')}
            </button>
          </div>
        )}
      </div>
    </div>
      </ContextMenuTrigger>
      {menu}
    </ContextMenu>
    <QrCodeModal
      open={qrOpen}
      path={message.filePath ?? null}
      title={message.fileName ?? t('chat.file')}
      onClose={() => setQrOpen(false)}
    />
    </>
  )
}

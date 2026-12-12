import { useState } from 'react'
import {
  AlertCircle,
  Check,
  ExternalLink,
  FolderOpen,
  Layers,
  Loader2,
  Pause,
} from 'lucide-react'
import Avatar from '../../components/Avatar'
import FileTile from '../../components/file/FileTile'
import FileGridDialog from '../../components/file/FileGridDialog'
import FileTypeIcon from '../../components/file/FileTypeIcon'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '../../components/ui/context-menu'
import { fileKind, formatSize, formatTime } from '../../lib/format'
import type { ChatMessage, SuperBatchUploadMessage } from '../../types'

interface SuperBatchGroupItemProps {
  group: SuperBatchUploadMessage
  selfName: string
  /** 列表层统一批量检测出的失效文件路径 */
  missingFiles: Set<string>
  onOpen: (path: string) => void
  onOpenImage: (path: string) => void
  onDownload: (path: string) => void
  onShareFile: (file: ChatMessage) => void
  onToggleFavorite: (id: string) => void
  onNativeDrag: (path: string, shiftKey: boolean) => void
  onOpenFolder: (path: string) => void
}

/** 超级批量上传卡片状态 */
type SuperBatchState = 'transferring' | 'waiting' | 'paused' | 'partial' | 'failed' | 'done'

/** 聊天流中的超级批量上传卡片：一次超过 1000 个文件的发送聚合为一张卡片，
 * 独立于普通批量上传（batch）卡片，展示整次会话的聚合进度与文件预览 */
export default function SuperBatchGroupItem({
  group,
  selfName,
  missingFiles,
  onOpen,
  onOpenImage,
  onDownload,
  onShareFile,
  onToggleFavorite,
  onNativeDrag,
  onOpenFolder,
}: SuperBatchGroupItemProps) {
  const files = group.previewFiles
  const [modalOpen, setModalOpen] = useState(false)
  const first = files[0] ?? ({
    id: group.id,
    peerId: group.peerId,
    peerName: group.peerName,
    direction: group.direction,
    kind: 'file',
    status: 'done',
    ts: group.ts,
    seq: group.seq,
    senderTs: group.senderTs,
  } as ChatMessage)
  const isOut = first.direction === 'out'
  const displayName = isOut ? selfName : first.peerName

  const inFlight = files.some(
    (file) =>
      file.status === 'sending' ||
      file.status === 'receiving' ||
      file.status === 'pending' ||
      file.status === 'confirm',
  )
  const pausedNow = !inFlight && files.some((file) => file.status === 'paused')
  // 整次超级批量已结束（无进行中文件）才进入终态展示，避免预览截断误判
  const finished = !inFlight && !pausedNow
  const state: SuperBatchState = !finished
    ? pausedNow
      ? 'paused'
      : files.some((file) => file.status === 'sending' || file.status === 'receiving')
        ? 'transferring'
        : 'waiting'
    : group.failed > 0
      ? group.done > 0
        ? 'partial'
        : 'failed'
      : 'done'
  const finishedMode = state === 'done' || state === 'partial' || state === 'failed'
  const percent =
    group.total > 0 ? Math.min(100, Math.round((group.done / group.total) * 100)) : 0
  const stateError = state === 'partial' || state === 'failed'
  const stateText: Record<SuperBatchState, string> = {
    transferring: '超级批量传输中',
    waiting: '等待对方接收',
    paused: '已暂停',
    partial: '部分文件传输失败',
    failed: '传输失败',
    done: '超级批量传输完成',
  }
  const tiles = files.slice(0, 8)
  const folderPath = (() => {
    const file = files.find((item) => item.filePath && !missingFiles.has(item.filePath))
    if (!file?.filePath) return null
    return file.filePath.replace(/[\\/][^\\/]*$/, '')
  })()
  const meta = isOut ? `${group.total} 个文件 · ${formatSize(group.totalBytes)}` : `${group.total} 个文件 · ${formatSize(group.totalBytes)}`

  const menu = (
    <ContextMenuContent>
      <ContextMenuItem
        disabled={!folderPath}
        onSelect={() => folderPath && onOpenFolder(folderPath)}
      >
        <FolderOpen size={14} />
        打开文件夹
      </ContextMenuItem>
      <ContextMenuItem onSelect={() => setModalOpen(true)}>
        <ExternalLink size={14} />
        查看全部文件
      </ContextMenuItem>
    </ContextMenuContent>
  )

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className={`msg-row ${isOut ? 'out' : 'in'}`}
            data-message-ids={files.map((file) => file.id).join(' ')}
          >
            <Avatar name={displayName} size={36} />
            <div className="msg-body">
              <div className="msg-meta">
                {isOut ? (
                  <>
                    <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
                    {displayName}
                  </>
                ) : (
                  <>
                    {displayName}
                    <span className="msg-time"> · {formatTime(first.senderTs || first.ts)}</span>
                  </>
                )}
              </div>
              <div className="super-batch-card" role="group" aria-label={`超级批量上传 ${group.total} 个文件`}>
                <div className="batch-receiving-head">
                  <span
                    className={`batch-receiving-anim${stateError ? ' is-error' : ''}`}
                    aria-hidden="true"
                  >
                    {state === 'transferring' || state === 'waiting' ? (
                      <Loader2 size={18} className="spin" />
                    ) : state === 'paused' ? (
                      <Pause size={18} />
                    ) : state === 'done' ? (
                      <Check size={18} />
                    ) : (
                      <>
                        <Layers size={18} />
                        <AlertCircle size={12} />
                      </>
                    )}
                  </span>
                  <div className="batch-receiving-text">
                    <div className="batch-receiving-title">{stateText[state]}</div>
                    <div className="batch-receiving-sub">{meta}</div>
                  </div>
                </div>
                <div className={`batch-receiving-track${stateError ? ' is-error' : ''}`}>
                  <span style={{ width: `${percent}%` }} />
                </div>
                <div className="batch-receiving-meta">
                  <span>
                    {group.done} / {group.total}
                  </span>
                  <span>
                    {percent}%
                    {group.failed > 0 ? ` · 失败 ${group.failed}` : ''}
                  </span>
                </div>
                {finishedMode && (
                  <div className="super-batch-grid">
                    {tiles.map((file) => {
                      const missing = Boolean(file.filePath && missingFiles.has(file.filePath))
                      const canUse = Boolean(file.filePath && !missing)
                      return (
                        <FileTile
                          key={file.id}
                          file={file}
                          missing={missing}
                          variant="grid"
                          favorited={file.favorited ?? false}
                          onOpen={canUse ? onOpen : undefined}
                          onOpenImage={canUse ? onOpenImage : undefined}
                          onDownload={canUse ? onDownload : undefined}
                          onShare={canUse ? () => onShareFile(file) : undefined}
                          onToggleFavorite={canUse ? () => onToggleFavorite(file.id) : undefined}
                          onNativeDrag={canUse ? (path) => onNativeDrag(path, false) : undefined}
                          onShowDetails={() => setModalOpen(true)}
                        />
                      )
                    })}
                    {group.total > tiles.length && (
                      <button
                        type="button"
                        className="super-batch-more"
                        onClick={() => setModalOpen(true)}
                        aria-label="查看全部文件"
                      >
                        +{group.total - tiles.length}
                      </button>
                    )}
                  </div>
                )}
                {finishedMode && folderPath && (
                  <button
                    type="button"
                    className="super-batch-folder"
                    onClick={() => onOpenFolder(folderPath)}
                  >
                    <FolderOpen size={13} />
                    打开文件夹
                  </button>
                )}
              </div>
            </div>
          </div>
        </ContextMenuTrigger>
        {menu}
      </ContextMenu>

      <FileGridDialog
        open={modalOpen}
        onOpenChange={setModalOpen}
        batchId=""
        initialFiles={files}
        total={group.total}
        initialMissing={missingFiles}
        title={`超级批量上传 · ${group.total} 个文件`}
        description={`已完成 ${group.done} / ${group.total} · ${formatSize(group.totalBytes)}${
          group.failed > 0 ? ` · 失败 ${group.failed}` : ''
        }`}
      >
        {(visibleFiles) =>
          visibleFiles.map((file) => {
            const missing = Boolean(file.filePath && missingFiles.has(file.filePath))
            const canPreview = Boolean(file.filePath && !missing)
            const status = missing
              ? '文件已失效'
              : file.status === 'done'
                ? '已完成'
                : file.status === 'failed'
                  ? '失败'
                  : file.status === 'paused'
                    ? '已暂停'
                    : file.direction === 'out'
                      ? '发送中'
                      : '接收中'
            const statusClass = missing
              ? 'missing'
              : file.status === 'done'
                ? 'done'
                : file.status === 'failed'
                  ? 'failed'
                  : file.status
            const openFile = () => {
              if (!canPreview) return
              if (fileKind(file.fileName) === 'image') onOpenImage(file.filePath as string)
              else onOpen(file.filePath as string)
            }
            return (
              <div
                className="file-group-row grid"
                key={file.id}
                onClick={(event) => {
                  if ((event.target as HTMLElement).closest('button, [role="button"]')) return
                  openFile()
                }}
                onDragStart={(event) => {
                  if (!file.filePath || missing) return
                  event.preventDefault()
                  onNativeDrag(file.filePath, false)
                }}
                draggable={canPreview}
              >
                <span className="file-group-preview-wrap">
                  <span className="file-group-preview-fallback">
                    <span className="file-type-icon">
                      <FileTypeIcon fileName={file.fileName} size={36} />
                    </span>
                  </span>
                </span>
                <span className="file-group-detail">
                  <span className="file-group-name" title={file.fileName ?? ''}>
                    {file.fileName ?? '未命名文件'}
                  </span>
                  <span className="file-group-size">{formatSize(file.fileSize)}</span>
                  <span className="file-group-path" title={file.filePath ?? ''}>
                    {file.filePath ?? '无本地路径'}
                  </span>
                </span>
                <span className="file-group-actions" onClick={(event) => event.stopPropagation()}>
                  <span className={`file-group-badge status ${statusClass}`}>{status}</span>
                </span>
              </div>
            )
          })
        }
      </FileGridDialog>
    </>
  )
}

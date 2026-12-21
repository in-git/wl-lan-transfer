import { useState } from 'react'
import { Star } from 'lucide-react'
import Avatar from '../../components/Avatar'
import QrCodeModal from '../../components/QrCodeModal'
import CardBusyOverlay from '../../components/ui/card-busy-overlay'
import {
  ContextMenu,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import { useTransferActionLock } from '../../hooks/useTransferActionLock'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import { formatTime } from '../../lib/format'
import BatchProgressCard from './file-group/BatchProgressCard'
import BulkSummaryCard from './file-group/BulkSummaryCard'
import CanceledBatchRow from './file-group/CanceledBatchRow'
import FileDetailsDialog from './file-group/FileDetailsDialog'
import FileGroupActionBar from './file-group/FileGroupActionBar'
import FileGroupGrid from './file-group/FileGroupGrid'
import GroupContextMenu from './file-group/GroupContextMenu'
import type { FileGroupActionLock, FileGroupItemProps } from './file-group/types'
import { useGridResize } from './file-group/useGridResize'
import { getFileGroupView } from './file-group/view'

export default function FileGroupItem(props: FileGroupItemProps) {
  const t = useT()
  const {
    batch,
    selfName,
    peerOnline,
    deleting = false,
    missingFiles,
    onOpen,
    onOpenImage,
    onDownload,
    onSaveAs,
    onShareFile,
    onDelete,
    onDeleteMany,
    onDeleteBatch,
    onToggleFavorite,
    batchFavorited,
    onToggleBatchFavorite,
    onToggleFilesFavorite,
    onNativeDrag,
    onOpenFolder,
    onSend,
    onRetryFile,
    onScanStatuses,
    onSetReceiveBatchPaused,
    onCancelReceiveBatch,
    onSetSendBatchPaused,
    onCancelSendBatch,
    onOpenBatchProgress,
    onRetryBatch,
  } = props
  const lock: FileGroupActionLock = useTransferActionLock()
  const files = batch.previewFiles
  const [modalOpen, setModalOpen] = useState(false)
  const [qrPath, setQrPath] = useState<string | null>(null)
  const view = getFileGroupView({
    batch,
    files,
    selfName,
    missingFiles,
    batchFavorited,
    peerOnline,
  })
  const { gridWidth, resizing, resizeHandlers } = useGridResize(view.isOut)
  const { first, lockKey, isOut, displayName } = view
  const isBulk = batch.total > 2000 && !batch.cluster

  /** 接收方 bulk 批次无预览文件路径，打开设备接收目录查看落盘文件 */
  const openReceivedFolder = async () => {
    const dir =
      (await api.peerFolderInfo(first.peerId)) ??
      (await api.ensurePeerFolder(first.peerId, first.peerName))
    if (!dir) return
    const separator = dir.includes('\\') ? '\\' : '/'
    onOpenFolder(`${dir.replace(/[\\/]+$/, '')}${separator}received`)
  }

  const openModal = () => {
    onScanStatuses?.()
    setModalOpen(true)
  }

  const toggleAllFavorites = () => {
    if (batch.cluster || !batch.batchId) {
      const next = !view.allFavorited
      onToggleFilesFavorite(
        files.filter((file) => (next ? !file.favorited : file.favorited)).map((file) => file.id),
        next,
      )
      return
    }
    onToggleBatchFavorite(batch.batchId, !view.allFavorited)
  }

  const recallAll = () => {
    if (!view.hasOutgoing) return
    void lock.run(lockKey('recall'), () =>
      batch.cluster
        ? onDeleteMany(files.map((file) => file.id), first.peerId, true)
        : onDeleteBatch(batch.batchId, first.peerId, true),
    )
  }

  const deleteAll = () =>
    lock.run(lockKey('delete'), () =>
      batch.cluster
        ? onDeleteMany(files.map((file) => file.id), first.peerId, false)
        : onDeleteBatch(batch.batchId, first.peerId, false),
    )

  if (view.canceledMode) {
    return (
      <CanceledBatchRow
        batch={batch}
        first={first}
        displayName={displayName}
        busy={lock.busy}
        deleting={deleting}
        onDelete={deleteAll}
      />
    )
  }

  const actionBar = (
    <FileGroupActionBar
      batch={batch}
      first={first}
      isOut={isOut}
      allFavorited={view.allFavorited}
      folderPath={view.folderPath}
      onOpenReceivedFolder={!isOut && isBulk ? openReceivedFolder : undefined}
      hasOutgoing={view.hasOutgoing}
      failed={view.failed}
      peerOnline={peerOnline ?? true}
      lock={lock}
      lockKey={lockKey}
      toggleAllFavorites={toggleAllFavorites}
      recallAll={recallAll}
      deleteAll={deleteAll}
      onOpenFolder={onOpenFolder}
      onRetryBatch={onRetryBatch}
      onSend={onSend}
    />
  )

  if (isBulk && view.batchSettled) {
    return (
      <BulkSummaryCard
        batch={batch}
        first={first}
        isOut={isOut}
        displayName={displayName}
        sizeTotal={view.sizeTotal}
        failed={view.failed}
        actions={actionBar}
      />
    )
  }

  if (view.batchInProgress) {
    return (
      <BatchProgressCard
        batch={batch}
        first={first}
        isOut={isOut}
        displayName={displayName}
        peerOnline={peerOnline ?? true}
        state={view.batchRecvState}
        doneFiles={view.doneFiles}
        failed={view.failed}
        sizeTotal={view.sizeTotal}
        lock={lock}
        lockKey={lockKey}
        onOpenBatchProgress={onOpenBatchProgress}
        onSetReceiveBatchPaused={onSetReceiveBatchPaused}
        onCancelReceiveBatch={onCancelReceiveBatch}
        onSetSendBatchPaused={onSetSendBatchPaused}
        onCancelSendBatch={onCancelSendBatch}
        onRetryBatch={onRetryBatch}
      />
    )
  }

  const menu = (
    <GroupContextMenu
      first={first}
      missingFiles={missingFiles}
      lock={lock}
      lockKey={lockKey}
      setQrPath={setQrPath}
      onSend={onSend}
      openModal={openModal}
    />
  )

  const detailsDialog = (
    <FileDetailsDialog
      open={modalOpen}
      onOpenChange={setModalOpen}
      batch={batch}
      files={files}
      missingFiles={missingFiles}
      done={view.done}
      missingCount={view.missingCount}
      batchFavorited={batchFavorited}
      peerOnline={peerOnline ?? true}
      lock={lock}
      lockKey={lockKey}
      setQrPath={setQrPath}
      onOpen={onOpen}
      onOpenImage={onOpenImage}
      onDownload={onDownload}
      onNativeDrag={onNativeDrag}
      onToggleFavorite={onToggleFavorite}
      onRetryFile={onRetryFile}
      onDelete={onDelete}
    />
  )

  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            className={`msg-row flex items-start gap-2 mb-4 animate-[spring-in_320ms_var(--spring)_both] ${isOut ? 'out flex-row-reverse' : 'in'}${view.allFavorited ? ' favorited' : ''}`}
            data-message-ids={files.map((file) => file.id).join(' ')}
          >
            <Avatar name={displayName} size={36} />
            <div className={`msg-body relative flex min-w-0 max-w-[min(560px,78%)] flex-col ${isOut ? 'items-end' : 'items-start'} is-file-grid`}>
              <div className={`msg-meta mx-1 mt-0 mb-1 text-[12px] text-muted-foreground${isOut ? ' text-right' : ''}`}>
                {isOut ? (
                  <>
                    <span className="msg-time">{formatTime(first.senderTs || first.ts)} · </span>
                    {view.allFavorited && (
                      <>
                        <span className="msg-favorite inline-flex items-center [vertical-align:-2px] text-favorite" aria-label={t('chat.favorite')}>
                          <Star size={11} fill="currentColor" />
                        </span>
                        {' · '}
                      </>
                    )}
                    {view.allFavorited ? (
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
                    {view.allFavorited ? (
                      <>
                        <span className="msg-name-first font-semibold text-favorite">{displayName.slice(0, 1)}</span>
                        {displayName.slice(1)}
                      </>
                    ) : (
                      displayName
                    )}
                    {view.allFavorited && (
                      <>
                        {' · '}
                        <span className="msg-favorite inline-flex items-center [vertical-align:-2px] text-favorite" aria-label={t('chat.favorite')}>
                          <Star size={11} fill="currentColor" />
                        </span>
                      </>
                    )}
                    <span className="msg-time"> · {formatTime(first.senderTs || first.ts)}</span>
                  </>
                )}
              </div>
              <FileGroupGrid
                batch={batch}
                tiles={view.tiles}
                overflowFiles={view.overflowFiles}
                extra={view.extra}
                hasOverflow={view.hasOverflow}
                missingFiles={missingFiles}
                gridWidth={gridWidth}
                resizing={resizing}
                resizeHandlers={resizeHandlers}
                isOut={isOut}
                lock={lock}
                lockKey={lockKey}
                openModal={openModal}
                setQrPath={setQrPath}
                onOpen={onOpen}
                onOpenImage={onOpenImage}
                onDownload={onDownload}
                onSaveAs={onSaveAs}
                onShareFile={onShareFile}
                onNativeDrag={onNativeDrag}
                onToggleFavorite={onToggleFavorite}
              />
              {actionBar}
              <CardBusyOverlay active={deleting} />
            </div>
          </div>
        </ContextMenuTrigger>
        {!deleting && menu}
      </ContextMenu>

      {detailsDialog}

      <QrCodeModal
        open={Boolean(qrPath)}
        path={qrPath}
        title={files.find((file) => file.filePath === qrPath)?.fileName ?? t('chat.file')}
        onClose={() => setQrPath(null)}
      />
    </>
  )
}

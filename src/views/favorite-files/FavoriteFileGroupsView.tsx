import type { ReactNode } from 'react'
import { FavoriteFilesAnimation } from '../../components/animations'
import FileFolderCard from '../../components/file/FileFolderCard'
import FileGridDialog from '../../components/file/FileGridDialog'
import { formatSize, formatTime } from '../../lib/format'
import { useT } from '../../i18n'
import LazyGridCell from './LazyGridCell'
import type { FavoriteFileGroup, FavoriteFileView } from './types'
import type { ChatMessage } from '../../types'

interface FavoriteFileGroupsViewProps {
  fileGroups: FavoriteFileGroup[]
  fileView: FavoriteFileView
  missingFiles: Set<string>
  modalGroup: FavoriteFileGroup | undefined
  modalFiles: ChatMessage[]
  onOpenFile: (file: ChatMessage) => void
  onShowGroup: (key: string) => void
  onCloseModal: () => void
  onUnfavoriteFiles: (ids: string[]) => void
  onUnfavoriteBatches?: (batchIds: string[]) => void
  renderFile: (file: ChatMessage, variant?: 'card' | 'list', showFavorite?: boolean) => ReactNode
}

export default function FavoriteFileGroupsView({
  fileGroups,
  fileView,
  missingFiles,
  modalGroup,
  modalFiles,
  onOpenFile,
  onShowGroup,
  onCloseModal,
  onUnfavoriteFiles,
  onUnfavoriteBatches,
  renderFile,
}: FavoriteFileGroupsViewProps) {
  const t = useT()
  const total = modalGroup?.total ?? modalFiles.length
  const totalSize =
    modalGroup?.totalSize ??
    modalFiles.reduce((sum, file) => sum + (file.fileSize ?? 0), 0)

  return (
    <>
      <div className="important-list">
        {fileGroups.length === 0 ? (
          <div className="important-empty">
            <FavoriteFilesAnimation />
          </div>
        ) : (
          <section className="important-section">
            {fileView === 'grid' ? (
              <div className="important-file-grid">
                {fileGroups.map((group) =>
                  group.batchId || group.files.length > 1 ? (
                    <LazyGridCell key={group.key} className="is-folder">
                      <FileFolderCard
                        files={group.files}
                        total={group.total}
                        totalSize={group.totalSize}
                        missingFiles={missingFiles}
                        onOpenFile={onOpenFile}
                        onUnfavorite={() =>
                          group.batchId
                            ? onUnfavoriteBatches?.([group.batchId])
                            : onUnfavoriteFiles(group.files.map((file) => file.id))
                        }
                        onShowAll={() => onShowGroup(group.key)}
                      />
                    </LazyGridCell>
                  ) : (
                    <LazyGridCell key={group.key}>{renderFile(group.files[0])}</LazyGridCell>
                  ),
                )}
              </div>
            ) : (
              <div className="important-file-list">
                {fileGroups.map((group) =>
                  group.batchId || group.files.length > 1 ? (
                    <div key={group.key}>
                      <FileFolderCard
                        variant="list"
                        files={group.files}
                        total={group.total}
                        totalSize={group.totalSize}
                        missingFiles={missingFiles}
                        onOpenFile={onOpenFile}
                        onUnfavorite={() =>
                          group.batchId
                            ? onUnfavoriteBatches?.([group.batchId])
                            : onUnfavoriteFiles(group.files.map((file) => file.id))
                        }
                        onShowAll={() => onShowGroup(group.key)}
                      />
                    </div>
                  ) : (
                    <div key={group.key}>{renderFile(group.files[0])}</div>
                  ),
                )}
              </div>
            )}
          </section>
        )}
      </div>

      <FileGridDialog
        open={Boolean(modalGroup)}
        onOpenChange={(open) => {
          if (!open) onCloseModal()
        }}
        batchId={modalGroup?.batchId ?? ''}
        initialFiles={modalFiles}
        total={total}
        title={t('chat.filesWithSize', {
          count: total,
          size: formatSize(totalSize),
        })}
        description={
          modalFiles[0]
            ? `${formatTime(modalFiles[0].senderTs || modalFiles[0].ts)} · ${modalFiles[0].peerName}`
            : undefined
        }
      >
        {(visibleFiles) =>
          visibleFiles.map((file) => (
            <div key={file.id}>{renderFile(file, 'card', false)}</div>
          ))
        }
      </FileGridDialog>
    </>
  )
}

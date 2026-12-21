import { FolderOpen, RotateCcw, Send, Star, Trash2, Undo2 } from 'lucide-react'
import IconActionBar from '../../../components/ui/icon-action-bar'
import { useT } from '../../../i18n'
import type { BatchUploadMessage, ChatMessage } from '../../../types'
import type { FileGroupActionLock } from './types'

interface FileGroupActionBarProps {
  batch: BatchUploadMessage
  first: ChatMessage
  isOut: boolean
  allFavorited: boolean
  folderPath: string | null
  /** 接收方 bulk 批次无预览文件路径时，打开接收目录 */
  onOpenReceivedFolder?: () => void | Promise<void>
  hasOutgoing: boolean
  failed: number
  peerOnline: boolean
  lock: FileGroupActionLock
  lockKey: (action: string) => string
  toggleAllFavorites: () => void
  recallAll: () => void
  deleteAll: () => void
  onOpenFolder: (path: string) => void
  onRetryBatch: (batchId: string, peerId: string, direction: 'in' | 'out') => void | Promise<void>
  onSend: () => void
}

export default function FileGroupActionBar({
  batch,
  first,
  isOut,
  allFavorited,
  folderPath,
  onOpenReceivedFolder,
  hasOutgoing,
  failed,
  peerOnline,
  lock,
  lockKey,
  toggleAllFavorites,
  recallAll,
  deleteAll,
  onOpenFolder,
  onRetryBatch,
  onSend,
}: FileGroupActionBarProps) {
  const t = useT()
  const { busy, pending, run } = lock
  return (
        <IconActionBar
          className="file-grid-bar"
          busy={busy}
          actions={[
            {
              icon: Star,
              iconProps: { fill: allFavorited ? 'currentColor' : 'none' },
              label: allFavorited ? t('chat.unfavorite') : t('chat.favorite'),
              tooltip: allFavorited ? t('chat.unfavorite') : t('chat.favorite'),
              onClick: () => void run(lockKey('favorite'), toggleAllFavorites),
              loading: pending === lockKey('favorite'),
              className: allFavorited ? 'starred' : undefined,
            },
            ...(folderPath || onOpenReceivedFolder
              ? [
                  {
                    icon: FolderOpen,
                    label: t('chat.openFolder'),
                    tooltip: t('chat.openFolder'),
                    onClick: () =>
                      void run(lockKey('open-folder'), async () => {
                        if (folderPath) onOpenFolder(folderPath)
                        else await onOpenReceivedFolder?.()
                      }),
                    loading: pending === lockKey('open-folder'),
                  },
                ]
              : []),
            ...(hasOutgoing
              ? [
                  {
                    icon: Undo2,
                    label: t('chat.recall'),
                    tooltip: t('chat.recall'),
                    onClick: recallAll,
                    loading: pending === lockKey('recall'),
                  },
                ]
              : []),
            ...(failed > 0 && !batch.cluster
              ? [
                  {
                    icon: RotateCcw,
                    label: t('chat.batchRetryFailed'),
                    tooltip: t('chat.batchRetryFailed'),
                    onClick: () =>
                      void run(lockKey('retry'), () =>
                        onRetryBatch(batch.batchId, first.peerId, isOut ? 'out' : 'in'),
                      ),
                    loading: pending === lockKey('retry'),
                    disabled: !peerOnline,
                  },
                ]
              : []),
            {
              icon: Trash2,
              label: t('common.delete'),
              tooltip: t('common.delete'),
              onClick: deleteAll,
              loading: pending === lockKey('delete'),
            },
            ...(batch.previewFiles.length > 0
              ? [
                  {
                    icon: Send,
                    label: t('common.send'),
                    tooltip: t('common.send'),
                    onClick: () => void run(lockKey('send'), onSend),
                    loading: pending === lockKey('send'),
                  },
                ]
              : []),
          ]}
        />
  )
}

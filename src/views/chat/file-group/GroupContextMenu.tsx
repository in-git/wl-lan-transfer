import { ExternalLink, QrCode, Send } from 'lucide-react'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
} from '../../../components/ui/context-menu'
import { useT } from '../../../i18n'
import type { ChatMessage } from '../../../types'
import type { FileGroupActionLock } from './types'

interface GroupContextMenuProps {
  first: ChatMessage
  missingFiles: Set<string>
  lock: FileGroupActionLock
  lockKey: (action: string) => string
  setQrPath: (path: string) => void
  onSend: () => void
  openModal: () => void
}

export default function GroupContextMenu({
  first,
  missingFiles,
  lock,
  lockKey,
  setQrPath,
  onSend,
  openModal,
}: GroupContextMenuProps) {
  const t = useT()
  const { busy, run } = lock
  return (
    <ContextMenuContent>
      <ContextMenuItem
        disabled={busy || !first.filePath || (Boolean(first.filePath) && missingFiles.has(first.filePath!))}
        onSelect={() => {
          if (busy || !first.filePath || missingFiles.has(first.filePath)) return
          void run(lockKey('qr'), () => setQrPath(first.filePath as string))
        }}
      >
        <QrCode size={14} />
        {t('chat.qrCode')}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <ContextMenuItem
        disabled={busy}
        onSelect={() => void run(lockKey('send'), onSend)}
      >
        <Send size={14} />
        {t('common.send')}
      </ContextMenuItem>
      <ContextMenuItem
        disabled={busy}
        onSelect={() => void run(lockKey('view-files'), openModal)}
      >
        <ExternalLink size={14} />
        {t('chat.viewFiles')}
      </ContextMenuItem>
    </ContextMenuContent>
  )
}

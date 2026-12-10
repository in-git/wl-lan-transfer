import type {
  ClipboardEvent as ReactClipboardEvent,
  FormEvent as ReactFormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
  RefObject,
} from 'react'
import { IconPaperclip, IconSend } from '../../../components/Icons'
import { Button } from '../../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip'
import { useT } from '../../../i18n'
import type { ConversationTarget } from '../../../types'

interface ComposerInputProps {
  richMode: boolean
  peer: ConversationTarget
  text: string
  onTextChange: (value: string) => void
  richInputRef: RefObject<HTMLDivElement>
  dropOverComposer: boolean
  onDragOver: (event: ReactDragEvent<HTMLDivElement | HTMLTextAreaElement>) => void
  onDrop: (event: ReactDragEvent<HTMLDivElement | HTMLTextAreaElement>) => void
  onRichClick: (event: ReactMouseEvent<HTMLDivElement>) => void
  onRichPaste: (event: ReactClipboardEvent<HTMLDivElement>) => void
  onRichInput: (event: ReactFormEvent<HTMLDivElement>) => void
  onRichKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  onTextPaste: (event: ReactClipboardEvent<HTMLTextAreaElement>) => void
  onTextKeyDown: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void
  canSend: boolean
  canSendPending: boolean
  pendingCount: number
  onSendClick: () => void
}

/** 文本 / 富文本输入区与发送按钮 */
export default function ComposerInput({
  richMode,
  peer,
  text,
  onTextChange,
  richInputRef,
  dropOverComposer,
  onDragOver,
  onDrop,
  onRichClick,
  onRichPaste,
  onRichInput,
  onRichKeyDown,
  onTextPaste,
  onTextKeyDown,
  canSend,
  canSendPending,
  pendingCount,
  onSendClick,
}: ComposerInputProps) {
  const t = useT()
  const sendLabel = peer.online ? t('chat.sendTo', { name: peer.name }) : t('chat.sendToOffline', { name: peer.name })

  return (
    <div className="composer-row">
      <div className="textarea-wrap">
        {dropOverComposer && (
          <div className="drop-overlay composer-drop-overlay">
            <div>
              <IconPaperclip size={22} />
              <span>{t('chat.dropToSend')}</span>
            </div>
          </div>
        )}
        {richMode ? (
          <div
            ref={richInputRef}
            className="composer-input composer-rich-input"
            role="textbox"
            aria-multiline="true"
            aria-label={sendLabel}
            contentEditable
            suppressContentEditableWarning
            onDragOver={onDragOver}
            onDrop={onDrop}
            onClick={onRichClick}
            data-placeholder={
              peer.online
                ? t('chat.composerPlaceholder', { name: peer.name })
                : t('chat.composerOffline')
            }
            onInput={onRichInput}
            onPaste={onRichPaste}
            onKeyDown={onRichKeyDown}
          />
        ) : (
          <textarea
            className="composer-input"
            value={text}
            rows={1}
            aria-label={sendLabel}
            placeholder={
              peer.online
                ? t('chat.composerPlaceholder', { name: peer.name })
                : t('chat.composerOffline')
            }
            onChange={(event) => {
              onTextChange(event.target.value)
            }}
            onDragOver={onDragOver}
            onDrop={onDrop}
            onPaste={onTextPaste}
            onKeyDown={onTextKeyDown}
          />
        )}
        <div className="composer-actions">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                className="send-btn"
                size="icon"
                disabled={!(canSend || canSendPending)}
                aria-label={canSendPending ? t('chat.sendFileCount', { count: pendingCount }) : t('common.send')}
                onClick={onSendClick}
              >
                <IconSend size={19} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {canSendPending ? t('chat.sendFileCount', { count: pendingCount }) : canSend ? t('common.send') : t('chat.cannotSend')}
            </TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  )
}

import type {
  ClipboardEvent as ReactClipboardEvent,
  FormEvent as ReactFormEvent,
  KeyboardEvent as ReactKeyboardEvent,
  DragEvent as ReactDragEvent,
  MouseEvent as ReactMouseEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react'
import { CornerDownLeft } from 'lucide-react'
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
  textInputRef?: RefObject<HTMLTextAreaElement>
  dropOverComposer: boolean
  onDragOver: (event: ReactDragEvent<HTMLDivElement | HTMLTextAreaElement>) => void
  onDrop: (event: ReactDragEvent<HTMLDivElement | HTMLTextAreaElement>) => void
  onRichPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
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
  textInputRef,
  dropOverComposer,
  onDragOver,
  onDrop,
  onRichPointerDown,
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
  // 有文本时按钮统一表示“发送”（同时带上附件），只有附件时显示文件数量
  const sendTip = canSend
    ? t('common.send')
    : canSendPending
      ? t('chat.sendFileCount', { count: pendingCount })
      : t('chat.cannotSend')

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
            onPointerDown={onRichPointerDown}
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
            ref={textInputRef}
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
                aria-label={sendTip}
                onClick={onSendClick}
              >
                {richMode ? (
                  <span className="send-btn-shortcut" aria-hidden="true">
                    <span className="send-btn-key">Ctrl</span>
                    <span>+</span>
                    <CornerDownLeft size={12} strokeWidth={2.2} />
                  </span>
                ) : (
                  <IconSend size={19} />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{sendTip}</TooltipContent>
          </Tooltip>
        </div>
      </div>
    </div>
  )
}

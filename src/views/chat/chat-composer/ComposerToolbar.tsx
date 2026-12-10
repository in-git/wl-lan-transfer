import { AlignLeft, Camera, FolderOpen, MessageSquare, Type } from 'lucide-react'
import { IconPaperclip } from '../../../components/Icons'
import { Button } from '../../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip'
import { useT } from '../../../i18n'
import type { ChatMessage, Note } from '../../../types'
import ComposerFavorites from '../ComposerFavorites'

interface ComposerToolbarProps {
  richMode: boolean
  favoritesSection: 'files' | 'messages' | null
  favoriteFiles: ChatMessage[]
  favoriteNotes: Note[]
  onPickFiles: () => void
  onTakeScreenshot: () => void
  onToggleMode: () => void
  onToggleFavorites: (section: 'files' | 'messages') => void
  onFavoritesSendFiles: (paths: string[]) => void
  onFavoritesSendMessages: (messages: ChatMessage[]) => void
  onCloseFavorites: () => void
}

/** 输入框工具栏：附件、截图、模式切换与收藏面板 */
export default function ComposerToolbar({
  richMode,
  favoritesSection,
  favoriteFiles,
  favoriteNotes,
  onPickFiles,
  onTakeScreenshot,
  onToggleMode,
  onToggleFavorites,
  onFavoritesSendFiles,
  onFavoritesSendMessages,
  onCloseFavorites,
}: ComposerToolbarProps) {
  const t = useT()

  return (
    <div className="composer-toolbar">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            className="composer-tool-btn send-attach-btn"
            size="icon"
            aria-label={t('chat.sendFiles')}
            disabled={richMode}
            onClick={onPickFiles}
          >
            <IconPaperclip size={17} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t('chat.sendFiles')}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            className="composer-tool-btn screenshot-btn"
            size="icon"
            aria-label={t('chat.screenshot')}
            disabled={richMode}
            onClick={onTakeScreenshot}
          >
            <Camera size={17} />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t('chat.screenshot')}</TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            className={`composer-tool-btn composer-mode-btn${richMode ? ' active' : ''}`}
            size="icon"
            aria-label={richMode ? t('chat.switchToText') : t('chat.switchToRich')}
            aria-pressed={richMode}
            onClick={onToggleMode}
          >
            {richMode ? <AlignLeft size={17} /> : <Type size={17} />}
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          {richMode ? t('chat.switchToText') : t('chat.switchToRich')}
        </TooltipContent>
      </Tooltip>
      <div className="composer-toolbar-right">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              className={`composer-tool-btn composer-fav-btn${favoritesSection === 'files' ? ' active' : ''}`}
              size="icon"
              aria-label={t('sidebar.favoriteFiles')}
              aria-pressed={favoritesSection === 'files'}
              onClick={() => onToggleFavorites('files')}
            >
              <FolderOpen size={17} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('sidebar.favoriteFiles')}</TooltipContent>
        </Tooltip>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              className={`composer-tool-btn composer-fav-btn${favoritesSection === 'messages' ? ' active' : ''}`}
              size="icon"
              aria-label={t('sidebar.favoriteMessages')}
              aria-pressed={favoritesSection === 'messages'}
              onClick={() => onToggleFavorites('messages')}
            >
              <MessageSquare size={17} />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t('sidebar.favoriteMessages')}</TooltipContent>
        </Tooltip>
        {favoritesSection && (
          <ComposerFavorites
            section={favoritesSection}
            files={favoriteFiles}
            notes={favoriteNotes}
            onSendFiles={onFavoritesSendFiles}
            onSendMessages={onFavoritesSendMessages}
            onClose={onCloseFavorites}
          />
        )}
      </div>
    </div>
  )
}

import type { RefObject } from 'react'
import { MotionConfig, Reorder } from 'framer-motion'
import { FavoriteMessagesAnimation } from '../../components/animations'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { NOTE_COLORS, type NoteColorId } from '../../lib/noteColors'
import { useT } from '../../i18n'
import ImportantNoteCard from './ImportantNoteCard'
import type { FavoriteColorFilter } from './types'
import type { ChatMessage, Note } from '../../types'

interface FavoriteNotesViewProps {
  notes: Note[]
  hasAnyNotes: boolean
  colorFilter: FavoriteColorFilter
  onColorFilterChange: (filter: FavoriteColorFilter) => void
  favoriteMessages?: ChatMessage[]
  colorMenuId: string | null
  onColorMenuChange: (id: string | null) => void
  reorderDragging: RefObject<boolean>
  onReorderStart: () => void
  onReorderEnd: () => void
  onReorder: (ids: string[]) => void
  onPreview: (note: Note) => void
  onEdit: (note: Note) => void
  onCopy: (note: Note) => void
  onDownload: (note: Note) => void
  onSend: (note: Note) => void
  onDeleteNote: (note: Note) => void
  onChangeNoteColor: (id: string, color: string) => void
}

export default function FavoriteNotesView({
  notes,
  hasAnyNotes,
  colorFilter,
  onColorFilterChange,
  favoriteMessages,
  colorMenuId,
  onColorMenuChange,
  reorderDragging,
  onReorderStart,
  onReorderEnd,
  onReorder,
  onPreview,
  onEdit,
  onCopy,
  onDownload,
  onSend,
  onDeleteNote,
  onChangeNoteColor,
}: FavoriteNotesViewProps) {
  const t = useT()
  const colorLabel = (color: NoteColorId) => t(`favorite.color.${color}`)

  return (
    <>
      {hasAnyNotes ? (
        <div className="important-color-filter" role="group">
          <button
            type="button"
            className={colorFilter === 'all' ? 'active' : ''}
            onClick={() => onColorFilterChange('all')}
          >
            {t('favorite.filterAll')}
          </button>
          {NOTE_COLORS.map((color) => (
            <Tooltip key={color.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  className={colorFilter === color.id ? 'active' : ''}
                  aria-label={colorLabel(color.id)}
                  onClick={() => onColorFilterChange(color.id)}
                >
                  <span
                    className="important-color-dot"
                    style={{ background: color.swatch }}
                  />
                </button>
              </TooltipTrigger>
              <TooltipContent>{colorLabel(color.id)}</TooltipContent>
            </Tooltip>
          ))}
        </div>
      ) : null}

      <div className="important-list">
        {notes.length === 0 ? (
          <div className="important-empty">
            <FavoriteMessagesAnimation />
          </div>
        ) : (
          <MotionConfig transition={{ duration: 0.2 }}>
            <Reorder.Group
              as="div"
              axis="xy"
              layoutScroll
              className="important-notes"
              values={notes.map((note) => note.id)}
              onReorder={onReorder}
            >
              {notes.map((note) => (
                <ImportantNoteCard
                  key={note.id}
                  note={note}
                  favoriteMessages={favoriteMessages}
                  colorMenuId={colorMenuId}
                  onColorMenuChange={onColorMenuChange}
                  reorderDragging={reorderDragging}
                  onReorderStart={onReorderStart}
                  onReorderEnd={onReorderEnd}
                  onPreview={onPreview}
                  onEdit={onEdit}
                  onCopy={onCopy}
                  onDownload={onDownload}
                  onSend={onSend}
                  onDeleteNote={onDeleteNote}
                  onChangeNoteColor={onChangeNoteColor}
                />
              ))}
            </Reorder.Group>
          </MotionConfig>
        )}
      </div>
    </>
  )
}

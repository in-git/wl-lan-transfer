import { DEFAULT_NOTE_COLOR, NOTE_COLORS, type NoteColorId } from '../../lib/noteColors'
import { isRichHtmlMessage, plainTextFromRichHtml } from '../../lib/richHtml'
import type { ChatMessage, Note } from '../../types'

export const NOTE_IDS = new Set<string>(NOTE_COLORS.map((color) => color.id))

export const FILE_VIEW_KEY = 'lanlink.favoriteFiles.view'
export const NOTES_SORT_KEY = 'lanlink.favoriteNotes.sort'

export const noteColor = (note: Note): NoteColorId =>
  NOTE_IDS.has(note.color) ? (note.color as NoteColorId) : DEFAULT_NOTE_COLOR

export const noteText = (note: Note) =>
  isRichHtmlMessage(note.content) ? plainTextFromRichHtml(note.content) : note.content

export const firstLine = (value: string) =>
  value.split('\n').map((line) => line.trim()).find(Boolean) ?? ''

export const noteAsMessage = (note: Note): ChatMessage => ({
  id: note.id,
  peerId: '',
  peerName: '',
  direction: 'in',
  kind: 'text',
  text: note.content,
  status: 'done',
  ts: note.createdAt,
  seq: 0,
  senderTs: note.createdAt,
  favorited: note.source === 'message',
  rich: isRichHtmlMessage(note.content),
})

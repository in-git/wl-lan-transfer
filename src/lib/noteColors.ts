export const NOTE_COLORS = [
  { id: 'blue', name: '蓝色', swatch: '#007aff' },
  { id: 'green', name: '绿色', swatch: '#34c759' },
  { id: 'orange', name: '橙色', swatch: '#ff9500' },
  { id: 'yellow', name: '黄色', swatch: '#ffcc00' },
  { id: 'pink', name: '粉色', swatch: '#ff2d55' },
  { id: 'purple', name: '紫色', swatch: '#af52de' },
  { id: 'teal', name: '青色', swatch: '#5ac8fa' },
  { id: 'indigo', name: '靛蓝', swatch: '#5856d6' },
] as const

export type NoteColorId = (typeof NOTE_COLORS)[number]['id']

const STORAGE_PREFIX = 'lanlink.noteColor.'
const IDS = NOTE_COLORS.map((color) => color.id) as NoteColorId[]

export function randomNoteColor(): NoteColorId {
  return IDS[Math.floor(Math.random() * IDS.length)]
}

export function setNoteColor(id: string, color: NoteColorId): NoteColorId {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${id}`, color)
  } catch {
    /* 忽略存储失败 */
  }
  return color
}

export function getNoteColor(id: string): NoteColorId {
  try {
    const saved = localStorage.getItem(`${STORAGE_PREFIX}${id}`)
    if (saved && IDS.includes(saved as NoteColorId)) return saved as NoteColorId
  } catch {
    /* 忽略读取失败 */
  }
  return setNoteColor(id, randomNoteColor())
}

export const NOTE_COLORS = [
  { id: 'gray', swatch: '#8e8e93' },
  { id: 'blue', swatch: '#007aff' },
  { id: 'green', swatch: '#34c759' },
  { id: 'orange', swatch: '#ff9500' },
  { id: 'yellow', swatch: '#ffcc00' },
  { id: 'pink', swatch: '#ff2d55' },
  { id: 'purple', swatch: '#af52de' },
  { id: 'teal', swatch: '#5ac8fa' },
  { id: 'indigo', swatch: '#5856d6' },
] as const

export type NoteColorId = (typeof NOTE_COLORS)[number]['id']

/** 新建便签默认配色 */
export const DEFAULT_NOTE_COLOR: NoteColorId = 'gray'


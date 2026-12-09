import { useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { Bold, Italic, Underline } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { DEFAULT_NOTE_COLOR, NOTE_COLORS, type NoteColorId } from '../../lib/noteColors'
import { isRichHtmlMessage, sanitizeRichHtml, serializeRichHtml } from '../../lib/richHtml'
import { useT } from '../../i18n'
import type { Note } from '../../types'

interface NoteEditorDialogProps {
  open: boolean
  /** 传入便签时进入编辑模式 */
  note?: Note | null
  onClose: () => void
  onSave: (title: string, content: string, color: string) => void
}

/** 带基础格式的富文本输入，判断是否需要按富文本存储 */
const hasRichFormat = (html: string) =>
  /<(img|a|b|strong|i|em|u|s)\b|<span[^>]*style=/i.test(html)

export default function NoteEditorDialog({ open, note, onClose, onSave }: NoteEditorDialogProps) {
  const t = useT()
  const [title, setTitle] = useState('')
  const [color, setColor] = useState<NoteColorId>(DEFAULT_NOTE_COLOR)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setTitle(note?.title ?? '')
    setColor(
      note && NOTE_COLORS.some((item) => item.id === note.color)
        ? (note.color as NoteColorId)
        : DEFAULT_NOTE_COLOR,
    )
    const el = bodyRef.current
    if (!el) return
    if (note && isRichHtmlMessage(note.content)) {
      el.innerHTML = sanitizeRichHtml(note.content)
    } else if (note) {
      el.innerText = note.content
    } else {
      el.innerHTML = ''
    }
  }, [open, note])

  const content = () => {
    const el = bodyRef.current
    if (!el) return ''
    const html = el.innerHTML
    const plain = el.innerText.replace(/\n$/, '')
    if (hasRichFormat(html)) return serializeRichHtml(html)
    return plain.trim()
  }

  const submit = () => {
    const value = content()
    if (!value.trim()) return
    onSave(title.trim(), value, color)
    onClose()
  }

  const format = (command: 'bold' | 'italic' | 'underline') => {
    bodyRef.current?.focus()
    document.execCommand(command)
  }

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    const html = event.clipboardData?.getData('text/html') ?? ''
    if (!html) return
    event.preventDefault()
    bodyRef.current?.focus()
    document.execCommand('insertHTML', false, sanitizeRichHtml(html))
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="note-editor-dialog" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{note ? t('favorite.editNote') : t('favorite.newNote')}</DialogTitle>
        </DialogHeader>

        <Input
          value={title}
          placeholder={t('favorite.noteTitle')}
          maxLength={120}
          onChange={(event) => setTitle(event.target.value)}
        />

        <div className="note-editor-toolbar">
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('favorite.bold')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format('bold')}
          >
            <Bold size={15} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('favorite.italic')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format('italic')}
          >
            <Italic size={15} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t('favorite.underline')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => format('underline')}
          >
            <Underline size={15} />
          </Button>
          <span className="note-editor-colors">
            {NOTE_COLORS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`note-color-swatch${item.id === color ? ' active' : ''}`}
                style={{ background: item.swatch }}
                title={t(`favorite.color.${item.id}`)}
                aria-label={t(`favorite.color.${item.id}`)}
                onClick={() => setColor(item.id)}
              />
            ))}
          </span>
        </div>

        <div
          ref={bodyRef}
          className="note-editor-body"
          contentEditable
          role="textbox"
          aria-multiline="true"
          aria-label={t('favorite.noteBody')}
          data-placeholder={t('favorite.noteBody')}
          suppressContentEditableWarning
          onPaste={handlePaste}
        />

        <DialogFooter className="flex-row justify-end">
          <Button variant="ghost" className="px-6" onClick={onClose}>{t('common.cancel')}</Button>
          <Button className="px-6" onClick={submit}>{note ? t('common.save') : t('favorite.createNote')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

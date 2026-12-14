import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { EditorContent, useEditor, type Editor } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Placeholder from '@tiptap/extension-placeholder'
import { Bold, Check, Italic, Link, Underline } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { formatTime } from '../../lib/format'
import { api } from '../../lib/api'
import { DEFAULT_NOTE_COLOR, NOTE_COLORS, type NoteColorId } from '../../lib/noteColors'
import { looksLikeMarkdown, markdownToHtml } from '../../lib/markdown'
import { isRichHtmlMessage, plainTextFromRichHtml, sanitizeRichHtml, serializeRichHtml } from '../../lib/richHtml'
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
  /<(img|a|b|strong|i|em|u|s|h[1-6]|ul|ol|li|blockquote|pre|code|hr)\b|<span[^>]*style=/i.test(
    html,
  )

/** 便签卡片标题：优先已有标题，否则取正文首行 */
const noteHeading = (note: Note) => {
  const title = note.title.trim()
  if (title) return title
  const plain = isRichHtmlMessage(note.content)
    ? plainTextFromRichHtml(note.content)
    : note.content
  return plain.split('\n').map((line) => line.trim()).find(Boolean) ?? ''
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 纯文本转段落，保留换行 */
const plainTextToHtml = (text: string) =>
  text
    .split('\n')
    .map((line) => `<p>${line ? escapeHtml(line) : '<br>'}</p>`)
    .join('')

/** 判断文本是否可作为链接地址 */
const isLinkText = (text: string) =>
  /^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(text) || /^(?:[\w-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i.test(text)

const openExternalUrl = (href: string) => {
  if (!href) return
  void api.openUrl(href).catch(() => window.open(href, '_blank', 'noopener,noreferrer'))
}

export default function NoteEditorDialog({ open, note, onClose, onSave }: NoteEditorDialogProps) {
  const t = useT()
  const [title, setTitle] = useState('')
  const [color, setColor] = useState<NoteColorId>(DEFAULT_NOTE_COLOR)
  const editorRef = useRef<Editor | null>(null)

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        link: { openOnClick: false, autolink: true, linkOnPaste: false },
      }),
      Image.configure({
        allowBase64: true,
        resize: {
          enabled: true,
          directions: ['top-left', 'top-right', 'bottom-left', 'bottom-right'],
          minWidth: 80,
          minHeight: 60,
          alwaysPreserveAspectRatio: true,
        },
      }),
      Placeholder.configure({ placeholder: t('favorite.noteBody') }),
    ],
    content: '',
    editorProps: {
      attributes: {
        'aria-label': t('favorite.noteBody'),
        'aria-multiline': 'true',
        role: 'textbox',
      },
      handlePaste: (_view, event) => {
        const clipboard = event.clipboardData
        if (!clipboard) return false
        const plain = clipboard.getData('text/plain') ?? ''
        if (looksLikeMarkdown(plain)) {
          event.preventDefault()
          editorRef.current?.commands.insertContent(markdownToHtml(plain))
          return true
        }
        const html = clipboard.getData('text/html') ?? ''
        if (!html) return false
        event.preventDefault()
        editorRef.current?.commands.insertContent(sanitizeRichHtml(html))
        return true
      },
      handleClick: (_view, _pos, event) => {
        const anchor = (event.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null
        if (!anchor) return false
        event.preventDefault()
        openExternalUrl(anchor.getAttribute('href') ?? '')
        return true
      },
    },
  })
  editorRef.current = editor

  useEffect(() => {
    if (!open) return
    setTitle(note ? noteHeading(note) : '')
    setColor(
      note && NOTE_COLORS.some((item) => item.id === note.color)
        ? (note.color as NoteColorId)
        : DEFAULT_NOTE_COLOR,
    )
  }, [open, note])

  useEffect(() => {
    if (!open || !editor) return
    const html = note
      ? isRichHtmlMessage(note.content)
        ? sanitizeRichHtml(note.content)
        : plainTextToHtml(note.content)
      : ''
    editor.commands.setContent(html, { emitUpdate: false })
  }, [open, note, editor])

  /** 选中文本转链接；已处于链接中再次点击则取消链接 */
  const createLink = () => {
    if (!editor) return
    if (editor.isActive('link')) {
      editor.chain().focus().unsetLink().run()
      return
    }
    const { from, to } = editor.state.selection
    const selected = editor.state.doc.textBetween(from, to, ' ').trim()
    if (!selected || !isLinkText(selected)) return
    const href = /^[a-z][a-z0-9+.-]*:\/\//i.test(selected) ? selected : `https://${selected}`
    editor.chain().focus().setLink({ href }).run()
  }

  const content = () => {
    if (!editor) return ''
    const html = editor.getHTML()
    if (hasRichFormat(html)) return serializeRichHtml(html)
    // 段落间用单个换行连接；默认 \n\n 会让每次编辑保存后都多出空行
    return editor.getText({ blockSeparator: '\n' }).trim()
  }

  const submit = () => {
    const value = content()
    if (!value.trim()) return
    onSave(title.trim(), value, color)
    onClose()
  }

  const keepFocus = (event: ReactMouseEvent) => event.preventDefault()

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent
        className="note-editor-dialog"
        aria-describedby={undefined}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <DialogHeader className="note-editor-head">
          <DialogTitle>{note ? t('favorite.editNote') : t('favorite.newNote')}</DialogTitle>
        </DialogHeader>

        <div className="note-editor-layout">
          <aside className="note-editor-side">
            <div className="note-editor-field">
              <label className="note-editor-label" htmlFor="note-editor-title">
                {t('favorite.noteTitle')}
              </label>
              <Input
                id="note-editor-title"
                value={title}
                placeholder={t('favorite.noteTitle')}
                maxLength={120}
                onChange={(event) => setTitle(event.target.value)}
              />
            </div>

            <div className="note-editor-field">
              <span className="note-editor-label">{t('favorite.noteColor')}</span>
              <div className="note-editor-colors">
                {NOTE_COLORS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`note-color-swatch${item.id === color ? ' active' : ''}`}
                    style={{ background: item.swatch }}
                    title={t(`favorite.color.${item.id}`)}
                    aria-label={t(`favorite.color.${item.id}`)}
                    onClick={() => setColor(item.id)}
                  >
                    {item.id === color && <Check size={13} strokeWidth={3} />}
                  </button>
                ))}
              </div>
            </div>

            {note ? (
              <dl className="note-editor-meta">
                <div>
                  <dt>{t('favorite.source')}</dt>
                  <dd>
                    {note.source === 'message'
                      ? t('favorite.sourceMessage')
                      : t('favorite.sourceManual')}
                  </dd>
                </div>
                <div>
                  <dt>{t('favorite.createdAt')}</dt>
                  <dd>{formatTime(note.createdAt)}</dd>
                </div>
              </dl>
            ) : null}
          </aside>

          <div className="note-editor-main">
            <div className="note-editor-toolbar">
              <Button
                variant="ghost"
                size="icon-sm"
                className={editor?.isActive('bold') ? 'is-active' : undefined}
                aria-label={t('favorite.bold')}
                onMouseDown={keepFocus}
                onClick={() => editor?.chain().focus().toggleBold().run()}
              >
                <Bold size={15} />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className={editor?.isActive('italic') ? 'is-active' : undefined}
                aria-label={t('favorite.italic')}
                onMouseDown={keepFocus}
                onClick={() => editor?.chain().focus().toggleItalic().run()}
              >
                <Italic size={15} />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className={editor?.isActive('underline') ? 'is-active' : undefined}
                aria-label={t('favorite.underline')}
                onMouseDown={keepFocus}
                onClick={() => editor?.chain().focus().toggleUnderline().run()}
              >
                <Underline size={15} />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className={editor?.isActive('link') ? 'is-active' : undefined}
                aria-label={t('favorite.link')}
                title={t('favorite.link')}
                onMouseDown={keepFocus}
                onClick={createLink}
              >
                <Link size={15} />
              </Button>
            </div>

            <EditorContent editor={editor} className="note-editor-body" />
          </div>
        </div>

        <DialogFooter className="note-editor-footer">
          <Button variant="outline" className="px-6" onClick={onClose}>{t('common.cancel')}</Button>
          <Button className="px-6 note-editor-save" onClick={submit}>{note ? t('common.save') : t('favorite.createNote')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

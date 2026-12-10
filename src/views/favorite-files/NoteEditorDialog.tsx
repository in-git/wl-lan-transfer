import { useCallback, useEffect, useRef, useState, type ClipboardEvent } from 'react'
import { Bold, Italic, Link, Underline } from 'lucide-react'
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

export default function NoteEditorDialog({ open, note, onClose, onSave }: NoteEditorDialogProps) {
  const t = useT()
  const [title, setTitle] = useState('')
  const [color, setColor] = useState<NoteColorId>(DEFAULT_NOTE_COLOR)
  const bodyRef = useRef<HTMLDivElement | null>(null) as { current: HTMLDivElement | null }

  // 弹窗内容挂载时机与 useEffect 不一致，用 ref 回调写入初始内容，避免拿到空元素
  const setBodyRef = useCallback(
    (el: HTMLDivElement | null) => {
      bodyRef.current = el
      if (!el) return
      if (note && isRichHtmlMessage(note.content)) {
        el.innerHTML = sanitizeRichHtml(note.content)
      } else if (note) {
        el.innerText = note.content
      } else {
        el.innerHTML = ''
      }
    },
    [note],
  )

  useEffect(() => {
    if (!open) return
    setTitle(note ? noteHeading(note) : '')
    setColor(
      note && NOTE_COLORS.some((item) => item.id === note.color)
        ? (note.color as NoteColorId)
        : DEFAULT_NOTE_COLOR,
    )
  }, [open, note])

  const openLink = (href: string) => {
    if (!href) return
    void api.openUrl(href).catch(() => window.open(href, '_blank', 'noopener,noreferrer'))
  }

  /** 判断文本是否可作为链接地址 */
  const isLinkText = (text: string) =>
    /^[a-z][a-z0-9+.-]*:\/\/\S+$/i.test(text) || /^(?:[\w-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i.test(text)

  /** 选中文本转链接；已处于链接中再次点击则取消链接 */
  const createLink = () => {
    const selection = window.getSelection()
    const body = bodyRef.current
    if (!selection || !body) return
    const node = selection.anchorNode
    const element =
      node && node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as HTMLElement | null)
    const existing = element?.closest?.('a[href]') as HTMLAnchorElement | null
    if (existing && body.contains(existing)) {
      if (selection.isCollapsed) {
        const range = document.createRange()
        range.selectNodeContents(existing)
        selection.removeAllRanges()
        selection.addRange(range)
      }
      document.execCommand('unlink', false)
      return
    }
    const selected = selection.toString().trim()
    if (!selected || !isLinkText(selected)) return
    const href = /^[a-z][a-z0-9+.-]*:\/\//i.test(selected) ? selected : `https://${selected}`
    document.execCommand('createLink', false, href)
  }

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
    const plain = event.clipboardData?.getData('text/plain') ?? ''
    if (looksLikeMarkdown(plain)) {
      event.preventDefault()
      bodyRef.current?.focus()
      document.execCommand('insertHTML', false, markdownToHtml(plain))
      return
    }
    if (!html) return
    event.preventDefault()
    bodyRef.current?.focus()
    document.execCommand('insertHTML', false, sanitizeRichHtml(html))
  }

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
                  />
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
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t('favorite.link')}
                title={t('favorite.link')}
                onMouseDown={(event) => event.preventDefault()}
                onClick={createLink}
              >
                <Link size={15} />
              </Button>
            </div>

            <div
              ref={setBodyRef}
              className="note-editor-body"
              contentEditable
              role="textbox"
              aria-multiline="true"
              aria-label={t('favorite.noteBody')}
              data-placeholder={t('favorite.noteBody')}
              suppressContentEditableWarning
              onPaste={handlePaste}
              onClick={(event) => {
                const anchor = (event.target as HTMLElement).closest(
                  'a[href]',
                ) as HTMLAnchorElement | null
                if (!anchor) return
                event.preventDefault()
                openLink(anchor.getAttribute('href') ?? '')
              }}
            />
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

import '@blocknote/core/fonts/inter.css'
import '@blocknote/mantine/style.css'

import { useEffect, useState, type ClipboardEvent as ReactClipboardEvent } from 'react'
import { zh } from '@blocknote/core/locales'
import { useCreateBlockNote } from '@blocknote/react'
import { BlockNoteView } from '@blocknote/mantine'
import { Check } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Button } from '../../components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { Input } from '../../components/ui/input'
import { formatTime } from '../../lib/format'
import { readImageAsDataUrl } from '../chat/chat-composer/helpers'
import { DEFAULT_NOTE_COLOR, NOTE_COLORS, type NoteColorId } from '../../lib/noteColors'
import { looksLikeMarkdown } from '../../lib/markdown'
import {
  isRichHtmlMessage,
  plainTextFromRichHtml,
  sanitizeRichHtml,
  serializeRichHtml,
} from '../../lib/richHtml'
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
  /<(img|a|b|strong|i|em|u|s|h[1-6]|ul|ol|li|blockquote|pre|code|hr|table|th|td)\b|<span[^>]*style=/i.test(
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

export default function NoteEditorDialog({ open, note, onClose, onSave }: NoteEditorDialogProps) {
  const t = useT()
  const [title, setTitle] = useState('')
  const [color, setColor] = useState<NoteColorId>(DEFAULT_NOTE_COLOR)

  const editor = useCreateBlockNote({
    dictionary: zh,
    uploadFile: (file) => readImageAsDataUrl(file),
  })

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
    const blocks = editor.tryParseHTMLToBlocks(html)
    editor.replaceBlocks(editor.document, blocks.length > 0 ? blocks : [{ type: 'paragraph' }])
  }, [open, note, editor])

  /** 粘贴 Markdown 时解析为 BlockNote 内容并插入光标处，不覆盖已有文本 */
  const handlePasteCapture = (event: ReactClipboardEvent<HTMLDivElement>) => {
    const plain = event.clipboardData.getData('text/plain') ?? ''
    if (!looksLikeMarkdown(plain)) return
    event.preventDefault()
    event.stopPropagation()
    const blocks = editor.tryParseMarkdownToBlocks(plain)
    if (blocks.length === 0) return
    // 单个段落（如 **加粗**）按行内内容插入，保留光标前后的文字
    const only = blocks[0]
    const inline = only.content
    if (
      blocks.length === 1 &&
      !only.children?.length &&
      (typeof inline === 'string' || Array.isArray(inline))
    ) {
      editor.insertInlineContent(inline)
      return
    }
    // 多块 Markdown 插在光标所在块之后，不替换整篇文档
    const { block } = editor.getTextCursorPosition()
    editor.insertBlocks(blocks, block, 'after')
  }

  const content = () => {
    const html = editor.blocksToHTMLLossy(editor.document)
    if (hasRichFormat(html)) return serializeRichHtml(html)
    // 段落间用单个换行连接；避免每次编辑保存后都多出空行
    return plainTextFromRichHtml(html).trim()
  }

  const submit = () => {
    const value = content()
    if (!value.trim()) return
    onSave(title.trim(), value, color)
    onClose()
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
                  <Tooltip key={item.id}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className={`note-color-swatch${item.id === color ? ' active' : ''}`}
                        style={{ background: item.swatch }}
                        aria-label={t(`favorite.color.${item.id}`)}
                        onClick={() => setColor(item.id)}
                      >
                        {item.id === color && <Check size={13} strokeWidth={3} />}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent>{t(`favorite.color.${item.id}`)}</TooltipContent>
                  </Tooltip>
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

          <div className="note-editor-main" onPasteCapture={handlePasteCapture}>
            <BlockNoteView editor={editor} theme="light" className="note-editor-body" />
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

import { useCallback } from 'react'
import {
  isRichHtmlMessage,
  plainTextFromRichHtml,
  richMarkupForClipboard,
  sanitizeRichHtml,
} from '../../lib/richHtml'
import type { ChatMessage } from '../../types'

/** 消息复制内容与富文本剪贴板写入 */
export function useMessageClipboard(message: ChatMessage) {
  const isFile = message.kind !== 'text'
  const richHtml = isRichHtmlMessage(message.text)
    ? sanitizeRichHtml(message.text as string)
    : ''
  const copyValue = isFile
    ? `${message.fileName ?? ''}\n${message.filePath ?? ''}`.trim()
    : richHtml
      ? plainTextFromRichHtml(message.text as string)
      : message.text ?? ''

  const copy = useCallback(async () => {
    if (!copyValue) return
    if (richHtml && typeof ClipboardItem !== 'undefined') {
      try {
        const markup = richMarkupForClipboard(message.text as string)
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/html': new Blob([markup], { type: 'text/html' }),
            'text/plain': new Blob([copyValue], { type: 'text/plain' }),
          }),
        ])
        return
      } catch { /* 退回纯文本复制 */ }
    }
    try {
      await navigator.clipboard.writeText(copyValue)
    } catch {
      const input = document.createElement('textarea')
      input.value = copyValue
      input.style.position = 'fixed'
      input.style.opacity = '0'
      document.body.appendChild(input)
      input.select()
      document.execCommand('copy')
      input.remove()
    }
  }, [copyValue, message.text, richHtml])

  return { isFile, richHtml, copyValue, copy }
}

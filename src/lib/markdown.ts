import { marked } from 'marked'
import { sanitizeRichHtml } from './richHtml'

/** 明显的 Markdown 语法特征，避免普通聊天文本被误渲染 */
const MARKDOWN_HINT =
  /^#{1,6}[ \t]+\S|```|\*\*[^*\n]+\*\*|^[ \t]*>[ \t]+\S|^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+\S|\[[^\]\n]+\]\([^)\s]+\)/m

export function looksLikeMarkdown(text?: string | null): boolean {
  return Boolean(text && MARKDOWN_HINT.test(text))
}

export function markdownToHtml(text: string): string {
  const html = marked.parse(text, { gfm: true, breaks: true, async: false })
  return sanitizeRichHtml(html)
}

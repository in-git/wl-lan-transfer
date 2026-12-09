import { t } from '../i18n'

const RICH_MARKER = 'data-lanlink-rich="1"'

const ALLOWED_TAGS = new Set(['B', 'STRONG', 'I', 'EM', 'U', 'S', 'BR', 'DIV', 'P', 'SPAN', 'A', 'IMG'])
const BLOCKED_TAGS = new Set([
  'SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'META',
  'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT', 'SVG', 'MATH',
])

const safeUrl = (value: string | null, image: boolean): string | null => {
  if (!value) return null
  const url = value.trim()
  if (image) {
    if (/^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,/i.test(url)) return url
    if (/^https?:\/\//i.test(url)) return url
    return null
  }
  if (/^https?:\/\//i.test(url) || /^mailto:/i.test(url)) return url
  return null
}

const cloneNode = (node: Node, target: Node): void => {
  if (node.nodeType === Node.TEXT_NODE) {
    target.appendChild(document.createTextNode(node.textContent ?? ''))
    return
  }
  if (node.nodeType !== Node.ELEMENT_NODE) return

  const element = node as HTMLElement
  const tag = element.tagName
  if (BLOCKED_TAGS.has(tag)) return

  if (tag === 'BR') {
    target.appendChild(document.createElement('br'))
    return
  }

  const safeTag = ALLOWED_TAGS.has(tag) ? tag.toLowerCase() : null
  const parent = safeTag ? document.createElement(safeTag) : target

  if (safeTag) {
    const safeParent = parent as HTMLElement
    if (tag === 'A') {
      const href = safeUrl(element.getAttribute('href'), false)
      if (href) safeParent.setAttribute('href', href)
    }
    if (tag === 'IMG') {
      const src = safeUrl(element.getAttribute('src'), true)
      if (!src) return
      safeParent.setAttribute('src', src)
      safeParent.setAttribute('alt', element.getAttribute('alt') ?? t('status.imageAlt'))
      if (element.classList.contains('composer-image')) {
        safeParent.className = 'composer-image'
      }
    }
    if (tag === 'SPAN' && element.classList.contains('composer-image-item')) {
      safeParent.className = 'composer-image-item'
    }
    target.appendChild(parent)
  }

  element.childNodes.forEach((child) => cloneNode(child, parent))
}

/** 富文本以 HTML 文件形式发送，文件名由 richTextFile 模板生成 */
const RICH_FILE_NAME = /^(?:富文本|Rich text)-\d+(?: \(\d+\))?\.html?$/i

export function isRichTextFileName(name?: string | null): boolean {
  return Boolean(name && RICH_FILE_NAME.test(name))
}

export function isRichHtmlMessage(text?: string | null): boolean {
  return Boolean(text?.includes(RICH_MARKER))
}

/** 发送前把 contentEditable 的 HTML 转成安全的、不含编辑态按钮的消息 HTML。 */
export function serializeRichHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html')
  doc.querySelectorAll('.composer-image-remove').forEach((node) => node.remove())
  doc.querySelectorAll('[contenteditable]').forEach((node) => {
    node.removeAttribute('contenteditable')
  })
  return `<div ${RICH_MARKER}>${doc.body.innerHTML}</div>`
}

/** 渲染前做白名单清洗，避免富文本消息带入脚本或危险属性。 */
export function sanitizeRichHtml(text: string): string {
  const doc = new DOMParser().parseFromString(text, 'text/html')
  const source = doc.querySelector(`[${RICH_MARKER}]`) ?? doc.body
  const result = document.createElement('div')
  result.setAttribute('data-lanlink-rich', '1')
  source.childNodes.forEach((child) => cloneNode(child, result))
  return result.innerHTML
}

export function plainTextFromRichHtml(text: string): string {
  const safe = sanitizeRichHtml(text)
  const doc = new DOMParser().parseFromString(safe, 'text/html')
  doc.querySelectorAll('.composer-image-item').forEach((node) => {
    node.replaceWith(document.createTextNode(t('status.imagePlaceholder')))
  })
  doc.querySelectorAll('br').forEach((node) => {
    node.replaceWith(document.createTextNode('\n'))
  })
  return (doc.body.textContent ?? '').trim()
}

/** 复制到剪贴板时保留完整 HTML 格式，同时提供纯文本兜底。 */
export function richMarkupForClipboard(text: string): string {
  return `<div ${RICH_MARKER}>${sanitizeRichHtml(text)}</div>`
}

/** 发送前把富文本写成独立 HTML 文件，接收方用浏览器或聊天内 WebView 打开即可渲染。 */
export function buildRichHtmlFile(html: string): string {
  const body = sanitizeRichHtml(html)
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<style>',
    'body{margin:0;padding:12px;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;word-break:break-word;overflow-wrap:anywhere;}',
    '.composer-image-item{display:inline-flex;max-width:100%;margin:4px 6px 4px 0;padding:2px;vertical-align:bottom;border:1px solid #d0d0d0;border-radius:8px;line-height:0;}',
    '.composer-image{display:block;max-width:100%;max-height:480px;width:auto;height:auto;border-radius:5px;object-fit:contain;}',
    'a{color:#007aff;text-decoration:underline;text-underline-offset:2px;word-break:break-all;}',
    '</style>',
    '</head>',
    `<body><div ${RICH_MARKER}>${body}</div></body>`,
    '</html>',
  ].join('\n')
}

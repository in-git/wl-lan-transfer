import DOMPurify from 'dompurify'
import { t } from '../i18n'

const RICH_MARKER = 'data-lanlink-rich="1"'

const ALLOWED_TAGS = [
  'b', 'strong', 'i', 'em', 'u', 's', 'br', 'div', 'p', 'span', 'a', 'img',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'blockquote', 'code', 'pre', 'hr',
]
const ALLOWED_ATTR = ['href', 'src', 'alt', 'class', 'width', 'height']
// 仅允许安全协议与内联图片
const ALLOWED_URI_REGEXP =
  /^(?:(?:https?|mailto):|(?:data:image\/(?:png|jpe?g|gif|webp|bmp);base64,))/i

// 清洗后只保留渲染需要的两个样式类，其余 class 一律移除
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (!(node instanceof Element)) return
  const className = node.getAttribute('class')
  if (!className) return
  const classes = className.split(/\s+/)
  if (node.tagName === 'IMG' && classes.includes('composer-image')) {
    node.setAttribute('class', 'composer-image')
    return
  }
  if (node.tagName === 'SPAN' && classes.includes('composer-image-item')) {
    node.setAttribute('class', 'composer-image-item')
    return
  }
  node.removeAttribute('class')
})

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
  doc.querySelectorAll('.composer-image-remove, .composer-image-resize').forEach((node) => node.remove())
  doc.querySelectorAll('[contenteditable]').forEach((node) => {
    node.removeAttribute('contenteditable')
  })
  return `<div ${RICH_MARKER}>${doc.body.innerHTML}</div>`
}

/** 渲染前用 DOMPurify 按白名单清洗，避免富文本消息带入脚本或危险属性。 */
export function sanitizeRichHtml(text: string): string {
  const doc = new DOMParser().parseFromString(text, 'text/html')
  const source = doc.querySelector(`[${RICH_MARKER}]`) ?? doc.body
  // 输入框里的编辑态手柄不进入消息内容
  source.querySelectorAll('.composer-image-resize, .composer-image-remove').forEach((node) => node.remove())
  return DOMPurify.sanitize(source.innerHTML, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOWED_URI_REGEXP,
    ALLOW_DATA_ATTR: false,
  })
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
  doc
    .querySelectorAll('li, p, div, h1, h2, h3, h4, h5, h6, blockquote, pre')
    .forEach((node) => node.append(document.createTextNode('\n')))
  return (doc.body.textContent ?? '').replace(/\n{3,}/g, '\n\n').trim()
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
    'h1,h2,h3,h4,h5,h6{margin:12px 0 6px;font-weight:600;line-height:1.4;}',
    'h1{font-size:18px;}h2{font-size:16px;}h3{font-size:15px;}h4,h5,h6{font-size:14px;}',
    'h1:first-child,h2:first-child,h3:first-child,h4:first-child,h5:first-child,h6:first-child{margin-top:0;}',
    'ul,ol{margin:6px 0;padding-left:20px;}ul{list-style:disc;}ol{list-style:decimal;}li{margin:2px 0;}',
    'blockquote{margin:6px 0;padding-left:10px;border-left:3px solid #d0d0d0;color:#666;}',
    'code{padding:1px 4px;border-radius:4px;background:#f2f2f7;font-size:13px;}',
    'pre{margin:6px 0;padding:8px 10px;border-radius:8px;background:#f2f2f7;white-space:pre-wrap;overflow-x:auto;}',
    'hr{margin:12px 0;border:0;border-top:1px solid #d0d0d0;}',
    '</style>',
    '</head>',
    `<body><div ${RICH_MARKER}>${body}</div></body>`,
    '</html>',
  ].join('\n')
}

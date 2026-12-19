const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const FENCED_CODE = /^```[ \t]*(?:svg|xml|html)?[ \t]*\r?\n([\s\S]*?)\r?\n?```$/i
const LEADING_PROLOG = /^\s*(?:<\?xml[^?]*\?>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->)/i
const FORBIDDEN_TAGS = new Set([
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'canvas',
])
const URL_ATTRS = new Set(['href', 'xlink:href', 'src'])
const UNSAFE_URL = /^(?:javascript|vbscript):|^data:text\/html/i

export interface SvgImage {
  svg: string
  src: string
}

function unwrapSource(text: string): string | null {
  let source = text.replace(/^\uFEFF/, '').trim()
  const fenced = FENCED_CODE.exec(source)
  if (fenced) source = fenced[1].trim()
  if (/<!ENTITY/i.test(source)) return null
  while (LEADING_PROLOG.test(source)) source = source.replace(LEADING_PROLOG, '').trimStart()
  if (!/^<svg(?=[\s>/])/i.test(source)) return null
  return source
}

function sanitizeSvg(root: Element) {
  const clean = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (FORBIDDEN_TAGS.has(child.localName.toLowerCase())) {
        child.remove()
        continue
      }
      clean(child)
    }
    for (const attr of Array.from(el.attributes)) {
      const name = attr.name.toLowerCase()
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name)
        continue
      }
      if (
        URL_ATTRS.has(name) &&
        UNSAFE_URL.test(attr.value.replace(/[\u0000-\u0020]+/g, ''))
      ) {
        el.removeAttribute(attr.name)
      }
    }
  }
  clean(root)
}

/**
 * 把整条文本消息识别为 SVG 源码并转换成图片 data URL。
 * 支持裸 `<svg>`、带 XML 声明 / DOCTYPE 的文件内容，以及 ```svg 代码块。
 * 解析失败或无法清洗为安全 SVG 时返回 null，由调用方回退为普通文本。
 */
export function extractSvgImage(text?: string | null): SvgImage | null {
  if (!text) return null
  let source = unwrapSource(text)
  if (!source) return null
  if (/\bxlink:/i.test(source) && !/xmlns:xlink\s*=/i.test(source)) {
    source = source.replace(/<svg(?=[\s>])/i, `<svg xmlns:xlink="${XLINK_NS}"`)
  }
  let parsed: Document
  try {
    parsed = new DOMParser().parseFromString(source, 'image/svg+xml')
  } catch {
    return null
  }
  const root = parsed.documentElement
  if (!root || root.localName.toLowerCase() !== 'svg') return null
  if (root.localName.toLowerCase() === 'parsererror' || parsed.querySelector('parsererror')) {
    return null
  }
  sanitizeSvg(root)
  if (root.namespaceURI !== SVG_NS) {
    root.setAttribute('xmlns', SVG_NS)
  }
  let svg: string
  try {
    svg = new XMLSerializer().serializeToString(root)
  } catch {
    return null
  }
  if (!svg) return null
  return {
    svg,
    src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
  }
}

async function svgToPngBlob(image: SvgImage): Promise<Blob> {
  const img = new Image()
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error('svg image load failed'))
    img.src = image.src
  })
  const width = img.naturalWidth || 300
  const height = img.naturalHeight || 150
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('canvas unavailable')
  context.drawImage(img, 0, 0, width, height)
  return await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('svg encode failed'))
    }, 'image/png')
  })
}

/** 把清洗后的 SVG 源码编码为 base64 data URL，供后端保存为 .svg 文件 */
export function toSvgBase64DataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg)
  let binary = ''
  const chunk = 0x2000
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunk))
  }
  return `data:image/svg+xml;base64,${btoa(binary)}`
}

/** 把 SVG 文本消息按图片方式复制到剪贴板，与文件图片的“复制图片”一致 */
export async function copySvgImageToClipboard(image: SvgImage): Promise<void> {
  try {
    if (typeof ClipboardItem === 'undefined') return
    const png = await svgToPngBlob(image)
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
  } catch {
    // 剪贴板不可用或编码失败时保持静默，不影响消息展示
  }
}

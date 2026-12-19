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

import { t as translate } from '../../../i18n'

export const HEIGHT_KEY = 'lanlink.composerHeight'
export const MIN_HEIGHT = 120
// 输入框本体默认 200px，加上工具栏与内边距后容器约 262px
export const DEFAULT_HEIGHT = 262
// 待发送预览最多渲染的缩略图数量，超出部分仅显示计数，避免上千文件拖垮渲染
export const PREVIEW_RENDER_LIMIT = 200

// 输入框级拖拽开关：PC 端富文本模式不需要接管 H5 拖拽事件。
// 关闭后拖拽交给窗口级 drop target 处理，避免在富文本输入框内直接内联图片。
export const ENABLE_RICH_COMPOSER_DRAG_DROP = false

export const readImageAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })

export const readClipboardImageFiles = (clipboard: DataTransfer | null): File[] => {
  if (!clipboard) return []
  const fromItems = Array.from(clipboard.items)
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => Boolean(file))
  if (fromItems.length) return fromItems
  return Array.from(clipboard.files).filter((file) => file.type.startsWith('image/'))
}

export const focusRichInputAt = (el: HTMLDivElement, x?: number, y?: number) => {
  const selection = document.getSelection()
  if (x !== undefined && y !== undefined) {
    const range = document.caretRangeFromPoint?.(x, y)
    if (range && selection) {
      selection.removeAllRanges()
      selection.addRange(range)
    }
  }
  el.focus()
  if (selection?.anchorNode && !el.contains(selection.anchorNode)) {
    const end = document.createRange()
    end.selectNodeContents(el)
    end.collapse(false)
    selection.removeAllRanges()
    selection.addRange(end)
  }
}

export const createComposerImage = (src: string): HTMLElement => {
  const wrapper = document.createElement('span')
  wrapper.className = 'composer-image-item'
  wrapper.contentEditable = 'false'

  const image = document.createElement('img')
  image.className = 'composer-image'
  image.src = src
  image.alt = translate('chat.imageAlt')
  image.draggable = false

  const remove = document.createElement('button')
  remove.type = 'button'
  remove.className = 'composer-image-remove'
  remove.contentEditable = 'false'
  remove.setAttribute('aria-label', translate('chat.removeImage'))

  wrapper.append(image, remove)
  return wrapper
}

export const insertRichNode = (el: HTMLDivElement, node: Node, x?: number, y?: number) => {
  focusRichInputAt(el, x, y)
  const selection = document.getSelection()
  if (!selection || selection.rangeCount === 0) {
    el.append(node)
    return
  }
  const range = selection.getRangeAt(0)
  if (!el.contains(range.commonAncestorContainer)) {
    const end = document.createRange()
    end.selectNodeContents(el)
    end.collapse(false)
    selection.removeAllRanges()
    selection.addRange(end)
  }
  const target = selection.getRangeAt(0)
  target.deleteContents()
  target.insertNode(node)
  const after = document.createRange()
  after.setStartAfter(node)
  after.collapse(true)
  selection.removeAllRanges()
  selection.addRange(after)
}

export const normalizeLocalPath = (value: string): string => {
  if (!value.toLowerCase().startsWith('file:///')) return value
  try {
    return decodeURIComponent(value.slice(8)).replace(/^\/([A-Za-z]:)/, '$1')
  } catch {
    return value.slice(8)
  }
}

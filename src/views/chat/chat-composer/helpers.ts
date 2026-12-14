import { t as translate } from '../../../i18n'

export const HEIGHT_KEY = 'lanlink.composerHeight'
export const MIN_HEIGHT = 120
// 输入框本体默认 200px，加上工具栏与内边距后容器约 262px
export const DEFAULT_HEIGHT = 262
// 待发送预览最多渲染的缩略图数量，超出部分仅显示计数，避免上千文件拖垮渲染
export const PREVIEW_RENDER_LIMIT = 200
// 待发送文件超过该数量时不再加载图片缩略图，统一显示通用图片图标
export const THUMBNAIL_MAX_FILES = 50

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

const MIN_IMAGE_SIZE = 64
const MAX_IMAGE_SIZE = 480

/** 图片右侧手柄：左右拖动按 1:1 等比缩放容器，宽高保持相同 */
export const beginImageResize = (event: PointerEvent, item: HTMLElement, onResized?: () => void) => {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  const startX = event.clientX
  const startWidth = item.getBoundingClientRect().width
  document.body.classList.add('is-resizing-image')

  const onMove = (moveEvent: PointerEvent) => {
    const next = Math.round(startWidth + moveEvent.clientX - startX)
    const size = Math.min(MAX_IMAGE_SIZE, Math.max(MIN_IMAGE_SIZE, next))
    item.style.width = `${size}px`
    item.style.height = `${size}px`
  }
  const finish = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', finish)
    window.removeEventListener('pointercancel', finish)
    window.removeEventListener('blur', finish)
    document.body.classList.remove('is-resizing-image')
    onResized?.()
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', finish)
  window.addEventListener('pointercancel', finish)
  window.addEventListener('blur', finish)
}

const IMAGE_DRAG_THRESHOLD = 4

/** 在输入框内根据落点找可插入位置；落在其他图片上时插到该图片之后 */
const findDropRange = (editor: HTMLElement, item: HTMLElement, x: number, y: number): Range | null => {
  const rect = editor.getBoundingClientRect()
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return null
  const caret = document.caretRangeFromPoint?.(x, y) ?? null
  if (caret && editor.contains(caret.startContainer)) {
    const range = caret.cloneRange()
    range.collapse(true)
    const node = range.startContainer
    const element = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
    const otherImage = element?.closest('.composer-image-item')
    if (otherImage instanceof HTMLElement && editor.contains(otherImage)) {
      if (otherImage === item) return null
      const after = document.createRange()
      after.setStartAfter(otherImage)
      after.collapse(true)
      return after
    }
    if (item.contains(range.startContainer)) return null
    return range
  }
  // 落在输入区空白处：追加到末尾
  const end = document.createRange()
  end.selectNodeContents(editor)
  end.collapse(false)
  return end
}

/** 拖动图片本体：在输入框内调整图片与文字的相对位置 */
export const beginImageMove = (
  event: PointerEvent,
  item: HTMLElement,
  editor: HTMLElement,
  onMoved?: () => void,
) => {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  const startX = event.clientX
  const startY = event.clientY
  let dragging = false

  const showDropCaret = (x: number, y: number) => {
    const range = findDropRange(editor, item, x, y)
    if (!range) return
    const selection = document.getSelection()
    if (!selection) return
    selection.removeAllRanges()
    selection.addRange(range)
  }

  const onMove = (moveEvent: PointerEvent) => {
    if (!dragging) {
      if (
        Math.abs(moveEvent.clientX - startX) < IMAGE_DRAG_THRESHOLD &&
        Math.abs(moveEvent.clientY - startY) < IMAGE_DRAG_THRESHOLD
      ) {
        return
      }
      dragging = true
      item.classList.add('is-dragging')
      document.body.classList.add('is-moving-image')
      editor.focus({ preventScroll: true })
    }
    // 光标预览：跟随指针显示当前插入位置
    showDropCaret(moveEvent.clientX, moveEvent.clientY)
  }

  const stopTracking = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('blur', cancel)
    document.body.classList.remove('is-moving-image')
    item.classList.remove('is-dragging')
  }

  const onUp = (upEvent: PointerEvent) => {
    stopTracking()
    if (!dragging) return
    const range = findDropRange(editor, item, upEvent.clientX, upEvent.clientY)
    if (!range) return
    const parent = item.parentNode
    if (!parent) return
    parent.removeChild(item)
    range.insertNode(item)
    const after = document.createRange()
    after.setStartAfter(item)
    after.collapse(true)
    const selection = document.getSelection()
    if (selection) {
      selection.removeAllRanges()
      selection.addRange(after)
    }
    onMoved?.()
  }

  const cancel = () => {
    stopTracking()
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('blur', cancel)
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

  const resize = document.createElement('span')
  resize.className = 'composer-image-resize'
  resize.contentEditable = 'false'

  wrapper.append(image, remove, resize)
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

/** 插入图片并在其后补一个空格，方便继续输入文字 */
export const insertRichImage = (el: HTMLDivElement, src: string): HTMLElement => {
  const image = createComposerImage(src)
  insertRichNode(el, image)
  const space = document.createTextNode(' ')
  const caret = document.createRange()
  caret.setStartAfter(image)
  caret.collapse(true)
  caret.insertNode(space)
  const after = document.createRange()
  after.setStartAfter(space)
  after.collapse(true)
  const selection = document.getSelection()
  if (selection) {
    selection.removeAllRanges()
    selection.addRange(after)
  }
  return image
}

export const normalizeLocalPath = (value: string): string => {
  if (!value.toLowerCase().startsWith('file:///')) return value
  try {
    return decodeURIComponent(value.slice(8)).replace(/^\/([A-Za-z]:)/, '$1')
  } catch {
    return value.slice(8)
  }
}

/** 将拖拽的屏幕坐标换算为窗口坐标，返回悬停的界面元素 */
export function elementAt(screenX: number, screenY: number): Element | null {
  const dpr = window.devicePixelRatio || 1
  return document.elementFromPoint(
    screenX / dpr - window.screenX,
    screenY / dpr - window.screenY,
  )
}

/** 返回拖拽悬停的可接收设备 */
export function dropPeerAt(element: Element | null): string | null {
  const row = element?.closest<HTMLElement>('[data-drop-peer-id]')
  return row?.dataset.dropPeerId ?? null
}

export interface RemoteDropTarget {
  peerId: string
  path: string
}

/** 返回远程文件模块正在浏览的设备与目录：拖入的本地文件直接写入该远端目录 */
export function remoteDropTargetAt(element: Element | null): RemoteDropTarget | null {
  const module = element?.closest<HTMLElement>('[data-remote-drop-peer-id]')
  const peerId = module?.dataset.remoteDropPeerId
  return peerId ? { peerId, path: module?.dataset.remoteDropPath ?? '' } : null
}

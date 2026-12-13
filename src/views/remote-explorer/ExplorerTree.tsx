import { useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { useT } from '../../i18n'
import type { RemoteEntry } from '../../types'
import MacFolderIcon from './MacFolderIcon'

const TREE_MIN_WIDTH = 150
const TREE_MAX_WIDTH = 420

interface ExplorerTreeProps {
  rootNodes: RemoteEntry[]
  currentPath: string
  treeChildren: Record<string, RemoteEntry[]>
  treeExpanded: Set<string>
  treeLoading: Set<string>
  onSelect: (node: RemoteEntry) => void
  onToggle: (node: RemoteEntry) => void
}

export default function ExplorerTree({
  rootNodes,
  currentPath,
  treeChildren,
  treeExpanded,
  treeLoading,
  onSelect,
  onToggle,
}: ExplorerTreeProps) {
  const t = useT()
  const treeRef = useRef<HTMLElement | null>(null)
  const [treeWidth, setTreeWidth] = useState<number | null>(null)
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startWidth = treeWidth ?? treeRef.current?.offsetWidth ?? 220
    dragRef.current = { startX: event.clientX, startWidth }
    setTreeWidth(startWidth)
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  const moveResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag) return
    const next = drag.startWidth + event.clientX - drag.startX
    setTreeWidth(Math.min(TREE_MAX_WIDTH, Math.max(TREE_MIN_WIDTH, next)))
  }

  const endResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return
    dragRef.current = null
    event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const renderTreeNode = (node: RemoteEntry, depth: number): ReactNode => {
    const expanded = treeExpanded.has(node.path)
    const nodeLoading = treeLoading.has(node.path)
    const children = treeChildren[node.path]
    return (
      <div key={node.path}>
        <div
          className={`explorer-tree-row${currentPath === node.path ? ' selected' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => onSelect(node)}
        >
          {nodeLoading ? (
            <span className="explorer-tree-loading" aria-hidden="true" />
          ) : children === undefined || children.length > 0 ? (
            <button
              type="button"
              className={`explorer-tree-arrow${expanded ? ' open' : ''}`}
              style={{ width: 18, height: 18 }}
              aria-label={expanded ? t('remote.collapse') : t('remote.expand')}
              onClick={(event) => {
                event.stopPropagation()
                onToggle(node)
              }}
            >
              <ChevronRight size={12} />
            </button>
          ) : (
            <span className="explorer-tree-arrow-placeholder" aria-hidden="true" />
          )}
          <MacFolderIcon size={15} />
          <span className="explorer-tree-name">{node.name}</span>
        </div>
        {expanded &&
          (treeChildren[node.path] ?? []).map((child) => renderTreeNode(child, depth + 1))}
      </div>
    )
  }

  return (
    <aside
      ref={treeRef}
      className="explorer-tree"
      style={treeWidth === null ? undefined : { width: treeWidth }}
      role="tree"
      aria-label={t('remote.authorizedDirs')}
    >
      <div className="explorer-tree-scroll">
        <div className="explorer-tree-title">{t('remote.locations')}</div>
        {rootNodes.length === 0 && (
          <div className="explorer-tree-hint">{t('remote.noAuthorizedFolders')}</div>
        )}
        {rootNodes.map((node) => renderTreeNode(node, 0))}
      </div>
      <div
        className="explorer-tree-resizer"
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        onDoubleClick={() => setTreeWidth(null)}
      />
    </aside>
  )
}

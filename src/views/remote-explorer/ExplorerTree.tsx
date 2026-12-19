import { useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { ChevronRight } from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { useT } from '../../i18n'
import type { RemoteEntry } from '../../types'
import MacFolderIcon from './MacFolderIcon'
import { useVirtualRange } from './useVirtualRange'

const TREE_MIN_WIDTH = 150
const TREE_MAX_WIDTH = 420
const TREE_ROW_HEIGHT = 38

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
  const scrollRef = useRef<HTMLDivElement>(null)
  const [treeWidth, setTreeWidth] = useState<number | null>(null)
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null)
  const rows = useMemo(() => {
    const result: Array<{ node: RemoteEntry; depth: number }> = []
    const visit = (node: RemoteEntry, depth: number) => {
      result.push({ node, depth })
      if (!treeExpanded.has(node.path)) return
      for (const child of treeChildren[node.path] ?? []) visit(child, depth + 1)
    }
    rootNodes.forEach((node) => visit(node, 0))
    return result
  }, [rootNodes, treeExpanded, treeChildren])
  const { start, end } = useVirtualRange(scrollRef, rows.length, TREE_ROW_HEIGHT)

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

  const renderRow = ({ node, depth }: { node: RemoteEntry; depth: number }) => {
    const expanded = treeExpanded.has(node.path)
    const nodeLoading = treeLoading.has(node.path)
    const children = treeChildren[node.path]
    const noSubDirs =
      node.subDirCount === 0 || (children !== undefined && children.length === 0)
    return (
      <div
        key={node.path}
        className={`explorer-tree-row${currentPath === node.path ? ' selected' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => onSelect(node)}
      >
        {noSubDirs ? (
          <span className="explorer-tree-arrow-placeholder" aria-hidden="true" />
        ) : nodeLoading ? (
          <span className="explorer-tree-loading" aria-hidden="true" />
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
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
            </TooltipTrigger>
            <TooltipContent side="right">
              {expanded ? t('remote.collapse') : t('remote.expand')}
            </TooltipContent>
          </Tooltip>
        )}
        <MacFolderIcon size={15} />
        <span className="explorer-tree-name">{node.name}</span>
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
      <div className="explorer-tree-scroll" ref={scrollRef}>
        <div className="explorer-tree-title">{t('remote.locations')}</div>
        {rootNodes.length === 0 && (
          <div className="explorer-tree-hint">{t('remote.noAuthorizedFolders')}</div>
        )}
        <div style={{ height: start * TREE_ROW_HEIGHT }} aria-hidden="true" />
        {rows.slice(start, end).map(renderRow)}
        <div
          style={{ height: Math.max(0, (rows.length - end) * TREE_ROW_HEIGHT) }}
          aria-hidden="true"
        />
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

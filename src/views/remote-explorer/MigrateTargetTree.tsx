import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, HardDrive } from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import { useT } from '../../i18n'
import type { RemoteEntry } from '../../types'
import MacFolderIcon from './MacFolderIcon'
import { useVirtualRange } from './useVirtualRange'

const TREE_ROW_HEIGHT = 34

interface TargetTreeRow {
  node: RemoteEntry
  depth: number
}

interface MigrateTargetTreeProps {
  title: string
  icon?: ReactNode
  selectedPath: string
  onSelect: (path: string) => void
  fetchRoots: () => Promise<RemoteEntry[]>
  fetchChildren: (path: string) => Promise<RemoteEntry[]>
  rootIcon?: 'drive' | 'folder'
}

/** 迁移目标：目录树单选，可为本机目录或远程目录 */
export default function MigrateTargetTree({
  title,
  icon,
  selectedPath,
  onSelect,
  fetchRoots,
  fetchChildren,
  rootIcon = 'drive',
}: MigrateTargetTreeProps) {
  const t = useT()
  const scrollRef = useRef<HTMLDivElement>(null)
  const [roots, setRoots] = useState<RemoteEntry[]>([])
  const [children, setChildren] = useState<Record<string, RemoteEntry[]>>({})
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState<Set<string>>(new Set())
  const [rootsLoading, setRootsLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    setRootsLoading(true)
    fetchRoots()
      .then((list) => {
        if (alive) setRoots(list)
      })
      .catch((err) => {
        if (alive) setError(String(err))
      })
      .finally(() => {
        if (alive) setRootsLoading(false)
      })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadChildren = async (node: RemoteEntry) => {
    if (children[node.path] !== undefined || loading.has(node.path)) return
    setLoading((prev) => new Set(prev).add(node.path))
    try {
      const list = await fetchChildren(node.path)
      setChildren((prev) => ({ ...prev, [node.path]: list }))
    } catch (err) {
      setError(String(err))
    } finally {
      setLoading((prev) => {
        const next = new Set(prev)
        next.delete(node.path)
        return next
      })
    }
  }

  const toggleExpand = (node: RemoteEntry) => {
    const open = expanded.has(node.path)
    setExpanded((prev) => {
      const next = new Set(prev)
      if (open) next.delete(node.path)
      else next.add(node.path)
      return next
    })
    if (!open) void loadChildren(node)
  }

  const rows = useMemo(() => {
    const result: TargetTreeRow[] = []
    const visit = (node: RemoteEntry, depth: number) => {
      result.push({ node, depth })
      if (!expanded.has(node.path)) return
      for (const child of children[node.path] ?? []) visit(child, depth + 1)
    }
    roots.forEach((node) => visit(node, 0))
    return result
  }, [roots, children, expanded])

  const { start, end } = useVirtualRange(scrollRef, rows.length, TREE_ROW_HEIGHT)

  const renderRow = ({ node, depth }: TargetTreeRow) => {
    const open = expanded.has(node.path)
    const nodeLoading = loading.has(node.path)
    const kids = children[node.path]
    const noSubDirs = node.subDirCount === 0 || (kids !== undefined && kids.length === 0)
    return (
      <div
        key={node.path}
        className={`migrate-tree-row${selectedPath === node.path ? ' selected' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => onSelect(node.path)}
      >
        {noSubDirs ? (
          <span className="migrate-tree-arrow-placeholder" aria-hidden="true" />
        ) : nodeLoading ? (
          <span className="migrate-tree-loading" aria-hidden="true" />
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={`migrate-tree-arrow${open ? ' open' : ''}`}
                aria-label={open ? t('remote.collapse') : t('remote.expand')}
                onClick={(event) => {
                  event.stopPropagation()
                  toggleExpand(node)
                }}
              >
                <ChevronRight size={12} />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {open ? t('remote.collapse') : t('remote.expand')}
            </TooltipContent>
          </Tooltip>
        )}
        {depth === 0 && rootIcon === 'drive' ? (
          <HardDrive size={15} className="migrate-tree-root-icon" />
        ) : (
          <MacFolderIcon size={15} />
        )}
        <span className="migrate-tree-name">{node.name}</span>
        {node.childCount !== undefined && node.childCount >= 0 && (
          <span className="migrate-tree-meta">
            {t('remote.itemCount', { count: node.childCount })}
          </span>
        )}
      </div>
    )
  }

  return (
    <div className="migrate-pane">
      <div className="migrate-pane-head">
        <span className="migrate-pane-title">
          {icon && (
            <span className="migrate-pane-device" aria-hidden="true">
              {icon}
            </span>
          )}
          <span className="migrate-pane-name">{title}</span>
        </span>
      </div>
      {error && <div className="migrate-tree-error">{error}</div>}
      <div className="migrate-tree-wrap">
        <div className="migrate-tree-scroll" ref={scrollRef} role="tree" aria-label={title}>
          {rootsLoading && <div className="migrate-tree-hint">正在读取…</div>}
          {!rootsLoading && !error && rows.length === 0 && (
            <div className="migrate-tree-hint">没有可用的文件夹</div>
          )}
          <div style={{ height: start * TREE_ROW_HEIGHT }} aria-hidden="true" />
          {rows.slice(start, end).map(renderRow)}
          <div
            style={{ height: Math.max(0, (rows.length - end) * TREE_ROW_HEIGHT) }}
            aria-hidden="true"
          />
        </div>
      </div>
    </div>
  )
}

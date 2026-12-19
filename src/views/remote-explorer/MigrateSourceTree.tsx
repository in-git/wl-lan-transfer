import { useMemo, useRef, type ReactNode } from 'react'
import { Check, ChevronRight, Minus } from 'lucide-react'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '../../components/ui/tooltip'
import FileTypeIcon from '../../components/file/FileTypeIcon'
import { useT } from '../../i18n'
import { formatSize } from '../../lib/format'
import type { RemoteEntry } from '../../types'
import MacFolderIcon from './MacFolderIcon'
import { useVirtualRange } from './useVirtualRange'

const TREE_ROW_HEIGHT = 34

interface SourceTreeRow {
  node: RemoteEntry
  depth: number
  checked: boolean
  inherited: boolean
  partial: boolean
  noSubDirs: boolean
}

interface MigrateSourceTreeProps {
  title: string
  icon: ReactNode
  roots: RemoteEntry[]
  treeChildren: Record<string, RemoteEntry[]>
  expanded: Set<string>
  loading: Set<string>
  selected: Map<string, RemoteEntry>
  error: string
  rootsLoading?: boolean
  onToggle: (node: RemoteEntry) => void
  onExpand: (node: RemoteEntry) => void
  onToggleAll: () => void
}

/** 迁移源：文件夹和文件的勾选树 */
export default function MigrateSourceTree({
  title,
  icon,
  roots,
  treeChildren,
  expanded,
  loading,
  selected,
  error,
  rootsLoading = false,
  onToggle,
  onExpand,
  onToggleAll,
}: MigrateSourceTreeProps) {
  const t = useT()
  const scrollRef = useRef<HTMLDivElement>(null)

  const rows = useMemo(() => {
    const selectedPaths = new Set(selected.keys())
    const marked = new Set<string>()
    const mark = (node: RemoteEntry): boolean => {
      let has = selectedPaths.has(node.path)
      for (const child of treeChildren[node.path] ?? []) {
        if (mark(child)) has = true
      }
      if (has) marked.add(node.path)
      return has
    }
    roots.forEach(mark)

    const result: SourceTreeRow[] = []
    const visit = (node: RemoteEntry, depth: number, inherited: boolean) => {
      const checked = inherited || selectedPaths.has(node.path)
      const kids = treeChildren[node.path]
      result.push({
        node,
        depth,
        checked,
        inherited,
        partial: !checked && marked.has(node.path),
        noSubDirs:
          !node.isDir || node.subDirCount === 0 || (kids !== undefined && kids.length === 0),
      })
      if (!node.isDir || !expanded.has(node.path)) return
      for (const child of kids ?? []) visit(child, depth + 1, checked)
    }
    roots.forEach((node) => visit(node, 0, false))
    return result
  }, [roots, treeChildren, expanded, selected])

  const { start, end } = useVirtualRange(scrollRef, rows.length, TREE_ROW_HEIGHT)
  const allSelected = roots.length > 0 && roots.every((node) => selected.has(node.path))
  const mixed = !allSelected && selected.size > 0

  const renderRow = ({ node, depth, checked, inherited, partial, noSubDirs }: SourceTreeRow) => {
    const open = expanded.has(node.path)
    const nodeLoading = loading.has(node.path)
    return (
      <div
        key={node.path}
        className={`migrate-tree-row${inherited ? ' is-inherited' : ''}`}
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => {
          if (!inherited) onToggle(node)
        }}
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
                  onExpand(node)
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
        <span
          className={`migrate-check${checked ? ' is-checked' : partial ? ' is-mixed' : ''}${
            inherited ? ' is-inherited' : ''
          }`}
          aria-hidden="true"
        >
          {checked ? (
            <Check size={12} strokeWidth={3} />
          ) : partial ? (
            <Minus size={12} strokeWidth={3} />
          ) : null}
        </span>
        {node.isDir ? (
          <MacFolderIcon size={15} />
        ) : (
          <span className="migrate-tree-file-ic" aria-hidden="true">
            <FileTypeIcon fileName={node.name} size={14} />
          </span>
        )}
        <span className="migrate-tree-name">{node.name}</span>
        {node.isDir
          ? node.childCount !== undefined &&
            node.childCount >= 0 && (
              <span className="migrate-tree-meta">
                {t('remote.itemCount', { count: node.childCount })}
              </span>
            )
          : node.size > 0 && (
              <span className="migrate-tree-meta">{formatSize(node.size)}</span>
            )}
      </div>
    )
  }

  return (
    <div className="migrate-pane">
      <div className="migrate-pane-head">
        <span className="migrate-pane-title">
          <span className="migrate-pane-device" aria-hidden="true">
            {icon}
          </span>
          <span className="migrate-pane-name">{title}</span>
        </span>
        <span className="migrate-pane-count">已选 {selected.size} 项</span>
        <button
          type="button"
          role="checkbox"
          aria-checked={allSelected ? true : mixed ? 'mixed' : false}
          className="migrate-select-all"
          onClick={onToggleAll}
        >
          <span
            className={`migrate-check${allSelected ? ' is-checked' : mixed ? ' is-mixed' : ''}`}
            aria-hidden="true"
          >
            {allSelected ? (
              <Check size={12} strokeWidth={3} />
            ) : mixed ? (
              <Minus size={12} strokeWidth={3} />
            ) : null}
          </span>
          <span>全选</span>
        </button>
      </div>
      {error && <div className="migrate-tree-error">{error}</div>}
      <div className="migrate-tree-wrap">
        <div className="migrate-tree-scroll" ref={scrollRef} role="tree" aria-label="迁移源文件夹">
          {rootsLoading && <div className="migrate-tree-hint">正在读取…</div>}
          {!rootsLoading && rows.length === 0 && (
            <div className="migrate-tree-hint">没有可迁移的文件夹</div>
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

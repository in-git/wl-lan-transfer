import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { useT } from '../../i18n'
import type { RemoteEntry } from '../../types'
import MacFolderIcon from './MacFolderIcon'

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
  const renderTreeNode = (node: RemoteEntry, depth: number): ReactNode => {
    const expanded = treeExpanded.has(node.path)
    const nodeLoading = treeLoading.has(node.path)
    return (
      <div key={node.path}>
        <div
          className={`explorer-tree-row${currentPath === node.path ? ' selected' : ''}`}
          style={{ paddingLeft: 8 + depth * 14 }}
          onClick={() => onSelect(node)}
        >
          <button
            type="button"
            className={`explorer-tree-arrow${expanded ? ' open' : ''}`}
            aria-label={expanded ? t('remote.collapse') : t('remote.expand')}
            onClick={(event) => {
              event.stopPropagation()
              onToggle(node)
            }}
          >
            <ChevronRight size={12} />
          </button>
          <MacFolderIcon size={15} />
          <span className="explorer-tree-name">{node.name}</span>
        </div>
        {expanded && nodeLoading && (
          <div className="explorer-tree-hint">{t('remote.loading')}</div>
        )}
        {expanded &&
          (treeChildren[node.path] ?? []).map((child) => renderTreeNode(child, depth + 1))}
      </div>
    )
  }

  return (
    <aside className="explorer-tree" role="tree" aria-label={t('remote.authorizedDirs')}>
      <div className="explorer-tree-title">{t('remote.locations')}</div>
      {rootNodes.length === 0 && (
        <div className="explorer-tree-hint">{t('remote.noAuthorizedFolders')}</div>
      )}
      {rootNodes.map((node) => renderTreeNode(node, 0))}
    </aside>
  )
}

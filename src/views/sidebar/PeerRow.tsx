import type {
  ComponentType,
  DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  ReactNode,
} from 'react'
import { Reorder } from 'framer-motion'
import { MoreHorizontal } from 'lucide-react'
import { Button } from '../../components/ui/button'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../../components/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu'

/** Reorder.Item 放下后默认按 inertia 缓慢回位，改成 tween 才能精确控制为 0.2s */
const reorderDropTransition = {
  type: 'tween',
  duration: 0.2,
  ease: 'easeOut',
  min: 0,
  max: 0,
}

/** 侧边栏菜单项描述：右键菜单与更多按钮共用同一份数据 */
export interface MenuAction {
  key: string
  separator?: boolean
  icon?: ReactNode
  label?: string
  disabled?: boolean
  destructive?: boolean
  onSelect?: () => void
}

type MenuItemComponent = ComponentType<{
  disabled?: boolean
  destructive?: boolean
  startContent?: ReactNode
  onSelect?: (event: Event) => void
  children?: ReactNode
}>

function renderMenuActions(
  actions: MenuAction[],
  Item: MenuItemComponent,
  Separator: ComponentType,
) {
  return actions.map((action) =>
    action.separator ? (
      <Separator key={action.key} />
    ) : (
      <Item
        key={action.key}
        disabled={action.disabled}
        destructive={action.destructive}
        startContent={action.icon}
        onSelect={action.onSelect}
      >
        {action.label}
      </Item>
    ),
  )
}

/** 设备行右侧未读徽标 + 更多菜单 */
function PeerMoreSlot({ count, actions }: { count: number; actions: MenuAction[] }) {
  return (
    <div className={`peer-more-slot${count > 0 ? ' has-unread' : ''}`}>
      {count > 0 && <span className="badge peer-unread">{count > 99 ? '99+' : count}</span>}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="peer-more-btn"
            onClick={(event) => event.stopPropagation()}
            onDoubleClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
          >
            <MoreHorizontal size={16} />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {renderMenuActions(actions, DropdownMenuItem, DropdownMenuSeparator)}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

/** 设备行通用外壳：Reorder.Item + 右键菜单 + 更多菜单 + 未读徽标 */
export function PeerRow({
  id,
  itemClassName,
  offline,
  active,
  dropTarget,
  unreadCount,
  actions,
  openPeer,
  openPeerOnKeyDown,
  beginReorder,
  endReorder,
  handleDragOver,
  handleDragLeave,
  handleDrop,
  children,
}: {
  id: string
  itemClassName?: string
  offline?: boolean
  active: boolean
  dropTarget: boolean
  unreadCount: number
  actions: MenuAction[]
  openPeer: () => void
  openPeerOnKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void
  beginReorder: () => void
  endReorder: () => void
  handleDragOver: (event: ReactDragEvent<HTMLDivElement>) => void
  handleDragLeave: (event: ReactDragEvent<HTMLDivElement>) => void
  handleDrop: (event: ReactDragEvent<HTMLDivElement>) => void
  children: ReactNode
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <Reorder.Item
          value={id}
          as="div"
          layout="position"
          whileDrag={{ opacity: 0.45 }}
          dragTransition={reorderDropTransition}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          className={`peer-item ${itemClassName ?? ''} ${offline ? 'offline' : ''} ${active ? 'active' : ''} ${dropTarget ? 'drop-target' : ''}`}
          data-drop-peer-id={id}
          role="button"
          tabIndex={0}
          aria-current={active}
          onClick={openPeer}
          onDoubleClick={openPeer}
          onKeyDown={openPeerOnKeyDown}
          onDragStart={beginReorder}
          onDragEnd={endReorder}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {children}
          <PeerMoreSlot count={unreadCount} actions={actions} />
        </Reorder.Item>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {renderMenuActions(actions, ContextMenuItem, ContextMenuSeparator)}
      </ContextMenuContent>
    </ContextMenu>
  )
}

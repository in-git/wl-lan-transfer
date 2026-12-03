import * as React from 'react'
import { Dropdown, DropdownItem, DropdownMenu, DropdownTrigger } from '@heroui/react'
import { cn } from '../../lib/utils'

type CollectionContext = unknown
type CloseMenu = () => void

const menuClosers = new Set<CloseMenu>()

function closeOtherMenus(except?: CloseMenu) {
  for (const close of menuClosers) {
    if (close !== except) close()
  }
}

const dropdownItemCollectionNode = (
  DropdownItem as unknown as {
    getCollectionNode: (
      props: Record<string, unknown>,
      context: CollectionContext,
    ) => IterableIterator<unknown>
  }
).getCollectionNode.bind(DropdownItem)

const ContextMenuTrigger = ({
  children,
  asChild: _asChild,
}: {
  children?: React.ReactNode
  asChild?: boolean
}) => <>{children}</>

const ContextMenuContent = ({ children }: { children?: React.ReactNode }) => <>{children}</>

interface ContextMenuItemProps extends Omit<React.HTMLAttributes<HTMLElement>, 'children' | 'onSelect'> {
  children?: React.ReactNode
  destructive?: boolean
  disabled?: boolean
  onSelect?: () => void
  startContent?: React.ReactNode
}

function toDropdownItemProps(props: ContextMenuItemProps): Record<string, unknown> {
  const { className, children, destructive, disabled, onSelect, startContent, ...rest } = props
  const childArray = React.Children.toArray(children)
  let icon = startContent
  let label: React.ReactNode = children

  if (!startContent && childArray.length > 1 && React.isValidElement(childArray[0])) {
    icon = childArray[0]
    label = childArray.slice(1)
  }

  const textValue = React.Children.toArray(label)
    .filter((child) => typeof child === 'string' || typeof child === 'number')
    .join('')

  return {
    ...rest,
    isDisabled: disabled,
    color: destructive ? 'danger' : 'default',
    variant: 'light',
    startContent: icon,
    textValue: textValue || undefined,
    onAction: onSelect ? () => onSelect() : undefined,
    className: cn('h-8 gap-2 rounded-lg px-2 text-[13px] font-normal', className),
    classNames: {
      title: 'text-[13px] font-normal',
    },
    children: label,
  }
}

function ContextMenuItem(_props: ContextMenuItemProps) {
  return null
}
ContextMenuItem.displayName = 'ContextMenuItem'
ContextMenuItem.getCollectionNode = function* (
  props: ContextMenuItemProps,
  context: CollectionContext,
) {
  yield* dropdownItemCollectionNode(toDropdownItemProps(props), context)
}

function ContextMenuSeparator(_props: Record<string, never>) {
  return null
}
ContextMenuSeparator.displayName = 'ContextMenuSeparator'
ContextMenuSeparator.getCollectionNode = function* (_props: Record<string, never>, context: CollectionContext) {
  yield* dropdownItemCollectionNode(
    {
      isDisabled: true,
      'aria-hidden': true,
      textValue: '',
      className: 'my-1 h-px min-h-0 w-full p-0 opacity-100',
      classNames: {
        base: 'my-1 h-px min-h-0 w-full p-0 opacity-100',
        title: 'hidden',
      },
      children: '',
    },
    context,
  )
}

function ContextMenu({ children }: { children?: React.ReactNode }) {
  const [open, setOpen] = React.useState(false)
  const [point, setPoint] = React.useState({ x: 0, y: 0 })

  const closeMenu = React.useCallback(() => setOpen(false), [])

  React.useEffect(() => {
    menuClosers.add(closeMenu)
    return () => {
      menuClosers.delete(closeMenu)
    }
  }, [closeMenu])

  React.useEffect(() => {
    if (!open) return
    const closeOnNewContextMenu = () => closeMenu()
    window.addEventListener('contextmenu', closeOnNewContextMenu, true)
    return () => window.removeEventListener('contextmenu', closeOnNewContextMenu, true)
  }, [open, closeMenu])

  let trigger: React.ReactNode = null
  let content: React.ReactNode = null

  React.Children.forEach(children, (child) => {
    if (!React.isValidElement(child)) return
    if (child.type === ContextMenuTrigger) {
      trigger = (child.props as { children?: React.ReactNode }).children
    }
    if (child.type === ContextMenuContent) {
      content = (child.props as { children?: React.ReactNode }).children
    }
  })

  const openAt = (x: number, y: number) => {
    closeOtherMenus(closeMenu)
    setPoint({
      x: Math.max(8, Math.min(x, window.innerWidth - 16)),
      y: Math.max(8, Math.min(y, window.innerHeight - 16)),
    })
    setOpen(true)
  }

  const onContextMenu = (event: React.MouseEvent) => {
    event.preventDefault()
    event.stopPropagation()
    openAt(event.clientX, event.clientY)
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
    event.preventDefault()
    const rect = (event.target as HTMLElement).getBoundingClientRect()
    openAt(rect.left, rect.bottom)
  }

  return (
    <>
      <div className="contents" onContextMenu={onContextMenu} onKeyDown={onKeyDown}>
        {trigger}
      </div>
      <Dropdown
        isOpen={open}
        onOpenChange={setOpen}
        placement="bottom-start"
        offset={0}
        shouldFlip
        shouldBlockScroll={false}
        closeOnSelect
      >
        <DropdownTrigger>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            className="pointer-events-none fixed h-px w-px border-0 bg-transparent p-0 opacity-0"
            style={{ left: point.x, top: point.y }}
          />
        </DropdownTrigger>
        <DropdownMenu
          aria-label="操作"
          variant="flat"
          className="min-w-[184px] rounded-xl border border-[var(--separator)] bg-[var(--panel)] p-1 shadow-lg"
          itemClasses={{
            base: 'h-8 gap-2 rounded-lg px-2 text-[13px]',
            title: 'text-[13px] font-normal',
          }}
        >
          {content}
        </DropdownMenu>
      </Dropdown>
    </>
  )
}

export { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem, ContextMenuSeparator }

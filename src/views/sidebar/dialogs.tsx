import { useEffect, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { api } from '../../lib/api'
import { useT } from '../../i18n'

/** 删除确认目标：影分身删除走同一弹窗，但没有文件夹与信任关系 */
export interface DeleteTarget {
  id: string
  name: string
  level: number
  shadow?: boolean
}

/** 删除设备确认弹窗：绝对信任设备需勾选确认；存在接收文件夹时可一并删除 */
export function DeleteDeviceDialog({
  target,
  onClose,
  onDeleteShadow,
  onSetTrust,
  onDeleteOffline,
}: {
  target: DeleteTarget
  onClose: () => void
  onDeleteShadow: (peerId: string, deleteFolder: boolean) => void
  onSetTrust: (peerId: string, nickname: string, level: number) => void
  onDeleteOffline: (peerId: string, deleteFolder: boolean) => void
}) {
  const t = useT()
  const [trustChecked, setTrustChecked] = useState(false)
  const [folderPath, setFolderPath] = useState<string | null>(null)
  const [folderChecked, setFolderChecked] = useState(false)

  /** 弹窗打开时查询设备的接收文件夹，存在时才询问是否一并删除 */
  useEffect(() => {
    setTrustChecked(false)
    setFolderChecked(false)
    setFolderPath(null)
    let alive = true
    void api
      .peerFolderInfo(target.id)
      .then((path) => {
        if (alive) setFolderPath(path)
      })
      .catch(() => {
        if (alive) setFolderPath(null)
      })
    return () => {
      alive = false
    }
  }, [target.id])

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {target.shadow ? t('sidebar.deleteShadowTitle') : t('sidebar.deleteDeviceTitle')}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {target.shadow
              ? t('sidebar.deleteShadowDesc', { name: target.name })
              : t('sidebar.deleteDeviceDesc', { name: target.name })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {target.level === 2 && (
          <label className="delete-folder-option">
            <input
              type="checkbox"
              checked={trustChecked}
              onChange={(event) => setTrustChecked(event.target.checked)}
            />
            <span>{t('sidebar.deleteTrustOption', { name: target.name })}</span>
          </label>
        )}
        {folderPath && (
          <label className="delete-folder-option">
            <input
              type="checkbox"
              checked={folderChecked}
              onChange={(event) => setFolderChecked(event.target.checked)}
            />
            <span>
              {t('sidebar.deleteFolderOption')}
              <code className="device-chip" title={folderPath}>
                {folderPath}
              </code>
            </span>
          </label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            className="modal-danger-btn"
            disabled={target.level === 2 && !trustChecked}
            onClick={() => {
              if (target.shadow) {
                onDeleteShadow(target.id, Boolean(folderPath && folderChecked))
                return
              }
              if (target.level > 0) {
                onSetTrust(target.id, target.name, 0)
              }
              onDeleteOffline(target.id, Boolean(folderPath && folderChecked))
            }}
          >
            {t('common.delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** 设备别名编辑弹窗 */
export function AliasDialog({
  target,
  initialValue,
  onSave,
  onClose,
}: {
  target: { id: string; name: string }
  initialValue: string
  onSave: (peerId: string, alias: string) => void
  onClose: () => void
}) {
  const t = useT()
  const [value, setValue] = useState(initialValue)

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t('sidebar.aliasTitle')}</DialogTitle>
        </DialogHeader>
        <Input
          autoFocus
          value={value}
          placeholder={target.name}
          maxLength={32}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              onSave(target.id, value)
            }
          }}
        />
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button className="alias-save-btn modal-primary-btn" onClick={() => onSave(target.id, value)}>
            {t('common.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

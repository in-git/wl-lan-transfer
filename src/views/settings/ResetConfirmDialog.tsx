import { useEffect, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../../components/ui/alert-dialog'
import { useT } from '../../i18n'

interface ResetConfirmDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 确认重置；deleteFiles 为「删除所有文件」勾选状态 */
  onConfirm: (deleteFiles: boolean) => void
}

/** 重置应用确认弹窗：含「删除所有文件」勾选框，每次打开默认不勾选 */
export default function ResetConfirmDialog({
  open,
  onOpenChange,
  onConfirm,
}: ResetConfirmDialogProps) {
  const t = useT()
  const [deleteFiles, setDeleteFiles] = useState(false)

  useEffect(() => {
    if (open) setDeleteFiles(false)
  }, [open])

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent aria-describedby={undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('settings.resetApp')}</AlertDialogTitle>
        </AlertDialogHeader>
        <p className="m-0 text-[13px] leading-normal text-muted-foreground">
          {t('settings.resetConfirm')}
        </p>
        <label className="flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            className="mt-0.5 size-4 accent-destructive"
            checked={deleteFiles}
            onChange={(event) => setDeleteFiles(event.target.checked)}
          />
          <span className="flex min-w-0 flex-col gap-1">
            <span className="text-[13px] font-medium text-foreground">
              {t('settings.resetDeleteFiles')}
            </span>
            <span className="text-[11px] leading-normal text-muted-foreground">
              {t('settings.resetDeleteFilesHint')}
            </span>
          </span>
        </label>
        <AlertDialogFooter>
          <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className="modal-danger-btn"
            onClick={() => onConfirm(deleteFiles)}
          >
            {t('settings.resetApp')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

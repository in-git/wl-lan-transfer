import { useEffect, useState } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from './ui/alert-dialog'
import { t } from '../i18n'
import {
  getPendingDeleteConfirm,
  settleDeleteConfirm,
  subscribeDeleteConfirm,
} from '../lib/deleteConfirm'

export function DeleteConfirmDialog() {
  const [initial] = useState(getPendingDeleteConfirm)
  const [open, setOpen] = useState(initial !== null)
  const [title, setTitle] = useState(initial?.title ?? '')
  const [showDeleteFile, setShowDeleteFile] = useState(initial?.showDeleteFile ?? false)
  const [deleteFile, setDeleteFile] = useState(false)

  useEffect(() => {
    const listener = () => {
      const pending = getPendingDeleteConfirm()
      setOpen(pending !== null)
      if (pending) {
        setTitle(pending.title)
        setShowDeleteFile(pending.showDeleteFile)
        setDeleteFile(false)
      }
    }
    const unsubscribe = subscribeDeleteConfirm(listener)
    listener()
    return unsubscribe
  }, [])

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) settleDeleteConfirm(false)
      }}
    >
      <AlertDialogContent aria-describedby={undefined}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
        </AlertDialogHeader>
        {showDeleteFile && (
          <label className="flex cursor-pointer items-start gap-2.5">
            <input
              type="checkbox"
              className="mt-0.5 size-4 accent-destructive"
              checked={deleteFile}
              onChange={(event) => setDeleteFile(event.target.checked)}
            />
            <span className="flex min-w-0 flex-col gap-1">
              <span className="text-[11px] leading-normal text-muted-foreground">
                {t('ui.confirmDeleteFile')}
              </span>
            </span>
          </label>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => settleDeleteConfirm(false)}>
            {t('common.cancel')}
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className="modal-danger-btn"
            onClick={() => settleDeleteConfirm(true, showDeleteFile && deleteFile)}
          >
            {t('common.delete')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

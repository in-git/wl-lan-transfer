import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import { Button } from './ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { api } from '../lib/api'
import { useT } from '../i18n'

interface QrCodeModalProps {
  open: boolean
  path: string | null
  title: string
  onClose: () => void
}

export default function QrCodeModal({ open, path, title, onClose }: QrCodeModalProps) {
  const t = useT()
  const [image, setImage] = useState('')
  const [url, setUrl] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    if (!open || !path) return
    let alive = true
    setImage('')
    setUrl('')
    setError('')
    api
      .fileExists(path)
      .then((exists) => {
        if (!exists) return Promise.reject(new Error(t('file.fileExpired')))
        return api.prepareFileShare(path)
      })
      .then(async (shareUrl) => {
        const dataUrl = await QRCode.toDataURL(shareUrl, {
          width: 260,
          margin: 1,
          errorCorrectionLevel: 'M',
        })
        if (alive) {
          setUrl(shareUrl)
          setImage(dataUrl)
        }
      })
      .catch((err) => {
        if (alive) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      alive = false
    }
  }, [open, path])

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose() }}>
      <DialogContent className="max-w-[calc(100%-2rem)] sm:max-w-sm">
        <DialogHeader className="text-center sm:text-center">
          <DialogTitle>{t('file.scanToDownload')}</DialogTitle>
          <DialogDescription>{t('file.sameLanHint')}</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center">
          {error ? (
            <p className="text-sm text-destructive">{error}</p>
          ) : image ? (
            <>
              <img src={image} alt={t('file.qrDownloadAlt')} className="size-[260px] rounded-lg" />
              <p className="max-w-full truncate text-sm font-medium">{title}</p>
              <p className="max-w-full break-all text-xs text-muted-foreground">{url}</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">{t('file.generatingQr')}</p>
          )}
        </div>
        <DialogFooter className="sm:justify-center">
          <DialogClose asChild>
            <Button variant="outline" className="min-w-24">{t('common.close')}</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

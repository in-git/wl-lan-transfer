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

interface QrCodeModalProps {
  open: boolean
  path: string | null
  title: string
  onClose: () => void
}

export default function QrCodeModal({ open, path, title, onClose }: QrCodeModalProps) {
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
        if (!exists) return Promise.reject(new Error('文件已经失效'))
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
          <DialogTitle>手机扫码下载</DialogTitle>
          <DialogDescription>请确保手机与电脑在同一局域网</DialogDescription>
        </DialogHeader>
        <div className="flex min-h-[260px] flex-col items-center justify-center gap-3 text-center">
          {error ? (
            <p className="text-sm text-destructive">{error}</p>
          ) : image ? (
            <>
              <img src={image} alt="文件下载二维码" className="size-[260px] rounded-lg" />
              <p className="max-w-full truncate text-sm font-medium">{title}</p>
              <p className="max-w-full break-all text-xs text-muted-foreground">{url}</p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">正在生成二维码…</p>
          )}
        </div>
        <DialogFooter className="sm:justify-center">
          <DialogClose asChild>
            <Button variant="outline" className="min-w-24">关闭</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

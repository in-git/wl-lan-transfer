import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import {
  Modal,
  ModalBody,
  ModalContent,
  ModalHeader,
} from '@heroui/react'
import { Button } from './ui/button'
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
      .prepareFileShare(path)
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
        if (alive) setError(String(err))
      })
    return () => {
      alive = false
    }
  }, [open, path])

  return (
    <Modal isOpen={open} onOpenChange={(next) => !next && onClose()} placement="center" size="sm">
      <ModalContent className="border border-divider bg-card">
        <ModalHeader className="pb-1">手机扫码下载</ModalHeader>
        <ModalBody className="items-center pb-6 text-center">
          {error ? (
            <p className="text-sm text-danger">{error}</p>
          ) : image ? (
            <>
              <img src={image} alt="文件下载二维码" className="h-[260px] w-[260px] rounded-lg" />
              <p className="max-w-full truncate text-sm font-medium">{title}</p>
              <p className="max-w-full break-all text-xs text-default-500">{url}</p>
              <p className="text-xs text-default-400">请确保手机与电脑在同一局域网</p>
            </>
          ) : (
            <p className="text-sm text-default-500">正在生成二维码…</p>
          )}
          <Button variant="outline" onClick={onClose}>
            关闭
          </Button>
        </ModalBody>
      </ModalContent>
    </Modal>
  )
}

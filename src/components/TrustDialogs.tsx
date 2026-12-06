import { useEffect, useRef, useState } from 'react'
import { Check, ShieldCheck, ShieldQuestion, X } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from './ui/dialog'
import { Button } from './ui/button'
import type { TrustIncomingRequest, TrustPairingState } from '../types'

function TrustSteps({ stage }: { stage: 'verify' | 'done' }) {
  return (
    <div className="trust-steps">
      <span className="trust-step done">发起</span>
      <span className={`trust-step ${stage === 'verify' ? 'active' : 'done'}`}>验证</span>
      <span className={`trust-step ${stage === 'done' ? 'active' : ''}`}>完成</span>
    </div>
  )
}

interface AbsoluteTrustDialogProps {
  state: TrustPairingState | null
  onCancel: () => void
  onClose: () => void
}

/** 本机发起绝对信任：展示验证码并等待对方确认 */
export function AbsoluteTrustDialog({ state, onCancel, onClose }: AbsoluteTrustDialogProps) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    setCopied(false)
  }, [state?.requestId])

  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 1500)
    return () => window.clearTimeout(timer)
  }, [copied])

  if (!state) return null
  const waiting = state.status === 'waiting'
  const failed = state.status === 'failed'

  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(state.code)
      setCopied(true)
    } catch {
      /* 忽略剪贴板失败 */
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return
        if (waiting) onCancel()
        else onClose()
      }}
    >
      <DialogContent className="max-w-[368px]" aria-describedby={undefined}>
        {waiting ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldCheck size={16} />
                绝对信任配对
              </DialogTitle>
              <DialogDescription>
                请让「{state.peerName}」在设备上输入以下 4 位验证码
              </DialogDescription>
            </DialogHeader>

            <TrustSteps stage="verify" />

            <div className="trust-pair-code">{state.code}</div>
            <div className="trust-progress waiting">
              <span />
            </div>
            <div className="trust-pair-status waiting">等待对方确认…</div>

            <DialogFooter>
              <Button variant="outline" className="settings-footer-btn" onClick={() => void copyCode()}>
                {copied ? '已复制' : '复制验证码'}
              </Button>
              <Button variant="outline" className="settings-footer-btn" onClick={onCancel}>
                取消
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogTitle className="sr-only">绝对信任配对</DialogTitle>
            <div className={`trust-result ${failed ? 'failed' : 'success'}`}>
              <div className="trust-result-head">
                <span className="trust-result-mark">
                  {failed ? <X size={16} strokeWidth={3} /> : <Check size={16} strokeWidth={3} />}
                </span>
                <div className="trust-result-text">
                  <div className="trust-result-title">{failed ? '配对失败' : '配对成功'}</div>
                  <div className="trust-result-sub">
                    {failed ? '未能建立绝对信任' : `${state.peerName} · 已验证`}
                  </div>
                </div>
              </div>
              <div className="trust-result-note">
                {failed
                  ? state.message || '对方拒绝或验证超时，可稍后重试'
                  : '对方可读取本机全部文件，可在设备信任中随时移除'}
              </div>
            </div>

            <DialogFooter>
              <Button variant="default" className="settings-footer-btn" onClick={onClose}>
                {failed ? '关闭' : '完成'}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

interface TrustRequestDialogProps {
  request: TrustIncomingRequest | null
  onSubmit: (code: string, accept: boolean) => Promise<string | null>
}

/** 收到绝对信任请求：输入对方设备上显示的验证码 */
export function TrustRequestDialog({ request, onSubmit }: TrustRequestDialogProps) {
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const finishedRef = useRef(false)

  useEffect(() => {
    if (!request) return
    finishedRef.current = false
    setCode('')
    setError('')
    setSubmitting(false)
  }, [request])

  if (!request) return null

  const submit = async (accept: boolean) => {
    if (finishedRef.current) return
    finishedRef.current = true
    setSubmitting(true)
    const message = await onSubmit(code, accept)
    setSubmitting(false)
    if (message) {
      finishedRef.current = false
      setError(message)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) void submit(false)
      }}
    >
      <DialogContent className="max-w-[368px]" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldQuestion size={16} />
            绝对信任请求
          </DialogTitle>
          <DialogDescription>
            「{request.fromName || '对方设备'}」请求与你建立绝对信任，请输入对方设备上显示的 4 位验证码。
          </DialogDescription>
        </DialogHeader>

        <TrustSteps stage="verify" />

        <div className="trust-warning">
          接受后，对方将能读取您的设备上所有的文件，请确认对方身份可信。
        </div>

        <input
          className="trust-code-input"
          value={code}
          inputMode="numeric"
          autoFocus
          maxLength={4}
          placeholder="输入 4 位验证码"
          onChange={(event) => {
            setCode(event.target.value.replace(/\D/g, '').slice(0, 4))
            setError('')
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && code.length === 4) void submit(true)
          }}
        />
        {error && <div className="trust-dialog-error">{error}</div>}

        <DialogFooter>
          <Button
            variant="outline"
            className="settings-footer-btn"
            disabled={submitting}
            onClick={() => void submit(false)}
          >
            拒绝
          </Button>
          <Button
            variant="default"
            className="settings-footer-btn"
            disabled={submitting || code.length !== 4}
            onClick={() => void submit(true)}
          >
            确认
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

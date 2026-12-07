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
import { useT } from '../i18n'
import type { TrustIncomingRequest, TrustPairingState } from '../types'

function TrustSteps({ stage }: { stage: 'verify' | 'done' }) {
  const t = useT()
  return (
    <div className="trust-steps">
      <span className="trust-step done">{t('trust.step.start')}</span>
      <span className={`trust-step ${stage === 'verify' ? 'active' : 'done'}`}>
        {t('trust.step.verify')}
      </span>
      <span className={`trust-step ${stage === 'done' ? 'active' : ''}`}>
        {t('trust.step.done')}
      </span>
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
  const t = useT()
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
                {t('trust.pairingTitle')}
              </DialogTitle>
              <DialogDescription>
                {t('trust.waitingDesc', { name: state.peerName })}
              </DialogDescription>
            </DialogHeader>

            <TrustSteps stage="verify" />

            <div className="trust-pair-code">{state.code}</div>
            <div className="trust-progress waiting">
              <span />
            </div>
            <div className="trust-pair-status waiting">{t('trust.waiting')}</div>

            <DialogFooter>
              <Button variant="outline" className="settings-footer-btn" onClick={() => void copyCode()}>
                {copied ? t('common.copied') : t('trust.copyCode')}
              </Button>
              <Button variant="outline" className="settings-footer-btn" onClick={onCancel}>
                {t('common.cancel')}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogTitle className="sr-only">{t('trust.pairingTitle')}</DialogTitle>
            <div className={`trust-result ${failed ? 'failed' : 'success'}`}>
              <div className="trust-result-head">
                <span className="trust-result-mark">
                  {failed ? <X size={16} strokeWidth={3} /> : <Check size={16} strokeWidth={3} />}
                </span>
                <div className="trust-result-text">
                  <div className="trust-result-title">
                    {failed ? t('trust.failed') : t('trust.success')}
                  </div>
                  <div className="trust-result-sub">
                    {failed
                      ? t('trust.failedSub')
                      : t('trust.verified', { name: state.peerName })}
                  </div>
                </div>
              </div>
              <div className="trust-result-note">
                {failed
                  ? state.message || t('trust.failedNote')
                  : t('trust.successNote')}
              </div>
            </div>

            <DialogFooter>
              <Button variant="default" className="settings-footer-btn" onClick={onClose}>
                {failed ? t('common.close') : t('common.done')}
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
  const t = useT()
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
            {t('trust.requestTitle')}
          </DialogTitle>
          <DialogDescription>
            {t('trust.requestDesc', { name: request.fromName || t('app.peerDevice') })}
          </DialogDescription>
        </DialogHeader>

        <TrustSteps stage="verify" />

        <div className="trust-warning">{t('trust.warning')}</div>

        <input
          className="trust-code-input"
          value={code}
          inputMode="numeric"
          autoFocus
          maxLength={4}
          placeholder={t('trust.codePlaceholder')}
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
            {t('common.reject')}
          </Button>
          <Button
            variant="default"
            className="settings-footer-btn"
            disabled={submitting || code.length !== 4}
            onClick={() => void submit(true)}
          >
            {t('common.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

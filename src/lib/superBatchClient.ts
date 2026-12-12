import { api } from './api'
import type { ChatMessage } from '../types'

/** 超级批量传输的最终结果 */
export interface SuperBatchUploadResult {
  aborted: boolean
}

export interface SuperBatchUploadHandle {
  result: Promise<SuperBatchUploadResult>
  abort: () => void
}

interface WorkerInvokeMessage {
  type: 'invoke'
  reqId: number
  cmd: 'send'
  peerId: string
  superBatchId: string
  paths?: string[]
}
interface WorkerDoneMessage {
  type: 'done'
  aborted: boolean
}
type WorkerOutMessage = WorkerInvokeMessage | WorkerDoneMessage

/** 终态：等待轮询据此判断结束 */
const TERMINAL_STATUS = new Set(['done', 'failed', 'canceled'])
/** 完成轮询间隔 */
const POLL_INTERVAL_MS = 500

/**
 * 超级批量传输（一次超过 1000 个文件，独立于普通批量上传模式）：
 * 文件队列在 Worker，后端调用与状态轮询在主线程代理。
 * - send：全部文件一次性走普通上传链路（send_files），等全部进入终态后才应答
 * 调用携带 superBatchId，聊天流据此把整次超级批量聚合成一张卡片。
 */
export function startSuperBatchUpload(
  peerId: string,
  superBatchId: string,
  items: Array<{ path: string; size: number }>,
  handlers: {
    onBatch: (messages: ChatMessage[]) => void
    onError: (message: string) => void
    getPeerMessages: () => ChatMessage[]
  },
): SuperBatchUploadHandle {
  const worker = new Worker(new URL('../workers/superBatch.worker.ts', import.meta.url), {
    type: 'module',
  })
  let resolveResult!: (result: SuperBatchUploadResult) => void
  const result = new Promise<SuperBatchUploadResult>((resolve) => {
    resolveResult = resolve
  })
  let settled = false
  /** 用户取消：立即退出轮询并通知 Worker 停止 */
  let aborted = false

  const finish = (payload: SuperBatchUploadResult) => {
    if (settled) return
    settled = true
    resolveResult(payload)
    worker.terminate()
  }

  /** 轮询等待一批消息全部进入终态；取消时立即返回 */
  const waitTerminal = (ids: string[]) =>
    new Promise<'done' | 'aborted'>((resolve) => {
      const idSet = new Set(ids)
      const poll = () => {
        if (aborted) {
          resolve('aborted')
          return
        }
        const list = handlers.getPeerMessages()
        let found = 0
        let allFinished = true
        for (const message of list) {
          if (!idSet.has(message.id)) continue
          found += 1
          if (!TERMINAL_STATUS.has(message.status)) {
            allFinished = false
            break
          }
        }
        if (allFinished && found === ids.length) {
          resolve('done')
          return
        }
        window.setTimeout(poll, POLL_INTERVAL_MS)
      }
      poll()
    })

  worker.onmessage = (event: MessageEvent<WorkerOutMessage>) => {
    const message = event.data
    if (message.type === 'done') {
      finish({ aborted: message.aborted })
      return
    }
    if (message.type !== 'invoke') return
    const reply = (ok: boolean, extra?: { aborted?: boolean; error?: string }) =>
      worker.postMessage({
        type: 'invokeResult',
        reqId: message.reqId,
        ok,
        ...extra,
      })
    // 全部文件一次性上传：等全部进入终态后才应答 Worker
    api
      .sendFiles(message.peerId, message.paths ?? [], superBatchId)
      .then(async (messages) => {
        if (messages.length > 0) handlers.onBatch(messages)
        if (aborted) {
          reply(true, { aborted: true })
          return
        }
        // 对方离线：后端整单排队，无需等待
        if (messages.every((item) => item.status === 'pending')) {
          reply(true)
          return
        }
        const outcome = await waitTerminal(messages.map((item) => item.id))
        reply(true, { aborted: outcome === 'aborted' })
      })
      .catch((err) => {
        handlers.onError(String(err))
        reply(false, { error: String(err) })
      })
  }
  worker.onerror = () => finish({ aborted })

  worker.postMessage({ type: 'start', peerId, superBatchId, items })
  return {
    result,
    abort: () => {
      aborted = true
      worker.postMessage({ type: 'abort' })
    },
  }
}

/// <reference lib="webworker" />
/**
 * 超级批量传输调度 Worker（一次超过 1000 个文件，独立于普通批量上传模式）：
 * 不再分批，一次性把全部文件交给普通上传链路（send_files，后端按文件大小
 * 自动选择整体/分片上传），等全部文件进入终态后结束。
 * 调用携带 superBatchId，聊天流据此把整次超级批量聚合成一张卡片。
 * Worker 内无法直接访问 Tauri invoke，后端调用经主线程代理执行。
 */

interface StartMessage {
  type: 'start'
  peerId: string
  superBatchId: string
  items: Array<{ path: string; size: number }>
}
interface AbortMessage {
  type: 'abort'
}
interface InvokeResultMessage {
  type: 'invokeResult'
  reqId: number
  ok: boolean
  aborted?: boolean
  error?: string
}
type InMessage = StartMessage | AbortMessage | InvokeResultMessage

type OutMessage =
  | {
      type: 'invoke'
      reqId: number
      cmd: 'send'
      peerId: string
      superBatchId: string
      paths?: string[]
    }
  | { type: 'done'; aborted: boolean }

const ctx = self as unknown as DedicatedWorkerGlobalScope

let aborted = false
let reqSeq = 0
const pendingResolve = new Map<number, (message: InvokeResultMessage) => void>()

ctx.onmessage = (event: MessageEvent<InMessage>) => {
  const message = event.data
  if (message.type === 'abort') {
    aborted = true
  } else if (message.type === 'invokeResult') {
    const resolve = pendingResolve.get(message.reqId)
    pendingResolve.delete(message.reqId)
    resolve?.(message)
  } else if (message.type === 'start') {
    void run(message.peerId, message.superBatchId, message.items)
  }
}

function call(
  cmd: 'send',
  peerId: string,
  superBatchId: string,
  extra?: { paths?: string[] },
): Promise<InvokeResultMessage> {
  return new Promise((resolve) => {
    const reqId = ++reqSeq
    pendingResolve.set(reqId, resolve)
    ctx.postMessage({ type: 'invoke', reqId, cmd, peerId, superBatchId, ...extra })
  })
}

async function run(
  peerId: string,
  superBatchId: string,
  items: Array<{ path: string; size: number }>,
) {
  let failed = false
  const res = await call('send', peerId, superBatchId, {
    paths: items.map((item) => item.path),
  })
  if (res.aborted) aborted = true
  if (!res.ok) failed = true
  const done: OutMessage = { type: 'done', aborted: aborted || failed }
  ctx.postMessage(done)
}

/** 让 TS 把本文件视为模块，避免多 worker 之间的全局作用域冲突 */
export {}

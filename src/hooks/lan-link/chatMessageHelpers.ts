import type { BatchFailedFile, ChatMessage } from '../../types'

const DISMISSED_BATCHES_KEY = 'lanlink.dismissedBatches'

export function loadDismissedBatches(): Set<string> {
  try {
    const raw = localStorage.getItem(DISMISSED_BATCHES_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return new Set(
      Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [],
    )
  } catch {
    return new Set()
  }
}

export function saveDismissedBatches(ids: Set<string>) {
  try {
    localStorage.setItem(DISMISSED_BATCHES_KEY, JSON.stringify([...ids]))
  } catch {
    /* 存储不可用时只保留内存态 */
  }
}

/** 本地已是终态时保留状态与进度，只补全后端随后回传的路径等字段 */
export function keepTerminalFields(current: ChatMessage, incoming: ChatMessage): ChatMessage {
  return {
    ...incoming,
    ...current,
    filePath: current.filePath ?? incoming.filePath,
    fileSize: current.fileSize ?? incoming.fileSize,
    errorMessage: current.errorMessage ?? incoming.errorMessage,
    durationMs: current.durationMs || incoming.durationMs,
  }
}

export function sameFailedFiles(a: BatchFailedFile[], b: BatchFailedFile[]): boolean {
  return (
    a.length === b.length &&
    a.every((file, index) => {
      const fresh = b[index]
      return (
        file.id === fresh?.id &&
        (file.fileName ?? '') === (fresh?.fileName ?? '') &&
        (file.fileSize ?? 0) === (fresh?.fileSize ?? 0) &&
        (file.filePath ?? '') === (fresh?.filePath ?? '') &&
        (file.errorMessage ?? '') === (fresh?.errorMessage ?? '')
      )
    })
  )
}

/** 删除确认只针对接收的文件：发送端撤回（recall）与非文件消息不弹窗 */
export function hasIncomingFile(messages: ChatMessage[]): boolean {
  return messages.some((message) => message.direction === 'in' && message.kind === 'file')
}

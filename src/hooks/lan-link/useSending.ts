import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react'
import { open } from '@tauri-apps/plugin-dialog'

import { t } from '../../i18n'
import { api, checkFilesExistChunked, inspectFilesChunked } from '../../lib/api'
import { listenShared } from '../../lib/tauriEvents'
import { isShadowPeer, shadowMessage } from '../../lib/shadowPeers'
import type {
  BatchSendState,
  ChatMessage,
  FileExistsConfirm,
  FileSendConfirm,
  Peer,
  TrustedPeer,
  UploadPrepareEvent,
  UploadQueueSnapshot,
} from '../../types'
import { BATCH_SEND_DIALOG_THRESHOLD } from './constants'

/** 发送入口的附加信息：viaDrop 只标记来源；relPaths 与 paths 对应，接收端据此镜像目录结构 */
interface SendFilesOptions {
  viaDrop?: boolean
  relPaths?: (string | null)[]
  /** 加入待发送区时已扫描过的文件信息，发送前直接复用，避免重复 inspect */
  knownFiles?: { path: string; size?: number }[]
  /** 拖入时预建的批量会话：复用它，避免弹窗延后或重复弹出 */
  existingSessionId?: string
}

interface SendingDeps {
  showToast: (text: string) => void
  peersRef: MutableRefObject<Peer[]>
  activeRef: MutableRefObject<string | null>
  byPeerRef: MutableRefObject<Record<string, ChatMessage[]>>
  upsertMessage: (message: ChatMessage) => void
  upsertSnapshot: (message: ChatMessage) => void
  upsertSnapshots: (messages: ChatMessage[]) => void
  appendShadowMessage: (message: ChatMessage) => void
  shadowName: (peerId: string) => string
  /** 立即从界面移除整批卡片，返回撤销函数：先处理 UI，再等待后端结果 */
  dismissBatch: (batchId: string, peerId: string) => () => void
  trustLevelOf: (peerId: string) => number
  setTrustedPeers: (peers: TrustedPeer[]) => void
  trustedRef: MutableRefObject<TrustedPeer[]>
}

/** 文本/文件发送、陌生设备确认弹窗与本地选文件 */
export function useSending({
  showToast,
  peersRef,
  activeRef,
  byPeerRef,
  upsertMessage,
  upsertSnapshot,
  upsertSnapshots,
  appendShadowMessage,
  shadowName,
  dismissBatch,
  trustLevelOf,
  setTrustedPeers,
  trustedRef,
}: SendingDeps) {
  const [fileSendConfirm, setFileSendConfirm] = useState<FileSendConfirm | null>(null)
  const [fileExistsConfirm, setFileExistsConfirm] = useState<FileExistsConfirm | null>(null)
  /** 并发的多个批量发送会话：每批独立维护准备态、取消态与弹窗显隐 */
  const [batchSessions, setBatchSessions] = useState<BatchSendState[]>([])
  /** 分片拉取进度节流：每 5000 条刷新一次，避免几十万路径频繁重渲染 */
  const dropProgressRef = useRef(0)
  /** 后端上传队列快照：按批聚合，用于展示排队位次与通道占用 */
  const [uploadQueue, setUploadQueue] = useState<UploadQueueSnapshot>({
    groups: [],
    smallSlots: 4,
    smallUsed: 0,
    largeSlots: 2,
    largeUsed: 0,
    queuedFiles: 0,
    runningFiles: 0,
  })
  /** 陌生设备发文件确认弹窗的回调 */
  const fileConfirmResolveRef = useRef<((approved: boolean) => void) | null>(null)
  /** 准备阶段用户点了取消：后端创建完消息后立即撤销，避免取消无效 */
  const batchAbortRef = useRef(new Set<string>())
  /** 用户手动关闭了某批弹窗：传输继续，弹窗不再自动弹回 */
  const batchDismissedRef = useRef(new Set<string>())
  const sessionSeqRef = useRef(0)
  /** 当前会话已发给各设备的文件名：同步写入，不等待 React 状态提交 */
  const sentFileNamesRef = useRef(new Map<string, Set<string>>())

  const nextSessionId = useCallback(
    () => `send-${Date.now().toString(36)}-${(sessionSeqRef.current += 1).toString(36)}`,
    [],
  )

  const fileExistsConfirmResolveRef = useRef<((approved: boolean) => void) | null>(null)

  const requestFileExistsConfirm = useCallback(
    (peerName: string, names: string[]) =>
      new Promise<boolean>((resolve) => {
        fileExistsConfirmResolveRef.current?.(false)
        fileExistsConfirmResolveRef.current = resolve
        setFileExistsConfirm({ peerName, names })
      }),
    [],
  )

  const resolveFileExistsConfirm = useCallback((approved: boolean) => {
    const resolve = fileExistsConfirmResolveRef.current
    fileExistsConfirmResolveRef.current = null
    setFileExistsConfirm(null)
    resolve?.(approved)
  }, [])

  /** 拖入大批量文件时先建"准备中"会话，让模态框立即显示，不等待逐文件扫描 */
  const beginBatchSession = useCallback(
    (peerId: string, total: number) => {
      const sessionId = nextSessionId()
      const peer = peersRef.current.find((item) => item.id === peerId)
      const history = byPeerRef.current[peerId] ?? []
      batchAbortRef.current.delete(sessionId)
      batchDismissedRef.current.delete(sessionId)
      dropProgressRef.current = 0
      setBatchSessions((prev) => [
        ...prev,
        {
          sessionId,
          peerId,
          peerName:
            peer?.nickname ??
            history[history.length - 1]?.peerName ??
            t('status.unknownDevice'),
          batchId: null,
          preparing: true,
          total,
          totalBytes: 0,
        },
      ])
      return sessionId
    },
    [nextSessionId, peersRef, byPeerRef],
  )

  /** 预建会话的文件数/字节数在元信息扫描完成后修正（去重、失效都会改变实际数量） */
  const updateBatchSession = useCallback(
    (
      sessionId: string,
      total: number,
      totalBytes: number,
      prepared?: number,
      preparedBytes?: number,
    ) => {
      setBatchSessions((prev) =>
        prev.map((item) =>
          item.sessionId === sessionId && item.preparing
            ? {
                ...item,
                total,
                totalBytes,
                prepared: Math.max(item.prepared ?? 0, prepared ?? 0),
                preparedBytes: Math.max(item.preparedBytes ?? 0, preparedBytes ?? 0),
              }
            : item,
        ),
      )
    },
    [],
  )

  /** 展开结果分片拉取进度：阶段进度只增不减，避免不同阶段重置回 0 */
  const handleDropProgress = useCallback((processed: number, total: number) => {
    if (processed < dropProgressRef.current + 5000 && processed < total) return
    dropProgressRef.current = processed
    setBatchSessions((prev) =>
      prev.map((item) =>
        item.preparing
          ? {
              ...item,
              total: total > 0 && total > (item.total ?? 0) ? total : item.total,
              prepared: Math.max(item.prepared ?? 0, processed),
            }
          : item,
      ),
    )
  }, [])

  /** 后端 stat / 建消息阶段进度 */
  const handleUploadPrepare = useCallback((event: UploadPrepareEvent) => {
    setBatchSessions((prev) =>
      prev.map((item) =>
        item.preparing && item.peerId === event.peerId
          ? {
              ...item,
              total: event.total > 0 ? event.total : item.total,
              totalBytes: event.bytes > 0 ? event.bytes : item.totalBytes,
              prepared: Math.max(item.prepared ?? 0, event.processed),
              preparedBytes: Math.max(item.preparedBytes ?? 0, event.bytes),
            }
          : item,
      ),
    )
  }, [])

  /** 拖入后未真正发送（全部去重/失效，或切换会话）：收掉预建会话 */
  const dropBatchSession = useCallback((sessionId: string) => {
    batchAbortRef.current.delete(sessionId)
    batchDismissedRef.current.delete(sessionId)
    setBatchSessions((prev) => prev.filter((item) => item.sessionId !== sessionId))
  }, [])

  useEffect(() => {
    let alive = true
    void api.getUploadQueue().then((snapshot) => {
      if (alive) setUploadQueue(snapshot)
    }).catch(() => {})
    let stop: (() => void) | undefined
    void listenShared<UploadQueueSnapshot>('upload-queue', ({ payload }) => {
      if (alive) setUploadQueue(payload)
    }).then((unlisten) => {
      stop = unlisten
    })
    return () => {
      alive = false
      stop?.()
    }
  }, [])

  const requestFileSendConfirm = useCallback(
    (peerId: string, peerName: string, paths: string[]) =>
      new Promise<boolean>((resolve) => {
        fileConfirmResolveRef.current?.(false)
        fileConfirmResolveRef.current = resolve
        setFileSendConfirm({ peerId, peerName, paths })
      }),
    [],
  )

  const resolveFileSendConfirm = useCallback(
    async (approved: boolean, trust: boolean) => {
      const pending = fileSendConfirm
      const resolve = fileConfirmResolveRef.current
      fileConfirmResolveRef.current = null
      setFileSendConfirm(null)
      if (approved && trust && pending) {
        try {
          const list = await api.setTrustLevel(pending.peerId, pending.peerName, 1)
          trustedRef.current = list
          setTrustedPeers(list)
        } catch (err) {
          showToast(String(err))
        }
      }
      resolve?.(approved)
    },
    [fileSendConfirm, showToast, setTrustedPeers, trustedRef],
  )

  const sendFilesTo = useCallback(
    async (peerId: string, paths: string[], options?: SendFilesOptions) => {
      if (paths.length === 0) return false
      if (isShadowPeer(peerId)) {
        if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
        const name = shadowName(peerId)
        const metas = await api.inspectFiles(paths)
        const valid = metas.filter((item) => item.exists)
        if (valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) return false
        const batchId = `shadow-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
        for (const item of valid) {
          appendShadowMessage(
            shadowMessage(peerId, name, {
              kind: 'file',
              fileName: item.name,
              fileSize: item.size,
              filePath: item.path,
              batchId,
            }),
          )
        }
        return true
      }
      if (trustLevelOf(peerId) === 0) {
        const peer = peersRef.current.find((item) => item.id === peerId)
        const history = byPeerRef.current[peerId] ?? []
        const peerName =
          peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
        const approved = await requestFileSendConfirm(peerId, peerName, paths)
        if (!approved) {
          if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
          return false
        }
      }
      try {
        const existingSessionId = options?.existingSessionId
        // 待发送区已扫描过元信息：直接复用，发送前不再全量 inspect；size 为空表示加入时文件已失效
        const known = options?.knownFiles
        const reuseKnown = Boolean(known && known.length > 0)
        let validMetas: { path: string; size: number }[]
        if (reuseKnown) {
          const sizeByPath = new Map(
            (known ?? [])
              .filter((file) => file.size !== undefined)
              .map((file) => [file.path, file.size as number]),
          )
          validMetas = paths
            .filter((path) => sizeByPath.has(path))
            .map((path) => ({ path, size: sizeByPath.get(path) as number }))
        } else {
          // 直接发送路径同样分片 inspect，避免几十万路径一次 IPC 阻塞界面
          const metas = await inspectFilesChunked(paths, undefined, (processed, bytes, total) => {
            if (existingSessionId) {
              updateBatchSession(existingSessionId, total, bytes, processed, bytes)
            }
          })
          validMetas = metas
            .filter((item) => item.exists)
            .map((item) => ({ path: item.path, size: item.size }))
        }
        const valid = validMetas.map((item) => item.path)
        // 复用待发送区结果时，已被删除的文件由后端过滤，等发送后再统一提示
        if (!reuseKnown && valid.length < paths.length) showToast(t('status.fileInvalid'))
        if (valid.length === 0) {
          if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
          if (reuseKnown) showToast(t('status.fileInvalid'))
          return false
        }
        // 检测接收方设备目录是否已有同名文件，有则先确认是否继续
        const history = byPeerRef.current[peerId] ?? []
        const fileNames = valid.map((path) => path.split(/[\\/]/).pop() || path)
        // 本地同步记录 + 聊天历史：后端旧版本、检测失败或结果不完整时仍能识别重复文件
        const sentNames = new Set(sentFileNamesRef.current.get(peerId) ?? [])
        for (const item of history) {
          if (item.direction === 'out' && item.kind === 'file' && item.fileName) {
            sentNames.add(item.fileName)
          }
        }
        sentFileNamesRef.current.set(peerId, sentNames)
        let existingNames: string[] = []
        // 超大批量的同名检测会反复扫描接收目录，超过上限时只依赖本地历史记录
        if (fileNames.length <= 5000) {
          try {
            existingNames = await checkFilesExistChunked(peerId, fileNames)
          } catch {
            // 检测失败不阻断发送
          }
        }
        const historyNames = fileNames.filter((name) => sentNames.has(name))
        if (historyNames.length > 0) {
          existingNames = Array.from(new Set([...existingNames, ...historyNames]))
        }
        if (existingNames.length > 0) {
          const peer = peersRef.current.find((item) => item.id === peerId)
          const peerName =
            peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
          const approved = await requestFileExistsConfirm(peerName, existingNames)
          if (!approved) {
            if (options?.existingSessionId) dropBatchSession(options.existingSessionId)
            return false
          }
        }
        // 有效路径对应的相对路径（拖入文件夹时保留目录结构）
        const relByPath = new Map(
          paths.map((path, index) => [path, options?.relPaths?.[index] ?? null]),
        )
        const relPaths = valid.map((path) => relByPath.get(path) ?? null)
        // 批量上传：拖入超过 50 时会话已在拖入瞬间预建，这里直接复用；否则此时才建
        const batch = valid.length > BATCH_SEND_DIALOG_THRESHOLD
        if (existingSessionId && batchAbortRef.current.has(existingSessionId)) {
          // 准备阶段用户已点取消
          dropBatchSession(existingSessionId)
          return false
        }
        if (existingSessionId && !batch) {
          // 预建后去重/失效导致数量掉到批量阈值以下
          dropBatchSession(existingSessionId)
        }
        const sessionId = batch ? existingSessionId ?? nextSessionId() : null
        if (batch && sessionId && !existingSessionId) {
          const peer = peersRef.current.find((item) => item.id === peerId)
          const history = byPeerRef.current[peerId] ?? []
          batchAbortRef.current.delete(sessionId)
          batchDismissedRef.current.delete(sessionId)
          setBatchSessions((prev) => [
            ...prev,
            {
              sessionId,
              peerId,
              peerName:
                peer?.nickname ??
                history[history.length - 1]?.peerName ??
                t('status.unknownDevice'),
              batchId: null,
              preparing: true,
              total: valid.length,
              totalBytes: validMetas.reduce((sum, item) => sum + item.size, 0),
            },
          ])
        }
        const result = await api.sendFiles(peerId, valid, relPaths)
        // 加入待发送区后文件被删除：后端已过滤掉失效文件，数量不一致时提示
        if (reuseKnown && result.total < paths.length) showToast(t('status.fileInvalid'))
        // 准备阶段点了取消：消息已创建，直接撤销本批次，不再进入传输
        if (batch && sessionId && batchAbortRef.current.has(sessionId)) {
          batchAbortRef.current.delete(sessionId)
          setBatchSessions((prev) => prev.filter((item) => item.sessionId !== sessionId))
          // 有批次号时走整批取消：接收端同步移除该批次的接收卡片；
          // 单个批量 invoke 替代逐条 cancel_receive（上万文件时是上万次 IPC）
          if (result.batchId) {
            // 事件可能已经把卡片带进聊天：等后端确认取消成功后再移除，失败则保留卡片
            try {
              await api.cancelSendBatch(result.batchId, peerId)
              dismissBatch(result.batchId, peerId)
            } catch {
              // 后端取消失败：保留卡片，让用户重试
            }
          } else {
            await api
              .cancelSends(
                result.preview.map((message) => message.id),
                peerId,
              )
              .catch(() => {})
          }
          return false
        }
        if (result.total > 0) {
          const sent = sentFileNamesRef.current.get(peerId) ?? new Set<string>()
          for (const name of fileNames) sent.add(name)
          sentFileNamesRef.current.set(peerId, sent)
        }
        // 返回的是创建时快照（状态固定为 sending）；小文件可能在 invoke 返回前就已传完，
        // 用快照合并时不能把本地 done/failed 覆盖回 sending。
        upsertSnapshots(result.preview)
        // 每批独立更新：另一个批次正在展示时不会被覆盖
        if (batch && sessionId) {
          if (result.total === 0 || result.preview.length === 0) {
            setBatchSessions((prev) => prev.filter((item) => item.sessionId !== sessionId))
          } else {
            setBatchSessions((prev) =>
              prev.map((item) =>
                item.sessionId === sessionId
                  ? {
                      ...item,
                      batchId: result.batchId,
                      preparing: false,
                      total: result.total,
                      totalBytes: result.totalBytes,
                      prepared: result.total,
                      preparedBytes: result.totalBytes,
                    }
                  : item,
              ),
            )
          }
        }
        // 对方离线时后端直接排队（状态 pending），上线后自动上传
        if (result.total > 0 && result.queued) {
          showToast(t('status.peerOfflineQueued'))
        }
        return result.total > 0
      } catch (err) {
        // 准备阶段就失败时把对应会话收掉，别停在 0% 上
        setBatchSessions((prev) => prev.filter((item) => !item.preparing))
        showToast(String(err))
        return false
      }
    },
    [
      requestFileSendConfirm,
      showToast,
      trustLevelOf,
      upsertSnapshot,
      upsertSnapshots,
      shadowName,
      appendShadowMessage,
      peersRef,
      byPeerRef,
      nextSessionId,
      dropBatchSession,
      requestFileExistsConfirm,
    ],
  )

  /** 收起某一批的弹窗：只影响显示，传输继续 */
  const closeBatchSend = useCallback((sessionId?: string) => {
    setBatchSessions((prev) => {
      const target = sessionId ?? prev.find((item) => !item.dismissed)?.sessionId
      if (!target) return prev
      batchDismissedRef.current.add(target)
      return prev.map((item) =>
        item.sessionId === target ? { ...item, dismissed: true } : item,
      )
    })
  }, [])

  /** 发送方点击聊天里的批次卡片：按批次号重新打开对应批次的进度 */
  const openBatchProgress = useCallback(
    (peerId: string, batchId: string, total: number) => {
      const history = byPeerRef.current[peerId] ?? []
      const peer = peersRef.current.find((item) => item.id === peerId)
      const peerName =
        peer?.nickname ?? history[history.length - 1]?.peerName ?? t('status.unknownDevice')
      const sessionId = nextSessionId()
      batchDismissedRef.current.delete(sessionId)
      setBatchSessions((prev) => {
        const existing = prev.find((item) => item.batchId === batchId)
        if (existing) {
          return prev.map((item) =>
            item.sessionId === existing.sessionId ? { ...item, dismissed: false } : item,
          )
        }
        return [
          ...prev,
          { sessionId, peerId, peerName, batchId, total, dismissed: false },
        ]
      })
    },
    [byPeerRef, peersRef, nextSessionId],
  )

  /** 取消指定批次：排队项由后端队列立即摘除，在途项中断后释放槽位 */
  const cancelBatchSend = useCallback(
    async (sessionId?: string) => {
      const current = batchSessions.find(
        (item) => item.sessionId === sessionId || (!sessionId && !item.dismissed),
      )
      if (!current) return
      if (current.preparing && current.sessionId) {
        batchAbortRef.current.add(current.sessionId)
      }
      if (current.batchId) {
        // 等后端确认取消成功后再移除会话与卡片；失败则保留现场
        try {
          await api.cancelSendBatch(current.batchId, current.peerId)
          setBatchSessions((prev) => prev.filter((item) => item.sessionId !== current.sessionId))
          dismissBatch(current.batchId, current.peerId)
        } catch {
          // 后端取消失败：传输弹窗与卡片都保留
        }
      } else {
        setBatchSessions((prev) => prev.filter((item) => item.sessionId !== current.sessionId))
      }
    },
    [batchSessions, dismissBatch],
  )

  const sendText = useCallback(
    async (text: string, rich = false) => {
      const peerId = activeRef.current
      if (!peerId) return
      if (isShadowPeer(peerId)) {
        appendShadowMessage(
          shadowMessage(peerId, shadowName(peerId), { kind: 'text', text, rich }),
        )
        return
      }
      try {
        const message = await api.sendText(peerId, text, rich)
        upsertMessage(message)
        if (message.status === 'pending') showToast(t('status.peerOfflineQueued'))
        else if (message.kind === 'file') showToast(t('status.longTextSentAsFile'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage, appendShadowMessage, shadowName, activeRef],
  )

  const sendMessagesTo = useCallback(
    async (peerId: string, messages: ChatMessage[]) => {
      if (!messages.length) return
      if (isShadowPeer(peerId)) {
        const name = shadowName(peerId)
        for (const message of messages) {
          if (message.kind === 'text') {
            appendShadowMessage(
              shadowMessage(peerId, name, {
                kind: 'text',
                text: message.text ?? '',
                rich: message.rich,
              }),
            )
          }
        }
        const paths = messages
          .filter((message) => message.kind !== 'text' && message.filePath)
          .map((message) => message.filePath as string)
        if (paths.length) await sendFilesTo(peerId, paths)
        return
      }
      try {
        let didSend = false
        // 按原始顺序发送：文本逐条落库，连续文件聚成一批（保留宫格与批次语义）。
        // 每段都 await 完成后再处理下一段，保证后段 seq 一定大于前段，顺序与选中顺序一致。
        let pendingPaths: string[] = []
        const flushFiles = async () => {
          if (pendingPaths.length && (await sendFilesTo(peerId, pendingPaths))) didSend = true
          pendingPaths = []
        }
        for (const message of messages) {
          if (message.kind === 'text') {
            await flushFiles()
            const sent = await api.sendText(peerId, message.text ?? '', Boolean(message.rich))
            upsertMessage(sent)
            didSend = true
          } else if (message.filePath) {
            pendingPaths.push(message.filePath)
          }
        }
        await flushFiles()
        if (didSend) showToast(t('status.sent'))
      } catch (err) {
        showToast(String(err))
      }
    },
    [sendFilesTo, showToast, upsertMessage, appendShadowMessage, shadowName],
  )

  const retrySend = useCallback(
    async (id: string) => {
      try {
        upsertMessage(await api.retrySend(id))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage],
  )

  const retryReceive = useCallback(
    async (id: string) => {
      try {
        upsertMessage(await api.retryReceive(id))
      } catch (err) {
        showToast(String(err))
      }
    },
    [showToast, upsertMessage],
  )

  const pickFiles = useCallback(async () => {
    const peerId = activeRef.current
    if (!peerId) return
    try {
      const selected = await open({
        multiple: true,
        title: t('status.pickFilesTitle'),
      })
      if (!selected) return
      const paths = Array.isArray(selected) ? selected : [selected]
      if (paths.length > 0) await sendFilesTo(peerId, paths)
    } catch (err) {
      showToast(String(err))
    }
  }, [activeRef, sendFilesTo, showToast])

  return {
    fileSendConfirm,
    resolveFileSendConfirm,
    fileExistsConfirm,
    resolveFileExistsConfirm,
    batchSessions,
    uploadQueue,
    beginBatchSession,
    updateBatchSession,
    handleDropProgress,
    handleUploadPrepare,
    dropBatchSession,
    cancelBatchSend,
    closeBatchSend,
    openBatchProgress,
    sendFilesTo,
    sendText,
    sendMessagesTo,
    retrySend,
    retryReceive,
    pickFiles,
  }
}

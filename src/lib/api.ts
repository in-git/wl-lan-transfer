import { invoke } from '@tauri-apps/api/core'
import type { ChatMessage, ConfigOut, Peer, SelfInfo } from '../types'

export const api = {
  getConfig: () => invoke<ConfigOut>('get_config'),
  startApp: (nickname: string) => invoke<SelfInfo>('start_app', { nickname }),
  getSelf: () => invoke<SelfInfo>('get_self'),
  getPeers: () => invoke<Peer[]>('get_peers'),
  getHistory: () => invoke<ChatMessage[]>('get_history'),
  sendText: (peerId: string, text: string) =>
    invoke<ChatMessage>('send_text', { peerId, text }),
  sendFiles: (peerId: string, paths: string[]) =>
    invoke<ChatMessage[]>('send_files', { peerId, paths }),
  revealInFolder: (path: string) => invoke<void>('reveal_in_folder', { path }),
  openPath: (path: string) => invoke<void>('open_path', { path }),
}

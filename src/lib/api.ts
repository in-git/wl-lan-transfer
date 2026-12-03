import { invoke } from '@tauri-apps/api/core'
import type { ChatMessage, ConfigOut, LinkPreview, Peer, SelfInfo } from '../types'

const isAndroid = /Android/i.test(navigator.userAgent)

export const api = {
  getConfig: () => invoke<ConfigOut>('get_config'),
  startApp: (nickname: string, downloadDir?: string) =>
    invoke<SelfInfo>('start_app', { nickname, downloadDir }),
  setDownloadDir: (path: string) => invoke<SelfInfo>('set_download_dir', { path }),
  setNickname: (nickname: string) => invoke<SelfInfo>('set_nickname', { nickname }),
  deleteMessage: (id: string, peerId: string, recall: boolean) =>
    invoke<void>('delete_message', { id, peerId, recall }),
  fetchLinkPreview: (url: string) => invoke<LinkPreview>('fetch_link_preview', { url }),
  openUrl: (url: string) =>
    isAndroid
      ? Promise.resolve(window.open(url, '_blank', 'noopener,noreferrer'))
      : invoke<void>('open_url', { url }),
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

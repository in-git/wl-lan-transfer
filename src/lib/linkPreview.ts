import { api } from './api'
import type { LinkPreview } from '../types'

const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi
const cache = new Map<string, Promise<LinkPreview | null>>()

export interface TextPart {
  text: string
  url?: string
}

function trimUrl(raw: string): string {
  return raw.replace(/[.,;:!?，。！？、)\]】》）"']+$/u, '')
}

export function firstUrl(text: string): string | null {
  const match = text.match(URL_PATTERN)
  return match ? trimUrl(match[0]) : null
}

export function parseLinkText(text: string): TextPart[] {
  const parts: TextPart[] = []
  let cursor = 0
  for (const match of text.matchAll(URL_PATTERN)) {
    const index = match.index ?? 0
    if (index > cursor) parts.push({ text: text.slice(cursor, index) })
    const url = trimUrl(match[0])
    parts.push({ text: url, url })
    if (url.length < match[0].length) parts.push({ text: match[0].slice(url.length) })
    cursor = index + match[0].length
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) })
  return parts
}

export function getLinkPreview(url: string): Promise<LinkPreview | null> {
  let pending = cache.get(url)
  if (!pending) {
    pending = api.fetchLinkPreview(url).catch(() => null)
    cache.set(url, pending)
  }
  return pending
}

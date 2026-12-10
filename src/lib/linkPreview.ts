const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi

export interface TextPart {
  text: string
  url?: string
}

function trimUrl(raw: string): string {
  return raw.replace(/[.,;:!?，。！？、)\]】》）"']+$/u, '')
}

export function isVideoLinkUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return (
      host === 'b23.tv' ||
      host === 'bilibili.com' ||
      host.endsWith('.bilibili.com') ||
      host === 'douyin.com' ||
      host.endsWith('.douyin.com') ||
      host.endsWith('iesdouyin.com')
    )
  } catch {
    return false
  }
}

export function findVideoLinkUrl(text: string): string | null {
  return parseLinkText(text).find((part) => part.url && isVideoLinkUrl(part.url))?.url ?? null
}

export function formatVideoDuration(seconds?: number | null): string {
  if (!seconds || seconds <= 0) return ''
  const total = Math.round(seconds)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const mm = String(m).padStart(2, '0')
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`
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

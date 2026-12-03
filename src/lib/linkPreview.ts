const URL_PATTERN = /https?:\/\/[^\s<>"'`]+/gi

export interface TextPart {
  text: string
  url?: string
}

function trimUrl(raw: string): string {
  return raw.replace(/[.,;:!?，。！？、)\]】》）"']+$/u, '')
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

export function deviceCode(id: string): string {
  const raw = id.replace(/-/g, '').toUpperCase()
  const code = (raw.length >= 8 ? raw.slice(0, 8) : raw.padEnd(8, '0')).slice(0, 8)
  return `${code.slice(0, 4)}-${code.slice(4, 8)}`
}

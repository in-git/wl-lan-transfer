const STORAGE_KEY = 'lanlink.deviceAliases'

/** 读取本机保存的设备别名，仅影响显示，不改动设备真实昵称 */
export function loadDeviceAliases(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return {}
    const result: Record<string, string> = {}
    Object.entries(parsed).forEach(([id, value]) => {
      if (typeof value === 'string' && value.trim()) result[id] = value.trim()
    })
    return result
  } catch {
    return {}
  }
}

export function saveDeviceAliases(aliases: Record<string, string>) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(aliases))
}

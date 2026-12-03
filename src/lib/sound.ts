let audio: AudioContext | null = null

const SOUND_KEY = 'lanlink.sound'

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off'
  } catch {
    return true
  }
}

export function setSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SOUND_KEY, enabled ? 'on' : 'off')
  } catch {
    // 存储不可用时仅影响本次会话
  }
}

export function playIncomingSound(): void {
  if (!isSoundEnabled()) return
  try {
    if (!audio) audio = new AudioContext()
    if (audio.state === 'suspended') void audio.resume()
    const ctx = audio
    const start = ctx.currentTime
    ;[880, 1174.66].forEach((frequency, index) => {
      const at = start + index * 0.12
      const oscillator = ctx.createOscillator()
      const gain = ctx.createGain()
      oscillator.type = 'sine'
      oscillator.frequency.value = frequency
      gain.gain.setValueAtTime(0.0001, at)
      gain.gain.exponentialRampToValueAtTime(0.12, at + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.24)
      oscillator.connect(gain)
      gain.connect(ctx.destination)
      oscillator.start(at)
      oscillator.stop(at + 0.26)
    })
  } catch {
    // 音频不可用时保持静默
  }
}

import { useEffect, useRef, useState } from 'react'
import { IconLogo } from './Icons'

interface NicknameScreenProps {
  initialNickname: string
  busy: boolean
  onSubmit: (nickname: string) => void
}

export default function NicknameScreen({ initialNickname, busy, onSubmit }: NicknameScreenProps) {
  const [nickname, setNickname] = useState(initialNickname)
  const edited = useRef(false)

  useEffect(() => {
    if (!edited.current) setNickname(initialNickname)
  }, [initialNickname])

  const submit = () => {
    const value = nickname.trim()
    if (!value || busy) return
    onSubmit(value)
  }

  return (
    <div className="nickname-screen">
      <div className="nickname-orb orb-a" />
      <div className="nickname-orb orb-b" />
      <form
        className="nickname-card"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <div className="nickname-logo">
          <IconLogo size={60} />
        </div>
        <h1>文龙局域网传输</h1>
        <p className="nickname-sub">局域网文件快传 · 无需登录</p>

        <label className="field-label" htmlFor="nickname">
          你的昵称
        </label>
        <input
          id="nickname"
          className="nickname-input"
          autoFocus
          maxLength={16}
          value={nickname}
          placeholder="请输入昵称，例如：小吴"
          onChange={(event) => {
            edited.current = true
            setNickname(event.target.value)
          }}
        />
        <button className="primary-btn" type="submit" disabled={!nickname.trim() || busy}>
          {busy ? '正在启动…' : '进入文龙局域网传输'}
        </button>
        <p className="nickname-hint">同一局域网内的设备会自动出现在列表中</p>
      </form>
    </div>
  )
}

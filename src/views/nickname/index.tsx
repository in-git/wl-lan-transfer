import { useEffect, useRef, useState } from 'react'
import { open as pickDirectory } from '@tauri-apps/plugin-dialog'
import { Shuffle } from 'lucide-react'
import { IconFolder, IconLogo } from '../../components/Icons'
import { Button } from '../../components/ui/button'
import { Input } from '../../components/ui/input'
import { Card } from '../../components/ui/card'
import { randomNickname } from '../../lib/randomNickname'

interface NicknameViewProps {
  initialNickname: string
  initialDownloadDir: string
  busy: boolean
  configReady: boolean
  onSubmit: (nickname: string, downloadDir: string) => void
}

export default function NicknameView({
  initialNickname,
  initialDownloadDir,
  busy,
  configReady,
  onSubmit,
}: NicknameViewProps) {
  const [nickname, setNickname] = useState(() =>
    initialNickname.trim() ? initialNickname : randomNickname(),
  )
  const [downloadDir, setDownloadDir] = useState(initialDownloadDir)
  const edited = useRef(false)

  useEffect(() => {
    if (!edited.current && initialNickname.trim()) setNickname(initialNickname)
  }, [initialNickname])

  const rerollNickname = () => {
    edited.current = true
    setNickname((current) => randomNickname(current))
  }

  useEffect(() => {
    setDownloadDir(initialDownloadDir)
  }, [initialDownloadDir])

  const chooseFolder = async () => {
    try {
      const selected = await pickDirectory({
        directory: true,
        multiple: false,
        title: '选择文件存放目录',
      })
      if (typeof selected === 'string') setDownloadDir(selected)
    } catch {
      // 用户取消选择时保持原值
    }
  }

  const submit = () => {
    const name = nickname.trim()
    const dir = downloadDir.trim()
    if (!name || !dir || busy) return
    onSubmit(name, dir)
  }

  return (
    <div className="nickname-screen">
      <div className="nickname-orb orb-a" />
      <div className="nickname-orb orb-b" />
      <Card className="nickname-card">
        <div className="nickname-logo">
          <IconLogo size={60} />
        </div>
        <h1>文龙局域网传输</h1>
        <p className="nickname-sub">
          {configReady ? '首次使用，请完成以下设置' : '正在读取本机配置…'}
        </p>

        <form
          className="nickname-form"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <label className="field-label" htmlFor="nickname">
            昵称
          </label>
          <div className="nickname-input-wrap">
            <Input
              id="nickname"
              autoFocus
              maxLength={16}
              value={nickname}
              placeholder="例如：小吴"
              className="with-action"
              onChange={(event) => {
                edited.current = true
                setNickname(event.target.value)
              }}
            />
            <button
              type="button"
              className="nickname-random-btn"
              title="换一个网名"
              aria-label="换一个网名"
              onClick={rerollNickname}
            >
              <Shuffle size={15} />
            </button>
          </div>

          <label className="field-label" htmlFor="download-dir">
            文件存放目录
          </label>
          <div className="setup-dir-row">
            <Input
              id="download-dir"
              value={downloadDir}
              placeholder="选择接收文件的文件夹"
              onChange={(event) => setDownloadDir(event.target.value)}
            />
            <Button variant="outline" size="icon" title="选择文件夹" onClick={() => void chooseFolder()}>
              <IconFolder size={17} />
            </Button>
          </div>
          <Button className="primary-btn" type="submit" disabled={!nickname.trim() || !downloadDir.trim() || busy}>
            {busy ? '正在启动…' : '登入'}
          </Button>
        </form>
      </Card>
    </div>
  )
}

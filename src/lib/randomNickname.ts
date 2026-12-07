const ADJECTIVES = [
  '安静的', '快乐的', '勇敢的', '温柔的', '调皮的', '闪亮的',
  '悠闲的', '神秘的', '元气的', '软萌的', '机灵的', '沉稳的',
  '自由的', '浪漫的', '酷酷的', '发光的',
]

const NOUNS = [
  '小鲸鱼', '小柴犬', '小狐狸', '小熊猫', '小云朵', '小月亮',
  '小星星', '小海豚', '小柠檬', '小柿子', '小土豆', '小汤圆',
  '小兔子', '小恐龙', '小蘑菇', '小冒险家',
]

const EN_ADJECTIVES = ['Quiet', 'Happy', 'Brave', 'Gentle', 'Clever', 'Sunny', 'Calm', 'Lucky']
const EN_NOUNS = ['Whale', 'Fox', 'Panda', 'Cloud', 'Moon', 'Star', 'Dolphin', 'Bunny']

function pick(list: string[]): string {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const values = new Uint32Array(1)
    crypto.getRandomValues(values)
    return list[values[0] % list.length]!
  }
  return list[Math.floor(Math.random() * list.length)]!
}

import { getLang } from '../i18n'

/** 生成随机网名，长度远小于昵称上限 16 字。 */
export function randomNickname(exclude?: string): string {
  const english = getLang() === 'en-US'
  const adjectives = english ? EN_ADJECTIVES : ADJECTIVES
  const nouns = english ? EN_NOUNS : NOUNS
  const separator = english ? ' ' : ''
  const current = exclude?.trim()
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const name = `${pick(adjectives)}${separator}${pick(nouns)}`
    if (name !== current) return name
  }
  const first = `${adjectives[0]}${separator}${nouns[0]}`
  const second = `${adjectives[0]}${separator}${nouns[1]}`
  return current === first ? second : first
}

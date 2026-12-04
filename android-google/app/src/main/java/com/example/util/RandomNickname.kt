package com.example.util

import java.security.SecureRandom

private val ADJECTIVES = listOf(
    "安静的", "快乐的", "勇敢的", "温柔的", "调皮的", "闪亮的",
    "悠闲的", "神秘的", "元气的", "软萌的", "机灵的", "沉稳的",
    "自由的", "浪漫的", "酷酷的", "发光的",
)

private val NOUNS = listOf(
    "小鲸鱼", "小柴犬", "小狐狸", "小熊猫", "小云朵", "小月亮",
    "小星星", "小海豚", "小柠檬", "小柿子", "小土豆", "小汤圆",
    "小兔子", "小恐龙", "小蘑菇", "小冒险家",
)

private val random = SecureRandom()

/** 生成「快乐的_小鲸鱼」这类随机昵称，与桌面端词库保持一致。 */
fun randomNickname(exclude: String? = null): String {
    val current = exclude?.trim()
    repeat(8) {
        val name = ADJECTIVES[random.nextInt(ADJECTIVES.size)] +
            NOUNS[random.nextInt(NOUNS.size)]
        if (name != current) return name
    }
    val fallback = ADJECTIVES[0] + NOUNS[0]
    return if (current == fallback) ADJECTIVES[0] + NOUNS[1] else fallback
}

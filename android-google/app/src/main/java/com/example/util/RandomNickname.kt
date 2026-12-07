package com.example.util

import com.example.AppStrings
import com.example.R
import java.security.SecureRandom

private val random = SecureRandom()

private fun adjectives(): List<String> =
    AppStrings.getStringArray(R.array.nickname_adjectives).toList()

private fun nouns(): List<String> =
    AppStrings.getStringArray(R.array.nickname_nouns).toList()

/** 生成「快乐的_小鲸鱼」这类随机昵称，与桌面端词库保持一致。 */
fun randomNickname(exclude: String? = null): String {
    val current = exclude?.trim()
    val adjectives = adjectives()
    val nouns = nouns()
    val separator = AppStrings.get(R.string.nickname_separator)

    fun build(adjectiveIndex: Int, nounIndex: Int): String =
        adjectives[adjectiveIndex] + separator + nouns[nounIndex]

    repeat(8) {
        val name = build(random.nextInt(adjectives.size), random.nextInt(nouns.size))
        if (name != current) return name
    }
    val fallback = build(0, 0)
    return if (current == fallback) build(0, 1) else fallback
}

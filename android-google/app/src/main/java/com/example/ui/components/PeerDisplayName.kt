package com.example.ui.components

import com.example.data.local.PeerEntity

/**
 * 设备显示名统一解析：别名 > 昵称 > 兜底文案。
 * 所有展示设备名称的界面都必须走这里，避免出现「首页显示别名、其它界面显示原始昵称」的不一致。
 */
fun PeerEntity.resolvedDisplayName(
    aliases: Map<String, String>,
    fallback: String,
): String = aliases[deviceCode]?.takeIf { it.isNotBlank() }
    ?: nickname.takeIf { it.isNotBlank() }
    ?: fallback

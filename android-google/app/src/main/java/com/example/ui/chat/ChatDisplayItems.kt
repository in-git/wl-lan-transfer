package com.example.ui.chat

import com.example.data.local.MessageEntity
import com.example.data.model.MessageDirection
import com.example.data.model.MessageType
import com.example.util.FileHelper

internal sealed interface ChatDisplayItem {
    val key: String
    val timestamp: Long
    val lastTimestamp: Long

    data class Single(val message: MessageEntity) : ChatDisplayItem {
        override val key: String get() = message.messageId
        override val timestamp: Long get() = message.timestamp
        override val lastTimestamp: Long get() = message.timestamp
    }

    data class Files(val messages: List<MessageEntity>) : ChatDisplayItem {
        override val key: String get() = "files_${messages.first().messageId}"
        override val timestamp: Long get() = messages.first().timestamp
        override val lastTimestamp: Long get() = messages.last().timestamp
    }

    data class Images(val messages: List<MessageEntity>) : ChatDisplayItem {
        override val key: String get() = "images_${messages.first().messageId}"
        override val timestamp: Long get() = messages.first().timestamp
        override val lastTimestamp: Long get() = messages.last().timestamp
    }
}

private fun isImageItem(message: MessageEntity): Boolean =
    !isRichHtmlBubbleMessage(message) &&
        (message.messageType == MessageType.IMAGE.name ||
            FileHelper.isImageMimeOrExt(message.mimeType, message.fileName))

internal fun isChatImageMessage(message: MessageEntity): Boolean = isImageItem(message)

internal fun buildChatDisplayItems(messages: List<MessageEntity>): List<ChatDisplayItem> {
    val items = ArrayList<ChatDisplayItem>()
    var index = 0
    while (index < messages.size) {
        val message = messages[index]
        // 同一批次且方向相同的连续消息优先聚合，与 PC 端批次卡片语义对齐
        if (message.batchId.isNotBlank()) {
            var end = index
            while (end + 1 < messages.size) {
                val next = messages[end + 1]
                if (next.batchId != message.batchId || next.direction != message.direction) break
                end++
            }
            if (end > index) {
                val grouped = messages.subList(index, end + 1).toList()
                items.add(
                    if (grouped.all { isImageItem(it) }) {
                        ChatDisplayItem.Images(grouped)
                    } else {
                        ChatDisplayItem.Files(grouped)
                    },
                )
                index = end + 1
                continue
            }
        }
        if (isImageItem(message)) {
            var end = index
            while (end + 1 < messages.size) {
                val next = messages[end + 1]
                if (next.direction != message.direction || !isImageItem(next)) break
                end++
            }
            if (end > index) {
                items.add(ChatDisplayItem.Images(messages.subList(index, end + 1).toList()))
                index = end + 1
                continue
            }
        }
        if (message.direction == MessageDirection.INCOMING.name &&
            message.messageType == MessageType.FILE.name &&
            !isRichHtmlBubbleMessage(message)
        ) {
            var end = index
            while (end + 1 < messages.size) {
                val next = messages[end + 1]
                val isNextFile = next.direction == MessageDirection.INCOMING.name &&
                    next.messageType == MessageType.FILE.name &&
                    !isRichHtmlBubbleMessage(next)
                if (!isNextFile) break
                end++
            }
            if (end > index) {
                items.add(ChatDisplayItem.Files(messages.subList(index, end + 1).toList()))
                index = end + 1
                continue
            }
        }
        items.add(ChatDisplayItem.Single(message))
        index++
    }
    return items
}

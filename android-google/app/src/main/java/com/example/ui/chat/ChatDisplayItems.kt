package com.example.ui.chat

import com.example.data.local.MessageEntity
import com.example.data.model.MessageType
import com.example.network.RecallNotice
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

    data class Notice(val notice: RecallNotice) : ChatDisplayItem {
        override val key: String get() = notice.id
        override val timestamp: Long get() = notice.timestamp
        override val lastTimestamp: Long get() = notice.timestamp
    }
}

private fun isImageItem(message: MessageEntity): Boolean =
    !isRichHtmlBubbleMessage(message) &&
        (message.messageType == MessageType.IMAGE.name ||
            FileHelper.isImageMimeOrExt(message.mimeType, message.fileName))

internal fun isChatImageMessage(message: MessageEntity): Boolean = isImageItem(message)

private fun isFileGridItem(message: MessageEntity): Boolean =
    !isRichHtmlBubbleMessage(message) &&
        (message.messageType == MessageType.FILE.name ||
            message.messageType == MessageType.VIDEO.name)

private fun isGridItem(message: MessageEntity): Boolean =
    isImageItem(message) || isFileGridItem(message)

private fun canGroupTogether(current: MessageEntity, next: MessageEntity): Boolean {
    if (current.batchId.isBlank() || current.batchId != next.batchId) return false
    return next.direction == current.direction && isGridItem(next)
}

internal fun buildChatDisplayItems(
    messages: List<MessageEntity>,
    notices: List<RecallNotice> = emptyList(),
): List<ChatDisplayItem> {
    val items = ArrayList<ChatDisplayItem>()
    var index = 0
    while (index < messages.size) {
        val message = messages[index]
        if (isGridItem(message)) {
            var end = index
            while (end + 1 < messages.size && canGroupTogether(messages[end], messages[end + 1])) {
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
        items.add(ChatDisplayItem.Single(message))
        index++
    }
    if (notices.isNotEmpty()) {
        items.addAll(notices.map { ChatDisplayItem.Notice(it) })
        items.sortBy { it.timestamp }
    }
    return items
}

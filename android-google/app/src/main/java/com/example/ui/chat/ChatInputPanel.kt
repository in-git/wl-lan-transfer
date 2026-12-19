package com.example.ui.chat

import top.yukonga.miuix.kmp.theme.MiuixTheme

import com.example.R

import com.example.AppStrings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Backspace
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.Android
import androidx.compose.material.icons.outlined.Cancel
import androidx.compose.material.icons.outlined.DesktopMac
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.Keyboard
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material.icons.outlined.PhotoLibrary
import top.yukonga.miuix.kmp.basic.HorizontalDivider
import top.yukonga.miuix.kmp.basic.Icon
import top.yukonga.miuix.kmp.basic.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonSize
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.components.hig.HigIconButton
import com.example.ui.theme.BorderColor
import com.example.ui.theme.HigShapes
import com.example.ui.theme.ChatInputBarColor
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

private val ChatEmojis = listOf(
    "😀", "😃", "😄", "😁", "😆", "😅", "🤣", "😂",
    "🙂", "🙃", "😉", "😊", "😇", "🥰", "😍", "🤩",
    "😘", "😗", "😚", "😙", "😋", "😛", "😜", "😝",
    "🤗", "🤭", "🤫", "🤔", "😐", "😑", "😶", "😏",
    "😒", "🙄", "😬", "😌", "😔", "😪", "🤤", "😴",
    "😷", "🤒", "🤕", "🤢", "🤮", "🥵", "🥶", "😵",
    "🤯", "🤠", "🥳", "😎", "🤓", "😕", "😟", "🙁",
    "😮", "😯", "😲", "😳", "🥺", "😦", "😧", "😨",
    "😰", "😥", "😢", "😭", "😱", "😖", "😣", "😞",
    "😓", "😩", "😫", "😤", "😡", "😠", "🤬", "😈",
    "👻", "💀", "👍", "👎", "👌", "✌️", "🙏", "👏",
    "💪", "🤝", "❤️", "💔", "🎉", "🔥", "⭐", "✅",
)

@Composable
internal fun ChatTimeHeader(timestamp: Long) {
    val now = Calendar.getInstance()
    val value = Calendar.getInstance().apply { timeInMillis = timestamp }
    val time = SimpleDateFormat("HH:mm", Locale.getDefault()).format(Date(timestamp))
    val text = when {
        now.get(Calendar.YEAR) == value.get(Calendar.YEAR) &&
            now.get(Calendar.DAY_OF_YEAR) == value.get(Calendar.DAY_OF_YEAR) -> time
        (now.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -1) }.let { yesterday ->
            yesterday.get(Calendar.YEAR) == value.get(Calendar.YEAR) &&
                yesterday.get(Calendar.DAY_OF_YEAR) == value.get(Calendar.DAY_OF_YEAR)
        } -> AppStrings.get(R.string.label_yesterday_time, time)
        else -> SimpleDateFormat(AppStrings.get(R.string.date_time_pattern), Locale.getDefault()).format(Date(timestamp))
    }
    Text(
        text = text,
        style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.sp, lineHeight = 16.sp),
        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
        textAlign = TextAlign.Center,
    )
}

/** 对方撤回消息后在聊天流中居中显示的轻提示 */
@Composable
internal fun ChatRecallNotice(text: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = text,
            style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.5.sp, lineHeight = 17.sp),
            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
        )
        Spacer(Modifier.width(4.dp))
        Icon(
            imageVector = Icons.Outlined.Cancel,
            contentDescription = null,
            tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            modifier = Modifier.size(13.dp),
        )
    }
}

/** 系统状态标签：居中显示轻量提示，样式与时间分割接近 */
@Composable
internal fun ChatSystemLabel(text: String) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = text,
            style = MiuixTheme.textStyles.footnote2.copy(fontSize = 12.sp, lineHeight = 16.sp),
            color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .background(MiuixTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f))
                .padding(horizontal = 10.dp, vertical = 3.dp),
        )
    }
}

@Composable
internal fun EmojiPanel(
    onEmoji: (String) -> Unit,
    onDelete: () -> Unit,
) {
    LazyVerticalGrid(
        columns = GridCells.Fixed(8),
        modifier = Modifier
            .fillMaxWidth()
            .height(232.dp)
            .background(MiuixTheme.colorScheme.surface)
            .padding(horizontal = 8.dp, vertical = 8.dp)
            .testTag("emoji_panel"),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        items(ChatEmojis.size) { index ->
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(40.dp)
                    .clip(HigShapes.small)
                    .clickable { onEmoji(ChatEmojis[index]) },
                contentAlignment = Alignment.Center,
            ) {
                Text(text = ChatEmojis[index], fontSize = 24.sp)
            }
        }
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(40.dp)
                    .clip(HigShapes.small)
                    .clickable(onClick = onDelete)
                    .testTag("emoji_delete_button"),
                contentAlignment = Alignment.Center,
            ) {
                Icon(
                    imageVector = Icons.AutoMirrored.Outlined.Backspace,
                    contentDescription = AppStrings.get(R.string.action_delete),
                    tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    modifier = Modifier.size(20.dp),
                )
            }
        }
    }
}

@Composable
internal fun ChatInputBar(
    inputText: String,
    onInputTextChange: (String) -> Unit,
    showEmojiPanel: Boolean,
    onToggleEmoji: () -> Unit,
    canSend: Boolean,
    onSend: () -> Unit,
    onPickAlbum: () -> Unit,
    onTakePhoto: () -> Unit,
    onPickFile: () -> Unit,
    onPickApp: () -> Unit,
    onPickRemote: () -> Unit,
    remoteEnabled: Boolean = true,
    onEmoji: (String) -> Unit,
    onDeleteEmoji: () -> Unit,
    inputFocusRequester: FocusRequester,
    onInputFocused: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(ChatInputBarColor)
            .navigationBarsPadding(),
    ) {
        HorizontalDivider(thickness = 0.5.dp, color = BorderColor)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            HigIconButton(
                icon = if (showEmojiPanel) Icons.Outlined.Keyboard else Icons.Outlined.EmojiEmotions,
                contentDescription = if (showEmojiPanel) {
                    AppStrings.get(R.string.label_keyboard)
                } else {
                    AppStrings.get(R.string.label_emoji)
                },
                onClick = onToggleEmoji,
                tint = if (showEmojiPanel) {
                    MiuixTheme.colorScheme.primary
                } else {
                    MiuixTheme.colorScheme.onSurface
                },
                containerSize = 36.dp,
                iconSize = 22.dp,
                touchTarget = 40.dp,
                modifier = Modifier.testTag("emoji_toggle_button"),
            )
            Spacer(Modifier.width(8.dp))
            BasicTextField(
                value = inputText,
                onValueChange = onInputTextChange,
                textStyle = TextStyle(
                    fontSize = 15.5.sp,
                    lineHeight = 21.sp,
                    color = MiuixTheme.colorScheme.onSurface,
                ),
                cursorBrush = SolidColor(MiuixTheme.colorScheme.primary),
                modifier = Modifier
                    .weight(1f)
                    .focusRequester(inputFocusRequester)
                    .onFocusChanged { if (it.isFocused) onInputFocused() }
                    .heightIn(min = 44.dp, max = 120.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(MiuixTheme.colorScheme.surface)
                    .border(0.5.dp, BorderColor, RoundedCornerShape(12.dp))
                    .padding(horizontal = 14.dp, vertical = 11.dp)
                    .testTag("chat_message_input"),
                decorationBox = { innerTextField ->
                    Box(
                        modifier = Modifier.fillMaxWidth(),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        if (inputText.isEmpty()) {
                            Text(
                                text = AppStrings.get(R.string.hint_message_input),
                                fontSize = 15.5.sp,
                                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                                maxLines = 1,
                            )
                        }
                        innerTextField()
                    }
                },
            )

            Spacer(Modifier.width(8.dp))

            HigButton(
                text = AppStrings.get(R.string.action_send),
                onClick = onSend,
                variant = HigButtonVariant.Primary,
                size = HigButtonSize.Sm,
                enabled = canSend,
                modifier = Modifier.testTag("send_text_button"),
            )
        }

        if (showEmojiPanel) {
            HorizontalDivider(thickness = 0.5.dp, color = BorderColor)
            EmojiPanel(
                onEmoji = onEmoji,
                onDelete = onDeleteEmoji,
            )
        }

        ChatInputToolbar(
            remoteEnabled = remoteEnabled,
            onPickAlbum = onPickAlbum,
            onTakePhoto = onTakePhoto,
            onPickFile = onPickFile,
            onPickApp = onPickApp,
            onPickRemote = onPickRemote,
        )
    }
}

@Composable
private fun ChatInputToolbar(
    remoteEnabled: Boolean,
    onPickAlbum: () -> Unit,
    onTakePhoto: () -> Unit,
    onPickFile: () -> Unit,
    onPickApp: () -> Unit,
    onPickRemote: () -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 18.dp, vertical = 2.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ChatToolbarIcon(
            icon = Icons.Outlined.PhotoLibrary,
            label = AppStrings.get(R.string.label_album),
            testTag = "pick_photos_button",
            onClick = onPickAlbum,
        )
        ChatToolbarIcon(
            icon = Icons.Outlined.PhotoCamera,
            label = AppStrings.get(R.string.label_camera),
            testTag = "take_photo_button",
            onClick = onTakePhoto,
        )
        ChatToolbarIcon(
            icon = Icons.AutoMirrored.Outlined.InsertDriveFile,
            label = AppStrings.get(R.string.label_file),
            testTag = "pick_files_button",
            onClick = onPickFile,
        )
        ChatToolbarIcon(
            icon = Icons.Outlined.Android,
            label = AppStrings.get(R.string.label_apps),
            testTag = "pick_apps_button",
            onClick = onPickApp,
        )
        ChatToolbarIcon(
            icon = Icons.Outlined.DesktopMac,
            label = AppStrings.get(R.string.label_remote_files),
            testTag = "pick_remote_button",
            onClick = onPickRemote,
            enabled = remoteEnabled,
        )
    }
}

@Composable
private fun ChatToolbarIcon(
    icon: ImageVector,
    label: String,
    testTag: String,
    onClick: () -> Unit,
    enabled: Boolean = true,
    active: Boolean = false,
) {
    val tint = when {
        !enabled -> MiuixTheme.colorScheme.onSurface.copy(alpha = 0.28f)
        active -> MiuixTheme.colorScheme.primary
        else -> MiuixTheme.colorScheme.onSurface
    }
    Box(
        modifier = Modifier
            .size(42.dp)
            .clip(HigShapes.medium)
            .clickable(enabled = enabled, onClick = onClick)
            .testTag(testTag),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = tint,
            modifier = Modifier.size(23.dp),
        )
    }
}

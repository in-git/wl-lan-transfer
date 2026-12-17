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
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Backspace
import androidx.compose.material.icons.automirrored.outlined.InsertDriveFile
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.EmojiEmotions
import androidx.compose.material.icons.outlined.FolderOpen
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonSize
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.components.hig.HigIconButton
import com.example.ui.theme.HigShapes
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
        style = MiuixTheme.textStyles.footnote2,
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
    Text(
        text = text,
        style = MiuixTheme.textStyles.footnote2,
        color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp),
        textAlign = TextAlign.Center,
    )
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
    showAttachmentPanel: Boolean,
    onToggleAttachment: () -> Unit,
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
            .background(MiuixTheme.colorScheme.surface)
            .navigationBarsPadding(),
    ) {
        HorizontalDivider(thickness = 0.5.dp, color = MiuixTheme.colorScheme.outline)
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(60.dp)
                .padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            HigIconButton(
                icon = if (showEmojiPanel) {
                    Icons.Outlined.Keyboard
                } else {
                    Icons.Outlined.EmojiEmotions
                },
                contentDescription = if (showEmojiPanel) AppStrings.get(R.string.label_keyboard) else AppStrings.get(R.string.label_emoji),
                onClick = onToggleEmoji,
                containerSize = 36.dp,
                iconSize = 22.dp,
                tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                modifier = Modifier.testTag("emoji_toggle_button"),
            )

            BasicTextField(
                value = inputText,
                onValueChange = onInputTextChange,
                singleLine = true,
                textStyle = MiuixTheme.textStyles.body1,
                cursorBrush = SolidColor(MiuixTheme.colorScheme.primary),
                modifier = Modifier
                    .weight(1f)
                    .focusRequester(inputFocusRequester)
                    .onFocusChanged { if (it.isFocused) onInputFocused() }
                    .height(40.dp)
                    .clip(HigShapes.small)
                    .background(MiuixTheme.colorScheme.surfaceVariant)
                    .border(1.dp, MiuixTheme.colorScheme.outline, HigShapes.small)
                    .padding(horizontal = 12.dp)
                    .testTag("chat_message_input"),
                decorationBox = { innerTextField ->
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.CenterStart,
                    ) {
                        if (inputText.isEmpty()) {
                            Text(
                                text = AppStrings.get(R.string.hint_message_input),
                                style = MiuixTheme.textStyles.body1,
                                color = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                            )
                        }
                        innerTextField()
                    }
                },
            )

            Spacer(Modifier.width(8.dp))

            if (canSend) {
                HigButton(
                    text = AppStrings.get(R.string.action_send),
                    onClick = onSend,
                    variant = HigButtonVariant.Primary,
                    size = HigButtonSize.Sm,
                    modifier = Modifier.testTag("send_text_button"),
                )
            } else {
                HigIconButton(
                    icon = Icons.Outlined.AddCircleOutline,
                    contentDescription = AppStrings.get(R.string.label_more),
                    onClick = onToggleAttachment,
                    containerSize = 36.dp,
                    iconSize = 24.dp,
                    tint = MiuixTheme.colorScheme.onSurfaceVariantSummary,
                    modifier = Modifier.testTag("chat_more_button"),
                )
            }
        }

        if (showEmojiPanel) {
            HorizontalDivider(thickness = 0.5.dp, color = MiuixTheme.colorScheme.outline)
            EmojiPanel(
                onEmoji = onEmoji,
                onDelete = onDeleteEmoji,
            )
        }

        if (showAttachmentPanel) {
            HorizontalDivider(thickness = 0.5.dp, color = MiuixTheme.colorScheme.outline)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 18.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.Top,
            ) {
                AttachOptionButton(
                    icon = Icons.Outlined.PhotoLibrary,
                    label = AppStrings.get(R.string.label_album),
                    testTag = "pick_photos_button",
                    onClick = onPickAlbum,
                    modifier = Modifier.weight(1f),
                )
                AttachOptionButton(
                    icon = Icons.Outlined.PhotoCamera,
                    label = AppStrings.get(R.string.label_camera),
                    testTag = "take_photo_button",
                    onClick = onTakePhoto,
                    modifier = Modifier.weight(1f),
                )
                AttachOptionButton(
                    icon = Icons.AutoMirrored.Outlined.InsertDriveFile,
                    label = AppStrings.get(R.string.label_file),
                    testTag = "pick_files_button",
                    onClick = onPickFile,
                    modifier = Modifier.weight(1f),
                )
                AttachOptionButton(
                    icon = Icons.Outlined.Apps,
                    label = AppStrings.get(R.string.label_apps),
                    testTag = "pick_apps_button",
                    onClick = onPickApp,
                    modifier = Modifier.weight(1f),
                )
                AttachOptionButton(
                    icon = Icons.Outlined.FolderOpen,
                    label = AppStrings.get(R.string.label_remote_files),
                    testTag = "pick_remote_button",
                    onClick = onPickRemote,
                    enabled = remoteEnabled,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
internal fun AttachOptionButton(
    icon: ImageVector,
    label: String,
    testTag: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier
            .clip(HigShapes.medium)
            .clickable(enabled = enabled, onClick = onClick)
            .testTag(testTag),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(1f)
                .clip(HigShapes.large)
                .background(MiuixTheme.colorScheme.surfaceVariant)
                .border(1.dp, MiuixTheme.colorScheme.outline, HigShapes.large),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = icon,
                contentDescription = label,
                tint = if (enabled) {
                    MiuixTheme.colorScheme.onSurface
                } else {
                    MiuixTheme.colorScheme.onSurface.copy(alpha = 0.3f)
                },
                modifier = Modifier.size(24.dp),
            )
        }
        Spacer(Modifier.height(8.dp))
        Text(
            text = label,
            style = MiuixTheme.textStyles.footnote1,
            color = if (enabled) {
                MiuixTheme.colorScheme.onSurfaceVariantSummary
            } else {
                MiuixTheme.colorScheme.onSurfaceVariantSummary.copy(alpha = 0.4f)
            },
        )
    }
}

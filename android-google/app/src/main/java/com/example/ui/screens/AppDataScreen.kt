package com.example.ui.screens

import android.content.Context
import android.content.Intent
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.ui.LanViewModel
import com.example.ui.components.hig.HigButton
import com.example.ui.components.hig.HigButtonSize
import com.example.ui.components.hig.HigButtonVariant
import com.example.ui.components.hig.HigListRow
import com.example.ui.components.hig.HigListSection
import com.example.ui.components.hig.HigSectionLabel
import com.example.ui.components.hig.HigToolbar
import com.example.ui.theme.HigShapes
import com.example.util.FileHelper
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun AppDataScreen(
    viewModel: LanViewModel,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pendingImport by remember { mutableStateOf<SharedContent?>(null) }
    val wechatInstalled = remember { isAppInstalled(context, WECHAT_PACKAGE) }
    val qqInstalled = remember { isAppInstalled(context, QQ_PACKAGE) }

    val importLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenMultipleDocuments(),
    ) { uris ->
        if (uris.isNotEmpty()) {
            scope.launch {
                val files = withContext(Dispatchers.IO) {
                    uris.mapNotNull { uri ->
                        runCatching {
                            context.contentResolver.takePersistableUriPermission(
                                uri,
                                Intent.FLAG_GRANT_READ_URI_PERMISSION,
                            )
                        }
                        val meta = runCatching {
                            FileHelper.queryUriMeta(context.contentResolver, uri)
                        }.getOrNull() ?: return@mapNotNull null
                        SharedFileItem(
                            uri = uri,
                            localPath = "",
                            displayName = meta.displayName,
                            sizeBytes = meta.sizeBytes,
                            mimeType = meta.mimeType,
                        )
                    }
                }
                if (files.isEmpty()) {
                    Toast.makeText(context, "未读取到可发送的文件", Toast.LENGTH_SHORT).show()
                } else {
                    pendingImport = SharedContent(text = null, files = files)
                }
            }
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
    ) { _ ->
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.TopCenter,
        ) {
            Column(
                modifier = Modifier
                    .widthIn(max = 680.dp)
                    .fillMaxSize(),
            ) {
                HigToolbar(title = "应用数据", onBack = onBack)

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxWidth()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp)
                        .padding(bottom = 24.dp),
                ) {
                    Spacer(Modifier.height(12.dp))

                    Surface(
                        shape = HigShapes.large,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            androidx.compose.foundation.layout.Row(
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Info,
                                    contentDescription = null,
                                    tint = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.padding(end = 8.dp),
                                )
                                Text(
                                    text = "Android 系统限制",
                                    style = MaterialTheme.typography.titleSmall.copy(
                                        fontWeight = FontWeight.SemiBold,
                                    ),
                                    color = MaterialTheme.colorScheme.onSurface,
                                )
                            }
                            Spacer(Modifier.height(8.dp))
                            Text(
                                text = "Android 11 起，第三方应用无法直接读取其他应用的私有目录（Android/data）。微信、QQ 的聊天文件需要先在应用内迁移或备份，再通过局域网传输导出。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }

                    Spacer(Modifier.height(16.dp))
                    HigSectionLabel("应用状态")
                    HigListSection {
                        AppStatusRow(
                            name = "微信",
                            installed = wechatInstalled,
                            onClick = { openApp(context, WECHAT_PACKAGE) },
                        )
                        AppStatusRow(
                            name = "QQ",
                            installed = qqInstalled,
                            onClick = { openApp(context, QQ_PACKAGE) },
                        )
                    }

                    Spacer(Modifier.height(16.dp))
                    HigSectionLabel("官方迁移步骤")
                    Surface(
                        shape = HigShapes.large,
                        color = MaterialTheme.colorScheme.surface,
                        border = BorderStroke(1.dp, MaterialTheme.colorScheme.outline),
                    ) {
                        Column(modifier = Modifier.padding(16.dp)) {
                            StepText("1", "在微信「我 → 设置 → 通用 → 聊天记录迁移与备份」中选择迁移到另一台设备或电脑。")
                            StepText("2", "QQ 使用「设置 → 通用 → 聊天记录备份与迁移」，按提示导出到目标设备。")
                            StepText("3", "迁移完成后，再用局域网传输把导出的文件发送到电脑或其他手机。")
                        }
                    }

                    Spacer(Modifier.height(16.dp))
                    HigSectionLabel("导入备份")
                    HigListSection {
                        HigListRow(
                            title = "选择备份文件",
                            subtitle = "从微信、QQ 导出的文件可直接发送到其他设备",
                            onClick = { importLauncher.launch(arrayOf("*/*")) },
                            showChevron = true,
                        )
                    }
                }
            }
        }
    }

    val importContent = pendingImport
    if (importContent != null) {
        ShareTargetDialog(
            content = importContent,
            viewModel = viewModel,
            onDismiss = { pendingImport = null },
            onSent = { peer ->
                pendingImport = null
                Toast.makeText(
                    context,
                    "已添加到与 ${peer.nickname} 的发送队列",
                    Toast.LENGTH_SHORT,
                ).show()
            },
        )
    }
}

@Composable
private fun AppStatusRow(
    name: String,
    installed: Boolean,
    onClick: () -> Unit,
) {
    HigListRow(
        title = name,
        subtitle = if (installed) "聊天文件需在应用内迁移" else "未安装",
        trailing = {
            HigButton(
                text = "打开",
                onClick = onClick,
                variant = HigButtonVariant.Secondary,
                size = HigButtonSize.Xs,
                enabled = installed,
            )
        },
    )
}

@Composable
private fun StepText(index: String, text: String) {
    androidx.compose.foundation.layout.Row(
        modifier = Modifier.padding(vertical = 5.dp),
    ) {
        Text(
            text = index,
            style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.SemiBold),
            color = MaterialTheme.colorScheme.primary,
            modifier = Modifier.padding(end = 10.dp, top = 1.dp),
        )
        Text(
            text = text,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

private fun isAppInstalled(context: Context, packageName: String): Boolean =
    context.packageManager.getLaunchIntentForPackage(packageName) != null

private fun openApp(context: Context, packageName: String) {
    val intent = context.packageManager.getLaunchIntentForPackage(packageName)
    if (intent == null) {
        Toast.makeText(context, "未安装该应用", Toast.LENGTH_SHORT).show()
        return
    }
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    runCatching { context.startActivity(intent) }
        .onFailure { Toast.makeText(context, "无法打开该应用", Toast.LENGTH_SHORT).show() }
}

private const val WECHAT_PACKAGE = "com.tencent.mm"
private const val QQ_PACKAGE = "com.tencent.mobileqq"

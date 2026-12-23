package cn.yunyoujun.cook.ui.components

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import `fun`.yunle.updater.AppUpdateDownloadState
import `fun`.yunle.updater.AppUpdateRelease
import java.util.Locale

@Composable
internal fun AppUpdateDialog(
    release: AppUpdateRelease,
    downloadState: AppUpdateDownloadState,
    onStartDownload: () -> Unit,
    onCancelDownload: () -> Unit,
    onOpenPermissionSettings: () -> Unit,
    onLaunchReadyInstall: () -> Unit,
    onOpenBrowser: (String) -> Unit,
    onRemindLater: () -> Unit,
    onSkipVersion: () -> Unit,
    onDismiss: () -> Unit,
) {
    val isBusy = downloadState is AppUpdateDownloadState.Downloading ||
        downloadState is AppUpdateDownloadState.Verifying

    AlertDialog(
        onDismissRequest = {
            if (!isBusy) onDismiss()
        },
        title = {
            Text(
                text = "发现新版本 v${release.versionName}",
                style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.SemiBold),
            )
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 320.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                when (downloadState) {
                    AppUpdateDownloadState.Idle -> {
                        val notesText = release.notes
                        if (!notesText.isNullOrBlank()) {
                            Text(
                                text = notesText,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        } else {
                            Text(
                                text = "云食册已有新版本可用。更新前将自动校验安装包完整性，并保留你的本地数据与登录状态。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        if (!release.hasVerifiableDigest) {
                            Text(
                                text = "当前版本暂未提供可校验的 SHA-256 摘要，请前往浏览器下载安装。",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.error,
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            TextButton(onClick = onSkipVersion) {
                                Text("跳过此版本")
                            }
                            TextButton(onClick = { onOpenBrowser(release.releaseUrl) }) {
                                Text("在浏览器中下载")
                            }
                        }
                    }

                    is AppUpdateDownloadState.Downloading -> {
                        val total = downloadState.totalBytes
                        val read = downloadState.bytesRead
                        Text(
                            text = if (total != null && total > 0L) {
                                "正在下载安装包… ${formatMegabytes(read)} / ${formatMegabytes(total)}"
                            } else {
                                "正在下载安装包… ${formatMegabytes(read)}"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        if (total != null && total > 0L) {
                            val progress = (read.toFloat() / total.toFloat()).coerceIn(0f, 1f)
                            LinearProgressIndicator(
                                progress = { progress },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        } else {
                            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                        }
                    }

                    AppUpdateDownloadState.Verifying -> {
                        Text(
                            text = "正在校验安装包 SHA-256 完整性…",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                    }

                    is AppUpdateDownloadState.NeedsInstallPermission -> {
                        Text(
                            text = "安装包已下载并校验通过。请开启「允许安装未知应用」权限，返回后将自动调起系统安装器。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }

                    is AppUpdateDownloadState.ReadyToInstall -> {
                        Text(
                            text = "安装包已就绪，若系统安装器未自动弹出，请点击「立即安装」。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }

                    is AppUpdateDownloadState.Error -> {
                        Text(
                            text = downloadState.message,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                        TextButton(onClick = { onOpenBrowser(release.releaseUrl) }) {
                            Text("在浏览器中下载")
                        }
                    }
                }
            }
        },
        confirmButton = {
            when (downloadState) {
                AppUpdateDownloadState.Idle -> {
                    Button(
                        onClick = {
                            if (release.hasVerifiableDigest) {
                                onStartDownload()
                            } else {
                                onOpenBrowser(release.releaseUrl)
                            }
                        },
                    ) {
                        Text(if (release.hasVerifiableDigest) "立即更新" else "前往下载")
                    }
                }

                is AppUpdateDownloadState.Downloading -> {
                    TextButton(onClick = onCancelDownload) {
                        Text("取消下载")
                    }
                }

                AppUpdateDownloadState.Verifying -> {}

                is AppUpdateDownloadState.NeedsInstallPermission -> {
                    Button(onClick = onOpenPermissionSettings) {
                        Text("前往开启权限")
                    }
                }

                is AppUpdateDownloadState.ReadyToInstall -> {
                    Button(onClick = onLaunchReadyInstall) {
                        Text("立即安装")
                    }
                }

                is AppUpdateDownloadState.Error -> {
                    Button(onClick = onStartDownload) {
                        Text("重试")
                    }
                }
            }
        },
        dismissButton = {
            when (downloadState) {
                AppUpdateDownloadState.Idle,
                is AppUpdateDownloadState.NeedsInstallPermission,
                -> {
                    TextButton(onClick = onRemindLater) {
                        Text("稍后提醒")
                    }
                }

                is AppUpdateDownloadState.ReadyToInstall,
                is AppUpdateDownloadState.Error,
                -> {
                    TextButton(onClick = onDismiss) {
                        Text("关闭")
                    }
                }

                is AppUpdateDownloadState.Downloading,
                AppUpdateDownloadState.Verifying,
                -> {}
            }
        },
    )
}

private fun formatMegabytes(bytes: Long): String {
    val mb = bytes.coerceAtLeast(0L) / (1024.0 * 1024.0)
    return String.format(Locale.US, "%.1f MB", mb)
}

package cn.yunyoujun.cook.platform

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import cn.yunyoujun.cook.BuildConfig
import cn.yunyoujun.cook.ui.components.AppUpdateDialog
import `fun`.yunle.updater.AppUpdateConfig
import `fun`.yunle.updater.AppUpdateManager
import `fun`.yunle.updater.DirectAppUpdateManager
import `fun`.yunle.updater.SharedPrefsUpdatePreferencesStore
import kotlinx.coroutines.CoroutineScope

class AppUpdateFileProvider : FileProvider()

class AppUpdateController(
    val manager: AppUpdateManager,
) {
    fun scheduleAutomaticCheckIfDue() {
        manager.scheduleAutomaticCheckIfDue()
    }

    fun onHostResumed(context: Context) {
        manager.onHostResumed(context)
    }
}

object AppUpdateHost {
    fun config(packageName: String): AppUpdateConfig = AppUpdateConfig(
        appName = "云食册",
        githubRepo = "YunYouJun/cook",
        apkAssetPrefix = "yunle-cook",
        manifestUrl = BuildConfig.COOK_ANDROID_UPDATE_MANIFEST_URL,
        prefsName = "yunle_cook_update_prefs",
        userAgentPrefix = "YunCook-Android",
        fileProviderAuthority = "$packageName.app-updates",
    )

    fun create(context: Context, scope: CoroutineScope): AppUpdateController {
        val currentConfig = config(context.packageName)
        val manager = DirectAppUpdateManager(
            config = currentConfig,
            currentVersionCode = BuildConfig.VERSION_CODE,
            currentVersionName = BuildConfig.VERSION_NAME,
            cacheDir = context.cacheDir,
            preferencesStore = SharedPrefsUpdatePreferencesStore(context, currentConfig.prefsName),
            scope = scope,
        )
        return AppUpdateController(manager)
    }
}

@Composable
internal fun AppUpdateAboutSection(controller: AppUpdateController?) {
    if (controller == null) return
    val updateManager = controller.manager
    val updateState = updateManager.state.collectAsState().value
    val available = updateState.availableUpdate
    val subtitle = when {
        updateState.checking -> "正在检查更新…"
        available != null -> "发现新版本 v${available.versionName}，点击查看"
        !updateState.statusMessage.isNullOrBlank() -> updateState.statusMessage.orEmpty()
        else -> "点击检查新版本"
    }
    val subtitleColor = when {
        available != null && !updateState.checking -> MaterialTheme.colorScheme.primary
        updateState.statusIsError && !updateState.checking -> MaterialTheme.colorScheme.error
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }

    HorizontalDivider()
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(enabled = !updateState.checking) {
                if (available != null) {
                    updateManager.openAvailableUpdateDialog()
                } else {
                    updateManager.checkForUpdates(manual = true)
                }
            }
            .padding(vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text("检查更新", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium)
            Text(
                text = subtitle,
                style = MaterialTheme.typography.bodySmall,
                color = subtitleColor,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (available != null && !updateState.checking) {
            Surface(
                shape = RoundedCornerShape(999.dp),
                color = MaterialTheme.colorScheme.primaryContainer,
            ) {
                Text(
                    text = "更新",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                )
            }
        }
    }

    HorizontalDivider()
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clickable {
                updateManager.setAutomaticCheckEnabled(!updateState.automaticCheckEnabled)
            }
            .padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text("自动检查更新", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.Medium)
            Text(
                text = "每天自动检查一次新版本",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Switch(
            checked = updateState.automaticCheckEnabled,
            onCheckedChange = { enabled ->
                updateManager.setAutomaticCheckEnabled(enabled)
            },
        )
    }
}

@Composable
internal fun AppUpdateDialogHost(controller: AppUpdateController?) {
    if (controller == null) return
    val context = LocalContext.current
    val updateManager = controller.manager
    val updateUiState = updateManager.state.collectAsState().value
    val availableUpdate = updateUiState.availableUpdate ?: return
    if (!updateUiState.showDialog) return

    AppUpdateDialog(
        release = availableUpdate,
        downloadState = updateUiState.downloadState,
        onStartDownload = { updateManager.startDownloadAndInstall(context) },
        onCancelDownload = { updateManager.cancelDownload() },
        onOpenPermissionSettings = { updateManager.openUnknownSourcesSettings(context) },
        onLaunchReadyInstall = { updateManager.launchReadyInstall(context) },
        onOpenBrowser = { url ->
            runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        },
        onRemindLater = { updateManager.remindLater() },
        onSkipVersion = { updateManager.skipAvailableUpdate() },
        onDismiss = { updateManager.dismissDialog() },
    )
}

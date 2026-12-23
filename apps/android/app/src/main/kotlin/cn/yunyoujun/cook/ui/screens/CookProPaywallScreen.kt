package cn.yunyoujun.cook.ui.screens

import androidx.activity.ComponentActivity
import androidx.activity.compose.LocalActivity
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import cn.yunyoujun.cook.core.pro.CookEntitlementPolicy
import cn.yunyoujun.cook.platform.CookProStore
import cn.yunyoujun.cook.ui.components.CookIcons
import cn.yunyoujun.cook.ui.components.SettingsIconBadge
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CookProPaywallScreen(
    store: CookProStore,
    hasActiveMembership: Boolean,
    onBack: () -> Unit,
    onOpenPrivacy: () -> Unit,
    onOpenTerms: () -> Unit,
) {
    val activity = LocalActivity.current as? ComponentActivity
    val scope = rememberCoroutineScope()
    val state by store.state.collectAsState()
    val unlocked = state.hasProAccess(hasActiveMembership)

    LaunchedEffect(store) {
        store.loadOfferAndRefresh()
    }

    Scaffold(
        topBar = {
            TopAppBar(
                windowInsets = WindowInsets(0, 0, 0, 0),
                title = { Text("Cook Pro 永久买断") },
                navigationIcon = { TextButton(onClick = onBack) { Text("返回") } },
            )
        },
    ) { inner ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(inner)
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Column(
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth(),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Card(
                    shape = RoundedCornerShape(16.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
                ) {
                    Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            SettingsIconBadge(icon = CookIcons.Crown, tint = Color(0xFFD97706))
                            Column(Modifier.weight(1f)) {
                                Text("Cook Pro 永久买断", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                                Text(
                                    if (state.hasProLifetime) {
                                        "已买断，永久解锁全部本机进阶权益"
                                    } else if (hasActiveMembership) {
                                        "当前云乐坊会员生效中，已同步解锁 Cook Pro 权益"
                                    } else {
                                        "无需登录，一次买断永久解锁"
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = if (unlocked) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
                        Text(
                            "• 无限冰箱食材记录（免费最多 ${CookEntitlementPolicy.FREE_FRIDGE_IN_STOCK_LIMIT} 份在库）",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        Text(
                            "• 无限私房菜谱（免费最多 ${CookEntitlementPolicy.FREE_PRIVATE_RECIPE_LIMIT} 道）",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        Text(
                            "• 全部 3D 拿手菜展柜（免费第 ${CookEntitlementPolicy.FREE_SPECIAL_SHOWCASE_LIMIT} 道）",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        Text(
                            "免费额度仅限制新增超出部分，已保存的食材和私房菜永不删除、不锁定，仍可随时查看、编辑、消耗与导出。",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }

                if (state.loadingOffer || state.busy) {
                    LinearProgressIndicator(Modifier.fillMaxWidth())
                }

                state.statusMessage?.let { msg ->
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                        Text(msg, modifier = Modifier.padding(12.dp), style = MaterialTheme.typography.bodySmall)
                    }
                }
                state.errorMessage?.let { msg ->
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)) {
                        Text(
                            msg,
                            modifier = Modifier.padding(12.dp),
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onErrorContainer,
                        )
                    }
                }

                if (!state.hasProLifetime) {
                    val offer = state.offer
                    Button(
                        enabled = !state.busy && !state.loadingOffer && offer != null && activity != null,
                        onClick = {
                            val host = activity ?: return@Button
                            scope.launch { store.purchase(host) }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(offer?.let { "立即买断 · ${it.formattedPrice}" } ?: "立即买断")
                    }
                    if (offer == null && !state.loadingOffer) {
                        OutlinedButton(
                            enabled = !state.busy,
                            onClick = { scope.launch { store.loadOfferAndRefresh() } },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("重新加载价格")
                        }
                    }
                }

                OutlinedButton(
                    enabled = !state.busy,
                    onClick = { scope.launch { store.restorePurchases() } },
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("恢复购买")
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = onOpenPrivacy) { Text("隐私政策") }
                    TextButton(onClick = onOpenTerms) { Text("使用条款") }
                }
            }
        }
    }
}

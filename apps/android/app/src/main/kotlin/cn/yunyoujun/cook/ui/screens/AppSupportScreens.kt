package cn.yunyoujun.cook.ui.screens

import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PersistableBundle
import android.widget.Toast
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import cn.yunyoujun.cook.BuildConfig
import cn.yunyoujun.cook.data.local.AndroidDiagnosticsBuffer
import cn.yunyoujun.cook.data.local.DiagnosticAttachment
import cn.yunyoujun.cook.data.remote.AppFeedbackCategory
import cn.yunyoujun.cook.data.remote.FeedbackClient
import cn.yunyoujun.cook.data.remote.RecipeContributionDraft
import cn.yunyoujun.cook.data.remote.SupportContactChannel
import cn.yunyoujun.cook.data.remote.SupportFeedbackContact
import cn.yunyoujun.cook.data.remote.SupportIssueAccess
import cn.yunyoujun.cook.data.remote.SupportIssueClient
import cn.yunyoujun.cook.data.remote.SupportIssueException
import cn.yunyoujun.cook.platform.installedThroughGooglePlay
import cn.yunyoujun.cook.ui.components.CookIcons
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import java.security.MessageDigest
import java.util.Base64
import java.util.UUID

private const val SUPPORT_HOME = "https://support.yunle.fun/"
private const val COOK_REQUESTS = "${SUPPORT_HOME}feedback?product=cook"
private const val PRIVATE_FEEDBACK = "${SUPPORT_HOME}contact?product=cook&source=cook-android&intent=feedback"

internal enum class AppFeedbackPurpose(val title: String, val submitLabel: String) {
    FEEDBACK("意见反馈", "发送反馈"),
    CONTRIBUTION("菜谱投稿", "提交菜谱"),
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun HelpAndFeedbackScreen(
    weChatSupport: String?,
    showAppIssue: Boolean = !BuildConfig.DEBUG,
    onOpenAppIssue: () -> Unit = {},
    onOpenFeedback: () -> Unit,
    onOpenContribution: () -> Unit,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val hasPlayListing = remember(context) { context.installedThroughGooglePlay() == true }
    Scaffold(
        topBar = {
            TopAppBar(
                windowInsets = WindowInsets(0, 0, 0, 0),
                title = { Text("帮助与反馈") },
                navigationIcon = { TextButton(onClick = onBack) { Text("返回") } },
            )
        },
    ) { inner ->
        Column(
            modifier = Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()).padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
            ) {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                    if (showAppIssue) {
                        SettingsNavRow(
                            title = "应用故障",
                            subtitle = "报告闪退、卡顿或其他使用问题",
                            onClick = onOpenAppIssue,
                            icon = CookIcons.Issue,
                            iconTint = Color(0xFFD97706),
                        )
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
                    }
                    SettingsNavRow(
                        title = "意见反馈",
                        subtitle = if (showAppIssue) "提交功能建议、点菜或补充联系方式" else "反馈使用问题与功能建议",
                        onClick = onOpenFeedback,
                        icon = CookIcons.Chat,
                        iconTint = MaterialTheme.colorScheme.primary,
                    )
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
                    SettingsNavRow(
                        title = "菜谱投稿",
                        subtitle = "分享好菜和做法链接",
                        onClick = onOpenContribution,
                        icon = CookIcons.Book,
                        iconTint = Color(0xFF0284C7),
                    )
                }
            }
            Card(
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth(),
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
            ) {
                Column(Modifier.padding(horizontal = 16.dp, vertical = 4.dp)) {
                    weChatSupport?.let { url ->
                        SettingsNavRow(
                            title = "微信客服",
                            external = true,
                            subtitle = "通过微信联系云乐坊客服",
                            onClick = { context.openExternalLink(url) },
                            icon = CookIcons.Chat,
                            iconTint = Color(0xFF16A34A),
                        )
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
                    }
                    SettingsNavRow(
                        title = "支持中心",
                        external = true,
                        subtitle = "查看帮助、在线反馈与工单",
                        onClick = { context.openExternalLink(SUPPORT_HOME) },
                        icon = CookIcons.Help,
                        iconTint = Color(0xFF7C3AED),
                    )
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
                    SettingsNavRow(
                        title = "需求墙",
                        external = true,
                        subtitle = "查看建议、投票与进度",
                        onClick = { context.openExternalLink(COOK_REQUESTS) },
                        icon = CookIcons.Star,
                        iconTint = Color(0xFFE11D48),
                    )
                    if (hasPlayListing) {
                        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant.copy(alpha = 0.6f))
                        SettingsNavRow(
                            title = "Google Play 评价",
                            external = true,
                            subtitle = "分享你使用云食册的体验",
                            onClick = {
                                context.openExternalLink("https://play.google.com/store/apps/details?id=${context.packageName}")
                            },
                            icon = CookIcons.Crown,
                            iconTint = Color(0xFFD97706),
                        )
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun AppFeedbackScreen(
    purpose: AppFeedbackPurpose,
    client: FeedbackClient,
    recipeVersion: String,
    onOpenPrivacy: () -> Unit,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    val isContribution = purpose == AppFeedbackPurpose.CONTRIBUTION
    var category by rememberSaveable { mutableStateOf(AppFeedbackCategory.BUG) }
    var note by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var source by rememberSaveable { mutableStateOf("") }
    var details by rememberSaveable { mutableStateOf("") }
    var contact by rememberSaveable { mutableStateOf("") }
    var sending by remember { mutableStateOf(false) }
    var failure by rememberSaveable { mutableStateOf(false) }
    var sent by rememberSaveable { mutableStateOf(false) }
    var receiptId by rememberSaveable { mutableStateOf<String?>(null) }
    var ticketUrl by rememberSaveable { mutableStateOf<String?>(null) }
    var submissionFingerprint by rememberSaveable { mutableStateOf<String?>(null) }
    var submissionId by rememberSaveable { mutableStateOf<String?>(null) }

    val draft = remember(name, source, details) { RecipeContributionDraft(name, source, details) }
    val submittedCategory = if (isContribution) AppFeedbackCategory.RECIPE else category
    val submittedNote = if (isContribution) draft.note else note.trim()
    val cleanContact = contact.trim()
    val mailTopic = if (isContribution) purpose.title else category.label
    val mailLines = listOfNotNull(submittedNote, cleanContact.takeIf(String::isNotEmpty)?.let { "联系方式：$it" })
    val editable = !sending && !sent
    val valid = if (isContribution) draft.canSubmit else submittedNote.isNotEmpty()
    val canSend = editable && valid && (client.isConfigured || !client.isTest)
    val submitLabel = if (!client.isConfigured && !client.isTest) "打开邮件草稿" else purpose.submitLabel

    fun copyMailDraft() {
        context.copyFeedbackMailDraft(mailTopic, mailLines)
    }

    fun openMailDraft() {
        context.openFeedbackMailDraft(mailTopic, mailLines)
    }

    fun send() {
        if (!canSend || sending || sent) return
        focus.clearFocus()
        if (!client.isConfigured) {
            openMailDraft()
            return
        }
        val fingerprint = feedbackFingerprint(submittedCategory, submittedNote, cleanContact)
        val id = submissionId?.takeIf { submissionFingerprint == fingerprint } ?: UUID.randomUUID().toString()
        submissionFingerprint = fingerprint
        submissionId = id
        failure = false
        sending = true
        scope.launch {
            try {
                val receipt = client.sendAppFeedback(submittedCategory, submittedNote, cleanContact, recipeVersion, id)
                receiptId = receipt?.id
                ticketUrl = receipt?.ticketUrl?.takeUnless { client.isTest }
                sent = true
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failure = true
            } finally {
                sending = false
            }
        }
    }

    Scaffold(
        modifier = Modifier.imePadding(),
        topBar = {
            TopAppBar(
                windowInsets = WindowInsets(0, 0, 0, 0),
                title = { Text(purpose.title) },
                navigationIcon = { TextButton(onClick = onBack) { Text("返回") } },
            )
        },
    ) { inner ->
        Column(
            modifier = Modifier.fillMaxSize().padding(inner).verticalScroll(rememberScrollState()).padding(16.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Column(
                modifier = Modifier.widthIn(max = 640.dp).fillMaxWidth().testTag("feedback.form"),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                if (client.isTest) {
                    Text("测试反馈仅进入独立队列。", style = MaterialTheme.typography.bodyMedium)
                    if (!client.isConfigured) {
                        Text("当前构建未配置测试反馈地址。", style = MaterialTheme.typography.bodySmall)
                    }
                }
                if (sent) {
                    Text(if (client.isTest) "测试反馈已收到" else if (isContribution) "投稿已收到" else "反馈已收到")
                    receiptId?.let { Text("反馈编号：$it") }
                    ticketUrl?.let { url ->
                        OutlinedButton(onClick = { context.openExternalLink(url) }) { Text("查看私密工单与回复") }
                        TextButton(onClick = { context.shareTicket(url) }) { Text("保存私密工单链接") }
                        Text("请妥善保存链接，工单页可补充信息和查看回复。", style = MaterialTheme.typography.bodySmall)
                    }
                }
                if (isContribution) {
                    ContributionFields(
                        draft = draft,
                        enabled = editable,
                        onNameChanged = { name = it },
                        onSourceChanged = { source = it },
                        onDetailsChanged = { details = it },
                    )
                } else {
                    Text("反馈类型", style = MaterialTheme.typography.titleSmall)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        AppFeedbackCategory.entries.forEach { option ->
                            FilterChip(
                                selected = category == option,
                                enabled = editable,
                                onClick = { category = option },
                                label = { Text(option.label) },
                            )
                        }
                    }
                    OutlinedTextField(
                        value = note,
                        onValueChange = { note = it.take(FeedbackClient.MAX_FEEDBACK_NOTE) },
                        enabled = editable,
                        label = { Text("具体说明") },
                        placeholder = { Text(category.placeholder) },
                        supportingText = { Text("${note.length}/${FeedbackClient.MAX_FEEDBACK_NOTE}") },
                        minLines = 3,
                        maxLines = 8,
                        modifier = Modifier.fillMaxWidth().testTag("feedback.note"),
                    )
                }
                OutlinedTextField(
                    value = contact,
                    onValueChange = { contact = it.take(FeedbackClient.MAX_CONTACT) },
                    enabled = editable,
                    label = { Text("邮箱或微信（可选）") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().testTag("feedback.contact"),
                )
                if (!client.isTest) {
                    Text(
                        if (isContribution) "投稿私密发送至云乐坊支持中心，由团队审核后决定是否收录。"
                        else "反馈私密发送至云乐坊支持中心。你可以留下联系方式以便回复。",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                Button(onClick = ::send, enabled = canSend, modifier = Modifier.fillMaxWidth()) {
                    Text(if (sending) "正在提交…" else submitLabel)
                }
                if (!client.isTest && !client.isConfigured) {
                    Text("可在邮件应用中确认发送草稿，或前往支持中心。", style = MaterialTheme.typography.bodySmall)
                    TextButton(onClick = { context.openExternalLink(PRIVATE_FEEDBACK) }) { Text("去支持中心") }
                }
                TextButton(onClick = onOpenPrivacy) { Text("隐私政策") }
            }
        }
    }

    if (failure) {
        AlertDialog(
            onDismissRequest = { failure = false },
            title = { Text("暂时没能提交") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(if (client.isTest) "测试内容已保留，可以稍后重试。" else "内容已保留，可以稍后重试。")
                    if (!client.isTest) {
                        TextButton(onClick = {
                            failure = false
                            context.openExternalLink(PRIVATE_FEEDBACK)
                        }) { Text("去支持中心") }
                        TextButton(onClick = {
                            failure = false
                            openMailDraft()
                        }) { Text("打开邮件草稿") }
                        TextButton(onClick = {
                            failure = false
                            copyMailDraft()
                        }) { Text("复制邮箱和内容") }
                    }
                }
            },
            confirmButton = { TextButton(onClick = { failure = false }) { Text("取消") } },
        )
    }
}

@Composable
private fun ContributionFields(
    draft: RecipeContributionDraft,
    enabled: Boolean,
    onNameChanged: (String) -> Unit,
    onSourceChanged: (String) -> Unit,
    onDetailsChanged: (String) -> Unit,
) {
    OutlinedTextField(
        value = draft.name,
        onValueChange = onNameChanged,
        enabled = enabled,
        label = { Text("菜名（必填）") },
        placeholder = { Text("例如番茄炒蛋") },
        singleLine = true,
        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
        modifier = Modifier.fillMaxWidth().testTag("contribution.name"),
    )
    val badLink = draft.source.isNotBlank() && !draft.hasValidSource
    OutlinedTextField(
        value = draft.source,
        onValueChange = onSourceChanged,
        enabled = enabled,
        label = { Text("做法链接（必填）") },
        supportingText = {
            Text(if (badLink) "请填写以 https:// 或 http:// 开头的完整网页链接。" else "粘贴一条视频或图文链接。")
        },
        isError = badLink,
        singleLine = true,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, imeAction = ImeAction.Next),
        modifier = Modifier.fillMaxWidth().testTag("contribution.source"),
    )
    val remaining = FeedbackClient.MAX_FEEDBACK_NOTE - draft.note.length
    OutlinedTextField(
        value = draft.details,
        onValueChange = onDetailsChanged,
        enabled = enabled,
        label = { Text("补充说明（可选）") },
        placeholder = { Text("推荐理由、食材或做法提示") },
        supportingText = { Text(if (remaining >= 0) "还可填写 $remaining 字" else "内容超出 ${-remaining} 字，请精简后提交。") },
        isError = remaining < 0,
        minLines = 3,
        maxLines = 6,
        modifier = Modifier.fillMaxWidth().testTag("contribution.details"),
    )
}

private fun feedbackFingerprint(category: AppFeedbackCategory, note: String, contact: String): String {
    val fields = "${category.rawValue}:${note.length}:$note$contact"
    return Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(fields.toByteArray()))
}

internal fun Context.openExternalLink(url: String) {
    runCatching { startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url))) }
        .onFailure { Toast.makeText(this, "未找到可用的应用", Toast.LENGTH_SHORT).show() }
}

internal fun Context.openFeedbackMailDraft(topic: String, lines: List<String>) {
    val intent = Intent(Intent.ACTION_SENDTO, FeedbackClient.buildMailToUri(topic, lines))
    runCatching { startActivity(intent) }.onFailure { copyFeedbackMailDraft(topic, lines) }
}

internal fun Context.copyFeedbackMailDraft(topic: String, lines: List<String>) {
    val text = FeedbackClient.buildMailPreviewText(topic, lines)
    val clipboard = getSystemService(ClipboardManager::class.java)
    val clip = ClipData.newPlainText("云食册反馈", text)
    clip.description.extras = PersistableBundle().apply { putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true) }
    clipboard.setPrimaryClip(clip)
    Toast.makeText(this, "已复制邮箱和内容", Toast.LENGTH_SHORT).show()
}

private fun Context.shareTicket(url: String) {
    val intent = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, url)
    runCatching { startActivity(Intent.createChooser(intent, "保存私密工单链接")) }
        .onFailure { Toast.makeText(this, "未找到可用的分享应用", Toast.LENGTH_SHORT).show() }
}

internal data class PendingDiagnostics(
    val ticketId: String,
    val access: SupportIssueAccess,
    val payload: String,
)

internal class AppIssueReportViewModel : ViewModel() {
    // Keep private access links and retry credentials out of saved instance state.
    var ticketUrl by mutableStateOf<String?>(null)
    var pendingRetry by mutableStateOf<PendingDiagnostics?>(null)
    var diagnosticsNotice by mutableStateOf<String?>(null)
}

internal fun diagnosticSummary(json: String): String {
    val attachment = Json.decodeFromString<DiagnosticAttachment>(json)
    val events = attachment.events.groupingBy { event ->
        when (event.code) {
            AndroidDiagnosticsBuffer.EVENT_PREVIOUS_CRASH -> "上次运行异常退出"
            AndroidDiagnosticsBuffer.EVENT_CATALOG_LOAD_FAILED -> "菜谱加载失败"
            AndroidDiagnosticsBuffer.EVENT_SCENE_RENDER_FAILED -> "3D 场景渲染失败"
            AndroidDiagnosticsBuffer.EVENT_SYNC_FAILED -> "同步失败"
            AndroidDiagnosticsBuffer.EVENT_NETWORK_FAILED -> "网络请求失败"
            else -> "其他故障"
        }
    }.eachCount()
    return events.entries.joinToString("、") { (name, count) -> "$name ${count} 次" }
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
internal fun AppIssueReportScreen(
    client: SupportIssueClient,
    diagnosticsBuffer: AndroidDiagnosticsBuffer,
    onOpenPrivacy: () -> Unit,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val focus = LocalFocusManager.current
    val scope = rememberCoroutineScope()
    val reportVm: AppIssueReportViewModel = viewModel()
    var description by rememberSaveable { mutableStateOf("") }
    var contactChannel by rememberSaveable { mutableStateOf(SupportContactChannel.EMAIL) }
    var contactValue by rememberSaveable { mutableStateOf("") }
    fun snapshot() = diagnosticsBuffer.buildAttachmentJson(
        version = BuildConfig.VERSION_NAME,
        build = BuildConfig.VERSION_CODE.toString(),
    )
    var frozenDiagnosticsJson by rememberSaveable { mutableStateOf(snapshot()) }
    var hasReviewedDiagnostics by rememberSaveable { mutableStateOf(false) }
    var includeDiagnostics by rememberSaveable { mutableStateOf(false) }
    var previewDiagnostics by rememberSaveable { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    var retryingDiagnostics by remember { mutableStateOf(false) }
    var errorMessage by rememberSaveable { mutableStateOf<String?>(null) }
    var receiptId by rememberSaveable { mutableStateOf<String?>(null) }
    var submissionFingerprint by rememberSaveable { mutableStateOf<String?>(null) }
    var idempotencyKey by rememberSaveable { mutableStateOf<String?>(null) }

    val diagnosticsJson = frozenDiagnosticsJson
    val cleanDesc = description.trim()
    val cleanContact = contactValue.trim()
    val sent = receiptId != null
    val editable = !sending && !sent
    val canSubmit = editable && cleanDesc.length in 5..4000

    fun resetDiagnostics(snapshot: String?) {
        frozenDiagnosticsJson = snapshot
        hasReviewedDiagnostics = false
        includeDiagnostics = false
        previewDiagnostics = false
    }

    suspend fun attachDiagnostics(request: PendingDiagnostics) {
        // Creating the ticket or waiting to retry may have aged the reviewed snapshot.
        if (!diagnosticsBuffer.isAttachmentFresh(request.payload)) {
            reportVm.pendingRetry = null
            resetDiagnostics(null)
            reportVm.diagnosticsNotice = "故障已提交，诊断摘要已过期，未附带。"
            return
        }
        reportVm.pendingRetry = request
        reportVm.diagnosticsNotice = null
        try {
            client.attachDiagnostics(request.payload, request.ticketId, request.access)
            reportVm.pendingRetry = null
            reportVm.diagnosticsNotice = "已随工单附带脱敏诊断摘要。"
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            reportVm.diagnosticsNotice = "故障已提交，但诊断摘要暂未附带成功，可点击下方重试。"
        }
    }

    fun retryAttachDiagnostics(request: PendingDiagnostics) {
        if (retryingDiagnostics) return
        retryingDiagnostics = true
        scope.launch {
            try {
                attachDiagnostics(request)
            } finally {
                retryingDiagnostics = false
            }
        }
    }

    fun submit() {
        if (!canSubmit) return
        focus.clearFocus()
        val payloadToAttach = if (includeDiagnostics && hasReviewedDiagnostics) diagnosticsJson else null
        if (payloadToAttach != null && !diagnosticsBuffer.isAttachmentFresh(payloadToAttach)) {
            resetDiagnostics(null)
            errorMessage = "诊断摘要已超过 15 分钟有效期，已取消附带勾选。请刷新预览后再提交，或直接提交故障。"
            return
        }
        val contact = cleanContact.takeIf { it.isNotEmpty() }?.let {
            SupportFeedbackContact(contactChannel, it)
        }
        val fp = issueFingerprint(cleanDesc, contactChannel.wireName, cleanContact)
        val key = idempotencyKey?.takeIf { submissionFingerprint == fp }
            ?: UUID.randomUUID().toString().replace("-", "")
        submissionFingerprint = fp
        idempotencyKey = key
        errorMessage = null
        reportVm.diagnosticsNotice = null
        sending = true
        scope.launch {
            try {
                val access = client.connectGuest()
                val receipt = client.submitIssue(
                    description = cleanDesc,
                    contact = contact,
                    idempotencyKey = key,
                    access = access,
                )
                receiptId = receipt.id
                reportVm.ticketUrl = receipt.ticketUrl
                if (payloadToAttach != null) {
                    if (receipt.ticketId != null) {
                        attachDiagnostics(PendingDiagnostics(receipt.ticketId, access, payloadToAttach))
                    } else {
                        reportVm.diagnosticsNotice = "故障已提交，未能获取工单编号，未附带诊断摘要。"
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: SupportIssueException) {
                errorMessage = e.message
            } catch (_: Exception) {
                errorMessage = "暂时无法连接支持中心。内容已保留，可以重试。"
            } finally {
                sending = false
            }
        }
    }

    Scaffold(
        modifier = Modifier.imePadding(),
        topBar = {
            TopAppBar(
                windowInsets = WindowInsets(0, 0, 0, 0),
                title = { Text("应用故障") },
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
                if (sending) LinearProgressIndicator(Modifier.fillMaxWidth())
                OutlinedTextField(
                    value = description,
                    onValueChange = { if (it.length <= 4000) description = it },
                    enabled = editable,
                    label = { Text("问题描述（5–4000 字）") },
                    placeholder = { Text("请描述出现闪退、卡顿或异常的页面与操作步骤") },
                    supportingText = { Text("${cleanDesc.length} / 4000") },
                    minLines = 4,
                    maxLines = 8,
                    modifier = Modifier.fillMaxWidth().testTag("issue.description"),
                )

                Text("可选联系方式", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    SupportContactChannel.entries.forEach { channel ->
                        FilterChip(
                            selected = contactChannel == channel,
                            enabled = editable,
                            onClick = { contactChannel = channel },
                            label = { Text(channel.label) },
                        )
                    }
                }
                OutlinedTextField(
                    value = contactValue,
                    onValueChange = { if (it.length <= 200) contactValue = it },
                    enabled = editable,
                    singleLine = true,
                    label = { Text("填写${contactChannel.label}（可选）") },
                    modifier = Modifier.fillMaxWidth().testTag("issue.contact"),
                )

                Card(
                    shape = RoundedCornerShape(16.dp),
                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
                ) {
                    Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text("附带脱敏诊断摘要", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                                Text(
                                    when {
                                        diagnosticsJson == null -> "最近 15 分钟内暂无可附带的故障事件。"
                                        !hasReviewedDiagnostics -> "请先点击下方「预览将发送的摘要」核对内容，确认后方可勾选附带。"
                                        else -> "仅发送已预览的这份快照（版本、构建号与白名单故障事件），不含菜谱内容、账号或完整堆栈。"
                                    },
                                    style = MaterialTheme.typography.bodySmall,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                            Switch(
                                modifier = Modifier.semantics { contentDescription = "附带脱敏诊断摘要" },
                                checked = includeDiagnostics && hasReviewedDiagnostics && diagnosticsJson != null,
                                enabled = editable && hasReviewedDiagnostics && diagnosticsJson != null,
                                onCheckedChange = { includeDiagnostics = it },
                            )
                        }
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (diagnosticsJson != null) {
                                TextButton(onClick = {
                                    previewDiagnostics = !previewDiagnostics
                                    if (previewDiagnostics) hasReviewedDiagnostics = true
                                }) {
                                    Text(if (previewDiagnostics) "收起摘要预览" else "预览将发送的摘要")
                                }
                            }
                            if (editable) {
                                TextButton(onClick = {
                                    resetDiagnostics(snapshot())
                                    errorMessage = null
                                }) {
                                    Text("刷新诊断摘要")
                                }
                            }
                        }
                        if (previewDiagnostics && diagnosticsJson != null) {
                            Text(
                                remember(diagnosticsJson) { diagnosticSummary(diagnosticsJson) },
                                style = MaterialTheme.typography.bodyMedium,
                            )
                            Text(
                                diagnosticsJson,
                                style = MaterialTheme.typography.bodySmall.copy(fontFamily = FontFamily.Monospace),
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }

                errorMessage?.let { msg ->
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)) {
                        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(
                                msg,
                                color = MaterialTheme.colorScheme.onErrorContainer,
                                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                            )
                            TextButton(onClick = { context.openExternalLink(PRIVATE_FEEDBACK) }) {
                                Text("改用网页支持中心提交")
                            }
                        }
                    }
                }

                if (sent) {
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.secondaryContainer)) {
                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Text("故障已收到", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
                            Text("反馈编号：${receiptId.orEmpty()}", style = MaterialTheme.typography.bodySmall)
                            reportVm.diagnosticsNotice?.let {
                                Text(it, style = MaterialTheme.typography.bodySmall)
                            }
                            reportVm.pendingRetry?.takeUnless { sending }?.let { request ->
                                OutlinedButton(
                                    enabled = !retryingDiagnostics,
                                    onClick = { retryAttachDiagnostics(request) },
                                ) {
                                    Text(if (retryingDiagnostics) "正在重试…" else "重试附带诊断摘要")
                                }
                            }
                            reportVm.ticketUrl?.let { url ->
                                Text("请自行保存私密工单链接。持有链接的人可以查看工单，请勿公开分享。", style = MaterialTheme.typography.bodySmall)
                                OutlinedButton(onClick = { context.openExternalLink(url) }) {
                                    Text("查看私密工单与回复")
                                }
                                TextButton(onClick = { context.shareTicket(url) }) {
                                    Text("保存私密工单链接")
                                }
                            }
                        }
                    }
                }

                Button(
                    enabled = canSubmit,
                    onClick = ::submit,
                    modifier = Modifier.fillMaxWidth().testTag("issue.submit"),
                ) {
                    Text(if (sending) "正在提交…" else if (sent) "已提交" else "提交故障报告")
                }

                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(onClick = onOpenPrivacy) { Text("隐私政策") }
                    TextButton(onClick = { context.openExternalLink(SUPPORT_HOME) }) { Text("支持中心") }
                }
            }
        }
    }
}

private fun issueFingerprint(description: String, channel: String, contact: String): String {
    val fields = "problem:$channel:${description.length}:$description|$contact"
    return Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(fields.toByteArray()))
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun AppIssueUnavailableScreen(onBack: () -> Unit) {
    Scaffold(
        topBar = {
            TopAppBar(
                windowInsets = WindowInsets(0, 0, 0, 0),
                title = { Text("应用故障") },
                navigationIcon = { TextButton(onClick = onBack) { Text("返回") } },
            )
        },
    ) { inner ->
        Column(
            modifier = Modifier.fillMaxSize().padding(inner).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Card(
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerLow),
            ) {
                Text(
                    "测试构建不直连生产支持中心，请使用正式发布版或网页支持中心反馈故障。",
                    modifier = Modifier.padding(16.dp),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            OutlinedButton(onClick = onBack) { Text("返回") }
        }
    }
}

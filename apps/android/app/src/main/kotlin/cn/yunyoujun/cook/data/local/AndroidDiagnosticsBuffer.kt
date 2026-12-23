package cn.yunyoujun.cook.data.local

import android.content.Context
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.File
import java.util.UUID

@Serializable
data class DiagnosticEvent(
    val code: String,
    val time: Long,
    val requestId: String? = null,
    val status: Int? = null,
)

@Serializable
data class DiagnosticAttachment(
    val schema: Int = 1,
    val version: String,
    val build: String,
    val events: List<DiagnosticEvent>,
)

@Serializable
private data class LastCrashMarker(
    val time: Long,
    val exceptionType: String,
)

/**
 * 内存诊断缓冲：仅记录白名单结构化事件码，不含菜谱正文、账号、Token 或完整堆栈。
 * 对齐 `support.yunle.fun` 的 `schema: 1` 诊断附件协议。
 */
class AndroidDiagnosticsBuffer(
    private val crashMarkerFile: File? = null,
    private val clock: () -> Long = System::currentTimeMillis,
) {
    private val lock = Any()
    private val entries = ArrayDeque<DiagnosticEvent>()
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    private val json = Json { encodeDefaults = true; ignoreUnknownKeys = true; explicitNulls = false }

    constructor(context: Context) : this(
        crashMarkerFile = File(context.applicationContext.noBackupFilesDir, CRASH_MARKER_NAME),
    )

    fun recordEvent(
        code: String,
        timeMs: Long = clock(),
        requestId: String? = null,
        status: Int? = null,
    ) {
        if (code !in ALLOWED_CODES || !CODE_REGEX.matches(code) || code.length > 64) return
        if (code == EVENT_NETWORK_FAILED) {
            if (requestId == null || !isUuid(requestId) || status == null || status !in 400..599) return
        } else if (requestId != null || status != null) {
            return
        }
        val event = DiagnosticEvent(code = code, time = timeMs, requestId = requestId, status = status)
        synchronized(lock) {
            pruneLocked(timeMs)
            if (code == EVENT_NETWORK_FAILED) {
                if (entries.count { it.requestId != null } >= MAX_NETWORK_EVENTS) {
                    val idx = entries.indexOfFirst { it.requestId != null }
                    if (idx >= 0) entries.removeAt(idx)
                }
            } else {
                val last = entries.lastOrNull()
                if (last != null && last.code == code && timeMs - last.time < DEDUPE_WINDOW_MS) {
                    entries.removeLast()
                }
            }
            entries.addLast(event)
            while (entries.size > MAX_EVENTS) entries.removeFirst()
        }
    }

    fun installCrashMarkerHandler() {
        val file = crashMarkerFile ?: return
        val previous = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
            runCatching {
                val marker = LastCrashMarker(
                    time = clock(),
                    exceptionType = throwable::class.java.simpleName.take(64).ifBlank { "Throwable" },
                )
                AtomicJsonFiles.writeAtomicText(file, json.encodeToString(marker))
            }
            previous?.uncaughtException(thread, throwable)
        }
    }

    fun consumeLastCrashMarker() {
        val file = crashMarkerFile ?: return
        val marker = runCatching {
            if (!file.isFile) null
            else json.decodeFromString<LastCrashMarker>(file.readText(Charsets.UTF_8))
        }.getOrNull()
        runCatching { file.delete() }
        if (marker != null && marker.time in (clock() - RETENTION_MS)..clock()) {
            recordEvent(EVENT_PREVIOUS_CRASH, timeMs = marker.time)
        }
    }

    fun recentEvents(nowMs: Long = clock()): List<DiagnosticEvent> = synchronized(lock) {
        pruneLocked(nowMs)
        entries.toList()
    }

    fun isAttachmentFresh(attachmentJson: String): Boolean =
        Companion.isAttachmentFresh(attachmentJson, nowMs = clock())

    fun buildAttachmentJson(
        version: String,
        build: String,
        nowMs: Long = clock(),
    ): String? {
        val safeVersion = sanitizeNumericVersion(version)
        val safeBuild = build.trim().takeIf { VERSION_REGEX.matches(it) && it.length <= 32 } ?: return null
        val events = recentEvents(nowMs)
        if (events.isEmpty()) return null
        val encoded = json.encodeToString(
            DiagnosticAttachment(
                schema = 1,
                version = safeVersion,
                build = safeBuild,
                events = events,
            ),
        )
        return encoded.takeIf { it.toByteArray(Charsets.UTF_8).size <= MAX_ATTACHMENT_BYTES }
    }

    private fun pruneLocked(nowMs: Long) {
        val cutoff = nowMs - RETENTION_MS
        while (entries.isNotEmpty() && (entries.first().time < cutoff || entries.first().time > nowMs)) {
            entries.removeFirst()
        }
    }

    private fun isUuid(value: String): Boolean =
        value.length == 36 && runCatching { UUID.fromString(value) }.isSuccess

    companion object {
        const val EVENT_PREVIOUS_CRASH = "crash.previous_uncaught"
        const val EVENT_NETWORK_FAILED = "network.request.failed"
        const val EVENT_CATALOG_LOAD_FAILED = "catalog.load.failed"
        const val EVENT_SCENE_RENDER_FAILED = "scene.render.failed"
        const val EVENT_SYNC_FAILED = "sync.request.failed"
        const val MAX_ATTACHMENT_BYTES = 65_536

        private const val CRASH_MARKER_NAME = "last-crash-marker.json"
        private const val MAX_EVENTS = 64
        private const val MAX_NETWORK_EVENTS = 4
        private const val RETENTION_MS = 15 * 60 * 1000L
        private const val DEDUPE_WINDOW_MS = 10_000L

        private val CODE_REGEX = Regex("^[a-z][a-z0-9_]*(?:\\.[a-z][a-z0-9_]*){1,5}$")
        private val VERSION_REGEX = Regex("^[0-9]+(?:\\.[0-9]+){0,4}$")
        private val sharedJson = Json { ignoreUnknownKeys = true }

        val ALLOWED_CODES: Set<String> = setOf(
            EVENT_PREVIOUS_CRASH,
            EVENT_NETWORK_FAILED,
            EVENT_CATALOG_LOAD_FAILED,
            EVENT_SCENE_RENDER_FAILED,
            EVENT_SYNC_FAILED,
        )

        fun isAttachmentFresh(
            attachmentJson: String,
            nowMs: Long = System.currentTimeMillis(),
        ): Boolean {
            val attachment = runCatching {
                sharedJson.decodeFromString<DiagnosticAttachment>(attachmentJson)
            }.getOrNull() ?: return false
            if (attachment.events.isEmpty()) return false
            val cutoff = nowMs - RETENTION_MS
            return attachment.events.all { it.time in cutoff..nowMs }
        }

        internal fun sanitizeNumericVersion(raw: String): String {
            val numericPrefix = raw.trim().takeWhile { it.isDigit() || it == '.' }.trimEnd('.')
            val parts = numericPrefix.split('.').filter { it.isNotEmpty() }.take(5)
            val candidate = parts.joinToString(".")
            return if (candidate.isNotEmpty() && VERSION_REGEX.matches(candidate) && candidate.length <= 32) {
                candidate
            } else {
                "1.0.0"
            }
        }
    }
}

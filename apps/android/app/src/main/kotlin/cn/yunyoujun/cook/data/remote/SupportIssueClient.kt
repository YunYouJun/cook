package cn.yunyoujun.cook.data.remote

import cn.yunyoujun.cook.BuildConfig
import cn.yunyoujun.cook.data.local.AndroidDiagnosticsBuffer
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL

data class SupportHttpResponse(
    val statusCode: Int,
    val headers: Map<String, List<String>>,
    val bodyText: String,
) {
    fun headerValues(name: String): List<String> =
        headers.entries
            .filter { it.key.equals(name, ignoreCase = true) }
            .flatMap { it.value }
}

fun interface SupportHttpTransport {
    suspend fun post(
        url: String,
        headers: Map<String, String>,
        jsonBody: String,
    ): SupportHttpResponse
}

/**
 * 独立于全局 CookieManager 的支持中心传输层：禁用重定向与缓存，保留响应头用于解析 `__Host-ylf-support-guest`。
 */
object IsolatedSupportHttpTransport : SupportHttpTransport {
    private const val MAX_RESPONSE_BYTES = 2 * 1024 * 1024

    override suspend fun post(
        url: String,
        headers: Map<String, String>,
        jsonBody: String,
    ): SupportHttpResponse = withContext(Dispatchers.IO) {
        val parsed = URI(url)
        val scheme = parsed.scheme?.lowercase()
        val isLoopback = scheme == "http" && parsed.host == "127.0.0.1"
        require((scheme == "https" || isLoopback) && !parsed.host.isNullOrEmpty() && parsed.rawUserInfo == null) {
            "Unsupported support endpoint"
        }
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            instanceFollowRedirects = false
            useCaches = false
            doInput = true
            doOutput = true
            connectTimeout = 15_000
            readTimeout = 20_000
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Content-Type", "application/json; charset=utf-8")
            setRequestProperty("Cache-Control", "no-store")
            for ((k, v) in headers) {
                setRequestProperty(k, v)
            }
        }
        try {
            val payload = jsonBody.toByteArray(Charsets.UTF_8)
            connection.setFixedLengthStreamingMode(payload.size)
            connection.outputStream.use { it.write(payload) }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val buffer = ByteArrayOutputStream()
            stream?.use { input ->
                val chunk = ByteArray(4096)
                var total = 0
                while (true) {
                    val read = input.read(chunk)
                    if (read < 0) break
                    total += read
                    if (total > MAX_RESPONSE_BYTES) error("Support response exceeded limit")
                    buffer.write(chunk, 0, read)
                }
            }
            val headersMap = buildMap<String, List<String>> {
                connection.headerFields.forEach { (key, values) ->
                    if (key != null) put(key, values.filterNotNull())
                }
            }
            SupportHttpResponse(
                statusCode = status,
                headers = headersMap,
                bodyText = buffer.toString(Charsets.UTF_8.name()),
            )
        } finally {
            runCatching { connection.disconnect() }
        }
    }
}

enum class SupportContactChannel(val wireName: String, val label: String) {
    EMAIL("email", "邮箱"),
    WECHAT("wechat", "微信"),
    PHONE("phone", "手机"),
    OTHER("other", "其他"),
}

data class SupportFeedbackContact(
    val channel: SupportContactChannel,
    val value: String,
)

data class SupportIssueAccess(
    val csrfToken: String,
    val guestCookiePair: String,
)

@Serializable
data class SupportIssueReceipt(
    val id: String,
    val productId: String,
    val ticketId: String? = null,
    val ticketUrl: String? = null,
)

sealed class SupportIssueException(message: String) : Exception(message) {
    class InvalidInput : SupportIssueException("请填写 5 至 4000 个字符的问题描述。")
    class Unauthorized : SupportIssueException("反馈会话校验失败，请重试。")
    class Throttled : SupportIssueException("操作有些频繁，请稍后再试。")
    class InvalidResponse : SupportIssueException("提交结果尚未确认。请重试，未修改的内容会使用同一提交编号。")
    class Unavailable : SupportIssueException("暂时无法连接支持中心。内容已保留，可以重试。")
}

/**
 * 原生故障上报客户端，1:1 对齐 iOS `YunleFeedback/SupportFeedbackClient.swift`。
 */
class SupportIssueClient(
    private val origin: String = DEFAULT_ORIGIN,
    private val version: String = BuildConfig.VERSION_NAME,
    val enabled: Boolean = !BuildConfig.DEBUG,
    private val transport: SupportHttpTransport = IsolatedSupportHttpTransport,
) {
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = false }
    private val normalizedOrigin = origin.trimEnd('/')

    @Serializable
    private data class GuestResponse(val kind: String = "", val csrfToken: String = "")

    @Serializable
    private data class SubmitPayload(
        val productId: String = PRODUCT_ID,
        val category: String = "problem",
        val description: String,
        val contact: ContactPayload? = null,
        val context: ContextPayload,
    )

    @Serializable
    private data class ContactPayload(val channel: String, val value: String)

    @Serializable
    private data class ContextPayload(val source: String = SOURCE, val version: String)

    @Serializable
    private data class SubmitResponse(val receipt: SupportIssueReceipt)

    @Serializable
    private data class DiagnosticsAck(val ok: Boolean = false)

    suspend fun connectGuest(): SupportIssueAccess {
        val response = execute("POST", "$normalizedOrigin/api/v1/feedback/guest", emptyMap(), "{}")
        val guest = runCatching { json.decodeFromString<GuestResponse>(response.bodyText) }.getOrNull()
            ?: throw SupportIssueException.InvalidResponse()
        val cookiePair = extractGuestCookiePair(response)
        if (guest.kind != "guest" || guest.csrfToken.isBlank() || guest.csrfToken.length > 1024 || cookiePair == null) {
            throw SupportIssueException.InvalidResponse()
        }
        return SupportIssueAccess(csrfToken = guest.csrfToken, guestCookiePair = cookiePair)
    }

    suspend fun submitIssue(
        description: String,
        contact: SupportFeedbackContact?,
        idempotencyKey: String,
        access: SupportIssueAccess,
    ): SupportIssueReceipt {
        val cleanDesc = description.trim()
        if (cleanDesc.length !in 5..4000 || !IDEMPOTENCY_KEY_REGEX.matches(idempotencyKey)) {
            throw SupportIssueException.InvalidInput()
        }
        val cleanContact = contact?.let {
            val cleanVal = it.value.trim()
            if (cleanVal.isEmpty()) null
            else if (cleanVal.length > 200) throw SupportIssueException.InvalidInput()
            else ContactPayload(channel = it.channel.wireName, value = cleanVal)
        }
        val payload = json.encodeToString(
            SubmitPayload(
                description = cleanDesc,
                contact = cleanContact,
                context = ContextPayload(version = version),
            ),
        )
        val headers = mapOf(
            "Origin" to normalizedOrigin,
            "Cookie" to access.guestCookiePair,
            "x-csrf-token" to access.csrfToken,
            "idempotency-key" to idempotencyKey,
        )
        val response = execute("POST", "$normalizedOrigin/api/v1/private-feedback", headers, payload)
        val result = runCatching { json.decodeFromString<SubmitResponse>(response.bodyText) }.getOrNull()
            ?: throw SupportIssueException.InvalidResponse()
        val receipt = result.receipt
        if (!IDENTIFIER_REGEX.matches(receipt.id) ||
            receipt.productId != PRODUCT_ID ||
            (receipt.ticketId != null && !IDENTIFIER_REGEX.matches(receipt.ticketId))
        ) {
            throw SupportIssueException.InvalidResponse()
        }
        return receipt.copy(ticketUrl = validateTicketUrl(receipt, normalizedOrigin))
    }

    suspend fun attachDiagnostics(
        diagnosticsJson: String,
        ticketId: String,
        access: SupportIssueAccess,
    ) {
        if (!IDENTIFIER_REGEX.matches(ticketId)) throw SupportIssueException.InvalidInput()
        val bytes = diagnosticsJson.toByteArray(Charsets.UTF_8)
        if (bytes.isEmpty() || bytes.size > AndroidDiagnosticsBuffer.MAX_ATTACHMENT_BYTES) {
            throw SupportIssueException.InvalidInput()
        }
        val headers = mapOf(
            "Origin" to normalizedOrigin,
            "Cookie" to access.guestCookiePair,
            "x-csrf-token" to access.csrfToken,
        )
        val response = execute(
            "POST",
            "$normalizedOrigin/api/v1/tickets/$ticketId/diagnostics",
            headers,
            diagnosticsJson,
        )
        val ack = runCatching { json.decodeFromString<DiagnosticsAck>(response.bodyText) }.getOrNull()
        if (ack?.ok != true) throw SupportIssueException.InvalidResponse()
    }

    private suspend fun execute(
        method: String,
        url: String,
        extraHeaders: Map<String, String>,
        body: String,
    ): SupportHttpResponse {
        if (!enabled) throw SupportIssueException.Unavailable()
        val headers = buildMap {
            put("Origin", normalizedOrigin)
            putAll(extraHeaders)
        }
        val response = try {
            check(method == "POST")
            transport.post(url, headers, body)
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            throw SupportIssueException.Unavailable()
        }
        return when (response.statusCode) {
            in 200..299 -> response
            400 -> throw SupportIssueException.InvalidInput()
            401, 403 -> throw SupportIssueException.Unauthorized()
            429 -> throw SupportIssueException.Throttled()
            else -> throw SupportIssueException.Unavailable()
        }
    }

    companion object {
        const val DEFAULT_ORIGIN = "https://support.yunle.fun"
        const val PRODUCT_ID = "cook"
        const val SOURCE = "cook-android"
        const val GUEST_COOKIE_NAME = "__Host-ylf-support-guest"

        private val IDENTIFIER_REGEX = Regex("^[A-Za-z0-9_-]{1,128}$")
        private val IDEMPOTENCY_KEY_REGEX = Regex("^[A-Za-z0-9_-]{8,128}$")
        private val ACCESS_FRAGMENT_REGEX = Regex("^access=[A-Za-z0-9._-]{1,8192}$")

        fun extractGuestCookiePair(response: SupportHttpResponse): String? {
            for (header in response.headerValues("Set-Cookie")) {
                val firstPart = header.substringBefore(';').trim()
                if (firstPart.startsWith("$GUEST_COOKIE_NAME=")) {
                    val value = firstPart.removePrefix("$GUEST_COOKIE_NAME=")
                    if (value.isNotEmpty() && !value.contains(';')) {
                        return firstPart
                    }
                }
            }
            return null
        }

        fun validateTicketUrl(
            receipt: SupportIssueReceipt,
            origin: String = DEFAULT_ORIGIN,
        ): String? {
            val id = receipt.ticketId ?: return null
            if (!IDENTIFIER_REGEX.matches(id)) return null
            val raw = receipt.ticketUrl ?: return null
            if (raw.length > 8192) return null
            val uri = runCatching { URI(raw) }.getOrNull() ?: return null
            val expected = runCatching { URI(origin) }.getOrNull() ?: return null
            if (uri.scheme?.lowercase() != expected.scheme?.lowercase() ||
                uri.host?.lowercase() != expected.host?.lowercase() ||
                uri.port != expected.port ||
                uri.rawUserInfo != null ||
                uri.rawQuery != null ||
                uri.path != "/tickets/$id"
            ) {
                return null
            }
            val fragment = uri.rawFragment ?: return null
            if (!ACCESS_FRAGMENT_REGEX.matches(fragment)) {
                return null
            }
            return uri.toString()
        }
    }
}

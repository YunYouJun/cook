import Foundation
import os
import YunleAuth

enum YunlefunAccountError: LocalizedError {
    case invalidCallback, authorizationFailed, invalidResponse, expiredSession, secureStorage, unavailable, requiresUpdate

    var errorDescription: String? {
        switch self {
        case .invalidCallback: return "授权结果无效或已过期，请重新登录。"
        case .authorizationFailed: return "云乐坊授权未完成，请重新登录。"
        case .invalidResponse: return "登录服务返回了无效结果，请稍后重试。"
        case .expiredSession: return "登录已过期，请重新登录。"
        case .secureStorage: return "无法访问安全存储，请解锁设备后重试。"
        case .unavailable: return "暂时无法连接登录服务，请稍后重试。"
        case .requiresUpdate: return "云乐坊登录需要 iOS 17.4 或更新版本。"
        }
    }
}

enum AccountWebHandoffError: LocalizedError {
    case interrupted

    var errorDescription: String? { "账号交接暂时中断，请重试。" }
}

struct YunlefunAccount: Decodable, Equatable {
    let id: String
    let name: String?
    let username: String?
    let preferredUsername: String?
    let status: String?
    let isAnonymous: Bool?
    var picture: String? = nil

    enum CodingKeys: String, CodingKey {
        case id = "sub", name, username, preferredUsername = "preferred_username", status, picture, isAnonymous = "is_anonymous"
    }

    init(id: String, name: String?, username: String?, preferredUsername: String? = nil,
         status: String?, isAnonymous: Bool?, picture: String? = nil) {
        self.id = id
        self.name = name
        self.username = username
        self.preferredUsername = preferredUsername
        self.status = status
        self.isAnonymous = isAnonymous
        self.picture = picture
    }

    var displayName: String {
        [name, preferredUsername, username].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty } ?? "云乐坊用户"
    }

    var avatarURL: URL? {
        guard let picture, picture.count <= 2048,
              let url = URL(string: picture), url.scheme?.lowercased() == "https",
              let host = url.host, !host.isEmpty, url.user == nil, url.password == nil else { return nil }
        return url
    }

    var hasUsableStatus: Bool {
        guard let status else { return true }
        return ["DEFAULT", "ACTIVE"].contains(status.uppercased())
    }
}

struct YunlefunCredential: Codable, Equatable {
    let accessToken: String
    let refreshToken: String
    let subject: String
    let expiresAt: Date
    let deviceID: String
}

struct WeChatSignupCaptcha: Decodable {
    let image: String
    let challenge: String
}

enum WeChatSignupNext {
    case existingAccount
    case confirm(proof: String)
}

enum WeChatSignupError: LocalizedError {
    case captchaRequired, captchaInvalid, invalidOTP, restart, existingAccount, accountCreated, unconfirmed

    var errorDescription: String? {
        switch self {
        case .captchaRequired: return "请先完成图片验证。"
        case .captchaInvalid: return "图片验证码错误或已过期，请重试。"
        case .invalidOTP: return "短信验证码错误或已过期，请检查后重试。"
        case .restart: return "本次验证已过期，请重新验证手机号。"
        case .existingAccount: return "此手机号已有云乐坊账号，请登录原账号再绑定微信。"
        case .accountCreated: return "云乐坊账号已创建，但未能完成登录。请用手机号登录，再到账号页检查微信绑定。"
        case .unconfirmed: return "暂时无法确认是否开户。请先用已验证的手机号登录并检查微信绑定，或重新验证手机号。"
        }
    }
}

@MainActor
protocol YunlefunAccountServing {
    var supportsWeChatAccount: Bool { get }
    func signIn(fields: [String: String], deviceID: String) async throws -> YunlefunCredential
    func refresh(_ credential: YunlefunCredential) async throws -> YunlefunCredential
    func account(_ credential: YunlefunCredential) async throws -> YunlefunAccount
    func signOut(_ credential: YunlefunCredential) async throws
    func signInWithWeChat(code: String, deviceID: String) async throws -> YunlefunCredential
    func registerWithWeChat(proof: String, code: String, deviceID: String) async throws -> YunlefunCredential
    func bindWeChat(code: String, credential: YunlefunCredential) async throws
    func supportsAccountWebHandoff(in transport: YunlefunAccountWebHandoff.Transport) async throws -> Bool
    func approveAccountWebHandoff(fields: [String: String], credential: YunlefunCredential) async throws
}

extension YunlefunAccountServing {
    var supportsWeChatAccount: Bool { false }
    func signInWithWeChat(code: String, deviceID: String) async throws -> YunlefunCredential {
        throw WeChatAccountError.unavailable
    }
    func registerWithWeChat(proof: String, code: String, deviceID: String) async throws -> YunlefunCredential {
        throw WeChatAccountError.unavailable
    }
    func bindWeChat(code: String, credential: YunlefunCredential) async throws {
        throw WeChatAccountError.unavailable
    }
    func supportsAccountWebHandoff(in transport: YunlefunAccountWebHandoff.Transport) async throws -> Bool { false }
    func approveAccountWebHandoff(fields: [String: String], credential: YunlefunCredential) async throws {
        throw YunlefunAccountError.unavailable
    }
}

/// 仅访问固定 OAuth 2.1 HTTPS 端点（`auth.yunle.fun`），不接收重定向，不共享 Cookie，也不记录凭据。
struct YunlefunAccountService: YunlefunAccountServing {
    typealias Transport = @Sendable (URLRequest) async throws -> (Data, URLResponse)
    static let tokenURL = URL(string: YunlefunSSO.tokenEndpoint)!
    static let userinfoURL = URL(string: YunlefunSSO.userinfoEndpoint)!
    static let revokeURL = URL(string: YunlefunSSO.revokeEndpoint)!
    private static let logger = Logger(subsystem: "fun.yunle.cook", category: "account")
    private let transport: Transport

    init(transport: Transport? = nil) {
        if let transport { self.transport = transport }
        else {
            let session = SharedAuthHttpSession.ephemeral
            self.transport = { try await session.data(for: $0) }
        }
    }

    func signIn(fields: [String: String], deviceID: String) async throws -> YunlefunCredential {
        try await token(fields: fields, deviceID: deviceID, fallbackSubjectFromUserInfo: true)
    }

    func weChatSignupCaptcha(deviceID: String) async throws -> WeChatSignupCaptcha {
        throw WeChatAccountError.unavailable
    }

    func sendWeChatSignupSMS(phone: String, captcha: (challenge: String, answer: String)?,
                             deviceID: String) async throws -> String {
        throw WeChatAccountError.unavailable
    }

    func verifyWeChatSignupSMS(challenge: String, otp: String, deviceID: String) async throws -> WeChatSignupNext {
        throw WeChatAccountError.unavailable
    }

    func registerWithWeChat(proof: String, code: String, deviceID: String) async throws -> YunlefunCredential {
        throw WeChatAccountError.unavailable
    }

    func refresh(_ credential: YunlefunCredential) async throws -> YunlefunCredential {
        let next = try await token(
            fields: [
                "grant_type": "refresh_token",
                "client_id": YunlefunSSO.clientID,
                "refresh_token": credential.refreshToken,
                "resource": YunlefunSSO.resource,
            ],
            deviceID: credential.deviceID,
            fallbackRefreshToken: credential.refreshToken,
            fallbackSubjectFromUserInfo: false
        )
        guard next.subject == credential.subject else { throw YunlefunAccountError.expiredSession }
        return next
    }

    func account(_ credential: YunlefunCredential) async throws -> YunlefunAccount {
        let data = try await request(Self.userinfoURL, method: "GET", credential: credential)
        guard let user = try? JSONDecoder().decode(YunlefunAccount.self, from: data) else {
            Self.logger.error("Profile response could not be decoded")
            throw YunlefunAccountError.invalidResponse
        }
        guard !user.id.isEmpty, user.id == credential.subject, user.isAnonymous != true,
              user.hasUsableStatus else {
            let normalizedStatus = user.status?.uppercased() ?? "missing"
            let knownStatus = ["DEFAULT", "ACTIVE", "PENDING", "BLOCKED", "missing"].contains(normalizedStatus) ? normalizedStatus : "unknown"
            Self.logger.error("Profile rejected: subjectMatches=\(user.id == credential.subject), anonymous=\(user.isAnonymous == true), status=\(knownStatus, privacy: .public)")
            throw YunlefunAccountError.expiredSession
        }
        Self.logger.debug("Profile validated; statusFieldPresent=\(user.status != nil)")
        return user
    }

    func signOut(_ credential: YunlefunCredential) async throws {
        _ = try await request(
            Self.revokeURL,
            method: "POST",
            formFields: [
                "token": credential.refreshToken,
                "client_id": YunlefunSSO.clientID,
            ],
            credential: credential,
            allowedStatusCodes: [404, 405]
        )
    }

    func supportsAccountWebHandoff(in mode: YunlefunAccountWebHandoff.Transport = .inAppSafari) async throws -> Bool {
        false
    }

    func approveAccountWebHandoff(fields: [String: String], credential: YunlefunCredential) async throws {
        throw YunlefunAccountError.unavailable
    }

    private func token(
        fields: [String: String],
        deviceID: String,
        fallbackRefreshToken: String? = nil,
        fallbackSubjectFromUserInfo: Bool
    ) async throws -> YunlefunCredential {
        let data = try await request(Self.tokenURL, method: "POST", formFields: fields, deviceID: deviceID)
        guard let response = try? JSONDecoder().decode(TokenResponse.self, from: data),
              !response.accessToken.isEmpty else {
            throw YunlefunAccountError.invalidResponse
        }
        let refreshToken = response.refreshToken.flatMap { $0.isEmpty ? nil : $0 } ?? fallbackRefreshToken ?? ""
        guard !refreshToken.isEmpty else {
            throw YunlefunAccountError.invalidResponse
        }
        let expiresIn = response.expiresIn ?? 3600
        guard expiresIn > 0, expiresIn <= 31 * 86400 else {
            throw YunlefunAccountError.invalidResponse
        }
        let expiresAt = Date().addingTimeInterval(expiresIn)

        if let resolvedSubject = Self.nonEmpty(response.subject)
            ?? response.idToken.flatMap(Self.jwtSubject)
            ?? Self.jwtSubject(response.accessToken) {
            return YunlefunCredential(
                accessToken: response.accessToken,
                refreshToken: refreshToken,
                subject: resolvedSubject,
                expiresAt: expiresAt,
                deviceID: deviceID
            )
        }

        guard fallbackSubjectFromUserInfo else {
            throw YunlefunAccountError.invalidResponse
        }

        let probeCredential = YunlefunCredential(
            accessToken: response.accessToken,
            refreshToken: refreshToken,
            subject: "",
            expiresAt: expiresAt,
            deviceID: deviceID
        )
        let profileData = try await request(Self.userinfoURL, method: "GET", credential: probeCredential)
        guard let user = try? JSONDecoder().decode(YunlefunAccount.self, from: profileData),
              !user.id.isEmpty, user.isAnonymous != true, user.hasUsableStatus else {
            throw YunlefunAccountError.invalidResponse
        }
        return YunlefunCredential(
            accessToken: response.accessToken,
            refreshToken: refreshToken,
            subject: user.id,
            expiresAt: expiresAt,
            deviceID: deviceID
        )
    }

    private func request(
        _ url: URL,
        method: String = "POST",
        formFields: [String: String]? = nil,
        credential: YunlefunCredential? = nil,
        deviceID: String? = nil,
        timeout: TimeInterval? = nil,
        allowedStatusCodes: Set<Int> = []
    ) async throws -> Data {
        var request = URLRequest(url: url)
        if let timeout { request.timeoutInterval = timeout }
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        request.setValue(deviceID ?? credential?.deviceID, forHTTPHeaderField: "x-device-id")
        if let credential { request.setValue("Bearer \(credential.accessToken)", forHTTPHeaderField: "Authorization") }
        if let formFields {
            var components = URLComponents()
            components.queryItems = formFields
                .sorted { $0.key < $1.key }
                .map { URLQueryItem(name: $0.key, value: $0.value) }
            request.httpBody = Data((components.percentEncodedQuery ?? "").utf8)
            request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        }
        let (data, response) = try await transport(request)
        guard let http = response as? HTTPURLResponse, http.url == url,
              data.count < 256 * 1024 else {
            throw YunlefunAccountError.invalidResponse
        }
        guard (200..<300).contains(http.statusCode) || allowedStatusCodes.contains(http.statusCode) else {
            let failure = try? JSONDecoder().decode(ServiceFailure.self, from: data)
            Self.logger.error("Account endpoint \(url.path, privacy: .public) returned HTTP \(http.statusCode)")
            if http.statusCode == 401 || ["invalid_grant", "invalid_token", "unauthenticated", "user_not_found", "user_disabled"].contains(failure?.error ?? "") {
                throw YunlefunAccountError.expiredSession
            }
            throw YunlefunAccountError.unavailable
        }
        return data
    }

    private static func jwtSubject(_ token: String) -> String? {
        let segments = token.split(separator: ".", omittingEmptySubsequences: false)
        guard segments.count == 3,
              let data = PkceUtils.decodeBase64URL(String(segments[1])),
              let payload = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let sub = nonEmpty(payload["sub"] as? String) else {
            return nil
        }
        return sub
    }

    private static func nonEmpty(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }

    private struct TokenResponse: Decodable {
        let accessToken: String
        let refreshToken: String?
        let idToken: String?
        let subject: String?
        let expiresIn: TimeInterval?
        enum CodingKeys: String, CodingKey {
            case accessToken = "access_token"
            case refreshToken = "refresh_token"
            case idToken = "id_token"
            case subject = "sub"
            case expiresIn = "expires_in"
        }
    }

    private struct ServiceFailure: Decodable {
        let error: String?
        let reason: String?
    }
}

import Darwin
import Foundation
import YunleAuth

/// 对齐 OAuth 2.1 + PKCE 协议（`auth.yunle.fun` / `cook-ios`）；不接收 URL 中的会话或长期凭据。
struct YunlefunSSO {
    static let issuer = "https://auth.yunle.fun/api/auth"
    static let authorizeEndpoint = "\(issuer)/oauth2/authorize"
    static let tokenEndpoint = "\(issuer)/oauth2/token"
    static let userinfoEndpoint = "\(issuer)/oauth2/userinfo"
    static let revokeEndpoint = "\(issuer)/oauth2/revoke"
    static let appAuthorizeEndpoint = "https://auth.yunle.fun/auth/app"
    static let clientID = "cook-ios"
    static let resource = "https://api.yunle.fun"
    static let callbackHost = "cook.yunyoujun.cn"
    static let callbackPath = "/auth/native-callback"
    static let redirectURI = "https://\(callbackHost)\(callbackPath)"
    static let scope = "openid profile email offline_access"
    static let lifetime: TimeInterval = 600

    let nonce: String
    let verifier: String
    let createdAt: Date
    let prompt: String?

    var state: String { nonce }

    init(now: Date = Date(), prompt: String? = "login select_account") throws {
        nonce = try Self.randomToken()
        verifier = try Self.randomToken()
        createdAt = now
        self.prompt = prompt
    }

    var authorizationURL: URL { authorizationURL(endpoint: Self.authorizeEndpoint) }
    var appAuthorizationURL: URL { authorizationURL(endpoint: Self.appAuthorizeEndpoint) }

    private func authorizationURL(endpoint: String) -> URL {
        var url = URLComponents(string: endpoint)!
        var items = [
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "client_id", value: Self.clientID),
            URLQueryItem(name: "redirect_uri", value: Self.redirectURI),
            URLQueryItem(name: "scope", value: Self.scope),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "code_challenge", value: PkceUtils.sha256Base64URL(Data(verifier.utf8))),
            URLQueryItem(name: "code_challenge_method", value: "S256"),
            URLQueryItem(name: "resource", value: Self.resource),
        ]
        if let prompt, !prompt.isEmpty {
            items.append(URLQueryItem(name: "prompt", value: prompt))
        }
        url.queryItems = items
        return url.url!
    }

    static func isCallback(_ url: URL) -> Bool {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return false }
        return parts.scheme == "https"
            && parts.host == callbackHost
            && parts.path == callbackPath
            && parts.user == nil
            && parts.password == nil
            && parts.port == nil
    }

    enum Callback {
        case authorized([String: String])
        case denied
        case selectAccountOnWeb
    }

    func callbackResult(_ callback: URL, now: Date = Date()) throws -> Callback {
        guard now >= createdAt, now.timeIntervalSince(createdAt) < Self.lifetime,
              Self.isCallback(callback),
              let parts = URLComponents(url: callback, resolvingAgainstBaseURL: false),
              parts.fragment == nil else {
            throw YunlefunAccountError.invalidCallback
        }
        let items = parts.queryItems ?? []
        var values: [String: String] = [:]
        for item in items {
            guard let value = item.value else { throw YunlefunAccountError.invalidCallback }
            if values[item.name] != nil {
                throw YunlefunAccountError.invalidCallback
            }
            values[item.name] = value
        }
        for forbidden in ["access_token", "refresh_token", "id_token", "ticket", "session"] {
            if values[forbidden] != nil { throw YunlefunAccountError.invalidCallback }
        }
        if let iss = values["iss"], iss != Self.issuer {
            throw YunlefunAccountError.invalidCallback
        }
        guard values["state"] == state else {
            throw YunlefunAccountError.invalidCallback
        }
        if let error = values["error"] {
            guard values["code"] == nil else { throw YunlefunAccountError.invalidCallback }
            if error == "access_denied" { return .denied }
            if error == "account_selection_required" { return .selectAccountOnWeb }
            throw YunlefunAccountError.authorizationFailed
        }
        guard let code = values["code"],
              code.range(of: #"\A[A-Za-z0-9._~-]{8,2048}\z"#, options: .regularExpression) != nil else {
            throw YunlefunAccountError.invalidCallback
        }
        return .authorized([
            "grant_type": "authorization_code",
            "client_id": Self.clientID,
            "redirect_uri": Self.redirectURI,
            "code": code,
            "code_verifier": verifier,
            "resource": Self.resource,
        ])
    }

    func exchangeFields(callback: URL, now: Date = Date()) throws -> [String: String] {
        switch try callbackResult(callback, now: now) {
        case .authorized(let fields): return fields
        case .denied: throw CancellationError()
        case .selectAccountOnWeb: throw YunlefunAccountError.authorizationFailed
        }
    }

    static func randomToken() throws -> String {
        do {
            return try PkceUtils.generateRandomToken(byteCount: 32)
        } catch {
            throw YunlefunAccountError.secureStorage
        }
    }
}

/// Website entry & fallback recovery URLs for account management.
struct YunlefunAccountWebHandoff {
    static let issuerOrigin = "https://www.yunle.fun"
    static let settingsURL = URL(string: "\(issuerOrigin)/settings?tab=account")!
    static let endpoint = URL(string: "\(issuerOrigin)/api/session/cook-handoff")!
    static let lifetime: TimeInterval = 45

    enum Transport {
        case inAppSafari
        case systemBrowser
    }

    struct BrowserCompletion {
        let approvalFields: [String: String]
        let destination: BrowserDestination
    }

    struct BrowserDestination: Codable, Equatable {
        let request: String
        let binding: String

        var url: URL? {
            guard YunlefunAccountWebHandoff.isBinding(request),
                  YunlefunAccountWebHandoff.isBinding(binding) else { return nil }
            var page = URLComponents(string: YunlefunAccountWebHandoff.issuerOrigin + "/auth/cook-account")!
            page.queryItems = [.init(name: "request", value: request), .init(name: "binding", value: binding)]
            return page.url
        }
    }

    struct Validity: Codable, Equatable {
        let createdAt: Date
        let startedAt: UInt64

        init(now: Date, uptime: UInt64 = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) {
            createdAt = now
            startedAt = uptime
        }

        func remaining(at date: Date = .now, uptime: UInt64 = clock_gettime_nsec_np(CLOCK_MONOTONIC_RAW)) -> TimeInterval {
            let wallAge = date.timeIntervalSince(createdAt)
            guard wallAge >= 0, uptime >= startedAt else { return 0 }
            let elapsed = TimeInterval(uptime - startedAt) / 1_000_000_000
            return max(0, YunlefunAccountWebHandoff.lifetime - max(wallAge, elapsed))
        }
    }

    private let verifier: String
    private let request: String
    let validity: Validity

    init(now: Date = Date()) throws {
        verifier = try YunlefunSSO.randomToken()
        request = PkceUtils.sha256Base64URL(Data(verifier.utf8))
        validity = Validity(now: now)
    }

    var startURL: URL {
        startURL(transport: .inAppSafari)
    }

    var systemBrowserStartURL: URL {
        startURL(transport: .systemBrowser)
    }

    private func startURL(transport: Transport) -> URL {
        var parts = URLComponents(url: Self.endpoint, resolvingAgainstBaseURL: false)!
        parts.queryItems = [.init(name: "request", value: request)]
        if transport == .systemBrowser {
            parts.queryItems?.append(.init(name: "transport", value: "browser"))
        }
        return parts.url!
    }

    func approvalFields(for redirect: URL, now: Date = Date()) -> [String: String]? {
        let prefix = "\(Self.endpoint.path)/\(request)/"
        guard isCurrent(at: now),
              let parts = URLComponents(url: redirect, resolvingAgainstBaseURL: false),
              parts.scheme == "https", parts.host == Self.endpoint.host,
              parts.user == nil, parts.password == nil, parts.port == nil, parts.fragment == nil, parts.query == nil,
              parts.percentEncodedPath.hasPrefix(prefix) else { return nil }
        let binding = String(parts.percentEncodedPath.dropFirst(prefix.count))
        guard Self.isBinding(binding) else { return nil }
        return approvalFields(binding: binding)
    }

    func systemBrowserCompletion(for callback: URL, now: Date = Date()) -> BrowserCompletion? {
        let prefix = "cook_handoff=\(request)."
        guard isCurrent(at: now), YunlefunSSO.isCallback(callback),
              let parts = URLComponents(url: callback, resolvingAgainstBaseURL: false),
              parts.percentEncodedQuery == nil || parts.percentEncodedQuery == "platform=native",
              let fragment = parts.percentEncodedFragment,
              fragment.hasPrefix(prefix) else { return nil }
        let binding = String(fragment.dropFirst(prefix.count))
        guard Self.isBinding(binding) else { return nil }
        return BrowserCompletion(approvalFields: approvalFields(binding: binding),
                                 destination: BrowserDestination(request: request, binding: binding))
    }

    func isCurrent(at date: Date = .now) -> Bool {
        validity.remaining(at: date) > 0
    }

    private static func isBinding(_ value: String) -> Bool {
        value.range(of: #"\A[a-zA-Z0-9_-]{43}\z"#, options: .regularExpression) != nil
    }

    private func approvalFields(binding: String) -> [String: String] {
        ["action": "approveCookWebHandoff", "clientId": YunlefunSSO.clientID,
         "verifier": verifier, "binding": binding]
    }
}

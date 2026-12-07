import CookCore
import CryptoKit
import Foundation
import YunleAuth

enum UserDataSyncFailure: LocalizedError, Equatable {
    case loginRequired, accessTokenRejected, membershipRequired, unavailable, invalidResponse, localStorage
    var errorDescription: String? {
        switch self {
        case .loginRequired, .accessTokenRejected: return "请重新登录后同步，离线记录已保留。"
        case .membershipRequired: return "跨平台同步需要有效的云乐坊会员，已有记录仍可在本机使用。"
        case .unavailable: return "暂时无法同步，恢复联网后会重试。"
        case .invalidResponse: return "同步服务或数据版本暂不兼容，已停止覆盖，请稍后重试。"
        case .localStorage: return "账号记录未能保存，原有数据已保留。请检查设备储存空间。"
        }
    }
}

@MainActor
protocol UserDataSyncServing {
    func checkAccess(credential: YunlefunCredential) async throws
    func sync(_ document: UserDataDocument, credential: YunlefunCredential) async throws -> UserDataDocument
}

/// Authenticated Cook API for cross-device user data.
struct UserDataSyncService: UserDataSyncServing {
    typealias Transport = @Sendable (URLRequest) async throws -> (Data, URLResponse)
    nonisolated static let endpoint = URL(string: "https://api.yunle.fun/v1/cook/user-data")!
    nonisolated static let capabilitiesEndpoint = endpoint.appendingPathComponent("capabilities")
    nonisolated static let syncEndpoint = endpoint.appendingPathComponent("sync")
    private let transport: Transport

    init(transport: Transport? = nil) {
        if let transport { self.transport = transport }
        else {
            let session = SharedAuthHttpSession.ephemeral
            self.transport = { try await session.data(for: $0) }
        }
    }

    func checkAccess(credential: YunlefunCredential) async throws {
        _ = try await request(method: "GET", url: Self.capabilitiesEndpoint, jsonFields: nil, credential: credential)
    }

    func sync(_ document: UserDataDocument, credential: YunlefunCredential) async throws -> UserDataDocument {
        try document.validate()
        let object = try JSONSerialization.jsonObject(with: JSONEncoder().encode(document))
        let body = try await request(method: "POST", url: Self.syncEndpoint, jsonFields: ["document": object], credential: credential)
        guard let value = body["document"] else { throw UserDataSyncFailure.invalidResponse }
        do { return try UserDataDocument.decode(JSONSerialization.data(withJSONObject: value)) }
        catch { throw UserDataSyncFailure.invalidResponse }
    }

    private func request(method: String, url: URL, jsonFields: [String: Any]?, credential: YunlefunCredential) async throws -> [String: Any] {
        try Task.checkCancellation()
        guard credential.expiresAt > Date(), !credential.subject.isEmpty, !credential.accessToken.isEmpty,
              credential.accessToken.utf8.count <= 16_384,
              credential.accessToken.unicodeScalars.allSatisfy({ (33...126).contains($0.value) }) else { throw UserDataSyncFailure.loginRequired }
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        request.setValue("Bearer \(credential.accessToken)", forHTTPHeaderField: "Authorization")
        let ownerDigest = SHA256.hash(data: Data(credential.subject.utf8)).map { String(format: "%02x", $0) }.joined()
        request.setValue(ownerDigest, forHTTPHeaderField: "X-Cook-Owner-Digest")
        if let jsonFields {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: jsonFields)
        }
        let (data, response) = try await transport(request)
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse, http.url == url, data.count <= 300 * 1024,
              !(300..<400).contains(http.statusCode) else { throw UserDataSyncFailure.invalidResponse }
        if http.statusCode == 408 || http.statusCode == 429 || (500..<600).contains(http.statusCode) {
            throw UserDataSyncFailure.unavailable
        }
        let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        let code = body?["code"] as? String
        if code == "SESSION_CHANGED" { throw UserDataSyncFailure.loginRequired }
        if http.statusCode == 401 || code == "LOGIN_REQUIRED" { throw UserDataSyncFailure.accessTokenRejected }
        guard let body else { throw UserDataSyncFailure.invalidResponse }
        if code == "MEMBERSHIP_REQUIRED" { throw UserDataSyncFailure.membershipRequired }
        if ["INVALID_REMOTE", "INVALID_DOCUMENT", "DOCUMENT_LIMIT", "UNKNOWN_ACTION"].contains(code ?? "") {
            throw UserDataSyncFailure.invalidResponse
        }
        guard (200..<300).contains(http.statusCode), body["ok"] as? Bool == true else { throw UserDataSyncFailure.unavailable }
        guard body["protocolVersion"] as? Int == 2 else { throw UserDataSyncFailure.invalidResponse }
        return body
    }
}

import CookCore
import CoreFoundation
import Foundation
import YunleAuth

enum MembershipPlan: String, CaseIterable, Identifiable {
    case month, year, subscriptionMonth, subscriptionYear
    var id: String { "fun.yunle.cook." + suffix }
    private var suffix: String {
        switch self {
        case .month: return "member_month"
        case .year: return "member_year"
        case .subscriptionMonth: return "subscription_month"
        case .subscriptionYear: return "subscription_year"
        }
    }
    var renews: Bool { self == .subscriptionMonth || self == .subscriptionYear }
    var kind: MembershipProductKind { renews ? .autoRenewable : .nonRenewing }
    static var catalog: [String: MembershipProductKind] {
        Dictionary(uniqueKeysWithValues: allCases.map { ($0.id, $0.kind) })
    }
}

enum MembershipServiceFailure: Error { case unavailable, invalidResponse, notReady }

@MainActor protocol MembershipServicing: MembershipSettling {
    func supportedProducts(for identity: MembershipPurchaseIdentity) async throws -> Set<String>
}

/// Official authenticated `api.yunle.fun` REST API. No browser SDK envelopes, cookies,
/// client UID authorization or CloudBase gateway endpoints.
@MainActor final class MembershipService: MembershipServicing {
    typealias Transport = @Sendable (URLRequest) async throws -> (Data, URLResponse)
    let environment: MembershipStoreEnvironment
    private let accounts: YunlefunAccountStore
    private let purchasesEnabled: Bool
    private let transport: Transport
    private let onProductionEntitlement: @MainActor (MembershipEntitlement) -> Void
    private static let apiBase = URL(string: "https://api.yunle.fun")!

    init(accounts: YunlefunAccountStore, purchasesEnabled: Bool,
         environment: MembershipStoreEnvironment? = nil, transport: Transport? = nil,
         onProductionEntitlement: @escaping @MainActor (MembershipEntitlement) -> Void = { _ in }) {
        self.accounts = accounts; self.purchasesEnabled = purchasesEnabled
        self.onProductionEntitlement = onProductionEntitlement
        self.environment = environment ?? (Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt" ? .sandbox : .production)
        if let transport { self.transport = transport }
        else {
            let session = SharedAuthHttpSession.ephemeral
            self.transport = { try await session.data(for: $0) }
        }
    }

    static func identity(accounts: YunlefunAccountStore) -> MembershipPurchaseIdentity? {
        guard let account = accounts.account else { return nil }
        return MembershipPurchaseIdentity(userID: account.id, sessionID: accounts.sessionRevision,
                                          accountToken: MembershipAccountToken.forUser(account.id))
    }

    func entitlement(for identity: MembershipPurchaseIdentity) async throws -> MembershipEntitlement {
        guard environment != .xcode else { throw MembershipServiceFailure.notReady }
        let body = try await request("GET", path: "/v1/account/me", identity: identity)
        if environment == .sandbox || body["ledgerEnvironment"] != nil { try requireLane(body) }
        guard let membership = body["membership"] as? [String: Any], let activeValue = membership["isActive"] as? NSNumber,
              CFGetTypeID(activeValue) == CFBooleanGetTypeID() else {
            throw MembershipServiceFailure.invalidResponse
        }
        let active = activeValue.boolValue
        if let value = membership["expireAt"] as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() {
            throw MembershipServiceFailure.invalidResponse
        }
        guard membership["expireAt"] == nil || membership["expireAt"] is NSNull || membership["expireAt"] is NSNumber else {
            throw MembershipServiceFailure.invalidResponse
        }
        let milliseconds = (membership["expireAt"] as? NSNumber)?.doubleValue
        guard milliseconds.map({ $0.isFinite && (0...253_402_300_799_000).contains($0) }) ?? true,
              !active || milliseconds.map({ $0 > 0 }) == true else { throw MembershipServiceFailure.invalidResponse }
        let entitlement = MembershipEntitlement(userID: identity.userID,
                                                expiresAt: active ? milliseconds.map { Date(timeIntervalSince1970: $0 / 1000) } : nil)
        if environment == .production { onProductionEntitlement(entitlement) }
        return entitlement
    }

    func supportedProducts(for identity: MembershipPurchaseIdentity) async throws -> Set<String> {
        guard purchasesEnabled, environment != .xcode else { return [] }
        let body = try await request("GET", path: "/v1/payments/apple/capabilities", identity: identity)
        try requireLane(body)
        guard let app = body["application"] as? String, app == "cook" || app == "fun.yunle.cook",
              body["bundleId"] as? String == "fun.yunle.cook",
              let products = body["products"] as? [[String: String]],
              products.count <= MembershipPlan.allCases.count else { throw MembershipServiceFailure.invalidResponse }
        var accepted = Set<String>()
        for product in products {
            guard let id = product["id"], let plan = MembershipPlan.allCases.first(where: { $0.id == id }),
                  product["kind"] == (plan.renews ? "autoRenewable" : "nonRenewing"),
                  accepted.insert(id).inserted else { throw MembershipServiceFailure.invalidResponse }
        }
        return accepted
    }

    func preparePurchase(productID: String, for identity: MembershipPurchaseIdentity) async throws {
        guard try await supportedProducts(for: identity).contains(productID) else { throw MembershipServiceFailure.notReady }
    }

    func settle(_ transaction: MembershipTransaction, for identity: MembershipPurchaseIdentity) async throws -> MembershipSettlementReceipt {
        guard purchasesEnabled, environment != .xcode, transaction.environment == environment,
              MembershipPlan.catalog[transaction.productID] != nil,
              transaction.accountToken == identity.accountToken else { throw MembershipServiceFailure.notReady }
        let body = try await request("POST", path: "/v1/payments/apple/purchases/verify",
                                     fields: ["transactionId": transaction.id], identity: identity)
        try requireLane(body)
        guard let app = body["application"] as? String, app == "cook" || app == "fun.yunle.cook",
              body["bundleId"] as? String == "fun.yunle.cook", body["outTradeNo"] as? String == "iap_" + transaction.id,
              Self.isTrue(body["granted"]) || Self.isTrue(body["alreadyProcessed"]) || Self.isTrue(body["revoked"]) else {
            throw MembershipServiceFailure.invalidResponse
        }
        return MembershipSettlementReceipt(transactionID: transaction.id, environment: environment, confirmed: true)
    }

    private static func isTrue(_ value: Any?) -> Bool {
        guard let value = value as? NSNumber, CFGetTypeID(value) == CFBooleanGetTypeID() else { return false }
        return value.boolValue
    }

    private func requireLane(_ value: [String: Any]) throws {
        guard value["ledgerEnvironment"] as? String == (environment == .sandbox ? "Sandbox" : "Production") else {
            throw MembershipPurchaseFailure.environmentMismatch
        }
    }

    private func request(_ method: String, path: String, fields: [String: Any]? = nil,
                         identity: MembershipPurchaseIdentity) async throws -> [String: Any] {
        guard Self.identity(accounts: accounts) == identity else { throw MembershipPurchaseFailure.accountChanged }
        let credential = try await accounts.credentialForRequest()
        guard credential.subject == identity.userID, Self.identity(accounts: accounts) == identity,
              !credential.accessToken.isEmpty, credential.accessToken.utf8.count <= 16_384,
              credential.accessToken.unicodeScalars.allSatisfy({ (33...126).contains($0.value) }) else {
            throw MembershipPurchaseFailure.accountChanged
        }
        let url = Self.apiBase.appendingPathComponent(path.trimmingCharacters(in: CharacterSet(charactersIn: "/")))
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.setValue("Bearer \(credential.accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        if let fields {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONSerialization.data(withJSONObject: fields)
        }
        let (data, response) = try await transport(request)
        try Task.checkCancellation()
        guard Self.identity(accounts: accounts) == identity else { throw MembershipPurchaseFailure.accountChanged }
        guard let http = response as? HTTPURLResponse, http.url == url, data.count <= 256 * 1024,
              (200..<300).contains(http.statusCode),
              let body = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              body["code"] == nil else { throw MembershipServiceFailure.unavailable }
        return body
    }
}

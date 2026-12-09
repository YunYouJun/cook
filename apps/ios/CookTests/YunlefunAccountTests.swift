import CryptoKit
import Foundation
import XCTest
import YunleAuth
@testable import Cook

private func callback(
    _ transaction: YunlefunSSO,
    changes: [String: String?] = [:],
    redirect: String = YunlefunSSO.redirectURI
) throws -> URL {
    var params: [String: String] = [
        "state": transaction.state,
        "iss": YunlefunSSO.issuer,
        "code": String(repeating: "a", count: 43),
    ]
    for (key, value) in changes {
        if let value { params[key] = value }
        else { params.removeValue(forKey: key) }
    }
    var components = URLComponents(string: redirect)!
    var items = components.queryItems ?? []
    for (key, value) in params.sorted(by: { $0.key < $1.key }) {
        items.append(URLQueryItem(name: key, value: value))
    }
    components.queryItems = items
    return components.url!
}

final class YunlefunSSOTests: XCTestCase {
    func testRequestUsesRegistryBindingAndS256() throws {
        let transaction = try YunlefunSSO()
        let url = URLComponents(url: transaction.authorizationURL, resolvingAgainstBaseURL: false)!
        let query = Dictionary(uniqueKeysWithValues: url.queryItems!.map { ($0.name, $0.value!) })
        XCTAssertEqual(url.scheme, "https")
        XCTAssertEqual(url.host, "auth.yunle.fun")
        XCTAssertEqual(url.path, "/api/auth/oauth2/authorize")
        let app = URLComponents(url: transaction.appAuthorizationURL, resolvingAgainstBaseURL: false)!
        XCTAssertEqual(app.host, "auth.yunle.fun")
        XCTAssertEqual(app.path, "/auth/app")
        XCTAssertEqual(app.queryItems, url.queryItems)
        XCTAssertEqual(query["response_type"], "code")
        XCTAssertEqual(query["client_id"], "cook-ios")
        XCTAssertEqual(query["redirect_uri"], YunlefunSSO.redirectURI)
        XCTAssertEqual(query["scope"], "openid profile email offline_access")
        XCTAssertEqual(query["resource"], "https://api.yunle.fun")
        XCTAssertEqual(query["prompt"], "login select_account")
        XCTAssertEqual(query["redirect_uri"], "https://cook.yunyoujun.cn/auth/native-callback")
        XCTAssertEqual(query["state"], transaction.state)
        XCTAssertEqual(query["code_challenge_method"], "S256")
        let challenge = Data(SHA256.hash(data: Data(transaction.verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        XCTAssertEqual(query["code_challenge"], challenge)
        XCTAssertNotEqual(query["code_challenge"], transaction.verifier)
        XCTAssertEqual(transaction.nonce.count, 43)
        XCTAssertNotEqual(transaction.nonce, try YunlefunSSO().nonce)
    }

    func testValidCallbackOnlyExchangesCodeAndOriginalBinding() throws {
        let transaction = try YunlefunSSO()
        let fields = try transaction.exchangeFields(callback: callback(transaction))
        XCTAssertEqual(fields["grant_type"], "authorization_code")
        XCTAssertEqual(fields["client_id"], "cook-ios")
        XCTAssertEqual(fields["code_verifier"], transaction.verifier)
        XCTAssertEqual(fields["redirect_uri"], YunlefunSSO.redirectURI)
        XCTAssertEqual(fields["resource"], "https://api.yunle.fun")
        XCTAssertNil(fields["uid"])
    }

    func testRejectsWrongOriginQueryIssuerNonceAndEmbeddedTokens() throws {
        let transaction = try YunlefunSSO()
        for redirect in ["http://cook.yunyoujun.cn/auth/native-callback",
                         "https://evil.example/auth/native-callback",
                         "https://cook.yunyoujun.cn/auth/callback",
                         "https://cook.yunyoujun.cn/other/callback",
                         "https://cook.yunyoujun.cn/auth/native-callback#fragment"] {
            XCTAssertThrowsError(try transaction.exchangeFields(callback: callback(transaction, redirect: redirect)))
        }
        for changes: [String: String?] in [
            ["state": "wrong"],
            ["iss": "https://evil.example"],
            ["code": "short"],
            ["access_token": "secret"],
            ["refresh_token": "secret"],
            ["id_token": "secret"],
            ["ticket": "secret"],
            ["session": "secret"],
        ] {
            XCTAssertThrowsError(try transaction.exchangeFields(callback: callback(transaction, changes: changes)))
        }
    }

    func testRejectsExpiredFutureAndPreviousAttemptCallbacks() throws {
        let now = Date()
        let transaction = try YunlefunSSO(now: now)
        let url = try callback(transaction)
        XCTAssertThrowsError(try transaction.exchangeFields(callback: url, now: now.addingTimeInterval(600)))
        XCTAssertThrowsError(try transaction.exchangeFields(callback: url, now: now.addingTimeInterval(-1)))
        XCTAssertThrowsError(try YunlefunSSO().exchangeFields(callback: url))
        XCTAssertThrowsError(try transaction.exchangeFields(callback: URL(string: url.absoluteString + "&state=duplicate")!))
    }

    func testDeniedAuthorizationIsCancellation() throws {
        let transaction = try YunlefunSSO()
        XCTAssertThrowsError(try transaction.exchangeFields(callback: callback(transaction, changes: ["code": nil, "error": "access_denied"]))) {
            XCTAssertTrue($0 is CancellationError)
        }
    }

    func testWebsiteHandoffOnlyApprovesItsOwnFirstPartyBrowserRedirect() throws {
        let now = Date()
        let handoff = try YunlefunAccountWebHandoff(now: now)
        let start = try XCTUnwrap(URLComponents(url: handoff.startURL, resolvingAgainstBaseURL: false))
        let challenge = try XCTUnwrap(start.queryItems?.first?.value)
        let binding = String(repeating: "b", count: 43)
        let path = "/api/session/cook-handoff/\(challenge)/\(binding)"
        let authorized = URL(string: "https://www.yunle.fun" + path)!
        let fields = try XCTUnwrap(handoff.approvalFields(for: authorized, now: now))
        let verifier = try XCTUnwrap(fields["verifier"])
        let expected = Data(SHA256.hash(data: Data(verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
        XCTAssertEqual(challenge, expected)
        XCTAssertEqual(fields, ["action": "approveCookWebHandoff", "clientId": "cook-ios",
                                "verifier": verifier, "binding": binding])
        XCTAssertFalse(handoff.startURL.absoluteString.contains(verifier))
        XCTAssertNil(handoff.approvalFields(for: authorized, now: now.addingTimeInterval(45)))
        XCTAssertNil(try YunlefunAccountWebHandoff(now: now).approvalFields(for: authorized, now: now))
        for invalid in ["https://elsewhere.example" + path,
                        authorized.absoluteString + "?next=/settings",
                        authorized.absoluteString + "#fragment",
                        authorized.absoluteString + "/" + binding] {
            XCTAssertNil(handoff.approvalFields(for: URL(string: invalid)!, now: now))
        }
    }

    func testSystemBrowserHandoffOnlyResumesTheBrowserBoundToThisAttempt() throws {
        let now = Date()
        let handoff = try YunlefunAccountWebHandoff(now: now)
        let start = try XCTUnwrap(URLComponents(url: handoff.systemBrowserStartURL, resolvingAgainstBaseURL: false))
        let request = try XCTUnwrap(start.queryItems?.first(where: { $0.name == "request" })?.value)
        XCTAssertEqual(start.queryItems?.first(where: { $0.name == "transport" })?.value, "browser")
        let binding = String(repeating: "b", count: 43)
        let callback = "\(YunlefunSSO.redirectURI)#cook_handoff=\(request).\(binding)"
        let result = try XCTUnwrap(handoff.systemBrowserCompletion(for: URL(string: callback)!, now: now))
        let verifier = try XCTUnwrap(result.approvalFields["verifier"])
        let safari = URL(string: "https://www.yunle.fun/api/session/cook-handoff/\(request)/\(binding)")!
        XCTAssertEqual(result.approvalFields, handoff.approvalFields(for: safari, now: now))
        let url = try XCTUnwrap(result.destination.url)
        XCTAssertEqual(url.absoluteString, "https://www.yunle.fun/auth/cook-account?request=\(request)&binding=\(binding)")
        XCTAssertFalse(start.string!.contains(verifier))
        XCTAssertFalse(url.absoluteString.contains(verifier))
        XCTAssertNil(handoff.approvalFields(for: URL(string: callback)!, now: now))
        XCTAssertNil(handoff.systemBrowserCompletion(for: safari, now: now))
        XCTAssertNil(handoff.systemBrowserCompletion(for: URL(string: callback)!, now: now.addingTimeInterval(45)))
        XCTAssertNil(try YunlefunAccountWebHandoff(now: now).systemBrowserCompletion(for: URL(string: callback)!, now: now))
        for invalid in [
            callback.replacingOccurrences(of: "cook.yunyoujun.cn", with: "elsewhere.example"),
            callback.replacingOccurrences(of: "#", with: "?next=https://elsewhere.example#"),
            callback + ".extra",
            callback.replacingOccurrences(of: "cook_handoff=", with: "ylf_sso="),
        ] {
            XCTAssertNil(handoff.systemBrowserCompletion(for: URL(string: invalid)!, now: now))
        }
    }

    func testWebsiteHandoffDeadlineCannotBeExtendedByChangingTheSystemClock() {
        let now = Date()
        let validity = YunlefunAccountWebHandoff.Validity(now: now, uptime: 60_000_000_000)
        XCTAssertEqual(validity.remaining(at: now.addingTimeInterval(10), uptime: 80_000_000_000), 25)
        XCTAssertEqual(validity.remaining(at: now.addingTimeInterval(10), uptime: 105_000_000_000), 0)
        XCTAssertEqual(validity.remaining(at: now.addingTimeInterval(45), uptime: 80_000_000_000), 0)
        XCTAssertEqual(validity.remaining(at: now.addingTimeInterval(-1), uptime: 80_000_000_000), 0)
        XCTAssertEqual(validity.remaining(at: now, uptime: 1_000_000_000), 0)
    }
}

@MainActor
private final class AccountServiceStub: YunlefunAccountServing {
    var supportsWeChatAccount = true
    var credential = YunlefunCredential(accessToken: "access", refreshToken: "refresh", subject: "user-1",
                                       expiresAt: Date().addingTimeInterval(3600), deviceID: "installation")
    var user = YunlefunAccount(id: "user-1", name: "云游君", username: nil, status: "ACTIVE", isAnonymous: false)
    var refreshCount = 0
    var signInCount = 0
    var signOutCount = 0
    var failure: Error?
    var profileFailure: Error?
    var onRefresh: (() -> Void)?
    var websiteApprovals: [([String: String], YunlefunCredential)] = []
    var onWebsiteApproval: (() async throws -> Void)?
    var weChatSignInCount = 0
    var weChatBindingCount = 0
    var boundSubject: String?
    func signIn(fields: [String: String], deviceID: String) async throws -> YunlefunCredential {
        signInCount += 1
        if let failure { throw failure }
        return credential
    }
    func refresh(_ credential: YunlefunCredential) async throws -> YunlefunCredential {
        refreshCount += 1
        if let failure { throw failure }
        onRefresh?()
        return self.credential
    }
    func account(_ credential: YunlefunCredential) async throws -> YunlefunAccount {
        if let profileFailure { throw profileFailure }
        if let failure { throw failure }
        return user
    }
    func signOut(_ credential: YunlefunCredential) async throws {
        signOutCount += 1
        if let failure { throw failure }
    }
    func signInWithWeChat(code: String, deviceID: String) async throws -> YunlefunCredential {
        weChatSignInCount += 1
        if let failure { throw failure }
        return credential
    }
    func bindWeChat(code: String, credential: YunlefunCredential) async throws {
        weChatBindingCount += 1
        boundSubject = credential.subject
    }
    func approveAccountWebHandoff(fields: [String: String], credential: YunlefunCredential) async throws {
        websiteApprovals.append((fields, credential))
        try await onWebsiteApproval?()
    }
}

@MainActor
private final class WeChatAuthorizationStub: WeChatAuthorizing {
    var isAvailable = true
    var cancelled = false
    var count = 0
    func authorize() async throws -> String {
        count += 1
        if cancelled { throw CancellationError() }
        return "wechat-code"
    }
    func handle(_ url: URL) -> Bool { false }
    func handle(_ activity: NSUserActivity) -> Bool { false }
}

@MainActor
private final class AuthorizationStub: YunlefunAuthorizing {
    var cancelled = false
    var invalid = false
    var transactions: [YunlefunSSO] = []
    func authorize(_ transaction: YunlefunSSO) async throws -> URL {
        transactions.append(transaction)
        if cancelled { throw CancellationError() }
        return try callback(transaction, changes: invalid ? ["state": "forged"] : [:])
    }
    func cancel() { cancelled = true }
}

@MainActor
final class YunlefunAppAuthorizationTests: XCTestCase {
    func testUnavailableAppFallsBackToExistingWebAuthorization() async throws {
        let service = AccountServiceStub()
        let browser = AuthorizationStub()
        var launchedURL: URL?
        let app = YunlefunAppAuthorization(openApp: { launchedURL = $0; return false })
        let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(),
                                         authorization: browser, appAuthorization: app)

        await store.signIn()

        let launch = try XCTUnwrap(launchedURL)
        let web = try XCTUnwrap(browser.transactions.first)
        XCTAssertEqual(launch.path, "/auth/app")
        XCTAssertFalse(launch.absoluteString.contains(web.nonce))
        XCTAssertEqual(browser.transactions.count, 1)
        XCTAssertEqual(service.signInCount, 1)
        XCTAssertEqual(store.account?.id, service.credential.subject)
        XCTAssertFalse(store.isAwaitingYunlefunApp)
    }

    func testAppCallbackMustMatchTheActiveAttemptAndExchangesOnlyOnce() async throws {
        let service = AccountServiceStub()
        let browser = AuthorizationStub()
        let launched = expectation(description: "Opened Yunlefun app")
        var nonce: String?
        let app = YunlefunAppAuthorization(openApp: {
            nonce = URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }?.value
            launched.fulfill()
            return true
        })
        let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(),
                                         authorization: browser, appAuthorization: app)
        let fixture = try YunlefunSSO()
        let valid = try callback(fixture, changes: ["state": "replace"])
        XCTAssertTrue(store.handleYunlefunCallback(valid)) // No attempt yet.
        let task = Task { await store.signIn() }
        defer { task.cancel() }
        await fulfillment(of: [launched], timeout: 2)
        XCTAssertTrue(store.isAwaitingYunlefunApp)
        XCTAssertTrue(store.handleYunlefunCallback(valid))
        XCTAssertTrue(store.isAwaitingYunlefunApp)
        XCTAssertEqual(service.signInCount, 0)
        let response = try callback(fixture, changes: ["state": XCTUnwrap(nonce)])
        XCTAssertTrue(store.handleYunlefunCallback(response))
        await task.value
        XCTAssertTrue(store.handleYunlefunCallback(response))
        XCTAssertEqual(service.signInCount, 1)
        XCTAssertTrue(browser.transactions.isEmpty)
        XCTAssertEqual(store.account?.id, service.credential.subject)
        XCTAssertFalse(store.isAwaitingYunlefunApp)
    }

    func testSelectAnotherAccountUsesFreshWebAttemptWhileDenialDoesNot() async throws {
        for reason in ["account_selection_required", "access_denied"] {
            let service = AccountServiceStub()
            let browser = AuthorizationStub()
            let launched = expectation(description: "Opened app for \(reason)")
            var nonce: String?
            let app = YunlefunAppAuthorization(openApp: {
                nonce = URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }?.value
                launched.fulfill()
                return true
            })
            let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(),
                                             authorization: browser, appAuthorization: app)
            let fixture = try YunlefunSSO()
            let task = Task { await store.signIn() }
            defer { task.cancel() }
            await fulfillment(of: [launched], timeout: 2)
            let currentNonce = try XCTUnwrap(nonce)
            let result = try callback(fixture, changes: ["state": currentNonce, "code": nil, "error": reason])
            XCTAssertTrue(store.handleYunlefunCallback(result))
            await task.value
            let usedBrowser = reason == "account_selection_required"
            XCTAssertEqual(browser.transactions.count, usedBrowser ? 1 : 0)
            XCTAssertEqual(service.signInCount, usedBrowser ? 1 : 0)
            if usedBrowser { XCTAssertNotEqual(browser.transactions.first?.nonce, currentNonce) }
        }
    }

    func testManuallySwitchingToWebInvalidatesThePendingAppCallback() async throws {
        let service = AccountServiceStub()
        let browser = AuthorizationStub()
        let launched = expectation(description: "Opened app before switching to web")
        var appNonce: String?
        let app = YunlefunAppAuthorization(openApp: {
            appNonce = URLComponents(url: $0, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "state" }?.value
            launched.fulfill()
            return true
        })
        let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(),
                                         authorization: browser, appAuthorization: app)
        let task = Task { await store.signIn() }
        defer { task.cancel() }
        await fulfillment(of: [launched], timeout: 2)
        XCTAssertTrue(store.isAwaitingYunlefunApp)
        let staleCallback = try callback(YunlefunSSO(), changes: ["state": XCTUnwrap(appNonce)])
        store.continueYunlefunOnWeb()
        XCTAssertTrue(store.handleYunlefunCallback(staleCallback))
        await task.value
        XCTAssertFalse(store.isAwaitingYunlefunApp)
        XCTAssertEqual(browser.transactions.count, 1)
        XCTAssertNotEqual(browser.transactions.first?.nonce, appNonce)
        XCTAssertEqual(service.signInCount, 1)
    }
}

@MainActor
private final class FailingAccountVault: YunlefunAccountVault {
    var credential: YunlefunCredential?
    var failSave = false
    var failClear = false
    func load() throws -> YunlefunCredential? { credential }
    func save(_ credential: YunlefunCredential) throws {
        if failSave { throw YunlefunAccountError.secureStorage }
        self.credential = credential
    }
    func clear() throws {
        if failClear { throw YunlefunAccountError.secureStorage }
        credential = nil
    }
    func loadApprovedWebsite() throws -> YunlefunAccountStore.ApprovedWebsite? { nil }
    func saveApprovedWebsite(_ website: YunlefunAccountStore.ApprovedWebsite?) throws {
        throw YunlefunAccountError.secureStorage
    }
}

@MainActor
final class YunlefunAccountStoreTests: XCTestCase {
    func testRejectedBrowserLaunchRestoresAndOpensTheSameApprovedDeletionRequest() async throws {
        let service = AccountServiceStub()
        let vault = MemoryYunlefunAccountVault()
        let store = YunlefunAccountStore(service: service, vault: vault, authorization: AuthorizationStub())
        await store.signIn()
        let session = try XCTUnwrap(store.websiteSession)
        let handoff = try YunlefunAccountWebHandoff()
        let start = URLComponents(url: handoff.systemBrowserStartURL, resolvingAgainstBaseURL: false)
        let request = try XCTUnwrap(start?.queryItems?.first { $0.name == "request" }?.value)
        let binding = String(repeating: "b", count: 43)
        let callback = try XCTUnwrap(URL(string: "\(YunlefunSSO.redirectURI)#cook_handoff=\(request).\(binding)"))
        let completion = try XCTUnwrap(handoff.systemBrowserCompletion(for: callback))
        let website = try await store.approveAccountWebsiteForBrowser(completion, handoff: handoff, for: session, entry: .delete)
        XCTAssertEqual(vault.approvedWebsite, website)
        let saved = try JSONEncoder().encode(website)
        let json = try XCTUnwrap(JSONSerialization.jsonObject(with: saved) as? [String: Any])
        XCTAssertEqual(Set(json.keys), ["subject", "deviceID", "entry", "destination", "validity"])
        XCTAssertEqual(Set((json["destination"] as? [String: String] ?? [:]).keys), ["request", "binding"])
        vault.approvedWebsite = try JSONDecoder().decode(YunlefunAccountStore.ApprovedWebsite.self, from: saved)

        var opened: [URL] = []
        await store.openApprovedAccountWebsite(website) { url in
            opened.append(url)
            return false
        }
        XCTAssertEqual(store.approvedWebsite, website)

        let restored = YunlefunAccountStore(service: service, vault: vault, authorization: AuthorizationStub())
        await restored.restore()
        let recovered = try XCTUnwrap(restored.approvedWebsite)
        XCTAssertEqual(recovered, website)
        XCTAssertEqual(recovered.entry, .delete)
        await restored.openApprovedAccountWebsite(recovered) { url in
            opened.append(url)
            return true
        }
        await restored.openApprovedAccountWebsite(recovered) { _ in
            XCTFail("A dispatched website must not open again")
            return true
        }
        XCTAssertEqual(opened, Array(repeating: try XCTUnwrap(completion.destination.url), count: 2))
        XCTAssertEqual(service.websiteApprovals.count, 1)
        XCTAssertNil(restored.approvedWebsite)
        XCTAssertNil(vault.approvedWebsite)
    }

    func testRestoringAnExpiredOrMismatchedBrowserApprovalDiscardsIt() async throws {
        let service = AccountServiceStub()
        let vault = MemoryYunlefunAccountVault()
        try vault.save(service.credential)
        let token = String(repeating: "b", count: 43)
        let now = Date()
        let valid = YunlefunAccountWebHandoff.Validity(now: now)
        for (subject, deviceID, binding, validity) in [
            ("other-user", service.credential.deviceID, token, valid),
            (service.credential.subject, "another-session", token, valid),
            (service.credential.subject, service.credential.deviceID, token + "\n", valid),
            (service.credential.subject, service.credential.deviceID, token,
             YunlefunAccountWebHandoff.Validity(now: now.addingTimeInterval(-46))),
        ] {
            let website = YunlefunAccountStore.ApprovedWebsite(subject: subject, deviceID: deviceID, entry: .manage,
                destination: .init(request: token, binding: binding), validity: validity)
            vault.approvedWebsite = website
            let store = YunlefunAccountStore(service: service, vault: vault, authorization: AuthorizationStub())
            await store.restore()
            XCTAssertNil(store.approvedWebsite)
            XCTAssertNil(vault.approvedWebsite)
            await store.openApprovedAccountWebsite(website) { _ in
                XCTFail("An invalid approval must not open a browser")
                return true
            }
        }
        XCTAssertTrue(service.websiteApprovals.isEmpty)
    }

    func testWebsiteApprovalRejectsACallbackFromBeforeSigningBackIntoTheSameAccount() async throws {
        let service = AccountServiceStub()
        let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(), authorization: AuthorizationStub())
        let handoff = try YunlefunAccountWebHandoff()
        await store.signIn()
        let original = try XCTUnwrap(store.websiteSession)
        await store.signOut()
        await store.signIn()
        let current = try XCTUnwrap(store.websiteSession)
        XCTAssertEqual(original.subject, current.subject)
        XCTAssertNotEqual(original, current)

        let fields = ["action": "approveCookWebHandoff"]
        do {
            try await store.approveAccountWebHandoff(fields: fields, handoff: handoff, for: original)
            XCTFail("A callback from the old session cannot approve browser access")
        } catch YunlefunAccountError.expiredSession {}
        XCTAssertTrue(service.websiteApprovals.isEmpty)
        try await store.approveAccountWebHandoff(fields: fields, handoff: YunlefunAccountWebHandoff(), for: current)
        XCTAssertEqual(service.websiteApprovals.map { $0.0 }, [fields])
    }

    func testWebsiteApprovalRetriesARejectedTokenOnlyWhileTheOriginalRequestIsCurrent() async throws {
        for expiresDuringRefresh in [false, true] {
            let service = AccountServiceStub()
            let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(), authorization: AuthorizationStub())
            await store.signIn()
            let session = try XCTUnwrap(store.websiteSession)
            let start = Date()
            var clock = start
            let handoff = try YunlefunAccountWebHandoff(now: start)
            let initial = service.credential
            let renewed = YunlefunCredential(accessToken: "renewed", refreshToken: "rotated", subject: initial.subject,
                                            expiresAt: initial.expiresAt, deviceID: initial.deviceID)
            var rejected = false
            service.onWebsiteApproval = {
                if !rejected {
                    rejected = true
                    throw YunlefunAccountError.expiredSession
                }
            }
            service.credential = renewed
            service.onRefresh = {
                if expiresDuringRefresh { clock = start.addingTimeInterval(YunlefunAccountWebHandoff.lifetime) }
            }
            let fields = ["action": "approveCookWebHandoff", "binding": "same-browser"]

            do {
                try await store.approveAccountWebHandoff(fields: fields, handoff: handoff, for: session, now: { clock })
                XCTAssertFalse(expiresDuringRefresh)
            } catch YunlefunAccountError.invalidCallback {
                XCTAssertTrue(expiresDuringRefresh)
            }
            XCTAssertEqual(service.refreshCount, 1)
            XCTAssertEqual(service.websiteApprovals.map { $0.1 }, expiresDuringRefresh ? [initial] : [initial, renewed])
            XCTAssertTrue(service.websiteApprovals.allSatisfy { $0.0 == fields })
        }
    }

    func testInterruptedWebsiteApprovalResendsTheSameBrowserRequestWithOneOptionalRenewal() async throws {
        for renewFirst in [false, true] {
            let service = AccountServiceStub()
            let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(), authorization: AuthorizationStub())
            await store.signIn()
            let session = try XCTUnwrap(store.websiteSession)
            let handoff = try YunlefunAccountWebHandoff()
            let initial = service.credential
            let renewed = YunlefunCredential(accessToken: "renewed", refreshToken: "rotated", subject: initial.subject,
                                            expiresAt: initial.expiresAt, deviceID: initial.deviceID)
            service.credential = renewed
            var failures: [Error] = renewFirst
                ? [YunlefunAccountError.expiredSession, AccountWebHandoffError.interrupted]
                : [AccountWebHandoffError.interrupted, YunlefunAccountError.expiredSession]
            service.onWebsiteApproval = {
                if !failures.isEmpty { throw failures.removeFirst() }
            }
            let fields = ["action": "approveCookWebHandoff", "binding": "same-browser", "verifier": "same-verifier"]

            try await store.approveAccountWebHandoff(fields: fields, handoff: handoff, for: session)

            XCTAssertEqual(service.websiteApprovals.map { $0.0 }, [fields, fields, fields])
            XCTAssertEqual(service.websiteApprovals.map { $0.1 }, renewFirst ? [initial, renewed, renewed] : [initial, initial, renewed])
            XCTAssertEqual(service.refreshCount, 1)
        }
    }

    func testInterruptedWebsiteApprovalStopsAfterOneRetryOrAtTheOriginalDeadline() async throws {
        for expiresDuringRequest in [false, true] {
            let service = AccountServiceStub()
            let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(), authorization: AuthorizationStub())
            await store.signIn()
            let session = try XCTUnwrap(store.websiteSession)
            let start = Date()
            var clock = start
            let handoff = try YunlefunAccountWebHandoff(now: start)
            service.onWebsiteApproval = {
                if expiresDuringRequest { clock = start.addingTimeInterval(YunlefunAccountWebHandoff.lifetime) }
                throw AccountWebHandoffError.interrupted
            }

            do {
                try await store.approveAccountWebHandoff(fields: ["action": "approveCookWebHandoff"], handoff: handoff,
                                                         for: session, now: { clock })
                XCTFail("An interrupted approval must end with an error when it cannot continue")
            } catch YunlefunAccountError.invalidCallback {
                XCTAssertTrue(expiresDuringRequest)
            } catch AccountWebHandoffError.interrupted {
                XCTAssertFalse(expiresDuringRequest)
            }
            XCTAssertEqual(service.websiteApprovals.count, expiresDuringRequest ? 1 : 2)
            XCTAssertEqual(service.refreshCount, 0)
        }
    }

    func testInterruptedWebsiteApprovalDoesNotRetryACancelledOperation() async throws {
        let service = AccountServiceStub()
        let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(), authorization: AuthorizationStub())
        await store.signIn()
        let session = try XCTUnwrap(store.websiteSession)
        let handoff = try YunlefunAccountWebHandoff()
        service.onWebsiteApproval = {
            withUnsafeCurrentTask { $0?.cancel() }
            throw AccountWebHandoffError.interrupted
        }
        let operation = Task {
            try await store.approveAccountWebHandoff(fields: ["action": "approveCookWebHandoff"], handoff: handoff, for: session)
        }
        do {
            try await operation.value
            XCTFail("Cancellation must stop the approval")
        } catch is CancellationError {}
        XCTAssertEqual(service.websiteApprovals.count, 1)
    }

    func testDelayedWebsiteApprovalCannotOpenAfterSigningBackIntoTheSameAccount() async throws {
        for interrupted in [false, true] {
            let service = AccountServiceStub()
            let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(), authorization: AuthorizationStub())
            await store.signIn()
            let session = try XCTUnwrap(store.websiteSession)
            let started = expectation(description: "website approval sent")
            let (reply, finish) = AsyncStream<Void>.makeStream()
            service.onWebsiteApproval = {
                started.fulfill()
                for await _ in reply { break }
                if interrupted { throw AccountWebHandoffError.interrupted }
            }
            let handoff = try YunlefunAccountWebHandoff()
            let operation = Task {
                try await store.approveAccountWebHandoff(fields: ["action": "approveCookWebHandoff"], handoff: handoff, for: session)
            }
            defer { finish.finish(); operation.cancel() }
            await fulfillment(of: [started], timeout: 2)
            await store.signOut()
            await store.signIn()
            finish.finish()
            do {
                try await operation.value
                XCTFail("The old browser must not continue after relogin")
            } catch YunlefunAccountError.expiredSession {}
            XCTAssertEqual(service.websiteApprovals.count, 1)
        }
    }

    func testWeChatBindingRequiresCurrentAccountAndKeepsItsSession() async {
        let service = AccountServiceStub()
        let weChat = WeChatAuthorizationStub()
        let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(),
                                         authorization: AuthorizationStub(), weChat: weChat)
        await store.bindWeChat()
        XCTAssertEqual(weChat.count, 0)
        await store.signIn()
        await store.bindWeChat()
        XCTAssertEqual(service.weChatBindingCount, 1)
        XCTAssertEqual(service.boundSubject, "user-1")
        XCTAssertEqual(weChat.count, 1)
        XCTAssertEqual(store.account?.id, "user-1")
        await store.signOut()
        await store.signInWithWeChat()
        XCTAssertEqual(store.account?.id, "user-1")
        XCTAssertEqual(service.weChatSignInCount, 1)
    }

    func testUnlinkedWeChatAndCancelledBindingDoNotReplaceSession() async {
        let service = AccountServiceStub()
        let weChat = WeChatAuthorizationStub()
        let vault = MemoryYunlefunAccountVault()
        let store = YunlefunAccountStore(service: service, vault: vault,
                                         authorization: AuthorizationStub(), weChat: weChat)
        service.failure = WeChatAccountError.bindingRequired
        await store.signInWithWeChat()
        XCTAssertNil(vault.credential)
        XCTAssertEqual(store.message, WeChatAccountError.bindingRequired.errorDescription)
        service.failure = nil
        await store.signIn()
        weChat.cancelled = true
        let revision = store.sessionRevision
        await store.bindWeChat()
        XCTAssertEqual(store.sessionRevision, revision)
        XCTAssertEqual(vault.credential, service.credential)
        XCTAssertEqual(service.weChatBindingCount, 0)
        XCTAssertNil(store.message)
    }
    func testKeychainFailuresDoNotReportSuccessfulLoginOrLogout() async {
        let service = AccountServiceStub()
        let vault = FailingAccountVault()
        vault.failSave = true
        let store = YunlefunAccountStore(service: service, vault: vault, authorization: AuthorizationStub())
        await store.signIn()
        XCTAssertNil(store.account)
        XCTAssertNil(vault.credential)
        XCTAssertNotNil(store.message)
        vault.failSave = false
        await store.signIn()
        vault.failClear = true
        await store.signOut()
        XCTAssertNotNil(store.account)
        XCTAssertNotNil(vault.credential)
        XCTAssertEqual(service.signOutCount, 0)
    }

    func testSignInPersistsSessionAndSignOutClearsOnlyAccount() async {
        let service = AccountServiceStub()
        let vault = MemoryYunlefunAccountVault()
        let store = YunlefunAccountStore(service: service, vault: vault, authorization: AuthorizationStub())
        await store.restore()
        XCTAssertNil(store.account)
        await store.signIn()
        XCTAssertEqual(store.account?.id, "user-1")
        XCTAssertEqual(vault.credential, service.credential)
        await store.signOut()
        XCTAssertNil(vault.credential)
        XCTAssertNil(store.account)
        XCTAssertEqual(service.signOutCount, 1)
    }

    func testCancelledOrForgedAuthorizationNeverExchangesCode() async {
        for cancel in [true, false] {
            let service = AccountServiceStub()
            let browser = AuthorizationStub()
            browser.cancelled = cancel
            browser.invalid = !cancel
            let vault = MemoryYunlefunAccountVault()
            let store = YunlefunAccountStore(service: service, vault: vault, authorization: browser)
            await store.signIn()
            XCTAssertEqual(service.signInCount, 0)
            XCTAssertNil(vault.credential)
            XCTAssertNil(store.account)
            XCTAssertEqual(store.message == nil, cancel)
            XCTAssertFalse(store.isBusy)
        }
    }

    func testRestoreRefreshesAndSavesRotatedTokenBeforeProfileRequest() async {
        let service = AccountServiceStub()
        service.profileFailure = URLError(.notConnectedToInternet)
        let vault = MemoryYunlefunAccountVault()
        vault.credential = YunlefunCredential(accessToken: "old", refreshToken: "old-refresh", subject: "user-1",
                                             expiresAt: .distantPast, deviceID: "installation")
        let store = YunlefunAccountStore(service: service, vault: vault, authorization: AuthorizationStub())
        await store.restore()
        XCTAssertEqual(service.refreshCount, 1)
        XCTAssertEqual(vault.credential, service.credential)
        XCTAssertNil(store.account)
        XCTAssertTrue(store.canRetry)
        service.profileFailure = nil
        await store.retry()
        XCTAssertEqual(service.refreshCount, 1)
        XCTAssertEqual(store.account?.id, "user-1")
    }

    func testExpiredSessionIsClearedButNetworkFailureCanRetry() async {
        for expired in [true, false] {
            let service = AccountServiceStub()
            service.failure = expired ? YunlefunAccountError.expiredSession : YunlefunAccountError.unavailable
            let vault = MemoryYunlefunAccountVault()
            vault.credential = service.credential
            let store = YunlefunAccountStore(service: service, vault: vault, authorization: AuthorizationStub())
            await store.restore()
            XCTAssertEqual(vault.credential == nil, expired)
            XCTAssertEqual(store.canRetry, !expired)
            XCTAssertNil(store.account)
        }
    }

    func testSignOutClearsLocalCredentialEvenWhenServerIsOffline() async {
        let service = AccountServiceStub()
        let vault = MemoryYunlefunAccountVault()
        vault.credential = service.credential
        let store = YunlefunAccountStore(service: service, vault: vault, authorization: AuthorizationStub())
        await store.restore()
        service.failure = URLError(.notConnectedToInternet)
        await store.signOut()
        XCTAssertNil(vault.credential)
        XCTAssertNil(store.account)
        XCTAssertNotNil(store.message)
    }
}

private actor AccountTransportStub {
    var requests: [URLRequest] = []
    var responses: [(Int, String)]
    init(_ responses: [(Int, String)]) { self.responses = responses }
    func send(_ request: URLRequest) throws -> (Data, URLResponse) {
        requests.append(request)
        let (status, body) = responses.removeFirst()
        return (Data(body.utf8), HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: nil, headerFields: nil)!)
    }
}

@MainActor
final class YunlefunAccountServiceTests: XCTestCase {
    private static func makeJwt(payload: [String: Any]) throws -> String {
        let header = Data(#"{"alg":"EdDSA","typ":"JWT"}"#.utf8).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        let body = try JSONSerialization.data(withJSONObject: payload).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        return "\(header).\(body).sig"
    }

    func testSignInExchangesFormEncodedCodeWithTokenEndpointAndExtractsSubFromJwt() async throws {
        let idToken = try Self.makeJwt(payload: ["sub": "user-1"])
        let transport = AccountTransportStub([
            (200, #"{"access_token":"access-1","refresh_token":"refresh-1","id_token":"\#(idToken)","expires_in":7200}"#),
            (200, #"{"sub":"user-1","name":"云游君","preferred_username":"yunyoujun","status":"ACTIVE"}"#),
        ])
        let service = YunlefunAccountService(transport: { try await transport.send($0) })
        let credential = try await service.signIn(fields: [
            "grant_type": "authorization_code",
            "client_id": "cook-ios",
            "code": "one-time-code",
            "code_verifier": "verifier-1",
            "redirect_uri": YunlefunSSO.redirectURI,
            "resource": YunlefunSSO.resource,
        ], deviceID: "installation")
        XCTAssertEqual(credential.subject, "user-1")
        XCTAssertEqual(credential.accessToken, "access-1")
        XCTAssertEqual(credential.refreshToken, "refresh-1")

        let account = try await service.account(credential)
        XCTAssertEqual(account.id, "user-1")
        XCTAssertEqual(account.preferredUsername, "yunyoujun")
        XCTAssertEqual(account.displayName, "云游君")

        let requests = await transport.requests
        XCTAssertEqual(requests.count, 2)
        XCTAssertEqual(requests[0].url?.absoluteString, "https://auth.yunle.fun/api/auth/oauth2/token")
        XCTAssertEqual(requests[0].httpMethod, "POST")
        XCTAssertEqual(requests[0].value(forHTTPHeaderField: "Content-Type"), "application/x-www-form-urlencoded")
        XCTAssertNil(requests[0].value(forHTTPHeaderField: "Authorization"))
        let form = try XCTUnwrap(String(data: XCTUnwrap(requests[0].httpBody), encoding: .utf8))
        XCTAssertTrue(form.contains("grant_type=authorization_code"))
        XCTAssertTrue(form.contains("code=one-time-code"))
        XCTAssertEqual(requests[1].url?.absoluteString, "https://auth.yunle.fun/api/auth/oauth2/userinfo")
        XCTAssertEqual(requests[1].httpMethod, "GET")
        XCTAssertEqual(requests[1].value(forHTTPHeaderField: "Authorization"), "Bearer access-1")
        XCTAssertEqual(requests[1].value(forHTTPHeaderField: "x-device-id"), "installation")
    }

    func testSignInFallsBackToUserInfoWhenTokenPayloadLacksSub() async throws {
        let transport = AccountTransportStub([
            (200, #"{"access_token":"opaque-access","refresh_token":"refresh-1","expires_in":3600}"#),
            (200, #"{"sub":"user-1","preferred_username":"chef"}"#),
        ])
        let service = YunlefunAccountService(transport: { try await transport.send($0) })
        let credential = try await service.signIn(fields: ["grant_type": "authorization_code", "code": "code-1"], deviceID: "installation")
        XCTAssertEqual(credential.subject, "user-1")
        let requests = await transport.requests
        XCTAssertEqual(requests.map { $0.url?.path }, ["/api/auth/oauth2/token", "/api/auth/oauth2/userinfo"])
    }

    func testRefreshPreservesRefreshTokenWhenOmittedAndRejectsSubjectMismatch() async throws {
        let rotatedAccess = try Self.makeJwt(payload: ["sub": "user-1"])
        let okTransport = AccountTransportStub([
            (200, #"{"access_token":"\#(rotatedAccess)","expires_in":3600}"#),
        ])
        let okService = YunlefunAccountService(transport: { try await okTransport.send($0) })
        let refreshed = try await okService.refresh(AccountServiceStub().credential)
        XCTAssertEqual(refreshed.accessToken, rotatedAccess)
        XCTAssertEqual(refreshed.refreshToken, "refresh")
        XCTAssertEqual(refreshed.subject, "user-1")

        let mismatchTransport = AccountTransportStub([
            (200, #"{"access_token":"access","refresh_token":"refresh","sub":"other-user","expires_in":7200}"#),
        ])
        let service = YunlefunAccountService(transport: { try await mismatchTransport.send($0) })
        do {
            _ = try await service.refresh(AccountServiceStub().credential)
            XCTFail("Refresh switched identity")
        } catch YunlefunAccountError.expiredSession {}
        let requests = await mismatchTransport.requests
        XCTAssertEqual(requests.first?.url?.absoluteString, "https://auth.yunle.fun/api/auth/oauth2/token")
    }

    func testSignOutRevokesRefreshTokenViaOAuthRevokeEndpoint() async throws {
        let transport = AccountTransportStub([(200, "{}")])
        let service = YunlefunAccountService(transport: { try await transport.send($0) })
        try await service.signOut(AccountServiceStub().credential)
        let requests = await transport.requests
        XCTAssertEqual(requests.count, 1)
        XCTAssertEqual(requests[0].url?.absoluteString, "https://auth.yunle.fun/api/auth/oauth2/revoke")
        XCTAssertEqual(requests[0].httpMethod, "POST")
        XCTAssertEqual(requests[0].value(forHTTPHeaderField: "Content-Type"), "application/x-www-form-urlencoded")
        let form = try XCTUnwrap(String(data: XCTUnwrap(requests[0].httpBody), encoding: .utf8))
        XCTAssertTrue(form.contains("client_id=cook-ios"))
        XCTAssertTrue(form.contains("token=refresh"))

        for status in [404, 405] {
            let unimplemented = AccountTransportStub([(status, #"{"error":"not_found"}"#)])
            let unimplementedService = YunlefunAccountService(transport: { try await unimplemented.send($0) })
            try await unimplementedService.signOut(AccountServiceStub().credential)
        }
    }

    func testDisabledWeChatAndWebHandoffFailClosedWithoutLegacyNetworkRequests() async throws {
        let transport = AccountTransportStub([])
        let service = YunlefunAccountService(transport: { try await transport.send($0) })
        XCTAssertFalse(service.supportsWeChatAccount)
        let weChatFake = WeChatAuthorizationStub()
        let store = YunlefunAccountStore(service: service, vault: MemoryYunlefunAccountVault(), weChat: weChatFake)
        XCTAssertFalse(store.canUseWeChat)
        let supported = try await service.supportsAccountWebHandoff()
        XCTAssertFalse(supported)
        do {
            try await service.approveAccountWebHandoff(fields: [:], credential: AccountServiceStub().credential)
            XCTFail("Legacy web handoff approval should be disabled")
        } catch YunlefunAccountError.unavailable {}
        do {
            _ = try await service.signInWithWeChat(code: "wechat-code", deviceID: "installation")
            XCTFail("Legacy WeChat sign-in should be unavailable")
        } catch WeChatAccountError.unavailable {}
        do {
            try await service.bindWeChat(code: "wechat-code", credential: AccountServiceStub().credential)
            XCTFail("Legacy WeChat bind should be unavailable")
        } catch WeChatAccountError.unavailable {}
        let requests = await transport.requests
        XCTAssertTrue(requests.isEmpty)
    }

    func testProfileDecodesAvatarWithoutRequiringItForLogin() throws {
        let profile = try JSONDecoder().decode(YunlefunAccount.self, from: Data(#"{"sub":"user-1","name":"云游君","picture":"https://images.example/avatar.png"}"#.utf8))
        XCTAssertEqual(profile.avatarURL?.absoluteString, "https://images.example/avatar.png")
        let preferredOnly = try JSONDecoder().decode(YunlefunAccount.self, from: Data(#"{"sub":"user-1","preferred_username":"chef"}"#.utf8))
        XCTAssertEqual(preferredOnly.displayName, "chef")
        let legacy = try JSONDecoder().decode(YunlefunAccount.self, from: Data(#"{"sub":"user-1"}"#.utf8))
        XCTAssertNil(legacy.avatarURL)
        var account = profile
        for picture in ["http://images.example/avatar.png", "file:///avatar.png", "data:image/png;base64,abc", "https://user:password@images.example/avatar.png", "invalid"] {
            account.picture = picture
            XCTAssertNil(account.avatarURL)
        }
    }

    func testAuthenticatedProfileAllowsOptionalAndDocumentedUsableStatuses() async throws {
        for body in [#"{"sub":"user-1","name":"云游君"}"#,
                     #"{"sub":"user-1","status":null}"#,
                     #"{"sub":"user-1","status":"DEFAULT"}"#,
                     #"{"sub":"user-1","status":"ACTIVE"}"#,
                     #"{"sub":"user-1","status":"active"}"#] {
            let transport = AccountTransportStub([(200, body)])
            let service = YunlefunAccountService(transport: { try await transport.send($0) })
            let user = try await service.account(AccountServiceStub().credential)
            XCTAssertEqual(user.id, "user-1")
        }
    }

    func testRejectsIdentityMismatchAnonymousAndDisabledUsers() async {
        for body in [#"{"sub":"other","status":"ACTIVE"}"#,
                     #"{"sub":"other"}"#,
                     #"{"sub":"user-1","status":"DISABLED"}"#,
                     #"{"sub":"user-1","status":"BLOCKED"}"#,
                     #"{"sub":"user-1","status":"blocked"}"#,
                     #"{"sub":"user-1","status":"PENDING"}"#,
                     #"{"sub":"user-1","status":"unknown"}"#,
                     #"{"sub":"user-1","status":""}"#,
                     #"{"sub":"user-1","is_anonymous":true}"#,
                     #"{"sub":"user-1","status":"ACTIVE","is_anonymous":true}"#] {
            let transport = AccountTransportStub([(200, body)])
            let service = YunlefunAccountService(transport: { try await transport.send($0) })
            do {
                _ = try await service.account(AccountServiceStub().credential)
                XCTFail("Invalid identity accepted")
            } catch { XCTAssertTrue(error is YunlefunAccountError) }
        }
    }

    func testRejectsRedirectsAndMalformedTokenResponse() async {
        for response in [(302, #"{"access_token":"access","refresh_token":"refresh","sub":"user-1","expires_in":3600}"#),
                         (200, #"{"access_token":"access"}"#)] {
            let transport = AccountTransportStub([response])
            let service = YunlefunAccountService(transport: { try await transport.send($0) })
            do {
                _ = try await service.signIn(fields: [:], deviceID: "installation")
                XCTFail("Unexpected response accepted")
            } catch { XCTAssertTrue(error is YunlefunAccountError) }
            let requests = await transport.requests
            XCTAssertEqual(requests.count, 1)
        }
    }
}

@MainActor
final class YunlefunSharedAccountHintTests: XCTestCase {
    func testSSOPromptCanBeOmittedForSharedHintContinuation() throws {
        let defaultSSO = try YunlefunSSO()
        let defaultItems = URLComponents(url: defaultSSO.authorizationURL, resolvingAgainstBaseURL: false)?.queryItems ?? []
        XCTAssertEqual(defaultItems.first(where: { $0.name == "prompt" })?.value, "login select_account")

        let continueSSO = try YunlefunSSO(prompt: nil)
        let continueItems = URLComponents(url: continueSSO.authorizationURL, resolvingAgainstBaseURL: false)?.queryItems ?? []
        XCTAssertNil(continueItems.first(where: { $0.name == "prompt" }))
    }

    func testStoreSyncsSharedHintOnSignInAndSignOutWhilePreservingForeignGuestHint() async throws {
        let service = AccountServiceStub()
        let vault = MemoryYunlefunAccountVault()
        let hintStore = InMemorySharedAccountHintStorage()
        let foreignHint = YunleSharedAccountHint(
            uid: "foreign-user",
            displayName: "云生用户",
            avatarURL: "https://cdn.yunle.fun/life.png",
            sourceApp: "life",
            updatedAtMs: 123
        )
        hintStore.writeHint(foreignHint)

        let guestStore = YunlefunAccountStore(
            service: service,
            vault: vault,
            authorization: AuthorizationStub(),
            sharedHintStore: hintStore
        )
        await guestStore.restore()
        XCTAssertNil(guestStore.account)
        XCTAssertEqual(guestStore.sharedHint, foreignHint)
        XCTAssertEqual(hintStore.readHint(), foreignHint)

        vault.credential = service.credential
        let signedInStore = YunlefunAccountStore(
            service: service,
            vault: vault,
            authorization: AuthorizationStub(),
            sharedHintStore: hintStore
        )
        await signedInStore.restore()
        XCTAssertEqual(signedInStore.sharedHint?.uid, "user-1")
        XCTAssertEqual(signedInStore.sharedHint?.sourceApp, "cook")
        XCTAssertEqual(hintStore.readHint()?.uid, "user-1")

        await signedInStore.signOut()
        XCTAssertNil(signedInStore.sharedHint)
        XCTAssertNil(hintStore.readHint())
    }
}

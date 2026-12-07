import Foundation
import YunleAuth
import YunleAuthBrowser

@MainActor
protocol YunlefunAuthorizing {
    func authorize(_ transaction: YunlefunSSO) async throws -> URL
    func cancel()
}

/// HTTPS 回调要求 webcredentials 域名关联，避免其他 App 冒充此公开客户端。
@MainActor
final class SystemYunlefunAuthorization: YunlefunAuthorizing {
    private let session = YunleWebAuthSession()

    func authorize(_ transaction: YunlefunSSO) async throws -> URL {
        try await authorizeInBrowser(transaction.authorizationURL, expiresAfter: YunlefunSSO.lifetime)
    }

    func authorizeInBrowser(_ url: URL, expiresAfter lifetime: TimeInterval) async throws -> URL {
        guard #available(iOS 17.4, *) else { throw YunlefunAccountError.requiresUpdate }
        guard let window = YunleWebAuthSession.defaultPresentationAnchor() else {
            throw YunlefunAccountError.unavailable
        }
        let redirectURL = URL(string: "https://\(YunlefunSSO.callbackHost)\(YunlefunSSO.callbackPath)")!
        do {
            return try await session.authenticate(
                url: url,
                redirect: .https(redirectURL),
                anchor: window,
                prefersEphemeralSession: false,
                timeoutSeconds: lifetime
            )
        } catch let error as YunleAuthError {
            switch error {
            case .unsupportedPlatformForHTTPSCallback:
                throw YunlefunAccountError.requiresUpdate
            case .cancelled:
                throw CancellationError()
            case .timeout:
                throw YunlefunAccountError.invalidCallback
            case .sessionSwitched, .browserStartFailed:
                throw YunlefunAccountError.unavailable
            default:
                throw YunlefunAccountError.authorizationFailed
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            throw YunlefunAccountError.authorizationFailed
        }
    }

    func cancel() {
        session.cancel()
    }
}

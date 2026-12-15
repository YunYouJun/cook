#if DEBUG
import CookCore
import Foundation

/// Explicit UI-test fixture. It never contacts an account or production service.
actor UserDataSyncFixture {
    private var document = UserDataDocument()
    func respond(_ request: URLRequest) throws -> (Data, URLResponse) {
        guard let url = request.url else { throw URLError(.badURL) }
        var result: [String: Any] = ["ok": true, "protocolVersion": 2]
        if request.httpMethod == "POST", url == UserDataSyncService.syncEndpoint {
            guard let body = request.httpBody,
                  let fields = try JSONSerialization.jsonObject(with: body) as? [String: Any],
                  let raw = fields["document"] else { throw URLError(.cannotParseResponse) }
            document = document.merging(try UserDataDocument.decode(JSONSerialization.data(withJSONObject: raw)))
            result["document"] = try JSONSerialization.jsonObject(with: JSONEncoder().encode(document))
        } else if request.httpMethod != "GET" || url != UserDataSyncService.capabilitiesEndpoint || request.httpBody != nil {
            throw URLError(.unsupportedURL)
        }
        return (try JSONSerialization.data(withJSONObject: result),
                HTTPURLResponse(url: url, statusCode: 200, httpVersion: nil, headerFields: nil)!)
    }
}
#endif

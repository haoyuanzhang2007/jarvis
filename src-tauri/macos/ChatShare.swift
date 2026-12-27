import Foundation
import WebKit

// This is an anonymous HTTP read, never a document in a Jarvis webview.
// The only address component supplied by the caller is one validated UUID.
typealias ShareCompletion = @convention(c) (UInt64, Int32, UnsafePointer<UInt8>?, Int) -> Void

@_cdecl("jarvis_chat_share")
func jarvisChatShare(_ token: UInt64, _ raw: UnsafePointer<CChar>, _ reply: @escaping ShareCompletion) {
    let value = String(cString: raw)
    guard let id = UUID(uuidString: value), id.uuidString.lowercased() == value,
          let url = URL(string: "https://chatgpt.com/share/" + value) else {
        reply(token, 1, nil, 0)
        return
    }
    DispatchQueue.main.async {
        if #available(macOS 11.3, *) {
            ShareReader(token, url, reply).start()
        } else {
            reply(token, 3, nil, 0)
        }
    }
}

@available(macOS 11.3, *)
@MainActor
private final class ShareReader: NSObject, WKNavigationDelegate, WKDownloadDelegate {
    private static var pending: [UInt64: ShareReader] = [:]
    private let limit = 12 * 1024 * 1024
    private let token: UInt64
    private let url: URL
    private let reply: ShareCompletion
    private let view: WKWebView
    private var download: WKDownload?
    private var converting = false
    private var finished = false
    private var folder: URL?
    private var deadline: DispatchWorkItem?
    private var bytes: NSKeyValueObservation?

    init(_ token: UInt64, _ url: URL, _ reply: @escaping ShareCompletion) {
        self.token = token
        self.url = url
        self.reply = reply
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.defaultWebpagePreferences.allowsContentJavaScript = false
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        self.view = WKWebView(frame: .zero, configuration: configuration)
        super.init()
    }

    func start() {
        Self.pending[token] = self
        let timeout = DispatchWorkItem { [weak self] in self?.finish(1) }
        deadline = timeout
        DispatchQueue.main.asyncAfter(deadline: .now() + 15, execute: timeout)
        view.navigationDelegate = self
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 12)
        request.httpShouldHandleCookies = false
        view.load(request)
    }

    private func finish(_ status: Int32, _ data: Data? = nil) {
        guard !finished else { return }
        finished = true
        deadline?.cancel()
        // A rejection can synchronously reenter the navigation delegate.
        // Keep the view and its configuration alive until WebKit returns
        // from the policy callback before stopping or releasing anything.
        DispatchQueue.main.async { [self] in
            dispose(status, data)
        }
    }

    private func dispose(_ status: Int32, _ data: Data?) {
        Self.pending.removeValue(forKey: token)
        bytes?.invalidate()
        view.navigationDelegate = nil
        view.stopLoading()
        download?.delegate = nil
        let cleanup = folder
        if let active = download, status != 0 {
            active.cancel { _ in
                if let dir = cleanup { try? FileManager.default.removeItem(at: dir) }
            }
        } else if let dir = cleanup {
            try? FileManager.default.removeItem(at: dir)
        }
        download = nil
        if let data = data {
            data.withUnsafeBytes { ptr in
                reply(token, status, ptr.bindMemory(to: UInt8.self).baseAddress, ptr.count)
            }
        } else {
            reply(token, status, nil, 0)
        }
    }

    private func accepted(_ response: URLResponse) -> Bool {
        guard let http = response as? HTTPURLResponse else { return false }
        return http.url == url && http.statusCode == 200 && http.mimeType == "text/html"
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard !finished, action.request.url == url, action.request.httpMethod == "GET",
              action.targetFrame?.isMainFrame == true, !converting else {
            decisionHandler(.cancel)
            finish(1)
            return
        }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didReceiveServerRedirectForProvisionalNavigation navigation: WKNavigation!) {
        finish(1)
    }

    func webView(_ webView: WKWebView, didReceive challenge: URLAuthenticationChallenge,
                 completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let trust = challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
        completionHandler(trust ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let resource = response.response
        guard !finished, response.isForMainFrame, accepted(resource), resource.expectedContentLength <= limit else {
            decisionHandler(.cancel)
            finish(resource.expectedContentLength > limit ? 2 : 1)
            return
        }
        // Convert before rendering. No frames, shared scripts, images or
        // styles load. Long threads include the rows absent from the DOM.
        converting = true
        decisionHandler(.download)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        if !converting { finish(1) }
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        guard !finished else { download.cancel(nil); return }
        self.download = download
        download.delegate = self
        bytes = download.progress.observe(\.completedUnitCount, options: [.new]) { [weak self, limit] _, change in
            if let size = change.newValue, size > limit {
                DispatchQueue.main.async { [weak self] in self?.finish(2) }
            }
        }
    }

    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest: URLRequest, decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        decisionHandler(.cancel)
        finish(1)
    }

    func download(_ download: WKDownload, didReceive challenge: URLAuthenticationChallenge,
                  completionHandler: @escaping (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let trust = challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
        completionHandler(trust ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard !finished, accepted(response), folder == nil, response.expectedContentLength <= limit else {
            completionHandler(nil)
            finish(response.expectedContentLength > limit ? 2 : 1)
            return
        }
        let directory = FileManager.default.temporaryDirectory
            .appendingPathComponent("jarvis-share-" + UUID().uuidString, isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
                                                    attributes: [.posixPermissions: 0o700])
            folder = directory
            completionHandler(directory.appendingPathComponent("response.data"))
        } catch {
            completionHandler(nil)
            finish(1)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard !finished else { return }
        self.download = nil
        guard let file = folder?.appendingPathComponent("response.data"),
              let handle = try? FileHandle(forReadingFrom: file) else { finish(1); return }
        defer { try? handle.close() }
        guard let data = try? handle.read(upToCount: limit + 1), !data.isEmpty else { finish(1); return }
        if data.count > limit { finish(2); return }
        finish(0, data)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        self.download = nil
        finish(1)
    }
}

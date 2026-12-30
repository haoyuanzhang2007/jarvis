import AppKit
import WebKit

// Deliberately not a Tauri window. Neither the sign-in page nor the chat
// receives a script message handler, an IPC bridge or access to Jarvis.
@_cdecl("jarvis_private_chat")
func jarvisPrivateChat(_ token: UInt64, _ request: UnsafePointer<CChar>, _ address: UnsafePointer<CChar>,
                       _ script: UnsafePointer<CChar>, _ dev: Bool, _ reply: @escaping ShareCompletion) {
    let key = String(cString: request), url = String(cString: address), program = String(cString: script)
    DispatchQueue.main.async {
        if #available(macOS 11.3, *) {
            if token == 0 { PrivateChat.cancel(key); return }
            guard let destination = URL(string: url), destination.host == "chatgpt.com",
                  destination.scheme == "https", UUID(uuidString: destination.lastPathComponent) != nil,
                  PrivateChat.active == nil else { reply(token, 1, nil, 0); return }
            PrivateChat(token, key, destination, program, dev, reply).start()
        } else if token != 0 { reply(token, 3, nil, 0) }
    }
}

@available(macOS 11.3, *)
@MainActor
private final class PrivateChat: NSObject, WKNavigationDelegate, NSWindowDelegate {
    static var active: PrivateChat?
    private static var storage: WKWebsiteDataStore?
    private static func store(_ dev: Bool) -> WKWebsiteDataStore {
        if let storage { return storage }
        let instance: WKWebsiteDataStore
        #if compiler(>=5.9)
        if #available(macOS 14.0, *) {
            let id = dev ? "9f2405c8-2a85-4aa9-bac9-2d5303478c01" : "122db4f2-71d9-43d0-808b-70a1be1380be"
            instance = WKWebsiteDataStore(forIdentifier: UUID(uuidString: id)!)
        } else { instance = .nonPersistent() }
        #else
        instance = .nonPersistent()
        #endif
        storage = instance
        return instance
    }
    static func cancel(_ key: String) {
        if active?.key == key { active?.finish(4) }
    }

    private let token: UInt64, key: String, target: URL, program: String, reply: ShareCompletion
    private let web: WKWebView
    private let win = NSWindow(contentRect: NSRect(x:0,y:0,width:980,height:780),
        styleMask:[.titled,.closable,.resizable,.miniaturizable], backing:.buffered, defer:false)
    private let status = NSTextField(labelWithString: "正在打开对话…")
    private let host = NSTextField(labelWithString: "chatgpt.com")
    private var generation = 0, returns = 0, size = 0
    private var images: [String:String] = [:]
    private var timer: Timer?
    private var working = false, loading = false
    private var began = Date()
    private var valid: Bool { Self.active === self }
    private var onChat: Bool {
        guard let url = web.url, url.scheme == "https", url.host == "chatgpt.com",
              url.pathComponents.dropLast().last == "c" else { return false }
        return url.lastPathComponent.lowercased() == target.lastPathComponent.lowercased()
    }

    init(_ token: UInt64, _ key: String, _ target: URL, _ program: String, _ dev: Bool, _ callback: @escaping ShareCompletion) {
        self.token = token; self.key = key; self.target = target; self.program = program; self.reply = callback
        let config = WKWebViewConfiguration()
        config.websiteDataStore = Self.store(dev)
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        config.mediaTypesRequiringUserActionForPlayback = .all
        web = WKWebView(frame:.zero, configuration:config)
        super.init()
    }

    func start() {
        Self.active = self
        // A renderer cannot silently request an arbitrary private UUID. A
        // normal paste has already put exactly this canonical URL on the Mac.
        let copied = NSPasteboard.general.string(forType:.string)?.trimmingCharacters(in:.whitespacesAndNewlines)
            .components(separatedBy:CharacterSet(charactersIn:"?#")).first
        if copied != target.absoluteString && copied != target.absoluteString + "/" {
            let alert = NSAlert()
            alert.messageText = "将此 ChatGPT 对话导入当前页面？"
            alert.informativeText = target.absoluteString
            alert.addButton(withTitle:"导入")
            alert.addButton(withTitle:"取消")
            guard alert.runModal() == .alertFirstButtonReturn, valid else { finish(4); return }
        }
        win.isReleasedWhenClosed = false
        win.title = "从 ChatGPT 导入"
        win.minSize = NSSize(width:660,height:520)
        win.delegate = self
        win.center()
        web.navigationDelegate = self
        let reset = NSButton(title:"清除登录",target:self,action:#selector(clearLogin))
        let retry = NSButton(title:"返回原对话",target:self,action:#selector(reload))
        let stop = NSButton(title:"取消",target:self,action:#selector(cancelWindow))
        host.font = .systemFont(ofSize:13,weight:.semibold)
        status.textColor = .secondaryLabelColor
        status.font = .systemFont(ofSize:13)
        status.lineBreakMode = .byTruncatingTail
        status.setContentCompressionResistancePriority(.defaultLow,for:.horizontal)
        let bar = NSStackView(views:[host,status,NSView(),reset,retry,stop])
        bar.spacing = 12
        bar.orientation = .horizontal
        let content = win.contentView!
        for item in [bar,web] {
            content.addSubview(item)
            item.translatesAutoresizingMaskIntoConstraints = false
        }
        NSLayoutConstraint.activate([
            bar.leadingAnchor.constraint(equalTo:content.leadingAnchor,constant:16),
            bar.trailingAnchor.constraint(equalTo:content.trailingAnchor,constant:-14),
            bar.topAnchor.constraint(equalTo:content.topAnchor),bar.heightAnchor.constraint(equalToConstant:48),
            web.topAnchor.constraint(equalTo:bar.bottomAnchor),web.leadingAnchor.constraint(equalTo:content.leadingAnchor),
            web.trailingAnchor.constraint(equalTo:content.trailingAnchor),web.bottomAnchor.constraint(equalTo:content.bottomAnchor)
        ])
        // Keep the source page laid out offscreen while reading.
        // Only authentication may bring this window forward. Normal pastes
        // leave focus in the document in Jarvis.
        content.layoutSubtreeIfNeeded()
        reload()
        timer = Timer.scheduledTimer(withTimeInterval:0.32,repeats:true) { [weak self] _ in
            DispatchQueue.main.async { self?.tick() }
        }
    }

    @objc private func reload() {
        guard valid else { return }
        began = Date()
        status.stringValue = "正在打开对话…"
        web.load(URLRequest(url:target))
    }
    @objc private func cancelWindow() { finish(4) }
    func windowWillClose(_ notification: Notification) { finish(4) }
    @objc private func clearLogin() {
        let store = web.configuration.websiteDataStore
        let confirm = NSAlert()
        confirm.messageText = "清除 Jarvis 中的 ChatGPT 登录？"
        confirm.informativeText = "本次导入将取消，浏览器中的登录和已导入的对话不受影响。"
        confirm.addButton(withTitle:"清除登录")
        confirm.addButton(withTitle:"取消")
        guard confirm.runModal() == .alertFirstButtonReturn else { return }
        finish(4)
        store.removeData(ofTypes:WKWebsiteDataStore.allWebsiteDataTypes(),modifiedSince:.distantPast) {}
    }

    private func finish(_ code: Int32, _ data: Data? = nil) {
        guard valid else { return }
        Self.active = nil
        timer?.invalidate()
        win.delegate = nil
        web.navigationDelegate = nil
        web.stopLoading()
        win.orderOut(nil)
        win.close()
        if let data, code == 0 {
            data.withUnsafeBytes { buffer in reply(token,0,buffer.baseAddress?.assumingMemoryBound(to:UInt8.self),buffer.count) }
        } else { reply(token,code,nil,0) }
    }

    private func signIn() {
        status.stringValue = "请在官网完成登录，随后会自动继续"
        if !win.isVisible {
            NSApp.activate(ignoringOtherApps:true)
            win.makeKeyAndOrderFront(nil)
        }
    }

    private func tick() {
        guard valid else { return }
        if Date().timeIntervalSince(began) > 540 { finish(1); return }
        if loading && !win.isVisible && Date().timeIntervalSince(began) > 45 { finish(1); return }
        guard !working, !loading, let url = web.url else { return }
        host.stringValue = url.host ?? ""
        guard url.host == "chatgpt.com", url.scheme == "https" else {
            signIn()
            return
        }
        working = true
        let current = generation
        web.callAsyncJavaScript(program,arguments:["expected":target.lastPathComponent.lowercased()],
          in:nil,in:.defaultClient) { [weak self] result in
            guard let self, self.valid, self.generation == current else { return }
            self.working = false
            guard case .success(let raw) = result, var packet = raw as? [String:Any],
                  let phase = packet["phase"] as? String else {
                self.finish(1)
                return
            }
            if phase == "return", self.returns < 2 {
                self.returns += 1; self.reload(); return
            }
            if phase == "login" || self.web.url?.path.hasPrefix("/auth") == true { self.signIn(); return }
            guard self.onChat, phase != "wait" else {
                if !self.win.isVisible && Date().timeIntervalSince(self.began) > 45 { self.finish(1) }
                return
            }
            if phase == "progress" && self.win.isVisible { self.win.orderOut(nil) }
            switch phase {
            case "streaming": self.status.stringValue = "正在等待 ChatGPT 完成回复…"
            case "loading":
                if !self.win.isVisible && Date().timeIntervalSince(self.began)>45 { self.finish(1); return }
                let count = packet["matched"] as? Int ?? 0
                self.status.stringValue = count == 0 ? "正在加载原对话…" : "已找到 \(count) 个消息区块，正在等待正文…"
            case "finish":
                packet["images"] = self.images
                guard let data = try? JSONSerialization.data(withJSONObject:packet),data.count <= 12*1024*1024 else {
                    self.finish(2); return
                }
                self.finish(0,data)
            case "progress":
                let count = packet["seen"] as? Int ?? 0
                self.status.stringValue = count == 0 ? "正在读取对话…" : "已读取 \(count) 条消息，正在整理内容…"
                if let pictures = packet["pictures"] as? [[String:Any]], !pictures.isEmpty {
                    self.working = true
                    self.snapshot(pictures[...],current)
                }
            case "large": self.finish(2)
            case "incomplete": self.finish(5)
            default: self.finish(1)
            }
        }
    }

    private func snapshot(_ pictures: ArraySlice<[String:Any]>, _ current: Int) {
        guard valid, generation == current else { return }
        guard onChat, size < 7*1024*1024, let item = pictures.first, let key = item["id"] as? String,
              let x = item["x"] as? Double, let y = item["y"] as? Double,
              let w = item["w"] as? Double, let h = item["h"] as? Double else { working = false; return }
        let config = WKSnapshotConfiguration()
        config.rect = CGRect(x:x,y:y,width:w,height:h).intersection(web.bounds)
        guard !config.rect.isEmpty else { working = false; return }
        config.afterScreenUpdates = true
        web.takeSnapshot(with:config) { [weak self] image, _ in
            guard let self, self.valid, self.generation == current else { return }
            if self.onChat, let bitmap = image?.tiffRepresentation, let rep = NSBitmapImageRep(data:bitmap),
               let data = rep.representation(using:.jpeg,properties:[.compressionFactor:0.91]) {
                let encoded = data.base64EncodedString()
                if self.size + encoded.count <= 7*1024*1024 {
                    self.images[key] = encoded; self.size += encoded.count
                }
            }
            self.snapshot(pictures.dropFirst(),current)
        }
    }

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy)->Void) {
        if action.targetFrame?.isMainFrame == false { decisionHandler(.allow); return }
        let allowed = ["chatgpt.com","auth.openai.com","auth0.openai.com","auth.chatgpt.com",
            "accounts.google.com","appleid.apple.com","account.apple.com","login.microsoftonline.com","login.live.com"]
        guard let url = action.request.url, let domain = url.host, allowed.contains(domain),
              url.scheme == "https", url.user == nil, url.password == nil, (url.port ?? 443) == 443,
              !action.shouldPerformDownload else { decisionHandler(.cancel); return }
        if action.targetFrame == nil {
            decisionHandler(.cancel); view.load(action.request); return
        }
        decisionHandler(.allow)
    }
    func webView(_ view: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        loading = true; generation += 1; working = false
        images.removeAll(); size = 0
        host.stringValue = view.url?.host ?? ""
    }
    func webView(_ view: WKWebView, didCommit navigation: WKNavigation!) {
        host.stringValue = view.url?.host ?? ""
        loading = false
    }
    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if (error as NSError).code != NSURLErrorCancelled {
            if !win.isVisible { finish(1); return }
            status.stringValue = "连接失败，请检查网络后返回原对话"
            loading = true
        }
    }
    func webViewWebContentProcessDidTerminate(_ view: WKWebView) { finish(1) }
}

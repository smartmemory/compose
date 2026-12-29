import AppKit
import WebKit

final class Desktop: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate {
    let service = Bundle.main.bundleURL.appendingPathComponent("Contents/Resources/compose-service")
    let settings = Bundle.main.url(forResource: "settings", withExtension: "json")!
    var window: NSWindow!
    var view: WKWebView!
    var dialogs: BrowserDialogs!
    let panel = NSStackView()
    let progress = NSProgressIndicator()
    let label = NSTextField(wrappingLabelWithString: "Opening Compose…")
    var retry: NSButton!
    var starting = false
    var loaded = false
    var home: URL!
    var next: URL?
    var attempt = 0

    func applicationDidFinishLaunching(_ notification: Notification) {
        guard let data = try? Data(contentsOf: settings),
              let config = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let ports = config["ports"] as? [Int], ports.count == 3,
              let origin = URL(string: "http://127.0.0.1:\(ports[2])/") else {
            let alert = NSAlert()
            alert.messageText = "Reinstall the Compose launcher to restore its settings."
            alert.runModal()
            NSApp.terminate(nil)
            return
        }
        home = origin
        installMenu()
        let frame = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        let rect = NSRect(x: 0, y: 0, width: min(1540, frame.width * 0.94), height: min(1000, frame.height * 0.91))
        window = NSWindow(contentRect: rect, styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "Compose"
        window.isReleasedWhenClosed = false
        window.delegate = self
        window.minSize = NSSize(width: 360, height: 410)
        window.center()
        window.setFrameAutosaveName("ComposeWindow")
        let bg = NSColor(srgbRed: 11/255, green: 20/255, blue: 32/255, alpha: 1)
        window.backgroundColor = bg
        let configView = WKWebViewConfiguration()
        configView.preferences.isElementFullscreenEnabled = true
        view = WKWebView(frame: window.contentView!.bounds, configuration: configView)
        view.autoresizingMask = [.width, .height]
        view.underPageBackgroundColor = bg
        view.navigationDelegate = self
        view.allowsBackForwardNavigationGestures = true
        view.allowsMagnification = true
        dialogs = BrowserDialogs(window: window)
        view.uiDelegate = dialogs
        let content = window.contentView!
        content.addSubview(view)
        panel.orientation = .vertical
        panel.spacing = 14
        panel.translatesAutoresizingMaskIntoConstraints = false
        progress.style = .spinning
        progress.controlSize = .regular
        progress.isDisplayedWhenStopped = false
        label.textColor = .white
        label.alignment = .center
        label.font = NSFont.systemFont(ofSize: 15, weight: .medium)
        retry = NSButton(title: "Try Again", target: self, action: #selector(connect))
        [progress, label, retry!].forEach { panel.addArrangedSubview($0) }
        content.addSubview(panel)
        NSLayoutConstraint.activate([
            panel.centerXAnchor.constraint(equalTo: content.centerXAnchor),
            panel.centerYAnchor.constraint(equalTo: content.centerYAnchor),
            label.widthAnchor.constraint(lessThanOrEqualToConstant: 460),
            panel.widthAnchor.constraint(lessThanOrEqualTo: content.widthAnchor, multiplier: 0.92)
        ])
        show()
        connect()
    }

    func show() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        show()
        if !loaded && !starting { connect() }
        return true
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func notice(_ text: String, busy: Bool) {
        label.stringValue = text
        panel.isHidden = false
        view.isHidden = true
        retry.isHidden = busy
        if busy { progress.startAnimation(nil) } else { progress.stopAnimation(nil) }
    }

    @objc func connect() {
        if starting { return }
        starting = true
        loaded = false
        attempt += 1
        let current = attempt
        let marker = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".compose/run/updating")
        if let time = try? marker.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
           Date().timeIntervalSince(time) < 900 {
            notice("Compose is updating. This window will reopen automatically.", busy: true)
            DispatchQueue.main.asyncAfter(deadline: .now()+2) { [weak self] in
                self?.starting = false
                self?.connect()
            }
            return
        }
        notice("Opening Compose…", busy: true)
        let command = Process()
        command.executableURL = service
        command.arguments = ["start"]
        let errors = Pipe()
        command.standardError = errors
        command.standardOutput = FileHandle.nullDevice
        command.terminationHandler = { [weak self] process in
            let exit = process.terminationStatus
            let message = String(data: errors.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8)
            DispatchQueue.main.async { [weak self] in
                guard let self = self, self.attempt == current else { return }
                self.starting = false
                if exit != 0 {
                    self.notice(message?.isEmpty == false ? message! : "Could not start Compose.", busy: false)
                    return
                }
                self.view.load(URLRequest(url: self.next ?? self.home, cachePolicy: .reloadIgnoringLocalCacheData))
            }
        }
        do { try command.run() }
        catch {
            starting = false
            notice(error.localizedDescription, busy: false)
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loaded = true
        view.isHidden = false
        panel.isHidden = true
        progress.stopAnimation(nil)
        window.makeFirstResponder(view)
        #if ACCEPTANCE
        captureFirstScreen(in: webView)
        #endif
    }

    func failed(_ error: Error) {
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        loaded = false
        notice("Unable to open Compose.\n" + error.localizedDescription, busy: false)
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { failed(error) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loaded = false
        notice("The window closed unexpectedly. Reopen your current view.", busy: false)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        let local = url.scheme == home.scheme && url.host == home.host && url.port == home.port
        if action.shouldPerformDownload && (local || url.scheme == "blob") {
            decisionHandler(.download)
        } else if action.targetFrame == nil || (action.targetFrame?.isMainFrame == true && !local) {
            if ["https", "http", "mailto"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        } else {
            if local && action.targetFrame?.isMainFrame == true { next = url }
            decisionHandler(.allow)
        }
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        download.delegate = dialogs
    }
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let attachment = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased().hasPrefix("attachment") == true
        decisionHandler(attachment || !response.canShowMIMEType ? .download : .allow)
    }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = dialogs
    }
}

let application = NSApplication.shared
let desktop = Desktop()
application.delegate = desktop
application.setActivationPolicy(.regular)
application.run()

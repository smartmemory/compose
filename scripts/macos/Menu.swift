import AppKit
import WebKit

extension Desktop {
    func installMenu() {
        let main = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let item = main.addItem(withTitle: title, action: nil, keyEquivalent: "")
            let submenu = NSMenu(title: title)
            item.submenu = submenu
            return submenu
        }
        let app = menu("Compose")
        app.addItem(withTitle: "About Compose", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "Hide Compose", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Quit Compose", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let edit = menu("Edit")
        for (label, action, key) in [("Undo","undo:","z"), ("Redo","redo:","Z"), ("Cut","cut:","x"), ("Copy","copy:","c"),
                                     ("Paste","paste:","v"), ("Select All","selectAll:","a")] {
            edit.addItem(withTitle: label, action: NSSelectorFromString(action), keyEquivalent: key)
        }
        let view = menu("View")
        for (label, action, key) in [("Back", #selector(back), "["), ("Forward", #selector(forward), "]"),
                                    ("Reload", #selector(refresh), "r"), ("Actual Size", #selector(actual), "0"),
                                    ("Zoom In", #selector(increase), "="), ("Zoom Out", #selector(decrease), "-"),
                                    ("Open in Browser", #selector(browser), "o")] {
            view.addItem(withTitle: label, action: action, keyEquivalent: key).target = self
        }
        let window = menu("Window")
        window.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        window.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = window
        NSApp.mainMenu = main
    }
    @objc func back() { view.goBack() }
    @objc func forward() { view.goForward() }
    @objc func refresh() { next = view.url ?? next; connect() }
    @objc func actual() { view.pageZoom = 1 }
    @objc func increase() { view.pageZoom = min(3, view.pageZoom + 0.1) }
    @objc func decrease() { view.pageZoom = max(0.6, view.pageZoom - 0.1) }
    @objc func browser() { NSWorkspace.shared.open(view.url ?? home) }
}

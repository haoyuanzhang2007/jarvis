import AppKit
import UserNotifications

// Keep titles and message content inside the editor. The shell accepts a
// numeric category and locale only. A document cannot supply notification text.
private final class NoticePresenter: NSObject, UNUserNotificationCenterDelegate {
    static let shared = NoticePresenter()

    func userNotificationCenter(_ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        completionHandler([.banner, .sound])
    }

    func userNotificationCenter(_ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse, withCompletionHandler completionHandler: @escaping () -> Void) {
        DispatchQueue.main.async {
            if response.actionIdentifier == UNNotificationDefaultActionIdentifier {
                NSApp.activate(ignoringOtherApps: true)
                if let window = NSApp.windows.first(where: { $0.canBecomeMain }) {
                    if window.isMiniaturized { window.deminiaturize(nil) }
                    window.makeKeyAndOrderFront(nil)
                }
            }
            completionHandler()
        }
    }
}

typealias NoticeResult = @convention(c) (UInt64, Int32) -> Void
@_cdecl("latent_desktop_notice")
func latentDesktopNotice(_ token: UInt64, _ operation: Int32, _ zh: Bool, _ audible: Bool,
                         _ done: @escaping NoticeResult) {
    // UNUserNotificationCenter must not be initialized by an unbundled
    // executable. The development launcher can still show an in-app preview.
    guard Bundle.main.bundleURL.pathExtension == "app", Bundle.main.bundleIdentifier != nil else {
        done(token, 5)
        return
    }
    DispatchQueue.main.async {
        let center = UNUserNotificationCenter.current()
        center.delegate = NoticePresenter.shared
        if operation == 1 {
            center.requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
                done(token, error != nil ? 0 : granted ? 2 : 3)
            }
            return
        }
        center.getNotificationSettings { settings in
            switch settings.authorizationStatus {
            case .authorized, .provisional: break
            case .denied: done(token, 3); return
            case .notDetermined: done(token, 4); return
            default: done(token, 0); return
            }
            if operation == 0 { done(token, 2); return }
            let message: String
            switch operation {
            case 2: message = zh ? "这是一条测试通知。" : "This is a test notification."
            case 3: message = zh ? "你收到了一条新回复。" : "You have a new reply."
            case 4: message = zh ? "有一项页面提醒到期了。" : "You have a page reminder."
            case 5: message = zh ? "日历中的会议即将开始。" : "A calendar meeting is starting."
            case 6: message = zh ? "智能体任务有新进展。" : "An agent task has an update."
            default: done(token, 0); return
            }
            let content = UNMutableNotificationContent()
            content.title = "Jarvis"
            content.body = message
            if audible { content.sound = .default }
            let notification = UNNotificationRequest(identifier: UUID().uuidString,
                                                       content: content, trigger: nil)
            center.add(notification) { error in done(token, error == nil ? 1 : 0) }
        }
    }
}

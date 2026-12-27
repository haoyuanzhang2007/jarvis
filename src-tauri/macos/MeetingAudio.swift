// Active only after native consent. ScreenCaptureKit supplies an optional
// second, audio-only output. No screen output, microphone or file URL is
// exposed to the embedded browser.
import AppKit
import AVFoundation
import CoreMedia
import ScreenCaptureKit
import Speech
import UniformTypeIdentifiers

@available(macOS 26.0, *)
final class MeetingSystemAudio: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    private let feed: SpeechFeed
    private let queue = DispatchQueue(label: "app.latent.meet.audio", qos: .userInitiated)
    private let onFailure: @Sendable () -> Void
    private var stream: SCStream?

    init(feed: SpeechFeed, onFailure: @escaping @Sendable () -> Void) {
        self.feed = feed
        self.onFailure = onFailure
    }

    @MainActor func start() async throws {
        do {
            let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
            guard let display = content.displays.first else { throw MeetingFailure.system }
            try Task.checkCancellation()
            let filter = SCContentFilter(display: display, excludingApplications: [], exceptingWindows: [])
            let config = SCStreamConfiguration()
            config.capturesAudio = true
            config.excludesCurrentProcessAudio = true
            config.sampleRate = 48000
            config.channelCount = 1
            config.width = 2
            config.height = 2
            config.showsCursor = false
            config.minimumFrameInterval = CMTime(value: 1, timescale: 1)
            let stream = SCStream(filter: filter, configuration: config, delegate: self)
            self.stream = stream
            try stream.addStreamOutput(self, type: .audio, sampleHandlerQueue: queue)
            try await stream.startCapture()
            if Task.isCancelled { await stop(); throw CancellationError() }
        } catch is CancellationError { throw CancellationError() }
        catch { throw MeetingFailure.system }
    }

    @MainActor func stop() async {
        let active = stream
        stream = nil
        try? active?.removeStreamOutput(self, type: .audio)
        try? await active?.stopCapture()
    }

    func stream(_ stream: SCStream, didStopWithError error: Error) { onFailure() }

    func stream(_ stream: SCStream, didOutputSampleBuffer sampleBuffer: CMSampleBuffer,
                of type: SCStreamOutputType) {
        guard type == .audio, sampleBuffer.isValid, sampleBuffer.numSamples > 0,
              let description = sampleBuffer.formatDescription else { return }
        let format = AVAudioFormat(cmAudioFormatDescription: description)
        do {
            try sampleBuffer.withAudioBufferList { list, _ in
                guard let buffer = AVAudioPCMBuffer(pcmFormat: format, bufferListNoCopy: list.unsafePointer) else {
                    throw MeetingFailure.system
                }
                feed.push(buffer)
            }
        } catch { onFailure() }
    }
}

@available(macOS 26.0, *)
@MainActor
enum MeetingConsent {
    static func dictation(zh: Bool) -> Bool {
        let alert = NSAlert()
        alert.messageText = zh ? "用麦克风输入消息？" : "Dictate a message?"
        alert.informativeText = zh
            ? "这台 Mac 会在本机识别麦克风里的语音，最长 5 分钟。识别的文字会放入聊天草稿，等你发送。不会录制系统声音或保存音频。"
            : "This Mac will transcribe up to five minutes from your microphone on device. The text goes into your draft for you to send. Jarvis won’t capture system audio or save a recording."
        alert.addButton(withTitle: zh ? "开始听写" : "Start dictation")
        alert.addButton(withTitle: zh ? "取消" : "Cancel")
        NSApp.activate(ignoringOtherApps: true)
        return alert.runModal() == .alertFirstButtonReturn
    }

    static func allow(zh: Bool, autoSummary: Bool) -> Bool? {
        let alert = NSAlert()
        alert.messageText = zh ? "已征得所有参会人的同意吗？" : "Do all participants agree to transcription?"
        alert.informativeText = (zh
            ? "Jarvis 将使用麦克风，在这台 Mac 上转录语音。文字会保存到当前页面，拥有页面访问权限的人可以看到。不会保存录音。"
            : "Jarvis will use your microphone to transcribe on this Mac. Text is saved on the current page and visible to people who can access it. Audio isn’t saved.") +
            (autoSummary ? (zh ? "\n结束后，满一分钟的会议笔记和转录文字会发送给 Codex 生成摘要。"
                             : "\nAfter a minute or more, notes and transcript will be sent to Codex for a summary when you stop.") : "")
        alert.addButton(withTitle: zh ? "同意并开始转录" : "Agree and start transcribing")
        alert.addButton(withTitle: zh ? "取消" : "Cancel")
        let audio = NSButton(checkboxWithTitle: zh ? "同时转录 Mac 上其他应用的声音" : "Also transcribe audio from other Mac apps", target: nil, action: nil)
        audio.state = .off
        audio.sizeToFit()
        alert.accessoryView = audio
        NSApp.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertFirstButtonReturn else { return nil }
        return audio.state == .on
    }

    static func file(zh: Bool, autoSummary: Bool) -> URL? {
        let panel = NSOpenPanel()
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.allowsMultipleSelection = false
        panel.allowedContentTypes = ["mp3","wav","m4a","aac","aiff","caf","flac"].compactMap { UTType(filenameExtension: $0) }
        panel.title = zh ? "在 Mac 上转录音频" : "Transcribe audio on this Mac"
        panel.prompt = zh ? "转录" : "Transcribe"
        panel.message = (zh ? "请只选择已获准使用的录音。音频留在本机，转录文字保存到当前页面。"
                          : "Choose an authorized recording. Audio stays on this Mac. Text is saved on this page.") +
            (autoSummary ? (zh ? " 笔记和转录文字会发送给 Codex 生成摘要。" : " Notes and transcript will be sent to Codex for a summary.") : "")
        guard panel.runModal() == .OK, let url = panel.url, url.isFileURL else { return nil }
        return url
    }

    static func permission() async throws {
        if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
            guard await AVCaptureDevice.requestAccess(for: .audio) else { throw MeetingFailure.microphone }
        }
        guard AVCaptureDevice.authorizationStatus(for: .audio) == .authorized else { throw MeetingFailure.microphone }
    }
}

// Define the tap outside MainActor. AVAudioEngine calls it on a realtime
// audio thread. No actor hopping or main-thread I/O belongs on that thread.
@available(macOS 26.0, *)
func installMeetingInput(_ engine: AVAudioEngine, feed: SpeechFeed) throws {
    let node = engine.inputNode
    let format = node.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else { throw MeetingFailure.microphone }
    node.installTap(onBus: 0, bufferSize: 2048, format: format) { buffer, _ in feed.push(buffer) }
}


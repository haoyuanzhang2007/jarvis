import AppKit
import AVFoundation
import Speech

// Stable C boundary. The sole input is a checked command, never a path or
// an audio URL. The callback reports a lost parent route by returning false.
typealias MeetingSink = @convention(c) (UnsafePointer<CChar>) -> Bool

struct MeetingCommand: Decodable {
    let id: String
    let command: String
    let language: String
    let zh: Bool
    let auto: Bool
}

private struct Message: Encodable {
    let id: String
    let kind: String
    var text: String?
    var at: Double?
    var end: Double?
    var source: String?
    @discardableResult func send(_ sink: MeetingSink) -> Bool {
        guard let data = try? JSONEncoder().encode(self) else { return false }
        return String(decoding: data, as: UTF8.self).withCString { sink($0) }
    }
}

@_cdecl("latent_meeting_request")
func latentMeetingRequest(_ raw: UnsafePointer<CChar>, _ sink: @escaping MeetingSink) {
    let data = Data(String(cString: raw).utf8)
    guard let command = try? JSONDecoder().decode(MeetingCommand.self, from: data) else { return }
    Task { @MainActor in
        if #available(macOS 26.0, *) {
            MeetingSession.request(command, sink: sink)
        } else {
            Message(id: command.id, kind: "error", text: "unsupported").send(sink)
        }
    }
}

@available(macOS 26.0, *)
@MainActor
private final class MeetingSession {
    static var current: MeetingSession?
    private let input: MeetingCommand
    private let sink: MeetingSink
    private var task: Task<Void,Never>?
    private var pulse: Task<Void,Never>?
    private var preview: [String:Task<Void,Never>] = [:]
    private var pending: [String:Message] = [:]
    private var pipelines: [SpeechPipeline] = []
    private var systemSound: MeetingSystemAudio?
    private var microphone: AVAudioEngine?
    private var systemEnabled = false
    private var stopped = false
    private var finishing = false
    private var manualPause = false
    private var switching = false
    private var running = false
    private var accumulated = 0.0
    private var startTime: Double?
    private var lastTime = 0.0
    private var error: MeetingFailure?
    private var file: Bool { input.command == "upload" }
    private var now: Double { ProcessInfo.processInfo.systemUptime }
    private var elapsed: Double { accumulated + (startTime.map { max(0, now - $0) } ?? 0) }

    private init(_ command: MeetingCommand, _ callback: @escaping MeetingSink) {
        input = command
        sink = callback
    }

    static func request(_ command: MeetingCommand, sink: @escaping MeetingSink) {
        if command.command == "start" || command.command == "upload" || command.command == "dictate" {
            guard current == nil else {
                Message(id: command.id, kind: "error", text: "busy").send(sink)
                return
            }
            let session = MeetingSession(command,sink)
            current = session
            session.task = Task { await session.run() }
            return
        }
        guard let session = current, session.input.id == command.id else { return }
        if command.command == "stop" { session.stop(); return }
        let pause = command.command == "pause"
        guard session.running, !session.switching, !session.finishing, !session.file,
              session.manualPause != pause else { return }
        session.switching = true
        Task { await session.togglePause(pause) }
    }

    private func emit(_ kind: String, _ text: String? = nil, at: Double? = nil) {
        let message = Message(id: input.id, kind: kind, text: text, at: at)
        if !message.send(sink), !finishing, !stopped { stop(.timeout) }
    }

    private func result(source: String, text: String, final: Bool, at: Double, end: Double) {
        let item = Message(id: input.id, kind: final ? "final" : "partial", text: text,
                           at: at, end: end, source: source)
        if final {
            preview[source]?.cancel()
            preview[source] = nil
            pending[source] = nil
            if file { lastTime = max(lastTime,end) }
            if !item.send(sink), !finishing { stop(.timeout) }
        } else if !file, !manualPause, !finishing {
            // Merge near-simultaneous token corrections to a single render.
            pending[source] = item
            if preview[source] == nil {
                preview[source] = Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 50_000_000)
                    guard let self, !Task.isCancelled else { return }
                    self.preview[source] = nil
                    if let next = self.pending.removeValue(forKey: source), !next.send(self.sink) {
                        self.stop(.timeout)
                    }
                }
            }
        }
    }

    private func track(_ source: String, _ language: Locale) -> SpeechPipeline {
        let pipeline = SpeechPipeline(locale: language) { [weak self] text, final, at, end in
            self?.result(source: source, text: text, final: final, at: at, end: end)
        }
        pipelines.append(pipeline)
        return pipeline
    }

    private func startPulse() {
        pulse = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 900_000_000)
                guard let self, !Task.isCancelled, !self.finishing else { return }
                if self.pipelines.contains(where: { $0.failed || $0.feed?.failed == true }) {
                    self.stop(.interrupted)
                    return
                }
                if self.running, !self.file, !self.manualPause, !self.switching,
                   self.microphone?.isRunning == false { self.stop(.interrupted); return }
                let at = self.file ? self.lastTime : self.elapsed
                self.emit("time",at: at)
                if !self.file && at >= (self.input.command == "dictate" ? 300 : 14400) { self.stop(); return }
            }
        }
    }

    private func stop(_ reason: MeetingFailure? = nil) {
        guard !finishing, !stopped else { return }
        stopped = true
        error = reason
        // Stop accepting sound synchronously, before any asynchronous flush.
        pipelines.forEach { $0.feed?.pause(true) }
        microphone?.pause()
        if !running || file { task?.cancel() }
    }

    private func startSystem(_ feed: SpeechFeed) async throws {
        let capture = MeetingSystemAudio(feed: feed) { [weak self] in
            Task { @MainActor in
                guard let self, !self.finishing, !self.manualPause, !self.switching else { return }
                self.stop(.system)
            }
        }
        systemSound = capture
        try await capture.start()
        if stopped { await capture.stop(); throw CancellationError() }
    }

    private func togglePause(_ value: Bool) async {
        defer { switching = false }
        do {
            if value {
                manualPause = true
                accumulated = elapsed
                startTime = nil
                pipelines.forEach { $0.feed?.pause(true) }
                microphone?.pause()
                emit("paused", at: accumulated)
                await systemSound?.stop()
                systemSound = nil
                for pipe in pipelines where !stopped { try await pipe.flush() }
            } else {
                if systemEnabled, let pipe = pipelines.last, let feed = pipe.feed {
                    try await startSystem(feed)
                }
                guard !stopped, !finishing else { return }
                try microphone?.start()
                pipelines.forEach { $0.feed?.pause(false) }
                manualPause = false
                startTime = now
                emit("recording",at: accumulated)
            }
        } catch { stop(error as? MeetingFailure ?? .interrupted) }
    }

    private func read(_ url: URL, language: Locale) async throws {
        let audio: AVAudioFile
        do {
            guard try url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                throw MeetingFailure.format
            }
            audio = try AVAudioFile(forReading:url)
        } catch { throw MeetingFailure.format }
        let length = Double(audio.length) / audio.processingFormat.sampleRate
        guard length.isFinite, length > 0, length <= 14400 else { throw MeetingFailure.format }
        let pipeline = track("audio",language)
        running = true
        emit("recording")
        try Task.checkCancellation()
        try await pipeline.read(audio)
        lastTime = length
    }

    private func listen(_ language: Locale) async throws {
        try await MeetingConsent.permission()
        try Task.checkCancellation()
        let mic = try await track("mic",language).begin()
        let engine = AVAudioEngine()
        try installMeetingInput(engine, feed: mic)
        microphone = engine
        engine.prepare()
        if systemEnabled {
            let system = try await track("system",language).begin()
            try await startSystem(system)
        }
        try Task.checkCancellation()
        guard !stopped else { throw CancellationError() }
        do { try engine.start() } catch { throw MeetingFailure.microphone }
        startTime = now
        running = true
        emit("recording")
        while !stopped || switching { try await Task.sleep(nanoseconds: 50_000_000) }
    }

    private func run() async {
        var finalState = "complete"
        do {
            let language = try await SpeechPipeline.language(input.language)
            try Task.checkCancellation()
            // The modal owns the user's file or microphone grant, even if
            // a page tried to trigger a navigation without a user gesture.
            guard Message(id:input.id,kind:"confirm").send(sink) else { throw MeetingFailure.timeout }
            var fileURL: URL?
            if file {
                fileURL = MeetingConsent.file(zh: input.zh, autoSummary: input.auto)
                guard fileURL != nil else { throw CancellationError() }
            } else if input.command == "dictate" {
                guard !input.auto, MeetingConsent.dictation(zh: input.zh) else { throw CancellationError() }
                systemEnabled = false
            } else {
                guard let choice = MeetingConsent.allow(zh: input.zh, autoSummary: input.auto) else { throw CancellationError() }
                systemEnabled = choice
            }
            emit("preparing")
            try Task.checkCancellation()
            startPulse()
            try await SpeechPipeline.installIfNeeded(language)
            try Task.checkCancellation()
            if let url = fileURL { try await read(url, language: language) }
            else { try await listen(language) }
            try Task.checkCancellation()
        } catch is CancellationError { finalState = "cancelled" }
        catch { self.error = self.error ?? (error as? MeetingFailure ?? .interrupted) }

        finishing = true
        if !file { lastTime = elapsed }
        pulse?.cancel()
        preview.values.forEach { $0.cancel() }
        microphone?.stop()
        microphone?.inputNode.removeTap(onBus: 0)
        microphone = nil
        if running { emit("finishing",at: lastTime) }
        await systemSound?.stop()
        systemSound = nil
        for pipeline in pipelines {
            if running, finalState == "complete", error == nil {
                do { try await pipeline.finish() }
                catch { self.error = .interrupted; await pipeline.cancel() }
            } else { await pipeline.cancel() }
        }
        pipelines.removeAll()
        task = nil
        Self.current = nil
        if let reason = error { emit("error",reason.rawValue,at: lastTime) }
        else { emit(finalState,at: lastTime) }
    }
}

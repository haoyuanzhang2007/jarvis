// One on-device recognizer per input. Only finalized text, timestamps and
// bounded partial previews cross the native bridge. No audio files are created.
import Foundation
import AVFoundation
import Speech

enum MeetingFailure: String, Error {
    case unsupported, language, model, microphone, system, format, interrupted, timeout, unavailable
}

@available(macOS 26.0, *)
final class SpeechFeed: @unchecked Sendable {
    // An input tap and its converter belong to one source. Never share a
    // converter across microphone/system audio, or keep a tap-owned buffer.
    private let lock = NSLock()
    private var converter: AVAudioConverter?
    private let format: AVAudioFormat
    private let sink: AsyncStream<AnalyzerInput>.Continuation
    private var paused = false
    private var finished = false
    private var fault = false
    private var elapsed = 0.0
    private var quiet = 0.0
    private var heardVoice = false
    private var boundary: Double?

    func takeBoundary() -> Double? {
        lock.lock()
        defer { lock.unlock() }
        defer { boundary = nil }
        return boundary
    }

    // Split at a sustained pause, without gating or dropping quiet audio.
    // In noisy rooms the system still provides its automatic final results.
    private func notePause(_ input: AVAudioPCMBuffer) {
        let duration = Double(input.frameLength) / input.format.sampleRate
        elapsed += duration
        guard let samples = input.floatChannelData?[0] else { return }
        let stride = input.format.isInterleaved ? Int(input.format.channelCount) : 1
        var peak: Float = 0
        var index = 0
        while index < Int(input.frameLength) {
            peak = max(peak, abs(samples[index * stride]))
            index += 4
        }
        if peak > 0.013 {
            heardVoice = true
            quiet = 0
        } else if heardVoice {
            quiet += duration
            if quiet >= 0.74 {
                boundary = elapsed
                quiet = 0
                heardVoice = false
            }
        }
    }

    init(format: AVAudioFormat, sink: AsyncStream<AnalyzerInput>.Continuation) {
        self.format = format
        self.sink = sink
    }

    func pause(_ value: Bool) {
        lock.lock()
        defer { lock.unlock() }
        paused = value
        if value { converter?.reset() }
    }

    func finish() {
        lock.lock()
        defer { lock.unlock() }
        finished = true
        sink.finish()
    }

    var failed: Bool {
        lock.lock()
        defer { lock.unlock() }
        return fault
    }

    func push(_ input: AVAudioPCMBuffer) {
        lock.lock()
        defer { lock.unlock() }
        guard !paused, !finished, !fault, input.frameLength > 0 else { return }
        let source = input.format
        guard source.channelCount > 0, source.sampleRate > 0 else { fault = true; return }
        if converter?.inputFormat != source {
            converter = AVAudioConverter(from: source, to: format)
            converter?.primeMethod = .none
        }
        let frames = ceil(Double(input.frameLength) * format.sampleRate / source.sampleRate)
        guard let converter, frames < 2_000_000,
              let output = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(frames) + 128)
        else { fault = true; return }
        var sent = false
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, state in
            if sent { state.pointee = .noDataNow; return nil }
            sent = true
            state.pointee = .haveData
            return input
        }
        guard status != .error, error == nil else { fault = true; return }
        guard output.frameLength > 0 else { return }
        // Backpressure on a stalled OS service must not accumulate hours of
        // immutable buffers. Stop explicitly rather than drop words silently.
        notePause(input)
        if case .dropped = sink.yield(AnalyzerInput(buffer: output)) { fault = true }
    }
}

@available(macOS 26.0, *)
@MainActor
final class SpeechPipeline {
    typealias Receive = (String, Bool, Double, Double) -> Void
    private let module: SpeechTranscriber
    private let analyzer: SpeechAnalyzer
    private var results: Task<Void, Error>?
    private var checkpoints: Task<Void, Never>?
    private(set) var feed: SpeechFeed?
    private(set) var failed = false

    static func language(_ name: String) async throws -> Locale {
        guard SpeechTranscriber.isAvailable else { throw MeetingFailure.unsupported }
        let source = name == "auto" ? Locale(identifier: Locale.preferredLanguages.first ?? Locale.current.identifier) : Locale(identifier: name)
        guard let locale = await SpeechTranscriber.supportedLocale(equivalentTo: source) else {
            throw MeetingFailure.language
        }
        return locale
    }

    static func installIfNeeded(_ locale: Locale) async throws {
        if await SpeechTranscriber.installedLocales.contains(where: { $0.identifier == locale.identifier }) { return }
        let module = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
        do {
            if let request = try await AssetInventory.assetInstallationRequest(supporting: [module]) {
                try await request.downloadAndInstall()
            }
        } catch { throw MeetingFailure.model }
    }

    init(locale: Locale, receive: @escaping Receive) {
        let transcriber = SpeechTranscriber(locale: locale, preset: .progressiveTranscription)
        module = transcriber
        analyzer = SpeechAnalyzer(modules: [transcriber])
        results = Task { [weak self] in
            do {
                for try await result in transcriber.results {
                    guard !Task.isCancelled else { return }
                    let text = String(result.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
                    let start = result.range.start.seconds
                    let end = result.range.end.seconds
                    // An empty correction can retract a volatile result. Let the
                    // receiving channel clear its own preview in that case.
                    receive(text, result.isFinal, start.isFinite ? max(start, 0) : 0, end.isFinite ? max(end, 0) : 0)
                }
            } catch {
                self?.failed = true
                throw error
            }
        }
    }

    func begin() async throws -> SpeechFeed {
        guard let format = await SpeechAnalyzer.bestAvailableAudioFormat(compatibleWith: [module]) else {
            throw MeetingFailure.unsupported
        }
        let (input, continuation) = AsyncStream.makeStream(of: AnalyzerInput.self, bufferingPolicy: .bufferingOldest(192))
        let writer = SpeechFeed(format: format, sink: continuation)
        feed = writer
        try await analyzer.prepareToAnalyze(in: format)
        try Task.checkCancellation()
        try await analyzer.start(inputSequence: input)
        checkpoints = Task { [weak self, analyzer] in
            while !Task.isCancelled {
                do {
                    try await Task.sleep(nanoseconds: 200_000_000)
                    if let boundary = writer.takeBoundary() {
                        try await analyzer.finalize(through: CMTime(seconds: boundary, preferredTimescale: 16_000))
                    }
                } catch {
                    if !Task.isCancelled { self?.failed = true }
                    return
                }
            }
        }
        return writer
    }

    func read(_ file: AVAudioFile) async throws {
        _ = try await analyzer.analyzeSequence(from: file)
    }

    func flush() async throws {
        try await analyzer.finalize(through: nil)
    }

    func finish() async throws {
        checkpoints?.cancel()
        checkpoints = nil
        feed?.finish()
        try await analyzer.finalizeAndFinishThroughEndOfInput()
        try await results?.value
        results = nil
    }

    func cancel() async {
        checkpoints?.cancel()
        checkpoints = nil
        feed?.finish()
        results?.cancel()
        results = nil
        await analyzer.cancelAndFinishNow()
    }
}

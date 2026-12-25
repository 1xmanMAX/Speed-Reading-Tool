import AVFoundation
import Foundation
import QuickLook
import Tauri
import UIKit
import WebKit

struct SpeakArgs: Decodable {
  let text: String
  let id: String?
  let rate: Double?
  let pitch: Double?
  let lang: String?
  let voice: String?
}

struct VibrateArgs: Decodable {
  let ms: Double?
}

struct SystemBarsArgs: Decodable {
  let light: Bool?
  let auto: Bool?
}

struct KeepAwakeArgs: Decodable {
  let on: Bool
}

struct OpenDocumentArgs: Decodable {
  let path: String
}

struct VoiceInfo: Encodable {
  let id: String
  let lang: String
  let network: Bool
  let quality: Int
  let name: String
}

struct VoicesResult: Encodable {
  let voices: [VoiceInfo]
  let engine: String
}

struct InsetsResult: Encodable {
  let top: Double
  let right: Double
  let bottom: Double
  let left: Double
}

/// Lectura en voz alta con AVSpeechSynthesizer (el WKWebView corta `speechSynthesis` con el
/// interruptor de silencio y no siempre avisa de las palabras) y lo que la web necesita de iOS.
/// Eventos: "start", "word" (inicio/fin del fragmento que se pronuncia, en UTF-16 como los
/// índices de JS), "end" y "error", todos con el `id` del fragmento, igual que en Android.
///
/// Tauri llama a los comandos desde su propia cola: todo el estado de esta clase y todo UIKit
/// se tocan solo en el hilo principal (`onMain`).
class TtsPlugin: Plugin {
  private var synth = AVSpeechSynthesizer()
  /// Lo que suena ahora. Los avisos de cualquier otra utterance (ya cancelada) se ignoran.
  private var current: AVSpeechUtterance?
  private var currentId = ""

  private var sessionActive = false
  private var releaseTask: DispatchWorkItem?
  /// Margen antes de soltar el audio: entre dos frases seguidas no se corta la sesión.
  private let releaseDelay: TimeInterval = 1.5

  private weak var webview: WKWebView?
  private var observing = false
  private var previewURL: URL?

  private lazy var lightHaptic = UIImpactFeedbackGenerator(style: .light)
  private lazy var mediumHaptic = UIImpactFeedbackGenerator(style: .medium)

  @objc public override func load(webview: WKWebView) {
    self.webview = webview
    // De borde a borde: con `viewport-fit=cover` la página recibe env(safe-area-inset-*), y así el
    // scroll nativo no vuelve a sumar esos márgenes, ni siquiera antes de leer el <meta viewport>.
    let scroll: UIScrollView = webview.scrollView
    scroll.contentInsetAdjustmentBehavior = .never
    // wry ya quita el rebote; se repite por si cambia, y también el del zoom.
    scroll.bounces = false
    scroll.alwaysBounceVertical = false
    scroll.alwaysBounceHorizontal = false
    scroll.bouncesZoom = false

    // Tauri puede llamar a load() más de una vez: los avisos se registran una sola.
    guard !observing else { return }
    observing = true
    synth.delegate = self
    let center = NotificationCenter.default
    center.addObserver(
      self, selector: #selector(audioInterrupted(_:)),
      name: AVAudioSession.interruptionNotification, object: nil)
    center.addObserver(
      self, selector: #selector(mediaServicesReset(_:)),
      name: AVAudioSession.mediaServicesWereResetNotification, object: nil)
    center.addObserver(
      self, selector: #selector(enteredBackground(_:)),
      name: UIApplication.didEnterBackgroundNotification, object: nil)
  }

  private func onMain(_ block: @escaping () -> Void) {
    if Thread.isMainThread { block() } else { DispatchQueue.main.async(execute: block) }
  }

  // MARK: - Voz

  @objc public func voices(_ invoke: Invoke) {
    // La primera consulta puede tardar: se queda en la cola de Tauri, fuera del hilo principal.
    let list = AVSpeechSynthesisVoice.speechVoices()
      .sorted { ($0.language, $0.name) < ($1.language, $1.name) }
      .map { voice in
        VoiceInfo(
          id: voice.identifier, lang: voice.language, network: false,
          quality: TtsPlugin.quality(of: voice), name: voice.name)
      }
    invoke.resolve(VoicesResult(voices: list, engine: "AVSpeechSynthesizer"))
  }

  /// Misma escala que Android: 300 normal, 400 mejorada, 500 premium.
  private static func quality(of voice: AVSpeechSynthesisVoice) -> Int {
    // Por valor numérico: `.premium` (3) solo tiene nombre desde iOS 16
    switch voice.quality.rawValue {
    case 3: return 500
    case 2: return 400
    default: return 300
    }
  }

  /// Multiplicador (1 = normal) → escala de iOS, donde 0,5 es la velocidad normal, 1 es la máxima
  /// (unas 4 veces más rápida) y 0 la mínima. No es proporcional: pasar 2× como 0,5 × 2 daría 4×.
  static func speechRate(_ multiplier: Double) -> Float {
    let m = Float(min(max(multiplier, 0.25), 4))
    let slowest = AVSpeechUtteranceMinimumSpeechRate
    let normal = AVSpeechUtteranceDefaultSpeechRate
    let fastest = AVSpeechUtteranceMaximumSpeechRate
    if m >= 1 { return normal + (fastest - normal) * (m - 1) / 3 }
    return slowest + (normal - slowest) * (m - 0.25) / 0.75
  }

  private static func findVoice(id: String?, lang: String?) -> AVSpeechSynthesisVoice? {
    if let id = id, !id.isEmpty, let voice = AVSpeechSynthesisVoice(identifier: id) { return voice }
    let wanted = lang ?? "es-ES"
    if let voice = AVSpeechSynthesisVoice(language: wanted) { return voice }
    // «es» a secas o una región sin voz: cualquier otra del mismo idioma
    let base = wanted.split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map { $0.lowercased() } ?? "es"
    return AVSpeechSynthesisVoice.speechVoices().first {
      $0.language.lowercased() == base || $0.language.lowercased().hasPrefix(base + "-")
    }
  }

  @objc public func speak(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SpeakArgs.self)
    let id = args.id ?? ""
    onMain {
      self.silence()

      // Con un texto vacío iOS no avisa nunca del final
      if args.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        self.scheduleRelease()
        invoke.resolve()
        self.trigger("end", data: ["id": id])
        return
      }

      do {
        try self.activateSession()
      } catch {
        invoke.reject("No se pudo usar el audio del teléfono: \(error.localizedDescription)")
        return
      }

      let utterance = AVSpeechUtterance(string: args.text)
      utterance.voice = TtsPlugin.findVoice(id: args.voice, lang: args.lang)
      utterance.rate = TtsPlugin.speechRate(args.rate ?? 1)
      utterance.pitchMultiplier = Float(min(max(args.pitch ?? 1, 0.5), 2))
      self.current = utterance
      self.currentId = id
      self.synth.speak(utterance)
      invoke.resolve()
    }
  }

  @objc public func stop(_ invoke: Invoke) {
    onMain {
      self.silence()
      self.scheduleRelease()
      invoke.resolve()
    }
  }

  /// Calla lo que suene sin emitir nada: al soltar `current`, el aviso de cancelación se ignora.
  private func silence() {
    current = nil
    currentId = ""
    if synth.isSpeaking || synth.isPaused { synth.stopSpeaking(at: .immediate) }
  }

  /// Corta por causa ajena a la web (llamada, segundo plano…) y avisa para que no se quede esperando.
  private func abort() {
    guard current != nil else { return }
    let id = currentId
    silence()
    trigger("error", data: ["id": id])
  }

  /// Aviso del sintetizador ya en el hilo principal, solo si es de la utterance que suena.
  private func ifCurrent(_ utterance: AVSpeechUtterance, _ block: @escaping (String) -> Void) {
    onMain {
      guard utterance === self.current else { return }
      block(self.currentId)
    }
  }

  // MARK: - Sesión de audio

  /// `.playback` suena aunque el interruptor esté en silencio. La música de otras apps baja de
  /// volumen y los pódcast se pausan mientras se lee.
  private func activateSession() throws {
    releaseTask?.cancel()
    releaseTask = nil
    if sessionActive { return }
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(
      .playback, mode: .spokenAudio,
      options: [.duckOthers, .interruptSpokenAudioAndMixWithOthers])
    try session.setActive(true)
    sessionActive = true
  }

  private func scheduleRelease() {
    releaseTask?.cancel()
    releaseTask = nil
    guard sessionActive else { return }
    let task = DispatchWorkItem { [weak self] in
      guard let self = self, self.current == nil else { return }
      self.releaseSession()
    }
    releaseTask = task
    DispatchQueue.main.asyncAfter(deadline: .now() + releaseDelay, execute: task)
  }

  private func releaseSession() {
    releaseTask?.cancel()
    releaseTask = nil
    guard sessionActive else { return }
    sessionActive = false
    // Devuelve el volumen a la música de otras apps
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  /// Llamada, alarma, Siri…: iOS ya cortó el audio.
  @objc private func audioInterrupted(_ note: Notification) {
    guard let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
      AVAudioSession.InterruptionType(rawValue: raw) == .began
    else { return }
    // Aviso atrasado de cuando la app estuvo suspendida (motivo 1): no es una interrupción de ahora
    if #available(iOS 14.5, *),
      let reason = note.userInfo?[AVAudioSessionInterruptionReasonKey] as? UInt, reason == 1
    {
      return
    }
    onMain {
      self.abort()
      self.releaseSession()
    }
  }

  /// El servicio de audio del sistema se reinició: el sintetizador anterior ya no sirve.
  @objc private func mediaServicesReset(_ note: Notification) {
    onMain {
      self.abort()
      self.releaseTask?.cancel()
      self.releaseTask = nil
      self.sessionActive = false
      self.synth.delegate = nil
      self.synth = AVSpeechSynthesizer()
      self.synth.delegate = self
    }
  }

  /// Sin audio en segundo plano: se para aquí en lugar de dejar la frase congelada a medias.
  @objc private func enteredBackground(_ note: Notification) {
    onMain {
      self.abort()
      self.releaseSession()
    }
  }

  // MARK: - Pantalla y vibración

  @objc public func vibrate(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(VibrateArgs.self)
    onMain {
      let haptic = (args.ms ?? 18) <= 20 ? self.lightHaptic : self.mediumHaptic
      haptic.impactOccurred()
      invoke.resolve()
    }
  }

  /// Márgenes seguros (barra de estado, muesca, indicador de inicio) en puntos, que son px CSS.
  @objc public func insets(_ invoke: Invoke) {
    onMain {
      let view: UIView? = self.webview ?? self.manager.viewController?.view
      let safe = view?.safeAreaInsets ?? .zero
      invoke.resolve(
        InsetsResult(
          top: Double(safe.top), right: Double(safe.right),
          bottom: Double(safe.bottom), left: Double(safe.left)))
    }
  }

  /// Estilo claro u oscuro de la ventana, para que la barra de estado contraste con el tema.
  /// Con el tema «auto» se deja al sistema: si no, `prefers-color-scheme` quedaría congelado.
  @objc public func systemBars(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SystemBarsArgs.self)
    onMain {
      let style: UIUserInterfaceStyle
      if args.auto == true {
        style = .unspecified
      } else {
        style = args.light == true ? .light : .dark
      }
      guard let window = self.webview?.window ?? self.manager.viewController?.view.window else {
        invoke.reject("La ventana de la app todavía no está lista.")
        return
      }
      if window.overrideUserInterfaceStyle != style {
        window.overrideUserInterfaceStyle = style
        window.rootViewController?.setNeedsStatusBarAppearanceUpdate()
      }
      invoke.resolve()
    }
  }

  /// Mantiene la pantalla encendida mientras se lee.
  @objc public func keepAwake(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(KeepAwakeArgs.self)
    onMain {
      UIApplication.shared.isIdleTimerDisabled = args.on
      invoke.resolve()
    }
  }

  // MARK: - Ver el documento original

  /// Abre con Quick Look (o, si no conoce el formato, con la hoja de compartir) el documento que
  /// `pixpin_stage_file` dejó en `abrir-en-pixpin/`, dentro de la caché de la app.
  @objc public func openDocument(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(OpenDocumentArgs.self)
    guard let url = TtsPlugin.stagedFile(args.path) else {
      invoke.reject("No se encontró el documento preparado para abrirlo.")
      return
    }
    onMain {
      guard let host = self.topViewController() else {
        invoke.reject("La ventana de la app todavía no está lista.")
        return
      }
      if host is QLPreviewController || host is UIActivityViewController {
        invoke.reject("Ya hay un documento abierto.")
        return
      }
      if QLPreviewController.canPreview(url as NSURL) {
        self.previewURL = url
        let preview = QLPreviewController()
        preview.dataSource = self
        host.present(preview, animated: true)
      } else {
        let share = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        // En iPad la hoja es un popover y sin ancla la app se cierra
        if let popover = share.popoverPresentationController, let view = host.view {
          popover.sourceView = view
          popover.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 0, height: 0)
          popover.permittedArrowDirections = []
        }
        host.present(share, animated: true)
      }
      invoke.resolve()
    }
  }

  /// La ruta, solo si es un archivo que está justo en `<Caches>/…/abrir-en-pixpin/`.
  private static func stagedFile(_ path: String) -> URL? {
    let manager = FileManager.default
    guard path.hasPrefix("/"),
      let caches = manager.urls(for: .cachesDirectory, in: .userDomainMask).first
    else { return nil }
    // Se resuelven enlaces y «..» en las dos (/var es un enlace a /private/var)
    let root = caches.resolvingSymlinksInPath().standardizedFileURL.path
    let file = URL(fileURLWithPath: path).resolvingSymlinksInPath().standardizedFileURL
    let folder = file.deletingLastPathComponent()
    var isFolder: ObjCBool = false
    guard folder.lastPathComponent == "abrir-en-pixpin",
      folder.path.hasPrefix(root + "/"),
      manager.fileExists(atPath: file.path, isDirectory: &isFolder), !isFolder.boolValue
    else { return nil }
    return file
  }

  private func topViewController() -> UIViewController? {
    var top = manager.viewController ?? webview?.window?.rootViewController
    while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
    return top
  }

  // MARK: - PixPin (solo Android)

  private func pixpinUnavailable(_ invoke: Invoke) {
    invoke.reject("PixPin no está disponible en iOS")
  }

  @objc public func copyUri(_ invoke: Invoke) { pixpinUnavailable(invoke) }
  @objc public func notifyPixpin(_ invoke: Invoke) { pixpinUnavailable(invoke) }
  @objc public func openInPixpin(_ invoke: Invoke) { pixpinUnavailable(invoke) }
}

extension TtsPlugin: AVSpeechSynthesizerDelegate {
  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didStart utterance: AVSpeechUtterance) {
    ifCurrent(utterance) { id in self.trigger("start", data: ["id": id]) }
  }

  func speechSynthesizer(
    _ synthesizer: AVSpeechSynthesizer, willSpeakRangeOfSpeechString characterRange: NSRange,
    utterance: AVSpeechUtterance
  ) {
    guard characterRange.location != NSNotFound else { return }
    ifCurrent(utterance) { id in
      self.trigger(
        "word",
        data: [
          "id": id, "start": characterRange.location,
          "end": characterRange.location + characterRange.length,
        ])
    }
  }

  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
    ifCurrent(utterance) { id in
      self.current = nil
      self.currentId = ""
      self.scheduleRelease()
      self.trigger("end", data: ["id": id])
    }
  }

  /// Si la que suena se cancela sin pedirlo la web (la paró el sistema), se avisa como error.
  func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
    ifCurrent(utterance) { id in
      self.current = nil
      self.currentId = ""
      self.scheduleRelease()
      self.trigger("error", data: ["id": id])
    }
  }
}

extension TtsPlugin: QLPreviewControllerDataSource {
  func numberOfPreviewItems(in controller: QLPreviewController) -> Int {
    return previewURL == nil ? 0 : 1
  }

  func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
    return (previewURL ?? URL(fileURLWithPath: "/")) as NSURL
  }
}

@_cdecl("init_plugin_lv_tts")
public func initPlugin() -> Plugin {
  return TtsPlugin()
}

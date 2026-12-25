import AVFoundation
import ExpoModulesCore
import UIKit
import VisionKit

public class TokenScannerModule: Module {
  private var activeCoordinator: AnyObject?
  private var isPreparingScanner = false

  public func definition() -> ModuleDefinition {
    Name("TokenScanner")

    Function("isSupported") { () -> Bool in
      guard #available(iOS 16.0, *) else {
        return false
      }
      if Thread.isMainThread {
        return MainActor.assumeIsolated { DataScannerViewController.isSupported }
      }
      return DispatchQueue.main.sync {
        DataScannerViewController.isSupported
      }
    }

    AsyncFunction("scanToken") { [weak self] (promise: Promise) in
      guard #available(iOS 16.0, *) else {
        promise.reject("UNSUPPORTED", "当前 iOS 版本不支持相机实时文字识别（需要 iOS 16+）")
        return
      }

      Task { @MainActor in
        guard let module = self else {
          promise.reject("CANCELLED", "模块已释放")
          return
        }

        guard module.activeCoordinator == nil && !module.isPreparingScanner else {
          promise.reject("BUSY", "相机扫描界面正在使用中")
          return
        }

        guard DataScannerViewController.isSupported else {
          promise.reject("UNSUPPORTED", "当前设备不支持相机实时文字识别（模拟器或旧机型不支持）")
          return
        }

        module.isPreparingScanner = true
        defer { module.isPreparingScanner = false }

        let status = AVCaptureDevice.authorizationStatus(for: .video)
        let granted: Bool
        switch status {
        case .authorized:
          granted = true
        case .notDetermined:
          granted = await AVCaptureDevice.requestAccess(for: .video)
        default:
          granted = false
        }

        guard granted else {
          promise.reject("PERMISSION_DENIED", "未获得相机权限，请在系统设置中开启相机权限")
          return
        }

        guard DataScannerViewController.isAvailable else {
          promise.reject("UNAVAILABLE", "相机识别暂不可用，请检查相机权限设置")
          return
        }

        guard let presenter = module.topViewController() else {
          promise.reject("NO_PRESENTER", "无法打开相机扫描界面")
          return
        }

        weak var createdCoordinator: AnyObject?
        let coordinator = VisionKitTokenCoordinator { [weak module] result in
          if let created = createdCoordinator, module?.activeCoordinator === created {
            module?.activeCoordinator = nil
          }
          switch result {
          case .success(let token):
            promise.resolve(token)
          case .failure(let error):
            promise.reject("SCAN_FAILED", error.localizedDescription)
          }
        }
        createdCoordinator = coordinator

        module.activeCoordinator = coordinator
        coordinator.present(from: presenter)
      }
    }
  }

  @MainActor
  private func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive }

    let keyWindow = scenes
      .flatMap { $0.windows }
      .first { $0.isKeyWindow } ?? scenes.first?.windows.first

    var current = keyWindow?.rootViewController
    while let presented = current?.presentedViewController {
      current = presented
    }
    return current
  }
}

@available(iOS 16.0, *)
@MainActor
private final class VisionKitTokenCoordinator: NSObject, DataScannerViewControllerDelegate, UIAdaptivePresentationControllerDelegate {
  // Matches UUID v4 tokens like xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx (tolerating spaces around hyphens from OCR)
  private static let uuidRegex = try? NSRegularExpression(
    pattern: "[0-9a-fA-F]{8}\\s*-\\s*[0-9a-fA-F]{4}\\s*-\\s*[0-9a-fA-F]{4}\\s*-\\s*[0-9a-fA-F]{4}\\s*-\\s*[0-9a-fA-F]{12}",
    options: []
  )

  private let completion: (Result<String?, Error>) -> Void
  private var didFinish = false
  private weak var scannerVC: DataScannerViewController?
  private weak var navVC: UINavigationController?

  init(completion: @escaping (Result<String?, Error>) -> Void) {
    self.completion = completion
  }

  func present(from presenter: UIViewController) {
    let scanner = DataScannerViewController(
      recognizedDataTypes: [.text()],
      qualityLevel: .accurate,
      recognizesMultipleItems: true,
      isHighFrameRateTrackingEnabled: false,
      isPinchToZoomEnabled: true,
      isGuidanceEnabled: true,
      isHighlightingEnabled: true
    )
    scanner.delegate = self
    scanner.navigationItem.title = "扫描 V2EX Token"
    scanner.navigationItem.leftBarButtonItem = UIBarButtonItem(
      title: "取消",
      style: .plain,
      target: self,
      action: #selector(handleCancel)
    )
    self.scannerVC = scanner

    setupOverlay(on: scanner)

    let nav = UINavigationController(rootViewController: scanner)
    nav.modalPresentationStyle = .fullScreen
    nav.presentationController?.delegate = self
    let appearance = UINavigationBarAppearance()
    appearance.configureWithTransparentBackground()
    appearance.titleTextAttributes = [.foregroundColor: UIColor.white]
    nav.navigationBar.standardAppearance = appearance
    nav.navigationBar.scrollEdgeAppearance = appearance
    nav.navigationBar.tintColor = .white
    self.navVC = nav

    presenter.present(nav, animated: true) { [weak self, weak scanner] in
      guard let scanner else { return }
      do {
        try scanner.startScanning()
      } catch {
        self?.finish(.failure(error), dismiss: true)
      }
    }
  }

  private func setupOverlay(on scanner: DataScannerViewController) {
    // overlayContainerView is non-interactive by design in VisionKit, so only place passive guidance here
    let overlay = scanner.overlayContainerView

    let pill = UIView()
    pill.backgroundColor = UIColor.black.withAlphaComponent(0.62)
    pill.layer.cornerRadius = 18
    pill.translatesAutoresizingMaskIntoConstraints = false

    let label = UILabel()
    label.text = "对准 V2EX Token 文本即可自动识别"
    label.textColor = .white
    label.font = .systemFont(ofSize: 14, weight: .medium)
    label.translatesAutoresizingMaskIntoConstraints = false

    pill.addSubview(label)
    overlay.addSubview(pill)

    NSLayoutConstraint.activate([
      pill.bottomAnchor.constraint(equalTo: overlay.safeAreaLayoutGuide.bottomAnchor, constant: -28),
      pill.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),

      label.topAnchor.constraint(equalTo: pill.topAnchor, constant: 10),
      label.bottomAnchor.constraint(equalTo: pill.bottomAnchor, constant: -10),
      label.leadingAnchor.constraint(equalTo: pill.leadingAnchor, constant: 16),
      label.trailingAnchor.constraint(equalTo: pill.trailingAnchor, constant: -16),
    ])
  }

  @objc private func handleCancel() {
    finish(.success(nil), dismiss: true)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(.success(nil), dismiss: false)
  }

  func dataScanner(
    _ dataScanner: DataScannerViewController,
    didAdd addedItems: [RecognizedItem],
    allItems: [RecognizedItem]
  ) {
    inspectItems(addedItems)
  }

  func dataScanner(
    _ dataScanner: DataScannerViewController,
    didUpdate updatedItems: [RecognizedItem],
    allItems: [RecognizedItem]
  ) {
    inspectItems(updatedItems)
  }

  func dataScanner(
    _ dataScanner: DataScannerViewController,
    didTapOn item: RecognizedItem
  ) {
    guard case .text(let textItem) = item else { return }
    if let token = extractUuid(from: textItem.transcript) {
      let generator = UINotificationFeedbackGenerator()
      generator.notificationOccurred(.success)
      finish(.success(token), dismiss: true)
    }
  }

  private func inspectItems(_ items: [RecognizedItem]) {
    guard !didFinish else { return }
    for item in items {
      guard case .text(let textItem) = item else { continue }
      if let token = extractUuid(from: textItem.transcript) {
        let generator = UINotificationFeedbackGenerator()
        generator.notificationOccurred(.success)
        finish(.success(token), dismiss: true)
        return
      }
    }
  }

  private func extractUuid(from text: String) -> String? {
    guard let regex = Self.uuidRegex else { return nil }
    let range = NSRange(text.startIndex..<text.endIndex, in: text)
    guard let match = regex.firstMatch(in: text, options: [], range: range),
          let swiftRange = Range(match.range, in: text) else {
      return nil
    }
    let raw = String(text[swiftRange])
    return raw.replacingOccurrences(of: " ", with: "").lowercased()
  }

  private func finish(_ result: Result<String?, Error>, dismiss: Bool) {
    guard !didFinish else { return }
    didFinish = true

    scannerVC?.stopScanning()
    let presentedVC: UIViewController? = navVC ?? scannerVC
    if let vc = presentedVC, dismiss, vc.presentingViewController != nil {
      vc.dismiss(animated: true) {
        self.completion(result)
      }
      return
    }
    completion(result)
  }
}

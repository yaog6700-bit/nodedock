import AVFoundation
import AVKit
import CryptoKit
import ExpoModulesCore
import Foundation
import ImageIO
import LocalAuthentication
import StoreKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers
import Vision
import WebKit

public class CookieBridgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CookieBridge")

    OnCreate {
      Task { @MainActor in
        NSLaunchAuroraWindowManager.shared.presentOnColdLaunchIfNeeded()
        NSAppPrivacyLockController.shared.bootstrapIfNeeded()
      }
    }

    AsyncFunction("syncWebViewCookiesToNative") { (domain: String, promise: Promise) in
      Task { @MainActor in
        let normalizedTarget = Self.normalizeDomain(domain)
        let now = Date()
        let store = WKWebsiteDataStore.default().httpCookieStore
        let cookies = await Self.getAllWebCookies(from: store)
        let sharedStorage = HTTPCookieStorage.shared
        var syncedCount = 0

        // Purge expired cookies in HTTPCookieStorage first so stale tokens never linger.
        for existing in (sharedStorage.cookies ?? [])
          where Self.matches(cookie: existing, targetDomain: normalizedTarget)
            && !Self.isCookieAlive(existing, now: now) {
          sharedStorage.deleteCookie(existing)
        }

        for cookie in cookies
          where Self.matches(cookie: cookie, targetDomain: normalizedTarget)
            && Self.isCookieAlive(cookie, now: now) {
          // Drop stale same-name cookies stored under a different subdomain variant first.
          for stale in (sharedStorage.cookies ?? []) where stale.name == cookie.name
            && stale.domain != cookie.domain
            && Self.matches(cookie: stale, targetDomain: normalizedTarget) {
            sharedStorage.deleteCookie(stale)
          }
          sharedStorage.setCookie(cookie)
          syncedCount += 1
        }

        promise.resolve(syncedCount)
      }
    }

    AsyncFunction("syncNativeCookiesToWebView") { (domain: String, promise: Promise) in
      Task { @MainActor in
        let normalizedTarget = Self.normalizeDomain(domain)
        let now = Date()
        let store = WKWebsiteDataStore.default().httpCookieStore
        let existingWebCookies = await Self.getAllWebCookies(from: store)
          .filter { Self.matches(cookie: $0, targetDomain: normalizedTarget) && Self.isCookieAlive($0, now: now) }
        // WKWebView is the authoritative source for live web sessions and rotated cookies;
        // only backfill missing cookies and NEVER overwrite a live WebView cookie with an older HTTPCookieStorage copy.
        var existingNames = Set(existingWebCookies.map { $0.name })
        let cookies = HTTPCookieStorage.shared.cookies ?? []
        var syncedCount = 0

        for cookie in cookies
          where Self.matches(cookie: cookie, targetDomain: normalizedTarget)
            && Self.isCookieAlive(cookie, now: now)
            && !existingNames.contains(cookie.name) {
          await Self.setWebCookie(cookie, in: store)
          existingNames.insert(cookie.name)
          syncedCount += 1
        }

        promise.resolve(syncedCount)
      }
    }

    AsyncFunction("getCookieHeader") { (domain: String, promise: Promise) in
      Task { @MainActor in
        let normalizedTarget = Self.normalizeDomain(domain)
        let now = Date()
        let store = WKWebsiteDataStore.default().httpCookieStore
        let webCookies = await Self.getAllWebCookies(from: store)
        let sharedStorage = HTTPCookieStorage.shared

        var byName: [String: String] = [:]
        for cookie in (sharedStorage.cookies ?? [])
          where Self.matches(cookie: cookie, targetDomain: normalizedTarget) {
          if Self.isCookieAlive(cookie, now: now) {
            byName[cookie.name] = cookie.value
          } else {
            sharedStorage.deleteCookie(cookie)
          }
        }
        for cookie in webCookies
          where Self.matches(cookie: cookie, targetDomain: normalizedTarget)
            && Self.isCookieAlive(cookie, now: now) {
          sharedStorage.setCookie(cookie)
          byName[cookie.name] = cookie.value
        }

        let header = byName
          .sorted { $0.key < $1.key }
          .map { "\($0.key)=\($0.value)" }
          .joined(separator: "; ")

        promise.resolve(header)
      }
    }

    AsyncFunction("clearCookies") { (domain: String, promise: Promise) in
      Task { @MainActor in
        let normalizedTarget = Self.normalizeDomain(domain)
        let sharedStorage = HTTPCookieStorage.shared
        for cookie in (sharedStorage.cookies ?? []) where Self.matches(cookie: cookie, targetDomain: normalizedTarget) {
          sharedStorage.deleteCookie(cookie)
        }

        let dataStore = WKWebsiteDataStore.default()
        let store = dataStore.httpCookieStore
        let webCookies = await Self.getAllWebCookies(from: store)
        for cookie in webCookies where Self.matches(cookie: cookie, targetDomain: normalizedTarget) {
          await Self.deleteWebCookie(cookie, from: store)
        }

        // 同时清理 WKWebsiteDataStore 中该域名的站点存储（LocalStorage / SessionStorage / IndexedDB / Cookies）
        // 以及 WebKit HTTP 磁盘与内存缓存，避免退出或删除账号后重新打开登录页时命中残留状态导致不渲染输入框。
        let allTypes = WKWebsiteDataStore.allWebsiteDataTypes()
        let records = await Self.fetchWebsiteDataRecords(from: dataStore, types: allTypes)
        let matchingRecords = records.filter { record in
          guard !normalizedTarget.isEmpty else { return true }
          let name = record.displayName.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
          return name == normalizedTarget
            || name.hasSuffix(".\(normalizedTarget)")
            || normalizedTarget.hasSuffix(".\(name)")
        }
        if !matchingRecords.isEmpty {
          await Self.removeWebsiteData(from: dataStore, types: allTypes, records: matchingRecords)
        }

        let cacheTypes: Set<String> = [
          WKWebsiteDataTypeDiskCache,
          WKWebsiteDataTypeMemoryCache,
          WKWebsiteDataTypeFetchCache,
          WKWebsiteDataTypeOfflineWebApplicationCache,
        ]
        await Self.removeWebsiteDataModifiedSinceDistantPast(from: dataStore, types: cacheTypes)
        URLCache.shared.removeAllCachedResponses()

        promise.resolve(true)
      }
    }

    AsyncFunction("requestStoreReview") { (promise: Promise) in
      Task { @MainActor in
        let activeScene = UIApplication.shared.connectedScenes
          .compactMap { $0 as? UIWindowScene }
          .first { $0.activationState == .foregroundActive }
          ?? UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first

        guard let scene = activeScene else {
          promise.resolve(false)
          return
        }

        if #available(iOS 18.0, *) {
          AppStore.requestReview(in: scene)
        } else {
          SKStoreReviewController.requestReview(in: scene)
        }
        promise.resolve(true)
      }
    }

    Function("showToast") { (options: [String: Any]) in
      let title = (options["title"] as? String) ?? ""
      let subtitle = options["message"] as? String
      let preset = ((options["preset"] as? String) ?? "success").lowercased()
      let customSymbol = options["systemImage"] as? String
      let customTintHex = options["tintHex"] as? String
      let sticky = (options["sticky"] as? Bool) ?? false

      let defaultDuration: Double
      let defaultSymbol: String
      let defaultTint: Color
      let defaultHaptic: ODToastHaptic

      switch preset {
      case "error":
        defaultDuration = 4.2
        defaultSymbol = "exclamationmark.triangle.fill"
        defaultTint = .red
        defaultHaptic = .error
      case "info":
        defaultDuration = 2.4
        defaultSymbol = "info.circle.fill"
        defaultTint = Color(uiColor: .systemBlue)
        defaultHaptic = .light
      default:
        defaultDuration = 2.4
        defaultSymbol = "checkmark.circle.fill"
        defaultTint = .green
        defaultHaptic = .success
      }

      let rawDuration = options["duration"] as? Double
      let duration: TimeInterval? = sticky ? nil : (rawDuration ?? defaultDuration)
      let symbol = (customSymbol?.isEmpty == false) ? customSymbol! : defaultSymbol
      let tint = Self.parseHexColor(customTintHex) ?? defaultTint
      let haptic: ODToastHaptic
      if let rawHaptic = (options["haptic"] as? String)?.lowercased(),
         let parsed = ODToastHaptic(rawValue: rawHaptic) {
        haptic = parsed
      } else {
        haptic = defaultHaptic
      }

      ODToastManager.shared.show(
        title: title,
        subtitle: subtitle,
        systemImage: symbol,
        tint: tint,
        haptic: haptic,
        duration: duration
      )
    }

    Function("dismissToast") {
      ODToastManager.shared.dismiss()
    }

    AsyncFunction("getPrivacyLockStateAsync") { (promise: Promise) in
      Task { @MainActor in
        NSAppPrivacyLockController.shared.bootstrapIfNeeded()
        promise.resolve(NSAppPrivacyLockController.shared.snapshotDictionary())
      }
    }

    AsyncFunction("togglePrivacyLock") { (enabling: Bool, promise: Promise) in
      Task { @MainActor in
        let result = await NSAppPrivacyLockController.shared.verifyAndSetLockEnabled(enabling)
        promise.resolve([
          "allowed": result.allowed,
          "errorMessage": result.errorMessage as Any,
          "state": NSAppPrivacyLockController.shared.snapshotDictionary(),
        ])
      }
    }

    AsyncFunction("setPrivacyLockGracePeriod") { (rawPeriod: String, promise: Promise) in
      Task { @MainActor in
        NSAppPrivacyLockController.shared.setGracePeriod(rawValue: rawPeriod)
        promise.resolve(NSAppPrivacyLockController.shared.snapshotDictionary())
      }
    }

    AsyncFunction("setBlurInAppSwitcher") { (enabled: Bool, promise: Promise) in
      Task { @MainActor in
        NSAppPrivacyLockController.shared.setBlurInAppSwitcher(enabled)
        promise.resolve(NSAppPrivacyLockController.shared.snapshotDictionary())
      }
    }

    AsyncFunction("uploadNodeImage") {
      (fileUri: String, fileName: String, mimeType: String, apiKey: String, endpoint: String, promise: Promise) in
      Task.detached(priority: .userInitiated) {
        do {
          let result = try await NSNodeImageNativeUploader.upload(
            fileUri: fileUri,
            fileName: fileName,
            mimeType: mimeType,
            apiKey: apiKey,
            endpointString: endpoint
          )
          promise.resolve(result)
        } catch {
          promise.reject("NODEIMAGE_UPLOAD_ERROR", error.localizedDescription)
        }
      }
    }

    AsyncFunction("prepareAvatarPngBase64") { (fileUri: String, promise: Promise) in
      Task.detached(priority: .userInitiated) {
        do {
          let data = try NSAvatarNativeUploader.prepareSquarePngData(fileUri: fileUri, side: 256)
          promise.resolve(data.base64EncodedString())
        } catch {
          promise.reject("AVATAR_PREPARE_ERROR", error.localizedDescription)
        }
      }
    }

    AsyncFunction("uploadNodeSeekAvatar") {
      (fileUri: String, cookieHeader: String, csrfToken: String, userAgent: String, endpoint: String, promise: Promise) in
      Task.detached(priority: .userInitiated) {
        do {
          let result = try await NSAvatarNativeUploader.upload(
            fileUri: fileUri,
            cookieHeader: cookieHeader,
            csrfToken: csrfToken,
            userAgent: userAgent,
            endpointString: endpoint
          )
          promise.resolve(result)
        } catch {
          promise.reject("AVATAR_UPLOAD_ERROR", error.localizedDescription)
        }
      }
    }

    AsyncFunction("ensureCookieHeaderInWebView") { (domain: String, cookieHeader: String?, promise: Promise) in
      Task { @MainActor in
        let count = await Self.seedCookiesIntoWebStore(domain: domain, cookieHeader: cookieHeader)
        promise.resolve(count)
      }
    }

    AsyncFunction("presentNodeImageAuth") { (userAgent: String, cookieHeader: String?, promise: Promise) in
      Task { @MainActor in
        _ = await Self.seedCookiesIntoWebStore(domain: "nodeseek.com", cookieHeader: cookieHeader)

        guard let presenter = Self.topViewController() else {
          promise.reject("NO_VIEW_CONTROLLER", "无法找到当前页面容器")
          return
        }

        var settled = false
        let finish: @MainActor (String) -> Void = { rawKey in
          guard !settled else { return }
          settled = true
          promise.resolve(rawKey)
        }

        let authVC = NodeImageAuthViewController(
          userAgent: userAgent,
          onComplete: { apiKey in
            Task { @MainActor in
              // Sync newly authenticated nodeimage.com cookies to HTTPCookieStorage as well
              let store = WKWebsiteDataStore.default().httpCookieStore
              let cookies = await Self.getAllWebCookies(from: store)
              for cookie in cookies where Self.matches(cookie: cookie, targetDomain: "nodeimage.com") {
                HTTPCookieStorage.shared.setCookie(cookie)
              }
              finish(apiKey)
            }
          },
          onCancel: {
            finish("")
          }
        )

        let nav = NodeImageAuthNavigationController(rootViewController: authVC)
        nav.onInteractiveDismiss = {
          finish("")
        }
        nav.modalPresentationStyle = .pageSheet
        presenter.present(nav, animated: true)
      }
    }

    AsyncFunction("presentStardustPayment") {
      (
        postUrl: String,
        paymentUrl: String,
        memberId: Int,
        refId: Int,
        userAgent: String,
        cookieHeader: String?,
        promise: Promise
      ) in
      Task { @MainActor in
        _ = await Self.seedCookiesIntoWebStore(domain: "nodeseek.com", cookieHeader: cookieHeader)

        guard let presenter = Self.topViewController() else {
          promise.reject("NO_VIEW_CONTROLLER", "无法找到当前页面容器")
          return
        }

        var settled = false
        let finish: @MainActor (Bool) -> Void = { completed in
          guard !settled else { return }
          settled = true
          Task { @MainActor in
            let store = WKWebsiteDataStore.default().httpCookieStore
            let cookies = await Self.getAllWebCookies(from: store)
            for cookie in cookies where Self.matches(cookie: cookie, targetDomain: "nodeseek.com") {
              HTTPCookieStorage.shared.setCookie(cookie)
            }
            promise.resolve(completed)
          }
        }

        let paymentVC = StardustPaymentSheetViewController(
          postUrlString: postUrl,
          paymentUrlString: paymentUrl,
          memberId: memberId,
          refId: refId,
          userAgent: userAgent,
          onFinish: { completed in
            finish(completed)
          }
        )

        let nav = NodeImageAuthNavigationController(rootViewController: paymentVC)
        nav.onInteractiveDismiss = {
          finish(false)
        }
        nav.modalPresentationStyle = .pageSheet
        if let sheet = nav.sheetPresentationController {
          sheet.detents = [.medium(), .large()]
          sheet.prefersGrabberVisible = true
          sheet.selectedDetentIdentifier = .large
        }
        presenter.present(nav, animated: true)
      }
    }

    AsyncFunction("presentVideoPlayer") {
      (videoUrl: String, userAgent: String, cookieHeader: String?, promise: Promise) in
      Task { @MainActor in
        let trimmed = videoUrl.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: trimmed),
              let scheme = url.scheme?.lowercased(),
              scheme == "https" || scheme == "http" else {
          promise.reject("INVALID_VIDEO_URL", "无效的视频地址")
          return
        }

        if let host = url.host?.lowercased(),
           host == "nodeseek.com" || host.hasSuffix(".nodeseek.com") {
          _ = await Self.seedCookiesIntoWebStore(domain: "nodeseek.com", cookieHeader: cookieHeader)
        }

        guard let presenter = Self.topViewController() else {
          promise.reject("NO_VIEW_CONTROLLER", "无法找到当前页面容器")
          return
        }

        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .moviePlayback, options: [])
        try? AVAudioSession.sharedInstance().setActive(true)

        var assetOptions: [String: Any] = [:]
        if #available(iOS 16.0, *), !userAgent.isEmpty {
          assetOptions[AVURLAssetHTTPUserAgentKey] = userAgent
        }

        var mergedCookies: [HTTPCookie] = HTTPCookieStorage.shared.cookies(for: url) ?? []
        if let host = url.host?.lowercased() {
          let webCookies = await Self.getAllWebCookies(from: WKWebsiteDataStore.default().httpCookieStore)
          var existingKeys = Set(mergedCookies.map { "\($0.domain)|\($0.path)|\($0.name)" })
          for c in webCookies where Self.matches(cookie: c, targetDomain: host) && Self.isCookieAlive(c, now: Date()) {
            let key = "\(c.domain)|\(c.path)|\(c.name)"
            if !existingKeys.contains(key) {
              existingKeys.insert(key)
              mergedCookies.append(c)
            }
          }
        }
        if !mergedCookies.isEmpty {
          assetOptions[AVURLAssetHTTPCookiesKey] = mergedCookies
        }

        let asset = AVURLAsset(url: url, options: assetOptions)
        let playerItem = AVPlayerItem(asset: asset)
        let player = AVPlayer(playerItem: playerItem)
        let playerVC = NativeInlineAVPlayerViewController()
        playerVC.player = player
        playerVC.allowsPictureInPicturePlayback = true
        playerVC.updatesNowPlayingInfoCenter = true
        playerVC.modalPresentationStyle = .fullScreen

        presenter.present(playerVC, animated: true) {
          player.play()
          promise.resolve(true)
        }
      }
    }

    AsyncFunction("copyImageToPasteboard") { (fileUri: String, isGif: Bool, promise: Promise) in
      Task.detached(priority: .userInitiated) {
        do {
          let trimmedUri = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
          let fileURL: URL
          if let parsed = URL(string: trimmedUri), parsed.isFileURL {
            fileURL = parsed
          } else {
            fileURL = URL(fileURLWithPath: trimmedUri)
          }
          let data = try Data(contentsOf: fileURL)
          await MainActor.run {
            if isGif {
              UIPasteboard.general.setData(data, forPasteboardType: UTType.gif.identifier)
              promise.resolve(true)
            } else if let image = UIImage(data: data) {
              UIPasteboard.general.image = image
              promise.resolve(true)
            } else {
              promise.reject("PASTEBOARD_DECODE_ERROR", "无法解码图片内容")
            }
          }
        } catch {
          promise.reject("PASTEBOARD_COPY_ERROR", error.localizedDescription)
        }
      }
    }

    AsyncFunction("detectImageQRCode") { (fileUri: String, promise: Promise) in
      Task.detached(priority: .utility) {
        let trimmedUri = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
        let fileURL: URL
        if let parsed = URL(string: trimmedUri), parsed.isFileURL {
          fileURL = parsed
        } else {
          fileURL = URL(fileURLWithPath: trimmedUri)
        }
        guard FileManager.default.fileExists(atPath: fileURL.path) else {
          promise.resolve("")
          return
        }
        let request = VNDetectBarcodesRequest()
        request.symbologies = [.qr]
        let handler = VNImageRequestHandler(url: fileURL, options: [:])
        do {
          try handler.perform([request])
          let payload = request.results?
            .compactMap { $0.payloadStringValue?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .first { !$0.isEmpty } ?? ""
          promise.resolve(payload)
        } catch {
          promise.resolve("")
        }
      }
    }

    AsyncFunction("rasterizeSvgToPngFile") { (svgUrl: String, userAgent: String, promise: Promise) in
      Task { @MainActor in
        do {
          let result = try await NSSvgWebSnapshotRenderer.shared.render(
            svgUrlString: svgUrl,
            userAgent: userAgent
          )
          promise.resolve(result)
        } catch {
          promise.reject("SVG_RASTERIZE_ERROR", error.localizedDescription)
        }
      }
    }

    AsyncFunction("resolveAvatarUri") { (avatarUrl: String, cookieHeader: String?, userAgent: String, promise: Promise) in
      Task { @MainActor in
        do {
          let result = try await NSAvatarSvgResolver.shared.resolve(
            urlString: avatarUrl,
            cookieHeader: cookieHeader,
            userAgent: userAgent
          )
          promise.resolve(result)
        } catch {
          promise.reject("AVATAR_RESOLVE_ERROR", error.localizedDescription)
        }
      }
    }

    AsyncFunction("clearAvatarCache") { (promise: Promise) in
      Task { @MainActor in
        NSAvatarSvgResolver.shared.clearCache()
        promise.resolve(true)
      }
    }

    AsyncFunction("renderAnsiTerminalToPngFile") { (ansi: String, promise: Promise) in
      Task { @MainActor in
        do {
          let result = try await NSTerminalSnapshotRenderer.shared.render(ansi: ansi)
          promise.resolve(result)
        } catch {
          promise.reject("ANSI_TERMINAL_RENDER_ERROR", error.localizedDescription)
        }
      }
    }

    AsyncFunction("dismissLaunchAnimation") { (promise: Promise) in
      Task { @MainActor in
        NSLaunchAuroraWindowManager.shared.requestDismissWhenReady()
        promise.resolve(true)
      }
    }

    AsyncFunction("replayLaunchAnimation") { (promise: Promise) in
      Task { @MainActor in
        NSLaunchAuroraWindowManager.shared.replayForPreview()
        promise.resolve(true)
      }
    }

    AsyncFunction("playHolidayEffect") { (theme: String, mode: String?, promise: Promise) in
      Task { @MainActor in
        NSHolidayParticleWindowManager.shared.play(theme: theme, mode: mode ?? "burst")
        promise.resolve(true)
      }
    }

    AsyncFunction("stopHolidayEffect") { (promise: Promise) in
      Task { @MainActor in
        NSHolidayParticleWindowManager.shared.stopAll()
        promise.resolve(true)
      }
    }

    AsyncFunction("syncLaunchAccount") { (username: String?, avatarUrl: String?, userAgent: String?, forceRefresh: Bool?, uid: Int?, promise: Promise) in
      Task {
        await NSLaunchAccountAvatarStore.shared.sync(
          username: username,
          uid: uid,
          avatarUrlString: avatarUrl,
          userAgent: userAgent ?? "",
          forceRefresh: forceRefresh ?? false
        )
        promise.resolve(true)
      }
    }

    AsyncFunction("dropLocalUploadedAvatar") { (avatarUrlOrUid: String, promise: Promise) in
      let trimmed = avatarUrlOrUid.trimmingCharacters(in: .whitespacesAndNewlines)
      let uid = Int(trimmed) ?? NSLaunchAccountAvatarStore.extractAvatarUid(from: trimmed) ?? 0
      if uid > 0 {
        NSLaunchAccountAvatarStore.dropLocalUploadedAvatars(forUid: uid)
      }
      promise.resolve(true)
    }

    AsyncFunction("commitUploadedAvatar") { (username: String, uid: Int, fileUri: String, promise: Promise) in
      Task.detached(priority: .userInitiated) {
        do {
          let pngData = try NSAvatarNativeUploader.prepareSquarePngData(fileUri: fileUri, side: 256)
          let savedFileUri = try await NSLaunchAccountAvatarStore.shared.commitLocalUploadedAvatar(
            username: username,
            uid: uid,
            pngData: pngData
          )
          promise.resolve(savedFileUri)
        } catch {
          promise.reject("COMMIT_AVATAR_ERROR", error.localizedDescription)
        }
      }
    }

    AsyncFunction("getLaunchAnimationEnabled") { (promise: Promise) in
      promise.resolve(NSLaunchAuroraWindowManager.isLaunchAnimationEnabled())
    }

    AsyncFunction("setLaunchAnimationEnabled") { (enabled: Bool, promise: Promise) in
      NSLaunchAuroraWindowManager.setLaunchAnimationEnabled(enabled)
      if !enabled {
        Task { @MainActor in
          NSLaunchAuroraWindowManager.shared.dismissImmediately()
        }
      }
      promise.resolve(enabled)
    }

    AsyncFunction("getSeekMailStateAsync") { (promise: Promise) in
      Self.handleGetSeekMailState(promise: promise)
    }

    AsyncFunction("presentSeekMail") { (colorScheme: String?, promise: Promise) in
      Self.handlePresentSeekMail(colorScheme: colorScheme, promise: promise)
    }

    AsyncFunction("clearSeekMailData") { (promise: Promise) in
      Self.handleClearSeekMailData(promise: promise)
    }

    AsyncFunction("openUniversalLink") { (urlString: String, promise: Promise) in
      let trimmed = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
      guard let url = URL(string: trimmed),
            let scheme = url.scheme?.lowercased(),
            scheme == "https" || scheme == "http" else {
        promise.resolve(false)
        return
      }
      Task { @MainActor in
        UIApplication.shared.open(url, options: [.universalLinksOnly: true]) { opened in
          promise.resolve(opened)
        }
      }
    }

    View(MediaContextMenuView.self) {
      Events("onMenuAction", "onMenuVisibilityChange")

      Prop("mediaKind") { (view: MediaContextMenuView, kind: String?) in
        view.mediaKind = kind ?? "image"
      }

      Prop("totalCount") { (view: MediaContextMenuView, count: Int?) in
        view.totalCount = max(1, count ?? 1)
      }

      Prop("qrText") { (view: MediaContextMenuView, qr: String?) in
        view.qrText = qr ?? ""
      }

      Prop("previewCornerRadius") { (view: MediaContextMenuView, radius: CGFloat?) in
        view.previewCornerRadius = max(0, radius ?? 10)
      }

      Prop("menuEnabled") { (view: MediaContextMenuView, enabled: Bool?) in
        view.menuEnabled = enabled ?? true
      }
    }

    View(TopicContextMenuView.self) {
      Events("onMenuAction", "onMenuVisibilityChange")

      Prop("inReadLater") { (view: TopicContextMenuView, val: Bool?) in
        view.inReadLater = val ?? false
      }

      Prop("isCollected") { (view: TopicContextMenuView, val: Bool?) in
        view.isCollected = val ?? false
      }

      Prop("isRead") { (view: TopicContextMenuView, val: Bool?) in
        view.isRead = val ?? false
      }

      Prop("isCardMode") { (view: TopicContextMenuView, val: Bool?) in
        view.isCardMode = val ?? true
      }

      Prop("menuEnabled") { (view: TopicContextMenuView, enabled: Bool?) in
        view.menuEnabled = enabled ?? true
      }
    }
  }

  private static func parseHexColor(_ hex: String?) -> Color? {
    guard var cleaned = hex?.trimmingCharacters(in: .whitespacesAndNewlines), !cleaned.isEmpty else {
      return nil
    }
    if cleaned.hasPrefix("#") {
      cleaned.removeFirst()
    }
    guard cleaned.count == 6, let rgb = UInt64(cleaned, radix: 16) else {
      return nil
    }
    let r = Double((rgb >> 16) & 0xFF) / 255.0
    let g = Double((rgb >> 8) & 0xFF) / 255.0
    let b = Double(rgb & 0xFF) / 255.0
    return Color(.sRGB, red: r, green: g, blue: b, opacity: 1.0)
  }

  private static func normalizeDomain(_ raw: String) -> String {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if let url = URL(string: trimmed), let host = url.host?.lowercased() {
      return host.trimmingCharacters(in: CharacterSet(charactersIn: "."))
    }
    return trimmed.trimmingCharacters(in: CharacterSet(charactersIn: "."))
  }

  private static func matches(cookie: HTTPCookie, targetDomain: String) -> Bool {
    guard !targetDomain.isEmpty else { return true }
    let cookieDomain = cookie.domain.trimmingCharacters(in: CharacterSet(charactersIn: ".")).lowercased()
    return cookieDomain == targetDomain
      || cookieDomain.hasSuffix(".\(targetDomain)")
      || targetDomain.hasSuffix(".\(cookieDomain)")
  }

  private static func isCookieAlive(_ cookie: HTTPCookie, now: Date = Date()) -> Bool {
    if let expires = cookie.expiresDate {
      return expires > now
    }
    return true
  }

  @MainActor
  private static func getAllWebCookies(from store: WKHTTPCookieStore) async -> [HTTPCookie] {
    await withCheckedContinuation { continuation in
      store.getAllCookies { cookies in
        continuation.resume(returning: cookies)
      }
    }
  }

  @MainActor
  private static func setWebCookie(_ cookie: HTTPCookie, in store: WKHTTPCookieStore) async {
    await withCheckedContinuation { continuation in
      store.setCookie(cookie) {
        continuation.resume(returning: ())
      }
    }
  }

  @MainActor
  private static func deleteWebCookie(_ cookie: HTTPCookie, from store: WKHTTPCookieStore) async {
    await withCheckedContinuation { continuation in
      store.delete(cookie) {
        continuation.resume(returning: ())
      }
    }
  }

  @MainActor
  private static func fetchWebsiteDataRecords(
    from dataStore: WKWebsiteDataStore,
    types: Set<String>
  ) async -> [WKWebsiteDataRecord] {
    await withCheckedContinuation { continuation in
      dataStore.fetchDataRecords(ofTypes: types) { records in
        continuation.resume(returning: records)
      }
    }
  }

  @MainActor
  private static func removeWebsiteData(
    from dataStore: WKWebsiteDataStore,
    types: Set<String>,
    records: [WKWebsiteDataRecord]
  ) async {
    await withCheckedContinuation { continuation in
      dataStore.removeData(ofTypes: types, for: records) {
        continuation.resume(returning: ())
      }
    }
  }

  @MainActor
  private static func removeWebsiteDataModifiedSinceDistantPast(
    from dataStore: WKWebsiteDataStore,
    types: Set<String>
  ) async {
    await withCheckedContinuation { continuation in
      dataStore.removeData(ofTypes: types, modifiedSince: .distantPast) {
        continuation.resume(returning: ())
      }
    }
  }

  @MainActor
  private static func seedCookiesIntoWebStore(domain: String, cookieHeader: String?) async -> Int {
    let normalizedTarget = normalizeDomain(domain)
    let store = WKWebsiteDataStore.default().httpCookieStore
    let existingWebCookies = await getAllWebCookies(from: store)
      .filter { matches(cookie: $0, targetDomain: normalizedTarget) }
    // Any cookie name the WebView already has (on any subdomain variant) is left alone,
    // so we never create a second same-name cookie on a different domain that could shadow a fresh session.
    var existingNames = Set(existingWebCookies.map { $0.name })
    var seeded = 0

    for cookie in (HTTPCookieStorage.shared.cookies ?? []) where matches(cookie: cookie, targetDomain: normalizedTarget) {
      if !existingNames.contains(cookie.name) {
        await setWebCookie(cookie, in: store)
        existingNames.insert(cookie.name)
        seeded += 1
      }
    }

    if let rawHeader = cookieHeader?.trimmingCharacters(in: .whitespacesAndNewlines), !rawHeader.isEmpty {
      let sharedNames = Set(
        (HTTPCookieStorage.shared.cookies ?? [])
          .filter { matches(cookie: $0, targetDomain: normalizedTarget) }
          .map { $0.name }
      )
      let cookieDomain = normalizedTarget.hasPrefix(".") ? normalizedTarget : ".\(normalizedTarget)"
      for part in rawHeader.split(separator: ";") {
        let pair = part.trimmingCharacters(in: .whitespacesAndNewlines)
        guard let eqIdx = pair.firstIndex(of: "=") else { continue }
        let name = String(pair[..<eqIdx]).trimmingCharacters(in: .whitespacesAndNewlines)
        let value = String(pair[pair.index(after: eqIdx)...]).trimmingCharacters(in: .whitespacesAndNewlines)
        // Only restore cookies that exist nowhere else; never override a live cookie with a stale saved one.
        guard !name.isEmpty, !value.isEmpty, !existingNames.contains(name), !sharedNames.contains(name) else { continue }

        let props: [HTTPCookiePropertyKey: Any] = [
          .domain: cookieDomain,
          .path: "/",
          .name: name,
          .value: value,
          .secure: "TRUE",
        ]
        if let cookie = HTTPCookie(properties: props) {
          await setWebCookie(cookie, in: store)
          HTTPCookieStorage.shared.setCookie(cookie)
          existingNames.insert(name)
          seeded += 1
        }
      }
    }

    return seeded
  }

    @MainActor
  private static func topViewController() -> UIViewController? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let activeScene =
      scenes.first(where: { $0.activationState == .foregroundActive })
      ?? scenes.first(where: { $0.activationState == .foregroundInactive })
      ?? scenes.first

    guard
      let window = activeScene?.windows.first(where: {
        !($0 is ODToastPassthroughWindow)
          && !($0 is NSPrivacyShieldWindow)
          && !($0 is NSLaunchAuroraWindow)
          && !$0.isHidden
          && $0.rootViewController != nil
      })
    else {
      return nil
    }

    var current = window.rootViewController
    while let presented = current?.presentedViewController, !presented.isBeingDismissed {
      current = presented
    }
    return current
  }

  @MainActor
  private static func currentSeekMailStatePayload() -> [String: Any] {
    [
      "configured": SeekMailAPIKeyStore.shared.hasAPIKey,
      "unreadCount": SeekMailUnreadMonitor.shared.totalUnread ?? 0,
      "badgeEnabled": SeekMailTabBadgeSetting.isEnabled(),
    ]
  }

  private static func handleGetSeekMailState(promise: Promise) {
    Task { @MainActor in
      SeekMailUnreadMonitor.shared.start()
      if SeekMailAPIKeyStore.shared.hasAPIKey, SeekMailUnreadMonitor.shared.totalUnread == nil {
        let provider = SeekMailProvider<SeekMailAPI>(apiKey: {
          SeekMailAPIKeyStore.shared.apiKey()
        })
        if let counts = try? await provider.unreadCounts() {
          SeekMailUnreadMonitor.shared.applyCounts(counts)
        }
      }
      promise.resolve(Self.currentSeekMailStatePayload())
    }
  }

  private static func handlePresentSeekMail(colorScheme: String?, promise: Promise) {
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        SeekMailUnreadMonitor.shared.start()
        guard let presenter = Self.topViewController() else {
          promise.reject("NO_VIEW_CONTROLLER", "无法找到当前页面容器")
          return
        }

        let homeVC = SeekMailHomeViewController()
        let nav = SeekMailNavigationController(rootViewController: homeVC)
        nav.modalPresentationStyle = .fullScreen
        if colorScheme == "dark" {
          nav.overrideUserInterfaceStyle = .dark
        } else if colorScheme == "light" {
          nav.overrideUserInterfaceStyle = .light
        }

        var settled = false
        let finish: @MainActor () -> Void = {
          guard !settled else { return }
          settled = true
          promise.resolve(Self.currentSeekMailStatePayload())
        }

        homeVC.onClose = { [weak nav] in
          nav?.dismiss(animated: true) {
            finish()
          }
        }
        nav.onDismissed = {
          finish()
        }

        presenter.present(nav, animated: true)
      }
    }
  }

  private static func handleClearSeekMailData(promise: Promise) {
    DispatchQueue.main.async {
      MainActor.assumeIsolated {
        SeekMailSelectionStore().clear()
        SeekMailListCache().clear()
        SeekMailMemoryCache.shared.clear()
        SeekMailAPIKeyStore.shared.clear()
        SeekMailUnreadMonitor.shared.check(force: true)
        promise.resolve(true)
      }
    }
  }
}

// MARK: - Native NodeImage OAuth WebView (with real WKUIDelegate popup window.opener support)

private final class NodeImageAuthNavigationController: UINavigationController, UIAdaptivePresentationControllerDelegate {
  var onInteractiveDismiss: (() -> Void)?

  override func viewDidLoad() {
    super.viewDidLoad()
    presentationController?.delegate = self
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    onInteractiveDismiss?()
  }
}

private final class WeakNodeImageScriptHandler: NSObject, WKScriptMessageHandler {
  weak var delegate: WKScriptMessageHandler?

  init(delegate: WKScriptMessageHandler) {
    self.delegate = delegate
  }

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    delegate?.userContentController(userContentController, didReceive: message)
  }
}

private enum NodeImageNativeScripts {
  static let handlerName = "nodeImageAuthorization"

  /// Injected into `www.nodeimage.com` at document end:
  /// Watches for `ns-connect` postMessage from the `nodeseek.com/connect?target=NodeImage` popup,
  /// lets NodeImage complete `POST https://api.nodeimage.com/api/auth/verify`, and then reads
  /// `GET https://api.nodeimage.com/api/user/api-key` ONLY after `isAuthenticated === true`
  /// (never clicking `#apiBtn` while unauthenticated, avoiding the false "加载API密钥失败" toast!).
  static let bridge = """
  (() => {
    if (window.__ns2NativeNodeImageBridgeInstalled) return;
    window.__ns2NativeNodeImageBridgeInstalled = true;

    const post = (payload) => {
      try {
        window.webkit?.messageHandlers?.nodeImageAuthorization?.postMessage(payload);
      } catch (_) {}
    };

    let pollingTimer = null;
    const pollForAuthenticatedKey = () => {
      if (pollingTimer) clearInterval(pollingTimer);
      let attempts = 0;
      const checkOnce = async () => {
        attempts += 1;
        try {
          const statusRes = await fetch('https://api.nodeimage.com/api/user/status', { credentials: 'include' });
          const status = statusRes.ok ? await statusRes.json() : null;
          if (status && status.isAuthenticated) {
            if (pollingTimer) {
              clearInterval(pollingTimer);
              pollingTimer = null;
            }
            const keyRes = await fetch('https://api.nodeimage.com/api/user/api-key', { credentials: 'include' });
            const keyData = keyRes.ok ? await keyRes.json() : null;
            if (keyData && typeof keyData.api_key === 'string' && keyData.api_key.trim()) {
              post({ type: 'api-key', api_key: keyData.api_key.trim() });
              return true;
            }
            const input = document.getElementById('apiKeyInput');
            if (input && input.value && input.value.trim()) {
              post({ type: 'api-key', api_key: input.value.trim() });
              return true;
            }
          }
        } catch (_) {}
        if (attempts >= 22 && pollingTimer) {
          clearInterval(pollingTimer);
          pollingTimer = null;
        }
        return false;
      };
      void checkOnce();
      pollingTimer = setInterval(checkOnce, 450);
    };

    window.__ns2PollNodeImageApiKey = pollForAuthenticatedKey;

    window.addEventListener('message', (event) => {
      try {
        const data = event && event.data;
        if (data && typeof data === 'object' && data.source === 'ns-connect') {
          post({ type: 'ns-connect-received' });
          setTimeout(pollForAuthenticatedKey, 300);
        }
      } catch (_) {}
    });
  })();
  """

  static let probeOrStartAuth = """
  (async () => {
    const post = (payload) => {
      try {
        window.webkit?.messageHandlers?.nodeImageAuthorization?.postMessage(payload);
      } catch (_) {}
    };
    try {
      const host = String(window.location && window.location.hostname || '').toLowerCase();
      if (host !== 'nodeimage.com' && !host.endsWith('.nodeimage.com')) return '';

      const statusRes = await fetch('https://api.nodeimage.com/api/user/status', { credentials: 'include' });
      const status = statusRes.ok ? await statusRes.json() : null;

      if (status && status.isAuthenticated) {
        const keyRes = await fetch('https://api.nodeimage.com/api/user/api-key', { credentials: 'include' });
        const keyData = keyRes.ok ? await keyRes.json() : null;
        if (keyData && typeof keyData.api_key === 'string' && keyData.api_key.trim()) {
          post({ type: 'api-key', api_key: keyData.api_key.trim() });
          return keyData.api_key.trim();
        }
      }

      if (!window.__ns2AutoStartedConnect) {
        window.__ns2AutoStartedConnect = true;
        const startBtn = document.getElementById('startAuthBtn');
        if (startBtn && typeof startBtn.click === 'function') {
          startBtn.click();
          return 'clicked-startAuthBtn';
        }
      }
    } catch (_) {}
    return '';
  })();
  """

  static let manualExtractKey = """
  (async () => {
    const post = (payload) => {
      try {
        window.webkit?.messageHandlers?.nodeImageAuthorization?.postMessage(payload);
      } catch (_) {}
    };
    try {
      const input = document.getElementById('apiKeyInput');
      if (input && input.value && input.value.trim()) {
        post({ type: 'api-key', api_key: input.value.trim() });
        return input.value.trim();
      }
      const statusRes = await fetch('https://api.nodeimage.com/api/user/status', { credentials: 'include' });
      const status = statusRes.ok ? await statusRes.json() : null;
      if (status && status.isAuthenticated) {
        const keyRes = await fetch('https://api.nodeimage.com/api/user/api-key', { credentials: 'include' });
        const keyData = keyRes.ok ? await keyRes.json() : null;
        if (keyData && typeof keyData.api_key === 'string' && keyData.api_key.trim()) {
          post({ type: 'api-key', api_key: keyData.api_key.trim() });
          return keyData.api_key.trim();
        }
      } else {
        const startBtn = document.getElementById('startAuthBtn');
        if (startBtn && typeof startBtn.click === 'function') {
          startBtn.click();
        }
      }
    } catch (_) {}
    return '';
  })();
  """
}

private final class NodeImageAuthViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
  private let userAgent: String
  private let onComplete: @MainActor (String) -> Void
  private let onCancel: @MainActor () -> Void

  private lazy var webView: WKWebView = {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.preferences.javaScriptCanOpenWindowsAutomatically = true
    config.userContentController.add(
      WeakNodeImageScriptHandler(delegate: self),
      name: NodeImageNativeScripts.handlerName
    )
    config.userContentController.addUserScript(
      WKUserScript(
        source: NodeImageNativeScripts.bridge,
        injectionTime: .atDocumentEnd,
        forMainFrameOnly: true
      )
    )
    let wv = WKWebView(frame: .zero, configuration: config)
    if !userAgent.isEmpty {
      wv.customUserAgent = userAgent
    }
    wv.navigationDelegate = self
    wv.uiDelegate = self
    wv.translatesAutoresizingMaskIntoConstraints = false
    return wv
  }()

  private var popupWebView: WKWebView?
  private let loadingIndicator = UIActivityIndicatorView(style: .medium)
  private var didFinishFlow = false

  init(
    userAgent: String,
    onComplete: @escaping @MainActor (String) -> Void,
    onCancel: @escaping @MainActor () -> Void
  ) {
    self.userAgent = userAgent
    self.onComplete = onComplete
    self.onCancel = onCancel
    super.init(nibName: nil, bundle: nil)
    title = "授权 NodeImage"
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  deinit {
    webView.configuration.userContentController.removeScriptMessageHandler(
      forName: NodeImageNativeScripts.handlerName
    )
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground

    navigationItem.leftBarButtonItem = UIBarButtonItem(
      title: "填 Key",
      style: .plain,
      target: self,
      action: #selector(handleManualKeyTap)
    )

    let cancelItem = UIBarButtonItem(
      title: "取消",
      style: .plain,
      target: self,
      action: #selector(handleCancelTap)
    )
    let extractItem = UIBarButtonItem(
      title: "提取",
      style: .done,
      target: self,
      action: #selector(handleExtractTap)
    )
    navigationItem.rightBarButtonItems = [cancelItem, extractItem]

    loadingIndicator.hidesWhenStopped = true
    loadingIndicator.translatesAutoresizingMaskIntoConstraints = false

    view.addSubview(webView)
    view.addSubview(loadingIndicator)

    NSLayoutConstraint.activate([
      webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      webView.topAnchor.constraint(equalTo: view.topAnchor),
      webView.bottomAnchor.constraint(equalTo: view.bottomAnchor),
      loadingIndicator.centerXAnchor.constraint(equalTo: view.centerXAnchor),
      loadingIndicator.centerYAnchor.constraint(equalTo: view.centerYAnchor),
    ])

    loadingIndicator.startAnimating()
    if let url = URL(string: "https://www.nodeimage.com/") {
      webView.load(URLRequest(url: url))
    }
  }

  @objc private func handleCancelTap() {
    guard !didFinishFlow else { return }
    didFinishFlow = true
    dismiss(animated: true) { [onCancel] in
      Task { @MainActor in
        onCancel()
      }
    }
  }

  @objc private func handleExtractTap() {
    closePopupIfNeeded()
    webView.evaluateJavaScript(NodeImageNativeScripts.manualExtractKey, completionHandler: nil)
  }

  @objc private func handleManualKeyTap() {
    let alert = UIAlertController(
      title: "手动填写 API Key",
      message: "如果已在网页复制了 NodeImage 的 X-API-Key，可直接粘贴保存。",
      preferredStyle: .alert
    )
    alert.addTextField { tf in
      tf.placeholder = "X-API-Key"
      tf.autocapitalizationType = .none
      tf.autocorrectionType = .no
    }
    alert.addAction(UIAlertAction(title: "取消", style: .cancel))
    alert.addAction(
      UIAlertAction(title: "保存", style: .default) { [weak self, weak alert] _ in
        let raw = alert?.textFields?.first?.text?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        guard !raw.isEmpty else { return }
        self?.completeWithKey(raw)
      }
    )
    present(alert, animated: true)
  }

  private func closePopupIfNeeded() {
    guard let popup = popupWebView else { return }
    popup.removeFromSuperview()
    popupWebView = nil
    title = "授权 NodeImage"
  }

  private func completeWithKey(_ rawKey: String) {
    let trimmed = rawKey.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !didFinishFlow else { return }
    didFinishFlow = true
    dismiss(animated: true) { [onComplete] in
      Task { @MainActor in
        onComplete(trimmed)
      }
    }
  }

  // MARK: - WKNavigationDelegate

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    loadingIndicator.stopAnimating()
    if webView === self.webView {
      self.webView.evaluateJavaScript(NodeImageNativeScripts.probeOrStartAuth, completionHandler: nil)
    } else if webView === popupWebView {
      let host = webView.url?.host?.lowercased() ?? ""
      if host == "nodeimage.com" || host.hasSuffix(".nodeimage.com") {
        closePopupIfNeeded()
        self.webView.evaluateJavaScript("window.__ns2PollNodeImageApiKey && window.__ns2PollNodeImageApiKey();", completionHandler: nil)
      }
    }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    loadingIndicator.stopAnimating()
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    loadingIndicator.stopAnimating()
  }

  // MARK: - WKUIDelegate (Preserves window.opener for NodeSeek -> NodeImage OAuth postMessage)

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    guard navigationAction.targetFrame == nil else { return nil }

    let popup = WKWebView(frame: .zero, configuration: configuration)
    if !userAgent.isEmpty {
      popup.customUserAgent = userAgent
    }
    popup.navigationDelegate = self
    popup.uiDelegate = self
    popup.translatesAutoresizingMaskIntoConstraints = false

    popupWebView?.removeFromSuperview()
    popupWebView = popup
    title = "NodeSeek 联合授权"

    view.insertSubview(popup, belowSubview: loadingIndicator)
    NSLayoutConstraint.activate([
      popup.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      popup.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      popup.topAnchor.constraint(equalTo: view.topAnchor),
      popup.bottomAnchor.constraint(equalTo: view.bottomAnchor),
    ])
    loadingIndicator.startAnimating()
    return popup
  }

  func webViewDidClose(_ webView: WKWebView) {
    guard webView === popupWebView else { return }
    closePopupIfNeeded()
    self.webView.evaluateJavaScript("window.__ns2PollNodeImageApiKey && window.__ns2PollNodeImageApiKey();", completionHandler: nil)
  }

  // MARK: - WKScriptMessageHandler

  func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.name == NodeImageNativeScripts.handlerName else { return }
    guard let dict = message.body as? [String: Any] else { return }
    let type = (dict["type"] as? String) ?? ""

    if type == "ns-connect-received" {
      closePopupIfNeeded()
      loadingIndicator.startAnimating()
      return
    }

    if let apiKey = dict["api_key"] as? String, !apiKey.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      completeWithKey(apiKey)
    }
  }
}

// MARK: - Native Stardust Payment Sheet (preserves parent-child WKWebView window.opener)

private final class StardustPaymentSheetViewController: UIViewController, WKNavigationDelegate, WKUIDelegate {
  private let postUrlString: String
  private let paymentUrlString: String
  private let memberId: Int
  private let refId: Int
  private let userAgent: String
  private let onFinish: @MainActor (Bool) -> Void

  private var paymentChildWebView: WKWebView?
  private var didTriggerCardOpen = false
  private var didFinishFlow = false

  private lazy var openerWebView: WKWebView = {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .default()
    config.preferences.javaScriptCanOpenWindowsAutomatically = true
    let wv = WKWebView(frame: .zero, configuration: config)
    if !userAgent.isEmpty {
      wv.customUserAgent = userAgent
    }
    wv.navigationDelegate = self
    wv.uiDelegate = self
    wv.translatesAutoresizingMaskIntoConstraints = false
    return wv
  }()

  private let loadingOverlay: UIView = {
    let container = UIView()
    container.backgroundColor = .systemBackground
    container.translatesAutoresizingMaskIntoConstraints = false

    let spinner = UIActivityIndicatorView(style: .medium)
    spinner.startAnimating()
    spinner.translatesAutoresizingMaskIntoConstraints = false

    let label = UILabel()
    label.text = "正在连接星辰收款台…"
    label.font = .systemFont(ofSize: 14, weight: .medium)
    label.textColor = .secondaryLabel
    label.translatesAutoresizingMaskIntoConstraints = false

    let stack = UIStackView(arrangedSubviews: [spinner, label])
    stack.axis = .vertical
    stack.alignment = .center
    stack.spacing = 10
    stack.translatesAutoresizingMaskIntoConstraints = false

    container.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: container.centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: container.centerYAnchor),
    ])
    return container
  }()

  private static let openStardustCardScript = """
  const findTarget = () => {
    const panels = Array.from(document.querySelectorAll('.stardust-panel'));
    for (const panel of panels) {
      const hasRef = Array.from(panel.querySelectorAll('text, span, div')).some(
        (el) => (el.textContent || '').trim() === 'Ref ID ' + ref
      );
      const img = panel.querySelector('image, img');
      const imgSrc =
        img?.getAttribute('href') ||
        img?.getAttribute('xlink:href') ||
        img?.getAttribute('src') ||
        '';
      if (hasRef && (!imgSrc || imgSrc.includes('/avatar/' + member + '.png'))) {
        return panel.querySelector('svg.stardust-pay-abstract')?.parentElement || panel;
      }
    }
    for (const panel of panels) {
      if ((panel.textContent || '').includes('Ref ID ' + ref)) {
        return panel.querySelector('svg.stardust-pay-abstract')?.parentElement || panel;
      }
    }
    return null;
  };
  const target =
    findTarget() ||
    (await new Promise((resolve) => {
      const observer = new MutationObserver(() => {
        const matched = findTarget();
        if (matched) {
          clearTimeout(timer);
          observer.disconnect();
          resolve(matched);
        }
      });
      const timer = setTimeout(() => {
        observer.disconnect();
        resolve(null);
      }, 7000);
      if (document.body) {
        observer.observe(document.body, { childList: true, subtree: true, attributes: true });
      } else {
        clearTimeout(timer);
        resolve(null);
      }
    }));
  if (!target) {
    throw new Error('Stardust card unavailable');
  }
  target.click();
  return true;
  """

  init(
    postUrlString: String,
    paymentUrlString: String,
    memberId: Int,
    refId: Int,
    userAgent: String,
    onFinish: @escaping @MainActor (Bool) -> Void
  ) {
    self.postUrlString = postUrlString.trimmingCharacters(in: .whitespacesAndNewlines)
    self.paymentUrlString = paymentUrlString.trimmingCharacters(in: .whitespacesAndNewlines)
    self.memberId = memberId
    self.refId = refId
    self.userAgent = userAgent
    self.onFinish = onFinish
    super.init(nibName: nil, bundle: nil)
    title = "星辰收付"
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground

    navigationItem.leftBarButtonItem = UIBarButtonItem(
      title: "完成",
      style: .done,
      target: self,
      action: #selector(handleCloseTap)
    )

    let hasPostOpener = !postUrlString.isEmpty && URL(string: postUrlString) != nil
    if hasPostOpener {
      navigationItem.rightBarButtonItem = UIBarButtonItem(
        title: "查看原帖",
        style: .plain,
        target: self,
        action: #selector(handleRevealPostTap)
      )
    }

    view.addSubview(openerWebView)
    view.addSubview(loadingOverlay)

    let safe = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      openerWebView.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      openerWebView.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      openerWebView.topAnchor.constraint(equalTo: safe.topAnchor),
      openerWebView.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
      loadingOverlay.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      loadingOverlay.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      loadingOverlay.topAnchor.constraint(equalTo: safe.topAnchor),
      loadingOverlay.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
    ])

    if hasPostOpener, let postUrl = URL(string: postUrlString) {
      openerWebView.alpha = 0.01
      loadingOverlay.isHidden = false
      openerWebView.load(URLRequest(url: postUrl))
    } else if let payUrl = URL(string: paymentUrlString) {
      openerWebView.alpha = 1.0
      loadingOverlay.isHidden = true
      openerWebView.load(URLRequest(url: payUrl))
    } else {
      loadingOverlay.isHidden = true
    }
  }

  @objc private func handleCloseTap() {
    finishAndDismiss(completed: false)
  }

  @objc private func handleRevealPostTap() {
    revealOpenerPage()
  }

  private func revealOpenerPage() {
    if let child = paymentChildWebView {
      child.removeFromSuperview()
      paymentChildWebView = nil
    }
    openerWebView.isHidden = false
    openerWebView.alpha = 1.0
    loadingOverlay.isHidden = true
  }

  private func finishAndDismiss(completed: Bool) {
    guard !didFinishFlow else { return }
    didFinishFlow = true
    dismiss(animated: true) { [onFinish] in
      Task { @MainActor in
        onFinish(completed)
      }
    }
  }

  private func isNodeSeekHost(_ host: String?) -> Bool {
    guard let lower = host?.lowercased() else { return false }
    return lower == "nodeseek.com" || lower.hasSuffix(".nodeseek.com")
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    if webView === paymentChildWebView {
      loadingOverlay.isHidden = true
      return
    }

    guard webView === openerWebView else { return }
    guard !postUrlString.isEmpty, paymentChildWebView == nil, !didTriggerCardOpen else {
      if postUrlString.isEmpty {
        loadingOverlay.isHidden = true
        openerWebView.alpha = 1.0
      }
      return
    }
    guard isNodeSeekHost(webView.url?.host) else {
      revealOpenerPage()
      return
    }

    didTriggerCardOpen = true
    Task { @MainActor [weak self] in
      guard let self else { return }
      do {
        _ = try await self.openerWebView.callAsyncJavaScript(
          Self.openStardustCardScript,
          arguments: [
            "member": String(self.memberId),
            "ref": String(self.refId),
          ],
          in: nil,
          contentWorld: .page
        )
        try? await Task.sleep(nanoseconds: 2_200_000_000)
        if self.paymentChildWebView == nil && !self.didFinishFlow {
          self.revealOpenerPage()
        }
      } catch {
        if self.paymentChildWebView == nil && !self.didFinishFlow {
          self.revealOpenerPage()
        }
      }
    }
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    if (error as NSError).code == NSURLErrorCancelled { return }
    if webView === openerWebView && paymentChildWebView == nil {
      revealOpenerPage()
    } else if webView === paymentChildWebView {
      loadingOverlay.isHidden = true
    }
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    if (error as NSError).code == NSURLErrorCancelled { return }
    if webView === openerWebView && paymentChildWebView == nil {
      revealOpenerPage()
    } else if webView === paymentChildWebView {
      loadingOverlay.isHidden = true
    }
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    guard webView === openerWebView,
          paymentChildWebView == nil,
          navigationAction.targetFrame == nil,
          let targetUrl = navigationAction.request.url,
          isNodeSeekHost(targetUrl.host) else {
      return nil
    }

    let child = WKWebView(frame: .zero, configuration: configuration)
    if !userAgent.isEmpty {
      child.customUserAgent = userAgent
    }
    child.navigationDelegate = self
    child.uiDelegate = self
    child.translatesAutoresizingMaskIntoConstraints = false

    paymentChildWebView = child
    openerWebView.isHidden = true
    view.insertSubview(child, belowSubview: loadingOverlay)

    let safe = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      child.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
      child.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
      child.topAnchor.constraint(equalTo: safe.topAnchor),
      child.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
    ])

    navigationItem.rightBarButtonItem = UIBarButtonItem(
      title: "查看原帖",
      style: .plain,
      target: self,
      action: #selector(handleRevealPostTap)
    )
    return child
  }

  func webViewDidClose(_ webView: WKWebView) {
    guard webView === paymentChildWebView else { return }
    finishAndDismiss(completed: true)
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping () -> Void
  ) {
    guard view.window != nil, presentedViewController == nil else {
      completionHandler()
      return
    }
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "好", style: .default) { _ in
      completionHandler()
    })
    present(alert, animated: true)
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (Bool) -> Void
  ) {
    guard view.window != nil, presentedViewController == nil else {
      completionHandler(false)
      return
    }
    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in
      completionHandler(false)
    })
    alert.addAction(UIAlertAction(title: "确认", style: .default) { _ in
      completionHandler(true)
    })
    present(alert, animated: true)
  }
}

private final class NativeInlineAVPlayerViewController: AVPlayerViewController {
  override func viewDidDisappear(_ animated: Bool) {
    super.viewDidDisappear(animated)
    if isBeingDismissed || navigationController?.isBeingDismissed == true {
      player?.pause()
      player = nil
      try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }
  }
}

public final class TopicContextMenuView: ExpoView, UIContextMenuInteractionDelegate {
  let onMenuAction = EventDispatcher()
  let onMenuVisibilityChange = EventDispatcher()

  var inReadLater: Bool = false
  var isCollected: Bool = false
  var isRead: Bool = false
  var isCardMode: Bool = true
  var menuEnabled: Bool = true

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    let interaction = UIContextMenuInteraction(delegate: self)
    addInteraction(interaction)
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard menuEnabled else { return nil }
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
      self?.buildTopicUIMenu()
    }
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    guard bounds.width > 0, bounds.height > 0, window != nil else { return nil }
    let params = UIPreviewParameters()
    if isCardMode && bounds.width > 40 && bounds.height > 16 {
      params.backgroundColor = .clear
      let cardRect = bounds.insetBy(dx: 16, dy: 4)
      params.visiblePath = UIBezierPath(roundedRect: cardRect, cornerRadius: 12)
    } else {
      params.visiblePath = UIBezierPath(rect: bounds)
    }
    return UITargetedPreview(view: self, parameters: params)
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willPerformPreviewActionForMenuWith configuration: UIContextMenuConfiguration,
    animator: any UIContextMenuInteractionCommitAnimating
  ) {
    animator.addCompletion { [weak self] in
      self?.onMenuAction(["action": "open"])
    }
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willDisplayMenuFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    onMenuVisibilityChange(["visible": true])
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    if let animator {
      animator.addCompletion { [weak self] in
        self?.onMenuVisibilityChange(["visible": false])
      }
    } else {
      onMenuVisibilityChange(["visible": false])
    }
  }

  private func buildTopicUIMenu() -> UIMenu {
    var primaryItems: [UIMenuElement] = [
      UIAction(
        title: inReadLater ? "移出稍后阅读" : "稍后阅读",
        image: UIImage(systemName: inReadLater ? "bookmark.slash" : "bookmark")
      ) { [weak self] _ in
        self?.onMenuAction(["action": "readLater"])
      },
      UIAction(
        title: isCollected ? "取消收藏" : "收藏主题",
        image: UIImage(systemName: isCollected ? "star.slash" : "star")
      ) { [weak self] _ in
        self?.onMenuAction(["action": "favorite"])
      },
    ]

    if !isRead {
      primaryItems.append(
        UIAction(
          title: "标为已读",
          image: UIImage(systemName: "checkmark.circle")
        ) { [weak self] _ in
          self?.onMenuAction(["action": "markRead"])
        }
      )
    }

    let shareItems: [UIMenuElement] = [
      UIAction(
        title: "复制帖子链接",
        image: UIImage(systemName: "link")
      ) { [weak self] _ in
        self?.onMenuAction(["action": "copyLink"])
      },
      UIAction(
        title: "分享帖子…",
        image: UIImage(systemName: "square.and.arrow.up")
      ) { [weak self] _ in
        self?.onMenuAction(["action": "share"])
      },
    ]

    let moderationItems: [UIMenuElement] = [
      UIAction(
        title: "隐藏此帖",
        image: UIImage(systemName: "eye.slash"),
        attributes: .destructive
      ) { [weak self] _ in
        self?.onMenuAction(["action": "hideTopic"])
      },
    ]

    return UIMenu(
      title: "",
      children: [
        UIMenu(title: "", options: .displayInline, children: primaryItems),
        UIMenu(title: "", options: .displayInline, children: shareItems),
        UIMenu(title: "", options: .displayInline, children: moderationItems),
      ]
    )
  }
}
//
//  ODToast.swift
//  CookieBridge (ported 1:1 from Odysseus-master/Feather/Views/Odysseus/Design/ODToast.swift)
//

import SwiftUI
import UIKit

// MARK: - Model

public enum ODToastHaptic: String {
  case success
  case error
  case light
  case none

  @MainActor
  func fire() {
    switch self {
    case .success:
      let generator = UINotificationFeedbackGenerator()
      generator.notificationOccurred(.success)
    case .error:
      let generator = UINotificationFeedbackGenerator()
      generator.notificationOccurred(.error)
    case .light:
      let generator = UIImpactFeedbackGenerator(style: .light)
      generator.impactOccurred()
    case .none:
      break
    }
  }
}

public struct ODToastItem: Identifiable, Equatable {
  public let id = UUID()
  public let title: String
  public let subtitle: String?
  public let systemImage: String
  public let tint: Color
  public let haptic: ODToastHaptic
  /// Auto-dismiss delay in seconds; `nil` means sticky (dismiss only via swipe/tap).
  public let duration: TimeInterval?

  public static func == (lhs: ODToastItem, rhs: ODToastItem) -> Bool {
    lhs.id == rhs.id
  }

  var dedupKey: String {
    if let subtitle, !subtitle.isEmpty {
      return "\(title)\n\(subtitle)"
    }
    return title
  }
}

// MARK: - Manager

public final class ODToastManager: ObservableObject {
  public static let shared = ODToastManager()

  @Published private(set) var current: ODToastItem?

  /// Live banner frame — lets the toast window pass touches through except over the banner.
  var bannerFrame: CGRect = .zero

  private var _queue: [ODToastItem] = []
  private var _dismissWork: DispatchWorkItem?

  private init() {}

  public func show(
    title: String,
    subtitle: String? = nil,
    systemImage: String = "checkmark.circle.fill",
    tint: Color = .green,
    haptic: ODToastHaptic = .success,
    duration: TimeInterval? = 2.4
  ) {
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmedTitle.isEmpty else { return }
    let trimmedSubtitle = subtitle?.trimmingCharacters(in: .whitespacesAndNewlines)
    let cleanSubtitle = (trimmedSubtitle?.isEmpty == false && trimmedSubtitle != trimmedTitle)
      ? trimmedSubtitle
      : nil

    let resolvedSymbol = Self.resolveSystemImage(systemImage)
    let item = ODToastItem(
      title: trimmedTitle,
      subtitle: cleanSubtitle,
      systemImage: resolvedSymbol,
      tint: tint,
      haptic: haptic,
      duration: duration
    )

    DispatchQueue.main.async {
      // Dedup: extend if already showing, drop if already queued next.
      if self.current?.dedupKey == item.dedupKey {
        if let secs = item.duration {
          self._scheduleDismiss(after: secs)
        }
        return
      }
      if self._queue.last?.dedupKey == item.dedupKey {
        return
      }

      self._queue.append(item)
      if self._queue.count > 4 {
        self._queue.removeFirst(self._queue.count - 4)
      }

      ODToastWindowManager.shared.ensure()
      // Hop a runloop so the host renders empty first — makes the first toast animate in.
      if self.current == nil {
        DispatchQueue.main.async {
          self._presentNext()
        }
      }
    }
  }

  public func dismiss() {
    DispatchQueue.main.async {
      self._dismissWork?.cancel()
      self._advance()
    }
  }

  private static func resolveSystemImage(_ candidate: String) -> String {
    let trimmed = candidate.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmed.isEmpty, UIImage(systemName: trimmed) != nil {
      return trimmed
    }
    return "checkmark.circle.fill"
  }

  // MARK: Internal

  private func _presentNext() {
    guard current == nil, !_queue.isEmpty else { return }
    ODToastWindowManager.shared.syncAppearanceWithMainWindow()
    let item = _queue.removeFirst()
    withAnimation(.spring(response: 0.45, dampingFraction: 0.62)) {
      current = item
    }
    Task { @MainActor in
      item.haptic.fire()
    }
    if let secs = item.duration {
      _scheduleDismiss(after: secs)
    } else {
      _dismissWork?.cancel()
    }
  }

  private func _scheduleDismiss(after duration: TimeInterval) {
    _dismissWork?.cancel()
    let work = DispatchWorkItem { [weak self] in
      self?._advance()
    }
    _dismissWork = work
    DispatchQueue.main.asyncAfter(deadline: .now() + duration, execute: work)
  }

  private func _advance() {
    withAnimation(.spring(response: 0.32, dampingFraction: 0.9)) {
      current = nil
    }
    bannerFrame = .zero
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.22) { [weak self] in
      self?._presentNext()
    }
  }
}

// MARK: - View (1:1 Replica of Odysseus ToastBanner)

struct ODToastBanner: View {
  let item: ODToastItem
  var onDismiss: () -> Void

  @State private var _offset: CGSize = .zero
  @State private var _iconPop = false
  @State private var _textIn = false

  private var _dragOpacity: Double {
    let distance = hypot(_offset.width, _offset.height)
    return 1.0 - Double(min(distance / 220, 0.7))
  }

  var body: some View {
    HStack(spacing: 11) {
      Image(systemName: item.systemImage)
        .font(.system(size: 16, weight: .semibold))
        .foregroundStyle(.white)
        .frame(width: 30, height: 30)
        .background(item.tint.gradient, in: Circle())
        .shadow(color: item.tint.opacity(0.45), radius: 5, y: 2)
        .scaleEffect(_iconPop ? 1 : 0.3)
        .rotationEffect(.degrees(_iconPop ? 0 : -35))
        .opacity(_iconPop ? 1 : 0)

      if let subtitle = item.subtitle, !subtitle.isEmpty {
        VStack(alignment: .leading, spacing: 1.5) {
          Text(item.title)
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.primary)
            .lineLimit(1)
          Text(subtitle)
            .font(.caption.weight(.medium))
            .foregroundStyle(.secondary)
            .lineLimit(2)
            .fixedSize(horizontal: false, vertical: true)
        }
        .opacity(_textIn ? 1 : 0)
        .offset(x: _textIn ? 0 : -8)
      } else {
        Text(item.title)
          .font(.subheadline.weight(.semibold))
          .foregroundStyle(.primary)
          .lineLimit(2)
          .fixedSize(horizontal: false, vertical: true)
          .opacity(_textIn ? 1 : 0)
          .offset(x: _textIn ? 0 : -8)
      }

      if item.duration == nil {
        Button(action: onDismiss) {
          Image(systemName: "xmark")
            .font(.system(size: 11, weight: .bold))
            .foregroundStyle(.secondary)
            .frame(width: 22, height: 22)
            .background(.quaternary, in: Circle())
        }
        .buttonStyle(.plain)
        .opacity(_textIn ? 1 : 0)
      }
    }
    .padding(.leading, 10)
    .padding(.trailing, item.duration == nil ? 10 : 18)
    .padding(.vertical, 9)
    .background(
      Capsule(style: .continuous)
        .fill(.ultraThinMaterial)
        .overlay(
          Capsule(style: .continuous)
            .strokeBorder(.white.opacity(0.14), lineWidth: 0.5)
        )
    )
    .shadow(color: .black.opacity(0.22), radius: 16, y: 6)
    .padding(.horizontal, 20)
    .contentShape(Capsule())
    .background(
      GeometryReader { geo in
        Color.clear
          .onAppear {
            ODToastManager.shared.bannerFrame = geo.frame(in: .global)
          }
          .onChange(of: geo.frame(in: .global)) { newFrame in
            ODToastManager.shared.bannerFrame = newFrame
          }
      }
    )
    .offset(_offset)
    .opacity(_dragOpacity)
    .onTapGesture {
      onDismiss()
    }
    .gesture(
      DragGesture()
        .onChanged { _offset = $0.translation }
        .onEnded { value in
          let distance = hypot(value.translation.width, value.translation.height)
          if distance > 44 {
            withAnimation(.easeOut(duration: 0.2)) {
              _offset = CGSize(
                width: value.translation.width * 4,
                height: value.translation.height * 4
              )
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.16) {
              onDismiss()
            }
          } else {
            withAnimation(.spring(response: 0.3, dampingFraction: 0.7)) {
              _offset = .zero
            }
          }
        }
    )
    .onAppear {
      withAnimation(.spring(response: 0.5, dampingFraction: 0.5).delay(0.08)) {
        _iconPop = true
      }
      withAnimation(.easeOut(duration: 0.28).delay(0.12)) {
        _textIn = true
      }
    }
  }
}

private struct ODToastHostView: View {
  @ObservedObject private var manager = ODToastManager.shared

  var body: some View {
    VStack(spacing: 0) {
      if let item = manager.current {
        ODToastBanner(item: item, onDismiss: { manager.dismiss() })
          .padding(.top, 26)
          .transition(
            .asymmetric(
              insertion: .scale(scale: 0.82, anchor: .top)
                .combined(with: .offset(y: -34))
                .combined(with: .opacity),
              removal: .scale(scale: 0.92, anchor: .top)
                .combined(with: .offset(y: -16))
                .combined(with: .opacity)
            )
          )
          .id(item.id)
      }
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    .animation(.spring(response: 0.45, dampingFraction: 0.62), value: manager.current?.id)
  }
}

private class ODToastPassthroughWindow: UIWindow {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let manager = ODToastManager.shared
    guard manager.current != nil, manager.bannerFrame.contains(point) else {
      return nil
    }
    return super.hitTest(point, with: event)
  }
}

private final class NSHolidayPassthroughWindow: ODToastPassthroughWindow {
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    return nil
  }
}

private struct NSHolidayParticleSeed {
  enum GlyphKind {
    case snowflake
    case snowBokeh
    case sparkle(Color)
    case confetti(Color)
    case emoji(String)
  }

  let xNorm: CGFloat
  let spawnDelay: Double
  let fallSpeed: CGFloat
  let swayAmp: CGFloat
  let swayFreq: Double
  let swayPhase: Double
  let size: CGFloat
  let initialRotation: Double
  let spinSpeed: Double
  let opacity: Double
  let kind: GlyphKind
}

@MainActor
private final class NSHolidayPlaybackState: ObservableObject {
  @Published var sessionID: Int = 0
  @Published var startTime: CFTimeInterval = 0
  @Published var duration: Double = 8.4
  @Published var ambient: Bool = false
  @Published var seeds: [NSHolidayParticleSeed] = []
}

private struct NSHolidayCanvasOverlayView: View {
  @ObservedObject var state: NSHolidayPlaybackState

  private static func smoothstep(_ edge0: Double, _ edge1: Double, _ x: Double) -> Double {
    guard edge1 > edge0 else { return x >= edge1 ? 1.0 : 0.0 }
    let t = min(1.0, max(0.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)
  }

  private static func drawSixArmSnowflake(in ctx: inout GraphicsContext, radius r: CGFloat) {
    var path = Path()
    for i in 0..<6 {
      let ang = CGFloat(i) * (.pi / 3.0)
      let tip = CGPoint(x: cos(ang) * r, y: sin(ang) * r)
      path.move(to: .zero)
      path.addLine(to: tip)
      let branchBase = CGPoint(x: cos(ang) * (r * 0.58), y: sin(ang) * (r * 0.58))
      for dir in [-1.0, 1.0] {
        let bAng = ang + CGFloat(dir) * (.pi / 4.2)
        let bLen = r * 0.36
        let bTip = CGPoint(
          x: branchBase.x + cos(bAng) * bLen,
          y: branchBase.y + sin(bAng) * bLen
        )
        path.move(to: branchBase)
        path.addLine(to: bTip)
      }
    }
    // 外层冰蓝柔光描边，保证浅色白底和深色黑底下都晶莹立体
    ctx.stroke(
      path,
      with: .color(Color(.sRGB, red: 0.32, green: 0.75, blue: 0.98, opacity: 0.55)),
      style: StrokeStyle(lineWidth: max(2.4, r * 0.30), lineCap: .round)
    )
    ctx.stroke(
      path,
      with: .color(Color(.sRGB, red: 0.97, green: 0.995, blue: 1.0, opacity: 0.98)),
      style: StrokeStyle(lineWidth: max(1.4, r * 0.16), lineCap: .round)
    )
  }

  private static func fourPointStarPath(radius r: CGFloat) -> Path {
    var path = Path()
    for i in 0..<8 {
      let ang = CGFloat(i) * (.pi / 4.0) - .pi * 0.5
      let rad = (i % 2 == 0) ? r : r * 0.28
      let pt = CGPoint(x: cos(ang) * rad, y: sin(ang) * rad)
      if i == 0 { path.move(to: pt) } else { path.addLine(to: pt) }
    }
    path.closeSubpath()
    return path
  }

  var body: some View {
    GeometryReader { _ in
      if !state.seeds.isEmpty {
        TimelineView(.animation) { timeline in
          let _ = timeline.date.timeIntervalSinceReferenceDate
          let elapsed = max(0.0, CACurrentMediaTime() - state.startTime)

          Canvas { context, size in
            guard size.width > 0, size.height > 0 else { return }
            let globalFadeOut = state.ambient
              ? 1.0
              : (1.0 - Self.smoothstep(state.duration - 1.15, state.duration, elapsed))
            guard globalFadeOut > 0.005 else { return }

            let travelSpan = size.height + 84.0

            for seed in state.seeds {
              let localT = elapsed - seed.spawnDelay
              guard localT >= 0 else { continue }

              let rawFall = CGFloat(localT) * seed.fallSpeed
              let yPos: CGFloat
              if state.ambient {
                let wrapped = rawFall.truncatingRemainder(dividingBy: travelSpan)
                yPos = -42.0 + wrapped
              } else {
                yPos = -42.0 + rawFall
                if yPos > size.height + 44.0 { continue }
              }

              let baseX = seed.xNorm * size.width
              let sway = sin(localT * seed.swayFreq + seed.swayPhase) * Double(seed.swayAmp)
              let xPos = min(size.width - 8, max(8, baseX + CGFloat(sway)))

              let enterAlpha = Self.smoothstep(0.0, 0.28, localT)
              let bottomFade = 1.0 - Self.smoothstep(Double(size.height - 56), Double(size.height + 36), Double(yPos))
              let finalAlpha = seed.opacity * enterAlpha * bottomFade * globalFadeOut
              guard finalAlpha > 0.01 else { continue }

              let angle = Angle.radians(seed.initialRotation + localT * seed.spinSpeed)

              context.drawLayer { layerCtx in
                layerCtx.opacity = finalAlpha
                layerCtx.translateBy(x: xPos, y: yPos)
                layerCtx.rotate(by: angle)

                switch seed.kind {
                case .snowflake:
                  Self.drawSixArmSnowflake(in: &layerCtx, radius: seed.size * 0.5)

                case .snowBokeh:
                  let r = seed.size * 0.5
                  let rect = CGRect(x: -r, y: -r, width: seed.size, height: seed.size)
                  layerCtx.fill(
                    Path(ellipseIn: rect),
                    with: .radialGradient(
                      Gradient(colors: [
                        Color(.sRGB, red: 0.96, green: 0.99, blue: 1.0, opacity: 0.95),
                        Color(.sRGB, red: 0.45, green: 0.80, blue: 0.99, opacity: 0.48),
                        Color(.sRGB, red: 0.35, green: 0.74, blue: 0.98, opacity: 0.0),
                      ]),
                      center: .zero,
                      startRadius: 0,
                      endRadius: r
                    )
                  )

                case .sparkle(let tint):
                  let star = Self.fourPointStarPath(radius: seed.size * 0.5)
                  layerCtx.fill(star, with: .color(tint))

                case .confetti(let tint):
                  let w = seed.size
                  let h = seed.size * 0.56
                  let flap = max(0.32, abs(cos(localT * seed.spinSpeed * 1.35)))
                  let rect = CGRect(x: -w * 0.5, y: -h * 0.5 * CGFloat(flap), width: w, height: h * CGFloat(flap))
                  layerCtx.fill(
                    Path(roundedRect: rect, cornerRadius: 3.0),
                    with: .color(tint)
                  )

                case .emoji(let symbol):
                  let resolved = layerCtx.resolve(
                    Text(symbol).font(.system(size: seed.size))
                  )
                  layerCtx.draw(resolved, at: .zero, anchor: .center)
                }
              }
            }
          }
          .id(state.sessionID)
        }
      }
    }
    .ignoresSafeArea()
    .allowsHitTesting(false)
  }
}

@MainActor
private final class NSHolidayParticleWindowManager {
  static let shared = NSHolidayParticleWindowManager()

  private var window: NSHolidayPassthroughWindow?
  private let state = NSHolidayPlaybackState()
  private var cleanupWorkItem: DispatchWorkItem?

  private init() {}

  private func ensureWindow() -> NSHolidayPassthroughWindow? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard
      let scene = scenes.first(where: { $0.activationState == .foregroundActive })
        ?? scenes.first(where: { $0.activationState == .foregroundInactive })
        ?? scenes.first
    else {
      return nil
    }

    if let existing = window {
      if existing.windowScene !== scene {
        existing.windowScene = scene
      }
      existing.frame = scene.coordinateSpace.bounds
      return existing
    }

    let hosting = UIHostingController(rootView: NSHolidayCanvasOverlayView(state: state))
    hosting.view.backgroundColor = .clear
    hosting.view.isOpaque = false
    hosting.view.isUserInteractionEnabled = false

    let win = NSHolidayPassthroughWindow(windowScene: scene)
    win.frame = scene.coordinateSpace.bounds
    win.windowLevel = .alert + 1
    win.backgroundColor = .clear
    win.isOpaque = false
    win.isUserInteractionEnabled = false
    win.rootViewController = hosting
    win.isHidden = false
    window = win
    return win
  }

  func play(theme: String, mode: String) {
    guard let win = ensureWindow() else { return }
    cleanupWorkItem?.cancel()
    win.isHidden = false

    let isAmbient = (mode == "ambient")
    let totalDuration: Double = 8.4
    state.seeds = buildFullScreenSeeds(theme: theme, ambient: isAmbient)
    state.ambient = isAmbient
    state.duration = totalDuration
    state.startTime = CACurrentMediaTime()
    state.sessionID &+= 1

    guard !isAmbient else { return }

    let cleanItem = DispatchWorkItem { [weak self] in
      guard let self else { return }
      self.state.seeds = []
      self.window?.isHidden = true
    }
    cleanupWorkItem = cleanItem
    DispatchQueue.main.asyncAfter(deadline: .now() + totalDuration + 0.15, execute: cleanItem)
  }

  func stopAll() {
    cleanupWorkItem?.cancel()
    cleanupWorkItem = nil
    state.seeds = []
    window?.isHidden = true
  }

  private func buildFullScreenSeeds(theme: String, ambient: Bool) -> [NSHolidayParticleSeed] {
    let count = ambient ? 34 : 72
    let lanes = 12
    var result: [NSHolidayParticleSeed] = []
    result.reserveCapacity(count)

    let gold = Color(.sRGB, red: 1.0, green: 0.80, blue: 0.20, opacity: 1.0)
    let rose = Color(.sRGB, red: 0.98, green: 0.34, blue: 0.52, opacity: 1.0)
    let cyan = Color(.sRGB, red: 0.24, green: 0.78, blue: 0.98, opacity: 1.0)
    let violet = Color(.sRGB, red: 0.68, green: 0.44, blue: 0.98, opacity: 1.0)
    let crimson = Color(.sRGB, red: 0.94, green: 0.18, blue: 0.22, opacity: 1.0)
    let iceStar = Color(.sRGB, red: 0.46, green: 0.85, blue: 1.0, opacity: 0.95)

    for idx in 0..<count {
      // 12 等分水平轨道 + 轨道内随机微扰，100% 保证左、中、右全屏宽度均匀飘落无死角
      let lane = idx % lanes
      let laneWidth = 0.92 / CGFloat(lanes)
      let laneStart = 0.04 + CGFloat(lane) * laneWidth
      let xNorm = laneStart + CGFloat.random(in: 0.05...0.95) * laneWidth

      let waveRatio = Double(idx) / Double(max(1, count - 1))
      let spawnDelay = ambient
        ? Double.random(in: 0.0...4.2)
        : (waveRatio * 3.35 + Double.random(in: 0.0...0.28))

      let depthTier = idx % 3 // 0: 远景柔焦, 1: 中景主力, 2: 近景主角
      let speedBase: CGFloat = depthTier == 2 ? 215 : (depthTier == 1 ? 175 : 138)
      let fallSpeed = speedBase * CGFloat.random(in: 0.86...1.16) * (ambient ? 0.68 : 1.0)
      let swayAmp = CGFloat.random(in: 13...30)
      let swayFreq = Double.random(in: 1.25...2.35)
      let swayPhase = Double.random(in: 0...(2.0 * .pi))

      let glyph: NSHolidayParticleSeed.GlyphKind
      let size: CGFloat
      let spin: Double
      let initRot: Double
      let opacity: Double

      switch theme {
      case "newYear":
        let mod = idx % 10
        if mod == 0 || mod == 5 {
          glyph = .emoji(mod == 0 ? "🎉" : "✨")
          size = CGFloat.random(in: 21...27)
          spin = Double.random(in: -0.7...0.7)
          initRot = Double.random(in: -0.35...0.35)
          opacity = 0.96
        } else if mod % 3 == 1 {
          glyph = .sparkle(gold)
          size = CGFloat.random(in: 13...20)
          spin = Double.random(in: -1.8...1.8)
          initRot = Double.random(in: 0...(.pi * 2))
          opacity = 0.95
        } else {
          let palette = [rose, cyan, violet, gold]
          glyph = .confetti(palette[idx % palette.count])
          size = CGFloat.random(in: 12...17)
          spin = Double.random(in: -2.8...2.8)
          initRot = Double.random(in: 0...(.pi * 2))
          opacity = 0.92
        }

      case "springFestival":
        let mod = idx % 9
        if mod == 0 || mod == 4 {
          glyph = .emoji("🧧")
          size = CGFloat.random(in: 22...28)
          spin = Double.random(in: -0.55...0.55)
          initRot = Double.random(in: -0.28...0.28)
          opacity = 0.98
        } else if mod == 7 {
          glyph = .emoji("✨")
          size = CGFloat.random(in: 19...24)
          spin = Double.random(in: -0.8...0.8)
          initRot = 0
          opacity = 0.95
        } else if mod % 2 == 1 {
          glyph = .sparkle(gold)
          size = CGFloat.random(in: 13...20)
          spin = Double.random(in: -1.6...1.6)
          initRot = Double.random(in: 0...(.pi * 2))
          opacity = 0.95
        } else {
          glyph = .confetti(idx % 2 == 0 ? crimson : gold)
          size = CGFloat.random(in: 12...16)
          spin = Double.random(in: -2.4...2.4)
          initRot = Double.random(in: 0...(.pi * 2))
          opacity = 0.90
        }

      default: // "christmas"
        let mod = idx % 9
        if mod == 0 || mod == 5 {
          glyph = .emoji("🎄")
          size = CGFloat.random(in: 21...28)
          spin = Double.random(in: -0.45...0.45)
          initRot = Double.random(in: -0.22...0.22)
          opacity = 0.97
        } else if depthTier == 0 {
          glyph = .snowBokeh
          size = CGFloat.random(in: 10...16)
          spin = 0
          initRot = 0
          opacity = Double.random(in: 0.65...0.88)
        } else if mod == 3 {
          glyph = .sparkle(iceStar)
          size = CGFloat.random(in: 12...17)
          spin = Double.random(in: -1.3...1.3)
          initRot = Double.random(in: 0...(.pi * 2))
          opacity = 0.92
        } else {
          glyph = .snowflake
          size = depthTier == 2 ? CGFloat.random(in: 18...25) : CGFloat.random(in: 13...18)
          spin = Double.random(in: -1.25...1.25)
          initRot = Double.random(in: 0...(.pi * 2))
          opacity = Double.random(in: 0.86...0.98)
        }
      }

      result.append(
        NSHolidayParticleSeed(
          xNorm: xNorm,
          spawnDelay: spawnDelay,
          fallSpeed: fallSpeed,
          swayAmp: swayAmp,
          swayFreq: swayFreq,
          swayPhase: swayPhase,
          size: size,
          initialRotation: initRot,
          spinSpeed: spin,
          opacity: opacity,
          kind: glyph
        )
      )
    }

    return result
  }
}

final class ODToastWindowManager {
  static let shared = ODToastWindowManager()
  private var _window: UIWindow?
  private var _retries = 0

  private init() {}

  func ensure() {
    if _window != nil {
      syncAppearanceWithMainWindow()
      return
    }

    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard
      let scene = scenes.first(where: { $0.activationState == .foregroundActive })
        ?? scenes.first(where: { $0.activationState == .foregroundInactive })
        ?? scenes.first
    else {
      guard _retries < 20 else { return }
      _retries += 1
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { [weak self] in
        self?.ensure()
      }
      return
    }

    _retries = 0

    let host = UIHostingController(rootView: ODToastHostView())
    host.view.backgroundColor = .clear
    host.view.isOpaque = false

    let window = ODToastPassthroughWindow(windowScene: scene)
    window.windowLevel = .alert + 1
    window.backgroundColor = .clear
    window.isOpaque = false
    window.rootViewController = host
    window.isHidden = false

    _window = window
    syncAppearanceWithMainWindow()
  }

  func syncAppearanceWithMainWindow() {
    guard let toastWindow = _window, let scene = toastWindow.windowScene else { return }
    if let appWindow = scene.windows.first(where: {
      $0 !== toastWindow
        && !($0 is NSPrivacyShieldWindow)
        && !($0 is NSLaunchAuroraWindow)
        && !$0.isHidden
    }) {
      toastWindow.overrideUserInterfaceStyle = appWindow.overrideUserInterfaceStyle
    }
  }
}

// MARK: - 1:1 Qingbo Face ID Privacy Lock & Multitasking Blur Shield

enum NSAppLockGracePeriod: String, CaseIterable {
  case immediate = "immediate"
  case after1Minute = "after1Minute"
  case after5Minutes = "after5Minutes"

  var title: String {
    switch self {
    case .immediate: return "切入后台立即锁定"
    case .after1Minute: return "离开 1 分钟后"
    case .after5Minutes: return "离开 5 分钟后"
    }
  }

  var requiredSeconds: TimeInterval {
    switch self {
    case .immediate: return 0
    case .after1Minute: return 60
    case .after5Minutes: return 300
    }
  }
}

private final class NSPrivacyShieldWindow: UIWindow {}

@MainActor
final class NSAppPrivacyLockController: ObservableObject {
  static let shared = NSAppPrivacyLockController()

  private enum Keys {
    static let enabled = "ns2_biometric_app_lock_enabled"
    static let gracePeriod = "ns2_app_lock_grace_period"
    static let blurInSwitcher = "ns2_blur_in_app_switcher"
  }

  @Published private(set) var isLocked: Bool = false
  @Published private(set) var isAppSwitcherBlurActive: Bool = false
  @Published private(set) var isEvaluatingBiometrics: Bool = false

  private var didBootstrap: Bool = false
  private var shouldAutoPromptOnNextActive: Bool = false
  private var enteredBackgroundAt: Date? = nil
  private var shieldWindow: NSPrivacyShieldWindow? = nil
  private var observersInstalled: Bool = false

  private init() {}

  var biometricAppLockEnabled: Bool {
    get { UserDefaults.standard.bool(forKey: Keys.enabled) }
    set { UserDefaults.standard.set(newValue, forKey: Keys.enabled) }
  }

  var appLockGracePeriod: NSAppLockGracePeriod {
    get {
      guard let raw = UserDefaults.standard.string(forKey: Keys.gracePeriod),
            let parsed = NSAppLockGracePeriod(rawValue: raw)
      else {
        return .immediate
      }
      return parsed
    }
    set {
      UserDefaults.standard.set(newValue.rawValue, forKey: Keys.gracePeriod)
    }
  }

  var blurInAppSwitcher: Bool {
    get { UserDefaults.standard.bool(forKey: Keys.blurInSwitcher) }
    set { UserDefaults.standard.set(newValue, forKey: Keys.blurInSwitcher) }
  }

  var detectedBiometrySymbol: String {
    let ctx = LAContext()
    _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    switch ctx.biometryType {
    case .faceID: return "faceid"
    case .touchID: return "touchid"
    case .opticID: return "opticid"
    case .none: return "lock.open.fill"
    @unknown default: return "lock.open.fill"
    }
  }

  var detectedBiometryTitle: String {
    let ctx = LAContext()
    _ = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil)
    switch ctx.biometryType {
    case .faceID: return "面容 ID"
    case .touchID: return "触控 ID"
    case .opticID: return "Optic ID"
    case .none: return "设备密码"
    @unknown default: return "设备密码"
    }
  }

  func snapshotDictionary() -> [String: Any] {
    return [
      "enabled": biometricAppLockEnabled,
      "gracePeriod": appLockGracePeriod.rawValue,
      "blurInAppSwitcher": blurInAppSwitcher,
      "biometryTitle": detectedBiometryTitle,
      "biometrySymbol": detectedBiometrySymbol,
      "isLocked": isLocked,
    ]
  }

  func bootstrapIfNeeded() {
    installLifecycleObserversIfNeeded()
    guard !didBootstrap else {
      syncShieldWindow()
      return
    }
    didBootstrap = true
    if biometricAppLockEnabled {
      isLocked = true
      shouldAutoPromptOnNextActive = true
      syncShieldWindow()
      if UIApplication.shared.applicationState == .active {
        shouldAutoPromptOnNextActive = false
        Task { @MainActor in
          // Brief delay so main window scene is ready on cold start
          try? await Task.sleep(nanoseconds: 180_000_000)
          self.syncShieldWindow()
          await self.unlock()
        }
      }
    }
  }

  private func installLifecycleObserversIfNeeded() {
    guard !observersInstalled else { return }
    observersInstalled = true
    let nc = NotificationCenter.default

    nc.addObserver(
      forName: UIApplication.willResignActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor in
        self?.handleWillResignActive()
      }
    }

    nc.addObserver(
      forName: UIApplication.didEnterBackgroundNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor in
        self?.handleDidEnterBackground()
      }
    }

    nc.addObserver(
      forName: UIApplication.didBecomeActiveNotification,
      object: nil,
      queue: .main
    ) { [weak self] _ in
      Task { @MainActor in
        self?.handleDidBecomeActive()
      }
    }
  }

  private func handleWillResignActive() {
    if !isEvaluatingBiometrics && (biometricAppLockEnabled || blurInAppSwitcher) {
      isAppSwitcherBlurActive = true
      syncShieldWindow()
    }
  }

  private func handleDidEnterBackground() {
    guard !isEvaluatingBiometrics else { return }
    enteredBackgroundAt = Date()
    if biometricAppLockEnabled || blurInAppSwitcher {
      isAppSwitcherBlurActive = true
    }
    if biometricAppLockEnabled && appLockGracePeriod == .immediate {
      isLocked = true
      shouldAutoPromptOnNextActive = true
    }
    syncShieldWindow()
  }

  private func handleDidBecomeActive() {
    isAppSwitcherBlurActive = false
    if biometricAppLockEnabled, let bgDate = enteredBackgroundAt {
      enteredBackgroundAt = nil
      if Date().timeIntervalSince(bgDate) >= appLockGracePeriod.requiredSeconds {
        isLocked = true
        shouldAutoPromptOnNextActive = true
      }
    } else if !isEvaluatingBiometrics {
      enteredBackgroundAt = nil
    }

    if !biometricAppLockEnabled {
      isLocked = false
      shouldAutoPromptOnNextActive = false
    }
    syncShieldWindow()

    if isLocked && shouldAutoPromptOnNextActive && !isEvaluatingBiometrics {
      shouldAutoPromptOnNextActive = false
      Task { @MainActor in
        await self.unlock()
      }
    }
  }

  func unlock() async {
    guard isLocked, !isEvaluatingBiometrics else { return }
    let ctx = LAContext()
    ctx.localizedFallbackTitle = "输入密码"
    var authErr: NSError?
    guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &authErr) else {
      isLocked = false
      isAppSwitcherBlurActive = false
      syncShieldWindow()
      return
    }

    isEvaluatingBiometrics = true
    syncShieldWindow()
    let ok = (try? await ctx.evaluatePolicy(
      .deviceOwnerAuthentication,
      localizedReason: "验证身份以解锁 ns2"
    )) ?? false
    isEvaluatingBiometrics = false

    if ok {
      UIImpactFeedbackGenerator(style: .light).impactOccurred()
      isLocked = false
      isAppSwitcherBlurActive = false
    }
    syncShieldWindow()
  }

  func verifyAndSetLockEnabled(_ enabling: Bool) async -> (allowed: Bool, errorMessage: String?) {
    bootstrapIfNeeded()
    guard !isEvaluatingBiometrics else { return (false, nil) }
    let ctx = LAContext()
    ctx.localizedFallbackTitle = "输入密码"
    var authErr: NSError?
    guard ctx.canEvaluatePolicy(.deviceOwnerAuthentication, error: &authErr) else {
      ODToastManager.shared.show(
        title: "请先在系统设置中开启面容 ID 或锁屏密码",
        subtitle: nil,
        systemImage: "exclamationmark.triangle.fill",
        tint: .red,
        haptic: .error,
        duration: 3.4
      )
      return (false, "请先在系统设置中开启面容 ID 或锁屏密码")
    }

    isEvaluatingBiometrics = true
    let ok = (try? await ctx.evaluatePolicy(
      .deviceOwnerAuthentication,
      localizedReason: enabling ? "验证身份以开启 ns2 隐私锁" : "验证身份以关闭 ns2 隐私锁"
    )) ?? false
    isEvaluatingBiometrics = false

    guard ok else {
      return (false, "身份验证未完成")
    }

    biometricAppLockEnabled = enabling
    if !enabling {
      isLocked = false
      isAppSwitcherBlurActive = false
    }
    syncShieldWindow()

    if enabling {
      let biometryTitle = detectedBiometryTitle
      let spacer = (biometryTitle.last?.isASCII == true) ? " " : ""
      let rawSymbol = detectedBiometrySymbol
      let enableSymbol = (rawSymbol == "lock.open.fill") ? "lock.fill" : rawSymbol
      ODToastManager.shared.show(
        title: "已开启\(biometryTitle)\(spacer)隐私锁",
        subtitle: nil,
        systemImage: enableSymbol,
        tint: .green,
        haptic: .success,
        duration: 2.4
      )
    } else {
      ODToastManager.shared.show(
        title: "已关闭隐私锁",
        subtitle: nil,
        systemImage: "lock.open.fill",
        tint: .orange,
        haptic: .light,
        duration: 2.4
      )
    }

    return (true, nil)
  }

  func setGracePeriod(rawValue: String) {
    if let parsed = NSAppLockGracePeriod(rawValue: rawValue) {
      appLockGracePeriod = parsed
    }
  }

  func setBlurInAppSwitcher(_ enabled: Bool) {
    bootstrapIfNeeded()
    blurInAppSwitcher = enabled
    if !enabled && !biometricAppLockEnabled {
      isAppSwitcherBlurActive = false
      syncShieldWindow()
    }
  }

  func syncShieldWindow() {
    let shouldShow = isLocked || isAppSwitcherBlurActive
    if !shouldShow {
      shieldWindow?.isHidden = true
      shieldWindow?.isUserInteractionEnabled = false
      return
    }

    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let targetScene =
      scenes.first(where: { $0.activationState == .foregroundActive || $0.activationState == .foregroundInactive })
      ?? scenes.first

    guard let scene = targetScene else { return }

    let window: NSPrivacyShieldWindow
    if let existing = shieldWindow, existing.windowScene === scene {
      window = existing
    } else {
      shieldWindow?.isHidden = true
      let created = NSPrivacyShieldWindow(windowScene: scene)
      created.windowLevel = .alert - 1
      created.backgroundColor = .clear
      created.isOpaque = false
      let host = UIHostingController(rootView: NSAppPrivacyShieldRootView(controller: self))
      host.view.backgroundColor = .clear
      host.view.isOpaque = false
      created.rootViewController = host
      shieldWindow = created
      window = created
    }

    if let appWindow = scene.windows.first(where: {
      $0 !== window && !($0 is ODToastPassthroughWindow) && !$0.isHidden
    }) {
      window.overrideUserInterfaceStyle = appWindow.overrideUserInterfaceStyle
    }

    window.isUserInteractionEnabled = isLocked
    if window.isHidden {
      window.isHidden = false
    }
  }
}

private struct NSAppPrivacyShieldRootView: View {
  @ObservedObject var controller: NSAppPrivacyLockController

  var body: some View {
    ZStack {
      Color(uiColor: .systemBackground)
        .opacity(0.84)
        .ignoresSafeArea()

      Rectangle()
        .fill(.ultraThinMaterial)
        .ignoresSafeArea()

      if controller.isLocked {
        VStack(spacing: 20) {
          ZStack {
            Circle()
              .fill(Color(uiColor: .secondarySystemBackground))
              .frame(width: 72, height: 72)

            Image(systemName: "lock.fill")
              .font(.system(size: 28, weight: .semibold))
              .foregroundStyle(Color.primary)
          }

          VStack(spacing: 6) {
            Text("ns2 已锁定")
              .font(.system(size: 20, weight: .bold))
              .foregroundStyle(Color.primary)

            Text("通过\(controller.detectedBiometryTitle)解锁以继续浏览")
              .font(.system(size: 14))
              .foregroundStyle(Color.secondary)
          }

          Button {
            Task { @MainActor in
              await controller.unlock()
            }
          } label: {
            HStack(spacing: 8) {
              Image(systemName: controller.detectedBiometrySymbol)
                .font(.system(size: 16, weight: .semibold))
              Text("使用\(controller.detectedBiometryTitle)解锁")
                .font(.system(size: 15, weight: .semibold))
            }
            .foregroundStyle(Color(uiColor: .systemBackground))
            .padding(.horizontal, 24)
            .frame(height: 46)
            .background(Capsule().fill(Color.primary))
            .contentShape(Capsule())
          }
          .buttonStyle(.plain)
          .disabled(controller.isEvaluatingBiometrics)
          .padding(.top, 8)
        }
        .padding(.horizontal, 32)
      } else {
        // Pure App-Switcher Privacy Shield (shown in multitasking card switcher when App Lock itself is off)
        VStack(spacing: 12) {
          Image(systemName: "eye.slash.fill")
            .font(.system(size: 28, weight: .semibold))
            .foregroundStyle(Color.secondary)
          Text("ns2")
            .font(.system(size: 17, weight: .bold))
            .foregroundStyle(Color.primary)
        }
      }
    }
    // VoiceOver only reads the shield, never the hidden app content underneath.
    .accessibilityElement(children: .contain)
    .accessibilityAddTraits(.isModal)
  }
}

// MARK: - 1:1 nodeseek-main NodeImageUploadImageCompressor + URLSession Multipart Uploader

private enum NSNodeImageNativeUploader {
  static let maxUploadByteCount = 1_000_000

  static func upload(
    fileUri: String,
    fileName: String,
    mimeType: String,
    apiKey: String,
    endpointString: String
  ) async throws -> [String: Any] {
    let trimmedUri = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
    let fileURL: URL
    if let parsed = URL(string: trimmedUri), parsed.isFileURL {
      fileURL = parsed
    } else {
      fileURL = URL(fileURLWithPath: trimmedUri)
    }

    let rawData = try Data(contentsOf: fileURL)
    let prepared = compressedPayload(data: rawData, fileName: fileName, mimeType: mimeType)

    guard let endpoint = URL(string: endpointString) else {
      throw NSError(
        domain: "NSNodeImageNativeUploader",
        code: -1,
        userInfo: [NSLocalizedDescriptionKey: "无效的 NodeImage 上传地址"]
      )
    }

    let boundary = "NodeSeekBoundary-\(UUID().uuidString)"
    var request = URLRequest(url: endpoint, timeoutInterval: 35)
    request.httpMethod = "POST"
    request.setValue(apiKey, forHTTPHeaderField: "X-API-Key")
    request.setValue("application/json", forHTTPHeaderField: "Accept")
    request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
    request.httpBody = buildMultipartBody(
      data: prepared.data,
      fieldName: "image",
      fileName: prepared.fileName,
      mimeType: prepared.mimeType,
      boundary: boundary
    )

    let (responseData, response) = try await URLSession.shared.data(for: request)
    guard let http = response as? HTTPURLResponse else {
      throw NSError(
        domain: "NSNodeImageNativeUploader",
        code: -2,
        userInfo: [NSLocalizedDescriptionKey: "NodeImage 返回响应异常"]
      )
    }

    let bodyText = String(data: responseData, encoding: .utf8) ?? ""
    return [
      "status": http.statusCode,
      "body": bodyText,
    ]
  }

  private static func compressedPayload(
    data: Data,
    fileName: String,
    mimeType: String
  ) -> (data: Data, fileName: String, mimeType: String) {
    // Keep GIFs untouched so animated GIFs stay animated when <= 5MB; downsample oversized static images to <= 1MB
    if mimeType.lowercased() == "image/gif" && data.count <= 4_500_000 {
      return (data, fileName, mimeType)
    }
    guard data.count > maxUploadByteCount,
          let jpegData = compressedJPEGData(from: data)
    else {
      return (data, fileName, mimeType)
    }
    let baseName = URL(fileURLWithPath: fileName).deletingPathExtension().lastPathComponent
    let outName = "\(baseName.isEmpty ? "nodeseek-image" : baseName).jpg"
    return (jpegData, outName, "image/jpeg")
  }

  private static func compressedJPEGData(from data: Data) -> Data? {
    var bestData: Data?
    for maxDimension in [2048, 1600, 1280, 1024, 800, 640, 512] {
      guard let workingImage = downsampledImage(from: data, maxPixelSize: maxDimension) else { continue }
      for quality in stride(from: CGFloat(0.82), through: CGFloat(0.34), by: CGFloat(-0.08)) {
        guard let candidate = workingImage.jpegData(compressionQuality: quality) else { continue }
        if bestData == nil || candidate.count < bestData!.count {
          bestData = candidate
        }
        if candidate.count <= maxUploadByteCount {
          return candidate
        }
      }
    }
    return bestData
  }

  private static func downsampledImage(from data: Data, maxPixelSize: Int) -> UIImage? {
    let sourceOptions = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithData(data as CFData, sourceOptions) else {
      return nil
    }
    let downsampleOptions = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: false,
      kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
    ] as CFDictionary
    guard let cgImg = CGImageSourceCreateThumbnailAtIndex(source, 0, downsampleOptions) else {
      return nil
    }
    return UIImage(cgImage: cgImg)
  }

  private static func buildMultipartBody(
    data: Data,
    fieldName: String,
    fileName: String,
    mimeType: String,
    boundary: String
  ) -> Data {
    var body = Data()
    body.append(Data("--\(boundary)\r\n".utf8))
    body.append(Data("Content-Disposition: form-data; name=\"\(fieldName)\"; filename=\"\(fileName)\"\r\n".utf8))
    body.append(Data("Content-Type: \(mimeType)\r\n\r\n".utf8))
    body.append(data)
    body.append(Data("\r\n--\(boundary)--\r\n".utf8))
    return body
  }
}

// MARK: - Native Square PNG Avatar Normalizer + URLSession Multipart Uploader

private enum NSAvatarNativeUploader {
  static func prepareSquarePngData(fileUri: String, side: CGFloat = 256) throws -> Data {
    let trimmedUri = fileUri.trimmingCharacters(in: .whitespacesAndNewlines)
    let fileURL: URL
    if let parsed = URL(string: trimmedUri), parsed.isFileURL {
      fileURL = parsed
    } else {
      fileURL = URL(fileURLWithPath: trimmedUri)
    }

    let rawData = try Data(contentsOf: fileURL)
    let sourceOptions = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithData(rawData as CFData, sourceOptions) else {
      throw NSError(
        domain: "NSAvatarNativeUploader",
        code: -1,
        userInfo: [NSLocalizedDescriptionKey: "无法读取所选头像图片"]
      )
    }
    let thumbOptions = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: 640,
    ] as CFDictionary
    guard let cgImg = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbOptions) else {
      throw NSError(
        domain: "NSAvatarNativeUploader",
        code: -2,
        userInfo: [NSLocalizedDescriptionKey: "无法解码所选头像图片"]
      )
    }

    let srcW = CGFloat(cgImg.width)
    let srcH = CGFloat(cgImg.height)
    let cropSide = min(srcW, srcH)
    let cropRect = CGRect(
      x: floor((srcW - cropSide) / 2.0),
      y: floor((srcH - cropSide) / 2.0),
      width: cropSide,
      height: cropSide
    )
    let croppedCG = cgImg.cropping(to: cropRect) ?? cgImg
    let uiImage = UIImage(cgImage: croppedCG)

    let format = UIGraphicsImageRendererFormat()
    format.scale = 1.0
    format.opaque = false
    let renderer = UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format)
    let rendered = renderer.image { _ in
      uiImage.draw(in: CGRect(x: 0, y: 0, width: side, height: side))
    }
    guard let pngData = rendered.pngData() else {
      throw NSError(
        domain: "NSAvatarNativeUploader",
        code: -3,
        userInfo: [NSLocalizedDescriptionKey: "无法生成 PNG 头像数据"]
      )
    }
    return pngData
  }

  static func upload(
    fileUri: String,
    cookieHeader: String,
    csrfToken: String,
    userAgent: String,
    endpointString: String
  ) async throws -> [String: Any] {
    let pngData = try prepareSquarePngData(fileUri: fileUri, side: 256)
    guard let endpoint = URL(string: endpointString),
          let scheme = endpoint.scheme,
          let host = endpoint.host else {
      throw NSError(
        domain: "NSAvatarNativeUploader",
        code: -4,
        userInfo: [NSLocalizedDescriptionKey: "无效的头像上传地址"]
      )
    }

    let origin = "\(scheme)://\(host)"
    let boundary = "NodeDockAvatarBoundary-\(UUID().uuidString)"
    var request = URLRequest(url: endpoint, timeoutInterval: 30)
    request.httpMethod = "POST"
    request.httpShouldHandleCookies = true
    request.setValue("application/json, text/plain, */*", forHTTPHeaderField: "Accept")
    request.setValue(origin, forHTTPHeaderField: "Origin")
    request.setValue("\(origin)/setting", forHTTPHeaderField: "Referer")
    request.setValue("simple-token", forHTTPHeaderField: "x-csrf-challenge")
    if !userAgent.isEmpty {
      request.setValue(userAgent, forHTTPHeaderField: "User-Agent")
    }
    if !csrfToken.isEmpty {
      request.setValue(csrfToken, forHTTPHeaderField: "csrf-token")
    }
    if !cookieHeader.isEmpty {
      request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
    }
    request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")

    var body = Data()
    let fields: [(String, String)] = [
      ("token", "123456798"),
      ("name", "avatar"),
    ]
    for (name, value) in fields {
      body.append(Data("--\(boundary)\r\n".utf8))
      body.append(Data("Content-Disposition: form-data; name=\"\(name)\"\r\n\r\n".utf8))
      body.append(Data("\(value)\r\n".utf8))
    }
    body.append(Data("--\(boundary)\r\n".utf8))
    body.append(Data("Content-Disposition: form-data; name=\"img\"; filename=\"avatar.png\"\r\n".utf8))
    body.append(Data("Content-Type: image/png\r\n\r\n".utf8))
    body.append(pngData)
    body.append(Data("\r\n--\(boundary)--\r\n".utf8))
    request.httpBody = body

    let (responseData, response) = try await URLSession.shared.data(for: request)
    guard let http = response as? HTTPURLResponse else {
      throw NSError(
        domain: "NSAvatarNativeUploader",
        code: -5,
        userInfo: [NSLocalizedDescriptionKey: "头像上传返回响应异常"]
      )
    }

    let bodyText = String(data: responseData, encoding: .utf8) ?? ""
    return [
      "status": http.statusCode,
      "body": bodyText,
    ]
  }
}

// MARK: - 1:1 Qingbo Native iOS `UIContextMenuInteraction` Media Press-and-Hold View

public final class MediaContextMenuView: ExpoView, UIContextMenuInteractionDelegate {
  let onMenuAction = EventDispatcher()
  let onMenuVisibilityChange = EventDispatcher()

  var mediaKind: String = "image"
  var totalCount: Int = 1
  var qrText: String = ""
  var previewCornerRadius: CGFloat = 10
  var menuEnabled: Bool = true

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    let interaction = UIContextMenuInteraction(delegate: self)
    addInteraction(interaction)
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configurationForMenuAtLocation location: CGPoint
  ) -> UIContextMenuConfiguration? {
    guard menuEnabled else { return nil }
    return UIContextMenuConfiguration(identifier: nil, previewProvider: nil) { [weak self] _ in
      self?.buildNativeUIMenu()
    }
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    configuration: UIContextMenuConfiguration,
    highlightPreviewForItemWithIdentifier identifier: any NSCopying
  ) -> UITargetedPreview? {
    guard bounds.width > 0, bounds.height > 0, window != nil else { return nil }
    let params = UIPreviewParameters()
    params.backgroundColor = .clear
    if previewCornerRadius > 0 {
      params.visiblePath = UIBezierPath(
        roundedRect: bounds,
        byRoundingCorners: .allCorners,
        cornerRadii: CGSize(width: previewCornerRadius, height: previewCornerRadius)
      )
    }
    return UITargetedPreview(view: self, parameters: params)
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willDisplayMenuFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    onMenuVisibilityChange(["visible": true])
  }

  public func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction,
    willEndFor configuration: UIContextMenuConfiguration,
    animator: (any UIContextMenuInteractionAnimating)?
  ) {
    if let animator {
      animator.addCompletion { [weak self] in
        self?.onMenuVisibilityChange(["visible": false])
      }
    } else {
      onMenuVisibilityChange(["visible": false])
    }
  }

  private func buildNativeUIMenu() -> UIMenu {
    var saveGroup: [UIMenuElement] = []

    if mediaKind == "video" {
      saveGroup.append(
        UIAction(
          title: "保存视频到相册",
          image: UIImage(systemName: "film")
        ) { [weak self] _ in
          self?.onMenuAction(["action": "save"])
        }
      )
    } else if mediaKind == "gif" {
      saveGroup.append(
        UIAction(
          title: "保存动图到相册",
          image: UIImage(systemName: "square.and.arrow.down")
        ) { [weak self] _ in
          self?.onMenuAction(["action": "save"])
        }
      )
    } else {
      saveGroup.append(
        UIAction(
          title: "保存图片到相册",
          image: UIImage(systemName: "square.and.arrow.down")
        ) { [weak self] _ in
          self?.onMenuAction(["action": "save"])
        }
      )
    }

    if totalCount > 1 && mediaKind != "video" {
      saveGroup.append(
        UIAction(
          title: "保存全部 \(totalCount) 张",
          image: UIImage(systemName: "square.and.arrow.down.on.square")
        ) { [weak self] _ in
          self?.onMenuAction(["action": "saveAll"])
        }
      )
    }

    var shareAndToolsGroup: [UIMenuElement] = []

    if mediaKind != "video" {
      shareAndToolsGroup.append(
        UIAction(
          title: mediaKind == "gif" ? "复制动图" : "复制图片",
          image: UIImage(systemName: "doc.on.doc")
        ) { [weak self] _ in
          self?.onMenuAction(["action": "copy"])
        }
      )
    }

    let shareTitle: String
    if mediaKind == "video" {
      shareTitle = "分享视频"
    } else if mediaKind == "gif" {
      shareTitle = "分享动图"
    } else {
      shareTitle = "分享图片"
    }
    shareAndToolsGroup.append(
      UIAction(
        title: shareTitle,
        image: UIImage(systemName: "square.and.arrow.up")
      ) { [weak self] _ in
        self?.onMenuAction(["action": "share"])
      }
    )

    let trimmedQR = qrText.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedQR.isEmpty {
      shareAndToolsGroup.append(
        UIAction(
          title: "识别图中二维码",
          image: UIImage(systemName: "qrcode.viewfinder")
        ) { [weak self] _ in
          self?.onMenuAction(["action": "qr", "qrText": trimmedQR])
        }
      )
    }

    shareAndToolsGroup.append(
      UIAction(
        title: "在浏览器中打开",
        image: UIImage(systemName: "safari")
      ) { [weak self] _ in
        self?.onMenuAction(["action": "openBrowser"])
      }
    )

    let section1 = UIMenu(title: "", options: .displayInline, children: saveGroup)
    let section2 = UIMenu(title: "", options: .displayInline, children: shareAndToolsGroup)
    return UIMenu(title: "", children: [section1, section2])
  }
}

// MARK: - Native WebKit `@3x` SVG Report Snapshot Rasterizer (`Report.Check.Place` / CSS `<style>` + `ch`/`em` + `@font-face`)

@MainActor
private final class NSSvgWebSnapshotRenderer: NSObject {
  static let shared = NSSvgWebSnapshotRenderer()

  private var inflight: [String: Task<[String: Any], Error>] = [:]

  private static func cacheDir() throws -> URL {
    let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    let dir = base.appendingPathComponent("nodedock-svg-snapshots", isDirectory: true)
    if !FileManager.default.fileExists(atPath: dir.path) {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    return dir
  }

  private static func fnv1aHex(_ input: String) -> String {
    var hash: UInt64 = 14695981039346656037
    for byte in input.utf8 {
      hash ^= UInt64(byte)
      hash &*= 1099511628211
    }
    return String(format: "%016llx", hash)
  }

  func render(svgUrlString: String, userAgent: String) async throws -> [String: Any] {
    let key = svgUrlString.trimmingCharacters(in: .whitespacesAndNewlines)
    if let existing = inflight[key] {
      return try await existing.value
    }

    let task = Task<[String: Any], Error> { @MainActor in
      defer { self.inflight.removeValue(forKey: key) }
      return try await Self.renderInternal(svgUrlString: key, userAgent: userAgent)
    }
    inflight[key] = task
    return try await task.value
  }

  private static var didPruneLegacyCache = false

  private static func pruneLegacyCacheIfNeeded(in dir: URL) {
    guard !didPruneLegacyCache else { return }
    didPruneLegacyCache = true
    guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) else {
      return
    }
    for file in files {
      let name = file.lastPathComponent
      if name.hasPrefix("svg-") && !name.hasPrefix("svg-v4-") {
        try? FileManager.default.removeItem(at: file)
      }
    }
  }

  private static func renderInternal(svgUrlString: String, userAgent: String) async throws -> [String: Any] {
    let dir = try cacheDir()
    pruneLegacyCacheIfNeeded(in: dir)
    let hash = fnv1aHex("v4|\(svgUrlString)")
    let pngURL = dir.appendingPathComponent("svg-v4-\(hash).png")
    let metaURL = dir.appendingPathComponent("svg-v4-\(hash).json")

    if FileManager.default.fileExists(atPath: pngURL.path),
       let metaData = try? Data(contentsOf: metaURL),
       let meta = try? JSONSerialization.jsonObject(with: metaData) as? [String: Any],
       let w = meta["width"] as? Int,
       let h = meta["height"] as? Int,
       w > 0, h > 0 {
      return [
        "uri": pngURL.absoluteString,
        "width": w,
        "height": h,
      ]
    }

    guard let remoteURL = URL(string: svgUrlString) else {
      throw NSError(
        domain: "NSSvgWebSnapshotRenderer",
        code: -1,
        userInfo: [NSLocalizedDescriptionKey: "无效的 SVG 地址"]
      )
    }

    let (rawData, _) = try await Task.detached(priority: .userInitiated) { () throws -> (Data, URLResponse) in
      var req = URLRequest(url: remoteURL, timeoutInterval: 14)
      req.setValue("image/svg+xml,image/*,*/*;q=0.8", forHTTPHeaderField: "Accept")
      if !userAgent.isEmpty {
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
      }
      if let host = remoteURL.host?.lowercased(), host == "nodeseek.com" || host.hasSuffix(".nodeseek.com") {
        req.setValue("https://www.nodeseek.com/", forHTTPHeaderField: "Referer")
      }
      return try await URLSession.shared.data(for: req)
    }.value

    // 若服务端实际返回了普通 PNG/JPEG/WebP 位图，直接保存返回
    if let directImg = UIImage(data: rawData),
       directImg.size.width > 1,
       directImg.size.height > 1,
       !(String(data: rawData.prefix(512), encoding: .utf8)?.lowercased().contains("<svg") ?? false),
       let pngData = directImg.pngData() {
      let pxW = Int(round(directImg.size.width * directImg.scale))
      let pxH = Int(round(directImg.size.height * directImg.scale))
      try pngData.write(to: pngURL, options: .atomic)
      let metaBytes = try JSONSerialization.data(withJSONObject: ["width": pxW, "height": pxH])
      try? metaBytes.write(to: metaURL, options: .atomic)
      return ["uri": pngURL.absoluteString, "width": pxW, "height": pxH]
    }

    guard var svgText = String(data: rawData, encoding: .utf8),
          let svgRange = svgText.range(of: "<svg", options: .caseInsensitive) else {
      throw NSError(
        domain: "NSSvgWebSnapshotRenderer",
        code: -2,
        userInfo: [NSLocalizedDescriptionKey: "SVG 内容解析失败"]
      )
    }

    svgText = String(svgText[svgRange.lowerBound...])
      .replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "\r", with: "")
      .replacingOccurrences(of: "&#13;", with: "")
      .replacingOccurrences(of: "&#x0d;", with: "", options: .caseInsensitive)

    let lowerHost = remoteURL.host?.lowercased() ?? ""
    let isCheckPlaceReport = lowerHost.contains("check.place")
    let isBenchmarkReport =
      isCheckPlaceReport
      || lowerHost.contains("nodequality.")
      || lowerHost.contains("tcpquality.")
    let needsFullWebDomRenderer =
      isBenchmarkReport
      || svgText.range(of: "@font-face", options: .caseInsensitive) != nil
      || svgText.range(of: "@import", options: .caseInsensitive) != nil
      || svgText.range(of: "<style", options: .caseInsensitive) != nil
      || svgText.range(of: "<foreignobject", options: .caseInsensitive) != nil
      || svgText.range(
        of: #"\b(?:width|height)\s*=\s*["'][^"']*(?:ch|em|rem|%)"#,
        options: [.regularExpression, .caseInsensitive]
      ) != nil

    // 1. 仅对无 <style>/<foreignObject>/相对字宽单位的简单图标或徽章使用快速 HTML5 <canvas> 光栅化；
    //    测评报告（Check.Place / NodeQuality / TcpQuality）及带 CSS 样式表的 SVG 统一走完整 WebKit DOM 分片快照
    if !needsFullWebDomRenderer,
       let canvasRes = try? await NSAvatarWebCanvasRasterizer.shared.rasterizeProportional(
         svgText: svgText,
         maxSide: 1200,
         userAgent: userAgent
       ),
       canvasRes.pngData.count > 128,
       canvasRes.width > 1,
       canvasRes.height > 1 {
      try canvasRes.pngData.write(to: pngURL, options: .atomic)
      if let metaBytes = try? JSONSerialization.data(withJSONObject: [
        "width": canvasRes.width,
        "height": canvasRes.height,
      ]) {
        try? metaBytes.write(to: metaURL, options: .atomic)
      }
      return [
        "uri": pngURL.absoluteString,
        "width": canvasRes.width,
        "height": canvasRes.height,
      ]
    }

    let reportTypographyFallback = isBenchmarkReport
      ? "color-scheme:dark;color:#e6edf1;font-family:'SF Mono',Menlo,'PingFang SC','Hiragino Sans GB',monospace;"
      : ""
    let cardStyle = isCheckPlaceReport
      ? "display:inline-block;margin:0;padding:14px 16px;background:#20252e;box-sizing:border-box;line-height:0;\(reportTypographyFallback)"
      : "display:inline-block;margin:0;padding:0;background:transparent;line-height:0;\(reportTypographyFallback)"
    // 对 check.place 报告把内部纯黑底统一替换为与截图一致的柔和深岩灰底色 #20252e
    if isCheckPlaceReport {
      svgText = svgText.replacingOccurrences(
        of: "style=\"fill: #000000\"",
        with: "style=\"fill: #20252e\""
      )
    }

    let html = """
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
        #root { \(cardStyle) }
        svg { display: block; }
        *, *::before, *::after {
          animation-delay: -60s !important;
          animation-play-state: paused !important;
          transition: none !important;
        }
      </style>
    </head>
    <body><div id="root">\(svgText)</div></body>
    </html>
    """

    let snapshot = try await NSSvgSingleLoadJob.run(
      html: html,
      baseURL: remoteURL.deletingLastPathComponent(),
      userAgent: userAgent
    )

    guard Self.imageHasVisiblePixels(snapshot), let pngData = snapshot.pngData() else {
      throw NSError(
        domain: "NSSvgWebSnapshotRenderer",
        code: -3,
        userInfo: [NSLocalizedDescriptionKey: "SVG 快照为空或编码失败"]
      )
    }

    let pxW = max(1, Int(round(snapshot.size.width * snapshot.scale)))
    let pxH = max(1, Int(round(snapshot.size.height * snapshot.scale)))
    try pngData.write(to: pngURL, options: .atomic)
    if let metaBytes = try? JSONSerialization.data(withJSONObject: ["width": pxW, "height": pxH]) {
      try? metaBytes.write(to: metaURL, options: .atomic)
    }

    return [
      "uri": pngURL.absoluteString,
      "width": pxW,
      "height": pxH,
    ]
  }

  fileprivate static func imageHasVisiblePixels(_ image: UIImage) -> Bool {
    guard let cgImage = image.cgImage else { return false }
    let sampleW = min(max(cgImage.width, 1), 64)
    let sampleH = min(max(cgImage.height, 1), 64)
    var buf = [UInt8](repeating: 0, count: sampleW * sampleH * 4)
    guard let ctx = CGContext(
      data: &buf,
      width: sampleW,
      height: sampleH,
      bitsPerComponent: 8,
      bytesPerRow: sampleW * 4,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
      return true
    }
    ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: sampleW, height: sampleH))
    for i in stride(from: 3, to: buf.count, by: 4) {
      if buf[i] > 32 {
        return true
      }
    }
    return false
  }
}

@MainActor
private final class NSSvgSingleLoadJob: NSObject, WKNavigationDelegate {
  private var continuation: CheckedContinuation<Void, Error>?
  private var settled = false

  static func run(html: String, baseURL: URL?, userAgent: String) async throws -> UIImage {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    let webView = WKWebView(frame: CGRect(x: 0, y: 0, width: 960, height: 960), configuration: config)
    webView.isOpaque = false
    webView.backgroundColor = .clear
    webView.scrollView.backgroundColor = .clear
    webView.scrollView.contentInsetAdjustmentBehavior = .never
    webView.scrollView.contentInset = .zero
    webView.scrollView.isScrollEnabled = false
    webView.isUserInteractionEnabled = false
    webView.accessibilityElementsHidden = true
    if !userAgent.isEmpty {
      webView.customUserAgent = userAgent
    }

    let hostWindow = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
      .first {
        !$0.isHidden
          && !($0 is ODToastPassthroughWindow)
          && !($0 is NSPrivacyShieldWindow)
          && !($0 is NSLaunchAuroraWindow)
      }
    // 保持 alpha = 1.0 并挂载于窗口最底层（与 NSTerminalSnapshotRenderer 一致），
    // 严禁设置 webView.alpha = 0.01（iOS 26/27 下 takeSnapshot 会将 1% 透明度写入 PNG Alpha 通道导致整张报告被浅色底遮罩覆盖）
    hostWindow?.insertSubview(webView, at: 0)
    defer {
      webView.navigationDelegate = nil
      webView.stopLoading()
      webView.removeFromSuperview()
    }

    let job = NSSvgSingleLoadJob()
    webView.navigationDelegate = job

    try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
      job.continuation = cont
      webView.loadHTMLString(html, baseURL: baseURL)
      Task { @MainActor in
        try? await Task.sleep(nanoseconds: 8_000_000_000)
        job.finish(with: .failure(NSError(
          domain: "NSSvgSingleLoadJob",
          code: -10,
          userInfo: [NSLocalizedDescriptionKey: "SVG 渲染超时"]
        )))
      }
    }

    // 快进所有 SMIL / CSS 入场动画至最终定格帧（解决如 432199.xyz/card.svg 等带 0->3s 渐显与数字滚轮动画的 VPS 剩余价值 SVG 在 60ms 截图时仍处于 opacity:0 空白帧的问题），等待 WebFont 就绪并测量 #root 精确尺寸
    let measureJS = """
    (async () => {
      try {
        const svgs = document.querySelectorAll('svg');
        for (const svg of svgs) {
          const animNodes = Array.from(svg.querySelectorAll('animate, animateTransform, set'));
          for (const el of animNodes) {
            const rep = (el.getAttribute('repeatCount') || '').trim().toLowerCase();
            if (rep === 'indefinite') {
              el.remove();
              continue;
            }
            const tag = el.tagName.toLowerCase();
            const fillMode = (el.getAttribute('fill') || '').trim().toLowerCase();
            if (fillMode !== 'freeze' && tag !== 'set') {
              continue;
            }
            const parent = el.parentElement;
            if (!parent) continue;
            let finalVal = null;
            const rawValues = el.getAttribute('values');
            if (rawValues !== null) {
              const parts = rawValues.split(';').map((s) => s.trim()).filter((s) => s.length > 0);
              if (parts.length > 0) finalVal = parts[parts.length - 1];
            } else if (el.hasAttribute('to')) {
              finalVal = (el.getAttribute('to') || '').trim();
            }
            if (finalVal === null) continue;
            if (tag === 'animatetransform') {
              const tType = (el.getAttribute('type') || 'translate').trim();
              const formatted = tType + '(' + finalVal + ')';
              const additive = (el.getAttribute('additive') || '').trim().toLowerCase();
              const prev = parent.getAttribute('transform');
              if (additive === 'sum' && prev) {
                parent.setAttribute('transform', prev + ' ' + formatted);
              } else {
                parent.setAttribute('transform', formatted);
              }
              el.remove();
            } else {
              const attrName = (el.getAttribute('attributeName') || '').trim();
              if (attrName) {
                parent.setAttribute(attrName, finalVal);
                el.remove();
              }
            }
          }
          if (typeof svg.setCurrentTime === 'function') {
            svg.setCurrentTime(30);
          }
          if (typeof svg.pauseAnimations === 'function') {
            svg.pauseAnimations();
          }
        }
      } catch (_) {}
      try {
        if (document.fonts && document.fonts.ready) {
          await Promise.race([
            document.fonts.ready,
            new Promise((r) => setTimeout(r, 1800))
          ]);
        }
      } catch (_) {}
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const root = document.getElementById('root');
      const rect = root ? root.getBoundingClientRect() : { width: 0, height: 0 };
      return [Math.ceil(rect.width), Math.ceil(rect.height)];
    })();
    """

    var targetW: CGFloat = 720
    var targetH: CGFloat = 680
    if let dims = try? await webView.callAsyncJavaScript(
      "return await \(measureJS)",
      arguments: [:],
      in: nil,
      contentWorld: .page
    ) as? [NSNumber], dims.count == 2 {
      let w = CGFloat(dims[0].doubleValue)
      let h = CGFloat(dims[1].doubleValue)
      if w > 4, h > 4 {
        targetW = min(max(w, 16), 2400)
        targetH = min(max(h, 16), 16000)
      }
    }

    webView.frame = CGRect(x: 0, y: 0, width: targetW, height: targetH)
    webView.layoutIfNeeded()
    _ = try? await webView.callAsyncJavaScript(
      "await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return true;",
      arguments: [:],
      in: nil,
      contentWorld: .page
    )
    try? await Task.sleep(nanoseconds: 40_000_000)

    let screenScale = max(Double(hostWindow?.screen.scale ?? UIScreen.main.scale), 1.0)
    // WKSnapshotConfiguration.snapshotWidth 单位为 point（输出像素 = snapshotWidth * screenScale），
    // 按 2x 高清且上限 1600px 计算并按 640pt 高度分片截图拼接，避免超长回程路由 SVG 单次分配超大位图失败回退 CoreSVG
    let desiredPixelWidth = min(max(Double(targetW) * 2.0, Double(targetW)), 1600.0)
    let snapshotPointWidth = NSNumber(value: desiredPixelWidth / screenScale)

    let sliceStep: CGFloat = 640
    var slices: [CGImage] = []
    var sliceY: CGFloat = 0
    while sliceY < targetH {
      let sliceH = min(sliceStep, targetH - sliceY)
      let snapConfig = WKSnapshotConfiguration()
      snapConfig.rect = CGRect(x: 0, y: sliceY, width: targetW, height: sliceH)
      snapConfig.snapshotWidth = snapshotPointWidth
      snapConfig.afterScreenUpdates = true

      let sliceImage: UIImage = try await withCheckedThrowingContinuation { (snapCont: CheckedContinuation<UIImage, Error>) in
        webView.takeSnapshot(with: snapConfig) { image, error in
          if let image {
            snapCont.resume(returning: image)
          } else {
            snapCont.resume(throwing: error ?? NSError(
              domain: "NSSvgSingleLoadJob",
              code: -11,
              userInfo: [NSLocalizedDescriptionKey: "SVG 截图生成失败"]
            ))
          }
        }
      }
      guard let cgSlice = sliceImage.cgImage else {
        throw NSError(
          domain: "NSSvgSingleLoadJob",
          code: -11,
          userInfo: [NSLocalizedDescriptionKey: "SVG 分片位图为空"]
        )
      }
      if slices.isEmpty && targetH <= sliceStep {
        return sliceImage
      }
      slices.append(cgSlice)
      sliceY += sliceStep
    }

    guard let firstSlice = slices.first else {
      throw NSError(
        domain: "NSSvgSingleLoadJob",
        code: -11,
        userInfo: [NSLocalizedDescriptionKey: "SVG 截图生成失败"]
      )
    }
    let rawPixelW = Double(firstSlice.width)
    let rawPixelH = slices.reduce(0.0) { $0 + Double($1.height) }
    let mergeScale = min(
      1.0,
      sqrt(16_000_000.0 / max(rawPixelW * rawPixelH, 1.0)),
      16_384.0 / max(rawPixelW, rawPixelH, 1.0)
    )
    let outW = max(1, Int(floor(rawPixelW * mergeScale)))
    let outH = max(1, Int(floor(rawPixelH * mergeScale)))
    guard let context = CGContext(
      data: nil,
      width: outW,
      height: outH,
      bitsPerComponent: 8,
      bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
      throw NSError(
        domain: "NSSvgSingleLoadJob",
        code: -12,
        userInfo: [NSLocalizedDescriptionKey: "SVG 拼接画布创建失败"]
      )
    }
    var accSourceY: Double = 0
    for slice in slices {
      let top = Int((accSourceY / rawPixelH * Double(outH)).rounded())
      accSourceY += Double(slice.height)
      let bottom = Int((accSourceY / rawPixelH * Double(outH)).rounded())
      context.draw(
        slice,
        in: CGRect(x: 0, y: outH - bottom, width: outW, height: max(1, bottom - top))
      )
    }
    guard let mergedCG = context.makeImage() else {
      throw NSError(
        domain: "NSSvgSingleLoadJob",
        code: -12,
        userInfo: [NSLocalizedDescriptionKey: "SVG 拼接输出失败"]
      )
    }
    return UIImage(cgImage: mergedCG, scale: CGFloat(screenScale), orientation: .up)
  }

  private func finish(with result: Result<Void, Error>) {
    guard !settled else { return }
    settled = true
    let cont = continuation
    continuation = nil
    switch result {
    case .success:
      cont?.resume(returning: ())
    case .failure(let err):
      cont?.resume(throwing: err)
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    finish(with: .success(()))
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    finish(with: .failure(error))
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    finish(with: .failure(error))
  }
}

// MARK: - Native WebKit Avatar Format Sniffer & `256x256` RGBA PNG Rasterizer
// NodeSeek preset avatars (`/avatar/{uid}.png`) return `image/svg+xml` SVGs using `<mask>` / `<filter>` / `<clipPath>`.
// Apple's private `CoreSVG` (`SDImageSVGCoder`) decodes them without throwing an error, yet drops `<mask>` clipping and leaves
// an unclipped color block at `(0, 0)` (top-left). Sniffing & rasterizing SVGs through WebKit before `expo-image` mounts
// renders preset avatars identically to Safari while passing real PNG/JPEG/WebP/GIF bitmaps straight through.

@MainActor
private final class NSAvatarSvgResolver: NSObject {
  static let shared = NSAvatarSvgResolver()

  private var inflight: [String: Task<[String: String], Error>] = [:]

  private static func cacheDir() throws -> URL {
    let base = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    let dir = base.appendingPathComponent("nodedock-avatar-cache", isDirectory: true)
    if !FileManager.default.fileExists(atPath: dir.path) {
      try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    return dir
  }

  private static func fnv1aHex(_ input: String) -> String {
    var hash: UInt64 = 14695981039346656037
    for byte in input.utf8 {
      hash ^= UInt64(byte)
      hash &*= 1099511628211
    }
    return String(format: "%016llx", hash)
  }

  func clearCache() {
    guard let dir = try? Self.cacheDir() else { return }
    try? FileManager.default.removeItem(at: dir)
  }

  func resolve(
    urlString: String,
    cookieHeader: String?,
    userAgent: String
  ) async throws -> [String: String] {
    let key = urlString.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !key.isEmpty else {
      throw NSError(
        domain: "NSAvatarSvgResolver",
        code: -1,
        userInfo: [NSLocalizedDescriptionKey: "空的头像地址"]
      )
    }

    let dir = try Self.cacheDir()
    let hash = Self.fnv1aHex(key)
    let pngURL = dir.appendingPathComponent("avatar-\(hash).png")
    let bitmapMarkerURL = dir.appendingPathComponent("avatar-\(hash).bitmap")

    if let localOverrideURL = NSLaunchAccountAvatarStore.resolveActiveLocalUploadedAvatarURL(forAvatarUrlString: key) {
      return ["kind": "svg", "uri": localOverrideURL.absoluteString]
    }

    if FileManager.default.fileExists(atPath: pngURL.path),
       let attrs = try? FileManager.default.attributesOfItem(atPath: pngURL.path),
       let fileSize = attrs[.size] as? Int,
       fileSize > 64 {
      return ["kind": "svg", "uri": pngURL.absoluteString]
    }
    if FileManager.default.fileExists(atPath: bitmapMarkerURL.path) {
      return ["kind": "bitmap", "uri": key]
    }

    if let existing = inflight[key] {
      return try await existing.value
    }

    let cleanCookie = cookieHeader?.trimmingCharacters(in: .whitespacesAndNewlines)
    let task = Task<[String: String], Error> { @MainActor in
      defer { self.inflight.removeValue(forKey: key) }
      return try await Self.resolveInternal(
        urlString: key,
        pngURL: pngURL,
        bitmapMarkerURL: bitmapMarkerURL,
        cookieHeader: cleanCookie,
        userAgent: userAgent
      )
    }
    inflight[key] = task
    return try await task.value
  }

  private static func resolveInternal(
    urlString: String,
    pngURL: URL,
    bitmapMarkerURL: URL,
    cookieHeader: String?,
    userAgent: String
  ) async throws -> [String: String] {
    guard let remoteURL = URL(string: urlString) else {
      throw NSError(
        domain: "NSAvatarSvgResolver",
        code: -2,
        userInfo: [NSLocalizedDescriptionKey: "无效的头像地址"]
      )
    }

    let (rawData, resp) = try await Task.detached(priority: .userInitiated) { () throws -> (Data, URLResponse) in
      var req = URLRequest(url: remoteURL, timeoutInterval: 12)
      req.setValue("image/svg+xml,image/*,*/*;q=0.8", forHTTPHeaderField: "Accept")
      if !userAgent.isEmpty {
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
      }
      if let host = remoteURL.host?.lowercased(),
         host == "nodeseek.com" || host.hasSuffix(".nodeseek.com") {
        req.setValue("https://www.nodeseek.com/", forHTTPHeaderField: "Referer")
        if let cookie = cookieHeader, !cookie.isEmpty {
          req.setValue(cookie, forHTTPHeaderField: "Cookie")
        }
      }
      return try await URLSession.shared.data(for: req)
    }.value

    if let httpResp = resp as? HTTPURLResponse, !(200..<300).contains(httpResp.statusCode) {
      throw NSError(
        domain: "NSAvatarSvgResolver",
        code: httpResp.statusCode,
        userInfo: [NSLocalizedDescriptionKey: "头像请求失败 HTTP \(httpResp.statusCode)"]
      )
    }

    guard !rawData.isEmpty else {
      throw NSError(
        domain: "NSAvatarSvgResolver",
        code: -3,
        userInfo: [NSLocalizedDescriptionKey: "头像响应为空"]
      )
    }

    let contentTypeHeader = (resp as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Type") ?? ""
    let mimeLower = "\(resp.mimeType ?? "") \(contentTypeHeader)".lowercased()
    let headSlice = rawData.prefix(800)
    let headText = String(data: headSlice, encoding: .utf8) ?? String(decoding: headSlice, as: UTF8.self)
    let headLower = headText.lowercased()

    if mimeLower.contains("text/html")
      || headLower.contains("<!doctype html")
      || headLower.contains("<html")
      || headLower.contains("just a moment...") {
      throw NSError(
        domain: "NSAvatarSvgResolver",
        code: -4,
        userInfo: [NSLocalizedDescriptionKey: "头像请求命中 HTML 或安全质询"]
      )
    }

    let isSvg = mimeLower.contains("svg") || headLower.contains("<svg")
    if !isSvg {
      guard mimeLower.contains("image/") || UIImage(data: rawData) != nil else {
        throw NSError(
          domain: "NSAvatarSvgResolver",
          code: -5,
          userInfo: [NSLocalizedDescriptionKey: "未知的头像内容格式"]
        )
      }
      try? Data([0x31]).write(to: bitmapMarkerURL, options: .atomic)
      return ["kind": "bitmap", "uri": urlString]
    }

    let decodedSvg = String(data: rawData, encoding: .utf8) ?? String(decoding: rawData, as: UTF8.self)
    guard let svgRange = decodedSvg.range(of: "<svg", options: .caseInsensitive) else {
      throw NSError(
        domain: "NSAvatarSvgResolver",
        code: -6,
        userInfo: [NSLocalizedDescriptionKey: "SVG 头像根节点缺失"]
      )
    }

    let svgSlice = String(decodedSvg[svgRange.lowerBound...])
      .replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "\r", with: "")

    let pngData = try await NSAvatarWebCanvasRasterizer.shared.rasterize(
      svgText: svgSlice,
      side: 256,
      baseURL: remoteURL.deletingLastPathComponent(),
      userAgent: userAgent
    )
    try pngData.write(to: pngURL, options: .atomic)
    return ["kind": "svg", "uri": pngURL.absoluteString]
  }
}

@MainActor
private final class NSAvatarWebCanvasRasterizer: NSObject, WKNavigationDelegate {
  static let shared = NSAvatarWebCanvasRasterizer()

  private var webView: WKWebView?
  private var readyTask: Task<WKWebView, Error>?
  private var loadContinuation: CheckedContinuation<Void, Error>?
  private var loadSettled = false
  private var serialQueueTail: Task<Void, Never>?

  private func runSerialized<T>(_ operation: @MainActor @escaping () async throws -> T) async throws -> T {
    let previous = serialQueueTail
    var releaseQueue: (() -> Void)?
    let gate = Task<Void, Never> { @MainActor in
      await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
        releaseQueue = { cont.resume() }
      }
    }
    serialQueueTail = gate
    if let previous {
      await previous.value
    }
    defer {
      releaseQueue?()
    }
    return try await operation()
  }

  private func ensureWebView(userAgent: String) async throws -> WKWebView {
    if let readyTask {
      return try await readyTask.value
    }

    let task = Task<WKWebView, Error> { @MainActor in
      let config = WKWebViewConfiguration()
      config.websiteDataStore = .nonPersistent()
      let wv = WKWebView(frame: CGRect(x: 0, y: 0, width: 256, height: 256), configuration: config)
      wv.isOpaque = false
      wv.backgroundColor = .clear
      wv.scrollView.backgroundColor = .clear
      wv.scrollView.isScrollEnabled = false
      wv.isUserInteractionEnabled = false
      wv.accessibilityElementsHidden = true
      if !userAgent.isEmpty {
        wv.customUserAgent = userAgent
      }
      wv.navigationDelegate = self
      self.webView = wv
      self.loadSettled = false

      do {
        try await withCheckedThrowingContinuation { (cont: CheckedContinuation<Void, Error>) in
          self.loadContinuation = cont
          wv.loadHTMLString(
            "<!doctype html><html><head><meta charset=\"utf-8\"></head><body style=\"margin:0;background:transparent\"></body></html>",
            baseURL: nil
          )
          Task { @MainActor in
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            self.finishInitialLoad(with: .failure(NSError(
              domain: "NSAvatarWebCanvasRasterizer",
              code: -10,
              userInfo: [NSLocalizedDescriptionKey: "头像光栅器初始化超时"]
            )))
          }
        }
        return wv
      } catch {
        wv.navigationDelegate = nil
        self.webView = nil
        self.readyTask = nil
        throw error
      }
    }

    readyTask = task
    return try await task.value
  }

  func rasterize(
    svgText: String,
    side: Int,
    baseURL: URL?,
    userAgent: String
  ) async throws -> Data {
    if let fastPng = try? await rasterizeViaCanvas(svgText: svgText, side: side, userAgent: userAgent),
       fastPng.count > 64 {
      return fastPng
    }

    let html = """
    <!doctype html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        html, body { margin: 0; padding: 0; background: transparent; overflow: hidden; }
        #root { width: \(side)px; height: \(side)px; overflow: hidden; line-height: 0; }
        svg { width: 100% !important; height: 100% !important; display: block; }
      </style>
    </head>
    <body><div id="root">\(svgText)</div></body>
    </html>
    """
    let snapshot = try await NSSvgSingleLoadJob.run(
      html: html,
      baseURL: baseURL,
      userAgent: userAgent
    )
    guard let pngData = snapshot.pngData(), pngData.count > 64 else {
      throw NSError(
        domain: "NSAvatarWebCanvasRasterizer",
        code: -11,
        userInfo: [NSLocalizedDescriptionKey: "SVG 头像 PNG 编码失败"]
      )
    }
    return pngData
  }

  private func rasterizeViaCanvas(svgText: String, side: Int, userAgent: String) async throws -> Data? {
    return try await runSerialized { [self] in
      let wv = try await self.ensureWebView(userAgent: userAgent)
      let jsBody = """
      const parseAsSvg = (raw) => {
        const xmlDoc = new DOMParser().parseFromString(raw, 'image/svg+xml');
        if (!xmlDoc.querySelector('parsererror') && xmlDoc.documentElement && xmlDoc.documentElement.tagName.toLowerCase() === 'svg') {
          return xmlDoc.documentElement;
        }
        const htmlDoc = new DOMParser().parseFromString('<!doctype html><html><body>' + raw + '</body></html>', 'text/html');
        return htmlDoc.querySelector('svg');
      };
      const svgEl = parseAsSvg(svgText);
      if (!svgEl) return '';
      if (!svgEl.getAttribute('viewBox')) {
        const rawW = parseFloat(svgEl.getAttribute('width') || '');
        const rawH = parseFloat(svgEl.getAttribute('height') || '');
        if (Number.isFinite(rawW) && rawW > 0 && Number.isFinite(rawH) && rawH > 0) {
          svgEl.setAttribute('viewBox', `0 0 ${rawW} ${rawH}`);
        }
      }
      if (!svgEl.getAttribute('preserveAspectRatio')) {
        svgEl.setAttribute('preserveAspectRatio', 'xMidYMid meet');
      }
      svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      svgEl.setAttribute('width', String(side));
      svgEl.setAttribute('height', String(side));
      const serialized = new XMLSerializer().serializeToString(svgEl);
      const dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serialized);
      const img = new Image();
      img.decoding = 'sync';
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('svg-decode-timeout')), 4000);
        img.onload = () => { clearTimeout(timer); resolve(true); };
        img.onerror = (err) => { clearTimeout(timer); reject(err || new Error('svg-img-error')); };
        img.src = dataUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = side;
      canvas.height = side;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.clearRect(0, 0, side, side);
      const iw = img.naturalWidth > 0 ? img.naturalWidth : side;
      const ih = img.naturalHeight > 0 ? img.naturalHeight : side;
      const fitScale = Math.min(side / iw, side / ih);
      const dw = Math.round(iw * fitScale);
      const dh = Math.round(ih * fitScale);
      const dx = Math.round((side - dw) * 0.5);
      const dy = Math.round((side - dh) * 0.5);
      ctx.drawImage(img, dx, dy, dw, dh);
      return canvas.toDataURL('image/png');
      """

      guard let dataUrlString = try await wv.callAsyncJavaScript(
        jsBody,
        arguments: ["svgText": svgText, "side": side],
        in: nil,
        contentWorld: .page
      ) as? String else {
        return nil
      }

      let prefix = "data:image/png;base64,"
      guard dataUrlString.hasPrefix(prefix) else {
        return nil
      }
      let base64Part = String(dataUrlString.dropFirst(prefix.count))
      return Data(base64Encoded: base64Part, options: .ignoreUnknownCharacters)
    }
  }

  func rasterizeProportional(
    svgText: String,
    maxSide: Int,
    userAgent: String
  ) async throws -> (pngData: Data, width: Int, height: Int)? {
    return try await runSerialized { [self] in
      try await self.rasterizeProportionalImpl(svgText: svgText, maxSide: maxSide, userAgent: userAgent)
    }
  }

  private func rasterizeProportionalImpl(
    svgText: String,
    maxSide: Int,
    userAgent: String
  ) async throws -> (pngData: Data, width: Int, height: Int)? {
    let wv = try await ensureWebView(userAgent: userAgent)
    let jsBody = """
    const parseAsSvg = (raw) => {
      const xmlDoc = new DOMParser().parseFromString(raw, 'image/svg+xml');
      if (!xmlDoc.querySelector('parsererror') && xmlDoc.documentElement && xmlDoc.documentElement.tagName.toLowerCase() === 'svg') {
        return xmlDoc.documentElement;
      }
      const htmlDoc = new DOMParser().parseFromString('<!doctype html><html><body>' + raw + '</body></html>', 'text/html');
      return htmlDoc.querySelector('svg');
    };
    const svgEl = parseAsSvg(svgText);
    if (!svgEl) return null;

    // 烘焙所有 SMIL <animate> / <animateTransform> / <set> 到最终完成帧并移除动画节点，确保 new Image() 解码出完整静止画面
    const animNodes = Array.from(svgEl.querySelectorAll('animate, animateTransform, animateMotion, set'));
    for (const el of animNodes) {
      const rep = (el.getAttribute('repeatCount') || '').trim().toLowerCase();
      if (rep === 'indefinite') {
        el.remove();
        continue;
      }
      const tag = el.tagName.toLowerCase();
      const fillMode = (el.getAttribute('fill') || '').trim().toLowerCase();
      if (fillMode === 'freeze' || tag === 'set') {
        const parent = el.parentElement;
        if (parent) {
          let finalVal = null;
          const rawValues = el.getAttribute('values');
          if (rawValues !== null) {
            const parts = rawValues.split(';').map((s) => s.trim()).filter((s) => s.length > 0);
            if (parts.length > 0) finalVal = parts[parts.length - 1];
          } else if (el.hasAttribute('to')) {
            finalVal = (el.getAttribute('to') || '').trim();
          }
          if (finalVal !== null) {
            if (tag === 'animatetransform') {
              const tType = (el.getAttribute('type') || 'translate').trim();
              const formatted = tType + '(' + finalVal + ')';
              const additive = (el.getAttribute('additive') || '').trim().toLowerCase();
              const prev = parent.getAttribute('transform');
              if (additive === 'sum' && prev) {
                parent.setAttribute('transform', prev + ' ' + formatted);
              } else {
                parent.setAttribute('transform', formatted);
              }
            } else {
              const attrName = (el.getAttribute('attributeName') || '').trim();
              if (attrName) {
                parent.setAttribute(attrName, finalVal);
              }
            }
          }
        }
      }
      el.remove();
    }

    const rawWAttr = (svgEl.getAttribute('width') || '').trim();
    const rawHAttr = (svgEl.getAttribute('height') || '').trim();
    if (
      (rawWAttr && /[a-z%]/i.test(rawWAttr.replace(/px$/i, ''))) ||
      (rawHAttr && /[a-z%]/i.test(rawHAttr.replace(/px$/i, '')))
    ) {
      return null;
    }
    let natW = parseFloat(rawWAttr);
    let natH = parseFloat(rawHAttr);
    const vb = (svgEl.getAttribute('viewBox') || '').trim().split(/[\\s,]+/).map(Number);
    if ((!Number.isFinite(natW) || natW <= 0 || !Number.isFinite(natH) || natH <= 0) && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
      natW = vb[2];
      natH = vb[3];
    }
    if (!Number.isFinite(natW) || natW <= 0) natW = 560;
    if (!Number.isFinite(natH) || natH <= 0) natH = 400;
    if (!svgEl.getAttribute('viewBox')) {
      svgEl.setAttribute('viewBox', `0 0 ${natW} ${natH}`);
    }

    const scale = Math.min(2, maxSide / Math.max(natW, natH, 1));
    const outW = Math.max(16, Math.round(natW * scale));
    const outH = Math.max(16, Math.round(natH * scale));

    svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    svgEl.setAttribute('width', String(outW));
    svgEl.setAttribute('height', String(outH));

    const serialized = new XMLSerializer().serializeToString(svgEl);
    const dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(serialized);
    const img = new Image();
    img.decoding = 'sync';
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('svg-decode-timeout')), 5000);
      img.onload = () => { clearTimeout(timer); resolve(true); };
      img.onerror = (err) => { clearTimeout(timer); reject(err || new Error('svg-img-error')); };
      img.src = dataUrl;
    });

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, outW, outH);
    ctx.drawImage(img, 0, 0, outW, outH);

    // 抽样检查确保非全透明空画布
    const sample = ctx.getImageData(0, 0, Math.min(outW, 120), Math.min(outH, 120)).data;
    let visible = false;
    for (let i = 3; i < sample.length; i += 16) {
      if (sample[i] > 2) { visible = true; break; }
    }
    if (!visible) {
      const midSample = ctx.getImageData(Math.floor(outW * 0.25), Math.floor(outH * 0.25), Math.max(1, Math.min(80, Math.floor(outW * 0.5))), Math.max(1, Math.min(80, Math.floor(outH * 0.5)))).data;
      for (let i = 3; i < midSample.length; i += 16) {
        if (midSample[i] > 2) { visible = true; break; }
      }
    }
    if (!visible) return null;

    return { dataUrl: canvas.toDataURL('image/png'), width: outW, height: outH };
    """

    guard let dict = try await wv.callAsyncJavaScript(
      jsBody,
      arguments: ["svgText": svgText, "maxSide": maxSide],
      in: nil,
      contentWorld: .page
    ) as? [String: Any],
    let dataUrlString = dict["dataUrl"] as? String,
    let outW = dict["width"] as? Int,
    let outH = dict["height"] as? Int else {
      return nil
    }

    let prefix = "data:image/png;base64,"
    guard dataUrlString.hasPrefix(prefix),
          let pngData = Data(
            base64Encoded: String(dataUrlString.dropFirst(prefix.count)),
            options: .ignoreUnknownCharacters
          ) else {
      return nil
    }
    return (pngData: pngData, width: outW, height: outH)
  }

  private func finishInitialLoad(with result: Result<Void, Error>) {
    guard !loadSettled else { return }
    loadSettled = true
    let cont = loadContinuation
    loadContinuation = nil
    switch result {
    case .success:
      cont?.resume(returning: ())
    case .failure(let error):
      cont?.resume(throwing: error)
    }
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    finishInitialLoad(with: .success(()))
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    finishInitialLoad(with: .failure(error))
  }

  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    finishInitialLoad(with: .failure(error))
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    if self.webView === webView {
      self.webView = nil
      self.readyTask = nil
    }
  }
}

// MARK: - 1:1 tyrad/nodeseek Offline xterm.js 5.5.0 Colored ANSI Terminal Snapshot Renderer

private struct NSTerminalSnapshot: Codable, Sendable {
  struct Page: Codable, Sendable {
    let url: URL
    let width: Double
    let height: Double
  }
  let pages: [Page]
  let text: String
}

private actor NSTerminalSnapshotCache {
  static let shared = NSTerminalSnapshotCache()
  private let root: URL

  init() {
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    self.root = caches.appendingPathComponent("TerminalSnapshots-v1", isDirectory: true)
  }

  func load(key: String) -> NSTerminalSnapshot? {
    let directory = root.appendingPathComponent(key, isDirectory: true)
    guard let data = try? Data(contentsOf: directory.appendingPathComponent("manifest.json")),
          let snapshot = try? JSONDecoder().decode(NSTerminalSnapshot.self, from: data),
          !snapshot.pages.isEmpty else {
      return nil
    }
    let pages = snapshot.pages.map { page in
      NSTerminalSnapshot.Page(
        url: directory.appendingPathComponent(page.url.lastPathComponent),
        width: page.width,
        height: page.height
      )
    }
    guard pages.allSatisfy({ FileManager.default.fileExists(atPath: $0.url.path) }) else {
      return nil
    }
    return NSTerminalSnapshot(pages: pages, text: snapshot.text)
  }

  func save(image: UIImage, key: String, index: Int) throws -> NSTerminalSnapshot.Page {
    let directory = root.appendingPathComponent(key, isDirectory: true)
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    guard let data = image.pngData(), let cgImage = image.cgImage else {
      throw CocoaError(.fileWriteUnknown)
    }
    let url = directory.appendingPathComponent("\(index).png")
    try data.write(to: url, options: .atomic)
    return NSTerminalSnapshot.Page(
      url: url,
      width: Double(cgImage.width),
      height: Double(cgImage.height)
    )
  }

  func finish(_ snapshot: NSTerminalSnapshot, key: String) throws -> NSTerminalSnapshot {
    let directory = root.appendingPathComponent(key, isDirectory: true)
    let merged = try merge(snapshot.pages, in: directory)
    let result = NSTerminalSnapshot(pages: [merged], text: snapshot.text)
    if snapshot.pages.count > 1 {
      for page in snapshot.pages where page.url != merged.url {
        try? FileManager.default.removeItem(at: page.url)
      }
    }
    let manifestData = try JSONEncoder().encode(result)
    try manifestData.write(
      to: directory.appendingPathComponent("manifest.json"),
      options: .atomic
    )
    prune(excluding: directory)
    return result
  }

  private func merge(_ pages: [NSTerminalSnapshot.Page], in directory: URL) throws -> NSTerminalSnapshot.Page {
    guard let first = pages.first, first.width > 0,
          pages.allSatisfy({ $0.width == first.width && $0.height > 0 }) else {
      throw CocoaError(.fileReadCorruptFile)
    }
    if pages.count == 1 { return first }
    let sourceHeight = pages.reduce(0) { $0 + $1.height }
    let scale = min(
      1.0,
      sqrt(16_000_000.0 / (first.width * sourceHeight)),
      16_384.0 / max(first.width, sourceHeight)
    )
    let width = max(1, Int(floor(first.width * scale)))
    let height = max(1, Int(floor(sourceHeight * scale)))
    guard let context = CGContext(
      data: nil,
      width: width,
      height: height,
      bitsPerComponent: 8,
      bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceRGB(),
      bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else {
      throw CocoaError(.fileWriteUnknown)
    }
    var sourceY: Double = 0
    for page in pages {
      let top = Int((sourceY / sourceHeight * Double(height)).rounded())
      sourceY += page.height
      let bottom = Int((sourceY / sourceHeight * Double(height)).rounded())
      try autoreleasepool {
        guard let source = CGImageSourceCreateWithURL(page.url as CFURL, nil),
              let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else {
          throw CocoaError(.fileReadCorruptFile)
        }
        context.draw(
          image,
          in: CGRect(x: 0, y: height - bottom, width: width, height: bottom - top)
        )
      }
    }
    let url = directory.appendingPathComponent("report.png")
    guard let image = context.makeImage(),
          let destination = CGImageDestinationCreateWithURL(
            url as CFURL,
            UTType.png.identifier as CFString,
            1,
            nil
          ) else {
      throw CocoaError(.fileWriteUnknown)
    }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else {
      throw CocoaError(.fileWriteUnknown)
    }
    return NSTerminalSnapshot.Page(url: url, width: Double(width), height: Double(height))
  }

  private func prune(excluding current: URL) {
    let manager = FileManager.default
    let directories = (try? manager.contentsOfDirectory(
      at: root,
      includingPropertiesForKeys: [.contentModificationDateKey]
    )) ?? []
    let entries = directories.map { directory -> (URL, Int, Date) in
      let files = (try? manager.contentsOfDirectory(
        at: directory,
        includingPropertiesForKeys: [.fileSizeKey]
      )) ?? []
      let size = files.reduce(0) {
        $0 + ((try? $1.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
      }
      let date = (try? directory.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate)
        ?? .distantPast
      return (directory, size, date)
    }.sorted { $0.2 < $1.2 }
    var total = entries.reduce(0) { $0 + $1.1 }
    for entry in entries where total > 160 * 1024 * 1024 && entry.0 != current {
      try? manager.removeItem(at: entry.0)
      total -= entry.1
    }
  }
}

@MainActor
private final class NSTerminalSnapshotRenderer {
  static let shared = NSTerminalSnapshotRenderer()

  private var inflightTasks: [String: Task<NSTerminalSnapshot, Error>] = [:]
  private var tail: Task<Void, Never>?
  private static var cachedDocumentHTML: String?

  enum SnapshotError: LocalizedError {
    case tooLarge
    case unavailable
    case noWindow
    case timedOut
    case invalidOutput

    var errorDescription: String? {
      switch self {
      case .tooLarge: return "报告过长，请前往网页查看"
      case .unavailable: return "终端渲染资源不可用"
      case .noWindow: return "当前窗口未就绪"
      case .timedOut: return "终端图片生成超时，请重试"
      case .invalidOutput: return "报告渲染失败，请重试"
      }
    }
  }

  func render(ansi: String) async throws -> [String: Any] {
    guard ansi.utf8.count <= 512_000 else {
      throw SnapshotError.tooLarge
    }
    let key = SHA256.hash(
      data: Data(("xterm-5.5-cols100-font14-line1.25-palette1-scale2-tiles640-merged16mp-v2\n" + ansi).utf8)
    ).map { String(format: "%02x", $0) }.joined()

    if let hit = await NSTerminalSnapshotCache.shared.load(key: key),
       let first = hit.pages.first {
      return [
        "uri": first.url.absoluteString,
        "width": Int(round(first.width)),
        "height": Int(round(first.height)),
        "text": hit.text,
      ]
    }

    let task: Task<NSTerminalSnapshot, Error>
    if let existing = inflightTasks[key] {
      task = existing
    } else {
      let previous = tail
      let newTask = Task { @MainActor () throws -> NSTerminalSnapshot in
        if let cached = await NSTerminalSnapshotCache.shared.load(key: key) {
          return cached
        }
        await previous?.value
        return try await Self.renderSession(ansi: ansi, key: key)
      }
      inflightTasks[key] = newTask
      tail = Task { _ = try? await newTask.value }
      task = newTask
    }

    defer {
      inflightTasks.removeValue(forKey: key)
    }

    let snapshot = try await task.value
    guard let first = snapshot.pages.first else {
      throw SnapshotError.invalidOutput
    }
    return [
      "uri": first.url.absoluteString,
      "width": Int(round(first.width)),
      "height": Int(round(first.height)),
      "text": snapshot.text,
    ]
  }

  private static func activeHostWindow() -> UIWindow? {
    UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .flatMap { $0.windows }
      .first {
        !$0.isHidden
          && !($0 is ODToastPassthroughWindow)
          && !($0 is NSPrivacyShieldWindow)
          && !($0 is NSLaunchAuroraWindow)
      }
  }

  // Bundled offline xterm.js 5.5.0 (MIT License, see Resources/Terminal/xterm-LICENSE.txt) + nodeseek-terminal-render.js
  private static let compressedTerminalDocBase64: String = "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"

  private static func loadTerminalDocumentHTML() throws -> String {
    if let cached = cachedDocumentHTML {
      return cached
    }
    guard let compressed = Data(base64Encoded: compressedTerminalDocBase64),
          let decompressed = try? (compressed as NSData).decompressed(using: .zlib) as Data,
          let doc = String(data: decompressed, encoding: .utf8),
          !doc.isEmpty else {
      throw SnapshotError.unavailable
    }
    cachedDocumentHTML = doc
    return doc
  }

  private static func renderSession(ansi: String, key: String) async throws -> NSTerminalSnapshot {
    guard let window = activeHostWindow() else {
      throw SnapshotError.noWindow
    }
    let html = try loadTerminalDocumentHTML()

    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = .nonPersistent()
    let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 1000, height: 1200), configuration: configuration)
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.scrollView.contentInset = .zero
    web.scrollView.isScrollEnabled = false
    web.isUserInteractionEnabled = false
    web.accessibilityElementsHidden = true
    window.insertSubview(web, at: 0)
    defer {
      web.stopLoading()
      web.removeFromSuperview()
    }

    web.loadHTMLString(html, baseURL: nil)
    let deadline = Date().addingTimeInterval(18)
    while true {
      if Date() > deadline {
        throw SnapshotError.timedOut
      }
      if (try? await web.evaluateJavaScript("typeof window.renderTerminalReport === 'function'")) as? Bool == true {
        break
      }
      try await Task.sleep(nanoseconds: 40_000_000)
    }

    guard let result = try await web.callAsyncJavaScript(
      "return await window.renderTerminalReport(ansi);",
      arguments: ["ansi": ansi],
      in: nil,
      contentWorld: .page
    ) as? [String: Any],
    let widthNum = result["width"] as? NSNumber,
    let heightNum = result["height"] as? NSNumber,
    let text = result["text"] as? String else {
      throw SnapshotError.invalidOutput
    }

    let width = widthNum.doubleValue
    let height = heightNum.doubleValue
    guard width > 0, width <= 1400, height > 0, height <= 24000 else {
      throw SnapshotError.invalidOutput
    }

    web.frame.size = CGSize(width: width, height: height)
    _ = try? await web.callAsyncJavaScript(
      "await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return true;",
      arguments: [:],
      in: nil,
      contentWorld: .page
    )

    let screenScale = max(Double(window.screen.scale), 1.0)
    var pages: [NSTerminalSnapshot.Page] = []
    var y: Double = 0
    while y < height {
      let sliceH = min(640.0, height - y)
      let config = WKSnapshotConfiguration()
      config.rect = CGRect(x: 0, y: y, width: width, height: sliceH)
      config.snapshotWidth = NSNumber(value: width * 2.0 / screenScale)
      config.afterScreenUpdates = true

      let image: UIImage = try await withCheckedThrowingContinuation { cont in
        web.takeSnapshot(with: config) { img, err in
          if let img {
            cont.resume(returning: img)
          } else {
            cont.resume(throwing: err ?? SnapshotError.invalidOutput)
          }
        }
      }
      pages.append(try await NSTerminalSnapshotCache.shared.save(image: image, key: key, index: pages.count))
      y += 640.0
    }

    let rawSnapshot = NSTerminalSnapshot(pages: pages, text: text)
    return try await NSTerminalSnapshotCache.shared.finish(rawSnapshot, key: key)
  }
}

// MARK: - 1:1 Apple Account Aurora Particle Ring + Multi-Service Hopping Medallions Launch Overlay

private final class NSLaunchAuroraWindow: UIWindow {}

private actor NSLaunchAccountAvatarStore {
  static let shared = NSLaunchAccountAvatarStore()
  private static let fileAccessLock = NSLock()

  private static let usernameKey = "__ns2_launch_username"
  private static let uidKey = "__ns2_launch_uid"
  private static let avatarUrlKey = "__ns2_launch_avatar_url"
  private static let avatarCheckedAtKey = "__ns2_launch_avatar_checked_at"
  private static let avatarEtagKey = "__ns2_launch_avatar_etag"
  private static let localOverrideUntilKey = "__ns2_launch_avatar_local_until"
  private static let localOverrideUserKey = "__ns2_launch_avatar_local_user"
  /// NodeSeek `/avatar/{uid}.png` 受 Cloudflare 边缘缓存（忽略 `?v=` 查询串，缓存数小时）影响；
  /// 用户在 App 内刚上传新头像后，12 小时内优先保持刚上传的本地高清 PNG，不被 CDN 旧图覆盖。
  private static let localUploadProtectionDuration: TimeInterval = 24 * 3600
  /// 即使头像 URL 未变（NodeSeek 头像固定为 `/avatar/{uid}.png`），间隔超过 10 分钟的启动也会发一次条件更新检测网页端换头像
  private static let backgroundRevalidateInterval: TimeInterval = 10 * 60

  private static var uploadedAvatarsDirURL: URL {
    let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    return appSupport.appendingPathComponent("nodedock-uploaded-avatars", isDirectory: true)
  }

  private static var avatarFileURL: URL {
    let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    if !FileManager.default.fileExists(atPath: appSupport.path) {
      try? FileManager.default.createDirectory(at: appSupport, withIntermediateDirectories: true)
    }
    return appSupport.appendingPathComponent("ns2-launch-account-avatar.png")
  }

  private static var legacyCachesAvatarFileURL: URL {
    let caches = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first
      ?? FileManager.default.temporaryDirectory
    return caches.appendingPathComponent("ns2-launch-account-avatar.png")
  }

  nonisolated static func extractAvatarUid(from urlString: String) -> Int? {
    if let range = urlString.range(of: #"/avatar/(\d+)\.png"#, options: .regularExpression) {
      let sub = String(urlString[range])
      let digits = sub.filter(\.isNumber)
      if let uid = Int(digits), uid > 0 { return uid }
    }
    if let range = urlString.range(of: #"avatar-(\d+)-\d+\.png"#, options: .regularExpression) {
      let sub = String(urlString[range])
      let parts = sub.split(separator: "-")
      if parts.count >= 3, let uid = Int(parts[1]), uid > 0 { return uid }
    }
    return nil
  }

  /// 动态基于当前沙盒容器的 `Application Support/nodedock-uploaded-avatars/` 查找指定 `targetUid` 在保护期内的新上传头像。
  /// 严禁无 `uid` 扫描任意文件，避免多账号切换后启动屏或头像串用其他账号刚上传的图片。
  nonisolated static func resolveActiveLocalUploadedAvatarURL(
    forUid targetUid: Int,
    nowSec: TimeInterval = Date().timeIntervalSince1970
  ) -> URL? {
    guard targetUid > 0 else {
      return nil
    }
    fileAccessLock.lock()
    defer { fileAccessLock.unlock() }

    let dir = uploadedAvatarsDirURL
    guard let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) else {
      return nil
    }
    var bestURL: URL? = nil
    var bestStampMs: Int64 = 0

    for file in files {
      let name = file.lastPathComponent
      guard name.hasPrefix("avatar-"), name.hasSuffix(".png") else { continue }
      let stem = String(name.dropLast(4))
      let parts = stem.split(separator: "-")
      guard parts.count == 3,
            let fileUid = Int(parts[1]),
            let stampMs = Int64(parts[2]) else {
        continue
      }
      let ageSec = nowSec - (TimeInterval(stampMs) / 1000.0)
      if ageSec > localUploadProtectionDuration {
        try? FileManager.default.removeItem(at: file)
        continue
      }
      if fileUid != targetUid {
        continue
      }
      guard let attrs = try? FileManager.default.attributesOfItem(atPath: file.path),
            let fileSize = attrs[.size] as? Int else {
        continue
      }
      if fileSize <= 64 {
        if ageSec > 10 {
          try? FileManager.default.removeItem(at: file)
        }
        continue
      }
      if stampMs >= bestStampMs {
        bestStampMs = stampMs
        bestURL = file
      }
    }
    return bestURL
  }

  nonisolated static func dropLocalUploadedAvatars(forUid targetUid: Int) {
    guard targetUid > 0 else { return }
    fileAccessLock.lock()
    defer { fileAccessLock.unlock() }

    let dir = uploadedAvatarsDirURL
    if let files = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
      let prefix = "avatar-\(targetUid)-"
      for file in files where file.lastPathComponent.hasPrefix(prefix) {
        try? FileManager.default.removeItem(at: file)
      }
    }
    let storedUid = UserDefaults.standard.integer(forKey: uidKey)
    if storedUid == targetUid {
      UserDefaults.standard.removeObject(forKey: localOverrideUntilKey)
      UserDefaults.standard.removeObject(forKey: localOverrideUserKey)
      UserDefaults.standard.removeObject(forKey: avatarUrlKey)
      UserDefaults.standard.removeObject(forKey: avatarCheckedAtKey)
      UserDefaults.standard.removeObject(forKey: avatarEtagKey)
    }
  }

  nonisolated static func resolveActiveLocalUploadedAvatarURL(forAvatarUrlString urlString: String) -> URL? {
    guard let uid = extractAvatarUid(from: urlString), uid > 0 else { return nil }
    return resolveActiveLocalUploadedAvatarURL(forUid: uid)
  }

  nonisolated static func loadCachedSnapshot() -> (username: String?, avatar: UIImage?) {
    let rawName = UserDefaults.standard.string(forKey: usernameKey)?
      .trimmingCharacters(in: .whitespacesAndNewlines)
    let username = (rawName?.isEmpty == false) ? rawName : nil
    var image: UIImage? = nil
    if let username {
      let storedUid = UserDefaults.standard.integer(forKey: uidKey)
      let storedUrl = UserDefaults.standard.string(forKey: avatarUrlKey) ?? ""
      let activeUid = storedUid > 0 ? storedUid : (extractAvatarUid(from: storedUrl) ?? 0)
      let overrideUser = UserDefaults.standard.string(forKey: localOverrideUserKey) ?? ""
      let canUseLocalUpload = activeUid > 0 && (overrideUser.isEmpty || overrideUser == username.lowercased())

      if canUseLocalUpload,
         let activeOverride = resolveActiveLocalUploadedAvatarURL(forUid: activeUid),
         let data = try? Data(contentsOf: activeOverride),
         let img = UIImage(data: data) {
        image = img
        if !FileManager.default.fileExists(atPath: avatarFileURL.path) {
          try? data.write(to: avatarFileURL, options: .atomic)
        }
      } else if FileManager.default.fileExists(atPath: avatarFileURL.path),
                let data = try? Data(contentsOf: avatarFileURL) {
        image = UIImage(data: data)
      } else if FileManager.default.fileExists(atPath: legacyCachesAvatarFileURL.path),
                let data = try? Data(contentsOf: legacyCachesAvatarFileURL) {
        image = UIImage(data: data)
        try? data.write(to: avatarFileURL, options: .atomic)
      }
    }
    return (username, image)
  }

  func commitLocalUploadedAvatar(username: String, uid: Int, pngData: Data) async throws -> String {
    let cleanName = username.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let img = UIImage(data: pngData), img.size.width > 1 else {
      throw NSError(
        domain: "NSLaunchAccountAvatarStore",
        code: -1,
        userInfo: [NSLocalizedDescriptionKey: "新头像图像解码失败"]
      )
    }

    let stamp = Int64(Date().timeIntervalSince1970 * 1000)
    let dir = Self.uploadedAvatarsDirURL
    let persistedURL = dir.appendingPathComponent("avatar-\(uid)-\(stamp).png")
    try Self.fileAccessLock.withLock {
      if !FileManager.default.fileExists(atPath: dir.path) {
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
      }
      if let existingFiles = try? FileManager.default.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil) {
        let prefix = "avatar-\(uid)-"
        for file in existingFiles where file.lastPathComponent.hasPrefix(prefix) {
          try? FileManager.default.removeItem(at: file)
        }
      }
      try pngData.write(to: persistedURL, options: .atomic)
      try pngData.write(to: Self.avatarFileURL, options: .atomic)
    }

    let canonicalVersionedUrl = "https://www.nodeseek.com/avatar/\(uid).png?v=\(stamp)"
    let now = Date().timeIntervalSince1970
    if !cleanName.isEmpty {
      UserDefaults.standard.set(cleanName, forKey: Self.usernameKey)
      UserDefaults.standard.set(cleanName.lowercased(), forKey: Self.localOverrideUserKey)
    }
    UserDefaults.standard.set(uid, forKey: Self.uidKey)
    UserDefaults.standard.set(canonicalVersionedUrl, forKey: Self.avatarUrlKey)
    UserDefaults.standard.set(now, forKey: Self.avatarCheckedAtKey)
    UserDefaults.standard.set(now + Self.localUploadProtectionDuration, forKey: Self.localOverrideUntilKey)
    UserDefaults.standard.removeObject(forKey: Self.avatarEtagKey)

    await MainActor.run {
      NSAvatarSvgResolver.shared.clearCache()
      if !cleanName.isEmpty {
        NSLaunchAuroraWindowManager.shared.updateLiveAccount(
          username: cleanName,
          avatar: img
        )
      }
    }

    return persistedURL.absoluteString
  }

  func sync(username: String?, uid: Int? = nil, avatarUrlString: String?, userAgent: String, forceRefresh: Bool = false) async {
    let cleanName = username?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    guard !cleanName.isEmpty else {
      UserDefaults.standard.removeObject(forKey: Self.usernameKey)
      UserDefaults.standard.removeObject(forKey: Self.uidKey)
      UserDefaults.standard.removeObject(forKey: Self.avatarUrlKey)
      UserDefaults.standard.removeObject(forKey: Self.avatarCheckedAtKey)
      UserDefaults.standard.removeObject(forKey: Self.avatarEtagKey)
      UserDefaults.standard.removeObject(forKey: Self.localOverrideUntilKey)
      UserDefaults.standard.removeObject(forKey: Self.localOverrideUserKey)
      try? FileManager.default.removeItem(at: Self.avatarFileURL)
      try? FileManager.default.removeItem(at: Self.legacyCachesAvatarFileURL)
      await MainActor.run {
        NSLaunchAuroraWindowManager.shared.updateLiveAccount(username: nil, avatar: nil)
      }
      return
    }

    let cleanUrl = avatarUrlString?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let explicitUid = (uid ?? 0) > 0 ? uid! : 0
    let urlUid = Self.extractAvatarUid(from: cleanUrl) ?? 0
    let targetUid = explicitUid > 0 ? explicitUid : urlUid

    let prevName = UserDefaults.standard.string(forKey: Self.usernameKey)?
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let prevUid = UserDefaults.standard.integer(forKey: Self.uidKey)
    let isAccountSwitch =
      (!prevName.isEmpty && prevName.lowercased() != cleanName.lowercased()) ||
      (prevUid > 0 && targetUid > 0 && prevUid != targetUid)

    if isAccountSwitch {
      UserDefaults.standard.removeObject(forKey: Self.avatarUrlKey)
      UserDefaults.standard.removeObject(forKey: Self.avatarCheckedAtKey)
      UserDefaults.standard.removeObject(forKey: Self.avatarEtagKey)
      UserDefaults.standard.removeObject(forKey: Self.localOverrideUntilKey)
      UserDefaults.standard.removeObject(forKey: Self.localOverrideUserKey)
      try? FileManager.default.removeItem(at: Self.avatarFileURL)
      try? FileManager.default.removeItem(at: Self.legacyCachesAvatarFileURL)
    }

    UserDefaults.standard.set(cleanName, forKey: Self.usernameKey)
    if targetUid > 0 {
      UserDefaults.standard.set(targetUid, forKey: Self.uidKey)
    } else if isAccountSwitch {
      UserDefaults.standard.removeObject(forKey: Self.uidKey)
    }

    // 优先检查当前账号 `targetUid` 在沙盒容器 `Application Support/nodedock-uploaded-avatars/` 下是否有 24 小时内新上传的头像
    if targetUid > 0,
       let activeLocalURL = Self.resolveActiveLocalUploadedAvatarURL(forUid: targetUid),
       let localData = try? Data(contentsOf: activeLocalURL),
       let localImg = UIImage(data: localData),
       localImg.size.width > 1 {
      try? localData.write(to: Self.avatarFileURL, options: .atomic)
      await MainActor.run {
        NSLaunchAuroraWindowManager.shared.updateLiveAccount(
          username: cleanName,
          avatar: localImg
        )
      }
      return
    }

    let existing = isAccountSwitch ? (username: Optional(cleanName), avatar: nil) : Self.loadCachedSnapshot()
    await MainActor.run {
      NSLaunchAuroraWindowManager.shared.updateLiveAccount(
        username: cleanName,
        avatar: existing.avatar
      )
    }

    guard !cleanUrl.isEmpty else { return }

    guard let remoteURL = URL(string: cleanUrl), !remoteURL.isFileURL else { return }

    let prevUrl = UserDefaults.standard.string(forKey: Self.avatarUrlKey) ?? ""
    let lastCheckedAt = UserDefaults.standard.double(forKey: Self.avatarCheckedAtKey)
    let now = Date().timeIntervalSince1970
    let overrideUntil = UserDefaults.standard.double(forKey: Self.localOverrideUntilKey)
    let overrideUser = UserDefaults.standard.string(forKey: Self.localOverrideUserKey) ?? ""
    if existing.avatar != nil,
       overrideUntil > now,
       overrideUser == cleanName.lowercased() {
      // 保护期内保持用户在 App 内新上传的头像，防止被 NodeSeek Cloudflare CDN 尚未过期的旧图覆盖
      return
    }
    let isSameUrl = (prevUrl == cleanUrl)

    if !forceRefresh,
       isSameUrl,
       existing.avatar != nil,
       lastCheckedAt > 0,
       (now - lastCheckedAt) < Self.backgroundRevalidateInterval {
      return
    }

    do {
      var req = URLRequest(
        url: remoteURL,
        cachePolicy: .reloadIgnoringLocalCacheData,
        timeoutInterval: 12
      )
      req.setValue("image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8", forHTTPHeaderField: "Accept")
      if !userAgent.isEmpty {
        req.setValue(userAgent, forHTTPHeaderField: "User-Agent")
      }
      if let host = remoteURL.host?.lowercased(),
         host == "nodeseek.com" || host.hasSuffix(".nodeseek.com") {
        req.setValue("https://www.nodeseek.com/", forHTTPHeaderField: "Referer")
      }
      if !forceRefresh,
         isSameUrl,
         existing.avatar != nil,
         let prevEtag = UserDefaults.standard.string(forKey: Self.avatarEtagKey),
         !prevEtag.isEmpty {
        req.setValue(prevEtag, forHTTPHeaderField: "If-None-Match")
      }

      let (data, resp) = try await URLSession.shared.data(for: req)
      if let httpResp = resp as? HTTPURLResponse {
        if httpResp.statusCode == 304 {
          UserDefaults.standard.set(now, forKey: Self.avatarCheckedAtKey)
          return
        }
        guard (200..<300).contains(httpResp.statusCode), !data.isEmpty else {
          return
        }
      }

      var finalImage: UIImage? = nil
      let headStr = String(data: data.prefix(600), encoding: .utf8)?.lowercased() ?? ""
      if headStr.contains("<!doctype html") || headStr.contains("<html") {
        return
      }

      if !headStr.contains("<svg"), let img = UIImage(data: data), img.size.width > 1 {
        finalImage = img
        if let png = img.pngData() {
          try? png.write(to: Self.avatarFileURL, options: .atomic)
        }
      } else if headStr.contains("<svg") || cleanUrl.lowercased().hasSuffix(".svg") {
        if forceRefresh {
          await MainActor.run {
            NSAvatarSvgResolver.shared.clearCache()
          }
        }
        let resolved = try await NSAvatarSvgResolver.shared.resolve(
          urlString: cleanUrl,
          cookieHeader: nil,
          userAgent: userAgent
        )
        if let uriStr = resolved["uri"],
           let fileURL = URL(string: uriStr),
           fileURL.isFileURL,
           let pngData = try? Data(contentsOf: fileURL),
           let img = UIImage(data: pngData) {
          finalImage = img
          try? pngData.write(to: Self.avatarFileURL, options: .atomic)
        }
      }

      if let finalImage {
        UserDefaults.standard.set(cleanUrl, forKey: Self.avatarUrlKey)
        UserDefaults.standard.set(now, forKey: Self.avatarCheckedAtKey)
        if let etag = (resp as? HTTPURLResponse)?.value(forHTTPHeaderField: "ETag"), !etag.isEmpty {
          UserDefaults.standard.set(etag, forKey: Self.avatarEtagKey)
        } else {
          UserDefaults.standard.removeObject(forKey: Self.avatarEtagKey)
        }
        await MainActor.run {
          NSLaunchAuroraWindowManager.shared.updateLiveAccount(
            username: cleanName,
            avatar: finalImage
          )
        }
      }
    } catch {
      // 忽略头像预缓存网络错误，下次启动自动重试
    }
  }
}

@MainActor
private final class NSLaunchAuroraState: ObservableObject {
  private static let recentBrandsKey = "__ns2_launch_recent_brands_v2"

  @Published var isExiting: Bool = false
  @Published var username: String?
  @Published var avatarImage: UIImage?
  let selectedVPSBrands: [NSLaunchVPSBrandID]
  let startTime: TimeInterval = CACurrentMediaTime()

  init() {
    let cached = NSLaunchAccountAvatarStore.loadCachedSnapshot()
    self.username = cached.username
    self.avatarImage = cached.avatar

    let recentRaw = Set(
      (UserDefaults.standard.string(forKey: Self.recentBrandsKey) ?? "")
        .split(separator: ",")
        .map(String.init)
    )
    let allCases = NSLaunchVPSBrandID.allCases
    let freshVPS = allCases.filter { !$0.isAIBrand && !recentRaw.contains($0.rawValue) }.shuffled()
    let freshAI = allCases.filter { $0.isAIBrand && !recentRaw.contains($0.rawValue) }.shuffled()

    let vpsPool = freshVPS.count >= 2 ? freshVPS : allCases.filter { !$0.isAIBrand }.shuffled()
    let aiPool = freshAI.count >= 2 ? freshAI : allCases.filter { $0.isAIBrand }.shuffled()

    // 每次冷启动随机组合（2 家 VPS + 1 家 AI，或 1 家 VPS + 2 家 AI）并打乱顺序，且不与上一次启动展示过的 3 个重复
    let pickTwoAI = Bool.random()
    var picked: [NSLaunchVPSBrandID] = []
    if pickTwoAI {
      picked.append(contentsOf: vpsPool.prefix(1))
      picked.append(contentsOf: aiPool.prefix(2))
    } else {
      picked.append(contentsOf: vpsPool.prefix(2))
      picked.append(contentsOf: aiPool.prefix(1))
    }
    picked.shuffle()

    UserDefaults.standard.set(
      picked.map(\.rawValue).joined(separator: ","),
      forKey: Self.recentBrandsKey
    )
    self.selectedVPSBrands = picked
  }
}

@MainActor
final class NSLaunchAuroraWindowManager {
  static let shared = NSLaunchAuroraWindowManager()
  private static let launchEnabledKey = "__ns2_launch_animation_enabled"

  nonisolated static func isLaunchAnimationEnabled() -> Bool {
    if UserDefaults.standard.object(forKey: launchEnabledKey) == nil {
      return true
    }
    return UserDefaults.standard.bool(forKey: launchEnabledKey)
  }

  nonisolated static func setLaunchAnimationEnabled(_ enabled: Bool) {
    UserDefaults.standard.set(enabled, forKey: launchEnabledKey)
  }

  private var hasPresentedColdLaunch = false
  private var window: NSLaunchAuroraWindow?
  private var state: NSLaunchAuroraState?
  private var shownAt: TimeInterval = 0
  private var dismissRequested = false
  private var isDismissing = false
  private var retryCount = 0
  private var safetyWorkItem: DispatchWorkItem?

  /// 舒缓从容的 Apple 原生节奏：每次「粒子拨开 -> 弹性跳出 -> 从容停留 -> 缩回闭合呼吸」完整独立演绎
  private let minimumDisplayDuration: TimeInterval = 6.20
  /// 安全兜底上限：即使 JS 未主动通知，也绝不卡住首屏
  private let maximumSafetyDuration: TimeInterval = 7.00

  private init() {}

  func presentOnColdLaunchIfNeeded() {
    guard !hasPresentedColdLaunch else { return }
    hasPresentedColdLaunch = true
    guard Self.isLaunchAnimationEnabled() else { return }
    presentOverlay(autoDismissAfter: maximumSafetyDuration)
  }

  func dismissImmediately() {
    tearDownImmediate()
  }

  func replayForPreview() {
    tearDownImmediate()
    dismissRequested = false
    presentOverlay(autoDismissAfter: 6.65)
    DispatchQueue.main.asyncAfter(deadline: .now() + 6.20) { [weak self] in
      self?.requestDismissWhenReady()
    }
  }

  func updateLiveAccount(username: String?, avatar: UIImage?) {
    guard let state else { return }
    state.username = username
    if let avatar {
      state.avatarImage = avatar
    } else if username == nil {
      state.avatarImage = nil
    }
  }

  func requestDismissWhenReady() {
    dismissRequested = true
    guard window != nil, !isDismissing else { return }
    let elapsed = CACurrentMediaTime() - shownAt
    let remaining = max(0, minimumDisplayDuration - elapsed)
    if remaining <= 0.01 {
      animateOutAndTearDown()
    } else {
      DispatchQueue.main.asyncAfter(deadline: .now() + remaining) { [weak self] in
        self?.animateOutAndTearDown()
      }
    }
  }

  private func presentOverlay(autoDismissAfter safetySeconds: TimeInterval) {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    guard
      let scene = scenes.first(where: { $0.activationState == .foregroundActive })
        ?? scenes.first(where: { $0.activationState == .foregroundInactive })
        ?? scenes.first
    else {
      guard retryCount < 25 else { return }
      retryCount += 1
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) { [weak self] in
        self?.presentOverlay(autoDismissAfter: safetySeconds)
      }
      return
    }

    retryCount = 0
    isDismissing = false
    let newState = NSLaunchAuroraState()
    state = newState
    shownAt = newState.startTime

    let host = UIHostingController(rootView: NSLaunchAuroraView(state: newState))
    host.view.backgroundColor = UIColor(named: "SplashScreenBackground") ?? .systemBackground

    let overlay = NSLaunchAuroraWindow(windowScene: scene)
    overlay.windowLevel = .normal + 2
    overlay.backgroundColor = UIColor(named: "SplashScreenBackground") ?? .systemBackground
    if let appWindow = scene.windows.first(where: {
      !($0 is NSLaunchAuroraWindow)
        && !($0 is ODToastPassthroughWindow)
        && !($0 is NSPrivacyShieldWindow)
        && !$0.isHidden
    }) {
      overlay.overrideUserInterfaceStyle = appWindow.overrideUserInterfaceStyle
    }
    overlay.rootViewController = host
    overlay.isHidden = false
    window = overlay

    safetyWorkItem?.cancel()
    let safety = DispatchWorkItem { [weak self] in
      self?.animateOutAndTearDown()
    }
    safetyWorkItem = safety
    DispatchQueue.main.asyncAfter(deadline: .now() + safetySeconds, execute: safety)

    if dismissRequested {
      requestDismissWhenReady()
    }
  }

  private func animateOutAndTearDown() {
    guard window != nil, !isDismissing else { return }
    isDismissing = true
    safetyWorkItem?.cancel()
    safetyWorkItem = nil

    withAnimation(.easeOut(duration: 0.46)) {
      state?.isExiting = true
    }
    UIView.animate(
      withDuration: 0.46,
      delay: 0,
      options: [.curveEaseOut, .beginFromCurrentState]
    ) { [weak self] in
      self?.window?.alpha = 0
    } completion: { [weak self] _ in
      self?.tearDownImmediate()
    }
  }

  private func tearDownImmediate() {
    safetyWorkItem?.cancel()
    safetyWorkItem = nil
    window?.isHidden = true
    window?.rootViewController = nil
    window = nil
    state = nil
    isDismissing = false
  }
}

/// 纯白矢量 NodeSeek 社区信号标志 `(( ⚉ ))`
private struct NSLaunchSignalBadgeGlyph: View {
  var body: some View {
    Canvas { context, size in
      let cx = size.width * 0.5
      let cy = size.height * 0.5
      let rCore = size.width * 0.195

      let coreRect = CGRect(x: cx - rCore, y: cy - rCore, width: rCore * 2, height: rCore * 2)
      var coreLayer = context
      coreLayer.fill(Path(ellipseIn: coreRect), with: .color(.white))

      let eyeW = size.width * 0.044
      let eyeH = size.width * 0.115
      let eyeOffset = size.width * 0.055
      let leftEye = CGRect(x: cx - eyeOffset - eyeW * 0.5, y: cy - eyeH * 0.5, width: eyeW, height: eyeH)
      let rightEye = CGRect(x: cx + eyeOffset - eyeW * 0.5, y: cy - eyeH * 0.5, width: eyeW, height: eyeH)
      coreLayer.blendMode = .destinationOut
      coreLayer.fill(Path(roundedRect: leftEye, cornerRadius: eyeW * 0.5), with: .color(.black))
      coreLayer.fill(Path(roundedRect: rightEye, cornerRadius: eyeW * 0.5), with: .color(.black))

      let strokeStyle = StrokeStyle(lineWidth: size.width * 0.058, lineCap: .round)
      for (radiusFactor, alpha) in [(0.305, 0.95), (0.415, 0.72)] {
        let arcR = size.width * radiusFactor
        var rightArc = Path()
        rightArc.addArc(
          center: CGPoint(x: cx, y: cy),
          radius: arcR,
          startAngle: .degrees(-36),
          endAngle: .degrees(36),
          clockwise: false
        )
        context.stroke(rightArc, with: .color(.white.opacity(alpha)), style: strokeStyle)

        var leftArc = Path()
        leftArc.addArc(
          center: CGPoint(x: cx, y: cy),
          radius: arcR,
          startAngle: .degrees(144),
          endAngle: .degrees(216),
          clockwise: false
        )
        context.stroke(leftArc, with: .color(.white.opacity(alpha)), style: strokeStyle)
      }
    }
    .compositingGroup()
  }
}

// MARK: - W3C SVG Path -> Native CGPath / SwiftUI Vector Renderer

private enum NSSVGPathBuilder {
  static func cgPath(from d: String, transform: CGAffineTransform = .identity) -> CGPath {
    let path = CGMutablePath()
    var scanner = NSSVGTokenScanner(d)

    var current = CGPoint.zero
    var subpathStart = CGPoint.zero
    var lastCubicControl: CGPoint? = nil
    var lastQuadControl: CGPoint? = nil
    var currentCmd: Character = " "

    while true {
      scanner.skipSeparators()
      if scanner.isAtEnd { break }

      if let cmd = scanner.readCommandLetter() {
        currentCmd = cmd
      } else if currentCmd == " " {
        break
      }

      let isRel = currentCmd.isLowercase
      let upper = Character(currentCmd.uppercased())

      switch upper {
      case "M":
        guard let x = scanner.readNumber(), let y = scanner.readNumber() else { break }
        let pt = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
        path.move(to: pt, transform: transform)
        current = pt
        subpathStart = pt
        lastCubicControl = nil
        lastQuadControl = nil
        currentCmd = isRel ? "l" : "L"

      case "L":
        guard let x = scanner.readNumber(), let y = scanner.readNumber() else { break }
        let pt = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
        path.addLine(to: pt, transform: transform)
        current = pt
        lastCubicControl = nil
        lastQuadControl = nil

      case "H":
        guard let x = scanner.readNumber() else { break }
        let pt = CGPoint(x: isRel ? current.x + x : x, y: current.y)
        path.addLine(to: pt, transform: transform)
        current = pt
        lastCubicControl = nil
        lastQuadControl = nil

      case "V":
        guard let y = scanner.readNumber() else { break }
        let pt = CGPoint(x: current.x, y: isRel ? current.y + y : y)
        path.addLine(to: pt, transform: transform)
        current = pt
        lastCubicControl = nil
        lastQuadControl = nil

      case "C":
        guard
          let x1 = scanner.readNumber(), let y1 = scanner.readNumber(),
          let x2 = scanner.readNumber(), let y2 = scanner.readNumber(),
          let x = scanner.readNumber(), let y = scanner.readNumber()
        else { break }
        let c1 = isRel ? CGPoint(x: current.x + x1, y: current.y + y1) : CGPoint(x: x1, y: y1)
        let c2 = isRel ? CGPoint(x: current.x + x2, y: current.y + y2) : CGPoint(x: x2, y: y2)
        let pt = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
        path.addCurve(to: pt, control1: c1, control2: c2, transform: transform)
        lastCubicControl = c2
        lastQuadControl = nil
        current = pt

      case "S":
        guard
          let x2 = scanner.readNumber(), let y2 = scanner.readNumber(),
          let x = scanner.readNumber(), let y = scanner.readNumber()
        else { break }
        let c1: CGPoint
        if let prev = lastCubicControl {
          c1 = CGPoint(x: 2 * current.x - prev.x, y: 2 * current.y - prev.y)
        } else {
          c1 = current
        }
        let c2 = isRel ? CGPoint(x: current.x + x2, y: current.y + y2) : CGPoint(x: x2, y: y2)
        let pt = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
        path.addCurve(to: pt, control1: c1, control2: c2, transform: transform)
        lastCubicControl = c2
        lastQuadControl = nil
        current = pt

      case "Q":
        guard
          let x1 = scanner.readNumber(), let y1 = scanner.readNumber(),
          let x = scanner.readNumber(), let y = scanner.readNumber()
        else { break }
        let c1 = isRel ? CGPoint(x: current.x + x1, y: current.y + y1) : CGPoint(x: x1, y: y1)
        let pt = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
        path.addQuadCurve(to: pt, control: c1, transform: transform)
        lastQuadControl = c1
        lastCubicControl = nil
        current = pt

      case "T":
        guard let x = scanner.readNumber(), let y = scanner.readNumber() else { break }
        let c1: CGPoint
        if let prev = lastQuadControl {
          c1 = CGPoint(x: 2 * current.x - prev.x, y: 2 * current.y - prev.y)
        } else {
          c1 = current
        }
        let pt = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
        path.addQuadCurve(to: pt, control: c1, transform: transform)
        lastQuadControl = c1
        lastCubicControl = nil
        current = pt

      case "A":
        guard
          let rx = scanner.readNumber(),
          let ry = scanner.readNumber(),
          let phi = scanner.readNumber(),
          let largeArc = scanner.readFlag(),
          let sweep = scanner.readFlag(),
          let x = scanner.readNumber(),
          let y = scanner.readNumber()
        else { break }
        let pt = isRel ? CGPoint(x: current.x + x, y: current.y + y) : CGPoint(x: x, y: y)
        addSVGArc(
          to: path,
          from: current,
          end: pt,
          rx: abs(rx),
          ry: abs(ry),
          xAxisRotationDeg: phi,
          largeArc: largeArc,
          sweep: sweep,
          transform: transform
        )
        current = pt
        lastCubicControl = nil
        lastQuadControl = nil

      case "Z":
        path.closeSubpath()
        current = subpathStart
        lastCubicControl = nil
        lastQuadControl = nil
        currentCmd = " "

      default:
        currentCmd = " "
      }
    }
    return path
  }

  private static func addSVGArc(
    to path: CGMutablePath,
    from p1: CGPoint,
    end p2: CGPoint,
    rx rawRx: CGFloat,
    ry rawRy: CGFloat,
    xAxisRotationDeg: CGFloat,
    largeArc: Bool,
    sweep: Bool,
    transform: CGAffineTransform
  ) {
    if p1 == p2 { return }
    if rawRx == 0 || rawRy == 0 {
      path.addLine(to: p2, transform: transform)
      return
    }

    let phi = xAxisRotationDeg * .pi / 180.0
    let cosPhi = cos(phi)
    let sinPhi = sin(phi)

    let dx2 = (p1.x - p2.x) / 2.0
    let dy2 = (p1.y - p2.y) / 2.0
    let x1p = cosPhi * dx2 + sinPhi * dy2
    let y1p = -sinPhi * dx2 + cosPhi * dy2

    var rx = rawRx
    var ry = rawRy
    let lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry)
    if lambda > 1.0 {
      let s = sqrt(lambda)
      rx *= s
      ry *= s
    }

    let rx2 = rx * rx
    let ry2 = ry * ry
    let x1p2 = x1p * x1p
    let y1p2 = y1p * y1p

    let num = max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2)
    let den = rx2 * y1p2 + ry2 * x1p2
    let coefSign: CGFloat = (largeArc == sweep) ? -1.0 : 1.0
    let coef = coefSign * sqrt(den > 0 ? num / den : 0)

    let cxp = coef * (rx * y1p / ry)
    let cyp = coef * (-ry * x1p / rx)

    let cx = cosPhi * cxp - sinPhi * cyp + (p1.x + p2.x) / 2.0
    let cy = sinPhi * cxp + cosPhi * cyp + (p1.y + p2.y) / 2.0

    func vectorAngle(_ ux: CGFloat, _ uy: CGFloat, _ vx: CGFloat, _ vy: CGFloat) -> CGFloat {
      let dot = ux * vx + uy * vy
      let len = sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy))
      let clamped = max(-1.0, min(1.0, len > 0 ? dot / len : 1.0))
      let sign: CGFloat = (ux * vy - uy * vx) < 0 ? -1.0 : 1.0
      return sign * acos(clamped)
    }

    let ux = (x1p - cxp) / rx
    let uy = (y1p - cyp) / ry
    let vx = (-x1p - cxp) / rx
    let vy = (-y1p - cyp) / ry

    let theta1 = vectorAngle(1, 0, ux, uy)
    var dTheta = vectorAngle(ux, uy, vx, vy)
    if !sweep && dTheta > 0 {
      dTheta -= 2 * .pi
    } else if sweep && dTheta < 0 {
      dTheta += 2 * .pi
    }

    let segments = max(1, Int(ceil(abs(dTheta) / (.pi / 2.0))))
    let delta = dTheta / CGFloat(segments)
    let alpha = (4.0 / 3.0) * tan(delta / 4.0)

    var t = theta1
    for _ in 0..<segments {
      let t2 = t + delta
      let cos1 = cos(t), sin1 = sin(t)
      let cos2 = cos(t2), sin2 = sin(t2)

      let q1x = rx * (cos1 - alpha * sin1)
      let q1y = ry * (sin1 + alpha * cos1)
      let q2x = rx * (cos2 + alpha * sin2)
      let q2y = ry * (sin2 - alpha * cos2)
      let endX = rx * cos2
      let endY = ry * sin2

      let c1 = CGPoint(
        x: cx + cosPhi * q1x - sinPhi * q1y,
        y: cy + sinPhi * q1x + cosPhi * q1y
      )
      let c2 = CGPoint(
        x: cx + cosPhi * q2x - sinPhi * q2y,
        y: cy + sinPhi * q2x + cosPhi * q2y
      )
      let endPt = CGPoint(
        x: cx + cosPhi * endX - sinPhi * endY,
        y: cy + sinPhi * endX + cosPhi * endY
      )
      path.addCurve(to: endPt, control1: c1, control2: c2, transform: transform)
      t = t2
    }
  }
}

private struct NSSVGTokenScanner {
  private let chars: [Character]
  private var idx: Int = 0

  init(_ str: String) {
    self.chars = Array(str)
  }

  var isAtEnd: Bool { idx >= chars.count }

  mutating func skipSeparators() {
    while idx < chars.count {
      let c = chars[idx]
      if c == " " || c == "," || c == "\n" || c == "\t" || c == "\r" {
        idx += 1
      } else {
        break
      }
    }
  }

  mutating func readCommandLetter() -> Character? {
    skipSeparators()
    guard idx < chars.count else { return nil }
    let c = chars[idx]
    if c.isASCII && c.isLetter && c != "e" && c != "E" {
      idx += 1
      return c
    }
    return nil
  }

  mutating func readFlag() -> Bool? {
    skipSeparators()
    guard idx < chars.count else { return nil }
    let c = chars[idx]
    if c == "0" { idx += 1; return false }
    if c == "1" { idx += 1; return true }
    return nil
  }

  mutating func readNumber() -> CGFloat? {
    skipSeparators()
    guard idx < chars.count else { return nil }
    let start = idx
    var hasDot = false

    if chars[idx] == "+" || chars[idx] == "-" {
      idx += 1
    }
    var hasDigits = false
    while idx < chars.count {
      let c = chars[idx]
      if c.isASCII && c.isNumber {
        hasDigits = true
        idx += 1
      } else if c == "." && !hasDot {
        hasDot = true
        idx += 1
      } else {
        break
      }
    }
    guard hasDigits else {
      idx = start
      return nil
    }
    if idx < chars.count && (chars[idx] == "e" || chars[idx] == "E") {
      let expSave = idx
      idx += 1
      if idx < chars.count && (chars[idx] == "+" || chars[idx] == "-") {
        idx += 1
      }
      var expDigits = false
      while idx < chars.count && chars[idx].isASCII && chars[idx].isNumber {
        expDigits = true
        idx += 1
      }
      if !expDigits {
        idx = expSave
      }
    }
    let str = String(chars[start..<idx])
    return Double(str).map { CGFloat($0) }
  }
}

private enum NSLaunchVPSBrandID: String, CaseIterable {
  // 11 款热门 VPS / 云基础设施厂商
  case oracle
  case aws
  case alibabaCloud
  case digitalOcean
  case hetzner
  case googleCloud
  case azure
  case evoxt
  case dmit
  case rackNerd
  case bandwagon
  // 5 款头部热门 AI 大模型厂商
  case openAI
  case claude
  case gemini
  case deepSeek
  case grok

  var isAIBrand: Bool {
    switch self {
    case .openAI, .claude, .gemini, .deepSeek, .grok:
      return true
    default:
      return false
    }
  }
}

private struct NSLaunchPrecompiledSVGLayer {
  let path: Path
  let colorTop: Color
  let colorBottom: Color
  let startPoint: UnitPoint
  let endPoint: UnitPoint
  let eoFill: Bool
}

private struct NSLaunchPrecompiledVPSMedallion {
  let bgTop: Color
  let bgBottom: Color
  let rimColor: Color
  let shadowColor: Color
  let layers: [NSLaunchPrecompiledSVGLayer]
}

private struct NSLaunchRawSVGSpecLayer {
  let d: String
  let top: UInt32
  let bottom: UInt32
  let bottomAlpha: Double
  let p0: CGPoint
  let p1: CGPoint
  let eoFill: Bool

  init(
    d: String,
    top: UInt32,
    bottom: UInt32,
    bottomAlpha: Double = 1.0,
    p0: CGPoint = CGPoint(x: 0.5, y: 0.0),
    p1: CGPoint = CGPoint(x: 0.5, y: 1.0),
    eoFill: Bool = false
  ) {
    self.d = d
    self.top = top
    self.bottom = bottom
    self.bottomAlpha = bottomAlpha
    self.p0 = p0
    self.p1 = p1
    self.eoFill = eoFill
  }
}

private enum NSLaunchVPSMedallionCatalog {
  static let medallionSize: CGFloat = 66.0

  private static func srgb(_ hex: UInt32, alpha: Double = 1.0) -> Color {
    let r = Double((hex >> 16) & 0xFF) / 255.0
    let g = Double((hex >> 8) & 0xFF) / 255.0
    let b = Double(hex & 0xFF) / 255.0
    return Color(.sRGB, red: r, green: g, blue: b, opacity: alpha)
  }

  private static func buildRich(
    bgTop: UInt32,
    bgBottom: UInt32,
    rimHex: UInt32,
    rimAlpha: Double,
    shadowHex: UInt32,
    shadowAlpha: Double,
    viewBox: CGSize,
    logoScale: CGFloat,
    offset: CGPoint = .zero,
    layers rawLayers: [NSLaunchRawSVGSpecLayer]
  ) -> NSLaunchPrecompiledVPSMedallion {
    let targetMax = medallionSize * logoScale
    let scale = min(targetMax / viewBox.width, targetMax / viewBox.height)
    let drawW = viewBox.width * scale
    let drawH = viewBox.height * scale
    let ox = (medallionSize - drawW) * 0.5 + offset.x
    let oy = (medallionSize - drawH) * 0.5 + offset.y
    let transform = CGAffineTransform(translationX: ox, y: oy).scaledBy(x: scale, y: scale)

    let compiled = rawLayers.map { item in
      let u0 = UnitPoint(
        x: Double((ox + item.p0.x * drawW) / medallionSize),
        y: Double((oy + item.p0.y * drawH) / medallionSize)
      )
      let u1 = UnitPoint(
        x: Double((ox + item.p1.x * drawW) / medallionSize),
        y: Double((oy + item.p1.y * drawH) / medallionSize)
      )
      return NSLaunchPrecompiledSVGLayer(
        path: Path(NSSVGPathBuilder.cgPath(from: item.d, transform: transform)),
        colorTop: srgb(item.top),
        colorBottom: srgb(item.bottom, alpha: item.bottomAlpha),
        startPoint: u0,
        endPoint: u1,
        eoFill: item.eoFill
      )
    }

    return NSLaunchPrecompiledVPSMedallion(
      bgTop: srgb(bgTop),
      bgBottom: srgb(bgBottom),
      rimColor: srgb(rimHex, alpha: rimAlpha),
      shadowColor: srgb(shadowHex, alpha: shadowAlpha),
      layers: compiled
    )
  }

  private static func build(
    bgTop: UInt32,
    bgBottom: UInt32,
    rimHex: UInt32,
    rimAlpha: Double,
    shadowHex: UInt32,
    shadowAlpha: Double,
    viewBox: CGSize,
    logoScale: CGFloat,
    offset: CGPoint = .zero,
    rawLayers: [(d: String, top: UInt32, bottom: UInt32, eoFill: Bool)]
  ) -> NSLaunchPrecompiledVPSMedallion {
    buildRich(
      bgTop: bgTop,
      bgBottom: bgBottom,
      rimHex: rimHex,
      rimAlpha: rimAlpha,
      shadowHex: shadowHex,
      shadowAlpha: shadowAlpha,
      viewBox: viewBox,
      logoScale: logoScale,
      offset: offset,
      layers: rawLayers.map {
        NSLaunchRawSVGSpecLayer(d: $0.d, top: $0.top, bottom: $0.bottom, eoFill: $0.eoFill)
      }
    )
  }

  // 所有 SVG 矢量路径在首次访问时一次性预编译为原生 CGPath，120Hz 动画帧内零解析开销
  static let all: [NSLaunchVPSBrandID: NSLaunchPrecompiledVPSMedallion] = [
    // 1. Oracle Cloud（甲骨文红底经典 O 标）
    .oracle: build(
      bgTop: 0xF13B27,
      bgBottom: 0xC73422,
      rimHex: 0xFFFFFF,
      rimAlpha: 0.90,
      shadowHex: 0xC73422,
      shadowAlpha: 0.28,
      viewBox: CGSize(width: 24, height: 24),
      logoScale: 0.62,
      rawLayers: [
        (
          d: "M16.412 4.412h-8.82a7.588 7.588 0 0 0-.008 15.176h8.828a7.588 7.588 0 0 0 0-15.176zm-.193 12.502H7.786a4.915 4.915 0 0 1 0-9.828h8.433a4.914 4.914 0 1 1 0 9.828z",
          top: 0xFFFFFF,
          bottom: 0xFFFFFF,
          eoFill: true
        ),
      ]
    ),

    // 2. AWS（藏青底 + 官方纯白 aws + 橙色微笑箭头）
    .aws: build(
      bgTop: 0x2A384B,
      bgBottom: 0x18212D,
      rimHex: 0xFFFFFF,
      rimAlpha: 0.90,
      shadowHex: 0x111827,
      shadowAlpha: 0.28,
      viewBox: CGSize(width: 256, height: 153),
      logoScale: 0.60,
      offset: CGPoint(x: 0, y: 1.0),
      rawLayers: [
        (
          d: "M72.392053,55.4384106 C72.392053,58.5748344 72.7311258,61.1178808 73.3245033,62.9827815 C74.002649,64.8476821 74.8503311,66.8821192 76.0370861,69.0860927 C76.4609272,69.7642384 76.6304636,70.4423841 76.6304636,71.0357616 C76.6304636,71.8834437 76.1218543,72.7311258 75.0198675,73.5788079 L69.6794702,77.1390728 C68.9165563,77.6476821 68.1536424,77.9019868 67.4754967,77.9019868 C66.6278146,77.9019868 65.7801325,77.4781457 64.9324503,76.7152318 C63.7456954,75.4437086 62.7284768,74.0874172 61.8807947,72.7311258 C61.0331126,71.2900662 60.1854305,69.6794702 59.2529801,67.7298013 C52.6410596,75.5284768 44.3337748,79.4278146 34.3311258,79.4278146 C27.210596,79.4278146 21.5311258,77.3933775 17.3774834,73.3245033 C13.2238411,69.2556291 11.1046358,63.8304636 11.1046358,57.0490066 C11.1046358,49.8437086 13.6476821,43.994702 18.818543,39.586755 C23.989404,35.1788079 30.8556291,32.9748344 39.586755,32.9748344 C42.4688742,32.9748344 45.4357616,33.2291391 48.5721854,33.6529801 C51.7086093,34.0768212 54.9298013,34.7549669 58.3205298,35.5178808 L58.3205298,29.3298013 C58.3205298,22.8874172 56.9642384,18.394702 54.3364238,15.7668874 C51.6238411,13.1390728 47.0463576,11.8675497 40.5192053,11.8675497 C37.5523179,11.8675497 34.5006623,12.2066225 31.3642384,12.9695364 C28.2278146,13.7324503 25.1761589,14.6649007 22.2092715,15.8516556 C20.8529801,16.4450331 19.8357616,16.784106 19.2423841,16.9536424 C18.6490066,17.1231788 18.2251656,17.207947 17.8860927,17.207947 C16.6993377,17.207947 16.1059603,16.3602649 16.1059603,14.5801325 L16.1059603,10.4264901 C16.1059603,9.07019868 16.2754967,8.05298013 16.6993377,7.45960265 C17.1231788,6.86622517 17.8860927,6.27284768 19.0728477,5.6794702 C22.0397351,4.15364238 25.6,2.88211921 29.7536424,1.86490066 C33.9072848,0.762913907 38.3152318,0.254304636 42.9774834,0.254304636 C53.0649007,0.254304636 60.4397351,2.54304636 65.186755,7.1205298 C69.8490066,11.6980132 72.2225166,18.6490066 72.2225166,27.9735099 L72.2225166,55.4384106 L72.392053,55.4384106 Z M37.9761589,68.3231788 C40.7735099,68.3231788 43.6556291,67.8145695 46.7072848,66.797351 C49.7589404,65.7801325 52.4715232,63.9152318 54.7602649,61.3721854 C56.1165563,59.7615894 57.1337748,57.981457 57.6423841,55.9470199 C58.1509934,53.9125828 58.4900662,51.4543046 58.4900662,48.5721854 L58.4900662,45.0119205 C56.0317881,44.418543 53.4039735,43.9099338 50.6913907,43.5708609 C47.9788079,43.2317881 45.3509934,43.0622517 42.7231788,43.0622517 C37.0437086,43.0622517 32.8900662,44.1642384 30.0927152,46.4529801 C27.2953642,48.7417219 25.9390728,51.9629139 25.9390728,56.2013245 C25.9390728,60.1854305 26.9562914,63.1523179 29.0754967,65.186755 C31.1099338,67.3059603 34.0768212,68.3231788 37.9761589,68.3231788 Z M106.045033,77.4781457 C104.519205,77.4781457 103.501987,77.2238411 102.823841,76.6304636 C102.145695,76.1218543 101.552318,74.9350993 101.043709,73.3245033 L81.1231788,7.7986755 C80.6145695,6.10331126 80.3602649,5.0013245 80.3602649,4.40794702 C80.3602649,3.05165563 81.0384106,2.28874172 82.394702,2.28874172 L90.7019868,2.28874172 C92.3125828,2.28874172 93.4145695,2.54304636 94.007947,3.13642384 C94.6860927,3.64503311 95.194702,4.83178808 95.7033113,6.44238411 L109.944371,62.5589404 L123.168212,6.44238411 C123.592053,4.74701987 124.100662,3.64503311 124.778808,3.13642384 C125.456954,2.62781457 126.643709,2.28874172 128.169536,2.28874172 L134.950993,2.28874172 C136.561589,2.28874172 137.663576,2.54304636 138.341722,3.13642384 C139.019868,3.64503311 139.613245,4.83178808 139.952318,6.44238411 L153.345695,63.2370861 L168.010596,6.44238411 C168.519205,4.74701987 169.112583,3.64503311 169.70596,3.13642384 C170.384106,2.62781457 171.486093,2.28874172 173.011921,2.28874172 L180.895364,2.28874172 C182.251656,2.28874172 183.01457,2.96688742 183.01457,4.40794702 C183.01457,4.83178808 182.929801,5.25562914 182.845033,5.76423841 C182.760265,6.27284768 182.590728,6.95099338 182.251656,7.88344371 L161.822517,73.4092715 C161.313907,75.1046358 160.72053,76.2066225 160.042384,76.7152318 C159.364238,77.2238411 158.262252,77.5629139 156.821192,77.5629139 L149.531126,77.5629139 C147.92053,77.5629139 146.818543,77.3086093 146.140397,76.7152318 C145.462252,76.1218543 144.868874,75.0198675 144.529801,73.3245033 L131.390728,18.6490066 L118.336424,73.2397351 C117.912583,74.9350993 117.403974,76.0370861 116.725828,76.6304636 C116.047682,77.2238411 114.860927,77.4781457 113.335099,77.4781457 L106.045033,77.4781457 Z M214.972185,79.7668874 C210.564238,79.7668874 206.156291,79.2582781 201.917881,78.2410596 C197.67947,77.2238411 194.37351,76.1218543 192.169536,74.8503311 C190.813245,74.0874172 189.880795,73.2397351 189.541722,72.4768212 C189.202649,71.7139073 189.033113,70.8662252 189.033113,70.1033113 L189.033113,65.7801325 C189.033113,64 189.711258,63.1523179 190.982781,63.1523179 C191.491391,63.1523179 192,63.2370861 192.508609,63.4066225 C193.017219,63.5761589 193.780132,63.9152318 194.627815,64.2543046 C197.509934,65.5258278 200.646358,66.5430464 203.952318,67.2211921 C207.343046,67.8993377 210.649007,68.2384106 214.039735,68.2384106 C219.380132,68.2384106 223.533775,67.3059603 226.415894,65.4410596 C229.298013,63.5761589 230.823841,60.8635762 230.823841,57.3880795 C230.823841,55.0145695 230.060927,53.0649007 228.535099,51.4543046 C227.009272,49.8437086 224.127152,48.402649 219.97351,47.0463576 L207.682119,43.2317881 C201.49404,41.2821192 196.916556,38.4 194.119205,34.5854305 C191.321854,30.8556291 189.880795,26.7019868 189.880795,22.2940397 C189.880795,18.7337748 190.643709,15.597351 192.169536,12.8847682 C193.695364,10.1721854 195.729801,7.7986755 198.272848,5.93377483 C200.815894,3.98410596 203.698013,2.54304636 207.088742,1.52582781 C210.47947,0.508609272 214.039735,0.0847682119 217.769536,0.0847682119 C219.634437,0.0847682119 221.584106,0.169536424 223.449007,0.42384106 C225.398675,0.678145695 227.178808,1.01721854 228.95894,1.35629139 C230.654305,1.78013245 232.264901,2.20397351 233.790728,2.71258278 C235.316556,3.22119205 236.503311,3.72980132 237.350993,4.2384106 C238.537748,4.91655629 239.38543,5.59470199 239.89404,6.35761589 C240.402649,7.03576159 240.656954,7.96821192 240.656954,9.15496689 L240.656954,13.1390728 C240.656954,14.9192053 239.978808,15.8516556 238.707285,15.8516556 C238.029139,15.8516556 236.927152,15.5125828 235.486093,14.8344371 C230.654305,12.6304636 225.229139,11.5284768 219.210596,11.5284768 C214.378808,11.5284768 210.564238,12.2913907 207.936424,13.9019868 C205.308609,15.5125828 203.952318,17.9708609 203.952318,21.4463576 C203.952318,23.8198675 204.8,25.8543046 206.495364,27.4649007 C208.190728,29.0754967 211.327152,30.6860927 215.819868,32.1271523 L227.856954,35.9417219 C233.960265,37.8913907 238.368212,40.6039735 240.996026,44.0794702 C243.623841,47.5549669 244.895364,51.5390728 244.895364,55.9470199 C244.895364,59.592053 244.13245,62.8980132 242.691391,65.7801325 C241.165563,68.6622517 239.131126,71.205298 236.503311,73.2397351 C233.875497,75.3589404 230.739073,76.8847682 227.09404,77.986755 C223.27947,79.1735099 219.295364,79.7668874 214.972185,79.7668874 Z",
          top: 0xFFFFFF,
          bottom: 0xFFFFFF,
          eoFill: false
        ),
        (
          d: "M230.993377,120.964238 C203.104636,141.562914 162.58543,152.498013 127.745695,152.498013 C78.9192053,152.498013 34.9245033,134.442384 1.69536424,104.434437 C-0.932450331,102.060927 1.4410596,98.8397351 4.57748344,100.704636 C40.5192053,121.557616 84.8529801,134.188079 130.712583,134.188079 C161.65298,134.188079 195.645033,127.745695 226.924503,114.521854 C231.586755,112.402649 235.570861,117.57351 230.993377,120.964238 Z M242.606623,107.740397 C239.046358,103.162914 219.04106,105.536424 209.970861,106.638411 C207.258278,106.977483 206.834437,104.603974 209.292715,102.823841 C225.229139,91.6344371 251.422517,94.8556291 254.474172,98.5854305 C257.525828,102.4 253.62649,128.593377 238.707285,141.139073 C236.418543,143.088742 234.21457,142.071523 235.231788,139.528477 C238.622517,131.136424 246.166887,112.233113 242.606623,107.740397 Z",
          top: 0xFF9900,
          bottom: 0xFF9900,
          eoFill: false
        ),
      ]
    ),

    // 3. DigitalOcean（海洋蓝底 + 官方像素缺口环）
    .digitalOcean: build(
      bgTop: 0x1D8BFF,
      bgBottom: 0x0066EE,
      rimHex: 0xFFFFFF,
      rimAlpha: 0.90,
      shadowHex: 0x0066EE,
      shadowAlpha: 0.28,
      viewBox: CGSize(width: 24, height: 24),
      logoScale: 0.56,
      rawLayers: [
        (
          d: "M12.04 0C5.408-.02.005 5.37.005 11.992h4.638c0-4.923 4.882-8.731 10.064-6.855a6.95 6.95 0 014.147 4.148c1.889 5.177-1.924 10.055-6.84 10.064v-4.61H7.391v4.623h4.61V24c7.86 0 13.967-7.588 11.397-15.83-1.115-3.59-3.985-6.446-7.575-7.575A12.8 12.8 0 0012.039 0zM7.39 19.362H3.828v3.564H7.39zm-3.563 0v-2.978H.85v2.978z",
          top: 0xFFFFFF,
          bottom: 0xFFFFFF,
          eoFill: false
        ),
      ]
    ),

    // 4. Hetzner（赫兹纳红底 + 官方纯白 H 标）
    .hetzner: build(
      bgTop: 0xE31538,
      bgBottom: 0xBD0826,
      rimHex: 0xFFFFFF,
      rimAlpha: 0.90,
      shadowHex: 0xBD0826,
      shadowAlpha: 0.28,
      viewBox: CGSize(width: 24, height: 24),
      logoScale: 0.56,
      rawLayers: [
        (
          d: "M4.602 4.025h2.244c.509 0 .716.215.716.717v5.64h8.883v-5.64c0-.509.215-.717.717-.717h2.229c.5 0 .71.23.724.717v14.516c0 .509-.215.717-.717.717h-2.23c-.51 0-.717-.215-.717-.717v-5.735H7.562v5.735c0 .516-.215.717-.716.717H4.602c-.51 0-.717-.208-.717-.717V4.742c0-.509.207-.717.717-.717z",
          top: 0xFFFFFF,
          bottom: 0xFFFFFF,
          eoFill: false
        ),
      ]
    ),

    // 5. Google Cloud（玉白底 + 官方四色云环）
    .googleCloud: build(
      bgTop: 0xFFFFFF,
      bgBottom: 0xF3F6FB,
      rimHex: 0xE2E8F0,
      rimAlpha: 0.95,
      shadowHex: 0x0F172A,
      shadowAlpha: 0.16,
      viewBox: CGSize(width: 256, height: 206),
      logoScale: 0.58,
      rawLayers: [
        (
          d: "M170.2517,56.8186 L192.5047,34.5656 L193.9877,25.1956 C153.4367,-11.6774 88.9757,-7.4964 52.4207,33.9196 C42.2667,45.4226 34.7337,59.7636 30.7167,74.5726 L38.6867,73.4496 L83.1917,66.1106 L86.6277,62.5966 C106.4247,40.8546 139.8977,37.9296 162.7557,56.4286 L170.2517,56.8186 Z",
          top: 0xEA4335,
          bottom: 0xEA4335,
          eoFill: false
        ),
        (
          d: "M224.2048,73.9182 C219.0898,55.0822 208.5888,38.1492 193.9878,25.1962 L162.7558,56.4282 C175.9438,67.2042 183.4568,83.4382 183.1348,100.4652 L183.1348,106.0092 C198.4858,106.0092 210.9318,118.4542 210.9318,133.8052 C210.9318,149.1572 198.4858,161.2902 183.1348,161.2902 L127.4638,161.2902 L121.9978,167.2242 L121.9978,200.5642 L127.4638,205.7952 L183.1348,205.7952 C223.0648,206.1062 255.6868,174.3012 255.9978,134.3712 C256.1858,110.1682 244.2528,87.4782 224.2048,73.9182",
          top: 0x4285F4,
          bottom: 0x4285F4,
          eoFill: false
        ),
        (
          d: "M71.8704,205.7957 L127.4634,205.7957 L127.4634,161.2897 L71.8704,161.2897 C67.9094,161.2887 64.0734,160.4377 60.4714,158.7917 L52.5844,161.2117 L30.1754,183.4647 L28.2234,191.0387 C40.7904,200.5277 56.1234,205.8637 71.8704,205.7957",
          top: 0x34A853,
          bottom: 0x34A853,
          eoFill: false
        ),
        (
          d: "M71.8704,61.4255 C31.9394,61.6635 -0.2366,94.2275 0.0014,134.1575 C0.1344,156.4555 10.5484,177.4455 28.2234,191.0385 L60.4714,158.7915 C46.4804,152.4705 40.2634,136.0055 46.5844,122.0155 C52.9044,108.0255 69.3704,101.8085 83.3594,108.1285 C89.5244,110.9135 94.4614,115.8515 97.2464,122.0155 L129.4944,89.7685 C115.7734,71.8315 94.4534,61.3445 71.8704,61.4255",
          top: 0xFBBC05,
          bottom: 0xFBBC05,
          eoFill: false
        ),
      ]
    ),

    // 6. Microsoft Azure（冰白底 + 官方多面渐变蓝折纸 A 标）
    .azure: build(
      bgTop: 0xFFFFFF,
      bgBottom: 0xEEF5FC,
      rimHex: 0xE2E8F0,
      rimAlpha: 0.95,
      shadowHex: 0x0F172A,
      shadowAlpha: 0.16,
      viewBox: CGSize(width: 256, height: 242),
      logoScale: 0.54,
      offset: CGPoint(x: 0, y: -1.0),
      rawLayers: [
        (
          d: "M85.3432536,0.00290931225 L161.095926,0.00290931225 L82.4572158,233.000999 C80.7999506,237.910266 76.1963409,241.216897 71.0148908,241.216897 L12.0605874,241.216897 C8.17631708,241.216897 4.52963465,239.346777 2.26398956,236.191716 C-0.00165554136,233.036655 -0.608845705,228.983428 0.632808896,225.302959 L73.8980192,8.2188071 C75.5546242,3.30737742 80.1599649,0 85.3432536,0 L85.3432536,0.00290931225 Z",
          top: 0x114A8B,
          bottom: 0x0669BC,
          eoFill: false
        ),
        (
          d: "M195.422901,156.282432 L75.2973984,156.282432 C73.0119231,156.279908 70.9577304,157.676287 70.1192383,159.802395 C69.2807461,161.928503 69.8287946,164.351151 71.5007459,165.909349 L148.690618,237.955558 C150.937998,240.051977 153.897138,241.216897 156.970521,241.216897 L224.990241,241.216897 L195.422901,156.282432 Z",
          top: 0x0078D4,
          bottom: 0x0078D4,
          eoFill: false
        ),
        (
          d: "M182.098251,8.20716985 C180.443985,3.30365177 175.845517,0.00290931225 170.670472,0.00290931225 L86.2451404,0.00290931225 C91.4198966,0.00290931225 96.0178956,3.30421162 97.6729189,8.20716985 L170.941039,225.30005 C172.18363,228.981191 171.576996,233.035501 169.311351,236.191716 C167.045705,239.34793 163.398467,241.219806 159.51326,241.219806 L243.941501,241.219806 C247.826196,241.219806 251.472566,239.346605 253.737531,236.190534 C256.002496,233.034464 256.608798,228.980705 255.366371,225.30005 L182.098251,8.20716985 Z",
          top: 0x3CCBF4,
          bottom: 0x2892DF,
          eoFill: false
        ),
      ]
    ),

    // 7. DMIT（暗夜极客底 + 标志性 >_DMIT 镂空终端矢量标）
    .dmit: build(
      bgTop: 0x162238,
      bgBottom: 0x0B1322,
      rimHex: 0xFFFFFF,
      rimAlpha: 0.90,
      shadowHex: 0x0B1322,
      shadowAlpha: 0.28,
      viewBox: CGSize(width: 240, height: 100),
      logoScale: 0.68,
      rawLayers: [
        (
          d: "M10 22 L21 22 L44 46 L21 70 L10 70 L32 46 Z M40 73 H74 V83 H40 Z",
          top: 0x38BDF8,
          bottom: 0x1D9BF0,
          eoFill: false
        ),
        (
          d: "M84 23 H96 V72 H84 Z M102 23 H110 C125 23 135 33 135 47.5 C135 62 125 72 110 72 H102 V61 H109 C118 61 123 55.5 123 47.5 C123 39.5 118 34 109 34 H102 Z M141 23 L163 44 L185 23 V38 L163 58 L141 38 Z M141 46 L153 57 V72 H141 Z M185 46 V72 H173 V57 Z M193 23 H205 V72 H193 Z M210 23 H236 V34 H210 Z M217 39 H229 V72 H217 Z",
          top: 0xFFFFFF,
          bottom: 0xE2E8F0,
          eoFill: false
        ),
      ]
    ),

    // 8. RackNerd（冰白底 + 官方双蓝服务器机架横条 + 深蓝极客墨镜）
    .rackNerd: build(
      bgTop: 0xFFFFFF,
      bgBottom: 0xF1F6FC,
      rimHex: 0xE2E8F0,
      rimAlpha: 0.95,
      shadowHex: 0x0F172A,
      shadowAlpha: 0.16,
      viewBox: CGSize(width: 256, height: 256),
      logoScale: 0.56,
      rawLayers: [
        (
          d: "M38 18 H218 A22 22 0 0 1 240 40 V48 A22 22 0 0 1 218 70 H38 A22 22 0 0 1 16 48 V40 A22 22 0 0 1 38 18 Z M38 186 H218 A22 22 0 0 1 240 208 V216 A22 22 0 0 1 218 238 H38 A22 22 0 0 1 16 216 V208 A22 22 0 0 1 38 186 Z",
          top: 0x0B84CE,
          bottom: 0x006EB5,
          eoFill: false
        ),
        (
          d: "M46 88 H82 A28 28 0 0 1 110 116 V140 A28 28 0 0 1 82 168 H46 A30 30 0 0 1 16 138 V118 A30 30 0 0 1 46 88 Z M174 88 H210 A30 30 0 0 1 240 118 V138 A30 30 0 0 1 210 168 H174 A28 28 0 0 1 146 140 V116 A28 28 0 0 1 174 88 Z M104 115 Q128 92 152 115 L152 135 Q128 109 104 135 Z",
          top: 0x031D56,
          bottom: 0x01123B,
          eoFill: false
        ),
      ]
    ),

    // 9. BandwagonHost / 搬瓦工（深灰蓝底 + 经典琥珀金 BW + 银灰 H + 蓝地球网格冠）
    .bandwagon: build(
      bgTop: 0x1E293B,
      bgBottom: 0x0F172A,
      rimHex: 0xFFFFFF,
      rimAlpha: 0.90,
      shadowHex: 0x0F172A,
      shadowAlpha: 0.28,
      viewBox: CGSize(width: 240, height: 160),
      logoScale: 0.66,
      rawLayers: [
        (
          d: "M76 46 A48 44 0 0 1 164 46 L156 49 A40 36 0 0 0 84 49 Z M96 47 A26 36 0 0 1 144 47 L137 49 A19 28 0 0 0 103 49 Z M117 20 H123 V48 H117 Z M84 36 H156 V41 H84 Z",
          top: 0x60A5FA,
          bottom: 0x3B82F6,
          eoFill: false
        ),
        (
          d: "M16 60 H52 C66 60 75 67 75 78 C75 85 71 90 64 93 C73 96 78 102 78 111 C78 124 67 132 51 132 H16 Z M31 72 V88 H49 C56 88 60 85 60 80 C60 75 56 72 49 72 Z M31 99 V119 H50 C58 119 63 116 63 109 C63 103 58 99 50 99 Z M84 60 H99 L109 109 L120 60 H134 L145 109 L155 60 H170 L153 132 H138 L127 85 L116 132 H101 Z",
          top: 0xFFCA28,
          bottom: 0xEB8C00,
          eoFill: true
        ),
        (
          d: "M176 60 H191 V89 H213 V60 H228 V132 H213 V102 H191 V132 H176 Z",
          top: 0xF1F5F9,
          bottom: 0xCBD5E1,
          eoFill: false
        ),
      ]
    ),

    // 10. Evoxt（深靛蓝底 + 官网双蓝一白三层波浪 E 矢量标）
    .evoxt: build(
      bgTop: 0x2E3B66,
      bgBottom: 0x1E2747,
      rimHex: 0xFFFFFF,
      rimAlpha: 0.90,
      shadowHex: 0x1E2747,
      shadowAlpha: 0.28,
      viewBox: CGSize(width: 191.8, height: 137.1),
      logoScale: 0.56,
      rawLayers: [
        (
          d: "M191.7,8.3l.1,19.3a3.12,3.12,0,0,1-4.6,2.7,27.54,27.54,0,0,0-13.7-4c-8.2,0-11.6,2.4-17.1,6.4-6.9,5-15.4,11.1-31.5,11.1s-24.6-6.1-31.5-11.1c-5.6-4-8.9-6.4-17.1-6.4s-11.5,2.4-17.1,6.4c-6.9,5-15.4,11.1-31.5,11.1A46.42,46.42,0,0,1,4.8,38.3,9.1,9.1,0,0,1,0,30.2V12.5A4.61,4.61,0,0,1,7.2,8.7c1.2.8,2.3,1.6,3.4,2.4,5.6,4,8.9,6.4,17.1,6.4s11.6-2.4,17.1-6.4C51.7,6.1,60.2,0,76.3,0s24.6,6.2,31.5,11.1c5.6,4,8.9,6.4,17.1,6.4s11.6-2.4,17.1-6.4C148.9,6.1,157.4,0,173.5,0a49.82,49.82,0,0,1,13.8,2.1A6.59,6.59,0,0,1,191.7,8.3Z",
          top: 0x64B8FF,
          bottom: 0x4DA6FE,
          eoFill: false
        ),
        (
          d: "M191.7,101.6l.1,19.3a3.12,3.12,0,0,1-4.6,2.7,27.54,27.54,0,0,0-13.7-4c-8.2,0-11.6,2.4-17.1,6.4-6.9,5-15.4,11.1-31.5,11.1s-24.6-6.2-31.5-11.1c-5.6-4-8.9-6.4-17.1-6.4S64.7,122,59.2,126c-6.9,5-15.4,11.1-31.5,11.1a46.42,46.42,0,0,1-22.9-5.5A9.1,9.1,0,0,1,0,123.5V105.8A4.61,4.61,0,0,1,7.2,102c1.2.8,2.3,1.6,3.4,2.4,5.6,4,8.9,6.4,17.1,6.4s11.6-2.4,17.1-6.4c6.9-5,15.4-11.1,31.5-11.1s24.6,6.2,31.5,11.1c5.6,4,8.9,6.4,17.1,6.4s11.6-2.4,17.1-6.4c6.9-5,15.4-11.1,31.5-11.1a49.82,49.82,0,0,1,13.8,2.1A6.59,6.59,0,0,1,191.7,101.6Z",
          top: 0x64B8FF,
          bottom: 0x4DA6FE,
          eoFill: false
        ),
        (
          d: "M151.5,56.7a2.82,2.82,0,0,0-4.3-2.4c-1.9,1.2-3.6,2.5-5.2,3.6-5.6,4-8.9,6.4-17.1,6.4s-11.6-2.4-17.1-6.4c-6.9-5-15.4-11.1-31.5-11.1S51.7,53,44.8,57.9c-5.6,4-8.9,6.4-17.1,6.4s-11.6-2.4-17.1-6.4c-1-.8-2.1-1.5-3.2-2.3A4.75,4.75,0,0,0,0,59.5V77a9.3,9.3,0,0,0,4.8,8.1c5.6,3.1,12.8,5.5,22.9,5.5,16.1,0,24.6-6.2,31.5-11.1,5.6-4,8.9-6.4,17.1-6.4s11.6,2.4,17.1,6.4c6.9,5,15.4,11.1,31.5,11.1,9.4,0,16.2-2.1,21.6-4.9a9.25,9.25,0,0,0,5-8.2Z",
          top: 0xFFFFFF,
          bottom: 0xF1F5F9,
          eoFill: false
        ),
      ]
    ),

    // 11. 阿里云 Alibaba Cloud（暖瓷白底 + 官方阿里橙 [ - ] 云括号矢量标）
    .alibabaCloud: build(
      bgTop: 0xFFFFFF,
      bgBottom: 0xFFF7F2,
      rimHex: 0xE2E8F0,
      rimAlpha: 0.95,
      shadowHex: 0x0F172A,
      shadowAlpha: 0.16,
      viewBox: CGSize(width: 24, height: 24),
      logoScale: 0.62,
      rawLayers: [
        (
          d: "M14.752 4.64h5.274C22.242 4.64 24 6.475 24 8.691V15.8a3.947 3.947 0 01-3.974 3.975h-5.274l1.299-1.835 3.822-1.222c.688-.23 1.146-.918 1.146-1.605v-5.81c0-.687-.458-1.375-1.146-1.605L16.05 6.475l-1.3-1.835zM2.98 15.111c0 .688.46 1.376 1.147 1.606l3.822 1.146 1.3 1.835H3.974A3.947 3.947 0 010 15.723V8.69c0-2.216 1.758-4.05 3.975-4.05h5.273L7.95 6.474 4.127 7.697c-.688.23-1.146.918-1.146 1.606v5.808zM16.051 11.213H8.025v1.835h8.026v-1.835z",
          top: 0xFF6A00,
          bottom: 0xF05A00,
          eoFill: false
        ),
      ]
    ),

    // 12. OpenAI / ChatGPT（现代黑白极简：纯白底 + 纯黑六瓣交织绳结矢量标）
    .openAI: build(
      bgTop: 0xFFFFFF,
      bgBottom: 0xF4F5F7,
      rimHex: 0xE2E8F0,
      rimAlpha: 0.95,
      shadowHex: 0x0F172A,
      shadowAlpha: 0.16,
      viewBox: CGSize(width: 24, height: 24),
      logoScale: 0.60,
      rawLayers: [
        (
          d: "M9.205 8.658v-2.26c0-.19.072-.333.238-.428l4.543-2.616c.619-.357 1.356-.523 2.117-.523 2.854 0 4.662 2.212 4.662 4.566 0 .167 0 .357-.024.547l-4.71-2.759a.797.797 0 00-.856 0l-5.97 3.473zm10.609 8.8V12.06c0-.333-.143-.57-.429-.737l-5.97-3.473 1.95-1.118a.433.433 0 01.476 0l4.543 2.617c1.309.76 2.189 2.378 2.189 3.948 0 1.808-1.07 3.473-2.76 4.163zM7.802 12.703l-1.95-1.142c-.167-.095-.239-.238-.239-.428V5.899c0-2.545 1.95-4.472 4.591-4.472 1 0 1.927.333 2.712.928L8.23 5.067c-.285.166-.428.404-.428.737v6.898zM12 15.128l-2.795-1.57v-3.33L12 8.658l2.795 1.57v3.33L12 15.128zm1.796 7.23c-1 0-1.927-.332-2.712-.927l4.686-2.712c.285-.166.428-.404.428-.737v-6.898l1.974 1.142c.167.095.238.238.238.428v5.233c0 2.545-1.974 4.472-4.614 4.472zm-5.637-5.303l-4.544-2.617c-1.308-.761-2.188-2.378-2.188-3.948A4.482 4.482 0 014.21 6.327v5.423c0 .333.143.571.428.738l5.947 3.449-1.95 1.118a.432.432 0 01-.476 0zm-.262 3.9c-2.688 0-4.662-2.021-4.662-4.519 0-.19.024-.38.047-.57l4.686 2.71c.286.167.571.167.856 0l5.97-3.448v2.26c0 .19-.07.333-.237.428l-4.543 2.616c-.619.357-1.356.523-2.117.523zm5.899 2.83a5.947 5.947 0 005.827-4.756C22.287 18.339 24 15.84 24 13.296c0-1.665-.713-3.282-1.998-4.448.119-.5.19-.999.19-1.498 0-3.401-2.759-5.947-5.946-5.947-.642 0-1.26.095-1.88.31A5.962 5.962 0 0010.205 0a5.947 5.947 0 00-5.827 4.757C1.713 5.447 0 7.945 0 10.49c0 1.666.713 3.283 1.998 4.448-.119.5-.19 1-.19 1.499 0 3.401 2.759 5.946 5.946 5.946.642 0 1.26-.095 1.88-.309a5.96 5.96 0 004.162 1.713z",
          top: 0x0D0D0D,
          bottom: 0x000000,
          eoFill: true
        ),
      ]
    ),

    // 11. Claude / Anthropic（陶土暖橘底 + 官方纯白星芒矢量标）
    .claude: build(
      bgTop: 0xE2805F,
      bgBottom: 0xC96444,
      rimHex: 0xFFFFFF,
      rimAlpha: 0.90,
      shadowHex: 0xC96444,
      shadowAlpha: 0.28,
      viewBox: CGSize(width: 24, height: 24),
      logoScale: 0.60,
      rawLayers: [
        (
          d: "M4.709 15.955l4.72-2.647.08-.23-.08-.128H9.2l-.79-.048-2.698-.073-2.339-.097-2.266-.122-.571-.121L0 11.784l.055-.352.48-.321.686.06 1.52.103 2.278.158 1.652.097 2.449.255h.389l.055-.157-.134-.098-.103-.097-2.358-1.596-2.552-1.688-1.336-.972-.724-.491-.364-.462-.158-1.008.656-.722.881.06.225.061.893.686 1.908 1.476 2.491 1.833.365.304.145-.103.019-.073-.164-.274-1.355-2.446-1.446-2.49-.644-1.032-.17-.619a2.97 2.97 0 01-.104-.729L6.283.134 6.696 0l.996.134.42.364.62 1.414 1.002 2.229 1.555 3.03.456.898.243.832.091.255h.158V9.01l.128-1.706.237-2.095.23-2.695.08-.76.376-.91.747-.492.584.28.48.685-.067.444-.286 1.851-.559 2.903-.364 1.942h.212l.243-.242.985-1.306 1.652-2.064.73-.82.85-.904.547-.431h1.033l.76 1.129-.34 1.166-1.064 1.347-.881 1.142-1.264 1.7-.79 1.36.073.11.188-.02 2.856-.606 1.543-.28 1.841-.315.833.388.091.395-.328.807-1.969.486-2.309.462-3.439.813-.042.03.049.061 1.549.146.662.036h1.622l3.02.225.79.522.474.638-.079.485-1.215.62-1.64-.389-3.829-.91-1.312-.329h-.182v.11l1.093 1.068 2.006 1.81 2.509 2.33.127.578-.322.455-.34-.049-2.205-1.657-.851-.747-1.926-1.62h-.128v.17l.444.649 2.345 3.521.122 1.08-.17.353-.608.213-.668-.122-1.374-1.925-1.415-2.167-1.143-1.943-.14.08-.674 7.254-.316.37-.729.28-.607-.461-.322-.747.322-1.476.389-1.924.315-1.53.286-1.9.17-.632-.012-.042-.14.018-1.434 1.967-2.18 2.945-1.726 1.845-.414.164-.717-.37.067-.662.401-.589 2.388-3.036 1.44-1.882.93-1.086-.006-.158h-.055L4.132 18.56l-1.13.146-.487-.456.061-.746.231-.243 1.908-1.312-.006.006z",
          top: 0xFFFFFF,
          bottom: 0xFFF6F2,
          eoFill: false
        ),
      ]
    ),

    // 12. Google Gemini（瓷白玉底 + 官方四色渐变四角星芒）
    .gemini: {
      let d = "M20.616 10.835a14.147 14.147 0 01-4.45-3.001 14.111 14.111 0 01-3.678-6.452.503.503 0 00-.975 0 14.134 14.134 0 01-3.679 6.452 14.155 14.155 0 01-4.45 3.001c-.65.28-1.318.505-2.002.678a.502.502 0 000 .975c.684.172 1.35.397 2.002.677a14.147 14.147 0 014.45 3.001 14.112 14.112 0 013.679 6.453.502.502 0 00.975 0c.172-.685.397-1.351.677-2.003a14.145 14.145 0 013.001-4.45 14.113 14.113 0 016.453-3.678.503.503 0 000-.975 13.245 13.245 0 01-2.003-.678z"
      return buildRich(
        bgTop: 0xFFFFFF,
        bgBottom: 0xF3F6FB,
        rimHex: 0xE2E8F0,
        rimAlpha: 0.95,
        shadowHex: 0x0F172A,
        shadowAlpha: 0.16,
        viewBox: CGSize(width: 24, height: 24),
        logoScale: 0.62,
        layers: [
          NSLaunchRawSVGSpecLayer(d: d, top: 0x3186FF, bottom: 0x3186FF),
          NSLaunchRawSVGSpecLayer(
            d: d,
            top: 0x08B962,
            bottom: 0x08B962,
            bottomAlpha: 0.0,
            p0: CGPoint(x: 7.0 / 24.0, y: 15.5 / 24.0),
            p1: CGPoint(x: 11.0 / 24.0, y: 12.0 / 24.0)
          ),
          NSLaunchRawSVGSpecLayer(
            d: d,
            top: 0xF94543,
            bottom: 0xF94543,
            bottomAlpha: 0.0,
            p0: CGPoint(x: 8.0 / 24.0, y: 5.5 / 24.0),
            p1: CGPoint(x: 11.5 / 24.0, y: 11.0 / 24.0)
          ),
          NSLaunchRawSVGSpecLayer(
            d: d,
            top: 0xFABC12,
            bottom: 0xFABC12,
            bottomAlpha: 0.0,
            p0: CGPoint(x: 3.5 / 24.0, y: 13.5 / 24.0),
            p1: CGPoint(x: 11.5 / 24.0, y: 12.0 / 24.0)
          ),
        ]
      )
    }(),

    // 13. DeepSeek 深度求索（冰白底 + 官方深海蓝鲸矢量标）
    .deepSeek: build(
      bgTop: 0xFFFFFF,
      bgBottom: 0xEEF2FF,
      rimHex: 0xE2E8F0,
      rimAlpha: 0.95,
      shadowHex: 0x0F172A,
      shadowAlpha: 0.16,
      viewBox: CGSize(width: 24, height: 24),
      logoScale: 0.62,
      rawLayers: [
        (
          d: "M23.748 4.482c-.254-.124-.364.113-.512.234-.051.039-.094.09-.137.136-.372.397-.806.657-1.373.626-.829-.046-1.537.214-2.163.848-.133-.782-.575-1.248-1.247-1.548-.352-.156-.708-.311-.955-.65-.172-.241-.219-.51-.305-.774-.055-.16-.11-.323-.293-.35-.2-.031-.278.136-.356.276-.313.572-.434 1.202-.422 1.84.027 1.436.633 2.58 1.838 3.393.137.093.172.187.129.323-.082.28-.18.552-.266.833-.055.179-.137.217-.329.14a5.526 5.526 0 01-1.736-1.18c-.857-.828-1.631-1.742-2.597-2.458a11.365 11.365 0 00-.689-.471c-.985-.957.13-1.743.388-1.836.27-.098.093-.432-.779-.428-.872.004-1.67.295-2.687.684a3.055 3.055 0 01-.465.137 9.597 9.597 0 00-2.883-.102c-1.885.21-3.39 1.102-4.497 2.623C.082 8.606-.231 10.684.152 12.85c.403 2.284 1.569 4.175 3.36 5.653 1.858 1.533 3.997 2.284 6.438 2.14 1.482-.085 3.133-.284 4.994-1.86.47.234.962.327 1.78.397.63.059 1.236-.03 1.705-.128.735-.156.684-.837.419-.961-2.155-1.004-1.682-.595-2.113-.926 1.096-1.296 2.746-2.642 3.392-7.003.05-.347.007-.565 0-.845-.004-.17.035-.237.23-.256a4.173 4.173 0 001.545-.475c1.396-.763 1.96-2.015 2.093-3.517.02-.23-.004-.467-.247-.588zM11.581 18c-2.089-1.642-3.102-2.183-3.52-2.16-.392.024-.321.471-.235.763.09.288.207.486.371.739.114.167.192.416-.113.603-.673.416-1.842-.14-1.897-.167-1.361-.802-2.5-1.86-3.301-3.307-.774-1.393-1.224-2.887-1.298-4.482-.02-.386.093-.522.477-.592a4.696 4.696 0 011.529-.039c2.132.312 3.946 1.265 5.468 2.774.868.86 1.525 1.887 2.202 2.891.72 1.066 1.494 2.082 2.48 2.914.348.292.625.514.891.677-.802.09-2.14.11-3.054-.614zm1-6.44a.306.306 0 01.415-.287.302.302 0 01.2.288.306.306 0 01-.31.307.303.303 0 01-.304-.308zm3.11 1.596c-.2.081-.399.151-.59.16a1.245 1.245 0 01-.798-.254c-.274-.23-.47-.358-.552-.758a1.73 1.73 0 01.016-.588c.07-.327-.008-.537-.239-.727-.187-.156-.426-.199-.688-.199a.559.559 0 01-.254-.078c-.11-.054-.2-.19-.114-.358.028-.054.16-.186.192-.21.356-.202.767-.136 1.146.016.352.144.618.408 1.001.782.391.451.462.576.685.914.176.265.336.537.445.848.067.195-.019.354-.25.452z",
          top: 0x5573FF,
          bottom: 0x3B57F5,
          eoFill: false
        ),
      ]
    ),

    // 14. xAI Grok（极夜黑曜底 + 官方黑洞斜斩星环矢量标）
    .grok: build(
      bgTop: 0x1C2029,
      bgBottom: 0x0A0C10,
      rimHex: 0xFFFFFF,
      rimAlpha: 0.22,
      shadowHex: 0x0A0C10,
      shadowAlpha: 0.28,
      viewBox: CGSize(width: 24, height: 24),
      logoScale: 0.60,
      rawLayers: [
        (
          d: "M9.27 15.29l7.978-5.897c.391-.29.95-.177 1.137.272.98 2.369.542 5.215-1.41 7.169-1.951 1.954-4.667 2.382-7.149 1.406l-2.711 1.257c3.889 2.661 8.611 2.003 11.562-.953 2.341-2.344 3.066-5.539 2.388-8.42l.006.007c-.983-4.232.242-5.924 2.75-9.383.06-.082.12-.164.179-.248l-3.301 3.305v-.01L9.267 15.292M7.623 16.723c-2.792-2.67-2.31-6.801.071-9.184 1.761-1.763 4.647-2.483 7.166-1.425l2.705-1.25a7.808 7.808 0 00-1.829-1A8.975 8.975 0 005.984 5.83c-2.533 2.536-3.33 6.436-1.962 9.764 1.022 2.487-.653 4.246-2.34 6.022-.599.63-1.199 1.259-1.682 1.925l7.62-6.815",
          top: 0xFFFFFF,
          bottom: 0xE2E8F0,
          eoFill: true
        ),
      ]
    ),
  ]
}

private enum NSLaunchServiceHopSlot {
  case vpsSlot(Int)  // 0, 1, 2 -> 依次展示本次启动随机抽出的 3 款 VPS / AI 高清矢量圆章
  case accountStatus // 第 4 跳固定保留当前登录账号真实圆形头像（或游客社区通行章）
}

private struct NSLaunchHopSpec {
  let slot: NSLaunchServiceHopSlot
  let angleRad: Double
  let enterAt: Double
  let exitAt: Double?
}

private struct NSLaunchActiveHop {
  let spec: NSLaunchHopSpec
  let scale: Double
  let opacity: Double
  let parting: Double
  let elevation: Double
  let offsetX: CGFloat
  let offsetY: CGFloat
}

private struct NSLaunchAuroraView: View {
  @ObservedObject var state: NSLaunchAuroraState
  @Environment(\.colorScheme) private var colorScheme

  private static let ringRadii: [Double] = [74.0, 90.0, 107.0, 125.0]
  private static let ringDotDiameters: [Double] = [7.2, 9.5, 12.0, 14.6]
  private static let dotsPerRing: Int = 24
  private static let badgeOrbitRadius: Double = 104.0
  private static let badgeDiameter: CGFloat = 66.0
  private static let ringAngularSpeed: Double = 0.078

  // 还原 Apple 原生「拨开粒子跳出 -> 稳定悬停 -> 缩回闭合留白 -> 下一个方位再打开跳出」的非重叠呼吸节拍
  private static let hopSpecs: [NSLaunchHopSpec] = [
    NSLaunchHopSpec(slot: .vpsSlot(0), angleRad: 124.0 * .pi / 180.0, enterAt: 0.52, exitAt: 1.56),
    NSLaunchHopSpec(slot: .vpsSlot(1), angleRad: -42.0 * .pi / 180.0, enterAt: 2.08, exitAt: 3.12),
    NSLaunchHopSpec(slot: .vpsSlot(2), angleRad: 212.0 * .pi / 180.0, enterAt: 3.64, exitAt: 4.68),
    NSLaunchHopSpec(slot: .accountStatus, angleRad: 42.0 * .pi / 180.0, enterAt: 5.18, exitAt: nil),
  ]

  // 1:1 采样自 Apple 账户星环 8 个圆周锚点色
  private static let paletteStops: [(r: Double, g: Double, b: Double)] = [
    (0.671, 0.329, 0.851), //   0° (3:00)  洋红兰紫 #AB54D9
    (0.518, 0.427, 0.910), //  45° (4:30)  鸢尾蓝紫 #846DE8
    (0.412, 0.671, 0.902), //  90° (6:00)  晴空蔚蓝 #69ABE6
    (0.596, 0.729, 0.769), // 135° (7:30)  雾青灰蓝 #98BAC4
    (0.859, 0.690, 0.529), // 180° (9:00)  暖杏沙金 #DBB087
    (0.929, 0.490, 0.431), // 225° (10:30) 暖橘珊瑚 #ED7D6E
    (0.910, 0.325, 0.510), // 270° (12:00) 苹果玫瑰粉 #E85382
    (0.812, 0.278, 0.678), // 315° (1:30)  莓果品红 #CF47AD
  ]

  private static func sampleAuroraColor(angleRad: Double, isDark: Bool) -> Color {
    var norm = angleRad.truncatingRemainder(dividingBy: 2.0 * .pi)
    if norm < 0 { norm += 2.0 * .pi }
    let scaled = (norm / (2.0 * .pi)) * Double(paletteStops.count)
    let idx0 = Int(floor(scaled)) % paletteStops.count
    let idx1 = (idx0 + 1) % paletteStops.count
    let frac = scaled - floor(scaled)
    let t = frac * frac * (3.0 - 2.0 * frac)

    let c0 = paletteStops[idx0]
    let c1 = paletteStops[idx1]
    var r = c0.r + (c1.r - c0.r) * t
    var g = c0.g + (c1.g - c0.g) * t
    var b = c0.b + (c1.b - c0.b) * t

    if isDark {
      r = min(1.0, r * 1.06 + 0.03)
      g = min(1.0, g * 1.06 + 0.03)
      b = min(1.0, b * 1.06 + 0.03)
    }
    return Color(.sRGB, red: r, green: g, blue: b, opacity: 1.0)
  }

  /// 还原 Apple 原生「单颗圆点膨胀跃出 + 周围粒子被径向推开让位 -> 弹性回弹悬停 -> 蓄力微胀缩回圆点」物理包络
  private static func evaluateHop(
    _ spec: NSLaunchHopSpec,
    elapsed: Double,
    orbitAngle: Double
  ) -> NSLaunchActiveHop? {
    let dt = elapsed - spec.enterAt
    guard dt > 0 else { return nil }

    // 1. 跃出阶段：从一颗星环圆点尺寸 (0.16x) 实体膨胀跃出（~14% 原生弹性过冲回弹，无拖泥带水的半透明雾化渐显）
    let seedScale = 0.16
    let omega = 13.4
    let zeta = 0.53
    let wd = omega * sqrt(1.0 - zeta * zeta)
    let decay = exp(-zeta * omega * dt)
    let rawSpring = max(0.0, 1.0 - decay * (cos(wd * dt) + (zeta * omega / wd) * sin(wd * dt)))

    // 悬停期间带极轻微的呼吸浮动
    let idleBreath = 1.0 + 0.014 * sin(max(0.0, dt - 0.45) * 3.6) * smoothstep(0.45, 0.75, dt)
    let enterScale = (seedScale + (1.0 - seedScale) * rawSpring) * idleBreath
    let enterOpacity = smoothstep(0.0, 0.075, dt)
    let enterRadialSpring = min(1.10, rawSpring)

    var finalScale = enterScale
    var finalOpacity = enterOpacity
    var finalParting = min(1.12, rawSpring)
    var radialFactor = enterRadialSpring

    // 2. 收回阶段：先做 ~4.8% 苹果标志性蓄力微胀 (Back-In)，再干脆利落缩回圆点，周围粒子同步回拢闭合
    if let exitAt = spec.exitAt {
      let exitDuration = 0.34
      if elapsed >= exitAt + exitDuration {
        return nil
      }
      if elapsed > exitAt {
        let u = min(1.0, max(0.0, (elapsed - exitAt) / exitDuration))
        let s = 1.55
        let backIn = u * u * ((s + 1.0) * u - s)
        let shrinkFactor = max(0.0, 1.0 - backIn)
        finalScale = seedScale + (enterScale - seedScale) * shrinkFactor
        // 全程保持实体不透明，仅在最后缩回圆点尺寸的 80ms 内融入点阵
        finalOpacity = enterOpacity * (1.0 - smoothstep(0.76, 1.0, u))
        finalParting = finalParting * (1.0 - smoothstep(0.08, 0.96, u))
        radialFactor = enterRadialSpring * (1.0 - smoothstep(0.08, 1.0, u))
      }
    }

    guard finalOpacity > 0.002 else { return nil }

    // 与星环公转完全锁相（圆章嵌在推开的粒子窝中同步旋转，不会与粒子错位穿模），同时从内圈 78pt 向外跃出至 104pt
    let liveRadius = 78.0 + (badgeOrbitRadius - 78.0) * radialFactor
    let liveAngle = spec.angleRad + orbitAngle
    let ox = CGFloat(cos(liveAngle) * liveRadius)
    let oy = CGFloat(sin(liveAngle) * liveRadius)
    let elevation = min(1.15, max(0.0, (finalScale - seedScale) / (1.0 - seedScale)))

    return NSLaunchActiveHop(
      spec: spec,
      scale: finalScale,
      opacity: finalOpacity,
      parting: finalParting,
      elevation: elevation,
      offsetX: ox,
      offsetY: oy
    )
  }

  private static func smoothstep(_ edge0: Double, _ edge1: Double, _ x: Double) -> Double {
    let t = min(1.0, max(0.0, (x - edge0) / (edge1 - edge0)))
    return t * t * (3.0 - 2.0 * t)
  }

  @ViewBuilder
  private func renderVPSVectorMedallion(_ brand: NSLaunchVPSBrandID, elevation: Double) -> some View {
    if let spec = NSLaunchVPSMedallionCatalog.all[brand] {
      let hairlineColor = (colorScheme == .dark)
        ? Color.white.opacity(0.16)
        : Color.black.opacity(0.06)

      ZStack {
        Circle()
          .fill(
            LinearGradient(
              colors: [spec.bgTop, spec.bgBottom],
              startPoint: .topLeading,
              endPoint: .bottomTrailing
            )
          )

        ForEach(Array(spec.layers.enumerated()), id: \.offset) { _, layer in
          layer.path
            .fill(
              LinearGradient(
                colors: [layer.colorTop, layer.colorBottom],
                startPoint: layer.startPoint,
                endPoint: layer.endPoint
              ),
              style: FillStyle(eoFill: layer.eoFill)
            )
        }
      }
      .frame(width: Self.badgeDiameter, height: Self.badgeDiameter)
      .clipShape(Circle())
      .overlay(Circle().strokeBorder(hairlineColor, lineWidth: 0.6))
      .shadow(
        color: spec.shadowColor,
        radius: CGFloat(2.0 + 10.0 * elevation),
        x: 0,
        y: CGFloat(1.0 + 5.0 * elevation)
      )
    }
  }

  @ViewBuilder
  private func renderMedallionContent(for slot: NSLaunchServiceHopSlot, elevation: Double) -> some View {
    switch slot {
    case .vpsSlot(let idx):
      let brands = state.selectedVPSBrands
      let brand = (idx >= 0 && idx < brands.count) ? brands[idx] : .oracle
      renderVPSVectorMedallion(brand, elevation: elevation)

    case .accountStatus:
      // 4. 动态状态身份圆章：已登录弹出当前账号真实圆形头像 + 右下角绿点；游客模式弹出紫罗兰社区通行章
      if let username = state.username, !username.isEmpty {
        ZStack(alignment: .bottomTrailing) {
          Group {
            if let avatar = state.avatarImage {
              Image(uiImage: avatar)
                .resizable()
                .interpolation(.high)
                .aspectRatio(contentMode: .fill)
            } else {
              ZStack {
                LinearGradient(
                  colors: [
                    Color(.sRGB, red: 0.36, green: 0.56, blue: 0.98, opacity: 1.0),
                    Color(.sRGB, red: 0.24, green: 0.38, blue: 0.88, opacity: 1.0),
                  ],
                  startPoint: .topLeading,
                  endPoint: .bottomTrailing
                )
                Text(String(username.prefix(1)).uppercased())
                  .font(.system(size: 28, weight: .bold, design: .rounded))
                  .foregroundStyle(.white)
              }
            }
          }
          .frame(width: Self.badgeDiameter, height: Self.badgeDiameter)
          .clipShape(Circle())
          .overlay(Circle().strokeBorder(Color.white.opacity(0.92), lineWidth: 2.2))
          .shadow(color: .black.opacity(0.20), radius: 9, x: 0, y: 4)

          // 右下角绿色在线小圆章
          Circle()
            .fill(Color(.sRGB, red: 0.19, green: 0.82, blue: 0.35, opacity: 1.0))
            .frame(width: 18, height: 18)
            .overlay(
              Image(systemName: "checkmark")
                .font(.system(size: 9.5, weight: .black))
                .foregroundStyle(.white)
            )
            .overlay(Circle().strokeBorder(Color.white, lineWidth: 1.8))
            .offset(x: 1, y: 1)
        }
      } else {
        ZStack {
          Circle()
            .fill(
              LinearGradient(
                colors: [
                  Color(.sRGB, red: 0.62, green: 0.42, blue: 1.00, opacity: 1.0),
                  Color(.sRGB, red: 0.38, green: 0.22, blue: 0.94, opacity: 1.0),
                ],
                startPoint: .top,
                endPoint: .bottom
              )
            )
            .overlay(Circle().strokeBorder(Color.white.opacity(0.28), lineWidth: 1.0))
            .shadow(
              color: Color(.sRGB, red: 0.40, green: 0.24, blue: 0.94, opacity: 0.26),
              radius: 9,
              x: 0,
              y: 4
            )

          NSLaunchSignalBadgeGlyph()
            .frame(width: 44, height: 44)
        }
      }
    }
  }

  var body: some View {
    let bgColor = Color(UIColor(named: "SplashScreenBackground") ?? .systemBackground)

    ZStack {
      bgColor.ignoresSafeArea()

      TimelineView(.animation) { timeline in
        let _ = timeline.date.timeIntervalSinceReferenceDate
        let elapsed = max(0.0, CACurrentMediaTime() - state.startTime)
        let orbitAngle = elapsed * Self.ringAngularSpeed
        let activeHops = Self.hopSpecs.compactMap {
          Self.evaluateHop($0, elapsed: elapsed, orbitAngle: orbitAngle)
        }
        let captionAlpha = Self.smoothstep(0.16, 0.55, elapsed)
        let showAccountGreeting = (elapsed >= 5.18)
        let captionText: String = {
          if showAccountGreeting, let name = state.username, !name.isEmpty {
            return "欢迎回来，@\(name)"
          }
          return "正在载入..."
        }()

        ZStack {
          // 1. 120Hz 交错同心多彩点阵星环（圆章跃出时周围粒子被真实径向拨开让位，收回时粒子回拢愈合）
          Canvas { context, size in
            let cx = size.width * 0.5
            let cy = size.height * 0.5 - 22.0
            let isDark = (colorScheme == .dark)

            for ringIdx in 0..<Self.ringRadii.count {
              let ringDelay = Double(ringIdx) * 0.065
              let bloomT = min(1.0, max(0.0, (elapsed - ringDelay) / 0.68))
              guard bloomT > 0.001 else { continue }
              let bloomEase = 1.0 - pow(1.0 - bloomT, 3.0)

              let baseRadius = Self.ringRadii[ringIdx]
              let baseDiameter = Self.ringDotDiameters[ringIdx]
              let staggerOffset = (ringIdx % 2 == 1) ? 0.5 : 0.0

              for dotIdx in 0..<Self.dotsPerRing {
                let slotFrac = (Double(dotIdx) + staggerOffset) / Double(Self.dotsPerRing)
                let worldAngle = slotFrac * 2.0 * .pi + orbitAngle

                let wave = sin(worldAngle * 3.0 - elapsed * 1.45 - Double(ringIdx) * 0.55)
                let currentRadius = baseRadius * (0.74 + 0.26 * bloomEase) + wave * 1.25

                var px = cx + CGFloat(cos(worldAngle) * currentRadius)
                var py = cy + CGFloat(sin(worldAngle) * currentRadius)

                // 对正在跳出或缩回的圆章施加「径向拨开力场 + 贴边留白光晕」：
                // 邻近粒子像水滴一样向四周弹性退让环绕在圆章外围，正下方的粒子平滑隐入圆章内
                var clearanceScale = 1.0
                for hop in activeHops {
                  let bx = cx + hop.offsetX
                  let by = cy + hop.offsetY
                  let dx = Double(px - bx)
                  let dy = Double(py - by)
                  let rawDist = hypot(dx, dy)

                  if rawDist > 0.5 && rawDist < 92.0 {
                    let pushFalloff = pow(1.0 - Self.smoothstep(18.0, 92.0, rawDist), 1.35)
                    let pushAmount = hop.parting * pushFalloff * 17.5
                    px += CGFloat((dx / rawDist) * pushAmount)
                    py += CGFloat((dy / rawDist) * pushAmount)
                  }

                  let pushedDist = hypot(Double(px - bx), Double(py - by))
                  let moat = Self.smoothstep(35.0, 48.5, pushedDist)
                  let factor = 1.0 - min(1.0, hop.parting) * (1.0 - moat)
                  clearanceScale = min(clearanceScale, factor)
                }

                let dotScale = bloomEase * (1.0 + 0.115 * wave) * clearanceScale
                let diameter = baseDiameter * dotScale
                guard diameter > 0.6 else { continue }

                let dotRect = CGRect(
                  x: px - CGFloat(diameter * 0.5),
                  y: py - CGFloat(diameter * 0.5),
                  width: CGFloat(diameter),
                  height: CGFloat(diameter)
                )
                let dotColor = Self.sampleAuroraColor(angleRad: worldAngle, isDark: isDark)
                context.opacity = min(1.0, bloomT * 1.35) * min(1.0, clearanceScale * 1.18)
                context.fill(Path(ellipseIn: dotRect), with: .color(dotColor))
              }
            }
          }

          // 2. 从拨开的粒子窝中弹性跃出的随机 3 款 VPS/AI 高清矢量圆章 + 账号头像圆章（中心留白无杂标，凸显纯净星环）
          ForEach(Array(activeHops.enumerated()), id: \.offset) { _, hop in
            renderMedallionContent(for: hop.spec.slot, elevation: hop.elevation)
              .frame(width: Self.badgeDiameter, height: Self.badgeDiameter)
              .scaleEffect(CGFloat(hop.scale))
              .opacity(hop.opacity)
              .offset(x: hop.offsetX, y: -22 + hop.offsetY)
          }

          // 4. 底部轻量提示文案（跳出账号头像时自然变为「欢迎回来，@用户名」）
          Text(captionText)
            .font(.system(size: 16, weight: showAccountGreeting && state.username != nil ? .medium : .regular))
            .foregroundStyle(.secondary)
            .opacity(captionAlpha)
            .animation(.easeInOut(duration: 0.22), value: captionText)
            .offset(y: 168)
        }
        .scaleEffect(state.isExiting ? 1.05 : 1.0)
      }
    }
    .allowsHitTesting(false)
  }
}

import ExpoModulesCore
import UIKit

public class TabBarScrollSyncModule: Module {
  @MainActor
  private static weak var lastSyncedTabVC: UIViewController?
  @MainActor
  private static weak var lastSyncedScreenVC: UIViewController?
  @MainActor
  private static weak var lastSyncedScrollView: UIScrollView?

  public func definition() -> ModuleDefinition {
    Name("TabBarScrollSync")

    Function("syncActiveScrollView") {
      DispatchQueue.main.async {
        Self.syncActiveScrollViewOnMain(forceRebind: false)
      }
    }

    Function("forceSyncActiveScrollView") {
      DispatchQueue.main.async {
        Self.syncActiveScrollViewOnMain(forceRebind: true)
      }
    }

    Function("scrollActiveScrollViewToTop") {
      DispatchQueue.main.async {
        Self.scrollActiveScrollViewToTopOnMain()
      }
    }
  }

  @MainActor
  private static func scrollActiveScrollViewToTopOnMain() {
    guard let (window, tabBarController) = findActiveAppTabBarController(),
          let selectedVC = selectedTabViewController(in: tabBarController) else {
      return
    }
    let navVC = findNavigationController(from: selectedVC)
    if let navVC, navVC.viewControllers.count > 1 {
      return
    }
    let activeScreenVC = navVC?.topViewController ?? selectedVC
    guard let rootView = activeScreenVC.view,
          let targetScrollView = findPrimaryVerticalScrollView(in: rootView, window: window) else {
      return
    }
    let minOffsetY = -targetScrollView.adjustedContentInset.top
    if targetScrollView.contentOffset.y > minOffsetY + 1.0 {
      targetScrollView.setContentOffset(
        CGPoint(x: targetScrollView.contentOffset.x, y: minOffsetY),
        animated: true
      )
    }
  }

  @MainActor
  private static func syncActiveScrollViewOnMain(forceRebind: Bool) {
    guard #available(iOS 15.0, *) else {
      return
    }

    guard let (window, tabBarController) = findActiveAppTabBarController() else {
      return
    }

    if #available(iOS 18.0, *) {
      guard !tabBarController.isTabBarHidden else {
        return
      }
    } else {
      guard !tabBarController.tabBar.isHidden else {
        return
      }
    }

    guard let selectedVC = selectedTabViewController(in: tabBarController) else {
      return
    }

    if let previousTabVC = lastSyncedTabVC, previousTabVC !== selectedVC {
      previousTabVC.setContentScrollView(nil, for: .bottom)
      if let previousScreenVC = lastSyncedScreenVC, previousScreenVC !== previousTabVC {
        previousScreenVC.setContentScrollView(nil, for: .bottom)
      }
      lastSyncedTabVC = nil
      lastSyncedScreenVC = nil
      lastSyncedScrollView = nil
    }

    let navVC = findNavigationController(from: selectedVC)
    if let navVC, navVC.viewControllers.count > 1 {
      return
    }

    let activeScreenVC = navVC?.topViewController ?? selectedVC
    guard let rootView = activeScreenVC.view else {
      return
    }

    guard let targetScrollView = findPrimaryVerticalScrollView(in: rootView, window: window) else {
      return
    }

    let isActivelyScrolling =
      targetScrollView.isTracking || targetScrollView.isDragging || targetScrollView.isDecelerating
    let didTargetChange =
      lastSyncedTabVC !== selectedVC || lastSyncedScrollView !== targetScrollView
    let lostSystemBinding =
      activeScreenVC.contentScrollView(for: .bottom) !== targetScrollView ||
      (selectedVC !== activeScreenVC && selectedVC.contentScrollView(for: .bottom) !== targetScrollView)
    let shouldResetBeforeBind = !isActivelyScrolling && (forceRebind || didTargetChange)

    if didTargetChange || lostSystemBinding || shouldResetBeforeBind {
      var cursor: UIViewController? = activeScreenVC
      var hops = 0
      while let vc = cursor, hops < 8 {
        if !(vc is UITabBarController) {
          bindContentScrollView(targetScrollView, to: vc, resetIfSame: shouldResetBeforeBind)
        }
        if vc === selectedVC {
          break
        }
        cursor = vc.parent
        hops += 1
      }
      if selectedVC !== activeScreenVC {
        bindContentScrollView(targetScrollView, to: selectedVC, resetIfSame: shouldResetBeforeBind)
      }
    }

    lastSyncedTabVC = selectedVC
    lastSyncedScreenVC = activeScreenVC
    lastSyncedScrollView = targetScrollView
  }

  @MainActor
  private static func selectedTabViewController(in tabBarController: UITabBarController) -> UIViewController? {
    if #available(iOS 18.0, *), let tabVC = tabBarController.selectedTab?.viewController {
      return tabVC
    }
    return tabBarController.selectedViewController
  }

  @MainActor
  @available(iOS 15.0, *)
  private static func bindContentScrollView(
    _ scrollView: UIScrollView,
    to viewController: UIViewController,
    resetIfSame: Bool
  ) {
    if resetIfSame && viewController.contentScrollView(for: .bottom) === scrollView {
      viewController.setContentScrollView(nil, for: .bottom)
    }
    viewController.setContentScrollView(scrollView, for: .bottom)
  }

  @MainActor
  private static func activeWindows() -> [UIWindow] {
    let scenes = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive }

    let allWindows = scenes.flatMap { $0.windows }
    let keyWindows = allWindows.filter { $0.isKeyWindow }
    let otherWindows = allWindows.filter { !$0.isKeyWindow }
    return keyWindows + otherWindows
  }

  @MainActor
  private static func findActiveAppTabBarController() -> (UIWindow, UITabBarController)? {
    let windows = activeWindows()
    var fallbackMatch: (UIWindow, UITabBarController)?

    for window in windows {
      guard let rootVC = window.rootViewController else { continue }
      var controllers: [UITabBarController] = []
      var visited = Set<ObjectIdentifier>()
      collectTabBarControllers(from: rootVC, visited: &visited, into: &controllers)

      if let rnsMatch = controllers.first(where: { isRNSTabBarController($0) }) {
        return (window, rnsMatch)
      }

      if fallbackMatch == nil,
         let visibleNonHosting = controllers.first(where: { controller in
           !isHostingTabBarController(controller) &&
             controller.viewIfLoaded?.window != nil &&
             !(controller.viewIfLoaded?.isHidden ?? true)
         }) {
        fallbackMatch = (window, visibleNonHosting)
      }
    }

    return fallbackMatch
  }

  @MainActor
  private static func collectTabBarControllers(
    from viewController: UIViewController,
    visited: inout Set<ObjectIdentifier>,
    into results: inout [UITabBarController]
  ) {
    let identifier = ObjectIdentifier(viewController)
    guard visited.insert(identifier).inserted else {
      return
    }
    if let tabBarController = viewController as? UITabBarController {
      results.append(tabBarController)
    }
    for child in viewController.children {
      collectTabBarControllers(from: child, visited: &visited, into: &results)
    }
    if let presented = viewController.presentedViewController {
      collectTabBarControllers(from: presented, visited: &visited, into: &results)
    }
  }

  private static func isRNSTabBarController(_ controller: UITabBarController) -> Bool {
    NSStringFromClass(type(of: controller)).contains("RNSTabBarController")
  }

  private static func isHostingTabBarController(_ controller: UITabBarController) -> Bool {
    NSStringFromClass(type(of: controller)).contains("HostingController")
  }

  @MainActor
  private static func findNavigationController(from viewController: UIViewController) -> UINavigationController? {
    if let navVC = viewController as? UINavigationController {
      return navVC
    }
    for child in viewController.children {
      if let found = findNavigationController(from: child) {
        return found
      }
    }
    return nil
  }

  @MainActor
  private static func findPrimaryVerticalScrollView(in rootView: UIView, window: UIWindow) -> UIScrollView? {
    var candidates: [(scrollView: UIScrollView, rect: CGRect)] = []
    collectCandidateScrollViews(from: rootView, window: window, into: &candidates)

    if candidates.isEmpty {
      return nil
    }

    let candidateSet = Set(candidates.map { ObjectIdentifier($0.scrollView) })
    let leafCandidates = candidates.filter { entry in
      var hasDescendantCandidate = false
      for other in candidates where other.scrollView !== entry.scrollView {
        if other.scrollView.isDescendant(of: entry.scrollView) && candidateSet.contains(ObjectIdentifier(other.scrollView)) {
          hasDescendantCandidate = true
          break
        }
      }
      return !hasDescendantCandidate
    }

    let pool = leafCandidates.isEmpty ? candidates : leafCandidates
    let windowMidX = window.bounds.midX

    return pool.min { lhs, rhs in
      let lhsDist = abs(lhs.rect.midX - windowMidX)
      let rhsDist = abs(rhs.rect.midX - windowMidX)
      if abs(lhsDist - rhsDist) > 1.0 {
        return lhsDist < rhsDist
      }
      let lhsArea = lhs.rect.width * lhs.rect.height
      let rhsArea = rhs.rect.width * rhs.rect.height
      return lhsArea > rhsArea
    }?.scrollView
  }

  @MainActor
  private static func collectCandidateScrollViews(
    from view: UIView,
    window: UIWindow,
    into results: inout [(scrollView: UIScrollView, rect: CGRect)]
  ) {
    guard !view.isHidden, view.alpha > 0.01 else {
      return
    }

    if let scrollView = view as? UIScrollView, scrollView.window != nil, scrollView.isScrollEnabled {
      if !isHorizontalOnlyScrollView(scrollView) {
        let rectInWindow = scrollView.convert(scrollView.bounds, to: window)
        let visibleRect = rectInWindow.intersection(window.bounds)
        if !visibleRect.isNull,
           visibleRect.width >= window.bounds.width * 0.45,
           visibleRect.height >= window.bounds.height * 0.30 {
          results.append((scrollView: scrollView, rect: visibleRect))
        }
      }
    }

    for subview in view.subviews {
      collectCandidateScrollViews(from: subview, window: window, into: &results)
    }
  }

  @MainActor
  private static func isHorizontalOnlyScrollView(_ scrollView: UIScrollView) -> Bool {
    if let collectionView = scrollView as? UICollectionView,
       let flowLayout = collectionView.collectionViewLayout as? UICollectionViewFlowLayout,
       flowLayout.scrollDirection == .horizontal {
      return true
    }
    let isHorizontallyScrollable = scrollView.contentSize.width > scrollView.bounds.width + 1
    let isNotVerticallyScrollable = scrollView.contentSize.height <= scrollView.bounds.height + 1
    return isHorizontallyScrollable && isNotVerticallyScrollable && !scrollView.alwaysBounceVertical
  }
}

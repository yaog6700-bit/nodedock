export interface RootNavigationRouteLike {
  name?: string;
  state?: RootNavigationStateLike;
}

export interface RootNavigationStateLike {
  index?: number;
  routes?: readonly RootNavigationRouteLike[];
}

export interface NotificationRouteData {
  route?: unknown;
  homeTab?: unknown;
}

export interface NotificationNavigator {
  dismissAll: () => void;
  navigate: (route: '/' | '/notifications') => void;
  push: (route: string) => void;
  selectHomeTab?: (tab: string) => void;
}

export interface DispatchNotificationNavigationOptions {
  rootState?: RootNavigationStateLike;
  dismissDelayMs: number;
  navigator: NotificationNavigator;
  schedule: (fn: () => void, delayMs: number) => void;
}

function unwrapRootLayoutState(
  rootState: RootNavigationStateLike | undefined,
): RootNavigationStateLike | undefined {
  let current = rootState;
  while (current && Array.isArray(current.routes) && current.routes.length > 0) {
    const activeIndex =
      typeof current.index === 'number' ? current.index : current.routes.length - 1;
    if (activeIndex < 0 || activeIndex >= current.routes.length) {
      return undefined;
    }

    const activeRoute = current.routes[activeIndex];
    if (activeRoute?.name === '__root') {
      current = activeRoute.state;
      continue;
    }

    return current;
  }

  return undefined;
}

/**
 * 判断根栈当前是否正在展示全局模态页（如发帖、登录、图片服务设置等）。
 * 根 `<Stack>` 的首项为 `(drawer)`，若栈顶不是 `(drawer)` 则说明处于根级 modal 中。
 */
export function hasActiveRootModal(rootState: RootNavigationStateLike | undefined): boolean {
  const layoutState = unwrapRootLayoutState(rootState);
  if (!layoutState || !Array.isArray(layoutState.routes) || layoutState.routes.length <= 1) {
    return false;
  }

  const activeIndex =
    typeof layoutState.index === 'number' ? layoutState.index : layoutState.routes.length - 1;
  if (activeIndex <= 0 || activeIndex >= layoutState.routes.length) {
    return false;
  }

  return (
    layoutState.routes[0]?.name === '(drawer)' &&
    layoutState.routes[activeIndex]?.name !== '(drawer)'
  );
}

/**
 * 处理系统通知点击后的路由跳转：
 * 若当前正停留在根级 modal 页面，先关闭全部根级 modal 回到主栈，
 * 等待关闭动画结束后再执行目标跳转，避免在 modal 上再次叠压出新的模态页。
 */
export function dispatchNotificationNavigation(
  data: NotificationRouteData | undefined,
  options: DispatchNotificationNavigationOptions,
): boolean {
  const route = data?.route;
  if (typeof route !== 'string' || !route.startsWith('/')) {
    return false;
  }

  const performNavigation = () => {
    if (route === '/' && typeof data?.homeTab === 'string' && data.homeTab) {
      options.navigator.selectHomeTab?.(data.homeTab);
      options.navigator.navigate('/');
    } else if (route === '/notifications' || route === '/') {
      options.navigator.navigate(route);
    } else {
      options.navigator.push(route);
    }
  };

  if (hasActiveRootModal(options.rootState)) {
    options.navigator.dismissAll();
    options.schedule(performNavigation, options.dismissDelayMs);
  } else {
    performNavigation();
  }

  return true;
}

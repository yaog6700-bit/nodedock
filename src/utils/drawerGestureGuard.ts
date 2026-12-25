/**
 * 防止在 iOS 上拖拽侧边抽屉（Drawer）松手时，底层列表项的 Pressable 误触发 onPress。
 * 当 Drawer 手势开始、进行中或刚结束的短时间窗口内，忽略底层列表卡片的点击事件。
 */
let isDrawerGesturing = false;
let lastDrawerGestureEndedAt = 0;

const GESTURE_COOLDOWN_MS = 350;

let registeredOpenDrawer: (() => void) | null = null;

export function registerAppDrawerOpener(fn: (() => void) | null): () => void {
  registeredOpenDrawer = fn;
  return () => {
    if (registeredOpenDrawer === fn) {
      registeredOpenDrawer = null;
    }
  };
}

export function triggerOpenAppDrawer(): boolean {
  if (!registeredOpenDrawer) return false;
  registeredOpenDrawer();
  return true;
}

export function onDrawerGestureStart(): void {
  isDrawerGesturing = true;
}

export function onDrawerGestureEnd(): void {
  isDrawerGesturing = false;
  lastDrawerGestureEndedAt = Date.now();
}

export function isDrawerGestureBlockingTap(): boolean {
  if (isDrawerGesturing) return true;
  return Date.now() - lastDrawerGestureEndedAt < GESTURE_COOLDOWN_MS;
}

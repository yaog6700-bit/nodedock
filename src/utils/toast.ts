import * as Burnt from 'burnt';

import { dismissNativeOdysseusToast, showNativeOdysseusToast } from '../../modules/cookie-bridge';

interface ToastSuccessOptions {
  message?: string;
  /** Optional iOS SF Symbol name for custom icon toast */
  iosIcon?: string;
  /** Legacy Burnt icon color (kept for signature compatibility; Odysseus uses vibrant green gradient for success) */
  iosIconColor?: string;
  /** Optional explicit badge tint hex override (e.g. '#FF9500') */
  tintHex?: string;
  duration?: number;
  sticky?: boolean;
}

export function toastSuccess(title: string, options: ToastSuccessOptions = {}): void {
  const { message, iosIcon, iosIconColor, tintHex, duration = 2.4, sticky = false } = options;

  if (
    showNativeOdysseusToast({
      title,
      message,
      preset: 'success',
      systemImage: iosIcon ?? 'checkmark.circle.fill',
      tintHex,
      haptic: 'success',
      duration,
      sticky,
    })
  ) {
    return;
  }

  try {
    if (iosIcon) {
      Burnt.toast({
        title,
        message,
        preset: 'custom',
        icon: {
          ios: {
            name: iosIcon,
            color: iosIconColor ?? '#34C759',
          },
        },
        haptic: 'success',
        from: 'top',
        duration,
      });
    } else {
      Burnt.toast({
        title,
        message,
        preset: 'done',
        haptic: 'success',
        from: 'top',
        duration,
      });
    }
  } catch {
    // Ignore when native module is unavailable
  }
}

export function toastError(title: string, message?: string, duration?: number): void {
  const textLength = title.length + (message?.length ?? 0);
  const resolvedDuration = duration ?? (textLength > 24 ? 5.2 : 4.2);
  if (
    showNativeOdysseusToast({
      title,
      message,
      preset: 'error',
      systemImage: 'exclamationmark.triangle.fill',
      haptic: 'error',
      duration: resolvedDuration,
    })
  ) {
    return;
  }

  try {
    Burnt.toast({
      title,
      message,
      preset: 'error',
      haptic: 'error',
      from: 'top',
      duration: resolvedDuration,
    });
  } catch {
    // Ignore when native module is unavailable
  }
}

export function toastInfo(
  title: string,
  message?: string,
  duration?: number,
  iosIcon = 'info.circle.fill',
): void {
  const resolvedDuration = duration ?? (message ? 3.5 : 2.4);
  if (
    showNativeOdysseusToast({
      title,
      message,
      preset: 'info',
      systemImage: iosIcon,
      haptic: 'light',
      duration: resolvedDuration,
    })
  ) {
    return;
  }

  try {
    Burnt.toast({
      title,
      message,
      preset: 'none',
      haptic: 'none',
      from: 'top',
      duration: resolvedDuration,
    });
  } catch {
    // Ignore when native module is unavailable
  }
}

export function dismissToast(): void {
  dismissNativeOdysseusToast();
}

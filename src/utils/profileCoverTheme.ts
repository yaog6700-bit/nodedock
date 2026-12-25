import { useCallback, useEffect, useSyncExternalStore } from 'react';

import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';

export type ProfileCoverPresetKey =
  'ocean' | 'aurora' | 'emerald' | 'coral' | 'sakura' | 'cyan' | 'amber' | 'slate';

export type ProfileCoverPreference = 'auto' | ProfileCoverPresetKey;

export interface ProfileCoverPreset {
  key: ProfileCoverPresetKey;
  label: string;
  /** Top edge hex color (extends behind status / navigation bar) */
  topColor: string;
  /** Bottom edge hex color (also used as collapsed bar backing) */
  bottomColor: string;
  /** Accent text color used inside solid white primary buttons on the cover */
  buttonTextColor: string;
  /** Multi-layer CSS backgroundImage combining center radial glow + vertical linear gradient */
  backgroundImage: string;
}

function buildCoverGradient(topColor: string, bottomColor: string, glowRgba: string): string {
  return `radial-gradient(circle at 50% 34%, ${glowRgba} 0%, rgba(255, 255, 255, 0) 64%), linear-gradient(180deg, ${topColor} 0%, ${bottomColor} 100%)`;
}

export const PROFILE_COVER_PRESETS: readonly ProfileCoverPreset[] = [
  {
    key: 'ocean',
    label: '宝石蓝',
    topColor: '#2B7EF6',
    bottomColor: '#195AD1',
    buttonTextColor: '#1857CC',
    backgroundImage: buildCoverGradient('#2B7EF6', '#195AD1', 'rgba(126, 198, 255, 0.44)'),
  },
  {
    key: 'aurora',
    label: '极光紫',
    topColor: '#7B56F6',
    bottomColor: '#5632CC',
    buttonTextColor: '#5632CC',
    backgroundImage: buildCoverGradient('#7B56F6', '#5632CC', 'rgba(194, 163, 255, 0.42)'),
  },
  {
    key: 'emerald',
    label: '翡翠绿',
    topColor: '#24B474',
    bottomColor: '#138954',
    buttonTextColor: '#138552',
    backgroundImage: buildCoverGradient('#24B474', '#138954', 'rgba(134, 245, 192, 0.38)'),
  },
  {
    key: 'coral',
    label: '珊瑚橙',
    topColor: '#EE6842',
    bottomColor: '#CA4324',
    buttonTextColor: '#C54022',
    backgroundImage: buildCoverGradient('#EE6842', '#CA4324', 'rgba(255, 190, 148, 0.40)'),
  },
  {
    key: 'sakura',
    label: '樱花粉',
    topColor: '#E34C88',
    bottomColor: '#BC2B64',
    buttonTextColor: '#B82961',
    backgroundImage: buildCoverGradient('#E34C88', '#BC2B64', 'rgba(255, 164, 204, 0.40)'),
  },
  {
    key: 'cyan',
    label: '深空青',
    topColor: '#179BB8',
    bottomColor: '#0E728D',
    buttonTextColor: '#0E708A',
    backgroundImage: buildCoverGradient('#179BB8', '#0E728D', 'rgba(125, 236, 255, 0.38)'),
  },
  {
    key: 'amber',
    label: '琥珀金',
    topColor: '#D5801A',
    bottomColor: '#AE5B0A',
    buttonTextColor: '#A85608',
    backgroundImage: buildCoverGradient('#D5801A', '#AE5B0A', 'rgba(255, 219, 128, 0.40)'),
  },
  {
    key: 'slate',
    label: '暗夜灰',
    topColor: '#3B485E',
    bottomColor: '#232C3B',
    buttonTextColor: '#263040',
    backgroundImage: buildCoverGradient('#3B485E', '#232C3B', 'rgba(148, 174, 210, 0.30)'),
  },
] as const;

const PEER_AUTO_POOL: readonly ProfileCoverPreset[] = PROFILE_COVER_PRESETS.slice(0, 7);

export function isProfileCoverPresetKey(value: string): value is ProfileCoverPresetKey {
  return PROFILE_COVER_PRESETS.some((preset) => preset.key === value);
}

export function parseProfileCoverPreference(
  raw: string | null | undefined,
): ProfileCoverPreference {
  if (!raw) return 'ocean';
  if (raw === 'auto') return 'auto';
  return isProfileCoverPresetKey(raw) ? raw : 'ocean';
}

export function getProfileCoverPreset(key: ProfileCoverPresetKey): ProfileCoverPreset {
  return PROFILE_COVER_PRESETS.find((preset) => preset.key === key) ?? PROFILE_COVER_PRESETS[0];
}

function hashStringSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Deterministic peer cover assignment (Telegram-style `peerId % 7`),
 * falling back to case-insensitive username hashing when numeric UID is unavailable.
 */
export function resolvePeerCoverPreset(
  memberId?: number | null,
  username?: string | null,
): ProfileCoverPreset {
  if (typeof memberId === 'number' && Number.isFinite(memberId) && memberId > 0) {
    const idx = Math.abs(Math.trunc(memberId)) % PEER_AUTO_POOL.length;
    return PEER_AUTO_POOL[idx];
  }
  const normalized = (username ?? '').trim().toLowerCase();
  if (normalized) {
    const idx = hashStringSeed(normalized) % PEER_AUTO_POOL.length;
    return PEER_AUTO_POOL[idx];
  }
  return PROFILE_COVER_PRESETS[0];
}

export function resolveProfileCover(options: {
  isSelf: boolean;
  preference: ProfileCoverPreference;
  memberId?: number | null;
  username?: string | null;
}): ProfileCoverPreset {
  if (options.isSelf && options.preference !== 'auto') {
    return getProfileCoverPreset(options.preference);
  }
  return resolvePeerCoverPreset(options.memberId, options.username);
}

// Reactive per-account preference store so toolbar color changes apply synchronously across views
const preferenceByAccount = new Map<string, ProfileCoverPreference>();
const hydratedAccounts = new Set<string>();
const listeners = new Set<() => void>();

function emitChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setProfileCoverPreferenceForAccount(
  accountKey: string,
  next: ProfileCoverPreference,
): void {
  const scope = accountKey || 'guest';
  hydratedAccounts.add(scope);
  if (preferenceByAccount.get(scope) !== next) {
    preferenceByAccount.set(scope, next);
    emitChange();
  }
  void setScopedPrefItem(STORAGE_KEYS.PROFILE_COVER_COLOR, scope, next);
}

export function useProfileCoverPreference(accountKey: string): {
  preference: ProfileCoverPreference;
  setPreference: (next: ProfileCoverPreference) => void;
} {
  const scope = accountKey || 'guest';
  const preference = useSyncExternalStore<ProfileCoverPreference>(
    subscribe,
    () => preferenceByAccount.get(scope) ?? 'ocean',
    () => 'ocean',
  );

  useEffect(() => {
    if (hydratedAccounts.has(scope)) return;
    let active = true;
    void getScopedPrefItem(STORAGE_KEYS.PROFILE_COVER_COLOR, scope).then((saved) => {
      if (!active || hydratedAccounts.has(scope)) return;
      hydratedAccounts.add(scope);
      const resolved = parseProfileCoverPreference(saved);
      if ((preferenceByAccount.get(scope) ?? 'ocean') !== resolved) {
        preferenceByAccount.set(scope, resolved);
        emitChange();
      }
    });
    return () => {
      active = false;
    };
  }, [scope]);

  const setPreference = useCallback(
    (next: ProfileCoverPreference) => {
      setProfileCoverPreferenceForAccount(scope, next);
    },
    [scope],
  );

  return { preference, setPreference };
}

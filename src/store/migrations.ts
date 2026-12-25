import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { logger } from '@/utils/logger';

export const MIGRATION_VERSION_KEY = 'ns2_migration_version';
const CURRENT_MIGRATION_VERSION = '2';

export const LEGACY_SECURE_KEY_MAP = [
  { oldKey: 'v2ex_web_session', newKey: 'ns2_web_session' },
] as const;

export const LEGACY_SECURE_KEYS_TO_DELETE = [
  'v2ex_personal_access_token',
  'v2ex_saved_token_accounts',
] as const;

export const LEGACY_PREF_KEY_MAP = [
  { oldKey: 'v2ex_theme_mode', newKey: 'ns2_theme_mode' },
  { oldKey: 'v2ex_view_mode', newKey: 'ns2_view_mode' },
  { oldKey: 'v2ex_reply_quote_mode', newKey: 'ns2_reply_quote_mode' },
  { oldKey: 'v2ex_font_size', newKey: 'ns2_font_size' },
  { oldKey: 'v2ex_accent_color', newKey: 'ns2_accent_color' },
  { oldKey: 'v2ex_external_link_mode', newKey: 'ns2_external_link_mode' },
  { oldKey: 'v2ex_bg_notifications_enabled', newKey: 'ns2_bg_notifications_enabled' },
  { oldKey: 'v2ex_image_service', newKey: 'ns2_image_service' },
  { oldKey: 'v2ex_moderation_v1', newKey: 'ns2_moderation_v1' },
  { oldKey: 'v2ex_eula_accepted_v1', newKey: 'ns2_eula_accepted_v2' },
  { oldKey: 'ns2_eula_accepted_v1', newKey: 'ns2_eula_accepted_v2' },
] as const;

async function rawGetSecure(key: string): Promise<string | null> {
  if (Platform.OS === 'web') {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  }
  return SecureStore.getItemAsync(key);
}

async function rawSetSecure(key: string, value: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, value);
    }
    return;
  }
  await SecureStore.setItemAsync(key, value);
}

async function rawDeleteSecure(key: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(key);
    }
    return;
  }
  await SecureStore.deleteItemAsync(key);
}

async function migrateSecureKey(oldKey: string, newKey: string): Promise<boolean> {
  try {
    const oldVal = await rawGetSecure(oldKey);
    if (oldVal === null) {
      return true;
    }

    const existingNewVal = await rawGetSecure(newKey);
    if (existingNewVal === null) {
      await rawSetSecure(newKey, oldVal);
      const verifiedVal = await rawGetSecure(newKey);
      if (verifiedVal !== oldVal) {
        logger.warn(
          `[migrations] SecureStore read-back mismatch for "${newKey}", keeping "${oldKey}"`,
        );
        return false;
      }
    }

    await rawDeleteSecure(oldKey);
    return true;
  } catch (err) {
    logger.warn(`[migrations] Failed to migrate SecureStore key "${oldKey}" -> "${newKey}":`, err);
    return false;
  }
}

async function migratePrefKey(oldKey: string, newKey: string): Promise<boolean> {
  try {
    const oldVal = await AsyncStorage.getItem(oldKey);
    if (oldVal === null) {
      return true;
    }

    const existingNewVal = await AsyncStorage.getItem(newKey);
    if (existingNewVal === null) {
      await AsyncStorage.setItem(newKey, oldVal);
      const verifiedVal = await AsyncStorage.getItem(newKey);
      if (verifiedVal !== oldVal) {
        logger.warn(
          `[migrations] AsyncStorage read-back mismatch for "${newKey}", keeping "${oldKey}"`,
        );
        return false;
      }
    }

    await AsyncStorage.removeItem(oldKey);
    return true;
  } catch (err) {
    logger.warn(`[migrations] Failed to migrate AsyncStorage key "${oldKey}" -> "${newKey}":`, err);
    return false;
  }
}

async function runMigrations(): Promise<void> {
  try {
    const version = await AsyncStorage.getItem(MIGRATION_VERSION_KEY);
    if (version === CURRENT_MIGRATION_VERSION) {
      return;
    }

    let allSucceeded = true;

    // 1. SecureStore: 迁移会话键，并清理已废弃的 Token 键
    for (const { oldKey, newKey } of LEGACY_SECURE_KEY_MAP) {
      const ok = await migrateSecureKey(oldKey, newKey);
      if (!ok) {
        allSucceeded = false;
      }
    }

    for (const obsoleteKey of LEGACY_SECURE_KEYS_TO_DELETE) {
      try {
        await rawDeleteSecure(obsoleteKey);
      } catch (err) {
        logger.warn(`[migrations] Failed to delete legacy SecureStore key "${obsoleteKey}":`, err);
        allSucceeded = false;
      }
    }

    // 2. AsyncStorage: 扫描所有键，同时迁移旧键本身及其分账号键（oldKey::*）
    const allKeys = await AsyncStorage.getAllKeys();
    for (const key of allKeys) {
      for (const { oldKey, newKey } of LEGACY_PREF_KEY_MAP) {
        if (key === oldKey) {
          const ok = await migratePrefKey(oldKey, newKey);
          if (!ok) allSucceeded = false;
          break;
        }
        const scopedPrefix = `${oldKey}::`;
        if (key.startsWith(scopedPrefix)) {
          const suffix = key.slice(oldKey.length);
          const ok = await migratePrefKey(key, `${newKey}${suffix}`);
          if (!ok) allSucceeded = false;
          break;
        }
      }
    }

    if (allSucceeded) {
      await AsyncStorage.setItem(MIGRATION_VERSION_KEY, CURRENT_MIGRATION_VERSION);
    }
  } catch (err) {
    // 迁移失败绝不中断应用启动
    logger.warn('[migrations] Storage migration failed:', err);
  }
}

let migrationPromise: Promise<void> | null = null;

/**
 * 模块级幂等迁移入口。
 * storage.ts 内所有读写函数均会先 await ensureMigrated()，
 * 确保在 AuthProvider / ThemeProvider 等任何模块读取持久化数据前完成一次性迁移。
 */
export function ensureMigrated(): Promise<void> {
  if (!migrationPromise) {
    migrationPromise = runMigrations();
  }
  return migrationPromise;
}

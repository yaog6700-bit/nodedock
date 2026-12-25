import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import {
  ensureMigrated,
  LEGACY_SECURE_KEY_MAP,
  LEGACY_SECURE_KEYS_TO_DELETE,
} from '@/store/migrations';
import { logger } from '@/utils/logger';

export const STORAGE_KEYS = {
  WEB_SESSION: 'ns2_web_session',
  THEME_MODE: 'ns2_theme_mode',
  VIEW_MODE: 'ns2_view_mode',
  SHOW_TOPIC_PREVIEW: 'ns2_show_topic_preview',
  REPLY_QUOTE_MODE: 'ns2_reply_quote_mode',
  REPLY_SORT_ORDER: 'ns2_reply_sort_order_v1',
  FONT_SIZE: 'ns2_font_size',
  ACCENT_COLOR: 'ns2_accent_color',
  EXTERNAL_LINK_MODE: 'ns2_external_link_mode',
  SHOW_HOT_TOPICS: 'ns2_show_hot_topics',
  CONTENT_IMAGE_MODE: 'ns2_content_image_mode',
  BG_NOTIFICATIONS_ENABLED: 'ns2_bg_notifications_enabled',
  NOTIFY_QUIET_HOURS_ENABLED: 'ns2_notify_quiet_hours_enabled',
  NOTIFY_QUIET_HOURS_START_MINUTES: 'ns2_notify_quiet_hours_start_minutes',
  NOTIFY_QUIET_HOURS_END_MINUTES: 'ns2_notify_quiet_hours_end_minutes',
  AUTO_CHECKIN_ENABLED: 'ns2_auto_checkin_enabled',
  AUTO_CHECKIN_RANDOM: 'ns2_auto_checkin_random',
  AUTO_CHECKIN_LAST_UTC_DATE: 'ns2_auto_checkin_last_date',
  NODE_TOPICS_WIDGET_CACHE: 'ns2_node_topics_widget_cache_v1',
  LAST_NOTIFIED_ID: 'ns2_last_notified_id',
  LAST_NOTIFIED_UNREAD_COUNT: 'ns2_last_notified_unread_count',
  SEARCH_HISTORY: 'ns2_search_history',
  CREATE_TOPIC_DRAFT: 'ns2_create_topic_draft_v1',
  REPLY_DRAFTS: 'ns2_reply_drafts_v1',
  READING_POSITIONS: 'ns2_reading_positions_v1',
  TITLE_FILTER_RULES: 'ns2_title_filter_rules_v1',
  IMAGE_WIFI_ONLY: 'ns2_image_wifi_only_v1',
  CLIPBOARD_LINK_DETECT: 'ns2_clipboard_link_detect_v1',
  READ_LATER: 'ns2_read_later_v1',
  LIST_SWIPE_ACTIONS: 'ns2_list_swipe_actions_v2',
  SILENT_CHALLENGE_VERIFY: 'ns2_silent_challenge_verify_v1',
  IMAGE_CACHE_LIMIT_MB: 'ns2_image_cache_limit_mb_v1',
  SHOW_PINNED_TOPICS: 'ns2_show_pinned_topics_v1',
  AUTO_MINIMIZE_TAB_BAR: 'ns2_auto_minimize_tab_bar_v1',
  NODE_SORT_PREFS: 'ns2_node_sort_prefs_v1',
  MEMBER_META_CACHE: 'ns2_member_meta_cache_v1',
  USER_TAGS: 'ns2_user_tags_v1',
  LOCAL_UPLOADED_AVATARS: 'ns2_local_uploaded_avatars_v1',
  CLIENT_BADGE_STAMP: 'ns2_client_badge_stamp_v1',
  CLIENT_BADGE_USERS: 'ns2_client_badge_users_v1',
  LUCKY_DRAWS: 'ns2_lucky_draws_v1',
  HOLIDAY_EFFECTS: 'ns2_holiday_effects_v1',
  HOLIDAY_LAST_GREET_DAY: 'ns2_holiday_last_greet_day_v1',
  KEYWORD_ALERT_ENABLED: 'ns2_keyword_alert_enabled_v1',
  KEYWORD_ALERT_KEYWORDS: 'ns2_keyword_alert_keywords_v1',
  KEYWORD_ALERT_NODES: 'ns2_keyword_alert_nodes_v1',
  KEYWORD_ALERT_HIGHLIGHT: 'ns2_keyword_alert_highlight_v1',
  KEYWORD_ALERT_LAST_TOPIC_ID: 'ns2_keyword_alert_last_topic_id_v1',
  KEYWORD_ALERT_LAST_CHECK_AT: 'ns2_keyword_alert_last_check_at_v1',
  KEYWORD_ALERT_NOTIFIED_IDS: 'ns2_keyword_alert_notified_ids_v1',
  BROWSING_HISTORY: 'ns2_browsing_history_v1',
  RECENT_VISITED_NODES: 'ns2_recent_visited_nodes_v1',
  HOME_TABS: 'ns2_home_tabs_v1',
  HOME_DEFAULT_TAB: 'ns2_home_default_tab_v1',
  IMAGE_SERVICE: 'ns2_image_service',
  NODEIMAGE_API_KEY: 'ns2_nodeimage_api_key',
  MODERATION: 'ns2_moderation_v1',
  EULA_ACCEPTED: 'ns2_eula_accepted_v2',
  FIRST_LAUNCH_AT: 'ns2_first_launch_at',
  STORE_REVIEW_PROMPTED: 'ns2_store_review_prompted_v1',
  PROFILE_COVER_COLOR: 'ns2_profile_cover_color_v1',
} as const;

export async function getSecureItem(key: string): Promise<string | null> {
  await ensureMigrated();
  if (Platform.OS === 'web') {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch (err) {
      logger.warn(`[storage] Failed to read web secure item "${key}":`, err);
      return null;
    }
  }
  try {
    return await SecureStore.getItemAsync(key);
  } catch (err) {
    logger.warn(`[storage] Failed to read secure item "${key}":`, err);
    return null;
  }
}

export async function setSecureItem(key: string, value: string): Promise<boolean> {
  await ensureMigrated();
  if (Platform.OS === 'web') {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, value);
        return true;
      }
      return false;
    } catch (err) {
      logger.warn(`[storage] Failed to write web secure item "${key}":`, err);
      return false;
    }
  }
  try {
    await SecureStore.setItemAsync(key, value);
    return true;
  } catch (err) {
    logger.warn(`[storage] Failed to write secure item "${key}":`, err);
    return false;
  }
}

export async function deleteSecureItem(key: string): Promise<void> {
  await ensureMigrated();
  if (Platform.OS === 'web') {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(key);
      }
    } catch (err) {
      logger.warn(`[storage] Failed to delete web secure item "${key}":`, err);
    }
    return;
  }
  try {
    await SecureStore.deleteItemAsync(key);
  } catch (err) {
    logger.warn(`[storage] Failed to delete secure item "${key}":`, err);
  }
}

export async function getPrefItem(key: string): Promise<string | null> {
  await ensureMigrated();
  try {
    return await AsyncStorage.getItem(key);
  } catch (err) {
    logger.warn(`[storage] Failed to read pref item "${key}":`, err);
    return null;
  }
}

export async function setPrefItem(key: string, value: string): Promise<void> {
  await ensureMigrated();
  try {
    await AsyncStorage.setItem(key, value);
  } catch (err) {
    logger.warn(`[storage] Failed to write pref item "${key}":`, err);
  }
}

export async function deletePrefItem(key: string): Promise<void> {
  await ensureMigrated();
  try {
    await AsyncStorage.removeItem(key);
  } catch (err) {
    logger.warn(`[storage] Failed to delete pref item "${key}":`, err);
  }
}

export function scopedPrefKey(baseKey: string, accountKey: string): string {
  return `${baseKey}::${accountKey}`;
}

export async function getScopedPrefItem(
  baseKey: string,
  accountKey: string,
): Promise<string | null> {
  const scoped = await getPrefItem(scopedPrefKey(baseKey, accountKey));
  if (scoped !== null) {
    return scoped;
  }
  // Only fall back to legacy unscoped keys for guest mode so distinct accounts stay isolated
  if (accountKey === 'guest') {
    return getPrefItem(baseKey);
  }
  return null;
}

export async function setScopedPrefItem(
  baseKey: string,
  accountKey: string,
  value: string,
): Promise<void> {
  await setPrefItem(scopedPrefKey(baseKey, accountKey), value);
}

export async function clearAllStorage(): Promise<void> {
  await ensureMigrated();
  await Promise.all([
    deleteSecureItem(STORAGE_KEYS.WEB_SESSION),
    ...LEGACY_SECURE_KEY_MAP.map(({ oldKey }) => deleteSecureItem(oldKey)),
    ...LEGACY_SECURE_KEYS_TO_DELETE.map((oldKey) => deleteSecureItem(oldKey)),
  ]);

  try {
    await AsyncStorage.clear();
  } catch (err) {
    logger.warn('[storage] Failed to clear AsyncStorage:', err);
  }
}

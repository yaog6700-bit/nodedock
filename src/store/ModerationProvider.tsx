import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { useAuth } from '@/store/AuthProvider';
import {
  EMPTY_MODERATION_STATE,
  isTopicModeratedSnapshot,
  loadModerationSnapshot,
  sanitizeModerationState,
  setTitleFilterSnapshot,
  syncModerationSnapshot,
  type BlockedUserRecord,
  type HiddenTopicRecord,
  type ModerationState,
} from '@/store/moderationSnapshot';
import {
  deletePrefItem,
  getPrefItem,
  getScopedPrefItem,
  setPrefItem,
  setScopedPrefItem,
  STORAGE_KEYS,
} from '@/store/storage';
import {
  compileTitleFilters,
  MAX_TITLE_FILTER_RULES,
  sanitizeTitleFilterRules,
  validateTitleFilterPattern,
  type TitleFilterRule,
} from '@/utils/titleFilter';

export { isTopicModeratedSnapshot, loadModerationSnapshot };
export type { BlockedUserRecord, HiddenTopicRecord };

interface ModerationContextValue {
  blockedUsers: BlockedUserRecord[];
  hiddenTopics: HiddenTopicRecord[];
  hiddenReplyIds: number[];
  eulaAccepted: boolean;
  isLoaded: boolean;
  isUserBlocked: (username?: string | null) => boolean;
  isTopicHidden: (topicId: number) => boolean;
  isReplyHidden: (replyId: number) => boolean;
  blockUser: (username: string) => Promise<void>;
  unblockUser: (username: string) => Promise<void>;
  hideTopic: (topicId: number, title?: string) => Promise<void>;
  unhideTopic: (topicId: number) => Promise<void>;
  hideReply: (replyId: number) => Promise<void>;
  acceptEula: () => Promise<void>;
  resetEula: () => Promise<void>;
  clearAllModeration: () => Promise<void>;
  /** 当前账号的标题正则屏蔽规则。 */
  titleFilterRules: TitleFilterRule[];
  /** 无效（无法编译）的规则原文，界面上标红提示。 */
  invalidTitleFilterPatterns: string[];
  isTitleBlocked: (title?: string | null) => boolean;
  /** 添加规则；返回错误信息，成功返回 null。 */
  addTitleFilterRule: (pattern: string) => Promise<string | null>;
  removeTitleFilterRule: (pattern: string) => Promise<void>;
}

const ModerationContext = createContext<ModerationContextValue>({
  ...EMPTY_MODERATION_STATE,
  eulaAccepted: false,
  isLoaded: false,
  isUserBlocked: () => false,
  isTopicHidden: () => false,
  isReplyHidden: () => false,
  blockUser: async () => {},
  unblockUser: async () => {},
  hideTopic: async () => {},
  unhideTopic: async () => {},
  hideReply: async () => {},
  acceptEula: async () => {},
  resetEula: async () => {},
  clearAllModeration: async () => {},
  titleFilterRules: [],
  invalidTitleFilterPatterns: [],
  isTitleBlocked: () => false,
  addTitleFilterRule: async () => null,
  removeTitleFilterRule: async () => {},
});

export function ModerationProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<ModerationState>(EMPTY_MODERATION_STATE);
  const stateRef = useRef<ModerationState>(EMPTY_MODERATION_STATE);
  const persistQueueRef = useRef<Promise<void>>(Promise.resolve());
  const mutatedBeforeLoadRef = useRef(false);
  const clearedBeforeLoadRef = useRef(false);
  const eulaMutatedRef = useRef(false);
  const [eulaAccepted, setEulaAccepted] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const { accountKey } = useAuth();
  const [titleRuleState, setTitleRuleState] = useState<{
    accountKey: string;
    rules: TitleFilterRule[];
  } | null>(null);
  const titleFilterRules = useMemo(
    () => (titleRuleState?.accountKey === accountKey ? titleRuleState.rules : []),
    [titleRuleState, accountKey],
  );
  // 只在规则变化时编译一次
  const compiledTitleFilter = useMemo(
    () => compileTitleFilters(titleFilterRules),
    [titleFilterRules],
  );

  useEffect(() => {
    setTitleFilterSnapshot(compiledTitleFilter);
  }, [compiledTitleFilter]);

  useEffect(() => {
    let active = true;
    (async () => {
      let rules: TitleFilterRule[] = [];
      try {
        const raw = await getScopedPrefItem(STORAGE_KEYS.TITLE_FILTER_RULES, accountKey);
        rules = raw ? sanitizeTitleFilterRules(JSON.parse(raw)) : [];
      } catch {
        rules = [];
      }
      if (active) setTitleRuleState({ accountKey, rules });
    })();
    return () => {
      active = false;
    };
  }, [accountKey]);

  const persistTitleRules = useCallback(
    async (next: TitleFilterRule[]) => {
      setTitleRuleState({ accountKey, rules: next });
      await setScopedPrefItem(STORAGE_KEYS.TITLE_FILTER_RULES, accountKey, JSON.stringify(next));
    },
    [accountKey],
  );

  const addTitleFilterRule = useCallback(
    async (pattern: string) => {
      const error = validateTitleFilterPattern(pattern);
      if (error) return error;
      const trimmed = pattern.trim();
      if (titleFilterRules.some((rule) => rule.pattern === trimmed)) return '这条规则已存在';
      if (titleFilterRules.length >= MAX_TITLE_FILTER_RULES) {
        return `最多保存 ${MAX_TITLE_FILTER_RULES} 条规则`;
      }
      await persistTitleRules([{ pattern: trimmed, createdAt: Date.now() }, ...titleFilterRules]);
      return null;
    },
    [titleFilterRules, persistTitleRules],
  );

  const removeTitleFilterRule = useCallback(
    async (pattern: string) => {
      await persistTitleRules(titleFilterRules.filter((rule) => rule.pattern !== pattern));
    },
    [titleFilterRules, persistTitleRules],
  );

  const isTitleBlocked = useCallback(
    (title?: string | null) => compiledTitleFilter.test(title),
    [compiledTitleFilter],
  );

  const enqueueModerationPersist = useCallback((serialized: string) => {
    const writeTask = persistQueueRef.current.then(
      () => setPrefItem(STORAGE_KEYS.MODERATION, serialized),
      () => setPrefItem(STORAGE_KEYS.MODERATION, serialized),
    );
    persistQueueRef.current = writeTask.then(
      () => undefined,
      () => undefined,
    );
    return writeTask;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [rawMod, rawEula] = await Promise.all([
          getPrefItem(STORAGE_KEYS.MODERATION),
          getPrefItem(STORAGE_KEYS.EULA_ACCEPTED),
        ]);
        if (!active) return;
        const parsed = rawMod
          ? sanitizeModerationState(JSON.parse(rawMod))
          : EMPTY_MODERATION_STATE;
        if (clearedBeforeLoadRef.current) {
          // 启动加载前用户已手动清空，不回填旧记录
        } else if (mutatedBeforeLoadRef.current) {
          const cur = stateRef.current;
          const seenUsers = new Set(cur.blockedUsers.map((u) => u.username.toLowerCase()));
          const seenTopics = new Set(cur.hiddenTopics.map((t) => t.id));
          const seenReplies = new Set(cur.hiddenReplyIds);
          const merged: ModerationState = {
            blockedUsers: [
              ...cur.blockedUsers,
              ...parsed.blockedUsers.filter((u) => !seenUsers.has(u.username.toLowerCase())),
            ],
            hiddenTopics: [
              ...cur.hiddenTopics,
              ...parsed.hiddenTopics.filter((t) => !seenTopics.has(t.id)),
            ],
            hiddenReplyIds: [
              ...cur.hiddenReplyIds,
              ...parsed.hiddenReplyIds.filter((id) => !seenReplies.has(id)),
            ],
          };
          stateRef.current = merged;
          syncModerationSnapshot(merged);
          setState(merged);
          void enqueueModerationPersist(JSON.stringify(merged));
        } else {
          stateRef.current = parsed;
          syncModerationSnapshot(parsed);
          setState(parsed);
        }
        if (!eulaMutatedRef.current) {
          setEulaAccepted(rawEula === 'true');
        }
      } catch {
        if (active && !mutatedBeforeLoadRef.current) {
          stateRef.current = EMPTY_MODERATION_STATE;
          syncModerationSnapshot(EMPTY_MODERATION_STATE);
          setState(EMPTY_MODERATION_STATE);
        }
      } finally {
        if (active) {
          setIsLoaded(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [enqueueModerationPersist]);

  const applyModerationUpdate = useCallback(
    async (updater: (prev: ModerationState) => ModerationState, isClear = false) => {
      const prev = stateRef.current;
      const next = updater(prev);
      if (next === prev && !isClear) return;
      mutatedBeforeLoadRef.current = true;
      if (isClear) {
        clearedBeforeLoadRef.current = true;
      }
      stateRef.current = next;
      syncModerationSnapshot(next);
      setState(next);
      await enqueueModerationPersist(JSON.stringify(next));
    },
    [enqueueModerationPersist],
  );

  const blockedUserSet = useMemo(
    () => new Set(state.blockedUsers.map((u) => u.username.toLowerCase())),
    [state.blockedUsers],
  );

  const hiddenTopicSet = useMemo(
    () => new Set(state.hiddenTopics.map((t) => t.id)),
    [state.hiddenTopics],
  );

  const hiddenReplySet = useMemo(() => new Set(state.hiddenReplyIds), [state.hiddenReplyIds]);

  const isUserBlocked = useCallback(
    (username?: string | null) => {
      if (!username) return false;
      return blockedUserSet.has(username.trim().toLowerCase());
    },
    [blockedUserSet],
  );

  const isTopicHidden = useCallback(
    (topicId: number) => hiddenTopicSet.has(topicId),
    [hiddenTopicSet],
  );

  const isReplyHidden = useCallback(
    (replyId: number) => hiddenReplySet.has(replyId),
    [hiddenReplySet],
  );

  const blockUser = useCallback(
    async (username: string) => {
      const trimmed = username.trim();
      if (!trimmed) return;
      const lower = trimmed.toLowerCase();
      await applyModerationUpdate((prev) => {
        if (prev.blockedUsers.some((u) => u.username.toLowerCase() === lower)) return prev;
        return {
          ...prev,
          blockedUsers: [{ username: trimmed, blockedAt: Date.now() }, ...prev.blockedUsers],
        };
      });
    },
    [applyModerationUpdate],
  );

  const unblockUser = useCallback(
    async (username: string) => {
      const lower = username.trim().toLowerCase();
      await applyModerationUpdate((prev) => {
        const nextUsers = prev.blockedUsers.filter((u) => u.username.toLowerCase() !== lower);
        if (nextUsers.length === prev.blockedUsers.length) return prev;
        return { ...prev, blockedUsers: nextUsers };
      });
    },
    [applyModerationUpdate],
  );

  const hideTopic = useCallback(
    async (topicId: number, title?: string) => {
      if (topicId <= 0) return;
      await applyModerationUpdate((prev) => {
        if (prev.hiddenTopics.some((t) => t.id === topicId)) return prev;
        return {
          ...prev,
          hiddenTopics: [{ id: topicId, title, hiddenAt: Date.now() }, ...prev.hiddenTopics],
        };
      });
    },
    [applyModerationUpdate],
  );

  const unhideTopic = useCallback(
    async (topicId: number) => {
      await applyModerationUpdate((prev) => {
        const nextTopics = prev.hiddenTopics.filter((t) => t.id !== topicId);
        if (nextTopics.length === prev.hiddenTopics.length) return prev;
        return { ...prev, hiddenTopics: nextTopics };
      });
    },
    [applyModerationUpdate],
  );

  const hideReply = useCallback(
    async (replyId: number) => {
      if (replyId <= 0) return;
      await applyModerationUpdate((prev) => {
        if (prev.hiddenReplyIds.includes(replyId)) return prev;
        return {
          ...prev,
          hiddenReplyIds: [replyId, ...prev.hiddenReplyIds],
        };
      });
    },
    [applyModerationUpdate],
  );

  const acceptEula = useCallback(async () => {
    eulaMutatedRef.current = true;
    setEulaAccepted(true);
    await setPrefItem(STORAGE_KEYS.EULA_ACCEPTED, 'true');
  }, []);

  const resetEula = useCallback(async () => {
    eulaMutatedRef.current = true;
    setEulaAccepted(false);
    await deletePrefItem(STORAGE_KEYS.EULA_ACCEPTED);
  }, []);

  const clearAllModeration = useCallback(async () => {
    await applyModerationUpdate(() => EMPTY_MODERATION_STATE, true);
  }, [applyModerationUpdate]);

  const value = useMemo<ModerationContextValue>(
    () => ({
      blockedUsers: state.blockedUsers,
      hiddenTopics: state.hiddenTopics,
      hiddenReplyIds: state.hiddenReplyIds,
      eulaAccepted,
      isLoaded,
      isUserBlocked,
      isTopicHidden,
      isReplyHidden,
      blockUser,
      unblockUser,
      hideTopic,
      unhideTopic,
      hideReply,
      acceptEula,
      resetEula,
      clearAllModeration,
      titleFilterRules,
      invalidTitleFilterPatterns: compiledTitleFilter.invalidPatterns,
      isTitleBlocked,
      addTitleFilterRule,
      removeTitleFilterRule,
    }),
    [
      state.blockedUsers,
      state.hiddenTopics,
      state.hiddenReplyIds,
      eulaAccepted,
      isLoaded,
      isUserBlocked,
      isTopicHidden,
      isReplyHidden,
      blockUser,
      unblockUser,
      hideTopic,
      unhideTopic,
      hideReply,
      acceptEula,
      resetEula,
      clearAllModeration,
      titleFilterRules,
      compiledTitleFilter.invalidPatterns,
      isTitleBlocked,
      addTitleFilterRule,
      removeTitleFilterRule,
    ],
  );

  return <ModerationContext.Provider value={value}>{children}</ModerationContext.Provider>;
}

export function useModeration() {
  return useContext(ModerationContext);
}

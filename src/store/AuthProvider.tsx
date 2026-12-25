import { useQueryClient } from '@tanstack/react-query';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { auth, members } from '@/api/api';
import { clearNativeCookies, configureApiClient, WEB_USER_AGENT } from '@/api/client';
import { DEFAULT_API_HOST, type ApiHost } from '@/api/config';
import type { BalanceInfo } from '@/api/parsers';
import { queryKeys } from '@/api/queryKeys';
import type { AuthMode, Member, RateLimitInfo, WebSession } from '@/api/types';
import { isWithinUnreadMutationCooldown } from '@/api/unreadCooldown';
import { invalidatePostPageCache } from '@/api/web';
import {
  clearNotificationTrackingState,
  disableBackgroundNotifications,
} from '@/services/backgroundNotifications';
import {
  clearAllStorage,
  deleteSecureItem,
  getSecureItem,
  setSecureItem,
  STORAGE_KEYS,
} from '@/store/storage';
import { clearHomeSnapshot } from '@/utils/homeSnapshotCache';
import { clearUserListsSnapshot } from '@/utils/userListsSnapshotCache';
import { logger } from '@/utils/logger';
import { syncNativeLaunchAccount } from '@/utils/cookieBridge';
import {
  preserveVersionedAvatarUrl,
  sanitizePersistedSessionAvatarUrl,
} from '@/utils/memberProfilePolicy';
import { refreshNodeSeekCookieCache } from '@/utils/nodeseekImage';
import { toastError } from '@/utils/toast';

interface AuthContextValue {
  webSession: WebSession | null;
  accountKey: string;
  hasWebSession: boolean;
  webSessionExpired: boolean;
  authMode: AuthMode;
  isAuthenticated: boolean;
  isHydrated: boolean;
  host: ApiHost;
  rateLimit: RateLimitInfo | null;
  loginWithWebSession: (session: Omit<WebSession, 'loggedInAt'>) => Promise<Member>;
  updateSessionAvatar: (avatarUrl: string) => Promise<void>;
  logout: () => Promise<void>;
  resetAppAuth: () => Promise<void>;
  setHost: (nextHost: ApiHost) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  webSession: null,
  accountKey: 'guest',
  hasWebSession: false,
  webSessionExpired: false,
  authMode: 'guest',
  isAuthenticated: false,
  isHydrated: false,
  host: DEFAULT_API_HOST,
  rateLimit: null,
  loginWithWebSession: async () => {
    throw new Error('AuthProvider not mounted');
  },
  updateSessionAvatar: async () => {},
  logout: async () => {},
  resetAppAuth: async () => {},
  setHost: async () => {},
});

const SESSION_PERSIST_DEBOUNCE_MS = 500;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [webSession, setWebSession] = useState<WebSession | null>(null);
  const [webSessionExpired, setWebSessionExpired] = useState(false);
  const webSessionRef = useRef<WebSession | null>(null);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const inflightPersistRef = useRef<Promise<void> | null>(null);
  const sessionMutationSeqRef = useRef(0);
  const loggingOutRef = useRef<Promise<void> | null>(null);
  const [host, setHostState] = useState<ApiHost>(DEFAULT_API_HOST);
  const [isHydrated, setIsHydrated] = useState(false);
  const [rateLimit, setRateLimit] = useState<RateLimitInfo | null>(null);

  const cancelPendingSessionPersist = useCallback(() => {
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
  }, []);

  const scheduleSessionPersist = useCallback(() => {
    cancelPendingSessionPersist();
    const scheduledSeq = sessionMutationSeqRef.current;
    persistTimerRef.current = setTimeout(() => {
      persistTimerRef.current = null;
      if (sessionMutationSeqRef.current !== scheduledSeq) return;
      const latest = webSessionRef.current;
      if (!latest) return;
      const writeSeq = sessionMutationSeqRef.current;
      const writeTask = setSecureItem(STORAGE_KEYS.WEB_SESSION, JSON.stringify(latest)).then(
        (ok) => {
          if (sessionMutationSeqRef.current !== writeSeq) {
            if (!webSessionRef.current) {
              void deleteSecureItem(STORAGE_KEYS.WEB_SESSION);
            }
            return;
          }
          if (!ok) {
            toastError('保存登录状态失败', '本地安全存储写入异常，重启应用后可能需要重新登录');
          }
        },
      );
      const tracked = writeTask.finally(() => {
        if (inflightPersistRef.current === tracked) {
          inflightPersistRef.current = null;
        }
      });
      inflightPersistRef.current = tracked;
    }, SESSION_PERSIST_DEBOUNCE_MS);
  }, [cancelPendingSessionPersist]);

  const logout = useCallback(async () => {
    if (loggingOutRef.current) {
      return loggingOutRef.current;
    }

    const hadWebSession = Boolean(webSession);
    const cachedOnce = webSession?.once;

    const task = (async () => {
      sessionMutationSeqRef.current += 1;
      try {
        cancelPendingSessionPersist();
        // 先清空会话并卸载后台隐藏的 NodeSeekWebActionHost WebView，防止清 Cookie 期间隐藏 WebView 仍持有或回写旧会话
        webSessionRef.current = null;
        setWebSession(null);
        setWebSessionExpired(false);
        configureApiClient({ webSession: null });
        await queryClient.cancelQueries();
        if (hadWebSession) {
          await auth.signout(cachedOnce);
        } else {
          await clearNativeCookies();
        }
      } catch (err) {
        // 远端登出或清 Cookie 失败时仍继续清理本地凭证，属于安全兜底
        logger.warn('[AuthProvider] Remote signout failed during logout:', err);
      } finally {
        cancelPendingSessionPersist();
        if (inflightPersistRef.current) {
          await inflightPersistRef.current.catch(() => undefined);
        }
        await Promise.allSettled([
          deleteSecureItem(STORAGE_KEYS.WEB_SESSION),
          clearNotificationTrackingState(),
          clearNativeCookies(),
          clearHomeSnapshot(),
          clearUserListsSnapshot(),
        ]);
        webSessionRef.current = null;
        setWebSession(null);
        setWebSessionExpired(false);
        configureApiClient({ webSession: null });
        queryClient.clear();
        loggingOutRef.current = null;
      }
    })();

    loggingOutRef.current = task;
    return task;
  }, [cancelPendingSessionPersist, queryClient, webSession]);

  useEffect(() => {
    let active = true;

    configureApiClient({
      onRateLimit: (info) => setRateLimit(info),
      onWebSessionExpired: () => {
        setWebSessionExpired(true);
      },
      onWebSessionActive: () => {
        setWebSessionExpired(false);
        void queryClient.invalidateQueries({ queryKey: queryKeys.checkinStatus() });
        void queryClient.invalidateQueries({ queryKey: queryKeys.balance() });
      },
      onAccountObserved: (observed) => {
        if (observed.coin !== undefined || observed.rank !== undefined) {
          queryClient.setQueryData<BalanceInfo | null>(queryKeys.balance(), (prev) => {
            const coin = observed.coin ?? prev?.coin ?? prev?.bronze ?? 0;
            const rank = observed.rank ?? prev?.rank ?? prev?.silver ?? 0;
            const stardust = observed.stardust ?? prev?.stardust ?? prev?.gold ?? 0;
            const keepOptimisticUnread =
              isWithinUnreadMutationCooldown() &&
              prev?.unreadNotifications !== undefined &&
              (observed.unreadCount ?? 0) > prev.unreadNotifications;
            return {
              gold: stardust,
              silver: rank,
              bronze: coin,
              rank,
              coin,
              stardust,
              unreadNotifications: keepOptimisticUnread
                ? prev?.unreadNotifications
                : (observed.unreadCount ?? prev?.unreadNotifications),
            };
          });
        }
        const prev = webSessionRef.current;
        if (
          prev &&
          (prev.uid !== observed.uid ||
            prev.rank !== observed.rank ||
            prev.coin !== observed.coin ||
            prev.stardust !== observed.stardust)
        ) {
          const updated: WebSession = {
            ...prev,
            uid: observed.uid || prev.uid,
            avatar: preserveVersionedAvatarUrl(prev.avatar, observed.avatar),
            rank: observed.rank ?? prev.rank,
            coin: observed.coin ?? prev.coin,
            stardust: observed.stardust ?? prev.stardust,
            csrfToken: observed.csrfToken ?? prev.csrfToken,
            once: observed.csrfToken ?? prev.once,
          };
          webSessionRef.current = updated;
          setWebSession(updated);
          scheduleSessionPersist();
        }
      },
    });

    const hydrateStartSeq = sessionMutationSeqRef.current;
    (async () => {
      try {
        const [savedWebJson] = await Promise.all([
          getSecureItem(STORAGE_KEYS.WEB_SESSION),
          refreshNodeSeekCookieCache(),
        ]);
        if (!active || sessionMutationSeqRef.current !== hydrateStartSeq || loggingOutRef.current) {
          return;
        }

        let parsedWebSession: WebSession | null = null;
        if (savedWebJson) {
          try {
            const rawSession = JSON.parse(savedWebJson) as WebSession;
            parsedWebSession = {
              ...rawSession,
              avatar: sanitizePersistedSessionAvatarUrl(rawSession.avatar),
            };
          } catch (err) {
            logger.warn('[AuthProvider] Corrupted webSession JSON in SecureStore:', err);
            parsedWebSession = null;
          }
        }

        configureApiClient({
          webSession: parsedWebSession,
          host: DEFAULT_API_HOST,
        });

        webSessionRef.current = parsedWebSession;
        setWebSession(parsedWebSession);
        setHostState(DEFAULT_API_HOST);
      } catch (err) {
        logger.warn('[AuthProvider] Failed to hydrate auth state:', err);
      } finally {
        if (active) {
          setIsHydrated(true);
        }
      }
    })();

    return () => {
      active = false;
      cancelPendingSessionPersist();
    };
  }, [cancelPendingSessionPersist, queryClient, scheduleSessionPersist]);

  // 同步当前登录账号名与头像至原生启动星环角标缓存（未登录/退出时自动清除回退为游客圆章）
  useEffect(() => {
    if (!isHydrated) return;
    void syncNativeLaunchAccount(
      webSession?.username ?? null,
      webSession?.avatar ?? null,
      WEB_USER_AGENT,
      false,
      webSession?.uid ?? null,
    );
  }, [isHydrated, webSession?.username, webSession?.avatar, webSession?.uid]);

  const loginWithWebSession = useCallback(
    async (input: Omit<WebSession, 'loggedInAt'>): Promise<Member> => {
      if (loggingOutRef.current) {
        await loggingOutRef.current;
      }

      sessionMutationSeqRef.current += 1;
      cancelPendingSessionPersist();
      if (inflightPersistRef.current) {
        await inflightPersistRef.current.catch(() => undefined);
      }
      const nextSession: WebSession = {
        ...input,
        loggedInAt: Date.now(),
      };

      const persisted = await setSecureItem(STORAGE_KEYS.WEB_SESSION, JSON.stringify(nextSession));
      if (!persisted) {
        toastError('保存登录状态失败', '本地安全存储写入异常，重启应用后可能需要重新登录');
      }
      configureApiClient({ webSession: nextSession });
      webSessionRef.current = nextSession;
      setWebSession(nextSession);
      setWebSessionExpired(false);

      let member: Member;
      try {
        member = await members.get(nextSession.username);
      } catch (err) {
        // 登录后拉取个人资料失败时使用 session 中的基础信息兜底，不阻断登录流程
        logger.warn('[AuthProvider] Failed to fetch member profile after login:', err);
        member = {
          id: 0,
          username: nextSession.username,
          avatar: nextSession.avatar,
        };
      }

      queryClient.setQueryData(queryKeys.me(), member);
      invalidatePostPageCache();
      void queryClient.invalidateQueries({ queryKey: queryKeys.topics() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.notifications() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.balance() });
      void queryClient.invalidateQueries({ queryKey: queryKeys.checkinStatus() });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.memberTopics(nextSession.username),
      });
      void queryClient.invalidateQueries({
        queryKey: queryKeys.memberReplies(nextSession.username),
      });

      return member;
    },
    [cancelPendingSessionPersist, queryClient],
  );

  const updateSessionAvatar = useCallback(
    async (avatarUrl: string) => {
      const trimmed = sanitizePersistedSessionAvatarUrl(avatarUrl.trim()) ?? '';
      if (!trimmed) return;
      const current = webSessionRef.current;
      if (current) {
        sessionMutationSeqRef.current += 1;
        cancelPendingSessionPersist();
        if (inflightPersistRef.current) {
          await inflightPersistRef.current.catch(() => undefined);
        }
        const updated: WebSession = {
          ...current,
          avatar: trimmed,
        };
        webSessionRef.current = updated;
        setWebSession(updated);
        await setSecureItem(STORAGE_KEYS.WEB_SESSION, JSON.stringify(updated));
        await syncNativeLaunchAccount(
          updated.username,
          trimmed,
          WEB_USER_AGENT,
          true,
          updated.uid ?? null,
        );
      }
    },
    [cancelPendingSessionPersist],
  );

  const resetAppAuth = useCallback(async () => {
    if (loggingOutRef.current) {
      await loggingOutRef.current;
    }

    const cachedOnce = webSession?.once;
    const task = (async () => {
      sessionMutationSeqRef.current += 1;
      try {
        cancelPendingSessionPersist();
        webSessionRef.current = null;
        setWebSession(null);
        setWebSessionExpired(false);
        configureApiClient({
          webSession: null,
          host: DEFAULT_API_HOST,
        });
        await queryClient.cancelQueries();
        await auth.signout(cachedOnce);
      } catch (err) {
        // 重置应用时忽略远端登出错误，确保本地存储清理继续执行
        logger.warn('[AuthProvider] Remote signout failed during resetAppAuth:', err);
      } finally {
        cancelPendingSessionPersist();
        if (inflightPersistRef.current) {
          await inflightPersistRef.current.catch(() => undefined);
        }
        await Promise.allSettled([
          disableBackgroundNotifications(),
          clearAllStorage(),
          clearNativeCookies(),
          clearHomeSnapshot(),
          clearUserListsSnapshot(),
        ]);
        configureApiClient({
          webSession: null,
          host: DEFAULT_API_HOST,
        });
        webSessionRef.current = null;
        setWebSession(null);
        setWebSessionExpired(false);
        setHostState(DEFAULT_API_HOST);
        setRateLimit(null);
        queryClient.clear();
        loggingOutRef.current = null;
      }
    })();

    loggingOutRef.current = task;
    return task;
  }, [cancelPendingSessionPersist, queryClient, webSession]);

  const setHost = useCallback(
    async (_nextHost: ApiHost) => {
      setHostState(DEFAULT_API_HOST);
      configureApiClient({ host: DEFAULT_API_HOST });
      void queryClient.invalidateQueries();
    },
    [queryClient],
  );

  const hasWeb = Boolean(webSession?.username);
  const authMode: AuthMode = hasWeb ? 'web' : 'guest';
  const accountKey = webSession?.username ? `user:${webSession.username.toLowerCase()}` : 'guest';

  const value = useMemo<AuthContextValue>(
    () => ({
      webSession,
      accountKey,
      hasWebSession: hasWeb,
      webSessionExpired: hasWeb && webSessionExpired,
      authMode,
      isAuthenticated: hasWeb,
      isHydrated,
      host,
      rateLimit,
      loginWithWebSession,
      updateSessionAvatar,
      logout,
      resetAppAuth,
      setHost,
    }),
    [
      webSession,
      accountKey,
      hasWeb,
      webSessionExpired,
      authMode,
      isHydrated,
      host,
      rateLimit,
      loginWithWebSession,
      updateSessionAvatar,
      logout,
      resetAppAuth,
      setHost,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  return useContext(AuthContext);
}

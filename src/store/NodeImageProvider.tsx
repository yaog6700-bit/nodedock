import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { deleteSecureItem, getSecureItem, setSecureItem, STORAGE_KEYS } from '@/store/storage';

export const NODEIMAGE_HOME_URL = 'https://www.nodeimage.com/';
export const NODEIMAGE_CONNECT_URL = 'https://www.nodeseek.com/connect?target=NodeImage';
export const NODEIMAGE_UPLOAD_ENDPOINT = 'https://api.nodeimage.com/api/upload';

function stripSurroundingQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2) {
    if (
      (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
      return trimmed.slice(1, -1).trim();
    }
  }
  return trimmed;
}

/**
 * 1:1 复刻 nodeseek-main `NodeImageAPIKeyNormalizer.normalized`：
 * 支持直接粘贴纯 Key、`X-API-Key: xxx` 请求头行或 `Bearer xxx` 字符串。
 */
export function normalizeNodeImageApiKey(rawValue: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return '';

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const headerLine = lines.find((l) => l.toLowerCase().startsWith('x-api-key'));
  if (headerLine) {
    const sepIdx = headerLine.search(/[:=]/);
    if (sepIdx >= 0) {
      return stripSurroundingQuotes(headerLine.slice(sepIdx + 1));
    }
  }

  if (trimmed.toLowerCase().startsWith('bearer ')) {
    return stripSurroundingQuotes(trimmed.slice('bearer '.length));
  }

  return stripSurroundingQuotes(trimmed);
}

export function validateNodeImageApiKey(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = normalizeNodeImageApiKey(raw);
  if (!normalized) {
    return { valid: true, normalized: '' };
  }
  if (/\s/.test(normalized) || normalized.length < 8) {
    return {
      valid: false,
      normalized,
      error: 'API Key 格式无效，请粘贴完整的 NodeImage X-API-Key（或点击上方一键授权自动获取）',
    };
  }
  return { valid: true, normalized };
}

interface NodeImageContextValue {
  apiKey: string;
  /** Alias kept for backwards compatibility */
  clientId: string;
  isConfigured: boolean;
  isLoaded: boolean;
  setApiKey: (apiKey: string) => Promise<void>;
  clearApiKey: () => Promise<void>;
  setClientId: (apiKey: string) => Promise<void>;
  clearClientId: () => Promise<void>;
}

const NodeImageContext = createContext<NodeImageContextValue>({
  apiKey: '',
  clientId: '',
  isConfigured: false,
  isLoaded: false,
  setApiKey: async () => {},
  clearApiKey: async () => {},
  setClientId: async () => {},
  clearClientId: async () => {},
});

export function NodeImageProvider({ children }: { children: React.ReactNode }) {
  const [apiKey, setApiKeyState] = useState('');
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const saved = await getSecureItem(STORAGE_KEYS.NODEIMAGE_API_KEY);
        if (!active) return;
        setApiKeyState(normalizeNodeImageApiKey(saved ?? ''));
      } finally {
        if (active) {
          setIsLoaded(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const setApiKey = useCallback(async (raw: string) => {
    const normalized = normalizeNodeImageApiKey(raw);
    setApiKeyState(normalized);
    if (normalized) {
      await setSecureItem(STORAGE_KEYS.NODEIMAGE_API_KEY, normalized);
    } else {
      await deleteSecureItem(STORAGE_KEYS.NODEIMAGE_API_KEY);
    }
  }, []);

  const clearApiKey = useCallback(async () => {
    setApiKeyState('');
    await deleteSecureItem(STORAGE_KEYS.NODEIMAGE_API_KEY);
  }, []);

  const value = useMemo<NodeImageContextValue>(
    () => ({
      apiKey,
      clientId: apiKey,
      isConfigured: apiKey.length > 0,
      isLoaded,
      setApiKey,
      clearApiKey,
      setClientId: setApiKey,
      clearClientId: clearApiKey,
    }),
    [apiKey, isLoaded, setApiKey, clearApiKey],
  );

  return <NodeImageContext.Provider value={value}>{children}</NodeImageContext.Provider>;
}

export function useNodeImageConfig() {
  return useContext(NodeImageContext);
}

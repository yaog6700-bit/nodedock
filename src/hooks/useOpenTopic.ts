import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useCallback } from 'react';

import { prefetchTopic } from '@/api/readingQueries';
import type { TopicSummary } from '@/api/types';
import type { OpenTopicOptions } from '@/hooks/useSplitTopicPane';
import { useAuth } from '@/store/AuthProvider';

export function useOpenTopic(onSelectTopic?: (topic: TopicSummary) => void) {
  const client = useQueryClient();
  const { isHydrated, isAuthenticated, accountKey } = useAuth();

  return useCallback(
    (topic: TopicSummary | number, options?: OpenTopicOptions) => {
      if (isHydrated) {
        prefetchTopic(client, topic, { isAuthenticated, accountKey }, options);
      }
      if (typeof topic !== 'number' && onSelectTopic && !options?.floor) {
        onSelectTopic(topic);
        return;
      }
      const id = typeof topic === 'number' ? topic : topic.id;
      const floor = options?.floor;
      const params: { id: string; floor?: string } = { id: String(id) };
      if (typeof floor === 'number' && Number.isSafeInteger(floor) && floor > 0) {
        params.floor = String(floor);
      }
      router.push({ pathname: '/topic/[id]', params });
    },
    [client, isHydrated, isAuthenticated, accountKey, onSelectTopic],
  );
}

import * as Haptics from 'expo-haptics';
import { useCallback, useMemo, useState } from 'react';

import type { TopicDetail } from '@/api';
import type { DisplayRow, JumpReason } from '@/components/topic-detail/types';
import { extractOutline, formatOutlineLabel } from '@/utils/markdownOutline';
import { showActionMenu } from '@/utils/moderationActions';
import { toastInfo } from '@/utils/toast';
import { findInFloors, toPlainText, type SearchableFloor } from '@/utils/topicSearch';

interface InTopicFindOptions {
  topicId: number;
  topic: TopicDetail | undefined;
  displayRows: readonly DisplayRow[];
  hasNextPage: boolean;
  promptText: (options: {
    title: string;
    message?: string;
    placeholder?: string;
    defaultValue?: string;
    confirmLabel?: string;
    onSubmit: (value: string) => void;
  }) => void;
  requestJumpToFloor: (floor: number, reason: JumpReason) => void;
}

/** 帖内查找（只在已加载的楼层里找，按楼层跳转）和目录。 */
export function useInTopicFind({
  topicId,
  topic,
  displayRows,
  hasNextPage,
  promptText,
  requestJumpToFloor,
}: InTopicFindOptions) {
  const [findState, setFindState] = useState<{ query: string; index: number } | null>(null);
  const [prevTopicId, setPrevTopicId] = useState(topicId);
  if (prevTopicId !== topicId) {
    setPrevTopicId(topicId);
    setFindState(null);
  }
  const opUsername = topic?.member?.username;

  const buildSearchableFloors = useCallback((): SearchableFloor[] => {
    const floors: SearchableFloor[] = [];
    if (topic) {
      floors.push({
        floor: 0,
        text: `${topic.title ?? ''}\n${topic.content || topic.contentRendered || ''}`,
        author: topic.member?.username,
      });
    }
    for (const row of displayRows) {
      floors.push({
        floor: row.floor,
        text: row.reply.rawMarkdown || row.reply.content || row.reply.contentRendered || '',
        author: row.reply.member.username,
      });
    }
    return floors;
  }, [displayRows, topic]);

  const findMatches = useMemo(
    () => (findState ? findInFloors(buildSearchableFloors(), findState.query) : []),
    [buildSearchableFloors, findState],
  );
  const clampedFindState = useMemo(() => {
    if (!findState) return null;
    const clampedIndex =
      findMatches.length > 0 ? Math.min(Math.max(0, findState.index), findMatches.length - 1) : 0;
    return clampedIndex === findState.index
      ? findState
      : { query: findState.query, index: clampedIndex };
  }, [findMatches.length, findState]);
  const activeFindMatch =
    clampedFindState && findMatches.length > 0 ? findMatches[clampedFindState.index] : undefined;

  const goToFindMatch = useCallback(
    (nextIndex: number) => {
      if (!clampedFindState || findMatches.length === 0) return;
      const index = (nextIndex + findMatches.length) % findMatches.length;
      setFindState({ query: clampedFindState.query, index });
      requestJumpToFloor(findMatches[index].floor, 'user');
    },
    [clampedFindState, findMatches, requestJumpToFloor],
  );

  const handleOpenFind = useCallback(() => {
    void Haptics.selectionAsync();
    promptText({
      title: '帖内查找',
      message: hasNextPage ? '在已加载的楼层中查找' : undefined,
      placeholder: '关键词或用户名',
      defaultValue: findState?.query,
      confirmLabel: '查找',
      onSubmit: (query) => {
        const matches = findInFloors(buildSearchableFloors(), query);
        setFindState({ query, index: 0 });
        if (matches.length > 0) {
          requestJumpToFloor(matches[0].floor, 'user');
        }
      },
    });
  }, [buildSearchableFloors, findState?.query, hasNextPage, promptText, requestJumpToFloor]);

  const closeFind = useCallback(() => setFindState(null), []);

  const handleShowOutline = useCallback(() => {
    void Haptics.selectionAsync();
    const headings = extractOutline(topic?.content, topic?.contentRendered);
    const minLevel = headings.reduce((min, h) => Math.min(min, h.level), 6);
    const opLower = opUsername?.toLowerCase();
    const opRows = displayRows
      .filter(
        (row) =>
          row.reply.isPoster ||
          Boolean(opLower && row.reply.member.username.toLowerCase() === opLower),
      )
      .slice(0, 15);
    const options = [
      ...headings.map((heading) => ({
        label: formatOutlineLabel(heading, minLevel),
        onPress: () => requestJumpToFloor(0, 'user'),
      })),
      ...opRows.map((row) => {
        const excerpt = toPlainText(row.reply.rawMarkdown || row.reply.content || '').slice(0, 18);
        return {
          label: `#${row.floor} 楼主补充：${excerpt || '（图片或附件）'}`,
          onPress: () => requestJumpToFloor(row.floor, 'user'),
        };
      }),
    ];
    if (options.length === 0) {
      toastInfo('没有可用的目录', '主楼没有标题，已加载的回复里也没有楼主补充');
      return;
    }
    showActionMenu('目录', headings.length > 0 ? '主楼标题会跳到主楼开头' : undefined, options);
  }, [displayRows, opUsername, requestJumpToFloor, topic?.content, topic?.contentRendered]);

  return {
    findState: clampedFindState,
    findMatches,
    activeFindMatch,
    goToFindMatch,
    handleOpenFind,
    closeFind,
    handleShowOutline,
  };
}

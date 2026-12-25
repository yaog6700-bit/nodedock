import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback } from 'react';
import { Alert, Keyboard, Platform, Share } from 'react-native';

import {
  NodeSeekApiError,
  type EditReplyParams,
  type EditTopicParams,
  type Reply,
  type TopicActionState,
  type TopicDetail,
  type WebSession,
} from '@/api';
import type { EditContentModalTarget } from '@/components/EditContentModal';
import { openMemberQuickCard } from '@/components/MemberQuickCardModal';
import { useTopicMenu } from '@/hooks/useTopicMenu';
import type { AppColors } from '@/theme/tokens';
import { openExternalUrl } from '@/utils/externalLink';
import {
  promptSubmitModerationReport,
  showActionMenu,
  showReportReasonSheet,
  type ActionOption,
} from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';

export interface UseTopicActionsParams {
  topicId: number;
  topic: TopicDetail | undefined;
  actionState: TopicActionState | undefined;
  colors: AppColors;
  hasWebSession: boolean;
  webSession: WebSession | null;
  editTarget: EditContentModalTarget | null;
  setEditTarget: (target: EditContentModalTarget | null) => void;
  isCollected: boolean;
  isTopicThanked: boolean;
  isTopicUpvoted?: boolean;
  isTopicChickenLegged?: boolean;
  thankedReplySet: Set<number>;
  upvotedReplySet?: Set<number>;
  chickenLeggedReplySet?: Set<number>;
  isSelfReply: (reply: Reply) => boolean;
  handleLeaveTopic: () => void;
  handleReplyToUser: (username: string, floor?: number) => void;
  refetchTopic: () => Promise<unknown>;
  refetchReplies: () => Promise<unknown>;
  hideTopic: (topicId: number, title?: string) => Promise<void>;
  hideReply: (replyId: number) => Promise<void>;
  blockUser: (username: string) => Promise<void>;
  editTopicMutation: {
    isPending: boolean;
    mutateAsync: (params: Omit<EditTopicParams, 'topicId'>) => Promise<void>;
  };
  editReplyMutation: {
    isPending: boolean;
    mutateAsync: (params: Omit<EditReplyParams, 'topicId'>) => Promise<void>;
  };
  toggleFavoriteMutation: {
    isPending: boolean;
    mutateAsync: (params: { currentlyCollected: boolean; once?: string }) => Promise<boolean>;
  };
  thankTopicMutation: {
    isPending: boolean;
    mutateAsync: (params?: { once?: string; reaction?: 'upvote' | 'chickenLeg' }) => Promise<void>;
  };
  thankReplyMutation: {
    isPending: boolean;
    mutateAsync: (params: {
      replyId: number;
      once?: string;
      currentThanks?: number;
      reaction?: 'upvote' | 'chickenLeg';
    }) => Promise<void>;
  };
  /** 阅读工具（跳到楼层、只看楼主），放在「更多」菜单最前面。 */
  readingMenuOptions?: ActionOption[];
}

export function promptWebLoginForAction(actionLabel: string) {
  Alert.alert('需要登录', `${actionLabel}需要先登录 NodeSeek 账号，是否立即前往登录？`, [
    { text: '取消', style: 'cancel' },
    {
      text: '去登录',
      onPress: () => router.push('/web-signin'),
    },
  ]);
}

export function useTopicActions({
  topicId,
  topic,
  actionState,
  colors,
  hasWebSession,
  webSession,
  editTarget,
  setEditTarget,
  isCollected,
  isTopicThanked: _isTopicThanked,
  isTopicUpvoted,
  isTopicChickenLegged,
  thankedReplySet: _thankedReplySet,
  upvotedReplySet,
  chickenLeggedReplySet,
  isSelfReply,
  handleLeaveTopic,
  handleReplyToUser,
  refetchTopic,
  refetchReplies,
  hideTopic,
  hideReply,
  blockUser,
  editTopicMutation,
  editReplyMutation,
  toggleFavoriteMutation,
  thankTopicMutation,
  thankReplyMutation,
  readingMenuOptions,
}: UseTopicActionsParams) {
  const { showTopicMenu, topicMenu } = useTopicMenu();

  const handleOpenEditReply = useCallback(
    (reply: Reply, floor: number) => {
      if (!hasWebSession) {
        Alert.alert('请先登录', '编辑回复需要先登录 NodeSeek 账号', [
          { text: '取消', style: 'cancel' },
          { text: '去登录', onPress: () => router.push('/web-signin') },
        ]);
        return;
      }
      setEditTarget({
        mode: 'reply',
        commentId: reply.id,
        floor,
        initialContent: reply.rawMarkdown ?? reply.content,
      });
    },
    [hasWebSession, setEditTarget],
  );

  const handleOpenEditTopic = useCallback(() => {
    if (!topic) return;
    if (!hasWebSession) {
      Alert.alert('请先登录', '编辑主题需要先登录 NodeSeek 账号', [
        { text: '取消', style: 'cancel' },
        { text: '去登录', onPress: () => router.push('/web-signin') },
      ]);
      return;
    }
    setEditTarget({
      mode: 'topic',
      commentId: topic.mainCommentId ?? actionState?.mainCommentId,
      floor: 0,
      initialTitle: topic.title,
      initialContent: topic.rawMarkdown ?? topic.content ?? '',
    });
  }, [actionState?.mainCommentId, hasWebSession, setEditTarget, topic]);

  const handleSubmitEdit = async (payload: { title?: string; content: string }) => {
    if (!editTarget) return;
    if (editReplyMutation.isPending || editTopicMutation.isPending) return;

    try {
      if (editTarget.mode === 'topic') {
        await editTopicMutation.mutateAsync({
          mainCommentId: editTarget.commentId,
          title: (payload.title ?? topic?.title ?? '').trim(),
          content: payload.content,
        });
        setEditTarget(null);
        Keyboard.dismiss();
        void refetchTopic();
        void refetchReplies();
        toastSuccess('主题已更新', {
          iosIcon: 'checkmark.circle.fill',
        });
      } else {
        const floor = editTarget.floor;
        const page = Math.max(1, Math.ceil(floor / (topic?.commentsPerPage ?? 10)));
        await editReplyMutation.mutateAsync({
          commentId: editTarget.commentId ?? 0,
          floor,
          page,
          content: payload.content,
        });
        setEditTarget(null);
        Keyboard.dismiss();
        void refetchReplies();
        void refetchTopic();
        toastSuccess('回复已修改', {
          iosIcon: 'checkmark.circle.fill',
        });
      }
    } catch (err) {
      if (
        err instanceof NodeSeekApiError &&
        (err.code === 'CHALLENGE_REQUIRED' || err.code === 'UNAUTHORIZED')
      ) {
        Alert.alert('需要验证登录态', err.message, [
          { text: '取消', style: 'cancel' },
          { text: '前往验证', onPress: () => router.push('/web-signin') },
        ]);
      } else {
        toastError('保存修改失败', err instanceof Error ? err.message : '请稍后重试');
      }
    }
  };

  const topicUrl = `https://www.nodeseek.com/post-${topicId}-1`;
  const topicAuthorName = topic?.member?.username;
  const isSelfTopicAuthor = Boolean(
    topic?.isMe ||
    (topicAuthorName &&
      webSession?.username &&
      topicAuthorName.toLowerCase() === webSession.username.toLowerCase()),
  );

  const handleShareTopic = () => {
    const title = topic?.title?.trim();
    void Share.share(
      Platform.OS === 'ios'
        ? {
            message: title || topicUrl,
            url: topicUrl,
          }
        : {
            title: title || undefined,
            message: title ? `${title}\n${topicUrl}` : topicUrl,
          },
    ).catch(() => {
      // User dismissed or system share sheet failed
    });
  };

  const handleCopyTopicLink = () => {
    void Clipboard.setStringAsync(topicUrl).then(() =>
      toastSuccess('已复制链接', {
        iosIcon: 'doc.on.doc.fill',
        iosIconColor: colors.brand,
      }),
    );
  };

  const handleOpenTopicInBrowser = () => {
    void openExternalUrl(topicUrl);
  };

  const handleHideCurrentTopic = () => {
    void hideTopic(topicId, topic?.title);
    toastSuccess('已隐藏该主题', {
      iosIcon: 'eye.slash.fill',
      iosIconColor: colors.brand,
    });
    handleLeaveTopic();
  };

  const handleReportTopicWithReason = (reason: string) => {
    void hideTopic(topicId, topic?.title);
    handleLeaveTopic();
    promptSubmitModerationReport({
      targetType: 'topic',
      targetId: `#${topicId}`,
      targetTitle: topic?.title,
      authorUsername: topicAuthorName,
      targetUrl: topicUrl,
      reason,
    });
  };

  const handleBlockTopicAuthor = () => {
    if (!topicAuthorName || isSelfTopicAuthor) return;
    Alert.alert(
      `屏蔽 @${topicAuthorName}`,
      '屏蔽后将立即隐藏该用户的全部主题与回复，你可随时在「设置 → 屏蔽管理」中取消屏蔽。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认屏蔽',
          style: 'destructive',
          onPress: () => {
            void blockUser(topicAuthorName);
            toastSuccess(`已屏蔽 @${topicAuthorName}`, {
              iosIcon: 'hand.raised.fill',
              iosIconColor: colors.brand,
            });
            handleLeaveTopic();
          },
        },
      ],
    );
  };

  const handleTopicMore = () => {
    const options: {
      label: string;
      destructive?: boolean;
      onPress: () => void;
    }[] = [];

    if (readingMenuOptions) {
      options.push(...readingMenuOptions);
    }

    if (isSelfTopicAuthor && topic && !topic.isLocked) {
      options.push({
        label: '编辑此主题',
        onPress: () => handleOpenEditTopic(),
      });
    }

    options.push(
      {
        label: '分享',
        onPress: handleShareTopic,
      },
      {
        label: '复制链接',
        onPress: handleCopyTopicLink,
      },
      {
        label: '在浏览器中打开',
        onPress: handleOpenTopicInBrowser,
      },
      {
        label: '举报此主题',
        onPress: () => {
          showReportReasonSheet('主题', handleReportTopicWithReason);
        },
      },
      {
        label: '隐藏此主题',
        onPress: handleHideCurrentTopic,
      },
    );

    if (topicAuthorName && !isSelfTopicAuthor) {
      options.push({
        label: `屏蔽作者 @${topicAuthorName}`,
        destructive: true,
        onPress: handleBlockTopicAuthor,
      } as (typeof options)[number]);
    }

    showTopicMenu({
      title: topic?.title ? `主题 #${topicId}` : '更多操作',
      options,
    });
  };

  const handleCopyReplyContent = (reply: Reply) => {
    void Clipboard.setStringAsync(reply.rawMarkdown ?? reply.content ?? '').then(() =>
      toastSuccess('已复制', { iosIcon: 'doc.on.doc.fill' }),
    );
  };

  const handleReportReplyWithReason = (reply: Reply, reason: string) => {
    void hideReply(reply.id);
    promptSubmitModerationReport({
      targetType: 'reply',
      targetId: `#${reply.id}（主题 #${topicId}）`,
      targetTitle: topic?.title,
      authorUsername: reply.member.username,
      targetUrl: `https://www.nodeseek.com/post-${topicId}-1#${reply.floor ?? reply.id}`,
      reason,
    });
  };

  const handleBlockReplyAuthor = (reply: Reply) => {
    const authorName = reply.member.username;
    if (!authorName || isSelfReply(reply)) return;
    Alert.alert(
      `屏蔽 @${authorName}`,
      '屏蔽后将立即隐藏该用户的全部主题与回复，你可随时在「设置 → 屏蔽管理」中取消屏蔽。',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认屏蔽',
          style: 'destructive',
          onPress: () => {
            void blockUser(authorName);
            toastSuccess(`已屏蔽 @${authorName}`, {
              iosIcon: 'hand.raised.fill',
              iosIconColor: colors.brand,
            });
          },
        },
      ],
    );
  };

  const handleReplyMore = (reply: Reply) => {
    const authorName = reply.member.username;
    const isSelfAuthor = isSelfReply(reply);

    const options: {
      label: string;
      destructive?: boolean;
      onPress: () => void;
    }[] = [];

    options.push(
      {
        label: '回复',
        onPress: () => handleReplyToUser(authorName, reply.floor),
      },
      {
        label: '复制内容',
        onPress: () => handleCopyReplyContent(reply),
      },
      {
        label: `查看 @${authorName} 资料与标签`,
        onPress: () =>
          openMemberQuickCard({
            username: authorName,
            uid: reply.member.id,
            avatar: reply.member.avatar,
            badges: reply.member.badges ?? reply.badges,
            isPro: reply.member.isPro,
            focusTagEditor: true,
          }),
      },
    );

    if (isSelfAuthor && !topic?.isLocked) {
      options.push({
        label: '编辑此回复',
        onPress: () => handleOpenEditReply(reply, reply.floor ?? 1),
      });
    }

    options.push({
      label: '举报此回复',
      onPress: () => {
        showReportReasonSheet('回复', (reason) => {
          handleReportReplyWithReason(reply, reason);
        });
      },
    });

    if (!isSelfAuthor) {
      options.push({
        label: `屏蔽用户 @${authorName}`,
        destructive: true,
        onPress: () => handleBlockReplyAuthor(reply),
      } as (typeof options)[number]);
    }

    showActionMenu(`@${authorName} 的回复`, undefined, options);
  };

  const handleToggleFavorite = async () => {
    if (!hasWebSession) {
      promptWebLoginForAction('收藏主题');
      return;
    }
    const nextCollected = !isCollected;
    void Haptics.selectionAsync();
    try {
      await toggleFavoriteMutation.mutateAsync({
        currentlyCollected: isCollected,
        once: actionState?.once,
      });
      toastSuccess(nextCollected ? '已收藏主题' : '已取消收藏', {
        iosIcon: nextCollected ? 'bookmark.fill' : 'bookmark.slash',
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(
        nextCollected ? '收藏失败' : '取消收藏失败',
        err instanceof Error ? err.message : '请稍后重试',
      );
    }
  };

  const handleThankTopic = () => {
    const alreadyUpvoted = Boolean(isTopicUpvoted ?? actionState?.isUpvoted ?? topic?.isLiked);
    const alreadyChickenLegged = Boolean(
      isTopicChickenLegged ?? actionState?.isChickenLegged ?? topic?.isChickenLegged,
    );
    if (alreadyUpvoted && alreadyChickenLegged) return;
    if (!hasWebSession) {
      promptWebLoginForAction('互动点赞');
      return;
    }

    const message = alreadyUpvoted
      ? '你已点赞过该主题，还可以继续给楼主加鸡腿：'
      : alreadyChickenLegged
        ? '你已给楼主加过鸡腿，还可以免费点赞支持：'
        : '请选择要对该主题执行的操作：';

    const buttons: {
      text: string;
      style?: 'default' | 'cancel' | 'destructive';
      onPress?: () => void;
    }[] = [{ text: '取消', style: 'cancel' }];

    if (!alreadyUpvoted) {
      buttons.push({
        text: '点赞（免费）',
        onPress: async () => {
          try {
            await thankTopicMutation.mutateAsync({
              once: actionState?.once,
              reaction: 'upvote',
            });
            toastSuccess('已点赞主题', {
              iosIcon: 'hand.thumbsup.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('点赞失败', err instanceof Error ? err.message : '请稍后重试');
          }
        },
      });
    }

    if (!alreadyChickenLegged) {
      buttons.push({
        text: '加鸡腿 🍗',
        onPress: async () => {
          try {
            await thankTopicMutation.mutateAsync({
              once: actionState?.once,
              reaction: 'chickenLeg',
            });
            toastSuccess('已给楼主加鸡腿', {
              iosIcon: 'heart.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('加鸡腿失败', err instanceof Error ? err.message : '请稍后重试');
          }
        },
      });
    }

    Alert.alert('互动支持楼主', message, buttons);
  };

  const handleThankReply = (reply: Reply) => {
    const alreadyUpvoted = Boolean(reply.isLiked) || Boolean(upvotedReplySet?.has(reply.id));
    const alreadyChickenLegged =
      Boolean(reply.isChickenLegged) || Boolean(chickenLeggedReplySet?.has(reply.id));
    if (alreadyUpvoted && alreadyChickenLegged) return;
    if (!hasWebSession) {
      promptWebLoginForAction('互动点赞');
      return;
    }
    const currentThanks = Math.max(reply.thanks ?? 0, actionState?.replyThanksMap?.[reply.id] ?? 0);
    const message = alreadyUpvoted
      ? `你已点赞过 @${reply.member.username} 的这条回复，还可以继续加鸡腿：`
      : alreadyChickenLegged
        ? `你已给 @${reply.member.username} 的这条回复加过鸡腿，还可以免费点赞：`
        : `支持 @${reply.member.username} 的这条回复：`;

    const buttons: {
      text: string;
      style?: 'default' | 'cancel' | 'destructive';
      onPress?: () => void;
    }[] = [{ text: '取消', style: 'cancel' }];

    if (!alreadyUpvoted) {
      buttons.push({
        text: '点赞（免费）',
        onPress: async () => {
          try {
            await thankReplyMutation.mutateAsync({
              replyId: reply.id,
              once: actionState?.once,
              currentThanks,
              reaction: 'upvote',
            });
            toastSuccess('已点赞回复', {
              iosIcon: 'hand.thumbsup.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('点赞失败', err instanceof Error ? err.message : '请稍后重试');
          }
        },
      });
    }

    if (!alreadyChickenLegged) {
      buttons.push({
        text: '加鸡腿 🍗',
        onPress: async () => {
          try {
            await thankReplyMutation.mutateAsync({
              replyId: reply.id,
              once: actionState?.once,
              currentThanks,
              reaction: 'chickenLeg',
            });
            toastSuccess('已给该回复加鸡腿', {
              iosIcon: 'heart.fill',
              iosIconColor: colors.brand,
            });
          } catch (err) {
            toastError('加鸡腿失败', err instanceof Error ? err.message : '请稍后重试');
          }
        },
      });
    }

    Alert.alert('互动支持回复', message, buttons);
  };

  return {
    topicMenu,
    topicAuthorName,
    isSelfTopicAuthor,
    handleOpenEditReply,
    handleOpenEditTopic,
    handleSubmitEdit,
    handleTopicMore,
    handleShareTopic,
    handleCopyTopicLink,
    handleOpenTopicInBrowser,
    handleHideCurrentTopic,
    handleReportTopicWithReason,
    handleBlockTopicAuthor,
    handleReplyMore,
    handleCopyReplyContent,
    handleReportReplyWithReason,
    handleBlockReplyAuthor,
    handleToggleFavorite,
    handleThankTopic,
    handleThankReply,
  };
}

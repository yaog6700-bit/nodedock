import type { IoniconsIconName } from '@react-native-vector-icons/ionicons';

import { NodeSeekApiError } from '@/api/client';
import type { TopicSummary } from '@/api/types';

export type TopicErrorActionKind = 'signin' | 'verify' | 'retry';

export interface TopicLoadErrorView {
  icon: IoniconsIconName;
  title: string;
  description: string;
  primaryAction: TopicErrorActionKind;
  actionLabel: string;
  secondaryAction?: TopicErrorActionKind;
  secondaryActionLabel?: string;
}

export interface ResolveTopicLoadErrorInput {
  error: unknown;
  isAuthenticated: boolean;
  viewerRank?: number;
  preview?: Pick<TopicSummary, 'title' | 'isLocked' | 'requiredReadingLevel' | 'node'> | null;
  isChallenge: boolean;
}

/**
 * NodeSeek 主站对带阅读权限（如 `Lv.1+`、`内版`）的帖子，在未登录或等级不足访问时统一直接返回 HTTP 404。
 * 结合当前登录态、账号等级与列表已解析的锁/等级元数据，将冷冰冰的 `请求失败 (404)` 转化为明确的登录或等级引导。
 */
export function resolveTopicLoadErrorView({
  error,
  isAuthenticated,
  viewerRank,
  preview,
  isChallenge,
}: ResolveTopicLoadErrorInput): TopicLoadErrorView {
  if (isChallenge) {
    return {
      icon: 'shield-checkmark-outline',
      title: '加载主题失败',
      description:
        error instanceof Error ? error.message : '站点触发了安全验证，请打开网页验证完成后重试',
      primaryAction: 'verify',
      actionLabel: '打开网页完成验证',
      secondaryAction: 'retry',
      secondaryActionLabel: '重试',
    };
  }

  const isNotFound = error instanceof NodeSeekApiError && error.status === 404;
  const isUnauthorized =
    error instanceof NodeSeekApiError &&
    (error.status === 401 || error.status === 403 || error.code === 'UNAUTHORIZED');

  if (isNotFound || isUnauthorized) {
    const requiredLevel =
      typeof preview?.requiredReadingLevel === 'number' && preview.requiredReadingLevel > 0
        ? preview.requiredReadingLevel
        : undefined;
    const isInsideNode = preview?.node?.name === 'inside';
    const isLocked = Boolean(preview?.isLocked || requiredLevel || isInsideNode);

    if (!isAuthenticated) {
      if (requiredLevel) {
        return {
          icon: 'lock-closed-outline',
          title: `需要登录查看（Lv.${requiredLevel}）`,
          description: `该主题设置了 Lv.${requiredLevel} 阅读权限，未登录时主站会返回 404。登录达到对应等级的账号后即可阅读。`,
          primaryAction: 'signin',
          actionLabel: '去登录',
          secondaryAction: 'retry',
          secondaryActionLabel: '重试',
        };
      }

      if (isLocked) {
        return {
          icon: 'lock-closed-outline',
          title: '需要登录查看',
          description:
            '该主题位于权限版块或设置了阅读等级限制，未登录时主站会返回 404。请先登录 NodeSeek 账号后查看。',
          primaryAction: 'signin',
          actionLabel: '去登录',
          secondaryAction: 'retry',
          secondaryActionLabel: '重试',
        };
      }

      return {
        icon: 'lock-closed-outline',
        title: '无法查看该主题',
        description:
          '该主题可能设置了阅读等级限制（未登录时主站会返回 404），或已被删除。建议先登录账号后重试。',
        primaryAction: 'signin',
        actionLabel: '去登录',
        secondaryAction: 'retry',
        secondaryActionLabel: '重试',
      };
    }

    if (requiredLevel && (viewerRank === undefined || viewerRank < requiredLevel)) {
      return {
        icon: 'lock-closed-outline',
        title: `阅读权限不足（需 Lv.${requiredLevel}）`,
        description:
          viewerRank !== undefined
            ? `该主题需要 Lv.${requiredLevel} 阅读权限，你当前账号等级为 Lv.${viewerRank}。`
            : `该主题需要 Lv.${requiredLevel} 阅读权限，当前账号等级不足以查看。`,
        primaryAction: 'retry',
        actionLabel: '重试',
      };
    }

    if (isLocked) {
      return {
        icon: 'lock-closed-outline',
        title: '暂无该主题阅读权限',
        description: '该主题设置了阅读等级或内版访问权限，当前账号等级不足或主题已被移除。',
        primaryAction: 'retry',
        actionLabel: '重试',
      };
    }

    return {
      icon: 'document-text-outline',
      title: '主题不存在或等级受限',
      description: '该主题可能已被移除，或设置了高于当前账号等级的阅读权限（404）。',
      primaryAction: 'retry',
      actionLabel: '重试',
    };
  }

  return {
    icon: 'cloud-offline-outline',
    title: '加载主题失败',
    description: error instanceof Error ? error.message : '请稍后重试',
    primaryAction: 'retry',
    actionLabel: '重试',
  };
}

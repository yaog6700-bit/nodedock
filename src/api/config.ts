import type { NodeSummary } from '@/api/types';

export const DEFAULT_API_HOST = 'https://www.nodeseek.com' as const;

export type ApiHost = typeof DEFAULT_API_HOST;

export const NODESEEK_RSS_URL = 'https://rss.nodeseek.com/' as const;
export const NODESEEK_SIGNIN_URL = 'https://www.nodeseek.com/signIn.html' as const;

/** 功能开关：发帖/回复图片上传（NodeImage 官方配套图床） */
export const ENABLE_IMAGE_UPLOAD = true;

export interface NodeSeekCategoryMeta {
  name: string;
  title: string;
  header: string;
  showInHomeDefault?: boolean;
}

export const NODESEEK_CATEGORIES: readonly NodeSeekCategoryMeta[] = [
  {
    name: 'daily',
    title: '日常',
    header: '日常交流、水帖闲聊与综合讨论',
    showInHomeDefault: true,
  },
  {
    name: 'tech',
    title: '技术',
    header: '网络技术、Linux 运维、建站与开发经验分享',
    showInHomeDefault: true,
  },
  {
    name: 'info',
    title: '情报',
    header: 'VPS 促销、新品补货、活动羊毛与行业动态',
    showInHomeDefault: true,
  },
  {
    name: 'review',
    title: '测评',
    header: '主机硬件、网络线路、流媒体解锁与 NodeQuality 留档',
    showInHomeDefault: true,
  },
  {
    name: 'trade',
    title: '交易',
    header: '闲置服务器、域名与数字资产二手交易',
    showInHomeDefault: true,
  },
  {
    name: 'carpool',
    title: '拼车',
    header: '流媒体、软件订阅、流量转发合租拼车',
    showInHomeDefault: true,
  },
  {
    name: 'dev',
    title: 'Dev',
    header: '编程开发、开源项目、独立产品与 AI 工具创造',
    showInHomeDefault: true,
  },
  {
    name: 'award',
    title: '推荐阅读',
    header: 'NodeSeek 社区精华与官方加精推荐内容',
    showInHomeDefault: true,
  },
  {
    name: 'promotion',
    title: '推广',
    header: '认证商家产品发布与专属优惠活动',
  },
  {
    name: 'life',
    title: '生活',
    header: '数码消费、职场生活与三次元日常分享',
  },
  {
    name: 'photo-share',
    title: '贴图',
    header: '摄影作品、桌面秀与图片分享',
  },
  {
    name: 'expose',
    title: '曝光',
    header: '争议曝光、避坑提醒与交易维权记录',
  },
  {
    name: 'inside',
    title: '内版',
    header: '注册会员专属内部讨论板块',
  },
  {
    name: 'sandbox',
    title: '沙盒',
    header: '排版测试与功能试验区',
  },
  {
    name: 'meaningless',
    title: '无意义',
    header: '无意义灌水与归档专区',
  },
] as const;

const CATEGORY_BY_NAME = new Map<string, NodeSeekCategoryMeta>(
  NODESEEK_CATEGORIES.map((c) => [c.name.toLowerCase(), c]),
);

const CATEGORY_BY_TITLE = new Map<string, NodeSeekCategoryMeta>(
  NODESEEK_CATEGORIES.map((c) => [c.title.toLowerCase(), c]),
);

export function getNodeSeekCategory(slugOrTitle?: string | null): NodeSeekCategoryMeta | undefined {
  if (!slugOrTitle) return undefined;
  const key = slugOrTitle.trim().toLowerCase();
  if (!key) return undefined;
  if (key === 'df') return CATEGORY_BY_NAME.get('dev');
  return CATEGORY_BY_NAME.get(key) ?? CATEGORY_BY_TITLE.get(key);
}

export function getNodeSeekNodesList(): NodeSummary[] {
  return NODESEEK_CATEGORIES.map((item, idx) => ({
    id: idx + 1,
    name: item.name,
    title: item.title,
    header: item.header,
    url:
      item.name === 'award'
        ? `${DEFAULT_API_HOST}/award/page-1`
        : `${DEFAULT_API_HOST}/categories/${item.name}`,
  }));
}

export function buildNodeSeekListPath(
  categoryName: string | null | undefined,
  page = 1,
  sortBy: 'replyTime' | 'postTime' = 'replyTime',
): string {
  const normalizedPage = Math.max(1, Math.floor(page));
  const slug = (categoryName ?? '').trim().toLowerCase();

  let basePath: string;
  if (!slug || slug === 'all') {
    basePath = `/page-${normalizedPage}`;
  } else if (slug === 'award') {
    basePath = `/award/page-${normalizedPage}`;
  } else {
    const resolved = slug === 'df' ? 'dev' : slug;
    basePath =
      normalizedPage > 1
        ? `/categories/${resolved}/page-${normalizedPage}`
        : `/categories/${resolved}`;
  }

  return `${basePath}?sortBy=${sortBy}`;
}

export interface FeedTabConfig {
  key: string;
  label: string;
  type: 'latest' | 'hot' | 'node';
  nodeName?: string;
}

export const LATEST_FEED_TAB: FeedTabConfig = {
  key: 'latest',
  label: '新回复',
  type: 'latest',
};

export const DEFAULT_HOME_TAB_KEY = 'latest';

export const HOME_FEED_TABS: FeedTabConfig[] = [
  LATEST_FEED_TAB,
  { key: 'hot', label: '新帖子', type: 'hot' },
  { key: 'node:daily', label: '日常', type: 'node', nodeName: 'daily' },
  { key: 'node:tech', label: '技术', type: 'node', nodeName: 'tech' },
  { key: 'node:info', label: '情报', type: 'node', nodeName: 'info' },
  { key: 'node:review', label: '测评', type: 'node', nodeName: 'review' },
  { key: 'node:trade', label: '交易', type: 'node', nodeName: 'trade' },
  { key: 'node:carpool', label: '拼车', type: 'node', nodeName: 'carpool' },
  { key: 'node:dev', label: 'Dev', type: 'node', nodeName: 'dev' },
  { key: 'node:award', label: '推荐', type: 'node', nodeName: 'award' },
];

export const QUERY_STALE_TIME = {
  FEED: 2 * 60 * 1000,
  TOPIC_DETAIL: 5 * 60 * 1000,
  REPLIES: 5 * 60 * 1000,
  NOTIFICATIONS: 60 * 1000,
  MEMBER: 5 * 60 * 1000,
  NODE: 30 * 60 * 1000,
} as const;

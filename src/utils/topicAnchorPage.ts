export function computeTopicAnchorPage(floor?: number | null, perPage = 10): number {
  if (!floor || floor <= perPage) return 1;
  return Math.max(1, Math.ceil(floor / perPage));
}

export function resolveInitialTopicAnchorPage(params: {
  initialFloor?: number | null;
  sortOrder: 'default' | 'latest';
  totalPages?: number;
  replies?: number;
  commentsPerPage?: number;
}): number {
  const perPage = Math.max(1, params.commentsPerPage || 10);
  if (params.initialFloor && params.initialFloor > 0) {
    return computeTopicAnchorPage(params.initialFloor, perPage);
  }
  if (params.sortOrder === 'latest') {
    return Math.max(1, params.totalPages ?? 1, Math.ceil((params.replies || 0) / perPage));
  }
  return 1;
}

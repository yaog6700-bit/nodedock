import { NodeSeekApiError } from '@/api/client';
import { registerAppDrawerOpener, triggerOpenAppDrawer } from '@/utils/drawerGestureGuard';
import { getLevelBadgeVisual, normalizeLevelTier } from '@/utils/levelBadgeTheme';
import { resolveTopicLoadErrorView } from '@/utils/topicAccessError';

describe('resolveTopicLoadErrorView (404 level-restricted posts)', () => {
  it('prompts guest to sign in with exact level when preview has requiredReadingLevel', () => {
    const err = new NodeSeekApiError('请求失败 (404)', 404, 'API_ERROR');
    const view = resolveTopicLoadErrorView({
      error: err,
      isAuthenticated: false,
      preview: {
        title: '高权限福利帖',
        isLocked: true,
        requiredReadingLevel: 2,
      },
      isChallenge: false,
    });

    expect(view.primaryAction).toBe('signin');
    expect(view.actionLabel).toBe('去登录');
    expect(view.title).toContain('Lv.2');
    expect(view.secondaryAction).toBe('retry');
  });

  it('prompts guest to sign in even when opening an unknown 404 post directly', () => {
    const err = new NodeSeekApiError('请求失败 (404)', 404, 'API_ERROR');
    const view = resolveTopicLoadErrorView({
      error: err,
      isAuthenticated: false,
      preview: undefined,
      isChallenge: false,
    });

    expect(view.primaryAction).toBe('signin');
    expect(view.actionLabel).toBe('去登录');
    expect(view.description).toContain('404');
  });

  it('explains insufficient level when logged-in user rank is below requiredReadingLevel', () => {
    const err = new NodeSeekApiError('请求失败 (404)', 404, 'API_ERROR');
    const view = resolveTopicLoadErrorView({
      error: err,
      isAuthenticated: true,
      viewerRank: 1,
      preview: {
        title: '内版技术帖',
        isLocked: true,
        requiredReadingLevel: 3,
      },
      isChallenge: false,
    });

    expect(view.primaryAction).toBe('retry');
    expect(view.title).toContain('Lv.3');
    expect(view.description).toContain('Lv.1');
  });

  it('preserves challenge verification prompt when Cloudflare challenge is required', () => {
    const err = new NodeSeekApiError('需要验证', 403, 'CHALLENGE_REQUIRED');
    const view = resolveTopicLoadErrorView({
      error: err,
      isAuthenticated: false,
      isChallenge: true,
    });

    expect(view.primaryAction).toBe('verify');
    expect(view.actionLabel).toBe('打开网页完成验证');
  });
});

describe('levelBadgeTheme', () => {
  it('maps ranks 0..6+ to distinct multi-tier gradient visuals in light and dark mode', () => {
    expect(normalizeLevelTier(undefined)).toBe(0);
    expect(normalizeLevelTier(-1)).toBe(0);
    expect(normalizeLevelTier(3)).toBe(3);
    expect(normalizeLevelTier(8)).toBe(6);

    const lightColors = new Set<string>();
    for (let rank = 0; rank <= 6; rank += 1) {
      const light = getLevelBadgeVisual(rank, false);
      const dark = getLevelBadgeVisual(rank, true);
      expect(light.backgroundImage).toContain('linear-gradient');
      expect(dark.backgroundImage).toContain('linear-gradient');
      expect(light.textColor).not.toBe(dark.textColor);
      lightColors.add(light.textColor);
    }
    expect(lightColors.size).toBe(7);
  });
});

describe('appDrawerOpener registry', () => {
  it('invokes registered drawer opener and cleans up on dispose', () => {
    expect(triggerOpenAppDrawer()).toBe(false);
    let opened = 0;
    const dispose = registerAppDrawerOpener(() => {
      opened += 1;
    });
    expect(triggerOpenAppDrawer()).toBe(true);
    expect(opened).toBe(1);
    dispose();
    expect(triggerOpenAppDrawer()).toBe(false);
  });
});

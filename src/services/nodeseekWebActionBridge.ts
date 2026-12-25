import {
  getWebSession,
  notifyWebSessionActive,
  notifyWebSessionExpired,
  NodeSeekApiError,
  registerWebViewTextFetcher,
} from '@/api/client';
import { DEFAULT_API_HOST, getNodeSeekCategory } from '@/api/config';
import {
  ensureCookieHeaderInWebView,
  getCachedNodeSeekCookieHeader,
  syncWebViewCookies,
} from '@/utils/cookieBridge';

export interface WebActionBridgeResult<T = Record<string, unknown>> {
  ok: boolean;
  statusCode?: number;
  reason?: string;
  message?: string | null;
  data?: T;
}

export interface WebActionTask {
  requestId: string;
  targetUrl: string;
  reuseAnyNodeSeekPage?: boolean;
  readOnlyShared?: boolean;
  forceReload?: boolean;
  captureTopFrameNavigation?: boolean;
  buildScript: (requestId: string, timeoutMs: number) => string;
  timeoutMs: number;
  refreshAfterSuccess?: boolean;
  invalidateAfterSuccess?: boolean;
}

export interface WebActionHostDriver {
  isReady: () => boolean;
  prewarm: (targetUrl: string) => void;
  execute: (task: WebActionTask) => Promise<WebActionBridgeResult>;
}

let activeDriver: WebActionHostDriver | null = null;
let pendingQueue: Promise<unknown> = Promise.resolve();
let requestCounter = 0;

function nextRequestId(): string {
  requestCounter += 1;
  return `ns_act_${Date.now()}_${requestCounter}`;
}

export function registerNodeSeekWebActionDriver(driver: WebActionHostDriver | null) {
  activeDriver = driver;
  registerWebViewTextFetcher(
    driver
      ? (url, accept, timeoutMs) => fetchNodeSeekTextViaWebView({ url, accept, timeoutMs })
      : null,
  );
}

export function isNodeSeekWebActionHostMounted(): boolean {
  return Boolean(activeDriver?.isReady());
}

export function prewarmNodeSeekActionPage(path: string) {
  if (!activeDriver?.isReady()) return;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  activeDriver.prewarm(`${DEFAULT_API_HOST}${normalizedPath}`);
}

function enqueueWebAction<T>(fn: () => Promise<T>): Promise<T> {
  const next = pendingQueue.then(fn, fn);
  pendingQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

/**
 * 执行写操作并在首次检测到 `login_required` 时尝试从本地已保存会话回补缺失的 WebView Cookie 重试一次，
 * 避免 WKWebView 进程重建或页面切换竞态导致偶发误报「当前未检测到有效登录态」。
 */
async function executeWriteTaskWithSessionRecovery(
  driver: WebActionHostDriver,
  buildTask: (requestId: string, forceReload: boolean) => WebActionTask,
): Promise<WebActionBridgeResult> {
  const firstResult = await driver.execute(buildTask(nextRequestId(), false));
  if (firstResult.ok) {
    notifyWebSessionActive();
    return firstResult;
  }
  const canRecoverPreSubmit =
    firstResult.reason === 'login_required' ||
    firstResult.reason === 'process_terminated' ||
    firstResult.reason === 'webview_unavailable' ||
    firstResult.reason === 'page_load_timeout';
  if (canRecoverPreSubmit && getWebSession()?.username) {
    await ensureCookieHeaderInWebView(
      'nodeseek.com',
      getCachedNodeSeekCookieHeader() || getWebSession()?.cookie,
    );
    const retryResult = await driver.execute(buildTask(nextRequestId(), true));
    if (retryResult.ok) {
      notifyWebSessionActive();
    }
    return retryResult;
  }
  return firstResult;
}

function throwForBridgeFailure(result: WebActionBridgeResult, fallbackMessage: string): never {
  const reason = result.reason || '';
  const msg = (result.message || '').trim();

  if (reason === 'challenge_required') {
    throw new NodeSeekApiError(
      msg || '触发 Cloudflare 安全验证，请前往登录页完成验证后重试',
      403,
      'CHALLENGE_REQUIRED',
    );
  }

  if (reason === 'login_required' || result.statusCode === 401) {
    notifyWebSessionExpired();
    throw new NodeSeekApiError(msg || '登录状态已失效，请重新登录 NodeSeek', 401, 'UNAUTHORIZED');
  }

  if (reason === 'editor_not_found') {
    throw new NodeSeekApiError(
      msg || '未找到编辑器（该主题可能已锁定、无回复权限或登录已过期）',
      403,
      'API_ERROR',
    );
  }

  throw new NodeSeekApiError(
    msg || fallbackMessage,
    result.statusCode && result.statusCode >= 400 ? result.statusCode : 400,
    'API_ERROR',
  );
}

/**
 * 构造页面合规环境预检片段。
 * 这里的脚本（发帖、评论、收藏等写操作所在的页面）：不点击、不填写、不绕过 Cloudflare
 * Turnstile / 人机验证，也不在这个页面里等待验证；一旦检测到验证页就立即中止并提示用户。
 *
 * 读取类（GET）请求遇到验证时，由 services/cloudflareSilentVerify.ts + CloudflareSilentVerifier.tsx
 * 另外处理：在一个独立的隐藏 WebView 里打开站点首页，只读取页面状态，等 Cloudflare 自己放行
 * （最多约 15 秒），全程不点击、不输入，成功后同步 Cookie 并重试原请求一次。它可以在
 * 设置 →「网络」里关闭，并有限频（两次尝试至少间隔 3 分钟、每小时最多 3 次，只在前台运行）；
 * 失败就回到手动验证流程。写操作（POST 等）从不自动重试。
 */
const PAGE_GUARD_JS_SNIPPET = `
  const checkPageGuard = () => {
    const href = String(window.location && window.location.href || '');
    const pathname = String(window.location && window.location.pathname || '');
    const title = String(document.title || '');
    const html = String(document.documentElement && document.documentElement.innerHTML || '');
    const hasNskBody = Boolean(
      document.getElementById('nsk-body') ||
      document.querySelector('.nsk-container, .nsk-post, .post-list')
    );

    if (
      !hasNskBody &&
      (
        /Just a moment|请稍候|Attention Required/i.test(title) ||
        Boolean(document.querySelector('#challenge-form, .cf-turnstile, iframe[src*="challenges.cloudflare.com"]')) ||
        html.includes('_cf_chl_opt') ||
        html.includes('cf-browser-verification') ||
        href.includes('challenges.cloudflare.com')
      )
    ) {
      return { blocked: true, reason: 'challenge_required', message: '需要完成安全验证，请在登录页面完成验证后重试' };
    }

    if (/\\/signIn\\.html/i.test(pathname)) {
      return { blocked: true, reason: 'login_required', message: '登录状态已失效，请重新登录 NodeSeek' };
    }

    const readTempScriptUser = () => {
      const tempEl = document.getElementById('temp-script');
      if (!tempEl || !tempEl.textContent) return null;
      try {
        const raw = tempEl.textContent.trim();
        if (!raw) return null;
        const jsonStr = raw.startsWith('{')
          ? raw
          : decodeURIComponent(
              Array.prototype.map
                .call(atob(raw), function (c) {
                  return '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2);
                })
                .join('')
            );
        const parsed = JSON.parse(jsonStr);
        return (parsed && parsed.user) || null;
      } catch (_) {
        return null;
      }
    };

    const configUser = (window.__config__ && window.__config__.user) || readTempScriptUser();
    const hasLoggedInUser = Boolean(
      (configUser && (configUser.member_id || configUser.uid || configUser.member_name || configUser.username)) ||
      document.querySelector('.user-card a[href^="/space/"], #nsk-head a[href^="/space/"], header a[href^="/space/"]')
    );
    if (hasLoggedInUser) {
      return { blocked: false };
    }

    const guestSignInChrome = document.querySelector(
      '.login-notes a[href*="signIn.html"], #nsk-head a[href*="signIn.html"], header a[href*="signIn.html"], .user-card a[href*="signIn.html"]'
    );
    if (guestSignInChrome) {
      return { blocked: true, reason: 'login_required', message: '当前未检测到有效登录态，请先登录 NodeSeek' };
    }

    return { blocked: false };
  };
`;

const SAFE_READ_XHR_BODY_JS_SNIPPET = `
  const readXhrBody = (xhr) => {
    try {
      if (!xhr.responseType || xhr.responseType === 'text') {
        return typeof xhr.responseText === 'string' ? xhr.responseText : '';
      }
      if (xhr.responseType === 'json' && xhr.response !== null && xhr.response !== undefined) {
        return typeof xhr.response === 'string' ? xhr.response : JSON.stringify(xhr.response);
      }
      if (typeof xhr.response === 'string') {
        return xhr.response;
      }
    } catch (_) {
      try {
        if (xhr.response !== null && xhr.response !== undefined && typeof xhr.response === 'object') {
          return JSON.stringify(xhr.response);
        }
      } catch (_2) {}
    }
    return '';
  };
`;

/**
 * 通过与网页同源的已登录 WebView 真实编辑器环境提交回复（彻底解决 `/api/content/new-comment` 的 `csrf check error`）
 */
export async function submitCommentViaWebView(params: {
  topicId: number;
  content: string;
  timeoutMs?: number;
}): Promise<{ commentId?: number; floor?: number; message?: string | null }> {
  const driver = activeDriver;
  if (!driver?.isReady()) {
    throw new NodeSeekApiError('页面组件尚未就绪，请稍后重试', 503, 'API_ERROR');
  }

  const timeoutMs = params.timeoutMs ?? 18_000;
  const targetUrl = `${DEFAULT_API_HOST}/post-${params.topicId}-1`;
  const serializedContent = JSON.stringify(params.content);

  const result = await enqueueWebAction(() =>
    executeWriteTaskWithSessionRecovery(driver, (reqId, forceReload) => ({
      requestId: reqId,
      targetUrl,
      forceReload,
      timeoutMs,
      refreshAfterSuccess: false,
      invalidateAfterSuccess: true,
      buildScript: (_id, budgetMs) => {
        const serializedRequestId = JSON.stringify(reqId);
        return `
(function() {
  const requestId = ${serializedRequestId};
  const commentText = ${serializedContent};
  const timeoutMs = ${Math.max(6000, budgetMs - 2000)};

  let resolved = false;
  let timer = null;
  const originalFetch = window.fetch;
  const originalXHROpen = window.XMLHttpRequest && window.XMLHttpRequest.prototype.open;
  const originalXHRSend = window.XMLHttpRequest && window.XMLHttpRequest.prototype.send;

  const postBack = (payload) => {
    if (resolved) return;
    resolved = true;
    if (timer) window.clearTimeout(timer);
    if (originalFetch) window.fetch = originalFetch;
    if (originalXHROpen) window.XMLHttpRequest.prototype.open = originalXHROpen;
    if (originalXHRSend) window.XMLHttpRequest.prototype.send = originalXHRSend;
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      __nsBridge: true,
      requestId,
      payload
    }));
  };

  ${PAGE_GUARD_JS_SNIPPET}

  (async () => {
    try {
      const guard = checkPageGuard();
      if (guard.blocked) {
        postBack({ ok: false, reason: guard.reason, message: guard.message });
        return;
      }

      const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));
      const visible = (el) => {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      };

      const findCodeMirror5 = () => {
        const cms = Array.from(document.querySelectorAll('.comment-container .CodeMirror, .CodeMirror'));
        return cms.find((el) => el && el.CodeMirror && typeof el.CodeMirror.setValue === 'function') || null;
      };

      const findEditor = () =>
        document.querySelector(".comment-container textarea[tabindex='2']") ||
        document.querySelector("textarea[tabindex='2']") ||
        document.querySelector(".comment-container .cm-content[contenteditable='true']") ||
        document.querySelector(".cm-content[contenteditable='true']") ||
        document.querySelector(".CodeMirror textarea") ||
        document.querySelector(".vditor textarea") ||
        document.querySelector(".vditor [contenteditable='true']") ||
        document.querySelector(".milkdown .editor") ||
        document.querySelector(".milkdown [contenteditable='true']") ||
        document.querySelector(".ProseMirror") ||
        document.querySelector(".comment-container [contenteditable='true']") ||
        document.querySelector(".comment-container textarea") ||
        document.querySelector("textarea:not([name='q'])");

      const findSubmitButton = () => {
        const direct = document.querySelector(".comment-container button.submit.btn:not(:disabled), button.submit.btn:not(:disabled)");
        if (direct && !direct.disabled) return direct;
        const buttons = Array.from(document.querySelectorAll("button, input[type='button'], input[type='submit']"));
        return buttons.find((btn) => {
          const text = String(btn.innerText || btn.textContent || btn.value || '').trim();
          return visible(btn) && !btn.disabled && /发送|提交|评论|回复|发布|submit|send|comment|reply/i.test(text);
        }) || null;
      };

      const waitFor = async (finder, ms) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          const found = finder();
          if (found) return found;
          await sleep(120);
        }
        return finder();
      };

      const cm5El = await waitFor(() => findCodeMirror5() || findEditor(), Math.min(6000, timeoutMs));
      const cm5 = findCodeMirror5();
      const editor = findEditor();

      if (!cm5 && !editor) {
        const guardRetry = checkPageGuard();
        if (guardRetry.blocked) {
          postBack({ ok: false, reason: guardRetry.reason, message: guardRetry.message });
          return;
        }
        postBack({ ok: false, reason: 'editor_not_found', message: '未找到回复输入框，该主题可能已关闭回复' });
        return;
      }

      const readAllEditorText = () => {
        const parts = [];
        if (cm5 && cm5.CodeMirror && typeof cm5.CodeMirror.getValue === 'function') {
          parts.push(cm5.CodeMirror.getValue() || '');
        }
        if (editor) {
          parts.push('value' in editor ? (editor.value || '') : (editor.innerText || editor.textContent || ''));
        }
        parts.push(document.querySelector('.cm-content')?.innerText || '');
        parts.push(document.querySelector('.vditor-reset')?.innerText || '');
        parts.push(document.querySelector('.ProseMirror')?.innerText || '');
        return parts.join('\\n');
      };

      if (cm5 && cm5.CodeMirror) {
        cm5.CodeMirror.focus();
        cm5.CodeMirror.setValue(commentText);
        await sleep(80);
      }

      if (editor && !readAllEditorText().includes(commentText)) {
        editor.focus();
        editor.click();

        const assignNativeValue = (target, val) => {
          if ('value' in target) {
            const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value');
            if (desc && desc.set) desc.set.call(target, val);
            else target.value = val;
          } else {
            target.textContent = val;
          }
          target.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: val, bubbles: true, cancelable: true }));
          target.dispatchEvent(new Event('change', { bubbles: true }));
        };

        assignNativeValue(editor, '');
        try {
          const dt = new DataTransfer();
          dt.setData('text/plain', commentText);
          editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        } catch (_) {}

        await sleep(100);

        if (!readAllEditorText().includes(commentText)) {
          assignNativeValue(editor, commentText);
          await sleep(100);
        }

        if (!readAllEditorText().includes(commentText)) {
          try {
            if ('select' in editor) editor.select();
            document.execCommand('selectAll', false, null);
            document.execCommand('insertText', false, commentText);
          } catch (_) {}
          await sleep(100);
        }
      }

      if (!readAllEditorText().includes(commentText)) {
        postBack({ ok: false, reason: 'fill_failed', message: '未能写入回复内容，请稍后重试' });
        return;
      }

      const isCommentReq = (url) => String(url || '').includes('/api/content/new-comment');
      const handleCommentResponse = (statusCode, rawBody) => {
        let json = {};
        try { json = JSON.parse(rawBody || '{}'); } catch (_) {}
        const msg = json.message || json.msg || json.error || null;
        const ok = statusCode >= 200 && statusCode < 300 && json.success !== false;
        postBack({
          ok,
          statusCode,
          reason: ok ? 'submitted' : 'server_error',
          message: msg,
          data: json
        });
      };

      if (originalFetch) {
        window.fetch = async function(input, init) {
          const reqUrl = typeof input === 'string' ? input : (input && input.url);
          if (!isCommentReq(reqUrl)) {
            return originalFetch.apply(this, arguments);
          }
          try {
            const res = await originalFetch.apply(this, arguments);
            let body = '';
            try {
              body = await res.clone().text();
            } catch (_) {}
            // 在把 fetch Promise 结果交还给网页 Vue 回调前先同步 postBack，防止网页立刻 reload 卸载页面导致回执丢失
            handleCommentResponse(res.status, body);
            return res;
          } catch (err) {
            postBack({ ok: false, reason: 'network_error', message: String(err && err.message || err) });
            throw err;
          }
        };
      }

      if (originalXHROpen && originalXHRSend) {
        ${SAFE_READ_XHR_BODY_JS_SNIPPET}
        window.XMLHttpRequest.prototype.open = function(method, url) {
          this.__nsReqUrl = url;
          if (isCommentReq(url) && !this.__nsHooked) {
            this.__nsHooked = true;
            // 在 open() 阶段率先注册 readystatechange（早于 Axios 在 open 之后挂载的 onreadystatechange），
            // 确保服务端返回 200 的第一时间先 postBack 回 App，再由网页执行自身的刷新跳转
            this.addEventListener('readystatechange', () => {
              if (this.readyState === 4 && this.status > 0) {
                handleCommentResponse(this.status, readXhrBody(this));
              }
            });
            this.addEventListener('error', () => {
              postBack({ ok: false, reason: 'network_error', message: '网络请求失败' });
            });
          }
          return originalXHROpen.apply(this, arguments);
        };
      }

      const submitBtn = await waitFor(findSubmitButton, Math.min(4500, timeoutMs));
      if (!submitBtn || submitBtn.disabled) {
        postBack({ ok: false, reason: 'submit_button_not_found', message: '未找到回复发布按钮' });
        return;
      }

      timer = window.setTimeout(() => {
        postBack({ ok: false, reason: 'submit_timeout', message: '发送回复超时，请稍后重试' });
      }, timeoutMs);

      submitBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      submitBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      submitBtn.click();
    } catch (err) {
      postBack({ ok: false, reason: 'js_exception', message: String(err && err.message || err) });
    }
  })();
})();
true;
`;
      },
    })),
  );

  void syncWebViewCookies('nodeseek.com');

  if (!result.ok) {
    throwForBridgeFailure(result, '发表回复失败');
  }

  const rawCommentId = result.data?.commentId ?? result.data?.id;
  const rawFloor = result.data?.floor ?? result.data?.floor_id ?? result.data?.floorIndex;
  const parsedFloor = rawFloor !== undefined && rawFloor !== null ? Number(rawFloor) : NaN;
  return {
    commentId: rawCommentId ? Number(rawCommentId) : undefined,
    floor: Number.isFinite(parsedFloor) && parsedFloor > 0 ? Math.floor(parsedFloor) : undefined,
    message: result.message,
  };
}

/**
 * 通过 `/new-discussion` 同源页面环境发布新主题（保留方案 A 原生表单体验并消除 `csrf check error`）
 */
export async function submitNewDiscussionViaWebView(params: {
  title: string;
  content: string;
  category: string;
  timeoutMs?: number;
}): Promise<{ topicId?: number }> {
  const driver = activeDriver;
  if (!driver?.isReady()) {
    throw new NodeSeekApiError('页面组件尚未就绪，请稍后重试', 503, 'API_ERROR');
  }

  const catMeta = getNodeSeekCategory(params.category);
  const categoryKey = catMeta?.name ?? (params.category || 'daily');
  const categoryTitle = catMeta?.title ?? categoryKey;

  const timeoutMs = params.timeoutMs ?? 22_000;
  const targetUrl = `${DEFAULT_API_HOST}/new-discussion`;

  const sTitle = JSON.stringify(params.title.trim());
  const sContent = JSON.stringify(params.content);
  const sCatKey = JSON.stringify(categoryKey);
  const sCatTitle = JSON.stringify(categoryTitle);

  const result = await enqueueWebAction(() =>
    executeWriteTaskWithSessionRecovery(driver, (reqId, forceReload) => ({
      requestId: reqId,
      targetUrl,
      forceReload,
      timeoutMs,
      refreshAfterSuccess: false,
      buildScript: (_id, budgetMs) => {
        const sReqId = JSON.stringify(reqId);
        return `
(function() {
  const requestId = ${sReqId};
  const postTitle = ${sTitle};
  const postContent = ${sContent};
  const categoryKey = ${sCatKey};
  const categoryTitle = ${sCatTitle};
  const timeoutMs = ${Math.max(8000, budgetMs - 2000)};

  let resolved = false;
  let timer = null;
  let navPoll = null;
  const originalFetch = window.fetch;
  const originalXHROpen = window.XMLHttpRequest && window.XMLHttpRequest.prototype.open;
  const originalXHRSend = window.XMLHttpRequest && window.XMLHttpRequest.prototype.send;

  const postBack = (payload) => {
    if (resolved) return;
    resolved = true;
    if (timer) window.clearTimeout(timer);
    if (navPoll) window.clearInterval(navPoll);
    if (originalFetch) window.fetch = originalFetch;
    if (originalXHROpen) window.XMLHttpRequest.prototype.open = originalXHROpen;
    if (originalXHRSend) window.XMLHttpRequest.prototype.send = originalXHRSend;
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      __nsBridge: true,
      requestId,
      payload
    }));
  };

  ${PAGE_GUARD_JS_SNIPPET}

  (async () => {
    try {
      const guard = checkPageGuard();
      if (guard.blocked) {
        postBack({ ok: false, reason: guard.reason, message: guard.message });
        return;
      }

      const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));
      const visible = (el) => {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      };

      const setNativeInputValue = (target, val) => {
        const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value');
        if (desc && desc.set) desc.set.call(target, val);
        else target.value = val;
        target.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: val, bubbles: true, cancelable: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
      };

      const findTitleInput = () =>
        document.querySelector("#nsk-body input[placeholder*='标题']") ||
        document.querySelector("input[placeholder*='标题']") ||
        document.querySelector("input[tabindex='1']") ||
        Array.from(document.querySelectorAll("#nsk-body input[type='text'], #nsk-body input:not([type])"))
          .find((el) => el.name !== 'q' && el.id !== 'search-site2' && visible(el)) ||
        null;

      const findCodeMirror5 = () => {
        const cms = Array.from(document.querySelectorAll('#nsk-body .CodeMirror, .CodeMirror'));
        return cms.find((el) => el && el.CodeMirror && typeof el.CodeMirror.setValue === 'function') || null;
      };

      const findEditor = () =>
        document.querySelector("#nsk-body textarea[tabindex='2']") ||
        document.querySelector("textarea[tabindex='2']") ||
        document.querySelector("#nsk-body .cm-content[contenteditable='true']") ||
        document.querySelector(".cm-content[contenteditable='true']") ||
        document.querySelector(".CodeMirror textarea") ||
        document.querySelector(".vditor textarea") ||
        document.querySelector(".milkdown [contenteditable='true']") ||
        document.querySelector(".ProseMirror") ||
        document.querySelector("#nsk-body [contenteditable='true']") ||
        document.querySelector("#nsk-body textarea");

      const waitFor = async (finder, ms) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          const el = finder();
          if (el) return el;
          await sleep(120);
        }
        return finder();
      };

      const titleInput = await waitFor(findTitleInput, 6000);
      if (!titleInput) {
        postBack({ ok: false, reason: 'editor_not_found', message: '未找到主题标题输入框' });
        return;
      }

      titleInput.focus();
      setNativeInputValue(titleInput, postTitle);
      await sleep(80);

      // Select category via <select> or custom category selector
      const selects = Array.from(document.querySelectorAll('#nsk-body select, select'));
      let categoryMatched = false;
      for (const sel of selects) {
        const opts = Array.from(sel.options || []);
        const hit = opts.find((o) =>
          o.value === categoryKey ||
          String(o.textContent || '').trim() === categoryTitle ||
          String(o.textContent || '').includes(categoryTitle)
        );
        if (hit) {
          setNativeInputValue(sel, hit.value);
          categoryMatched = true;
          break;
        }
      }

      if (!categoryMatched) {
        const trigger = document.querySelector('#nsk-body .category-select, #nsk-body .nsk-select, #nsk-body [class*="category"]');
        if (trigger && typeof trigger.click === 'function') {
          trigger.click();
          await sleep(100);
        }
        const candidates = Array.from(document.querySelectorAll('#nsk-body li, #nsk-body .option, #nsk-body span, #nsk-body div, #nsk-body button'));
        const item = candidates.find((el) => {
          const dataCat = el.getAttribute && (el.getAttribute('data-category') || el.getAttribute('data-value'));
          if (dataCat === categoryKey) return true;
          const txt = String(el.textContent || '').trim();
          return txt === categoryTitle && el.children.length <= 2 && visible(el);
        });
        if (item && typeof item.click === 'function') {
          item.click();
          await sleep(80);
        }
      }

      const cm5 = findCodeMirror5();
      const editor = findEditor();
      if (!cm5 && !editor) {
        postBack({ ok: false, reason: 'editor_not_found', message: '未找到主题正文编辑器' });
        return;
      }

      if (cm5 && cm5.CodeMirror) {
        cm5.CodeMirror.focus();
        cm5.CodeMirror.setValue(postContent);
        await sleep(80);
      } else if (editor) {
        editor.focus();
        editor.click();
        try {
          const dt = new DataTransfer();
          dt.setData('text/plain', postContent);
          editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        } catch (_) {}
        await sleep(100);
        const cur = ('value' in editor ? editor.value : editor.innerText) || '';
        if (!cur.includes(postContent)) {
          setNativeInputValue(editor, postContent);
          await sleep(80);
        }
        const cur2 = ('value' in editor ? editor.value : editor.innerText) || '';
        if (!cur2.includes(postContent)) {
          try {
            document.execCommand('selectAll', false, null);
            document.execCommand('insertText', false, postContent);
          } catch (_) {}
          await sleep(80);
        }
      }

      const isPublishReq = (url) => String(url || '').includes('/api/content/new-discussion');
      const handlePublishResponse = (statusCode, rawBody) => {
        let json = {};
        try { json = JSON.parse(rawBody || '{}'); } catch (_) {}
        const msg = json.message || json.msg || json.error || null;
        const ok = statusCode >= 200 && statusCode < 300 && json.success !== false;
        postBack({
          ok,
          statusCode,
          reason: ok ? 'submitted' : 'server_error',
          message: msg,
          data: json
        });
      };

      if (originalFetch) {
        window.fetch = function(input, init) {
          const reqUrl = typeof input === 'string' ? input : (input && input.url);
          const p = originalFetch.apply(this, arguments);
          if (isPublishReq(reqUrl)) {
            p.then((res) => res.clone().text()
              .then((body) => handlePublishResponse(res.status, body))
              .catch(() => handlePublishResponse(res.status, '')))
              .catch((err) => postBack({ ok: false, reason: 'network_error', message: String(err && err.message || err) }));
          }
          return p;
        };
      }

      if (originalXHROpen && originalXHRSend) {
        ${SAFE_READ_XHR_BODY_JS_SNIPPET}
        window.XMLHttpRequest.prototype.open = function(method, url) {
          this.__nsPubUrl = url;
          return originalXHROpen.apply(this, arguments);
        };
        window.XMLHttpRequest.prototype.send = function() {
          if (isPublishReq(this.__nsPubUrl)) {
            this.addEventListener('loadend', () => {
              if (this.status > 0) {
                handlePublishResponse(this.status, readXhrBody(this));
              }
            });
            this.addEventListener('error', () => postBack({ ok: false, reason: 'network_error', message: '网络请求失败' }));
          }
          return originalXHRSend.apply(this, arguments);
        };
      }

      navPoll = window.setInterval(() => {
        const m = String(window.location.pathname || '').match(/\\/post-(\\d+)-/);
        if (m) {
          postBack({ ok: true, statusCode: 200, reason: 'submitted', data: { postId: Number(m[1]) } });
        }
      }, 200);

      const findPublishBtn = () => {
        const direct = document.querySelector("#nsk-body button.submit.btn:not(:disabled), button.submit.btn:not(:disabled)");
        if (direct && !direct.disabled) return direct;
        const buttons = Array.from(document.querySelectorAll("#nsk-body button, button, input[type='submit']"));
        return buttons.find((btn) => {
          const txt = String(btn.innerText || btn.textContent || btn.value || '').trim();
          return visible(btn) && !btn.disabled && /发布|发帖|提交|发表|publish|submit/i.test(txt);
        }) || null;
      };

      const publishBtn = await waitFor(findPublishBtn, 4500);
      if (!publishBtn) {
        postBack({ ok: false, reason: 'submit_button_not_found', message: '未找到发布主题按钮' });
        return;
      }

      timer = window.setTimeout(() => {
        postBack({ ok: false, reason: 'submit_timeout', message: '发布主题超时，请稍后重试' });
      }, timeoutMs);

      publishBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      publishBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      publishBtn.click();
    } catch (err) {
      postBack({ ok: false, reason: 'js_exception', message: String(err && err.message || err) });
    }
  })();
})();
true;
`;
      },
    })),
  );

  void syncWebViewCookies('nodeseek.com');

  if (!result.ok) {
    throwForBridgeFailure(result, '发布主题失败');
  }

  const data = (result.data ?? {}) as Record<string, unknown>;
  const nested = (data.data ?? {}) as Record<string, unknown>;
  const rawId =
    data.postId ?? data.post_id ?? data.id ?? nested.postId ?? nested.post_id ?? nested.id;
  if (rawId && Number(rawId) > 0) {
    return { topicId: Number(rawId) };
  }

  const urlStr = String(
    data.url ??
      data.redirect ??
      data.path ??
      nested.url ??
      nested.redirect ??
      (typeof data.data === 'string' ? data.data : ''),
  );
  const urlMatch = urlStr.match(/post[-/](\d+)/i);
  if (urlMatch) {
    return { topicId: Number(urlMatch[1]) };
  }

  return {};
}

/**
 * 在已登录的同源 NodeSeek 页面上下文内发起 JSON POST 请求（适用于收藏、点赞、加鸡腿、签到、通知已读等写操作）
 */
export async function fetchNodeSeekJsonViaWebView<T = Record<string, unknown>>(params: {
  pagePath: string;
  apiPath: string;
  method?: 'GET' | 'POST';
  body?: unknown;
  reuseAnyNodeSeekPage?: boolean;
  timeoutMs?: number;
}): Promise<T> {
  const driver = activeDriver;
  if (!driver?.isReady()) {
    throw new NodeSeekApiError('页面组件尚未就绪', 503, 'API_ERROR');
  }

  const timeoutMs = params.timeoutMs ?? 15_000;
  const pagePath = params.pagePath.startsWith('/') ? params.pagePath : `/${params.pagePath}`;
  const targetUrl = `${DEFAULT_API_HOST}${pagePath}`;

  const sApiPath = JSON.stringify(params.apiPath);
  const sMethod = JSON.stringify(params.method ?? 'POST');
  const sBody = params.body !== undefined ? JSON.stringify(JSON.stringify(params.body)) : 'null';

  const result = await enqueueWebAction(() =>
    executeWriteTaskWithSessionRecovery(driver, (reqId, forceReload) => ({
      requestId: reqId,
      targetUrl,
      reuseAnyNodeSeekPage: params.reuseAnyNodeSeekPage ?? false,
      forceReload,
      timeoutMs,
      refreshAfterSuccess: false,
      buildScript: (_id, budgetMs) => {
        const sReqId = JSON.stringify(reqId);
        return `
(function() {
  const requestId = ${sReqId};
  const apiPath = ${sApiPath};
  const method = ${sMethod};
  const bodyJson = ${sBody};
  const timeoutMs = ${Math.max(5000, budgetMs - 1500)};

  let resolved = false;
  let timer = null;

  const postBack = (payload) => {
    if (resolved) return;
    resolved = true;
    if (timer) window.clearTimeout(timer);
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      __nsBridge: true,
      requestId,
      payload
    }));
  };

  ${PAGE_GUARD_JS_SNIPPET}

  (async () => {
    try {
      const guard = checkPageGuard();
      if (guard.blocked) {
        postBack({ ok: false, reason: guard.reason, message: guard.message });
        return;
      }

      timer = window.setTimeout(() => {
        postBack({ ok: false, reason: 'submit_timeout', message: '请求超时，请稍后重试' });
      }, timeoutMs);

      const headers = { 'Accept': 'application/json' };
      const init = { method, credentials: 'include', headers };
      if (bodyJson !== null && method !== 'GET') {
        headers['Content-Type'] = 'application/json';
        init.body = bodyJson;
      }

      const response = await window.fetch(apiPath, init);
      const rawText = await response.text();
      let json = {};
      try { json = JSON.parse(rawText || '{}'); } catch (_) {}
      const ok = response.status >= 200 && response.status < 300;
      postBack({
        ok,
        statusCode: response.status,
        reason: ok ? 'submitted' : 'server_error',
        message: json.message || json.msg || json.error || null,
        data: json
      });
    } catch (err) {
      postBack({ ok: false, reason: 'network_error', message: String(err && err.message || err) });
    }
  })();
})();
true;
`;
      },
    })),
  );

  void syncWebViewCookies('nodeseek.com');

  if (!result.ok) {
    throwForBridgeFailure(result, '操作失败，请稍后重试');
  }

  return (result.data ?? {}) as T;
}

/**
 * 只读兜底：原生请求被 Cloudflare 拦下时，借用已通过验证的隐藏 WebView 同源 fetch 一次页面/接口原文。
 * - 只做 GET，不点击、不填写、不处理任何验证；WebView 自己也遇到验证页时直接返回失败，交回手动验证流程。
 * - 解决真机上 WebView 与原生请求出口 / 指纹不一致导致 cf_clearance 无法复用的问题。
 */
export async function fetchNodeSeekTextViaWebView(params: {
  url: string;
  accept: string;
  timeoutMs?: number;
}): Promise<{ status: number; text: string; url: string } | null> {
  const driver = activeDriver;
  if (!driver?.isReady()) return null;
  let parsedPath: string;
  try {
    const parsed = new URL(params.url);
    if (!/(^|\.)nodeseek\.com$/i.test(parsed.hostname)) return null;
    parsedPath = `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }

  const requestId = nextRequestId();
  const timeoutMs = params.timeoutMs ?? 15_000;
  const sReqId = JSON.stringify(requestId);
  const sPath = JSON.stringify(parsedPath);
  const sAccept = JSON.stringify(params.accept);

  // 只读请求不排在写操作队列后面：页面已就绪时直接在页面内并发 fetch，避免打开帖子时多个读请求串行等待
  const result = await driver.execute({
    requestId,
    targetUrl: `${DEFAULT_API_HOST}/`,
    reuseAnyNodeSeekPage: true,
    readOnlyShared: true,
    timeoutMs,
    refreshAfterSuccess: false,
    buildScript: (_id, budgetMs) => `
(function() {
  const requestId = ${sReqId};
  const targetPath = ${sPath};
  const acceptHeader = ${sAccept};
  const timeoutMs = ${Math.max(5000, budgetMs - 1500)};
  let resolved = false;
  let timer = null;
  const postBack = (payload) => {
    if (resolved) return;
    resolved = true;
    if (timer) window.clearTimeout(timer);
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      __nsBridge: true,
      requestId,
      payload
    }));
  };
  ${PAGE_GUARD_JS_SNIPPET}
  (async () => {
    try {
      const guard = checkPageGuard();
      if (guard.blocked && guard.reason === 'challenge_required') {
        postBack({ ok: false, reason: guard.reason, message: guard.message });
        return;
      }
      timer = window.setTimeout(() => {
        postBack({ ok: false, reason: 'submit_timeout', message: '请求超时' });
      }, timeoutMs);
      const response = await window.fetch(targetPath, {
        method: 'GET',
        credentials: 'include',
        headers: { 'Accept': acceptHeader }
      });
      const text = await response.text();
      postBack({
        ok: true,
        statusCode: response.status,
        data: { status: response.status, text, url: response.url || '' }
      });
    } catch (err) {
      postBack({ ok: false, reason: 'network_error', message: String(err && err.message || err) });
    }
  })();
})();
true;
`,
  });

  if (!result.ok || !result.data) return null;
  void syncWebViewCookies('nodeseek.com');
  const data = result.data as { status?: number; text?: string; url?: string };
  return {
    status: Number(data.status) || 0,
    text: typeof data.text === 'string' ? data.text : '',
    url: typeof data.url === 'string' ? data.url : params.url,
  };
}

/**
 * 通过同源已登录 WebView 上传 256x256 PNG 头像（使用浏览器原生 FormData + Blob，避开 RN XHR FormDataPart 限制并携带真实同源会话）。
 */
export async function uploadNodeSeekAvatarViaWebView<T = Record<string, unknown>>(
  base64Png: string,
  timeoutMs = 24_000,
): Promise<T> {
  const driver = activeDriver;
  if (!driver?.isReady()) {
    throw new NodeSeekApiError('页面组件尚未就绪，请稍后重试', 503, 'API_ERROR');
  }

  const requestId = nextRequestId();
  const targetUrl = `${DEFAULT_API_HOST}/setting`;
  const sReqId = JSON.stringify(requestId);
  const sBase64 = JSON.stringify(base64Png);

  const result = await enqueueWebAction(() =>
    driver.execute({
      requestId,
      targetUrl,
      reuseAnyNodeSeekPage: true,
      timeoutMs,
      refreshAfterSuccess: false,
      buildScript: (_id, budgetMs) => `
(function() {
  const requestId = ${sReqId};
  const b64 = ${sBase64};
  const timeoutMs = ${Math.max(6000, budgetMs - 1500)};

  let resolved = false;
  let timer = null;

  const postBack = (payload) => {
    if (resolved) return;
    resolved = true;
    if (timer) window.clearTimeout(timer);
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      __nsBridge: true,
      requestId,
      payload
    }));
  };

  ${PAGE_GUARD_JS_SNIPPET}

  (async () => {
    try {
      const guard = checkPageGuard();
      if (guard.blocked) {
        postBack({ ok: false, reason: guard.reason, message: guard.message });
        return;
      }

      timer = window.setTimeout(() => {
        postBack({ ok: false, reason: 'submit_timeout', message: '头像上传超时，请稍后重试' });
      }, timeoutMs);

      const binary = window.atob(b64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'image/png' });
      const file = typeof File === 'function'
        ? new File([blob], 'avatar.png', { type: 'image/png' })
        : blob;

      const form = new FormData();
      form.append('token', '123456798');
      form.append('name', 'avatar');
      form.append('img', file, 'avatar.png');

      const csrfMeta = document.querySelector('meta[name="csrf-token"]');
      const csrf = csrfMeta ? (csrfMeta.getAttribute('content') || '') : '';
      const headers = {
        'Accept': 'application/json, text/plain, */*',
        'x-csrf-challenge': 'simple-token'
      };
      if (csrf) {
        headers['csrf-token'] = csrf;
      }

      const response = await window.fetch('/api/avatar/upload', {
        method: 'POST',
        credentials: 'include',
        headers,
        body: form
      });
      const rawText = await response.text();
      let json = {};
      try { json = JSON.parse(rawText || '{}'); } catch (_) {}
      const ok = response.status >= 200 && response.status < 300 && json.success === true;
      postBack({
        ok,
        statusCode: response.status,
        reason: ok ? 'submitted' : 'server_error',
        message: json.message || json.msg || json.error || null,
        data: json
      });
    } catch (err) {
      postBack({ ok: false, reason: 'network_error', message: String(err && err.message || err) });
    }
  })();
})();
true;
`,
    }),
  );

  void syncWebViewCookies('nodeseek.com');

  if (!result.ok) {
    throwForBridgeFailure(result, '头像上传失败，请稍后重试');
  }

  return (result.data ?? {}) as T;
}

/**
 * 通过同源已登录 WebView 真实触发目标楼层或主帖的「编辑」流程并保存修改：
 * 同时兼容页面内联 / 底部编辑器直改（如编辑评论）与跳转到独立编辑页（如编辑主帖 `/new-discussion?...`）。
 */
export async function editNodeSeekContentViaWebView(params: {
  topicId: number;
  commentId?: number;
  floor: number;
  page?: number;
  title?: string;
  content: string;
  timeoutMs?: number;
}): Promise<void> {
  const driver = activeDriver;
  if (!driver?.isReady()) {
    throw new NodeSeekApiError('页面组件尚未就绪，请稍后重试', 503, 'API_ERROR');
  }

  const normalizedContent = params.content.replace(/\r\n/g, '\n');
  const normalizedTitle = typeof params.title === 'string' ? params.title.trim() : '';
  const targetPage = Math.max(
    1,
    params.page ?? (params.floor > 0 ? Math.ceil(params.floor / 10) : 1),
  );
  const postPageUrl = `${DEFAULT_API_HOST}/post-${params.topicId}-${targetPage}`;
  const timeoutMs = params.timeoutMs ?? 22_000;

  await enqueueWebAction(async () => {
    const stage1Id = nextRequestId();
    const sStage1Id = JSON.stringify(stage1Id);
    const sCommentId = JSON.stringify(params.commentId ? String(params.commentId) : '');
    const sFloor = JSON.stringify(String(params.floor));
    const sTitle = JSON.stringify(normalizedTitle);
    const sContent = JSON.stringify(normalizedContent);

    const stage1Result = await driver.execute({
      requestId: stage1Id,
      targetUrl: postPageUrl,
      timeoutMs,
      captureTopFrameNavigation: true,
      refreshAfterSuccess: false,
      buildScript: (_id, budgetMs) => `
(function() {
  const requestId = ${sStage1Id};
  const targetCommentId = ${sCommentId};
  const targetFloor = ${sFloor};
  const nextTitle = ${sTitle};
  const nextContent = ${sContent};
  const timeoutMs = ${Math.max(8000, budgetMs - 2000)};

  let resolved = false;
  let timer = null;
  let interceptedEditUrl = '';
  const originalFetch = window.fetch;
  const originalXHROpen = window.XMLHttpRequest && window.XMLHttpRequest.prototype.open;
  const originalXHRSend = window.XMLHttpRequest && window.XMLHttpRequest.prototype.send;
  const originalWindowOpen = window.open;

  const cleanupHooks = () => {
    if (timer) window.clearTimeout(timer);
    if (originalFetch) window.fetch = originalFetch;
    if (originalXHROpen) window.XMLHttpRequest.prototype.open = originalXHROpen;
    if (originalXHRSend) window.XMLHttpRequest.prototype.send = originalXHRSend;
    if (originalWindowOpen) window.open = originalWindowOpen;
  };

  const postBack = (payload) => {
    if (resolved) return;
    resolved = true;
    cleanupHooks();
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      __nsBridge: true,
      requestId,
      payload
    }));
  };

  ${PAGE_GUARD_JS_SNIPPET}

  (async () => {
    try {
      const guard = checkPageGuard();
      if (guard.blocked) {
        postBack({ ok: false, reason: guard.reason, message: guard.message });
        return;
      }

      const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));
      const visible = (el) => {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      };

      const waitFor = async (finder, ms) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          const found = finder();
          if (found) return found;
          await sleep(120);
        }
        return finder();
      };

      const findContainer = () => {
        if (targetCommentId) {
          const byCid = document.querySelector('[data-comment-id="' + targetCommentId + '"]');
          if (byCid) return byCid;
        }
        return document.getElementById(targetFloor);
      };

      const container = await waitFor(findContainer, 3500);
      if (!container) {
        postBack({ ok: false, reason: 'target_not_found', message: '未在页面定位到该条内容，请刷新后重试' });
        return;
      }

      const findEditTrigger = () => {
        // Only look at the floor's own action menu, never at links inside the post body.
        const nodes = Array.from(
          container.querySelectorAll('.comment-menu .menu-item, .comment-menu a, .comment-menu button, .menu-item')
        ).filter((el) => !(el.closest && el.closest('article.post-content')));
        return nodes.find((el) => {
          const txt = String(el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim();
          const titleAttr = String((el.getAttribute && el.getAttribute('title')) || '').trim();
          const hrefAttr = String((el.getAttribute && el.getAttribute('href')) || '').trim();
          const hasEditIcon = Boolean(el.querySelector && el.querySelector('use[href="#edit"], use[href*="#edit-"], use[href="#write"]'));
          return (
            txt === '编辑' ||
            titleAttr === '编辑' ||
            /^edit$/i.test(txt) ||
            hasEditIcon ||
            (hrefAttr && /\\/new-discussion|[/?&]edit/i.test(hrefAttr))
          );
        }) || null;
      };

      const editTrigger = await waitFor(findEditTrigger, 4500);
      if (!editTrigger) {
        postBack({
          ok: false,
          reason: 'edit_not_available',
          message: '未找到编辑按钮（仅支持编辑本人内容，或该帖已锁定）'
        });
        return;
      }

      const anchor = (editTrigger.tagName === 'A' ? editTrigger : (editTrigger.closest && editTrigger.closest('a'))) || null;
      if (anchor) {
        const rawHref = String(anchor.getAttribute('href') || '').trim();
        if (rawHref && !rawHref.startsWith('#') && !rawHref.toLowerCase().startsWith('javascript:') && /\\/new-discussion|[/?&]edit/i.test(rawHref)) {
          postBack({
            ok: true,
            reason: 'follow_edit_url',
            data: { editUrl: new URL(rawHref, window.location.origin).href }
          });
          return;
        }
      }

      window.open = function(url) {
        if (url && typeof url === 'string' && /\\/new-discussion|[/?&]edit/i.test(url)) {
          try {
            interceptedEditUrl = new URL(url, window.location.origin).href;
          } catch (_) {}
        }
        return null;
      };

      const isContentMutationReq = (url) => /\\/api\\/content\\//i.test(String(url || ''));
      // Hard safety net: an edit must never be sent as a brand-new reply/topic.
      const isUnsafeNewContentReq = (url, rawBody) => {
        if (!/\\/api\\/content\\/new-(comment|discussion)/i.test(String(url || ''))) return false;
        let mode = '';
        try {
          const parsed = typeof rawBody === 'string' ? JSON.parse(rawBody) : null;
          mode = String((parsed && parsed.mode) || '');
        } catch (_) {}
        return !/edit/i.test(mode);
      };
      const blockUnsafe = () => postBack({
        ok: false,
        reason: 'edit_mode_not_entered',
        message: '未能进入编辑模式，已阻止提交以免重复发帖'
      });
      const handleMutationResponse = (statusCode, rawBody) => {
        let json = {};
        try { json = JSON.parse(rawBody || '{}'); } catch (_) {}
        const msg = json.message || json.msg || json.error || null;
        const ok = statusCode >= 200 && statusCode < 300 && json.success !== false;
        postBack({
          ok,
          statusCode,
          reason: ok ? 'submitted' : 'server_error',
          message: msg,
          data: json
        });
      };

      if (originalFetch) {
        window.fetch = function(input, init) {
          const reqUrl = typeof input === 'string' ? input : (input && input.url);
          if (isUnsafeNewContentReq(reqUrl, init && init.body)) {
            blockUnsafe();
            return Promise.reject(new Error('blocked_unsafe_new_content'));
          }
          const p = originalFetch.apply(this, arguments);
          if (isContentMutationReq(reqUrl)) {
            p.then((res) => res.clone().text()
              .then((body) => handleMutationResponse(res.status, body))
              .catch(() => handleMutationResponse(res.status, '')))
              .catch((err) => postBack({ ok: false, reason: 'network_error', message: String(err && err.message || err) }));
          }
          return p;
        };
      }

      if (originalXHROpen && originalXHRSend) {
        ${SAFE_READ_XHR_BODY_JS_SNIPPET}
        window.XMLHttpRequest.prototype.open = function(method, url) {
          this.__nsEditUrl = url;
          return originalXHROpen.apply(this, arguments);
        };
        window.XMLHttpRequest.prototype.send = function(body) {
          if (isUnsafeNewContentReq(this.__nsEditUrl, body)) {
            blockUnsafe();
            return undefined;
          }
          if (isContentMutationReq(this.__nsEditUrl)) {
            this.addEventListener('loadend', () => {
              if (this.status > 0) {
                handleMutationResponse(this.status, readXhrBody(this));
              }
            });
            this.addEventListener('error', () => postBack({ ok: false, reason: 'network_error', message: '网络请求失败' }));
          }
          return originalXHRSend.apply(this, arguments);
        };
      }

      // Snapshot every editor before clicking 编辑, so we can tell which one is the edit editor.
      const EDITOR_SELECTOR = ".CodeMirror, textarea:not([name='q']), .cm-content[contenteditable='true'], .ProseMirror, [contenteditable='true']";
      const readEditorValue = (el) => {
        if (el && el.CodeMirror && typeof el.CodeMirror.getValue === 'function') return el.CodeMirror.getValue() || '';
        if (el && 'value' in el) return el.value || '';
        return (el && (el.innerText || el.textContent)) || '';
      };
      const preEditors = new Map();
      Array.from(document.querySelectorAll(EDITOR_SELECTOR)).forEach((el) => preEditors.set(el, readEditorValue(el)));

      editTrigger.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      editTrigger.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      editTrigger.click();

      for (let i = 0; i < 5; i += 1) {
        await sleep(110);
        if (interceptedEditUrl) {
          postBack({
            ok: true,
            reason: 'follow_edit_url',
            data: { editUrl: interceptedEditUrl }
          });
          return;
        }
      }

      const setNativeValue = (target, val) => {
        if ('value' in target) {
          const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value');
          if (desc && desc.set) desc.set.call(target, val);
          else target.value = val;
        } else {
          target.textContent = val;
        }
        target.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: val, bubbles: true, cancelable: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
      };

      if (nextTitle) {
        const titleInput =
          container.querySelector("input[placeholder*='标题']") ||
          document.querySelector(".modal input[placeholder*='标题'], #nsk-body input[placeholder*='标题']");
        if (titleInput && visible(titleInput)) {
          titleInput.focus();
          setNativeValue(titleInput, nextTitle);
          await sleep(60);
        }
      }

      // The edit editor is either a NEW editor that appeared after clicking 编辑,
      // or an existing editor whose content was just replaced with the old text (edit mode loaded).
      const findEditEditor = () => {
        const all = Array.from(document.querySelectorAll(EDITOR_SELECTOR)).filter((el) => visible(el) || (el.CodeMirror));
        const preferCm = (list) => list.find((el) => el.CodeMirror) || list[0] || null;
        const fresh = all.filter((el) => !preEditors.has(el) && !(el.closest && el.closest('.CodeMirror') && !el.CodeMirror));
        if (fresh.length) return preferCm(fresh);
        const changed = all.filter((el) => {
          if (!preEditors.has(el)) return false;
          const nowVal = readEditorValue(el);
          return nowVal.trim().length > 0 && nowVal !== preEditors.get(el);
        });
        return preferCm(changed);
      };

      const editEditor = await waitFor(findEditEditor, 4500);
      if (!editEditor) {
        postBack({ ok: false, reason: 'edit_mode_not_entered', message: '未能进入编辑模式，已取消提交（内容可能已超过可编辑时间）' });
        return;
      }

      const cm5 = editEditor.CodeMirror ? editEditor : null;
      const editor = cm5 ? null : editEditor;

      let wroteOk = false;
      if (cm5 && cm5.CodeMirror) {
        cm5.CodeMirror.focus();
        cm5.CodeMirror.setValue(nextContent);
        await sleep(80);
        if (typeof cm5.CodeMirror.getValue === 'function' && cm5.CodeMirror.getValue() === nextContent) {
          wroteOk = true;
        }
      }

      if (!wroteOk && editor) {
        editor.focus();
        editor.click();
        setNativeValue(editor, '');
        try {
          const dt = new DataTransfer();
          dt.setData('text/plain', nextContent);
          editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
        } catch (_) {}
        await sleep(90);
        setNativeValue(editor, nextContent);
        await sleep(80);
        const curVal = ('value' in editor ? editor.value : (editor.innerText || editor.textContent)) || '';
        if (curVal.trim().length > 0 || nextContent.trim().length === 0) {
          wroteOk = true;
        }
      }

      if (!wroteOk) {
        postBack({ ok: false, reason: 'fill_failed', message: '写入修改内容失败，请重试' });
        return;
      }

      const isSaveButtonLabel = (txt) =>
        /保存|修改|更新|确认|提交|发布|发送|评论|回复|编辑|save|update|submit|publish/i.test(txt) &&
        !/取消|关闭|放弃|预览|cancel|close|preview/i.test(txt);

      // Only search buttons that live next to the edit editor (walk up a few ancestors).
      const findSaveButton = () => {
        let scope = editEditor.parentElement;
        for (let depth = 0; scope && depth < 7; depth += 1) {
          const btns = Array.from(scope.querySelectorAll("button, input[type='submit'], input[type='button']"));
          const hit = btns.find((btn) => visible(btn) && !btn.disabled && isSaveButtonLabel(String(btn.innerText || btn.textContent || btn.value || '').trim()));
          if (hit) return hit;
          if (scope === document.body) break;
          scope = scope.parentElement;
        }
        return null;
      };

      const saveBtn = await waitFor(findSaveButton, 4000);
      if (!saveBtn) {
        postBack({ ok: false, reason: 'submit_button_not_found', message: '未找到保存修改按钮' });
        return;
      }

      timer = window.setTimeout(() => {
        postBack({ ok: false, reason: 'submit_timeout', message: '保存修改超时，请稍后重试' });
      }, timeoutMs);

      saveBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      saveBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      saveBtn.click();
    } catch (err) {
      postBack({ ok: false, reason: 'js_exception', message: String(err && err.message || err) });
    }
  })();
})();
true;
`,
    });

    if (!stage1Result.ok) {
      throwForBridgeFailure(stage1Result, '保存修改失败');
    }

    const followEditUrl =
      stage1Result.reason === 'follow_edit_url' &&
      typeof stage1Result.data?.editUrl === 'string' &&
      stage1Result.data.editUrl
        ? stage1Result.data.editUrl
        : null;

    if (!followEditUrl) {
      // Stage 1 already completed the inline/bottom edit directly!
      driver.prewarm(postPageUrl);
      void syncWebViewCookies('nodeseek.com');
      return;
    }

    if (
      !/\/new-discussion|[/?&]edit/i.test(followEditUrl) ||
      /\/post-\d+/i.test(new URL(followEditUrl).pathname)
    ) {
      throw new NodeSeekApiError('未能进入编辑页面，已取消提交', 400, 'API_ERROR');
    }

    // Stage 2: Dedicated edit page (e.g. /new-discussion?... for main post or standalone edit route)
    const stage2Id = nextRequestId();
    const sStage2Id = JSON.stringify(stage2Id);

    const stage2Result = await driver.execute({
      requestId: stage2Id,
      targetUrl: followEditUrl,
      timeoutMs,
      refreshAfterSuccess: false,
      buildScript: (_id, budgetMs) => `
(function() {
  const requestId = ${sStage2Id};
  const nextTitle = ${sTitle};
  const nextContent = ${sContent};
  const timeoutMs = ${Math.max(8000, budgetMs - 2000)};

  let resolved = false;
  let timer = null;
  let navPoll = null;
  const originalFetch = window.fetch;
  const originalXHROpen = window.XMLHttpRequest && window.XMLHttpRequest.prototype.open;
  const originalXHRSend = window.XMLHttpRequest && window.XMLHttpRequest.prototype.send;

  const postBack = (payload) => {
    if (resolved) return;
    resolved = true;
    if (timer) window.clearTimeout(timer);
    if (navPoll) window.clearInterval(navPoll);
    if (originalFetch) window.fetch = originalFetch;
    if (originalXHROpen) window.XMLHttpRequest.prototype.open = originalXHROpen;
    if (originalXHRSend) window.XMLHttpRequest.prototype.send = originalXHRSend;
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      __nsBridge: true,
      requestId,
      payload
    }));
  };

  ${PAGE_GUARD_JS_SNIPPET}

  (async () => {
    try {
      const guard = checkPageGuard();
      if (guard.blocked) {
        postBack({ ok: false, reason: guard.reason, message: guard.message });
        return;
      }

      if (/\\/post-\\d+/.test(String(window.location.pathname || ''))) {
        postBack({ ok: false, reason: 'edit_mode_not_entered', message: '未能进入编辑页面，已取消提交' });
        return;
      }
      let sawMutation = false;

      const sleep = (ms) => new Promise((r) => window.setTimeout(r, ms));
      const visible = (el) => {
        if (!el) return false;
        const style = window.getComputedStyle(el);
        const rect = el.getBoundingClientRect();
        return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
      };

      const waitFor = async (finder, ms) => {
        const deadline = Date.now() + ms;
        while (Date.now() < deadline) {
          const el = finder();
          if (el) return el;
          await sleep(120);
        }
        return finder();
      };

      const setNativeInputValue = (target, val) => {
        const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(target), 'value');
        if (desc && desc.set) desc.set.call(target, val);
        else target.value = val;
        target.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: val, bubbles: true, cancelable: true }));
        target.dispatchEvent(new Event('change', { bubbles: true }));
      };

      const findCodeMirror5 = () => {
        const cms = Array.from(document.querySelectorAll('#nsk-body .CodeMirror, .CodeMirror'));
        return cms.find((el) => el && el.CodeMirror && typeof el.CodeMirror.setValue === 'function') || null;
      };

      const findEditor = () =>
        document.querySelector("#nsk-body textarea[tabindex='2']") ||
        document.querySelector("textarea[tabindex='2']") ||
        document.querySelector("#nsk-body .cm-content[contenteditable='true']") ||
        document.querySelector(".cm-content[contenteditable='true']") ||
        document.querySelector(".CodeMirror textarea, .vditor textarea, .ProseMirror, #nsk-body textarea");

      await waitFor(() => findCodeMirror5() || findEditor(), 6000);

      if (nextTitle) {
        const titleInput =
          document.querySelector("#nsk-body input[placeholder*='标题']") ||
          document.querySelector("input[placeholder*='标题']") ||
          document.querySelector("input[tabindex='1']");
        if (titleInput && visible(titleInput)) {
          titleInput.focus();
          setNativeInputValue(titleInput, nextTitle);
          await sleep(80);
        }
      }

      const cm5 = findCodeMirror5();
      const editor = findEditor();
      if (!cm5 && !editor) {
        postBack({ ok: false, reason: 'editor_not_found', message: '未找到编辑页正文输入框' });
        return;
      }

      if (cm5 && cm5.CodeMirror) {
        cm5.CodeMirror.focus();
        cm5.CodeMirror.setValue(nextContent);
        await sleep(80);
      } else if (editor) {
        editor.focus();
        editor.click();
        setNativeInputValue(editor, nextContent);
        await sleep(80);
      }

      const isContentMutationReq = (url) => /\\/api\\/content\\//i.test(String(url || ''));
      const isUnsafeNewContentReq = (url, rawBody) => {
        if (!/\\/api\\/content\\/new-(comment|discussion)/i.test(String(url || ''))) return false;
        let mode = '';
        try {
          const parsed = typeof rawBody === 'string' ? JSON.parse(rawBody) : null;
          mode = String((parsed && parsed.mode) || '');
        } catch (_) {}
        return !/edit/i.test(mode);
      };
      const blockUnsafe = () => postBack({
        ok: false,
        reason: 'edit_mode_not_entered',
        message: '未能进入编辑模式，已阻止提交以免重复发帖'
      });
      const handleMutationResponse = (statusCode, rawBody) => {
        let json = {};
        try { json = JSON.parse(rawBody || '{}'); } catch (_) {}
        const msg = json.message || json.msg || json.error || null;
        const ok = statusCode >= 200 && statusCode < 300 && json.success !== false;
        postBack({
          ok,
          statusCode,
          reason: ok ? 'submitted' : 'server_error',
          message: msg,
          data: json
        });
      };

      if (originalFetch) {
        window.fetch = function(input, init) {
          const reqUrl = typeof input === 'string' ? input : (input && input.url);
          if (isUnsafeNewContentReq(reqUrl, init && init.body)) {
            blockUnsafe();
            return Promise.reject(new Error('blocked_unsafe_new_content'));
          }
          const p = originalFetch.apply(this, arguments);
          if (isContentMutationReq(reqUrl)) {
            sawMutation = true;
            p.then((res) => res.clone().text()
              .then((body) => handleMutationResponse(res.status, body))
              .catch(() => handleMutationResponse(res.status, '')))
              .catch((err) => postBack({ ok: false, reason: 'network_error', message: String(err && err.message || err) }));
          }
          return p;
        };
      }

      if (originalXHROpen && originalXHRSend) {
        ${SAFE_READ_XHR_BODY_JS_SNIPPET}
        window.XMLHttpRequest.prototype.open = function(method, url) {
          this.__nsEditPageUrl = url;
          return originalXHROpen.apply(this, arguments);
        };
        window.XMLHttpRequest.prototype.send = function(body) {
          if (isUnsafeNewContentReq(this.__nsEditPageUrl, body)) {
            blockUnsafe();
            return undefined;
          }
          if (isContentMutationReq(this.__nsEditPageUrl)) {
            sawMutation = true;
            this.addEventListener('loadend', () => {
              if (this.status > 0) {
                handleMutationResponse(this.status, readXhrBody(this));
              }
            });
            this.addEventListener('error', () => postBack({ ok: false, reason: 'network_error', message: '网络请求失败' }));
          }
          return originalXHRSend.apply(this, arguments);
        };
      }

      navPoll = window.setInterval(() => {
        if (sawMutation && /\\/post-(\\d+)-/.test(String(window.location.pathname || ''))) {
          postBack({ ok: true, statusCode: 200, reason: 'submitted' });
        }
      }, 200);

      const findSaveBtn = () => {
        const direct = document.querySelector("#nsk-body button.submit.btn:not(:disabled), button.submit.btn:not(:disabled)");
        if (direct && !direct.disabled) return direct;
        const buttons = Array.from(document.querySelectorAll("#nsk-body button, button, input[type='submit']"));
        return buttons.find((btn) => {
          const txt = String(btn.innerText || btn.textContent || btn.value || '').trim();
          return visible(btn) && !btn.disabled && /保存|修改|更新|发布|发帖|提交|发表|评论|回复|确认|save|update|publish|submit/i.test(txt) && !/取消|关闭|预览/i.test(txt);
        }) || null;
      };

      const saveBtn = await waitFor(findSaveBtn, 4500);
      if (!saveBtn) {
        postBack({ ok: false, reason: 'submit_button_not_found', message: '未找到保存按钮' });
        return;
      }

      timer = window.setTimeout(() => {
        postBack({ ok: false, reason: 'submit_timeout', message: '保存修改超时，请稍后重试' });
      }, timeoutMs);

      saveBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      saveBtn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      saveBtn.click();
    } catch (err) {
      postBack({ ok: false, reason: 'js_exception', message: String(err && err.message || err) });
    }
  })();
})();
true;
`,
    });

    void syncWebViewCookies('nodeseek.com');
    if (!stage2Result.ok) {
      throwForBridgeFailure(stage2Result, '保存修改失败');
    }
  });
}

export interface RenderedLuckyDomResult {
  html: string;
  text: string;
  domWinners?: { floor?: number; username: string; uid?: number }[];
}

/**
 * 在后台共享 WKWebView 中打开 NodeSeek 官方 `/lucky?...` Vue 开奖页面，
 * 等待前端随机种子与中奖名单渲染完成后提取结构化中奖结果与容器 HTML。
 */
export async function fetchLuckyDrawRenderedDomViaWebView(
  luckyUrl: string,
  postId?: number,
  timeoutMs = 12_000,
): Promise<RenderedLuckyDomResult | null> {
  const driver = activeDriver;
  if (!driver?.isReady()) return null;

  const requestId = nextRequestId();
  const sReqId = JSON.stringify(requestId);
  const sPostId = JSON.stringify(postId ?? 0);

  const result = await enqueueWebAction(async () => {
    const currentDriver = activeDriver;
    if (!currentDriver?.isReady()) {
      return { ok: false, reason: 'webview_unavailable' } as WebActionBridgeResult;
    }
    return currentDriver.execute({
      requestId,
      targetUrl: luckyUrl,
      reuseAnyNodeSeekPage: false,
      forceReload: false,
      timeoutMs,
      refreshAfterSuccess: false,
      buildScript: (_id, budgetMs) => `
(function() {
  const requestId = ${sReqId};
  const targetPostId = ${sPostId};
  const maxWaitMs = ${Math.max(4500, budgetMs - 1500)};
  let resolved = false;
  const postBack = (payload) => {
    if (resolved) return;
    resolved = true;
    window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({
      __nsBridge: true,
      requestId,
      payload
    }));
  };
  ${PAGE_GUARD_JS_SNIPPET}
  (async () => {
    try {
      const guard = checkPageGuard();
      if (guard.blocked && guard.reason === 'challenge_required') {
        postBack({ ok: false, reason: guard.reason, message: guard.message });
        return;
      }
      const start = Date.now();
      const extract = () => {
        const root = document.querySelector('#nsk-body') || document.querySelector('main') || document.querySelector('#app') || document.body;
        if (!root) return null;
        const text = String(root.innerText || root.textContent || '').replace(/\\s+/g, ' ').trim();
        const html = String(root.innerHTML || '');
        const domWinners = [];
        const seen = {};
        const anchors = Array.from(root.querySelectorAll('a[href*="/space/"], a[href*="/member/"]'));
        for (const a of anchors) {
          if (a.closest('header, nav, .nsk-head, #nsk-head')) continue;
          const href = a.getAttribute('href') || '';
          const m = href.match(/\\/(?:space|member)\\/([^/?#]+)/i);
          if (!m) continue;
          const rawId = decodeURIComponent(m[1]).trim();
          const name = String(a.textContent || '').trim().replace(/^@/, '') || rawId;
          if (!name || /登录|注册/i.test(name)) continue;
          const row = a.closest('tr, li, .lucky-item, .winner-item, .result-item, div') || a.parentElement;
          const rowHtml = row ? row.innerHTML : '';
          const rowText = row ? String(row.textContent || '') : '';
          let floor;
          const postLink = row ? row.querySelector('a[href*="/post-"]') : null;
          const postHref = postLink ? (postLink.getAttribute('href') || '') : '';
          const pm = postHref.match(/#(\\d+)\\b/) || rowHtml.match(/\\/post-\\d+-\\d+#(\\d+)\\b/);
          const fm = rowText.match(/#(\\d{1,6})\\b/) || rowText.match(/第?\\s*(\\d{1,6})\\s*楼/);
          if (pm) floor = Number(pm[1]);
          else if (fm) floor = Number(fm[1]);
          if (floor === undefined && !/中奖|获奖|幸运|开奖结果|winner|lucky/i.test(rowText + ' ' + text)) continue;
          const key = String(floor || 'x') + ':' + name.toLowerCase();
          if (seen[key]) continue;
          seen[key] = true;
          domWinners.push({
            floor,
            username: name,
            uid: /^\\d+$/.test(rawId) ? Number(rawId) : undefined
          });
        }
        if (domWinners.length === 0 && targetPostId > 0) {
          const floorAnchors = Array.from(root.querySelectorAll('a[href*="/post-' + targetPostId + '-"]'));
          for (const fa of floorAnchors) {
            const href = fa.getAttribute('href') || '';
            const fm = href.match(/#(\\d+)\\b/);
            if (!fm) continue;
            const fl = Number(fm[1]);
            const key = 'f:' + fl;
            if (!fl || seen[key]) continue;
            seen[key] = true;
            const label = String(fa.textContent || '').trim().replace(/^@/, '');
            domWinners.push({
              floor: fl,
              username: label && !/^#?\\d+\\s*楼?$/.test(label) ? label : ('#' + fl + ' 楼')
            });
          }
        }
        const ready =
          domWinners.length > 0 ||
          /未到开奖时间|尚未开奖|暂无符合条件|没有符合条件|无人中奖|中奖名单|开奖结果/i.test(text);
        return { html, text, domWinners, ready };
      };

      let latest = extract();
      while ((!latest || !latest.ready || (latest.domWinners.length === 0 && /加载中|计算中|loading/i.test(latest.text))) && Date.now() - start < maxWaitMs) {
        await new Promise((r) => window.setTimeout(r, 320));
        latest = extract();
      }
      postBack({
        ok: true,
        data: latest || { html: '', text: '', domWinners: [] }
      });
    } catch (err) {
      postBack({ ok: false, reason: 'js_exception', message: String(err && err.message || err) });
    }
  })();
})();
true;
`,
    });
  });

  if (!result.ok || !result.data) {
    return null;
  }
  const data = result.data as Partial<RenderedLuckyDomResult>;
  return {
    html: typeof data.html === 'string' ? data.html : '',
    text: typeof data.text === 'string' ? data.text : '',
    domWinners: Array.isArray(data.domWinners) ? data.domWinners : undefined,
  };
}

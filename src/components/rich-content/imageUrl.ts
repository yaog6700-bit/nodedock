const IPV4_HOSTNAME_REGEX = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/**
 * 将公共域名默认端口下的 `http://` 图片 URL 自动升级为 `https://`。
 * iOS ATS 默认拦截明文 HTTP 图片请求，而现代桌面浏览器会自动升级 HTTPS 页面内的混合内容图片；
 * localhost、`.local`、裸 IP 与非 80 自定义端口保持原样不改写。
 */
export function upgradeInsecureImageUrl(url: string): string {
  if (!url || !/^http:\/\//i.test(url)) {
    return url;
  }

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:') {
      return url;
    }
    if (parsed.port && parsed.port !== '80') {
      return url;
    }

    const hostname = parsed.hostname.toLowerCase();
    if (
      !hostname ||
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      IPV4_HOSTNAME_REGEX.test(hostname) ||
      hostname.includes(':') ||
      hostname.startsWith('[')
    ) {
      return url;
    }

    if (/^http:\/\/[^/?#]+:80(?:[/?#]|$)/i.test(url)) {
      parsed.protocol = 'https:';
      parsed.port = '';
      return parsed.toString();
    }

    return url.replace(/^http:\/\//i, 'https://');
  } catch {
    return url;
  }
}

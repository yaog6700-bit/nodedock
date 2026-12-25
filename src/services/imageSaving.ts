import { Directory, File, Paths } from 'expo-file-system';
import { Image } from 'expo-image';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import { Platform, Share } from 'react-native';

import { isAnsiTerminalImageUrl } from '@/utils/ansiTerminal';
import {
  buildNodeSeekImageSource,
  ensureRasterizedSvgUri,
  ensureRenderedAnsiTerminalUri,
  getCachedRasterizedSvg,
  getCachedRenderedAnsiTerminal,
  isSvgImageUrl,
} from '@/utils/nodeseekImage';

/**
 * 博文内图片/视频按住菜单 & 大图预览的「保存到相册 / 保存全部 / 分享」：
 * 先复用 expo-image 已有的磁盘缓存（不重复下载），没有再带同样的请求头下载到临时目录。
 */

const EXPORT_DIR_NAME = 'nodedock-image-export';
const IMAGE_EXTENSIONS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'heic', 'avif'];
const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'webm'];

export type MediaKind = 'image' | 'gif' | 'video';

export function detectMediaKind(uri: string): MediaKind {
  if (/^data:image\/gif;/i.test(uri)) return 'gif';
  if (/^data:video\//i.test(uri)) return 'video';
  const ext = guessImageExtension(uri);
  if (ext === 'gif') return 'gif';
  if (VIDEO_EXTENSIONS.includes(ext)) return 'video';
  return 'image';
}

export function guessImageExtension(uri: string): string {
  const dataMatch = uri.match(/^data:(?:image|video)\/([a-z0-9+.-]+);/i);
  if (dataMatch) {
    const sub = dataMatch[1].toLowerCase();
    return sub === 'svg+xml' ? 'svg' : sub === 'jpeg' ? 'jpg' : sub === 'quicktime' ? 'mov' : sub;
  }
  const path = uri.split(/[?#]/)[0] ?? '';
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (IMAGE_EXTENSIONS.includes(ext)) return ext === 'jpeg' ? 'jpg' : ext;
  if (VIDEO_EXTENSIONS.includes(ext)) return ext;
  return 'jpg';
}

/** 简单稳定的文件名（djb2 哈希），同一媒体重复保存不会堆积临时文件。 */
export function exportFileName(uri: string): string {
  let hash = 5381;
  for (let i = 0; i < uri.length; i += 1) {
    hash = ((hash << 5) + hash + uri.charCodeAt(i)) >>> 0;
  }
  const kind = detectMediaKind(uri);
  const prefix = kind === 'video' ? 'vid' : 'img';
  return `${prefix}-${hash.toString(16)}.${guessImageExtension(uri)}`;
}

function exportDirectory(): Directory {
  const dir = new Directory(Paths.cache, EXPORT_DIR_NAME);
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

/** 把图片或视频准备成本地文件，返回 file:// 地址。 */
export async function prepareLocalImageFile(rawUri: string): Promise<File> {
  if (rawUri.startsWith('file://')) {
    const direct = new File(rawUri);
    if (direct.exists) return direct;
  }

  if (isAnsiTerminalImageUrl(rawUri)) {
    const ansiRes =
      getCachedRenderedAnsiTerminal(rawUri) ?? (await ensureRenderedAnsiTerminalUri(rawUri));
    if (ansiRes?.uri?.startsWith('file://')) {
      const pngFile = new File(ansiRes.uri);
      if (pngFile.exists) return pngFile;
    }
    throw new Error('终端报告图片尚未生成完成');
  }

  if (isSvgImageUrl(rawUri)) {
    const raster = getCachedRasterizedSvg(rawUri) ?? (await ensureRasterizedSvgUri(rawUri));
    if (raster?.uri?.startsWith('file://')) {
      const pngFile = new File(raster.uri);
      if (pngFile.exists && (pngFile.size ?? 0) > 0) return pngFile;
    }
    throw new Error('SVG 矢量图转换失败，请稍后重试');
  }

  const dir = exportDirectory();
  const target = new File(dir, exportFileName(rawUri));
  if (target.exists) {
    if ((target.size ?? 0) > 0) {
      return target;
    }
    try {
      target.delete();
    } catch {
      // ignore cleanup error for empty leftover file
    }
  }

  if (rawUri.startsWith('data:')) {
    const base64 = rawUri.slice(rawUri.indexOf(',') + 1);
    target.create({ overwrite: true });
    target.write(base64, { encoding: 'base64' });
    return target;
  }

  const source = buildNodeSeekImageSource(rawUri);
  const cachedPath =
    detectMediaKind(rawUri) !== 'video' && source.cacheKey
      ? await Image.getCachePathAsync(source.cacheKey)
      : null;
  if (cachedPath) {
    const cached = new File(cachedPath.startsWith('file://') ? cachedPath : `file://${cachedPath}`);
    if (cached.exists) {
      cached.copy(target);
      return target;
    }
  }

  return File.downloadFileAsync(source.uri, target, {
    headers: source.headers,
    idempotent: true,
  });
}

async function ensureLibraryWritePermission(): Promise<void> {
  const permission = await requestPermissionsAsync(true);
  if (!permission.granted) {
    throw new Error('没有相册写入权限，请在系统设置中允许 NodeDock 添加照片');
  }
}

export async function saveImageToLibrary(rawUri: string): Promise<MediaKind> {
  await ensureLibraryWritePermission();
  const file = await prepareLocalImageFile(rawUri);
  await Asset.create(file.uri);
  return detectMediaKind(rawUri);
}

export async function saveAllImagesToLibrary(uris: readonly string[]): Promise<{
  saved: number;
  failed: number;
}> {
  const unique = Array.from(new Set(uris.filter(Boolean)));
  if (unique.length === 0) return { saved: 0, failed: 0 };
  await ensureLibraryWritePermission();
  let saved = 0;
  let failed = 0;
  for (const uri of unique) {
    try {
      const file = await prepareLocalImageFile(uri);
      await Asset.create(file.uri);
      saved += 1;
    } catch {
      failed += 1;
    }
  }
  return { saved, failed };
}

export async function shareImage(rawUri: string): Promise<void> {
  if (Platform.OS === 'ios') {
    const file = await prepareLocalImageFile(rawUri);
    await Share.share({ url: file.uri });
    return;
  }
  // Android 的系统分享不接受本地文件地址，这里分享原图链接
  await Share.share({ message: rawUri.startsWith('data:') ? '图片' : rawUri });
}

import { Directory, File, Paths } from 'expo-file-system';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { getDevicePrefs, loadDevicePrefs } from '@/store/devicePrefs';
import { logger } from '@/utils/logger';
import { isImageCacheEntry } from '@/utils/storageCache';

/**
 * 图片磁盘缓存上限：超出时按修改时间从旧到新删除，删到上限的 90% 为止（留一点余量，避免每次都清）。
 * 只在 iOS 上执行：expo-image 在 iOS 用 SDWebImage，缓存就是一个个独立文件，删掉只是变成「未命中」；
 * Android 的 Glide 用带日志的磁盘缓存，并且自带 250MB 上限，这里不去动它。
 */

export interface CacheFileEntry {
  uri: string;
  size: number;
  /** 毫秒时间戳 */
  modifiedAt: number;
}

export interface EvictionPlan {
  totalBytes: number;
  toDelete: CacheFileEntry[];
  freedBytes: number;
}

export const EVICTION_TARGET_RATIO = 0.9;

export function planCacheEviction(
  files: readonly CacheFileEntry[],
  limitBytes: number,
  targetRatio = EVICTION_TARGET_RATIO,
): EvictionPlan {
  const totalBytes = files.reduce((sum, file) => sum + Math.max(0, file.size), 0);
  if (limitBytes <= 0 || totalBytes <= limitBytes) {
    return { totalBytes, toDelete: [], freedBytes: 0 };
  }
  const target = limitBytes * targetRatio;
  const oldestFirst = [...files].sort((a, b) => a.modifiedAt - b.modifiedAt);
  const toDelete: CacheFileEntry[] = [];
  let remaining = totalBytes;
  for (const file of oldestFirst) {
    if (remaining <= target) break;
    toDelete.push(file);
    remaining -= Math.max(0, file.size);
  }
  return { totalBytes, toDelete, freedBytes: totalBytes - remaining };
}

function collectFiles(dir: Directory, out: CacheFileEntry[], depth = 0) {
  if (depth > 4) return;
  let children: (Directory | File)[] = [];
  try {
    children = dir.list();
  } catch {
    return;
  }
  for (const child of children) {
    if (child instanceof File) {
      out.push({
        uri: child.uri,
        size: child.size ?? 0,
        modifiedAt: child.modificationTime ?? 0,
      });
    } else {
      collectFiles(child, out, depth + 1);
    }
  }
}

export function collectImageCacheFiles(): CacheFileEntry[] {
  const out: CacheFileEntry[] = [];
  let roots: (Directory | File)[] = [];
  try {
    roots = new Directory(Paths.cache).list();
  } catch {
    return out;
  }
  for (const entry of roots) {
    if (entry instanceof Directory && isImageCacheEntry(entry.name)) {
      collectFiles(entry, out);
    }
  }
  return out;
}

let running = false;

/** 按当前设置执行一次清理，返回释放的字节数。 */
export async function enforceImageCacheLimit(): Promise<number> {
  if (Platform.OS !== 'ios' || running) return 0;
  running = true;
  try {
    await loadDevicePrefs();
    const limitMB = getDevicePrefs().imageCacheLimitMB;
    if (limitMB <= 0) return 0;
    const plan = planCacheEviction(collectImageCacheFiles(), limitMB * 1024 * 1024);
    if (plan.toDelete.length === 0) return 0;
    let freed = 0;
    for (const entry of plan.toDelete) {
      try {
        new File(entry.uri).delete();
        freed += entry.size;
      } catch {
        // 文件可能正被读取，跳过
      }
    }
    logger.info(
      `[ImageCache] 上限 ${limitMB}MB，清理 ${plan.toDelete.length} 个文件，释放 ${Math.round(freed / 1024 / 1024)}MB`,
    );
    return freed;
  } finally {
    running = false;
  }
}

/** 启动 15 秒后在后台检查一次，避免和首屏抢 IO。 */
export function useImageCacheLimitOnLaunch(): void {
  useEffect(() => {
    if (Platform.OS !== 'ios') return;
    const timer = setTimeout(() => {
      void enforceImageCacheLimit().catch(() => 0);
    }, 15_000);
    return () => clearTimeout(timer);
  }, []);
}

export type RetapTabKey = 'home' | 'nodes' | 'notifications' | 'me' | 'search';
type TabRetapListener = () => void;

const tabListeners: Record<RetapTabKey, Set<TabRetapListener>> = {
  home: new Set(),
  nodes: new Set(),
  notifications: new Set(),
  me: new Set(),
  search: new Set(),
};

export function subscribeTabRetap(tab: RetapTabKey, listener: TabRetapListener): () => void {
  tabListeners[tab].add(listener);
  return () => {
    tabListeners[tab].delete(listener);
  };
}

export function emitTabRetap(tab: RetapTabKey): void {
  for (const listener of tabListeners[tab]) {
    listener();
  }
}

export function subscribeHomeTabRetap(listener: TabRetapListener): () => void {
  return subscribeTabRetap('home', listener);
}

export function emitHomeTabRetap(): void {
  emitTabRetap('home');
}

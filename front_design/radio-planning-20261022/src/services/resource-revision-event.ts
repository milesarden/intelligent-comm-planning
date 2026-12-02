const eventName = 'radio-planning:resources-committed';
const storageKey = () => `${eventName}:${window.location.pathname}`;

// 只发送刷新提示。资源数据和权限仍由当前页面从服务端读取。
export function notifyResourceCommit() {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(eventName));
  try { window.localStorage.setItem(storageKey(), `${Date.now()}:${Math.random()}`); }
  catch { /* 禁用本地存储时，当前页面仍可收到刷新提示。 */ }
}
export function onResourceCommit(refresh: () => void) {
  const storage = (event: StorageEvent) => {
    if (event.key === storageKey() && event.newValue) refresh();
  };
  window.addEventListener(eventName, refresh);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(eventName, refresh);
    window.removeEventListener('storage', storage);
  };
}

/**
 * Android answers a video-only filter with its photo picker, which has no way to reach Samsung's
 * Eigene Dateien (My Files). Without a filter the browser asks which app to pick with instead.
 * Not showOpenFilePicker: that always opens Android's own file viewer.
 */
export function videoAccept(userAgent = navigator.userAgent): string | undefined {
  return /Android/i.test(userAgent) ? undefined : 'video/*,.mp4,.mov,.m4v,.webm';
}

/** Without a filter any file can come back. Some file apps give no type, so then the clip gets a chance. */
export function mayBeVideo(file: { name: string; type: string }): boolean {
  if (file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|3gp)$/i.test(file.name)) return true;
  return (!file.type || file.type === 'application/octet-stream') && !/\.[a-z][a-z0-9]{1,4}$/i.test(file.name);
}

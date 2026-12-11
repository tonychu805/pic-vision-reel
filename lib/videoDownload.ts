// HTTP errors have bodies too. Never offer one as a downloaded/shared video.
//
// cache: 'no-store' (2026-10-29) skips the HTTP cache so this CORS fetch
// never reuses a <video> element's non-CORS response. The "有影片無法載入"
// banner it was meant to fix (one clip per page) turned out to be the first
// clip's <link rel="preload">, removed 2026-12-11 (see wide-view.tsx).
export async function fetchVideoBlob(url: string, init?: RequestInit): Promise<Blob> {
  const response = await fetch(url, { ...init, cache: 'no-store' })
  if (!response.ok) throw new Error(`video download: HTTP ${response.status}`)
  return response.blob()
}

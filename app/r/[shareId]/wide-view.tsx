import { notFound } from 'next/navigation'
import { videosEndpoint, type VideoAddresses } from '@/lib/videoAddresses'
import { currentLang } from '@/lib/lang-server'
import ReelShareClient from './reel-share-client'
import type { ShareReel } from './load'

// The 16:9 page: every reel of the session (rally clips, quick hits, full
// reel) in a carousel. The default view until 2026-10-28; now the default
// only for a share with no 9:16 crops, and at /r/<id>/wide for the rest.
// countOpen: this is the page the link opened (no 9:16 crops yet), not the
// /wide page reached from the vertical one, which already counted the open.
export default async function WideView({ shareId, reels, addresses, countOpen = false, verticalHref = null }: { shareId: string; reels: ShareReel[]; addresses: VideoAddresses; countOpen?: boolean; verticalHref?: string | null }) {
  const slides = reels
    .filter((r) => addresses.videos[r.id])
    .map((r) => ({
      id: r.id,
      kind: r.kind as 'full' | 'burst' | 'rally',
      rallyRank: r.rally_rank,
      badge: r.badge ?? null,
      playTime: r.play_time ?? null,
      videoUrl: addresses.videos[r.id],
      durationSec: r.duration_sec,
      rallyCount: r.rally_count,
    }))
  if (slides.length === 0) notFound()

  const first = reels[0]

  // Rendered here (server component) so the connection to the video host
  // opens before any client JS has downloaded. The client component then
  // fetches the on-screen slide, the next one and then the other rally clips
  // as Blobs (lib/loadWindow.ts), so share tiles can call navigator.share()
  // synchronously off the tap -- an awaited fetch mid-gesture silently
  // misses Safari's activation window.
  //
  // No <link rel="preload" as="fetch"> for the first clip (removed
  // 2026-12-11): Chromium hands that preloaded response to the client's
  // fetch, and reading its body then fails ("Failed to fetch"), so the first
  // clip always showed "有影片無法載入". Measured on a production page.
  const cdnOrigin = new URL(slides[0].videoUrl).origin

  return (
    <>
      <link rel="preconnect" href={cdnOrigin} crossOrigin="anonymous" />
      <ReelShareClient
        shareId={shareId}
        countOpen={countOpen}
        verticalHref={verticalHref}
        slides={slides}
        addressesExpireAt={addresses.expiresAt}
        videosEndpoint={videosEndpoint(shareId)}
        venueName={first.brand_name ?? 'Your venue'}
        logoKey={first.brand_logo_key}
        logoInk={first.brand_logo_ink}
        cameraLabel={first.camera_label}
        createdAt={first.created_at}
        lang={await currentLang()}
      />
    </>
  )
}

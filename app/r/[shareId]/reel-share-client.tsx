'use client'

import Wordmark from '@/components/wordmark'
import LegalLinks from '@/components/legal-links'
import { useCanGoBack } from '@/lib/useCanGoBack'
import { BRAND_ICONS, type BrandIcon } from './brandIcons'
import Script from 'next/script'
import { useEffect, useMemo, useRef, useState } from 'react'
import { needsRefresh, REFRESH_BEFORE_MS } from '@/lib/videoAddresses'
import { brandLogoUrl } from '@/lib/brandLogo'
import { nextToPrefetch, slidesToLoad } from '@/lib/loadWindow'
import { fetchVideoBlob } from '@/lib/videoDownload'
import { t, type Lang, type StringKey } from '@/lib/i18n'
import LangSwitch from '@/components/lang-switch'
import { openedFromShare, recordActivity, sharedLink, viewThreshold, type ActivityKind } from '@/lib/activity'

// Feedback form (Tally, form ODRRQR) for the player actually watching
// their highlight -- not the venue operator's console. Tally's own script
// turns any element with `data-tally-open` into a popup trigger; nothing
// else to wire up.
const TALLY_FORM_ID = 'ODRRQR'

// How sharing works on this page (revised 2026-09-24, operator: sharing the
// page link instead of the footage wasn't what players wanted).
//
// Every tile shares the VIDEO itself: it attaches the current clip as a file
// to the phone's own share panel (Web Share API, `navigator.share` with
// `files`), and the player picks the app there. That is the only way a web
// page can hand a video to another app: no platform offers a web link that
// arrives with a video already loaded. Verified for Instagram on a real
// device (iOS, 2026-09-04): its share extension shows Instagram's own
// Reel/Post/Story picker; what Facebook, X, WhatsApp, LINE, Messenger and
// Messages show after that tap is theirs, not something this page controls.
//
// A browser that can't attach files (most desktop browsers) falls back to
// the tile's old link-sharing address where it has one (Facebook sharer, X
// intent, WhatsApp, LINE, Messenger, SMS), so those still share the page
// link there. Threads was removed: it didn't take the video.
//
// ADR-076 (2026-09-04): a session can now produce multiple reels -- "full"
// (whole rally, now a shorter clip), "burst" (just each rally's
// peak-intensity moment, "quick hits"), and, since 2026-09-12, up to 10
// individual "rally" clips (the same top-ranked rallies "full" is built
// from, delivered as separate un-concatenated files instead of one reel,
// ordered by rally_rank -- best score first). All share one page via
// share_id, shown as a horizontal scroll-snap carousel; the DB's own
// ORDER BY (get_reels_by_share_id) is what puts rally clips first, burst
// second, full last -- this component just renders whatever order the
// slides prop already arrives in. Videos are prefetched as Blobs because
// Safari requires navigator.share() to run inside the same user-gesture
// window as the tap, with nothing awaited first. The slide on screen and
// the next one are fetched first, then the other rally clips one at a time
// (lib/loadWindow.ts, 2026-11-22), so Share rarely waits after a swipe. A
// slide still loading shows a spinner on its tiles until it is ready.
//
// Every share tile and Download act on whichever slide is currently
// centered in the carousel (an IntersectionObserver drives activeIndex);
// only Copy link is unaffected, since it carries this page's URL, not a
// specific video. Download all shares every slide's video at once via a
// multi-file navigator.share(), falling back to sequential plain downloads
// if the browser doesn't support a multi-file share. Because the slides
// aren't all loaded up front, it takes two taps: the first fetches whatever
// is missing, the second ("Ready: tap to save all") shares them inside
// Safari's tap window.

type Slide = {
  id: string
  kind: 'full' | 'burst' | 'rally'
  rallyRank: number | null
  badge: string | null
  playTime: string | null
  videoUrl: string
  durationSec: number | null
  rallyCount: number | null
}

const socials = [
  { label: 'Instagram', icon: BRAND_ICONS.instagram },
  { label: 'TikTok', icon: BRAND_ICONS.tiktok },
  { label: 'Facebook', icon: BRAND_ICONS.facebook, hrefFor: (url: string) => `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}` },
  { label: 'X', icon: BRAND_ICONS.x, hrefFor: (url: string) => `https://twitter.com/intent/tweet?url=${encodeURIComponent(url)}` },
]

const messengers = [
  { label: 'WhatsApp', icon: BRAND_ICONS.whatsapp, hrefFor: (url: string) => `https://wa.me/?text=${encodeURIComponent(url)}` },
  { label: 'LINE', icon: BRAND_ICONS.line, hrefFor: (url: string) => `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(url)}` },
  { label: 'Messenger', icon: BRAND_ICONS.messenger, hrefFor: (url: string) => `fb-messenger://share?link=${encodeURIComponent(url)}` },
  { label: 'Messages', labelKey: 'messages' as const, icon: BRAND_ICONS.messages, hrefFor: (url: string) => `sms:?body=${encodeURIComponent(url)}` },
]

function sanitize(part: string) {
  return part.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '')
}

// 'rally' slides need their own rank in the label ("Rally 3"), so this is
// a function rather than the static Record the two fixed kinds used to be
// enough for.
// A badged rally reads as its badge ("Kitchen War") instead of its number.
const BADGE_KEYS: Record<string, StringKey> = {
  'Kitchen War': 'badgeKitchenWar',
  'Quick Hands': 'badgeQuickHands',
  'Hardest Swing': 'badgeHardestSwing',
  'First Strike': 'badgeFirstStrike',
  'Killer Shot': 'badgeKillerShot',
}

function kindLabel(slide: Slide, lang: Lang): string {
  if (slide.kind === 'rally' && slide.badge && BADGE_KEYS[slide.badge]) return t(lang, BADGE_KEYS[slide.badge])
  if (slide.kind === 'rally') return t(lang, 'rally', { n: slide.rallyRank ?? '' }).trim()
  return t(lang, slide.kind === 'burst' ? 'quickHits' : 'fullReel')
}

export default function ReelShareClient({
  shareId,
  countOpen = false,
  verticalHref = null,
  slides,
  addressesExpireAt,
  videosEndpoint,
  venueName,
  logoKey,
  logoInk,
  cameraLabel,
  createdAt,
  lang,
}: {
  shareId: string
  countOpen?: boolean
  // The vertical (9:16) page for this share, when the session has crops.
  verticalHref?: string | null
  slides: Slide[]
  addressesExpireAt: string
  videosEndpoint: string
  venueName: string
  logoKey: string | null
  logoInk: 'light' | 'dark' | null
  cameraLabel: string | null
  createdAt: string
  lang: Lang
}) {
  const canGoBack = useCanGoBack()
  const viewed = useRef<Set<string>>(new Set())
  const record = (kind: ActivityKind, reelId?: string) => recordActivity(shareId, kind, reelId)
  const opened = useRef(false)
  useEffect(() => {
    if (!countOpen || opened.current) return
    opened.current = true
    recordActivity(shareId, 'page_open', null, openedFromShare(window.location.search))
  }, [shareId, countOpen])
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const [appShareState, setAppShareState] = useState<Record<string, 'idle' | 'working'>>({})
  const [activeIndex, setActiveIndex] = useState(0)
  const [blobs, setBlobs] = useState<(Blob | null)[]>(() => slides.map(() => null))
  const ready = blobs.map(Boolean)
  const [failedDownloads, setFailedDownloads] = useState<number[]>([])

  const scrollRef = useRef<HTMLDivElement>(null)
  const slideRefs = useRef<(HTMLDivElement | null)[]>([])
  const videoRefs = useRef<(HTMLVideoElement | null)[]>([])
  const ratiosRef = useRef<Record<number, number>>({})

  const dateStr = useMemo(() => new Date(createdAt).toISOString().slice(0, 10), [createdAt])

  // Signed video addresses last an hour (ADR-142). They're refreshed on a
  // timer before they run out, and checked again before every load, so a
  // page left open keeps working. A ref, not state, for the addresses
  // themselves: load() and the download fallback read them synchronously.
  const addressesRef = useRef<{ expiresAt: string; byId: Record<string, string> }>({
    expiresAt: addressesExpireAt,
    byId: Object.fromEntries(slides.map((sl) => [sl.id, sl.videoUrl])),
  })
  // What each <video> element streams from. Refreshed with the rest, except
  // for a video that is playing right then: swapping its source would
  // restart it, and its current address has at least REFRESH_BEFORE_MS left.
  const [srcById, setSrcById] = useState<Record<string, string>>(() => addressesRef.current.byId)
  async function refreshAddresses() {
    try {
      const res = await fetch(videosEndpoint, { cache: 'no-store' })
      if (!res.ok) return
      const body = (await res.json()) as { expiresAt: string; videos: Record<string, string> }
      addressesRef.current = { expiresAt: body.expiresAt, byId: { ...addressesRef.current.byId, ...body.videos } }
      setSrcById((prev) => {
        const next = { ...prev }
        slides.forEach((sl, i) => {
          const el = videoRefs.current[i]
          if (el && !el.paused) return
          if (body.videos[sl.id]) next[sl.id] = body.videos[sl.id]
        })
        return next
      })
    } catch {
      // Offline for a moment: the next check tries again.
    }
  }
  async function videoUrlFor(slide: Slide): Promise<string> {
    if (needsRefresh(addressesRef.current.expiresAt)) await refreshAddresses()
    return addressesRef.current.byId[slide.id] ?? slide.videoUrl
  }
  useEffect(() => {
    const id = setInterval(() => {
      if (needsRefresh(addressesRef.current.expiresAt, Date.now() + REFRESH_BEFORE_MS)) refreshAddresses()
    }, 60_000)
    return () => clearInterval(id)
    // refreshAddresses only reads refs and the stable endpoint prop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function fileNameFor(slide: Slide) {
    const suffix = slide.kind === 'burst' ? '_quick_hits' : slide.kind === 'rally' ? `_rally_${slide.rallyRank}` : ''
    return `${sanitize(cameraLabel || 'Highlight')}_${sanitize(venueName)}_${dateStr}${suffix}.mp4`
  }

  // Fetch one slide's video as a Blob, once. Blobs are kept for the life of
  // the page, so swiping back never re-downloads.
  const requestedRef = useRef<Set<number>>(new Set())
  const mountedRef = useRef(true)
  useEffect(() => () => {
    mountedRef.current = false
  }, [])

  function load(i: number) {
    if (requestedRef.current.has(i)) return
    requestedRef.current.add(i)
    setFailedDownloads((prev) => prev.filter((failed) => failed !== i))
    const slide = slides[i]
    videoUrlFor(slide)
      .then((url) => fetchVideoBlob(url, i === activeIndex ? ({ priority: 'high' } as RequestInit) : undefined))
      .then((blob) => {
        if (!mountedRef.current) return
        setBlobs((prev) => {
          const next = [...prev]
          next[i] = blob
          return next
        })
      })
      .catch(() => {
        requestedRef.current.delete(i)
        if (!mountedRef.current) return
        setFailedDownloads((prev) => [...prev, i])
        setWantAll(false)
      })
  }

  // The slide on screen and the next one -- see the header comment.
  useEffect(() => {
    slidesToLoad(activeIndex, slides.length).forEach(load)
    // load() only reads refs and the stable slides prop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex])

  // Then every other rally clip, one at a time (lib/loadWindow.ts). The full
  // reel and quick hits are long and rarely shared, so they wait for a tap.
  useEffect(() => {
    const inFlight = [...requestedRef.current].filter((i) => !blobs[i]).length
    const skip = (i: number) => slides[i].kind !== 'rally' || requestedRef.current.has(i) || !!blobs[i] || failedDownloads.includes(i)
    const next = nextToPrefetch(activeIndex, slides.length, inFlight, skip)
    if (next !== null) load(next)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeIndex, blobs, failedDownloads])

  // Tracks which slide is most visible inside the scroll container --
  // accumulates ratios across observer callbacks (a batch only reports
  // entries that crossed a threshold, not every slide's current state)
  // so the "most visible" pick stays correct even mid-scroll.
  useEffect(() => {
    if (slides.length <= 1) return
    const container = scrollRef.current
    if (!container) return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const idx = Number((entry.target as HTMLElement).dataset.index)
          ratiosRef.current[idx] = entry.isIntersecting ? entry.intersectionRatio : 0
        }
        let bestIdx = 0
        let bestRatio = -1
        for (const [k, v] of Object.entries(ratiosRef.current)) {
          if (v > bestRatio) {
            bestRatio = v
            bestIdx = Number(k)
          }
        }
        setActiveIndex(bestIdx)
      },
      { root: container, threshold: [0.5, 0.75, 0.95] },
    )
    slideRefs.current.forEach((el) => el && observer.observe(el))
    return () => observer.disconnect()
  }, [slides.length])

  // Autoplay whichever slide is active -- the very first one on open, and
  // whichever one scrolls into view after that (activeIndex, tracked by
  // the observer above, covers both). Every other slide is paused rather
  // than left running: a scroll-snap carousel only ever shows one at a
  // time, so a background one still playing would be wasted decode work
  // and, worse, a second audio track. Muted is what makes the initial
  // autoplay reliable at all -- every mainstream browser (this page's own
  // iOS Safari audience very much included) blocks unmuted autoplay
  // outright; the native `controls` bar still lets someone unmute by hand.
  // .play() is a Promise that rejects if the browser declines anyway (a
  // user interaction requirement this muted/playsInline combo is meant to
  // satisfy, but not guaranteed on every browser) -- caught and ignored,
  // since a video that simply sits on its poster frame until tapped is a
  // fine fallback, not an error.
  useEffect(() => {
    videoRefs.current.forEach((video, i) => {
      if (!video) return
      if (i === activeIndex) {
        video.play().catch(() => {})
      } else {
        video.pause()
      }
    })
  }, [activeIndex])

  const shareUrl = sharedLink(`${process.env.NEXT_PUBLIC_APP_URL}/r/${shareId}`)

  async function copyLink() {
    setCopied(false)
    setCopyFailed(false)
    try {
      await navigator.clipboard.writeText(shareUrl)
      record('link_share')
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopyFailed(true)
    }
  }

  // linkFallback: where a browser that can't attach files should go instead
  // (the app's own link-sharing address); without one it shares or opens
  // the link another way, as before.
  async function shareToApp(label: string, index: number, linkFallback?: string) {
    if (appShareState[label] === 'working' || !ready[index]) return
    setAppShareState((s) => ({ ...s, [label]: 'working' }))
    try {
      const slide = slides[index]
      // The common case: prefetch already finished, so this is a plain
      // in-memory Blob -- everything up to and including the
      // navigator.share() call below runs synchronously off the click,
      // no `await` in between, which is what keeps it inside Safari's
      // user-gesture window. Failed downloads must be retried first.
      const blob = blobs[index]!
      const file = new File([blob], fileNameFor(slide), { type: blob.type || 'video/mp4' })

      const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean }
      if (nav.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: t(lang, 'shareTitleOne', { venue: venueName }) })
        // The Download button opens the same panel (to get "Save Video"); it counts as a save.
        record(label === 'Download' ? 'download' : 'clip_share', slide.id)
      } else if (linkFallback) {
        // Opened straight off the tap (nothing awaited first when the video
        // was prefetched), so it isn't treated as a pop-up.
        window.open(linkFallback, '_blank', 'noopener,noreferrer')
        record('link_share')
      } else if (navigator.share) {
        // This browser's Web Share API doesn't support file attachments
        // (older/desktop browsers) -- fall back to sharing the link only.
        await navigator.share({ url: shareUrl, title: t(lang, 'shareTitleOne', { venue: venueName }) })
        record('link_share')
      } else {
        // No Web Share API at all -- just download, no share sheet exists here.
        record('download', slide.id)
        window.location.href = addressesRef.current.byId[slide.id] ?? slide.videoUrl
      }
    } catch {
      // Share sheet cancelled, or the fetch failed -- either way just
      // reset, nothing else to do.
    }
    setAppShareState((s) => ({ ...s, [label]: 'idle' }))
  }

  // First tap: fetch every slide not loaded yet. The share itself has to wait
  // for a second tap, since Safari only opens the share panel straight off a
  // tap with nothing awaited first.
  const [wantAll, setWantAll] = useState(false)

  async function downloadAll() {
    const label = 'Download all'
    if (slides.some((_, i) => !ready[i])) {
      setWantAll(true)
      slides.forEach((_, i) => load(i))
      return
    }
    if (appShareState[label] === 'working') return
    setAppShareState((s) => ({ ...s, [label]: 'working' }))
    try {
      const files = slides.map((slide, i) => {
        const blob = blobs[i]! // Only successful downloads count as ready.
        return new File([blob], fileNameFor(slide), { type: blob.type || 'video/mp4' })
      })
      const nav = navigator as Navigator & { canShare?: (data: { files: File[] }) => boolean }
      if (nav.canShare?.({ files })) {
        await navigator.share({ files, title: t(lang, 'shareTitleMany', { venue: venueName }) })
      } else {
        // Multi-file share not supported here -- fall back to a plain
        // sequential download per file. A second navigator.share() call
        // off the same tap would just fail anyway once the first
        // consumes the user-activation window, so this isn't a share
        // sheet for either file, just a direct save of both.
        for (const file of files) {
          const url = URL.createObjectURL(file)
          const a = document.createElement('a')
          a.href = url
          a.download = file.name
          document.body.appendChild(a)
          a.click()
          a.remove()
          URL.revokeObjectURL(url)
        }
      }
      slides.forEach((slide) => record('download', slide.id))
    } catch {
      // The share sheet was cancelled or sharing was declined.
    }
    setAppShareState((s) => ({ ...s, [label]: 'idle' }))
  }

  const allReady = slides.every((_, i) => ready[i])

  return (
    <main className="share-page theme-night reel-wide">
      <div className="share-shell">
        <header className="venue-header">
          {canGoBack && (
            <button type="button" className="back-button" onClick={() => window.history.back()} aria-label={t(lang, 'backLabel')}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>
            </button>
          )}
          {logoKey ? (
            <div className={`venue-plate${logoInk === 'light' ? ' venue-plate--light' : ''}`}>
              <img src={brandLogoUrl(logoKey)} alt={venueName} />
            </div>
          ) : (
            <div className="venue-mark" aria-hidden="true">{venueName.charAt(0).toUpperCase()}</div>
          )}
          <span>{venueName}</span>
          {verticalHref && (
            <a className="view-switch" href={verticalHref}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><rect x="6.5" y="2.5" width="11" height="19" rx="2" /></svg>
              {t(lang, 'vVerticalView')}
            </a>
          )}
          <LangSwitch lang={lang} />
        </header>

        <section className="video-carousel-wrap" aria-label={t(lang, 'videoPreview')}>
          <div className="video-carousel" ref={scrollRef}>
            {slides.map((slide, i) => (
              <div
                key={slide.id}
                className="video-slide"
                data-index={i}
                ref={(el) => {
                  slideRefs.current[i] = el
                }}
              >
                {slides.length > 1 && <span className="slide-badge">{[kindLabel(slide, lang), slide.playTime].filter(Boolean).join(' · ')}</span>}
                {/* preload="metadata" on every slide but the first, and
                    "metadata" (not the default) even on the first -- this
                    element streaming the full file in the background
                    would compete for bandwidth with the Blob prefetch
                    above, which is the one that actually needs to finish
                    fast for sharing. muted is required for the autoplay
                    effect above to have any chance of working at all --
                    see its own comment. */}
                <video
                  ref={(el) => {
                    videoRefs.current[i] = el
                  }}
                  src={srcById[slide.id] ?? slide.videoUrl}
                  controls
                  playsInline
                  muted
                  preload="metadata"
                  onTimeUpdate={(e) => {
                    const v = e.currentTarget
                    if (viewed.current.has(slide.id) || !(v.duration > 0) || v.currentTime < viewThreshold(v.duration)) return
                    viewed.current.add(slide.id)
                    record('clip_view', slide.id)
                  }}
                  style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
              </div>
            ))}
          </div>
          {slides.length > 1 && (
            <div className="carousel-dots" role="tablist" aria-label={t(lang, 'reelSelector')}>
              {slides.map((_, i) => (
                <span key={i} className={`dot${i === activeIndex ? ' dot-active' : ''}`} aria-hidden="true" />
              ))}
            </div>
          )}
        </section>

        <section className="repost-section">
          <h1>{t(lang, 'repostIt')}</h1>
          <p>{slides.length > 1 ? t(lang, 'putKindOnFeed', { kind: lang === 'en' ? kindLabel(slides[activeIndex], lang).toLowerCase() : kindLabel(slides[activeIndex], lang) }) : t(lang, 'putClipOnFeed')}</p>
          <div className="share-grid">
            {socials.map((item) => (
              <ShareTile key={item.label} label={item.label} icon={item.icon} strong
                busy={appShareState[item.label] === 'working' || !ready[activeIndex]}
                onClick={() => shareToApp(item.label, activeIndex, 'hrefFor' in item && item.hrefFor ? item.hrefFor(shareUrl) : undefined)} />
            ))}
          </div>
        </section>

        <section>
          <div className="eyebrow">{t(lang, 'sendVideoTo')}</div>
          <div className="share-grid">
            {messengers.map((item) => (
              <ShareTile key={item.label} label={'labelKey' in item && item.labelKey ? t(lang, item.labelKey) : item.label} icon={item.icon}
                busy={appShareState[item.label] === 'working' || !ready[activeIndex]}
                onClick={() => shareToApp(item.label, activeIndex, item.hrefFor(shareUrl))} />
            ))}
          </div>
        </section>

        <div className="actions">
          {/* Same OS share sheet as the app tiles above, not a direct link --
              a plain <a href download> saves straight into the browser's
              downloads folder with no "Save Video" panel; routing this
              through navigator.share() instead is what makes a panel show
              up at all, consistent with how Instagram/TikTok behave. */}
          <button className="text-action" type="button" onClick={() => shareToApp('Download', activeIndex)}>
            {appShareState['Download'] === 'working' || !ready[activeIndex] ? (
              <span className="text-action-spinner" aria-hidden="true" />
            ) : (
              <ActionIcon d="M12 3v12M7 10l5 5 5-5M5 21h14" />
            )}
            {t(lang, 'download')}
          </button>
          <button className="text-action" type="button" onClick={copyLink}>
            <ActionIcon d={copied ? 'm5 12 5 5 9-10' : 'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1'} />
            {copied ? t(lang, 'linkCopied') : t(lang, 'copyLink')}
          </button>
          {slides.length > 1 && (
            <button className="text-action" type="button" onClick={downloadAll} disabled={wantAll && !allReady}>
              {appShareState['Download all'] === 'working' || (wantAll && !allReady) ? (
                <span className="text-action-spinner" aria-hidden="true" />
              ) : (
                <ActionIcon d="M8 3v10M4 9l4 4 4-4M16 3v10M12 9l4 4 4-4M4 21h16" />
              )}
              {t(lang, wantAll && allReady ? 'downloadAllReady' : 'downloadAll')}
            </button>
          )}
        </div>

        {copyFailed && <p role="alert">{t(lang, 'copyFailed')}</p>}
        {failedDownloads.length > 0 && (
          <div role="alert">
            <p>{t(lang, 'videoLoadFailed')}</p>
            <button type="button" className="text-action" onClick={() => failedDownloads.forEach(load)}>
              {t(lang, 'retry')}
            </button>
          </div>
        )}

        <footer className="powered-by">
          <span>{t(lang, 'poweredBy')}</span>
          <Wordmark tone="night" size="sm" ball={false} />
          <LegalLinks lang={lang} />
          <button type="button" className="feedback-link" data-tally-open={TALLY_FORM_ID}>
            {t(lang, 'feedback')}
          </button>
        </footer>
      </div>

      {/* afterInteractive, not lazyOnload: Tally binds one click listener on
          `document` when this script runs, so what matters is whether it
          has finished loading by the time someone taps Feedback -- and
          lazyOnload doesn't even inject the tag until every resource on the
          page has fetched, which on this page includes every slide's full
          video blob (prefetched eagerly on mount, see the header comment).
          A tap that lands before that finishes did nothing, silently. */}
      <Script src="https://tally.so/widgets/embed.js" strategy="afterInteractive" />
    </main>
  )
}

function ShareTile({ label, icon, busy, onClick }: { label: string; icon: BrandIcon; strong?: boolean; busy: boolean; onClick: () => void }) {
  return (
    <button type="button" className="share-tile" onClick={onClick}>
      <span className="share-tile-icon" aria-hidden="true">
        {busy ? <span className="tile-spinner" /> : <svg width="28" height="28" viewBox="0 0 24 24" fill={icon.hex === '#000000' ? 'currentColor' : icon.hex}><path d={icon.path} /></svg>}
      </span>
      <span>{label}</span>
    </button>
  )
}

function ActionIcon({ d }: { d: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
  )
}

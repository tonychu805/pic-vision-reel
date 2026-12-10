import { verticalFeed } from '@/lib/verticalFeed'
import { loadShare } from '../load'
import WideView from '../wide-view'

// The 16:9 page, for a share whose default view is vertical (../page.tsx).
export default async function WideSharePage({ params }: { params: Promise<{ shareId: string }> }) {
  const { shareId } = await params
  const { reels, addresses } = await loadShare(shareId)
  // The way back to the vertical page, which is the default view only when
  // the session has 9:16 crops (../page.tsx).
  const verticalHref = verticalFeed(reels, addresses) ? `/r/${shareId}` : null
  return <WideView shareId={shareId} reels={reels} addresses={addresses} verticalHref={verticalHref} />
}

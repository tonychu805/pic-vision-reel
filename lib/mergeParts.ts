// A playing session sent in parts (pic-vision ADR-127/128) arrives here as
// several sets of reels on one share link. Players see the same page as
// ever, so this turns them back into one set: the session's best MAX_RALLIES
// rally clips, renumbered 1..n. When every rally clip carries its 0-100 score
// (pic-vision ADR-133, clips made from 2026-09-28), that means the highest
// scores across all parts. Older sessions have none, so they keep the earlier
// order: each part's #1, then each part's #2, and so on.
//
// Only rally clips are shown (operator, 2026-11-25). Each part also makes a
// quick hits and a full reel, but of its own 5 minutes: shown under the names
// 精華快剪 / 完整精華 they read as the whole game, which they never were. They
// stay only when a game has no rally clip at all, so its page is never empty.
// That keeps the carousel at ten short clips, which keeps "Download all" to a
// sensible size (see reel-share-client.tsx). The console's game card counts
// the same clips (console lib/deliveredClips.ts): change both together.
//
// Badged clips come first, always shown, then the best of the rest fill the
// page to MAX_RALLIES (operator, 2026-10-27: badged highlights first, then
// the ranked rest, then quick hits). A badge is decided across the whole
// session, so with badges on every part sends ALL its rallies as clips; this
// is also what trims those to one page, even for a single part.
//
// A share with no parts or a single part, no badges and no more than
// MAX_RALLIES clips is returned untouched.

export type PartReel = {
  kind: string
  rally_rank: number | null
  part_index: number | null
  score?: number | string | null
  badge?: string | null
  part_offset_sec?: number | null
  clip_start_sec?: number | null
  rank_score?: number | null
}

const scoreOf = (r: PartReel) => (r.score === null || r.score === undefined || r.score === '' ? NaN : Number(r.score))

export const MAX_RALLIES = 10

// Early-session down-weight (warm-ups happen at the start of a session): a
// clip ranks by its score x EARLY_WEIGHT at the session's first second,
// rising linearly to x1 at EARLY_SEC. Session time = part_offset_sec +
// clip_start_sec; a clip without both ranks by its raw score. The console's
// lib/deliveredClips.ts uses the same rule: change both together.
export const EARLY_WEIGHT = 0.7
export const EARLY_SEC = 25 * 60

// The database ranks each clip (console SQL reel_rank_score, migration
// 20261216130000): the early weight above, plus x0.7 for a clip without a
// serve set-up (warm-ups, drills, lessons). Its rank_score is used when
// present; the local early weight covers a database without it.
export function rankOf(r: PartReel): number {
  if (typeof r.rank_score === 'number' && Number.isFinite(r.rank_score)) return r.rank_score
  const t = Number(r.part_offset_sec ?? NaN) + Number(r.clip_start_sec ?? NaN)
  const w = Number.isFinite(t) ? EARLY_WEIGHT + (1 - EARLY_WEIGHT) * Math.min(Math.max(t, 0) / EARLY_SEC, 1) : 1
  return scoreOf(r) * w
}

export function mergeParts<T extends PartReel>(reels: T[]): T[] {
  const parts = [...new Set(reels.map((r) => r.part_index).filter((p): p is number => p !== null))].sort((a, b) => a - b)
  const allRallies = reels.filter((r) => r.kind === 'rally')
  if (parts.length <= 1 && !allRallies.some((r) => r.badge) && allRallies.length <= MAX_RALLIES) {
    return allRallies.length ? allRallies : reels
  }

  // Before parts (part_index null) the share is one set; after, only
  // part clips count, as always.
  const partRallies = parts.length ? allRallies.filter((r) => r.part_index !== null) : allRallies
  const scored = partRallies.length > 0 && partRallies.every((r) => Number.isFinite(scoreOf(r)))
  const order = scored
    ? (a: T, b: T) => rankOf(b) - rankOf(a) || (a.part_index ?? 0) - (b.part_index ?? 0)
    : (a: T, b: T) => (a.rally_rank ?? 99) - (b.rally_rank ?? 99) || (a.part_index ?? 0) - (b.part_index ?? 0)
  const badged = partRallies.filter((r) => r.badge).sort(order)
  const rest = partRallies.filter((r) => !r.badge).sort(order)
  const rallies = [...badged, ...rest]
    .slice(0, Math.max(MAX_RALLIES, badged.length))
    .map((r, i) => ({ ...r, rally_rank: i + 1 }))

  const newest = parts.length ? parts[parts.length - 1] : null
  const extras = ['burst', 'full']
    .map((kind) => reels.find((r) => r.kind === kind && r.part_index === newest))
    .filter((r): r is T => r !== undefined)

  return rallies.length ? rallies : extras
}

import { t, type Lang } from '@/lib/i18n'

// The share pages are where people who never signed up see themselves on
// video, so the privacy notes have to be one tap away (2026-12-07).
const LINKS = [
  ['https://picvisionai.com/privacy', 'consentPrivacyLink'],
  ['https://picvisionai.com/non-user-privacy', 'nonUserPrivacyLink'],
  ['https://picvisionai.com/player-terms', 'consentTermsLink'],
] as const

export default function LegalLinks({ lang, className = 'legal-links' }: { lang: Lang; className?: string }) {
  return (
    <nav className={className} aria-label={t(lang, 'legalLinksLabel')}>
      {LINKS.map(([href, key]) => (
        <a key={href} href={href} target="_blank" rel="noopener noreferrer">{t(lang, key)}</a>
      ))}
    </nav>
  )
}

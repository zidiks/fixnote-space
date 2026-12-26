/**
 * Site analytics on fixnote.space. Keep the privacy policy sections `cookies` and
 * `app-analytics` in sync. The app has its own consent and sends its own events.
 *
 * Cloudflare Web Analytics sets no cookies and identifies nobody, so it loads for every visitor,
 * without the banner. The value is the site's beacon token (Cloudflare dashboard → Analytics &
 * Logs → Web Analytics); null loads nothing. The daily metrics report reads its numbers, and counts
 * downloads from the requests to /download/* (functions/metrics-digest).
 *
 * The banner stores `fixnote.consent.v3` in localStorage. Prior refusals still apply. Site
 * statistics enable PostHog EU and a random, per-click code on links to the web app.
 * Linking the visit requires separate consent in the app. "Allow all" also loads GA4 and
 * the X conversion pixel. GA4 receives download and open-app clicks. "Cookies" in the
 * footer reopens the banner. With all three optional tools disabled there is no banner.
 */
export const CLOUDFLARE_BEACON: string | null = '484ff12e866c4d4b83a289e17d55290d'
export const GA4_ID: string | null = 'G-D3V577XS4T'
export const X_PIXEL_ID: string | null = 'rm17k'
/** Consent-only PostHog EU proxy on POST /e (apps/landing/worker.ts). */
export const POSTHOG_BEACON = true

/** Analytics that need consent: the banner shows only then. */
export const ANALYTICS = POSTHOG_BEACON || GA4_ID !== null || X_PIXEL_ID !== null

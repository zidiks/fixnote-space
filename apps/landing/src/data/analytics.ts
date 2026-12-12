/**
 * Site analytics, on fixnote.space only (never in the app). The privacy policy (section `cookies`)
 * describes exactly these: change it with this file.
 *
 * Cloudflare Web Analytics sets no cookies and identifies nobody, so it loads for every visitor,
 * without the banner. The value is the site's beacon token (Cloudflare dashboard → Analytics &
 * Logs → Web Analytics); null loads nothing. The daily metrics report reads its numbers, and counts
 * downloads from the requests to /download/* (functions/metrics-digest).
 *
 * Google Analytics 4 and the X (Twitter) conversion pixel set cookies, so they load only after the
 * visitor accepts the banner (Base.astro, `consent` in i18n); the choice is kept in localStorage
 * `fixnote.consent.v2` and changed with "Cookies" in the footer. When all three optional tools are disabled there is no
 * banner. Events sent by the click handler in ConsentScript.astro: `download` (platform: windows,
 * mac-arm, mac-intel) for /download/* links and `open_app` for links to the web app.
 */
export const CLOUDFLARE_BEACON: string | null = '484ff12e866c4d4b83a289e17d55290d'
export const GA4_ID: string | null = 'G-D3V577XS4T'
export const X_PIXEL_ID: string | null = 'rm17k'
/** Consent-only PostHog EU proxy on POST /e (apps/landing/worker.ts). */
export const POSTHOG_BEACON = true

/** Analytics that need consent: the banner shows only then. */
export const ANALYTICS = POSTHOG_BEACON || GA4_ID !== null || X_PIXEL_ID !== null

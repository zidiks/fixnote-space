import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { protectedReference } from '@fixnote/core'
import { describe, expect, it } from 'vitest'
import {
  APP_BOOTSTRAP_HASH,
  APP_BOOTSTRAP_SCRIPT,
  APP_SANDBOX_CSP,
  APP_STATIC_SANDBOX_CSP,
  buildAppSrcdoc,
  extractWidgetScripts,
  hashAppCode,
  parseAppHostMessage,
  readFixnoteTheme,
} from './app-sandbox'

describe('app-sandbox', () => {
  it('keeps APP_BOOTSTRAP_HASH in sync with APP_BOOTSTRAP_SCRIPT, web _headers, and Tauri CSP', () => {
    const digest = createHash('sha256').update(APP_BOOTSTRAP_SCRIPT, 'utf8').digest('base64')
    const expected = `'sha256-${digest}'`
    expect(APP_BOOTSTRAP_HASH).toBe(expected)
    expect(APP_SANDBOX_CSP).toContain(`script-src ${expected} blob:`)

    const webHeaders = readFileSync(resolve(__dirname, '../../../public/_headers'), 'utf8')
    expect(webHeaders).toContain(expected)
    expect(webHeaders).toContain('blob:')

    const tauriConf = JSON.parse(
      readFileSync(resolve(__dirname, '../../../../desktop/src-tauri/tauri.conf.json'), 'utf8'),
    ) as { app: { security: { csp: Record<string, string> } } }
    const tauriScriptSrc = tauriConf.app.security.csp['script-src']
    expect(tauriScriptSrc).toContain(expected)
    expect(tauriScriptSrc).toContain('blob:')
  })

  it('extracts executable scripts, strips external src scripts, and preserves non-JS data blocks', () => {
    const html = [
      '<div>UI</div>',
      '<script type="application/json" id="data">{"a":1}</script>',
      '<script src="https://evil.example/a.js"></script>',
      '<script>console.log(1)</script>',
      '<script type="module">export const x = 2</script>',
    ].join('\n')

    const { markup, scripts } = extractWidgetScripts(html)
    expect(markup).toContain('<script type="application/json" id="data">{"a":1}</script>')
    expect(markup).not.toContain('evil.example')
    expect(markup).not.toContain('console.log')
    expect(scripts).toEqual([
      { code: 'console.log(1)', module: false },
      { code: 'export const x = 2', module: true },
    ])
  })

  it('embeds strict zero-network CSP first in <head>, escapes < inside boot JSON, and injects theme vars', () => {
    const res = buildAppSrcdoc({
      code: '<div>Hello</div><script>const html = "<b>hi</b>";</script>',
      themeMode: 'auto',
      theme: readFixnoteTheme(),
      token: 'tok-123',
      readOnly: false,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.html).toContain(
      `<head>\n<meta http-equiv="Content-Security-Policy" content="${APP_SANDBOX_CSP}">`,
    )
    expect(res.html).toContain('<style id="__fn_vars__">:root{color-scheme:light;')
    expect(res.html).toContain('--fn-accent:')
    expect(res.html).toContain('--fn-font:')
    expect(res.html).toContain('.fn-btn-primary')
    expect(res.html).toContain('<div id="__fn_root__"><div>Hello</div></div>')
    // User script payload lives inside #__fn_boot__ with `<` escaped so tags cannot break out.
    expect(res.html).toContain('\\u003cb>hi\\u003c/b>')
  })

  it('staticMode keeps auto-height bootstrap while forbidding blob: and dropping all user scripts', () => {
    const res = buildAppSrcdoc({
      code: '<svg width="400" height="320"></svg><script>alert(1)</script>',
      themeMode: 'auto',
      theme: readFixnoteTheme(),
      token: 'tok-static',
      readOnly: false,
      staticMode: true,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(APP_STATIC_SANDBOX_CSP).toContain(`script-src ${APP_BOOTSTRAP_HASH}`)
    expect(APP_STATIC_SANDBOX_CSP).not.toContain('blob:')
    expect(res.html).toContain(
      `<head>\n<meta http-equiv="Content-Security-Policy" content="${APP_STATIC_SANDBOX_CSP}">`,
    )
    expect(res.html).toContain('"scripts":[]')
    expect(res.html).not.toContain('alert(1)')
    expect(res.html).toContain(APP_BOOTSTRAP_SCRIPT)
  })

  it('omits base kit component CSS when themeMode is custom while still exposing --fn-* vars', () => {
    const res = buildAppSrcdoc({
      code: '<canvas></canvas>',
      themeMode: 'custom',
      theme: readFixnoteTheme(),
      token: 'tok-custom',
      readOnly: false,
    })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.html).toContain('--fn-accent:')
    expect(res.html).not.toContain('.fn-btn-primary')
    expect(res.html).not.toContain('#__fn_root__ { padding: 16px; }')
  })

  it('redacts protected references and rejects oversized code', () => {
    const ref = protectedReference({
      audience: 'personal',
      fragmentId: '11111111-2222-3333-4444-555555555555',
    })
    const res = buildAppSrcdoc({
      code: `<div>${ref}</div>`,
      themeMode: 'auto',
      theme: readFixnoteTheme(),
      token: 'tok-sec',
      readOnly: false,
    })
    expect(res.ok).toBe(true)
    if (res.ok) {
      expect(res.html).not.toContain('11111111-2222-3333-4444-555555555555')
      expect(res.html).toContain('[protected fragment]')
    }

    const tooBig = buildAppSrcdoc({
      code: 'x'.repeat(140_000),
      themeMode: 'auto',
      theme: readFixnoteTheme(),
      token: 'tok-big',
      readOnly: false,
    })
    expect(tooBig).toEqual({ ok: false, reason: 'tooLarge' })
  })

  it('hashes executable code ignoring persisted #fixnote-state changes', async () => {
    const a = '<div>Hi</div><script type="application/json" id="fixnote-state">{"n":1}</script>'
    const b = '<div>Hi</div><script type="application/json" id="fixnote-state">{"n":2}</script>'
    const c =
      '<div>Changed</div><script type="application/json" id="fixnote-state">{"n":2}</script>'
    expect(await hashAppCode(a)).toBe(await hashAppCode(b))
    expect(await hashAppCode(a)).not.toBe(await hashAppCode(c))
  })

  it('validates postMessage source window and per-instance token strictly', () => {
    const fakeWin = {} as Window
    const otherWin = {} as Window
    expect(
      parseAppHostMessage(
        {
          source: fakeWin,
          data: { type: 'fixnote:resize', token: 't1', height: 240 },
        } as MessageEvent,
        fakeWin,
        't1',
      ),
    ).toEqual({ type: 'fixnote:resize', height: 240 })
    expect(
      parseAppHostMessage(
        {
          source: otherWin,
          data: { type: 'fixnote:resize', token: 't1', height: 240 },
        } as MessageEvent,
        fakeWin,
        't1',
      ),
    ).toBeNull()
    expect(
      parseAppHostMessage(
        {
          source: fakeWin,
          data: { type: 'fixnote:resize', token: 'wrong', height: 240 },
        } as MessageEvent,
        fakeWin,
        't1',
      ),
    ).toBeNull()
    expect(
      parseAppHostMessage(
        {
          source: fakeWin,
          data: { type: 'fixnote:contextmenu', token: 't1', x: 42, y: 84 },
        } as MessageEvent,
        fakeWin,
        't1',
      ),
    ).toEqual({ type: 'fixnote:contextmenu', x: 42, y: 84 })
  })
})

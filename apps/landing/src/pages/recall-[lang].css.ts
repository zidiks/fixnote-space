import type { APIContext, GetStaticPaths } from 'astro'
import { isLang, LANGS, t } from '../i18n'
import { loopCss } from '../lib/anim'
import {
  imagesLoop,
  keysLoop,
  languagesLoop,
  meaningLoop,
  voiceLoop,
} from '../views/home/recall/timelines'

export const getStaticPaths = (() =>
  LANGS.map((lang) => ({ params: { lang } }))) satisfies GetStaticPaths

export const GET = ({ params }: APIContext) => {
  const lang = params.lang
  if (!isLang(lang)) return new Response('Not found', { status: 404 })
  const demo = t(lang).landing.recall.demo

  const meaning = meaningLoop(demo.meaning.query)
  const voice = voiceLoop(demo.voice.map((s) => s.phrase))
  const images = imagesLoop(demo.images.query, 3)
  const languages = languagesLoop(demo.languages.query)
  const keys = keysLoop(demo.keys.query)

  const css = [
    loopCss('rcm', meaning.length, meaning.tracks),
    `${loopCss('rcv', voice.length, voice.tracks)}\n.rcv .rcv-turn{animation-duration:${voice.length}s}`,
    loopCss('rci', images.length, images.tracks),
    loopCss('rcl', languages.length, languages.tracks),
    loopCss('rck', keys.length, keys.tracks),
  ].join('\n')

  return new Response(css, {
    headers: {
      'Content-Type': 'text/css; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  })
}

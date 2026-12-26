import { describe, expect, it } from 'vitest'
import { publicVideo, videoHeader } from './video'

describe('public video sources', () => {
  it('only uses the provider ID and optional numeric timestamp for frames', () => {
    for (const url of [
      'https://youtu.be/abcd1234XYZ?t=36s&si=tracking',
      'https://www.youtube.com/watch?v=abcd1234XYZ&t=36&list=private',
      'https://m.youtube.com/shorts/abcd1234XYZ?start=36',
      'https://www.youtube-nocookie.com/embed/abcd1234XYZ?start=36',
    ]) {
      expect(publicVideo(url)).toEqual({
        kind: 'frame',
        provider: 'YouTube',
        href: 'https://www.youtube.com/watch?v=abcd1234XYZ&t=36',
        src: 'https://www.youtube-nocookie.com/embed/abcd1234XYZ?autoplay=1&playsinline=1&start=36',
      })
    }
    expect(publicVideo('https://player.vimeo.com/video/1234?extra=1')?.src).toBe(
      'https://player.vimeo.com/video/1234?dnt=1&autoplay=1',
    )
  })
  it('never promotes arbitrary origins, malformed players or credentialed URLs', () => {
    for (const url of [
      'http://www.youtube.com/watch?v=abcd1234XYZ',
      'https://youtube.com.evil.example/embed/abcd1234XYZ',
      'https://youtube.com/embed/abcd1234XYZ/more',
      'https://a:b@vimeo.com/12',
      'https://vimeo.com:8080/1234',
      'https://vimeo.com/1234/private',
      'https://player.vimeo.com/video/1234?h=private',
      'https://video.twimg.com/ext_tw_video/123/vid/movie.mp4?token=private',
      'https://video.twimg.com/unrelated/x.mp4',
      'https://video.twimg.com/amplify_video/123/playlist.m3u8',
      'https://example.org/movie.mp4',
      'file:///movie.mp4',
      'javascript:alert(1)',
    ])
      expect(publicVideo(url), url).toBeUndefined()
  })
  it('requires the matching container signature for local files', () => {
    const mp4 = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0])
    expect(videoHeader(mp4, 'video/mp4')).toBe(true)
    expect(videoHeader(mp4, 'video/webm')).toBe(false)
    expect(videoHeader(mp4.subarray(0, 13), 'video/mp4')).toBe(false)
    expect(videoHeader(new TextEncoder().encode('<html>movie</html>'), 'video/mp4')).toBe(false)
  })
})

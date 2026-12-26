// Synthetic page fragments. No page captures, cookies or account data in tests.
export const pages = [
  {
    path: 'www.threads.com/@user/post/abcd',
    html: `<article><a href="/@user">Profile</a><span dir="auto">Thread content</span><button>Reply</button></article>`,
    match: /Thread content/,
    exclude: /Profile|Reply/,
  },
  {
    path: 'www.tiktok.com/@author/video/123',
    html: `<main><div data-e2e="browse-video-desc">Clip description</div>
    <div data-e2e="browse-video-container"><video src="/v.mp4"></video></div><div>Comments</div></main>`,
    match: /Clip description/,
    exclude: /Comments/,
    media: 1,
  },
  {
    path: 'www.facebook.com/author/posts/abc',
    html: `<div role="article"><div data-ad-preview="message">Main post</div>
      <div role="article"><div data-ad-preview="message">Other post</div></div></div>`,
    match: /Main post/,
    exclude: /Other post/,
  },
  {
    path: 'vk.com/wall-123_42',
    html: `<div class="post" data-post-id="-123_42"><div class="wall_post_text">Wall post</div><div>Reply</div></div>`,
    match: /Wall post/,
    exclude: /Reply/,
  },
  {
    path: 'www.pinterest.com/pin/123/',
    html: `<div data-test-id="pin-closeup-container"><div data-test-id="pin-description">Design idea</div>
      <div data-test-id="pin-closeup-image"><img src="/pin.jpg"></div><div>Suggestions</div></div>`,
    match: /Design idea/,
    exclude: /Suggestions/,
    media: 1,
  },
  {
    path: 'x.com/writer/status/905',
    html: `<main><article><input type="password" style="display:none">
      <a href="/writer/article/109/media/991"><img src="https://pbs.twimg.com/media/header.jpg"></a>
      <h1 class="font-article">Writing in public</h1><div role="group"><div>98 likes</div></div>
      <section><div><span>Introduction in a generic container</span></div>
      <figure><img src="https://pbs.twimg.com/media/intro.jpg"></figure>
      <div>Unlabelled concluding sentence</div>
      <div contenteditable>Draft reply</div><div style="display:none">Secret</div></section>
      <a href="/writer/status/905">Today</a></article></main>`,
    match: /Introduction in a generic container.*Unlabelled concluding sentence/s,
    exclude: /Draft|Secret|likes|Today/,
    media: 2,
  },
  {
    path: 'x.com/writer/status/906',
    html: `<main><div data-testid="primaryColumn"><article>
       <div data-testid="twitterArticleReadView"><div data-testid="twitter-article-title">Hidden article</div></div>
       <div hidden><p>Secret</p></div><div contenteditable="true"><div class="public-DraftEditor-content">Draft reply</div></div>
       <a href="/writer/status/906"><time>Now</time></a>
       </article><article><a href="/other/status/999">Other</a><p>Unrelated</p></article></div></main>`,
    empty: true,
  },
  {
    path: 'x.com/writer/status/900',
    html: `<main><div data-testid="primaryColumn"><article data-testid="tweet">
      <div data-testid="twitterArticleReadView">
        <div data-testid="tweetPhoto"><img src="https://pbs.twimg.com/media/banner.jpg"></div>
        <div data-testid="twitter-article-title">Guide to publishing</div>
        <div role="group"><button>Reply</button>123 likes</div>
        <article><div data-testid="twitterArticleRichTextView" style="display:contents">
          <div class="public-DraftEditor-content" contenteditable="false">
            <div class="longform-unstyled" data-block="true"><span data-text="true">First words</span></div>
            <div data-testid="tweetPhoto"><div style="background-image:url(https://pbs.twimg.com/media/sample.jpg)"></div>
              <img src="https://pbs.twimg.com/media/sample.jpg" style="opacity:0"></div>
            <div class="longform-header-two">Second section</div>
            <div class="longform-unstyled">Final words</div>
          </div>
        </div></article>
      </div>
      <a href="/writer/status/900?x=1"><time>Now</time></a>
    </article><article><a href="/friend/status/901"><time>Later</time></a>
      <div data-testid="tweetText">Unrelated reply</div></article>
    <div contenteditable="true"><div class="public-DraftEditor-content">Draft</div></div></div></main>`,
    match: /First words.*Second section.*Final words/s,
    exclude: /Unrelated|Draft|Reply|likes/,
    media: 2,
  },
  {
    path: 'x.com/writer/status/901',
    html: `<main><article><a href="/other/status/902">Date</a><div lang="en" dir="auto">Unrelated</div></article>
      <article><div lang="en" dir="auto">New post <b>with formatting</b></div>
        <img src="https://pbs.twimg.com/media/p.jpg">
        <div data-slot="embedded-tweet-frame"><article><a href="/quoted/status/404">Earlier</a>
          <div lang="en" dir="auto">Quoted text</div><div>45 likes</div></article></div>
        <a href="/writer/status/901?s=12">Now</a><button>Reply</button></article></main>`,
    match: /New post with formatting.*Quoted text/s,
    exclude: /Unrelated|Earlier|likes|Reply/,
    media: 1,
  },
  {
    path: 'x.com/writer/status/903',
    html: `<main><article><h1 data-testid="twitter-article-title">Article</h1>
      <div role="group">Reply</div><div class="longform-unstyled">Standalone introduction</div>
      <figure><img src="https://pbs.twimg.com/media/s.jpg"></figure>
      <div class="longform-unstyled">Standalone conclusion</div>
      <a href="/writer/status/903">Now</a></article><aside>Trends</aside></main>`,
    match: /Standalone introduction.*Standalone conclusion/s,
    exclude: /Reply|Trends|Now/,
    media: 1,
  },
  {
    path: 'x.com/writer/status/904',
    html: `<main><article><a href="/other/status/999">Other status</a>
      <div data-slot="embedded-tweet-frame"><article><a href="/writer/status/904">Quoted</a><div lang="en" dir="auto">Wrong text</div></article></div></article>
      <article><a href="/other/status/789">Now</a><div class="x-article-body"><p>Wrong article</p></div></article>
      <div contenteditable="true"><div class="public-DraftEditor-content">Draft reply</div></div></main>`,
    empty: true,
  },
  {
    path: 'fixture.example/plain',
    html: `<main><div><a href="/">Recommended reading</a></div>
      <div class="plain"><p>${'A genuine unlabelled paragraph with context. '.repeat(5)}</p>
      <img data-src="/figure.jpg"><p>${'The story continues in the same column. '.repeat(5)}</p>
      <div hidden>Secret</div><div class="comments">Reply</div>
      </div><div><p><a href="/">${'More stories '.repeat(70)}</a></p></div></main>`,
    match: /unlabelled paragraph.*story continues/s,
    exclude: /Secret|Recommended|Reply|More stories/,
    media: 1,
  },
  {
    path: 'fixture.example/many',
    html: `<main><article><p><a href="/">Teaser</a></p></article>
      <article><p>${'Main story in a page of several cards. '.repeat(10)}</p></article>
      <article><p>More news</p></article></main>`,
    match: /Main story/,
    exclude: /Teaser|More news/,
  },
  {
    path: 'www.linkedin.com/posts/writer-123',
    html: `<main><div class="feed-shared-update-v2"><a href="/posts/other">Other</a><div class="update-components-text">Unrelated</div></div>
      <div class="feed-shared-update-v2"><a href="/posts/writer-123">Time</a>
      <div class="update-components-text">Publishing news</div>
      <div class="update-components-image"><img src="/news.jpg"></div>
      <div class="comments-comments-list"><div class="update-components-text">Reply</div></div></div></main>`,
    match: /Publishing news/,
    exclude: /Unrelated|Reply|Time/,
    media: 1,
  },
  {
    path: 'www.instagram.com/p/ABC/',
    html: `<main><article><header>Profile</header><video src="/short.mp4"></video><h1>Photo caption</h1><p>Reply</p></article></main>`,
    match: /Photo caption/,
    exclude: /Reply|Profile/,
    media: 1,
  },
  {
    path: 'bsky.app/profile/writer.example/post/123',
    html: `<div data-testid="postThreadItem-by-writer"><div data-testid="postText">Bluesky post</div>
       <img src="https://cdn.bsky.app/img/feed_fullsize/plain/image.jpg"><span>Reposts</span></div>`,
    match: /Bluesky post/,
    exclude: /Reposts/,
    media: 1,
  },
  {
    path: 'www.reddit.com/r/topic/comments/abc/story',
    html: `<shreddit-post id="t3_abc"><div slot="text-body"><p>Opening post</p></div>
      <div slot="post-media-container"><img src="/graph.png"></div><div>More posts</div></shreddit-post>
      <shreddit-comment>Reply</shreddit-comment>`,
    match: /Opening post/,
    exclude: /Reply|More posts/,
    media: 1,
  },
  {
    path: 't.me/s/writer/123',
    html: `<div class="tgme_widget_message" data-post="writer/122"><div class="tgme_widget_message_text">Unrelated</div></div>
      <div class="tgme_widget_message" data-post="writer/123"><a class="tgme_widget_message_photo_wrap" style="background-image:url(https://cdn.example/post.jpg)"></a>
      <div class="tgme_widget_message_text">Channel post</div></div>`,
    match: /Channel post/,
    exclude: /Unrelated/,
    media: 1,
  },
]

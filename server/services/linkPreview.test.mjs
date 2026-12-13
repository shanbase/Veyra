import test from 'node:test';
import assert from 'node:assert/strict';

const { parseLinkPreviewHtml, decodeHtmlBytes, mergeOEmbedPreview, directMediaPreview, userAgentFor } = await import('./linkPreview.mjs');

test('parses OG tags with reordered attributes and decodes entities', () => {
  const html = [
    '<meta content="Tom &amp; Jerry &rsquo; best caf&#233;" property="og:title">',
    '<meta property="og:description" content="A &quot;classic&quot; cartoon&hellip;">',
    '<meta property="og:image" content="/img/hero.jpg">',
    '<meta property="og:site_name" content="ToonSite">',
    '<link rel="icon" href="/favicon.png">',
  ].join('');
  const preview = parseLinkPreviewHtml(html, 'https://toon.example/watch');
  assert.equal(preview.title, 'Tom & Jerry ’ best café');
  assert.equal(preview.description, 'A "classic" cartoon…');
  assert.equal(preview.image, 'https://toon.example/img/hero.jpg');
  assert.equal(preview.site_name, 'ToonSite');
  assert.equal(preview.icon, 'https://toon.example/favicon.png');
});

test('picks the largest og:image by declared dimensions', () => {
  const html = [
    '<meta property="og:title" content="Gallery">',
    '<meta property="og:image" content="/small.jpg">',
    '<meta property="og:image:width" content="120">',
    '<meta property="og:image:height" content="90">',
    '<meta property="og:image" content="/large.jpg">',
    '<meta property="og:image:width" content="1200">',
    '<meta property="og:image:height" content="630">',
  ].join('');
  const preview = parseLinkPreviewHtml(html, 'https://photos.example/album');
  assert.equal(preview.image, 'https://photos.example/large.jpg');
  assert.equal(preview.image_width, 1200);
  assert.equal(preview.image_height, 630);
});

test('falls back to twitter tags, then title tag and /favicon.ico', () => {
  const twitter = parseLinkPreviewHtml(
    '<meta name="twitter:title" content="Tweet headline"><meta name="twitter:image" content="https://img.example/t.jpg">',
    'https://social.example/post/1',
  );
  assert.equal(twitter.title, 'Tweet headline');
  assert.equal(twitter.image, 'https://img.example/t.jpg');
  assert.equal(twitter.icon, 'https://social.example/favicon.ico');

  const bare = parseLinkPreviewHtml('<title>Plain page</title>', 'https://plain.example/page');
  assert.equal(bare.title, 'Plain page');
  assert.equal(bare.image, null);
});

test('falls back to JSON-LD and reports article author + type', () => {
  const html = [
    '<script type="application/ld+json">',
    JSON.stringify({
      '@type': 'BlogPosting',
      headline: 'JSON headline',
      description: 'JSON description',
      image: { url: '/ld.jpg' },
      author: { '@type': 'Person', name: 'Ada Lovelace' },
      publisher: { '@type': 'Organization', name: 'Notes Daily' },
    }),
    '</script>',
  ].join('');
  const preview = parseLinkPreviewHtml(html, 'https://blog.example/post');
  assert.equal(preview.title, 'JSON headline');
  assert.equal(preview.description, 'JSON description');
  assert.equal(preview.image, 'https://blog.example/ld.jpg');
  assert.equal(preview.author, 'Ada Lovelace');
  assert.equal(preview.site_name, 'Notes Daily');
  assert.equal(preview.media_type, 'article');
});

test('marks video pages and keeps the video file URL', () => {
  const html = [
    '<meta property="og:title" content="Clip">',
    '<meta property="og:type" content="video.other">',
    '<meta property="og:video" content="https://cdn.example/clip.mp4">',
  ].join('');
  const preview = parseLinkPreviewHtml(html, 'https://videos.example/clip');
  assert.equal(preview.media_type, 'video');
  assert.equal(preview.video, 'https://cdn.example/clip.mp4');
});

test('empty pages produce a null-title negative preview', () => {
  const preview = parseLinkPreviewHtml('<html><body>No metadata</body></html>', 'https://blank.example/');
  assert.equal(preview.title, null);
  assert.equal(preview.description, null);
  assert.equal(preview.image, null);
  assert.equal(preview.site_name, 'blank.example');
});

test('decodes latin1 bodies from meta charset and content-type', () => {
  const metaBytes = Buffer.from('<meta charset="iso-8859-1"><title>Café</title>', 'latin1');
  assert.match(decodeHtmlBytes(metaBytes, 'text/html'), /Café/);
  const headerBytes = Buffer.from('<title>résumé</title>', 'latin1');
  assert.match(decodeHtmlBytes(headerBytes, 'text/html; charset=iso-8859-1'), /résumé/);
});

test('oEmbed fills author/thumbnail without overwriting scraped fields', () => {
  const preview = {
    url: 'https://www.youtube.com/watch?v=abc',
    title: 'Real title',
    description: null,
    image: null,
    image_width: null,
    image_height: null,
    site_name: 'youtube.com',
    author: null,
    media_type: 'website',
    video: null,
  };
  const merged = mergeOEmbedPreview(preview, {
    title: 'OEmbed title',
    author_name: 'Some Channel',
    thumbnail_url: 'https://i.ytimg.com/vi/abc/hqdefault.jpg',
    provider_name: 'YouTube',
    type: 'video',
  });
  assert.equal(merged.title, 'Real title');
  assert.equal(merged.author, 'Some Channel');
  assert.equal(merged.image, 'https://i.ytimg.com/vi/abc/hqdefault.jpg');
  assert.equal(merged.site_name, 'YouTube');
  assert.equal(merged.media_type, 'video');
});

test('direct media URLs become previews without a page fetch', () => {
  const image = directMediaPreview('https://cdn.example/pics/my-cat_photo.JPG');
  assert.equal(image.image, 'https://cdn.example/pics/my-cat_photo.JPG');
  assert.equal(image.title, 'my cat photo');
  assert.equal(image.media_type, 'image');

  const video = directMediaPreview('https://cdn.example/clips/highlight-reel.mp4');
  assert.equal(video.image, null);
  assert.equal(video.video, 'https://cdn.example/clips/highlight-reel.mp4');
  assert.equal(video.media_type, 'video');

  assert.equal(directMediaPreview('https://www.youtube.com/watch?v=abc'), null);
});

test('Klipy static GIF URLs become direct media previews', () => {
  const gif = directMediaPreview('https://static.klipy.com/ii/35ccce3d/cat-dance.gif');
  assert.equal(gif.image, 'https://static.klipy.com/ii/35ccce3d/cat-dance.gif');
  assert.equal(gif.media_type, 'image');
});

test('Klipy pages are fetched with the Discordbot user agent', () => {
  assert.match(userAgentFor('https://klipy.com/gifs/bubu-dancing-dance'), /Discordbot/);
  assert.match(userAgentFor('https://www.klipy.com/gifs/bubu-dancing-dance'), /Discordbot/);
  assert.equal(userAgentFor('https://example.com/page'), 'VeyraLinkPreview/1.0 (+https://veyra.app; link preview bot)');
});

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { videoURL, qualities, formatFor } = require('../src/video.cjs');
test('normalizes video links and strips playlist context', () => {
  for (const url of ['https://youtu.be/abcdefghijk?list=123', 'https://www.youtube.com/watch?v=abcdefghijk&list=123', 'https://youtube.com/shorts/abcdefghijk', 'https://youtube.com/live/abcdefghijk']) assert.equal(videoURL(url), 'https://www.youtube.com/watch?v=abcdefghijk');
  for (const url of ['https://youtube.com/playlist?list=123', 'https://youtube.com.evil.test/watch?v=abcdefghijk', 'file:///tmp/video', 'https://youtu.be/no']) assert.throws(() => videoURL(url));
});
test('offers only distinct downloadable video heights in descending order', () => {
  assert.deepEqual(qualities([
    { height: 1080, vcodec: 'avc1', ext: 'mp4' }, { height: 1080, vcodec: 'vp9', ext: 'webm' },
    { height: 720, vcodec: 'avc1', ext: 'mp4' }, { height: 2160, vcodec: 'av1', has_drm: true },
    { vcodec: 'none', ext: 'm4a' }, { height: 90, vcodec: 'images', ext: 'mhtml' }
  ]), [1080, 720]);
});
test('every format fallback respects the selected quality', () => {
  const selector = formatFor(720);
  assert.ok(selector.includes('ba[ext=m4a]'));
  for (const alternative of selector.split('/')) assert.ok(alternative.includes('[height=720]'));
  for (const invalid of ['720', 0, -1, NaN, '720]/best']) assert.throws(() => formatFor(invalid));
});

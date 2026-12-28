const { test } = require('node:test');
const assert = require('node:assert/strict');
const { subtitleTracks, selectSubtitle, subtitleArgs, subtitlePath, verifySubtitle } = require('../src/subtitles.cjs');
test('lists manual and automatic subtitles separately, with names, excluding live chat and unsupported formats', () => {
  const tracks = subtitleTracks({ subtitles: { en: [{ name: 'English', ext: 'vtt' }], live_chat: [{ ext: 'vtt' }], de: [{ ext: 'json3' }] }, automatic_captions: { en: [{ name: 'English', ext: 'vtt' }], fa: [{ name: 'Persian', ext: 'srt' }] } });
  assert.deepEqual(tracks.map(t => t.id).sort(), ['automatic:en', 'automatic:fa', 'manual:en']);
  assert.equal(selectSubtitle(tracks, 'manual:en').name, 'English');
  assert.equal(selectSubtitle(tracks, ''), null);
  assert.throws(() => selectSubtitle(tracks, 'manual:en.*,fa'), /not available/);
  assert.deepEqual(subtitleTracks({}), []);
});
test('downloads exactly the selected subtitle source and converts it to SRT', () => {
  const manual = subtitleArgs({ source: 'manual', language: 'en.orig' });
  assert.ok(manual.includes('--write-subs')); assert.ok(manual.includes('--no-write-auto-subs'));
  assert.equal(manual[manual.indexOf('--sub-langs') + 1], '^en\\.orig$');
  assert.equal(manual[manual.indexOf('--convert-subs') + 1], 'srt');
  const automatic = subtitleArgs({ source: 'automatic', language: 'fa' });
  assert.ok(automatic.includes('--write-auto-subs')); assert.ok(automatic.includes('--no-write-subs'));
  assert.deepEqual(subtitleArgs(null), ['--no-write-subs', '--no-write-auto-subs']);
});
test('verifies SRT exists alongside the final video before reporting success', () => {
  const track = { language: 'en', source: 'manual' };
  const output = subtitlePath('/downloads/A title [id] 720p.mp4', track);
  assert.equal(output, '/downloads/A title [id] 720p.en.srt');
  assert.equal(verifySubtitle({ readFileSync: name => { assert.equal(name, output); return '1\n00:00:01,000 --> 00:00:02,500\nHello\n'; } }, '/downloads/A title [id] 720p.mp4', track), output);
  assert.throws(() => verifySubtitle({ readFileSync() { throw new Error('missing'); } }, '/downloads/video.mp4', track), /not saved/);
  assert.throws(() => verifySubtitle({ readFileSync: () => '' }, '/downloads/video.mp4', track), /empty or invalid/);
  assert.throws(() => verifySubtitle({}, undefined, track), /not be verified/);
  assert.equal(verifySubtitle({}, undefined, null), null);
});
test('subtitle-only mode requires a subtitle and skips all media downloads', () => {
  const { downloadModeArgs } = require('../src/subtitles.cjs');
  assert.deepEqual(downloadModeArgs('subtitles', {language:'en'}), ['--skip-download']);
  assert.deepEqual(downloadModeArgs('video', null), []);
  assert.throws(() => downloadModeArgs('subtitles', null), /Choose a subtitle language/);
  assert.throws(() => downloadModeArgs('invalid', null), /valid download mode/);
});
test('does not report restricted or missing caption results as proof of no subtitles', () => {
  const {subtitleStatus}=require('../src/subtitles.cjs');
  assert.equal(subtitleStatus([], 'There are missing subtitles languages because a PO token was not provided.').state,'restricted');
  assert.equal(subtitleStatus([{id:'manual:en'}], 'Some web client subtitles require a PO Token').state,'partial');
  assert.equal(subtitleStatus([], '').state,'unconfirmed');
  assert.equal(subtitleStatus([{id:'manual:en'}], '').state,'available');
  assert.doesNotMatch(subtitleStatus([], '').message,/has no subtitles/i);
});

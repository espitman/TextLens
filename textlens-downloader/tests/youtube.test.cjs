const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sessionOptions, youtubeArgs, friendlyError } = require('../src/youtube.cjs');
test('browser and profile input cannot inject downloader options', () => {
  assert.deepEqual(sessionOptions({ browser: 'chrome', profile: 'Profile 2' }), { browser: 'chrome', profile: 'Profile 2' });
  assert.deepEqual(sessionOptions({ browser: 'safari', profile: 'Default' }), { browser: 'safari', profile: '' });
  for (const input of [{ browser: '--exec' }, { browser: 'chrome', profile: '../../Cookies' }, { browser: 'chrome', profile: 'Default --exec=x' }]) assert.throws(() => sessionOptions(input));
});
test('authenticated requests explicitly locate the JS runtime and share browser settings', () => {
  const args = youtubeArgs({ browser: 'chrome', profile: 'Profile 2' }, { name: 'deno', path: '/opt/homebrew/bin/deno' });
  assert.equal(args[args.indexOf('--cookies-from-browser') + 1], 'chrome:Profile 2');
  assert.equal(args[args.indexOf('--js-runtimes') + 1], 'deno:/opt/homebrew/bin/deno');
  assert.ok(args.includes('--ignore-config')); assert.ok(args.includes('--no-playlist'));
  assert.ok(!youtubeArgs({ browser: 'none' }, null).includes('--cookies-from-browser'));
});
test('auth errors provide actionable recovery without exposing the raw traceback', () => {
  assert.match(friendlyError("ERROR: Sign in to confirm you’re not a bot"), /Open this video/);
  assert.match(friendlyError('Could not decrypt cookies: Keychain denied'), /Keychain/);
  assert.match(friendlyError('could not find chrome cookies database'), /session|profile/i);
  assert.match(friendlyError('connection timed out'), /retry/i);
});

test('a real disk error is shown instead of earlier update warnings',()=>{
 assert.match(friendlyError('WARNING: old version\nERROR: unable to open for writing: [Errno 28] No space left on device'),/disk space/);
 assert.equal(friendlyError('WARNING: old version\nERROR: actual failure'),'ERROR: actual failure');
});

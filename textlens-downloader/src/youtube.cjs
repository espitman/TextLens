const browsers = ['none', 'chrome', 'safari', 'firefox', 'brave', 'edge'];
function sessionOptions(input = {}) {
  if (!browsers.includes(input.browser)) throw new Error('Choose a supported browser.');
  const profile = input.profile || '';
  if (typeof profile !== 'string' || (profile && !/^(Default|Profile \d+)$/.test(profile))) throw new Error('Choose a valid Chrome profile.');
  return { browser: input.browser, profile: input.browser === 'chrome' ? profile : '' };
}
function youtubeArgs(session, runtime) {
  const args = ['--ignore-config', '--no-playlist', '--no-colors', '--socket-timeout', '20', '--retries', '2'];
  if (runtime) args.push('--js-runtimes', `${runtime.name}:${runtime.path}`);
  if (session.browser !== 'none') args.push('--cookies-from-browser', session.browser + (session.profile ? `:${session.profile}` : ''));
  return args;
}
function friendlyError(message = '') {
  if (/No space left on device|\[Errno 28\]|ENOSPC/i.test(message)) return 'Not enough disk space. Your download could not finish. Free up space or choose another folder, then retry.';
  const errors = message.split('\n').filter(line => /^ERROR:/i.test(line.trim()));
  if (errors.length) message = errors.join('\n');
  if (/not a bot|Sign in to confirm/i.test(message)) return 'YouTube needs a verified session. Open this video in your selected browser, sign in, complete any verification, then click Retry preview.';
  if (/keychain|decrypt|cookies database|cookie database|could not copy|permission denied|operation not permitted/i.test(message)) return 'Browser session could not be read. Allow macOS Keychain access if prompted. Check the browser/profile, close the browser if its database is locked, then retry.';
  if (/cookies.*(not found|could not find)|could not find.*cookies|profile.*not found/i.test(message)) return 'No session found in this browser profile. Open YouTube there and sign in, then retry.';
  if (/private video|members.only|not available|unavailable/i.test(message)) return 'This video is unavailable or your selected account does not have access.';
  if (/timed out|timeout/i.test(message)) return 'The connection timed out. Check your connection and retry.';
  return message.replace(/^Error invoking remote method '[^']+': Error: /, '').slice(0, 400);
}
module.exports = { sessionOptions, youtubeArgs, friendlyError };

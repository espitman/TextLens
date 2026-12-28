function videoURL(input) {
  let url;
  try { url = new URL(input); } catch { throw new Error('Enter a valid YouTube video link.'); }
  if (!['https:', 'http:'].includes(url.protocol) || !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be'].includes(url.hostname)) throw new Error('Only YouTube links are supported.');
  const id = url.hostname.endsWith('youtu.be') ? url.pathname.slice(1).split('/')[0] : url.pathname === '/watch' ? url.searchParams.get('v') : /^\/(shorts|live|embed)\/([^/]+)/.exec(url.pathname)?.[2];
  if (!id || !/^[\w-]{11}$/.test(id)) throw new Error('Paste a link to a single YouTube video.');
  return `https://www.youtube.com/watch?v=${id}`;
}
function qualities(formats = []) {
  return [...new Set(formats.filter(f => f.vcodec && f.vcodec !== 'none' && Number.isInteger(f.height) && f.height > 0 && !f.has_drm && f.ext !== 'mhtml').map(f => f.height))].sort((a, b) => b - a);
}
function formatFor(height) {
  if (!Number.isInteger(height) || height <= 0) throw new Error('Select an available video quality.');
  return `bv[height=${height}][ext=mp4]+ba[ext=m4a]/b[height=${height}][ext=mp4]/bv[height=${height}]+ba/b[height=${height}]`;
}
module.exports = { videoURL, qualities, formatFor };

const path = require('node:path');
function subtitleTracks(info) {
  const tracks = [];
  for (const [source, entries] of [['manual', info.subtitles], ['automatic', info.automatic_captions]]) {
    for (const [language, formats] of Object.entries(entries || {})) {
      if (language === 'live_chat' || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(language) || !Array.isArray(formats) || !formats.some(f => ['srt', 'vtt'].includes(f.ext))) continue;
      let name = formats.find(f => f.name)?.name;
      if (!name) { try { name = new Intl.DisplayNames(['en'], { type: 'language' }).of(language); } catch {} }
      tracks.push({ id: `${source}:${language}`, language, name: name || language, source });
    }
  }
  return tracks.sort((a, b) => a.name.localeCompare(b.name, 'en') || a.source.localeCompare(b.source));
}
function subtitleStatus(tracks, warnings = '') {
  const restricted = /(?:subtitles|captions)[^\n]*(?:PO Token|missing)|(?:PO Token)[^\n]*(?:subtitles|captions)/i.test(warnings);
  if (restricted) return { state: tracks.length ? 'partial' : 'restricted', message: tracks.length ? 'Some subtitle languages could not be verified by YouTube. Retry preview to refresh.' : 'YouTube subtitle verification failed. Retry preview; these captions are not confirmed absent.' };
  return tracks.length ? { state: 'available', message: 'SRT saved next to your video.' } : { state: 'unconfirmed', message: 'No captions were returned by YouTube for this session. Retry preview or check the video in your browser.' };
}
function selectSubtitle(tracks, selection = '') {
  if (selection === '') return null;
  const track = tracks.find(track => track.id === selection);
  if (!track) throw new Error('This subtitle is not available. Reload the preview and choose a language.');
  return track;
}
function subtitleArgs(track) {
  if (!track) return ['--no-write-subs', '--no-write-auto-subs'];
  const language = track.language.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return [track.source === 'manual' ? '--write-subs' : '--no-write-subs', track.source === 'automatic' ? '--write-auto-subs' : '--no-write-auto-subs', '--sub-langs', `^${language}$`, '--sub-format', 'srt/vtt', '--convert-subs', 'srt'];
}
function subtitlePath(videoPath, track) {
  const extension = path.extname(videoPath);
  return `${videoPath.slice(0, -extension.length)}.${track.language}.srt`;
}
function downloadModeArgs(mode, track) {
  if (!['video', 'subtitles', 'audio'].includes(mode)) throw new Error('Choose a valid download mode.');
  if (mode === 'subtitles' && !track) throw new Error('Choose a subtitle language for subtitle-only downloads.');
  return mode === 'subtitles' ? ['--skip-download'] : mode === 'audio' ? ['--extract-audio', '--audio-format', 'mp3', '--audio-quality', '0'] : [];
}
function verifySubtitle(fs, videoPath, track, explicitPath) {
  if (!track) return null;
  if (!videoPath && !explicitPath) throw new Error('The subtitle output could not be verified. Check Download activity and retry.');
  const output = explicitPath || subtitlePath(videoPath, track);
  let text;
  try { text = fs.readFileSync(output, 'utf8'); } catch { throw new Error('The selected subtitle was not saved. Your video may already be downloaded; retry to fetch the SRT.'); }
  if (!/\d{2}:\d{2}:\d{2},\d{3}\s+-->\s+\d{2}:\d{2}:\d{2},\d{3}/.test(text)) throw new Error('YouTube returned an empty or invalid subtitle. Choose another subtitle and retry.');
  return output;
}
module.exports = { subtitleTracks, selectSubtitle, subtitleArgs, subtitlePath, verifySubtitle, downloadModeArgs, subtitleStatus };

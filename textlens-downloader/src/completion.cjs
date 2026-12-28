const { verifySubtitle } = require('./subtitles.cjs');
const { friendlyError } = require('./youtube.cjs');
function outputFile(fs, file) {
  if (typeof file !== 'string' || !file || /\.(?:part|temp|ytdl)$/.test(file)) throw new Error('The final video file was not saved. You can retry the download.');
  let stat;
  try { stat = fs.statSync(file); } catch { throw new Error('The final video file was not saved. You can retry the download.'); }
  if (!stat.isFile() || stat.size <= 0 || fs.existsSync(file + '.part')) throw new Error('The video is still incomplete. Resume the download to finish it.');
}
async function assessCompletion({ fs, probe, code, cancelled, mode, videoPath, track, explicitSubtitlePath, expectedDuration, errors = '' }) {
  if (cancelled) return { type: 'cancelled', text: 'Download cancelled.' };
  try {
    // A finalized container cannot prove that fragments lost during a failed transfer are present.
    if (/No space left on device|\[Errno 28\]|ENOSPC|(?:skipping|skipped|unable to download|failed to download)[^\n]*fragment/i.test(errors)) throw new Error(friendlyError(errors));
    if (mode === 'video' || mode === 'audio') {
      outputFile(fs, videoPath);
      const metadata = await probe(videoPath);
      const streams = metadata.streams || [];
      const duration = Number(metadata.format?.duration);
      if (!streams.some(stream => stream.codec_type === (mode === 'audio' ? 'audio' : 'video')) || !Number.isFinite(duration) || duration <= 0) throw new Error('The saved file is not valid playable media. Resume or retry the download.');
      if (Number(expectedDuration) > 0 && duration < Number(expectedDuration) - Math.max(2, Math.min(5, Number(expectedDuration) * .01))) throw new Error('The saved media is shorter than expected. Resume the download to finish it.');
    }
    const subtitlePath = verifySubtitle(fs, videoPath, track, explicitSubtitlePath);
    if (mode === 'subtitles' && !subtitlePath) throw new Error('The selected SRT subtitle was not saved.');
    // Process warnings or a nonzero status alone must not hide a verified successful output.
    return { type: 'done', text: 'Download complete.', videoPath: mode === 'video' ? videoPath : undefined, audioPath: mode === 'audio' ? videoPath : undefined, subtitlePath, warning: code !== 0 ? errors || 'The downloader returned a nonzero status, but the saved output passed validation.' : '' };
  } catch (error) {
    return { type: 'error', text: friendlyError(error.message), videoPath: mode === 'video' ? videoPath : undefined, audioPath: mode === 'audio' ? videoPath : undefined };
  }
}
module.exports = { assessCompletion };

const PROGRESS_TEMPLATE = 'download:TEXTLENS_PROGRESS={"format":%(info.format_id)j,"status":%(progress.status)j,"downloaded":%(progress.downloaded_bytes)j,"total":%(progress.total_bytes)j,"estimated":%(progress.total_bytes_estimate)j,"speed":%(progress.speed)j,"eta":%(progress.eta)j,"fragment":%(progress.fragment_index)j,"fragments":%(progress.fragment_count)j}';
function createProgress(now = Date.now, initial = {}) {
  const startedAt = now() - Math.max(0, initial.elapsedSeconds || 0) * 1000;
  let streams = new Map(), highest = Math.max(0, Math.min(99, initial.percent || 0)), speed = null, currentETA = null;
  function stream(format = {}) {
    const exact = Number(format.filesize) > 0 ? Number(format.filesize) : null;
    const approximate = Number(format.filesize_approx) > 0 ? Number(format.filesize_approx) : null;
    return { fraction: 0, downloaded: 0, total: exact || approximate, estimated: !exact };
  }
  function advance(value) { highest = Math.max(highest, Math.min(99, value)); return highest; }
  return {
    plan(formats) {
      const ids = Array.isArray(formats) ? formats.map(format => String(format.format_id)) : [];
      streams = new Map(ids.length ? formats.map(format => [String(format.format_id), stream(format)]) : [['single', stream()]]);
      return highest;
    },
    update(data) {
      if (!streams.size) return highest; // Subtitle downloads can precede the video plan.
      const id = streams.size === 1 ? streams.keys().next().value : String(data.format);
      if (!streams.has(id)) return highest;
      let fraction = 0;
      if (data.status === 'finished') fraction = 1;
      else if (Number(data.fragments) > 0 && Number(data.fragment) >= 0) fraction = Number(data.fragment) / Number(data.fragments);
      else {
        const total = Number(data.total) > 0 ? Number(data.total) : Number(data.estimated);
        if (total > 0 && Number(data.downloaded) >= 0) fraction = Number(data.downloaded) / total;
      }
      const item = streams.get(id);
      if (Number.isFinite(fraction)) item.fraction = Math.max(item.fraction, Math.min(data.status === 'finished' ? 1 : .99, Math.max(0, fraction)));
      if (Number(data.downloaded) >= 0 && data.downloaded !== null) item.downloaded = Math.max(item.downloaded, Number(data.downloaded));
      if (Number(data.total) > 0) { item.total = Number(data.total); item.estimated = false; }
      else if (item.estimated && Number(data.estimated) > 0) item.total = Number(data.estimated);
      if (data.status === 'finished' && item.downloaded > 0) { item.total = item.downloaded; item.estimated = false; }
      speed = data.status === 'finished' ? 0 : Number(data.speed) > 0 ? Number(data.speed) : null;
      currentETA = data.eta !== null && data.eta !== undefined && Number(data.eta) >= 0 ? Number(data.eta) : null;
      return advance([...streams.values()].reduce((sum, item) => sum + item.fraction, 0) / streams.size * 95);
    },
    metrics() {
      const values = [...streams.values()];
      const downloadedBytes = values.reduce((sum, item) => sum + item.downloaded, 0);
      const totalBytes = values.length && values.every(item => item.total > 0) ? Math.max(downloadedBytes, values.reduce((sum, item) => sum + item.total, 0)) : null;
      const estimatedTotal = values.some(item => item.estimated);
      const etaSeconds = speed > 0 && totalBytes !== null ? Math.max(0, (totalBytes - downloadedBytes) / speed) : values.length === 1 && speed > 0 ? currentETA : null;
      return { downloadedBytes, totalBytes, estimatedTotal, speedBytesPerSecond: speed, elapsedSeconds: Math.max(0, (now() - startedAt) / 1000), etaSeconds };
    },
    finishing() { speed = 0; currentETA = null; return advance(97); }
  };
}
module.exports = { createProgress, PROGRESS_TEMPLATE };

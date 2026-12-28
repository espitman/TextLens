const $ = id => document.getElementById(id);
let sessionReady = true;
let updateRunning = false;
$('activity-open').onclick = () => $('activity-dialog').showModal();
$('activity-close').onclick = () => $('activity-dialog').close();
$('activity-dialog').addEventListener('close', () => $('activity-open').focus());
$('settings-open').onclick = () => { $('settings').showModal(); if (!$('panel-translation').hidden) loadProviders(); };
$('settings-close').onclick = () => $('settings').close();
$('settings-done').onclick = () => $('settings').close();
$('settings').addEventListener('close', () => $('settings-open').focus());

let displayedProgress = 0;
let elapsedTimer, downloadStartedAt = null;
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const index = bytes > 0 ? Math.min(4, Math.floor(Math.log(bytes) / Math.log(1000))) : 0;
  return `${(bytes / 1000 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}
function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const whole = Math.floor(seconds), hours = Math.floor(whole / 3600), minutes = Math.floor(whole / 60) % 60;
  return (hours ? hours + ':' + String(minutes).padStart(2, '0') : String(minutes)) + ':' + String(whole % 60).padStart(2, '0');
}
function renderMetrics(metrics) {
  if (!metrics) return;
  $('download-stats').hidden = false;
  $('stat-speed').textContent = Number.isFinite(metrics.speedBytesPerSecond) ? formatBytes(metrics.speedBytesPerSecond) + '/s' : '—';
  $('stat-downloaded').textContent = formatBytes(metrics.downloadedBytes);
  $('stat-total').textContent = formatBytes(metrics.totalBytes);
  $('stat-total-label').textContent = metrics.estimatedTotal && metrics.totalBytes !== null ? 'Total · est.' : 'Total';
  $('stat-elapsed').textContent = formatDuration(metrics.elapsedSeconds);
  $('stat-remaining').textContent = formatDuration(metrics.etaSeconds);
}
function startMetrics(elapsedSeconds = 0) {
  clearInterval(elapsedTimer); downloadStartedAt = Date.now() - elapsedSeconds * 1000;
  renderMetrics({ downloadedBytes: 0, totalBytes: null, speedBytesPerSecond: null, elapsedSeconds: 0, etaSeconds: null });
  elapsedTimer = setInterval(() => { $('stat-elapsed').textContent = formatDuration((Date.now() - downloadStartedAt) / 1000); }, 1000);
}
function stopMetrics() {
  clearInterval(elapsedTimer); elapsedTimer = null;
  $('stat-speed').textContent = '—'; $('stat-remaining').textContent = '—';
}

function showProgress(value) {
  if (!Number.isFinite(value)) return;
  displayedProgress = Math.max(displayedProgress, Math.min(100, value));
  $('progress').value = displayedProgress; $('percentage').textContent = `${displayedProgress.toFixed(1)}%`;
}
function downloadMode() { return $('quality').value === 'audio' ? 'audio' : $('subtitle-only').checked ? 'subtitles' : 'video'; }
let previewURL = '', previewGeneration = 0, previewTimer, downloading = false;
function refreshStart() {
  $('start').disabled = updateRunning || downloading || previewURL !== $('url').value.trim() || !previewURL || ($('subtitle-only').checked && !$('subtitle').value);
  $('quality').disabled = downloading || $('subtitle-only').checked;
}
function updateDownloadMode() {
  const audio = downloadMode() === 'audio';
  $('start').lastChild.textContent = audio ? 'Download audio' : $('subtitle-only').checked ? 'Download subtitles' : 'Download video';
  $('quality-note').textContent = audio ? 'Best available audio · MP3' : 'Video + audio · MP4 preferred';
  $('subtitle-only').disabled = downloading || audio || $('subtitle').options.length <= 1;
  $('subtitle').disabled = downloading || audio || $('subtitle').options.length <= 1;
  refreshStart();
}
$('subtitle-only').onchange = updateDownloadMode;
$('quality').onchange = () => { if ($('quality').value === 'audio') $('subtitle-only').checked = false; updateDownloadMode(); };
$('subtitle').onchange = refreshStart;
function confirmCompletion() {
  $('complete-dialog').close();
  $('url').value = ''; $('quality').selectedIndex = 0; $('subtitle-only').checked = false; resetPreview(); updateDownloadMode();
  displayedProgress = 0; showProgress(0); stopMetrics(); $('download-stats').hidden = true;
  $('status').textContent = 'Ready when you are'; $('status-dot').className = 'status-dot';
  $('detail').textContent = 'Your next offline watch starts here.';
  $('url').focus();
}
$('complete-confirm').onclick = confirmCompletion;
$('complete-dialog').addEventListener('cancel', event => { event.preventDefault(); });
$('complete-folder').onclick = async () => {
  try { const message = await window.downloader.openFolder(); if (message) $('complete-description').textContent = message; }
  catch (e) { $('complete-description').textContent = e.message; }
};
function resetPreview() {
  clearTimeout(previewTimer); ++previewGeneration; previewURL = '';
  $('preview').hidden = true; $('quality-field').hidden = true; $('subtitle-field').hidden = true; $('subtitle').replaceChildren(new Option('No subtitles', ''));
  $('preview-message').textContent = 'Your video preview will appear here.';
  $('inspect').disabled = false; refreshStart();
  window.downloader.clearPreview().catch(e => error(e.message));
}
async function inspectVideo() {
  const url = $('url').value.trim();
  if (!url || downloading || updateRunning || !sessionReady) return;
  clearTimeout(previewTimer);
  const generation = ++previewGeneration;
  previewURL = ''; refreshStart(); $('inspect').disabled = true;
  $('preview-message').textContent = 'Loading video details…';
  $('preview').hidden = true; $('quality-field').hidden = true; $('subtitle-field').hidden = true; $('subtitle').replaceChildren(new Option('No subtitles', ''));
  try {
    const info = await window.downloader.inspect(url);
    if (generation !== previewGeneration) return;
    previewURL = url;
    $('video-title').textContent = info.title; $('video-title').title = info.title; $('channel').textContent = info.channel;
    $('thumbnail').hidden = !info.thumbnail;
    if (info.thumbnail) $('thumbnail').src = info.thumbnail; else $('thumbnail').removeAttribute('src');
    const seconds = Math.floor(info.duration || 0);
    $('duration').textContent = seconds ? (seconds >= 3600 ? `${Math.floor(seconds / 3600)}:` : '') + `${Math.floor(seconds / 60) % 60}`.padStart(seconds >= 3600 ? 2 : 1, '0') + ':' + `${seconds % 60}`.padStart(2, '0') : '';
    $('quality').replaceChildren(...info.qualities.map((height, index) => {
      const option = document.createElement('option'); option.value = String(height);
      option.textContent = `${height}p${index === 0 ? ' · Best available' : ''}`; return option;
    }), new Option('Audio only · MP3', 'audio'));
    const subtitles = info.subtitles || [];
    $('subtitle').replaceChildren(new Option('Don’t download subtitles', ''), ...subtitles.map(track => new Option(`${track.name} (${track.language}) · ${track.source === 'manual' ? 'Manual' : 'YouTube automatic'}`, track.id)));
    const captionStatus = info.subtitleStatus || { state: subtitles.length ? 'available' : 'unconfirmed', message: subtitles.length ? 'SRT saved next to your video.' : 'YouTube did not return captions. Retry preview or check in browser.' };
    $('subtitle-note').textContent = captionStatus.message;
    $('subtitle-note').classList.toggle('subtitle-warning', captionStatus.state !== 'available');
    $('subtitle-note').title = captionStatus.message;
    if (!subtitles.length) { $('subtitle').title = captionStatus.message; $('subtitle').options[0].textContent = captionStatus.state === 'restricted' ? 'YouTube verification required' : 'Captions not returned · retry preview'; }
    $('subtitle').disabled = !subtitles.length; $('subtitle-only').disabled = !subtitles.length;
    if (!subtitles.length) $('subtitle-only').checked = false;
    updateDownloadMode();
    $('subtitle-field').hidden = false;
    $('preview').hidden = false; $('quality-field').hidden = false;
    $('preview-message').textContent = 'Preview ready. Choose your download quality.';
  } catch (e) {
    if (generation === previewGeneration) {
      const message = e.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
      $('log').textContent = message;
      $('preview-message').textContent = /not a bot|Sign in to confirm/i.test(message)
        ? 'Open this video in your browser, sign in and verify, then retry preview.'
        : /timed out|cancelled/i.test(message)
          ? 'The preview timed out. Try loading it again.'
          : message || 'Couldn’t load this video. Try again.';
    }
  } finally {
    if (generation === previewGeneration) { $('inspect').disabled = false; refreshStart(); }
  }
}
$('thumbnail').onerror = () => { $('thumbnail').hidden = true; };
$('url').oninput = () => {
  resetPreview();
  const url = $('url').value.trim();
  try { const parsed = new URL(url); if (['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be'].includes(parsed.hostname)) previewTimer = setTimeout(inspectVideo, 650); } catch {}
};
$('inspect').onclick = inspectVideo;
async function changeSession() {
  resetPreview(); sessionReady = false;
  $('browser').disabled = true; $('profile').disabled = true; $('inspect').disabled = true;
  try {
    await window.downloader.setSession({ browser: $('browser').value, profile: $('profile').value });
    sessionReady = true;
    $('profile-field').hidden = $('browser').value !== 'chrome';
  } catch (e) { error(e.message); }
  finally { $('browser').disabled = false; $('profile').disabled = false; $('inspect').disabled = !sessionReady; }
  if (sessionReady && $('url').value.trim()) await inspectVideo();
}
$('browser').onchange = changeSession; $('profile').onchange = changeSession;
$('open-video').onclick = async () => {
  try { await window.downloader.openVideo($('url').value.trim()); }
  catch (e) { $('preview-message').textContent = e.message.replace(/^Error invoking remote method '[^']+': Error: /, ''); }
};
function busy(value) {
  downloading = value; refreshStart(); $('browser').disabled = value; $('profile').disabled = value; $('quality').disabled = value || $('subtitle-only').checked; $('subtitle-only').disabled = value || $('subtitle').options.length <= 1; $('subtitle').disabled = value || $('subtitle').options.length <= 1; $('inspect').disabled = value; $('url').disabled = value; $('choose').disabled = value;
  updateDownloadMode();
  $('cancel').hidden = !value; $('start').hidden = value;
  $('status-dot').className = value ? 'status-dot busy' : 'status-dot';
}
function error(message) {
  stopMetrics(); busy(false); showProgress(displayedProgress);
  $('status').textContent = message; $('status-dot').className = 'status-dot error';
  $('detail').textContent = 'Open Download activity for details, then try again.';
}
function showBridge(text) {
  $('bridge').textContent = text;
  $('bridge').classList.toggle('offline', /offline|Check/.test(text));
}
$('live-open').onclick = () => window.downloader.openLive();
window.downloader.onLive(showBridge);
window.downloader.info().then(info => {
  showBridge(info.bridgeStatus);
  $('verification-status').textContent = info.subtitleVerificationReady ? 'YouTube subtitle verification is ready.' : 'YouTube subtitle verification is not installed on this Mac.';
  if (info.recovery) {
    $('recovery-description').textContent = `${info.recovery.title || info.recovery.url} · ${info.recovery.mode === 'audio' ? 'MP3 audio' : info.recovery.mode === 'subtitles' ? 'SRT subtitles' : info.recovery.height + 'p'}`;
    $('recovery-dialog').showModal();
  }
  $('browser').value = info.session.browser;
  for (const profile of info.profiles) { const option = document.createElement('option'); option.value = profile; option.textContent = profile; $('profile').append(option); }
  $('profile').value = info.session.profile;
  $('profile-field').hidden = info.session.browser !== 'chrome';
  if (!info.runtimeReady) $('detail').textContent = 'Install Deno for full YouTube support: brew install deno';
  $('directory').textContent = info.directory; $('directory').title = info.directory;
  if (!info.ready) error('Install the required tools: brew install yt-dlp ffmpeg');
}).catch(e => error(e.message));
$('choose').onclick = async () => {
  try { const directory = await window.downloader.chooseFolder(); $('directory').textContent = directory; $('directory').title = directory; }
  catch (e) { error(e.message); }
};
$('open').onclick = async () => { try { const message = await window.downloader.openFolder(); if (message) error(message); } catch (e) { error(e.message); } };
$('cancel').onclick = () => { $('status').textContent = 'Cancelling download…'; window.downloader.cancel().catch(e => error(e.message)); };
$('form').onsubmit = async event => {
  event.preventDefault(); if (!previewURL || previewURL !== $('url').value.trim()) { await inspectVideo(); return; } busy(true); displayedProgress = 0; showProgress(0); startMetrics(); $('log').textContent = '';
  $('status').textContent = 'Connecting to YouTube…';
  $('detail').textContent = downloadMode() === 'audio' ? 'Downloading the best available audio as MP3.' : 'Downloading your selected quality.';
  try { await window.downloader.start($('url').value.trim(), Number($('quality').value === 'audio' ? $('quality').options[0].value : $('quality').value), downloadMode() === 'audio' ? '' : $('subtitle').value, downloadMode()); } catch (e) { error(e.message); }
};
window.downloader.onEvent(data => {
  if (data.metrics) renderMetrics(data.metrics);
  if (data.type === 'log') {
    if (data.text) { $('log').textContent = ($('log').textContent + data.text + '\n').slice(-20000); $('log').scrollTop = $('log').scrollHeight; }
    if (data.percent !== null && data.percent !== undefined) {
      showProgress(Math.min(99, data.percent));
      $('status').textContent = data.stage === 'finishing' ? 'Checking your downloaded files…' : downloadMode() === 'audio' ? 'Downloading your audio' : 'Downloading your video';
      $('detail').textContent = downloadMode() === 'audio' ? 'Overall progress · audio and MP3 preparation.' : 'Overall progress · video, audio and final preparation.';
    } else if (/\[SubtitlesConvertor\]|Writing video subtitles|Downloading subtitles/.test(data.text)) {
      $('status').textContent = 'Preparing your YouTube subtitles…'; showProgress(displayedProgress);
      $('detail').textContent = 'Saving the selected language as an SRT file.';
    } else if (data.text.includes('[Merger]')) {
      $('status').textContent = 'Putting the finishing touches on your video…'; showProgress(displayedProgress);
      $('detail').textContent = 'Combining video and audio into one file.';
    }
    return;
  }
  if (data.type === 'error') { error(data.text); return; }
  stopMetrics(); busy(false); showProgress(data.type === 'done' ? 100 : displayedProgress);
  $('status').textContent = data.type === 'cancelled' ? 'Download cancelled' : data.mode === 'subtitles' ? 'Your subtitles are ready' : data.mode === 'audio' ? 'Your audio is ready' : 'Your video is ready';
  if (data.type === 'done') {
    $('complete-description').textContent = data.mode === 'audio' ? 'Your audio has been saved as MP3.' : data.mode === 'subtitles' ? 'Your YouTube subtitles have been saved as SRT.' : data.subtitlePath ? 'Your video and SRT subtitles have been saved.' : 'Your video has been saved.';
    $('complete-translate').hidden = !data.subtitlePath;
    $('complete-files').replaceChildren(...[data.videoPath, data.audioPath, data.subtitlePath].filter(Boolean).map(file => {
      const row = document.createElement('p'); row.textContent = file.split('/').pop(); row.title = file; return row;
    }));
    $('complete-dialog').showModal();
  }
  $('detail').textContent = data.type === 'done' ? (data.mode === 'audio' ? 'MP3 audio saved to your selected folder.' : data.mode === 'subtitles' ? 'SRT subtitles saved to your selected folder.' : data.subtitlePath ? 'Video and SRT subtitles saved to your selected folder.' : 'Saved to your selected folder. Enjoy the watch.') : 'Paste a link whenever you’re ready to try again.';
});

const settingsTabs = ['general','translation','updates'];
let providers = [], preference, discovering = false;
function showModels(provider) {
  const models = providers.find(row=>row.provider===provider)?.models || [];
  const field = $('translation-model');
  field.replaceChildren(...models.map(id=>new Option(id,id)));
  field.disabled = !models.length;
  field.value = models.includes(preference.model) && preference.provider===provider ? preference.model :
    models.find(id=>id.includes('sol')) || models.find(id=>id.includes('medium')) || models[0] || '';
}
async function loadProviders() {
  if (discovering) return;
  discovering = true;
  const cli = $('translation-provider');
  cli.disabled = $('translation-model').disabled = $('refresh-models').disabled = true;
  $('translation-account').textContent = 'Checking installed CLIs and available models…';
  try {
    const data = await window.downloader.providers();
    providers = data.catalog;
    preference = data.choice;
    cli.replaceChildren(...providers.map(row=>{
      const option = new Option(row.name+(row.error?' · '+row.error:' · '+row.models.length+' models'),row.provider);
      option.disabled = !row.models.length;
      return option;
    }));
    cli.disabled = !providers.some(row=>row.models.length);
    cli.value = preference.provider;
    showModels(cli.value);
    $('translation-account').textContent = $('translation-model').disabled || $('translation-model').value!==preference.model
      ? 'Saved selection unavailable. Choose a CLI and model to continue.'
      : 'New translations use this model. Access and usage limits depend on your account.';
    if ($('translation-model').value!==preference.model) $('translation-model').value='';
  } catch { $('translation-account').textContent = 'Could not list models. Refresh to retry.'; }
  finally { discovering=false; $('refresh-models').disabled=false; }
}
async function saveProvider() {
  const provider=$('translation-provider').value, model=$('translation-model').value;
  if (!model) return;
  try {
    preference=await window.downloader.setModel({provider,model});
    $('translation-account').textContent='Saved for YouTube and SRT translations · '+model;
    if (!$('translation-page').hidden) loadTranslationInfo();
  } catch { $('translation-account').textContent='Could not save your selection. Refresh and retry.'; }
}
$('translation-provider').onchange=()=>{
  showModels($('translation-provider').value);
  return saveProvider();
};
$('translation-model').onchange=saveProvider;
$('refresh-models').onclick=loadProviders;

let updateRows = [];
function setSettingsTab(name) {
  $('settings-footnote').textContent = name === 'updates' ? 'Updates are installed on demand.' : 'Changes are saved automatically.';
  for (const tab of settingsTabs) {
    const active = tab === name;
    $('tab-' + tab).setAttribute('aria-selected', String(active));
    $('tab-' + tab).tabIndex = active ? 0 : -1;
    $('panel-' + tab).hidden = !active;
  }
  if (name === 'updates' && !updateRows.length) loadUpdates(true);
  if (name === 'translation') loadProviders();
}
$('tab-translation').onclick = () => setSettingsTab('translation');
$('tab-general').onclick = () => setSettingsTab('general');
$('tab-updates').onclick = () => setSettingsTab('updates');
for (const tab of settingsTabs) $('tab-' + tab).addEventListener('keydown', event => {
  if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const target = event.key === 'Home' ? 'general' : event.key === 'End' ? 'updates' : settingsTabs[(settingsTabs.indexOf(tab)+(event.key==='ArrowRight'?1:2))%3];
    setSettingsTab(target); $('tab-' + target).focus();
  }
});
let checking = false, phase = null, updateClock, updateStarted;
const meter = $('updates-progress');
function showPhase(data) {
  phase=data;
  const start=updateStarted;
  clearInterval(updateClock);
  const tick=()=>{
    const prefix=data.step?'Step '+data.step+' of '+data.total+' · ':'';
    $('updates-status').textContent=prefix+data.label+' · '+formatDuration((Date.now()-start)/1000);
  };
  tick();
  updateClock=setInterval(tick,1000);
  meter.hidden=false;
  meter.removeAttribute('value');
  renderUpdates();
}
function finishMeter(success) {
  clearInterval(updateClock);
  phase=null;
  meter.hidden=!success;
  if (success) meter.value=100;
}
function summarizeUpdates(prefix='') {
  const unknown=updateRows.filter(row=>row.error || (!row.latest && row.installed)).length;
  const count=updateRows.filter(row=>!row.error && (row.updateAvailable || !row.installed)).length;
  const summary=count?count+' available':unknown?'No confirmed updates':'All tools up to date';
  $('updates-status').textContent=prefix+summary+(unknown?' · '+unknown+' unverified':'')+' · '+new Date().toLocaleTimeString();
}
function renderUpdates() {
  $('updates-list').replaceChildren(...updateRows.map(item => {
    const row = document.createElement('div'); row.className = 'update-row';
    const copy = document.createElement('div'); copy.className = 'update-copy';
    const title = document.createElement('strong'); title.textContent = item.name;
    const description = document.createElement('span'); description.textContent = item.description;
    const version = document.createElement('span'); version.className = 'update-version';
    const active=phase && (phase.component===item.id || phase.component==='python' && !['ffmpeg','deno'].includes(item.id));
    const current=item.installed && item.latest && !item.updateAvailable && !item.error;
    const state=active?'Updating…':checking?'Checking…':item.error?'Check failed':!item.installed?'Not installed':current?'Up to date':item.updateAvailable?'Update available':'Not checked';
    version.textContent=state+(item.installed?' · '+item.installed:'')+(item.latest && !current?' → '+item.latest:'');
    version.title=item.error || item.pending?.join(', ') || '';
    version.className+=' '+(active?'active':item.error?'failed':current?'current':'');
    copy.append(title, description, version);
    const button = document.createElement('button'); button.type = 'button'; button.className = 'secondary';
    button.textContent = active?'Working…':current?'Current':item.installed?'Update':'Install';
    button.disabled = !!(checking || updateRunning || downloading || current);
    button.onclick = () => installUpdate(item.id); row.append(copy, button); return row;
  }));
  $('updates-all').disabled = updateRunning || checking || downloading || !updateRows.some(r=>r.updateAvailable || !r.installed || r.error || !r.latest);
  $('updates-check').disabled = updateRunning || checking;
  $('updates-check').textContent=checking?'Checking…':'Check for updates';
  $('updates-all').textContent=updateRunning?'Updating…':'Update all';
}
async function loadUpdates(latest) {
  if (updateRunning || checking) return;
  checking=true; updateStarted=Date.now();
  showPhase({label:'Checking installed tools and latest releases'});
  try {
    if (!updateRows.length) {updateRows=await window.downloader.listUpdates(false);renderUpdates();}
    updateRows=await window.downloader.listUpdates(latest);
    summarizeUpdates();
  } catch (e) { $('updates-status').textContent='Check failed · '+e.message; }
  finally { checking=false; finishMeter(false); renderUpdates(); }
}
async function installUpdate(id) {
  if (updateRunning || checking || downloading) return;
  updateRunning=true; updateStarted=Date.now(); refreshStart();
  $('url').disabled = true; $('inspect').disabled = true;
  $('updates-log').textContent = '';
  showPhase({component:id,label:'Preparing update'});
  try {
    updateRows = await window.downloader.installUpdate(id);
    resetPreview();
    finishMeter(true);
    summarizeUpdates('Install complete · ');
  } catch (e) {
    const stage=phase?.component || id;
    finishMeter(false);
    const message=e.message.replace(/^Error invoking remote method '[^']+': Error: /, '');
    $('updates-status').textContent='Update failed · '+stage+' · '+message.slice(-140);
    $('updates-log').textContent+='\n'+message;
    try {updateRows=await window.downloader.listUpdates(true);} catch {}
  } finally {
    updateRunning = false; renderUpdates(); refreshStart();
    $('url').disabled = downloading; $('inspect').disabled = downloading;
  }
}
$('updates-check').onclick = () => loadUpdates(true);
$('updates-all').onclick = () => installUpdate('all');
window.downloader.onUpdate(data => {
  if (data.type==='phase' && updateRunning) showPhase(data);
  if (data.text) { $('updates-log').textContent = ($('updates-log').textContent + data.text).slice(-30000); $('updates-log').scrollTop = $('updates-log').scrollHeight; }
});

$('recovery-later').onclick = () => $('recovery-dialog').close();
$('recovery-resume').onclick = async () => {
  $('recovery-resume').disabled = true; $('recovery-later').disabled = true;
  try {
    const saved = await window.downloader.resumeTask();
    $('recovery-dialog').close();
    $('url').value = saved.url; $('directory').textContent = saved.directory;
    $('quality').replaceChildren(new Option(saved.height + 'p', String(saved.height)), new Option('Audio only · MP3', 'audio'));
    $('quality').value = saved.mode === 'audio' ? 'audio' : String(saved.height);
    $('subtitle-only').checked = saved.mode === 'subtitles';
    displayedProgress = saved.progress || 0; showProgress(displayedProgress);
    startMetrics(saved.elapsedSeconds || 0); busy(true);
    $('status').textContent = 'Resuming your download…';
    $('detail').textContent = 'Continuing from the files already saved on your Mac.';
  } catch (e) { $('recovery-error').textContent = e.message.replace(/^Error invoking remote method '[^']+': Error: /, ''); }
  finally { $('recovery-resume').disabled = false; $('recovery-later').disabled = false; }
};

let translationSelected = null, translationRunning = false;
function selectView(view) {
  for (const name of ['download','translate']) {
    const active = name === view;
    $('page-' + name).setAttribute('aria-selected', String(active)); $('page-' + name).tabIndex = active ? 0 : -1;
  }
  $('download-page').hidden = view !== 'download'; $('translation-page').hidden = view !== 'translate';
  if (view === 'translate') loadTranslationInfo();
}
$('page-download').onclick = () => selectView('download');
$('page-translate').onclick = () => selectView('translate');
for (const view of ['download','translate']) $('page-' + view).addEventListener('keydown', event => {
  if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) { event.preventDefault(); const target = event.key === 'Home' ? 'download' : event.key === 'End' ? 'translate' : view === 'download' ? 'translate' : 'download'; selectView(target); $('page-' + target).focus(); }
});
function showTranslationSource(source) {
  translationSelected = source;
  $('translation-source-name').textContent = source?.name || 'Choose an SRT file';
  $('translation-source-name').title = source?.path || '';
  $('translation-source-detail').textContent = source ? `${source.cues} cues · UTF-8 SRT → Persian SRT` : 'Your original subtitle is preserved.';
  $('translation-start').disabled = translationRunning || !source;
}
function translationBusy(value) {
  translationRunning = value;
  $('translation-start').hidden = value; $('translation-start').disabled = value || !translationSelected;
  $('translation-cancel').hidden = !value; $('translation-choose').disabled = value;
}
async function loadTranslationInfo() {
  try { const info = await window.downloader.translationInfo();
    if (!translationRunning) { showTranslationSource(info.source); }
    if (!info.available || info.connected === false) { $('translation-status').textContent = 'Check the selected CLI and login in Settings → Translation.'; $('translation-start').disabled = true; }
  } catch (e) { $('translation-status').textContent = e.message; }
}
$('translation-choose').onclick = async () => {
  try { const source = await window.downloader.chooseTranslation(); if (source) { showTranslationSource(source); $('translation-progress').value=0; $('translation-percentage').textContent='—'; $('translation-status').textContent='Ready to translate and edit into Persian.'; $('translation-open').disabled=true; } }
  catch (e) { $('translation-status').textContent = e.message; }
};
$('translation-start').onclick = async () => {
  translationBusy(true); $('translation-open').disabled=true; $('translation-status').textContent='Translating and editing…';
  try { const result = await window.downloader.translate(); if (result?.cancelled) $('translation-status').textContent='Translation was not started.'; }
  catch (e) { if (!/cancelled|paused/i.test(e.message)) $('translation-status').textContent=e.message.replace(/^Error invoking remote method '[^']+': Error: /, ''); }
  finally { translationBusy(false); }
};
$('translation-cancel').onclick = () => { $('translation-status').textContent='Pausing after saving completed work…'; window.downloader.cancelTranslation().catch(e=>{$('translation-status').textContent=e.message;}); };
$('translation-open').onclick = () => window.downloader.openTranslation().catch(e=>{$('translation-status').textContent=e.message;});
$('complete-translate').onclick = () => { confirmCompletion(); selectView('translate'); };
window.downloader.onTranslation(data => {
  if (data.type === 'progress') {
    $('translation-progress').value=data.percent; $('translation-percentage').textContent=data.percent+'%';
    $('translation-status').textContent='Translating & editing into Persian…'; $('translation-detail').textContent=`${data.completed} / ${data.total} cues · Start times preserved; overlaps corrected on export`;
  } else if (data.type === 'done') {
    $('translation-progress').value=100; $('translation-percentage').textContent='100%'; $('translation-status').textContent='Your Persian subtitle is ready.';
    $('translation-detail').textContent=data.output.split('/').pop(); $('translation-detail').title=data.output; $('translation-open').disabled=false;
  } else { $('translation-status').textContent=data.text; }
});

const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { spawn, execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
// Keep the existing Electron profile separate from the native TextLens app.
app.setName('TextLens');
app.setPath('userData',path.join(app.getPath('appData'),'textlens-downloader'));
const { sessionOptions, youtubeArgs, friendlyError } = require('./youtube.cjs');
const { Translator, parseSRT, persianPath } = require('./translation.cjs');
const { assessCompletion } = require('./completion.cjs');
const { createTaskStore } = require('./recovery.cjs');
const { createUpdater } = require('./updates.cjs');
const { youtubeBackend } = require('./backend.cjs');
const { createProgress, PROGRESS_TEMPLATE } = require('./progress.cjs');
const { subtitleTracks, selectSubtitle, subtitleArgs, verifySubtitle, downloadModeArgs, subtitleStatus } = require('./subtitles.cjs');
const { videoURL, qualities, formatFor } = require('./video.cjs');
const {createLive,serverFor,HOST,PORT} = require('./live.cjs');
let bridge,live,bridgeStatus='Starting…';
function updateBridge(text) {
  bridgeStatus=text;
  if (win && !win.isDestroyed()) win.webContents.send('live:status',text);
}
const {discover,names}=require('./providers.cjs');
const providerFile=()=>path.join(app.getPath('userData'),'translation-provider.json');
let catalog=[],choice;
function selectedModel() {
  if (!choice) {
    try {
      const saved=JSON.parse(fs.readFileSync(providerFile(),'utf8'));
      if (Object.hasOwn(names,saved.provider) && typeof saved.model==='string') choice=saved;
    } catch {}
    choice ||= {provider:'codex',model:getTranslator().last()?.model || 'gpt-6.1-sol'};
  }
  return choice;
}
ipcMain.handle('translation:providers',async()=>{
  catalog=await discover(executable,environment(),app.getPath('home'));
  return {catalog,choice:selectedModel()};
});
ipcMain.handle('translation:set-model', (_event, input) => {
  const {provider,model}=input||{};
  if (!catalog.some(row=>row.provider===provider && row.models.includes(model))) throw Error('Select an available model.');
  fs.writeFileSync(providerFile(),JSON.stringify({provider,model}),{mode:0o600});
  return choice={provider,model};
});
function subtitleLibrary() {
  return path.join(app.getPath('downloads'),'TextLens','Persian Subtitles');
}
function startBridge() {
  live=createLive({
    root:path.join(app.getPath('userData'),'youtube-live'), library:subtitleLibrary(),
    settings() {
      if (getUpdater().updating) throw Error('Wait for the software update to finish.');
      const cli=executable(selectedModel().provider);
      if (!cli || !backend().executable || !executable('ffmpeg')) throw Error('Install the selected CLI, yt-dlp and FFmpeg on your Mac.');
      return {backend:backend(),args:youtubeArgs(browserSession,runtime()),env:environment(),executable:cli,...selectedModel()};
    },
    notify({state,percent}) {
      updateBridge({extracting:'Finding captions…',translating:'Persian · '+percent+'%',done:'Persian SRT ready',error:'Check YouTube'}[state]);
    }
  });
  bridge=serverFor(live);
  bridge.on('listening',()=>updateBridge('YouTube ready'));
  bridge.on('error',error=>{
    updateBridge('Bridge offline');
    if (error.code==='EADDRINUSE') setTimeout(()=>bridge.listen(PORT,HOST),5000).unref();
  });
  bridge.listen(PORT,HOST);
}
let win, job, outputDirectory, metadataProcess, video;
let metadataSequence = 0;
let updater, taskStore, translator, translationSource;
function getTranslator() {
  return translator ||= new Translator({ dataDirectory: app.getPath('userData'), executable: executable('codex'), env: environment(), onEvent: data => { if (win && !win.isDestroyed()) win.webContents.send('translation:event', data); } });
}
function selectedTranslation() {
  const last = getTranslator().last();
  const source = translationSource || last?.source;
  if (!source || !fs.existsSync(source)) return null;
  const stat = fs.statSync(source);
  if (stat.size > 5 * 1024 * 1024) throw new Error('Choose an SRT smaller than 5 MB.');
  return { path: source, name: path.basename(source), cues: parseSRT(fs.readFileSync(source,'utf8')).length, output: source === last?.source ? last.output : persianPath(source) };
}
ipcMain.handle('translation:info', async () => {
  const codex = executable(selectedModel().provider);
  const connected = selectedModel().provider!=='codex' ? !!codex : codex ? await new Promise(resolve => execFile(codex, ['login','status'], {timeout:8000,env:environment()}, error => resolve(!error))) : false;
  return { available: !!codex, connected, model: selectedModel(), source: selectedTranslation(), running: getTranslator().running };
});
ipcMain.handle('translation:choose', async () => {
  if (getTranslator().running) throw new Error('Pause the current translation before choosing another file.');
  const result = await dialog.showOpenDialog(win, { title: 'Choose a subtitle to translate', filters: [{name:'SRT subtitles',extensions:['srt']}], properties:['openFile'] });
  if (result.canceled) return null;
  translationSource = result.filePaths[0];
  return selectedTranslation();
});
ipcMain.handle('translation:start', async () => {
  const {provider,model} = selectedModel();
  if (getUpdater().updating) throw new Error('Wait for the software update to finish.');
  const manager = getTranslator();
  if (manager.running) throw new Error('A translation is already running.');
  manager.executable = executable(provider);
  if (!manager.executable) throw new Error('Check the selected CLI in Settings.');
  const source = selectedTranslation();
  if (!source) throw new Error('Choose an SRT subtitle first.');
  let output = source.output;
  if (fs.existsSync(output)) {
    const result = await dialog.showSaveDialog(win, { title:'Save Persian subtitle', defaultPath:output, filters:[{name:'SRT subtitles',extensions:['srt']}] });
    if (result.canceled) return {cancelled:true};
    output = result.filePath;
  }
  return manager.translate({source:source.path,output,model,provider});
});
ipcMain.handle('translation:cancel', () => getTranslator().cancel());
ipcMain.handle('translation:open', () => { const result = getTranslator().last(); if (result?.output && fs.existsSync(result.output)) shell.showItemInFolder(result.output); });
function getTaskStore() { return taskStore ||= createTaskStore(app.getPath('userData'), fs); }
function getUpdater() {
  return updater ||= createUpdater({
    dataDirectory: app.getPath('userData'), binaries: { find: executable, env: environment() },
    isBusy: () => live?.busy() || !!job || !!metadataProcess || !!translator?.running,
    onEvent: data => { if (win && !win.isDestroyed()) win.webContents.send('updates:event', data); },
    invalidate: invalidatePreview
  });
}
ipcMain.handle('updates:list', (_event, latest = false) => getUpdater().list(latest === true));
ipcMain.handle('updates:install', (_event, id) => getUpdater().update(id));

let browserSession = { browser: 'chrome', profile: '' };
function runtime() {
  const deno = executable('deno');
  return deno ? { name: 'deno', path: deno } : null;
}
function backend() { return youtubeBackend(fs, app.getPath('userData'), executable('yt-dlp')); }
function environment() {
  return { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH || '/usr/bin:/bin'}` };
}
function chromeProfiles() {
  const directory = path.join(app.getPath('home'), 'Library/Application Support/Google/Chrome');
  try { return fs.readdirSync(directory).filter(name => /^(Default|Profile \d+)$/.test(name)).sort(); } catch { return []; }
}
function invalidatePreview() {
  ++metadataSequence; metadataProcess?.kill(); metadataProcess = null; video = null;
}
ipcMain.handle('session:set', (_event, input) => {
  if (job) throw new Error('Wait for the download to finish before changing the browser session.');
  const next = sessionOptions(input);
  fs.writeFileSync(path.join(app.getPath('userData'), 'browser-session.json'), JSON.stringify(next), { mode: 0o600 });
  browserSession = next; invalidatePreview(); return browserSession;
});
ipcMain.handle('video:open', (_event, input) => {
  const url = videoURL(input);
  const names = { chrome: 'Google Chrome', safari: 'Safari', firefox: 'Firefox', brave: 'Brave Browser', edge: 'Microsoft Edge' };
  if (browserSession.browser === 'none') return shell.openExternal(url);
  const args = ['-a', names[browserSession.browser], url];
  if (browserSession.browser === 'chrome' && browserSession.profile) args.push('--args', `--profile-directory=${browserSession.profile}`);
  return new Promise((resolve, reject) => execFile('/usr/bin/open', args, error => error ? reject(new Error('Unable to open the selected browser.')) : resolve()));
});
function executable(name) {
  return ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin',path.join(app.getPath('home'),'.local/bin'),path.join(app.getPath('home'),'.opencode/bin'),...String(process.env.PATH||'').split(':').filter(p=>path.isAbsolute(p))].map(p => path.join(p, name)).find(p => {
    try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; }
  });
}
function send(data) { if (win && !win.isDestroyed()) win.webContents.send('download:event', data); }
ipcMain.handle('folder:choose', async () => {
  const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: outputDirectory });
  if (!result.canceled) outputDirectory = result.filePaths[0];
  return outputDirectory;
});
ipcMain.handle('app:info', () => ({ bridgeStatus, model:selectedModel(), recovery: job ? null : getTaskStore().load(), directory: outputDirectory, ready: !!backend().executable && !!executable('ffmpeg'), subtitleVerificationReady: backend().providerReady, session: browserSession, profiles: chromeProfiles(), runtimeReady: !!runtime() }));
ipcMain.handle('live:open', () => {
  const dir=subtitleLibrary();
  fs.mkdirSync(dir,{recursive:true});
  return shell.openPath(dir);
});
ipcMain.handle('folder:open', () => shell.openPath(outputDirectory));
ipcMain.handle('video:inspect', async (_event, input) => {
  if (getUpdater().updating) throw new Error('Wait for the software update to finish before loading a video.');
  const sequence = ++metadataSequence;
  metadataProcess?.kill();
  video = null;
  const url = videoURL(input);
  const source = backend();
  const downloader = source.executable;
  if (!downloader) throw new Error('Install yt-dlp first: brew install yt-dlp ffmpeg');
  let warnings = '';
  const info = await new Promise((resolve, reject) => {
    const child = execFile(downloader, [...youtubeArgs(browserSession, runtime()), ...source.args, '--write-subs', '--write-auto-subs', '--simulate', '--dump-single-json', '--', url], { env: environment(), timeout: 180000, maxBuffer: 16 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (metadataProcess === child) metadataProcess = null;
      if (error) return reject(new Error(error.killed ? 'Preview timed out or was cancelled. Please try again.' : friendlyError(stderr.trim() || error.message)));
      warnings = stderr;
      try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Unable to read video details. Please try again.')); }
    });
    metadataProcess = child;
  });
  if (sequence !== metadataSequence) throw new Error('Preview superseded by a newer link.');
  const available = qualities(info.formats);
  if (!available.length) throw new Error('No downloadable video qualities were found.');
  let thumbnail = '';
  try {
    const image = new URL(info.thumbnail);
    if (image.protocol === 'https:' && (image.hostname === 'i.ytimg.com' || image.hostname.endsWith('.ytimg.com'))) thumbnail = image.href;
  } catch {}
  const subtitles = subtitleTracks(info);
  const captions = subtitleStatus(subtitles, warnings);
  if (warnings) send({ type: 'log', text: warnings, percent: null });
  video = { url, title: info.title, duration: info.duration, qualities: available, subtitles };
  return { title: info.title || 'Untitled video', channel: info.channel || info.uploader || '', duration: info.duration, thumbnail, qualities: available, subtitles, subtitleStatus: captions };
});
ipcMain.handle('video:clear', () => {
  invalidatePreview();
});
ipcMain.handle('download:start', (_event, input, height, subtitle = '', mode = 'video') => startDownload(input,height,subtitle,mode));
function startDownload(input, height, subtitle = '', mode = 'video', restored = null) {
  if (getUpdater().updating) throw new Error('Wait for the software update to finish before downloading.');
  if (job) throw new Error('A download is already in progress.');
  const url = videoURL(input);
  if (!video || video.url !== url || !video.qualities.includes(height)) throw new Error('Load the video preview and select an available quality first.');
  const source = backend();
  const downloader = source.executable, ffmpeg = executable('ffmpeg');
  if (!downloader || !ffmpeg) throw new Error('Install the required tools: brew install yt-dlp ffmpeg');
  const track = mode === 'audio' ? null : selectSubtitle(video.subtitles, subtitle);
  const modeArgs = downloadModeArgs(mode, track);
  fs.mkdirSync(outputDirectory, { recursive: true });
  let saved = getTaskStore().save(restored || {url, height, track, mode, directory: outputDirectory, title: video.title || url, expectedDuration: video.duration, progress: 0, elapsedSeconds: 0});
  const child = spawn(downloader, [
    ...youtubeArgs(browserSession, runtime()), ...source.args, '--continue', '--abort-on-unavailable-fragments', '--abort-on-error', '--newline', '--progress',
    '--progress-template', PROGRESS_TEMPLATE, '--output-na-placeholder', 'null',
    '--print', 'before_dl:TEXTLENS_PLAN=%(requested_formats)j',
    '--ffmpeg-location', path.dirname(ffmpeg),
    '-f', restored?.formatSelector || (mode === 'audio' ? 'ba/b' : formatFor(height)),
    ...subtitleArgs(track), ...modeArgs,
    '--print', 'after_video:TEXTLENS_SUBTITLE=%(requested_subtitles)j',
    '--no-simulate', '--print', 'after_move:TEXTLENS_RESULT=%(filepath)j',
    '--merge-output-format', 'mp4', '--windows-filenames',
    '-P', outputDirectory, '-o', mode === 'audio' ? '%(title).180B [%(id)s] audio.%(ext)s' : '%(title).180B [%(id)s] %(height)sp.%(ext)s',
    '--', url
  ], { env: environment(), detached: true });
  job = { child, cancelled: false };
  const current = job;
  const progress = createProgress(Date.now, { percent: saved.progress, elapsedSeconds: saved.elapsedSeconds });
  let lastSaved = 0;
  function persist(force = false) {
    if (!force && Date.now() - lastSaved < 3000) return;
    saved.progress = Math.max(saved.progress, latestPercent);
    saved.elapsedSeconds = progress.metrics().elapsedSeconds;
    getTaskStore().save(saved); lastSaved = Date.now();
  }
  let latestPercent = saved.progress;
  current.persist = () => persist(true);
  let pending = '', errors = '', videoPath, explicitSubtitlePath;
  function handleLine(line) {
    if (line.startsWith('TEXTLENS_PLAN=')) {
      try { const formats = JSON.parse(line.slice('TEXTLENS_PLAN='.length)); progress.plan(formats); if (Array.isArray(formats) && formats.length) { saved.formatSelector = formats.map(format => format.format_id).join('+'); persist(true); } } catch {}
      return;
    }
    if (line.startsWith('TEXTLENS_PROGRESS=')) {
      try { const data = JSON.parse(line.slice('TEXTLENS_PROGRESS='.length)); if (!saved.formatSelector && typeof data.format === 'string' && /^[\w.-]+$/.test(data.format)) saved.formatSelector = data.format; latestPercent = progress.update(data); persist(); send({ type: 'log', text: '', percent: latestPercent, metrics: progress.metrics() }); } catch {}
      return;
    }
    if (line.startsWith('TEXTLENS_SUBTITLE=')) {
      try { explicitSubtitlePath = JSON.parse(line.slice('TEXTLENS_SUBTITLE='.length))?.[track?.language]?.filepath; } catch {}
      return;
    }
    if (line.startsWith('TEXTLENS_RESULT=')) {
      try { videoPath = JSON.parse(line.slice('TEXTLENS_RESULT='.length)); } catch {}
      send({ type: 'log', text: 'Finishing and checking output files…', percent: progress.finishing(), metrics: progress.metrics(), stage: 'finishing' });
      return;
    }
    send({ type: 'log', text: line, percent: null });
  }
  child.stdout.on('data', chunk => {
    pending += chunk.toString();
    const lines = pending.split(/\r?\n/); pending = lines.pop();
    for (const line of lines) handleLine(line);
  });
  child.stderr.on('data', chunk => { const text = chunk.toString(); errors = (errors + text).slice(-6000); send({ type: 'log', text }); });
  child.on('error', error => { errors += '\n' + error.message; });
  child.once('close', async code => {
    if (pending) handleLine(pending);
    send({ type: 'log', text: 'Validating saved output…', percent: progress.finishing(), metrics: progress.metrics(), stage: 'finishing' });
    const result = await assessCompletion({
      fs, code, cancelled: current.cancelled, mode, videoPath, track, explicitSubtitlePath,
      expectedDuration: saved.expectedDuration, errors,
      probe: file => new Promise((resolve, reject) => {
        const ffprobe = executable('ffprobe');
        if (!ffprobe) return reject(new Error('FFprobe is required to validate the saved video. Install FFmpeg and retry.'));
        execFile(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', file], { timeout: 30000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
          if (error || stderr.trim()) return reject(new Error('The saved video could not be validated. Check Download activity and retry.'));
          try { resolve(JSON.parse(stdout)); } catch { reject(new Error('Unable to read the saved video metadata.')); }
        });
      })
    });
    if (current.cancelled) { result.type = 'cancelled'; result.text = 'Download cancelled.'; }
    try {
      if (result.type === 'done' || (current.cancelled && !current.interrupted)) getTaskStore().clear();
      else persist(true);
    } catch (error) {
      send({ type: 'log', text: 'Could not update saved recovery state: ' + error.message, percent: null });
    }
    if (result.type === 'done' && result.subtitlePath && !translator?.running) translationSource = result.subtitlePath;
    if (result.warning) send({ type: 'log', text: 'Output validation succeeded. Downloader diagnostics: ' + result.warning, percent: null });
    if (result.type === 'error') send({ type: 'log', text: result.text, percent: null });
    if (job === current) job = null;
    send({ ...result, metrics: progress.metrics(), mode });
  });
  return true;
}
ipcMain.handle('download:resume', () => {
  if (job) throw new Error('A download is already in progress.');
  const saved = getTaskStore().load();
  if (!saved) throw new Error('No unfinished download was found.');
  invalidatePreview();
  outputDirectory = saved.directory;
  video = {url: saved.url, title: saved.title, duration: saved.expectedDuration, qualities: [saved.height], subtitles: saved.track ? [saved.track] : []};
  startDownload(saved.url, saved.height, saved.track?.id || '', saved.mode, saved);
  return saved;
});
function cancel(interrupted = false) {
  if (!job) return;
  job.interrupted = interrupted;
  job.persist?.();
  job.cancelled = true;
  const child = job.child;
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} }, 3000);
  child.once('close', () => clearTimeout(timer));
}
ipcMain.handle('download:cancel', () => cancel(false));
app.whenReady().then(() => {
  try { browserSession = sessionOptions(JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'browser-session.json'), 'utf8'))); } catch {}
  outputDirectory = path.join(app.getPath('downloads'), 'TextLens');
  startBridge();
  function createWindow() {
    win = new BrowserWindow({ width: 810, height: 740, minWidth: 620, minHeight: 600, show: false, titleBarStyle: 'hiddenInset', backgroundColor: '#101113', webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true } });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => event.preventDefault());
    const window = win;
    const firstPaint = new Promise(resolve => window.once('ready-to-show', resolve));
    Promise.all([firstPaint, window.loadFile(path.join(__dirname, 'index.html'))])
      .then(() => { if (!window.isDestroyed()) window.show(); })
      .catch(error => {
        dialog.showErrorBox('Unable to open TextLens', error.message);
        if (!window.isDestroyed()) window.destroy();
      });
  }
  createWindow();
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});
app.on('before-quit', () => { bridge?.close(); live?.stop(); metadataProcess?.kill(); translator?.cancel(); cancel(true); });
app.on('window-all-closed', () => app.quit());

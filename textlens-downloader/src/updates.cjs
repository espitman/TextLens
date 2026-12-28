const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn } = require('node:child_process');
const COMPONENTS = [
  { id: 'yt-dlp', name: 'yt-dlp + EJS', description: 'YouTube downloads and player support', packages: ['yt-dlp', 'yt-dlp-ejs', 'curl-cffi'], registry: 'yt-dlp' },
  { id: 'curl-cffi', name: 'Browser compatibility', description: 'curl-cffi · browser request impersonation', packages: ['curl-cffi', 'cffi', 'pycparser'], registry: 'curl-cffi' },
  { id: 'provider', name: 'Subtitle verification', description: 'BgUtils token provider and matching scripts', packages: ['bgutil-ytdlp-pot-provider'], registry: 'bgutil-ytdlp-pot-provider' },
  { id: 'python-libraries', name: 'Supporting libraries', description: 'Certificates, networking and other Python dependencies', packages: [], registry: 'certifi' },
  { id: 'deno', name: 'Deno', description: 'JavaScript runtime for YouTube verification', formula: 'deno' },
  { id: 'ffmpeg', name: 'FFmpeg + FFprobe', description: 'Video processing and SRT conversion', formula: 'ffmpeg' }
];
function command(file, args, { env = process.env, cwd, onLog = () => {}, timeout = 900000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', errorOutput = '', expired = false;
    const timer = setTimeout(() => { expired = true; child.kill('SIGTERM'); }, timeout);
    child.stdout.on('data', b => { output = (output + b).slice(-2 * 1024 * 1024); onLog(b.toString()); });
    child.stderr.on('data', b => { errorOutput = (errorOutput + b).slice(-16000); onLog(b.toString()); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); code === 0 ? resolve(output.trim()) : reject(new Error(expired ? 'The update timed out. Please retry.' : errorOutput.trim() || `Update command failed (${code}).`)); });
  });
}
function inside(directory, target) { return typeof target === 'string' && path.resolve(target).startsWith(path.resolve(directory) + path.sep); }
function environmentPaths(dataDirectory) {
  const root = path.join(dataDirectory, 'runtime');
  let active;
  try { active = JSON.parse(fs.readFileSync(path.join(root, 'active.json'), 'utf8')); } catch {}
  if (!active || !inside(root, active.pythonDirectory) || !inside(root, active.providerDirectory) || !fs.existsSync(path.join(active.pythonDirectory, 'bin', 'yt-dlp'))) active = { pythonDirectory: path.join(root, 'python'), providerDirectory: path.join(root, 'pot-provider') };
  return { root, ...active, python: path.join(active.pythonDirectory, 'bin', 'python'), downloader: path.join(active.pythonDirectory, 'bin', 'yt-dlp') };
}
function activateEnvironment(dataDirectory, staged) {
  const { root } = environmentPaths(dataDirectory);
  if (!inside(root, staged.pythonDirectory) || !inside(root, staged.providerDirectory) || !fs.existsSync(path.join(staged.pythonDirectory, 'bin', 'yt-dlp')) || !fs.existsSync(path.join(staged.providerDirectory, 'server', 'package.json'))) throw new Error('The staged runtime is incomplete.');
  const temporary = path.join(root, `active-${randomUUID()}.json`);
  fs.writeFileSync(temporary, JSON.stringify(staged), { mode: 0o600 });
  fs.renameSync(temporary, path.join(root, 'active.json'));
  fs.writeFileSync(path.join(root, '.provider-ready'), 'ready\n', { mode: 0o600 });
}
const canonical = name => name.toLowerCase().replace(/[-_.]+/g, '-');
async function installedPackages(dataDirectory, options) {
  const { python } = environmentPaths(dataDirectory);
  if (!fs.existsSync(python)) return [];
  return JSON.parse(await command(python, ['-m', 'pip', 'list', '--format=json', '--disable-pip-version-check'], { ...options, timeout: 30000 }));
}
async function registryJSON(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Version check failed (${response.status}).`);
  return response.json();
}
function isNewer(latest, installed) {
  if (!latest) return false;
  if (!installed) return true;
  return latest.localeCompare(installed,'en',{numeric:true})>0;
}
async function listComponents(dataDirectory, binaries, checkLatest = false) {
  let packages = [], packageError = '';
  try { packages = await installedPackages(dataDirectory, { env: binaries.env }); } catch (error) { packageError = error.message; }
  return Promise.all(COMPONENTS.map(async component => {
    const row = { id: component.id, name: component.name, description: component.description, installed: null, latest: null, error: '', updateAvailable: false };
    try {
      if (component.formula) {
        const binary = binaries.find(component.id);
        if (binary) {
          const output = await command(binary, [component.id === 'ffmpeg' ? '-version' : '--version'], { env: binaries.env, timeout: 15000 });
          row.installed = output.split('\n')[0].replace(/^(ffmpeg version|deno)\s+/, '').split(' ')[0];
        }
        if (checkLatest) row.latest = (await registryJSON(`https://formulae.brew.sh/api/formula/${component.formula}.json`)).versions.stable;
      } else {
        row.installed = packages.find(item => canonical(item.name) === component.registry)?.version || null;
        if (component.id === 'python-libraries') row.installed = packages.length ? `${packages.length} packages` : null;
        if (packageError) row.error = packageError;
        if (checkLatest && component.id === 'python-libraries' && packages.length) {
          const excluded = new Set(['pip','wheel','setuptools','yt-dlp','curl-cffi','yt-dlp-ejs','bgutil-ytdlp-pot-provider']);
          const deps = packages.filter(p=>!excluded.has(canonical(p.name)));
          row.installed=deps.length+' packages';
          const outdated = await Promise.all(deps.map(async dep=>{
            const release=await registryJSON('https://pypi.org/pypi/'+encodeURIComponent(dep.name)+'/json');
            return isNewer(release.info.version,dep.version) ? dep.name : null;
          }));
          row.pending = outdated.filter(Boolean);
          row.latest = row.pending.length ? row.pending.length+' newer releases' : row.installed;
        } else if (checkLatest && component.id !== 'python-libraries') {
          const release = await registryJSON(`https://pypi.org/pypi/${component.registry}/json`);
          row.latest = release.info.version;
          if (component.id === 'curl-cffi' && packages.some(item => canonical(item.name) === 'yt-dlp')) {
            const script = 'import sys,json,importlib.metadata as m;from pip._vendor.packaging.requirements import Requirement;from pip._vendor.packaging.version import Version;requirements=[Requirement(x) for x in m.requires("yt-dlp")];spec=next(r.specifier for r in requirements if r.name.replace("_","-")=="curl-cffi" and r.marker and r.marker.evaluate({"extra":"curl-cffi"}));versions=sorted((Version(x) for x in json.loads(sys.argv[1]) if not Version(x).is_prerelease),reverse=True);print(next(str(v) for v in versions if v in spec))';
            row.latest = await command(environmentPaths(dataDirectory).python, ['-c', script, JSON.stringify(Object.keys(release.releases))], { env: binaries.env, timeout: 15000 });
          }
        }
      }
      row.updateAvailable = row.pending ? !!row.pending.length : isNewer(row.latest,row.installed);
      if (checkLatest && component.id==='yt-dlp') {
        const ejs=packages.find(p=>canonical(p.name)==='yt-dlp-ejs');
        const latest=(await registryJSON('https://pypi.org/pypi/yt-dlp-ejs/json')).info.version;
        row.updateAvailable ||= isNewer(latest,ejs?.version);
        row.description='EJS '+(ejs?.version||'missing')+' · Latest '+latest;
      }
    } catch (error) { row.error = error.message; }
    return row;
  }));
}
async function stagePythonUpdate(dataDirectory, id, options = {}) {
  const component = COMPONENTS.find(item => item.id === id);
  if (id !== 'all' && (!component || component.formula)) throw new Error('Unknown Python component.');
  const current = environmentPaths(dataDirectory);
  const stageDirectory = path.join(current.root, 'environments', randomUUID());
  const pythonDirectory = path.join(stageDirectory, 'python');
  fs.mkdirSync(stageDirectory, { recursive: true });
  const python = path.join(pythonDirectory, 'bin', 'python');
  options.onLog?.('Preparing an isolated runtime. Current downloads remain untouched.\n');
  const basePython = options.find?.('python3') || '/usr/bin/python3';
  await command(basePython, ['-m', 'venv', pythonDirectory], options);
  const packages = await installedPackages(dataDirectory, options);
  let requirements;
  if (id === 'all' || !packages.length) requirements = ['yt-dlp[default,curl-cffi]', 'bgutil-ytdlp-pot-provider'];
  else {
    const changed = new Set(component.packages);
    requirements = packages.filter(item => !['pip', 'setuptools', 'wheel'].includes(canonical(item.name))).map(item => {
      const name = canonical(item.name);
      const spec = name === 'yt-dlp' ? 'yt-dlp[default,curl-cffi]' : name;
      return changed.has(name) || (id === 'python-libraries' && !['yt-dlp', 'yt-dlp-ejs', 'curl-cffi', 'bgutil-ytdlp-pot-provider'].includes(name)) ? spec : `${spec}==${item.version}`;
    });
    for (const name of component.packages) if (!packages.some(item => canonical(item.name) === name)) requirements.push(name);
  }
  options.phase?.('Downloading and installing packages');
  await command(python, ['-m', 'pip', 'install', '--disable-pip-version-check', '--upgrade', ...requirements], options);
  options.phase?.('Validating dependencies');
  await command(python, ['-m', 'pip', 'check'], options);
  const providerVersion = (await command(python, ['-c', 'import importlib.metadata;print(importlib.metadata.version("bgutil-ytdlp-pot-provider"))'], options)).trim();
  const currentVersion = fs.existsSync(path.join(current.providerDirectory, 'server', 'package.json')) ? JSON.parse(fs.readFileSync(path.join(current.providerDirectory, 'server', 'package.json'))).version : '';
  let providerDirectory = current.providerDirectory;
  if (providerVersion !== currentVersion) {
    if (!/^\d+\.\d+\.\d+$/.test(providerVersion)) throw new Error('Unsupported subtitle provider release version.');
    providerDirectory = path.join(stageDirectory, 'pot-provider');
    const git = options.find?.('git');
    const deno = options.find?.('deno');
    if (!git || !deno) throw new Error('Git and Deno are required to update subtitle verification.');
    options.phase?.('Installing subtitle verification');
    await command(git, ['clone', '--depth', '1', '--branch', providerVersion, 'https://github.com/Brainicism/bgutil-ytdlp-pot-provider.git', providerDirectory], options);
    await command(deno, ['install', '--allow-scripts=npm:canvas', '--frozen'], { ...options, cwd: path.join(providerDirectory, 'server') });
  }
  const deno = options.find?.('deno');
  if (!deno) throw new Error('Deno is required to verify the updated subtitle tools.');
  const providerServer = path.join(providerDirectory, 'server');
  options.phase?.('Testing subtitle tools');
  const providerCheck = await command(deno, ['run', '--allow-env', '--allow-net', `--allow-ffi=${path.join(providerServer, 'node_modules')}`, '--allow-read', `--allow-write=${path.join(require('node:os').homedir(), '.cache', 'bgutil-ytdlp-pot-provider')}`, path.join(providerServer, 'src', 'generate_once.ts'), '--version'], options);
  if (providerCheck.trim() !== providerVersion) throw new Error('Subtitle plugin and verification scripts do not match.');
  await command(path.join(pythonDirectory, 'bin', 'yt-dlp'), ['--ignore-config', '--version'], options);
  await command(python, ['-c', 'from yt_dlp.networking import _curlcffi; assert _curlcffi.CurlCFFIRH'], options);
  return { pythonDirectory, providerDirectory };
}
function createUpdater({ dataDirectory, binaries, isBusy, onEvent = () => {}, invalidate = () => {}, stage = stagePythonUpdate, activate = activateEnvironment, list = listComponents, run = command }) {
  let updating = false;
  return {
    get updating() { return updating; },
    list: checkLatest => list(dataDirectory, binaries, checkLatest),
    async update(id) {
      if (updating) throw new Error('An update is already running.');
      if (isBusy()) throw new Error('Updates are available after the current download or preview finishes.');
      if (id !== 'all' && !COMPONENTS.some(item => item.id === id)) throw new Error('Unknown update component.');
      updating = true;
      const total=id==='all'?4:2;
      let step=1, component=id;
      const phase=label=>onEvent({type:'phase',component,step,total,label});
      const options = { env: binaries.env, find: binaries.find, phase, onLog: text => {
        onEvent({type:'log',text});
        const line=text.trim().split('\n').at(-1);
        if (/^(==> |Downloading |Installing |Fetching |Pouring |Upgrading )/.test(line)) phase(line.replace(/^==> /,'').slice(0,75));
      } };
      try {
        onEvent({ type: 'started', id });
        if (id === 'all' || !COMPONENTS.find(item => item.id === id)?.formula) {
          component=id==='all'?'python':id;
          phase('Preparing subtitle and download tools');
          const staged = await stage(dataDirectory, id, options);
          activate(dataDirectory, staged);
          invalidate();
          step++;
          onEvent({ type: 'log', text: 'Python runtime updated and activated successfully.\n' });
        }
        for (const formula of id === 'all' ? ['deno', 'ffmpeg'] : COMPONENTS.find(item => item.id === id)?.formula ? [id] : []) {
          component=formula;
          phase('Updating '+formula+' with Homebrew');
          const brew = binaries.find('brew');
          if (!brew) throw new Error('Homebrew is required to install or update Deno and FFmpeg.');
          const installed = !!binaries.find(formula);
          await run(brew, [installed ? 'upgrade' : 'install', formula], options);
          step++;
        }
        component='verify';
        phase('Checking installed versions');
        const rows=await list(dataDirectory,binaries,true);
        onEvent({type:'done',id});
        return rows;
      } catch (error) { onEvent({ type: 'error', id, text: error.message }); throw error; }
      finally { updating = false; }
    }
  };
}
module.exports = { isNewer, COMPONENTS, command, environmentPaths, activateEnvironment, listComponents, stagePythonUpdate, createUpdater };

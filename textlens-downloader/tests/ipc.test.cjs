const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
test('preview and download use the same authenticated session; switching session invalidates preview', async () => {
  const handlers = {}, calls = [], localRequire = createRequire(path.resolve(__dirname, '../src/main.cjs'));
  const fakeApp = { setPath(){}, setName(name){assert.equal(name,'TextLens');}, whenReady: () => Promise.resolve(), on() {}, getPath: name => `/tmp/textlens-test/${name}` };
  class Window extends EventEmitter {
    constructor() { super(); this.webContents = { setWindowOpenHandler() {}, on() {}, send() {} }; }
    loadFile() { queueMicrotask(() => this.emit('ready-to-show')); return Promise.resolve(); }
    isDestroyed() { return false; } show() {}
  }
  const subprocess = {
    execFile(command, args, options, callback) {
      calls.push({ command, args, options });
      queueMicrotask(() => callback(null, JSON.stringify({ title: 'Test video', thumbnail: 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg', subtitles: { en: [{ name: 'English', ext: 'vtt' }] }, automatic_captions: { fa: [{ name: 'Persian', ext: 'vtt' }] }, formats: [{ height: 720, vcodec: 'avc1', ext: 'mp4' }] }), ''));
      return { kill() {} };
    },
    spawn(command, args, options) { calls.push({ command, args, options }); const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); return child; }
  };
  const fakeFS = { existsSync: () => false, constants: fs.constants, accessSync() {}, readdirSync: () => ['Default', 'Profile 1', 'unrelated'], readFileSync() { throw new Error('No stored preferences'); }, mkdirSync() {}, writeFileSync() {}, renameSync() {}, unlinkSync() {} };
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname, '../src/main.cjs'), 'utf8'), {
    require(name) {
      if (name === './live.cjs') return { ...localRequire(name), serverFor: () => ({on(){}, listen(){}}) };
      if (name === 'electron') return { app: fakeApp, BrowserWindow: Window, ipcMain: { handle: (name, handler) => { handlers[name] = handler; } }, dialog: {}, shell: {} };
      if (name === 'node:child_process') return subprocess;
      if (name === 'node:fs') return fakeFS;
      return localRequire(name);
    }, __dirname: path.resolve(__dirname, '../src'), process, console, setTimeout, clearTimeout, URL
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.throws(()=>handlers['translation:set-model'](null,{provider:'unsafe',model:'bad'}),/available model/);
  assert.equal(handlers['app:info']().model.provider,'codex');
  await handlers['session:set'](null, { browser: 'chrome', profile: 'Profile 1' });
  const preview = await handlers['video:inspect'](null, 'https://youtu.be/abcdefghijk');
  assert.equal(preview.title, 'Test video'); assert.equal(preview.qualities[0], 720); assert.ok(preview.thumbnail); assert.equal(preview.subtitles.length, 2);
  assert.throws(() => handlers['download:start'](null, 'https://youtu.be/abcdefghijk', 720, 'manual:de'), /subtitle is not available/);
  assert.throws(() => handlers['download:start'](null, 'https://youtu.be/abcdefghijk', 1080), /available quality/);
  await handlers['session:set'](null, { browser: 'chrome', profile: 'Default' });
  assert.throws(() => handlers['download:start'](null, 'https://youtu.be/abcdefghijk', 720), /preview/);
  await handlers['video:inspect'](null, 'https://youtu.be/abcdefghijk');
  handlers['download:start'](null, 'https://youtu.be/abcdefghijk', 720, 'automatic:fa');
  const download = calls.at(-1);
  assert.ok(download.args.includes('--write-auto-subs'));
  assert.ok(download.args.includes('--no-write-subs'));
  assert.equal(download.args[download.args.indexOf('--sub-langs') + 1], '^fa$');
  assert.equal(download.args[download.args.indexOf('--convert-subs') + 1], 'srt');
  for (const call of calls) {
    assert.equal(call.args[call.args.indexOf('--cookies-from-browser') + 1], call === calls[0] ? 'chrome:Profile 1' : 'chrome:Default');
    assert.equal(call.args[call.args.indexOf('--js-runtimes') + 1], 'deno:/opt/homebrew/bin/deno');
    assert.match(call.options.env.PATH, /opt\/homebrew\/bin/);
  }
  assert.throws(() => handlers['session:set'](null, { browser: 'none' }), /download to finish/);
});

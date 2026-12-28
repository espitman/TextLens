const path = require('node:path');
const { environmentPaths } = require('./updates.cjs');
function youtubeBackend(fs, dataDirectory, fallback) {
  const directory = path.join(dataDirectory, 'runtime');
  const active = environmentPaths(dataDirectory);
  const executable = active.downloader;
  const server = path.join(active.providerDirectory, 'server');
  const providerReady = fs.existsSync(path.join(directory, '.provider-ready')) && fs.existsSync(executable) && fs.existsSync(path.join(server, 'package.json'));
  return { executable: providerReady ? executable : fallback, providerReady, args: providerReady ? ['--extractor-args', `youtubepot-bgutilscript:server_home=${server}`] : [] };
}
module.exports = { youtubeBackend };

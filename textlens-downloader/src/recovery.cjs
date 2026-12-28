const path = require('node:path');
const { videoURL } = require('./video.cjs');
function validateTask(task) {
  if (!task || !Number.isInteger(task.height) || task.height <= 0 || task.height > 16384 || !['video', 'subtitles', 'audio'].includes(task.mode) || !path.isAbsolute(task.directory || '')) throw new Error('Saved download settings are invalid.');
  const url = videoURL(task.url);
  if (task.track && (!['manual','automatic'].includes(task.track.source) || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(task.track.language) || task.track.id !== `${task.track.source}:${task.track.language}`)) throw new Error('Saved subtitle selection is invalid.');
  if (task.mode === 'subtitles' && !task.track) throw new Error('Saved subtitle language is missing.');
  if (task.formatSelector && !/^[\w.-]+(?:\+[\w.-]+)*$/.test(task.formatSelector)) throw new Error('Saved video format is invalid.');
  return {...task,url,progress:Number.isFinite(task.progress)?Math.max(0,Math.min(99,task.progress)):0,elapsedSeconds:Number.isFinite(task.elapsedSeconds)?Math.max(0,task.elapsedSeconds):0};
}
function createTaskStore(directory, fs = require('node:fs')) {
  const file=path.join(directory,'unfinished-download.json');
  return {
    load() {try{return validateTask(JSON.parse(fs.readFileSync(file,'utf8')));}catch{return null;}},
    save(task) {const value=validateTask(task);fs.mkdirSync(directory,{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(value),{mode:0o600});fs.renameSync(file+'.tmp',file);return value;},
    clear() {try{fs.unlinkSync(file);}catch(error){if(error.code!=='ENOENT')throw error;}}
  };
}
module.exports={createTaskStore,validateTask};

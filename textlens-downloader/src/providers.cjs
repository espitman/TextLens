const fs = require('node:fs');
const path = require('node:path');
const {promisify,stripVTControlCharacters} = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const names = {codex:'Codex CLI',agy:'agy',opencode:'OpenCode'};
function parseModels(provider,output) {
  const values = stripVTControlCharacters(output).split(/\r?\n/).map(line=>line.trim().split('\t')[0]);
  return [...new Set(values.filter(id=>/^[\w][\w.:/#-]{0,180}$/.test(id) &&
    (provider==='opencode' ? id.includes('/') : !id.includes('/'))))];
}
async function discover(find,env,home) {
  return Promise.all(Object.entries(names).map(async ([provider,name])=>{
    const file=find(provider);
    const row={provider,name,models:[]};
    if (!file) return {...row,error:'Not installed'};
    const run=async args=>(await exec(file,args,{env,timeout:20000,cwd:home,maxBuffer:2097152})).stdout;
    try {
      if (provider==='codex') {
        await run(['login','status']);
        try {
          const cache=JSON.parse(fs.readFileSync(path.join(env.CODEX_HOME||path.join(home,'.codex'),'models_cache.json'),'utf8'));
          row.models=cache.models.filter(m=>m.visibility==='list').map(m=>m.slug);
        } catch {}
        if (!row.models.length) row.models=['gpt-6.1-sol'];
      } else row.models=parseModels(provider,await run(['models']));
      if (!row.models.length) row.error='No models';
    } catch {row.error='Check login or connection';}
    return row;
  }));
}
function parseReply(provider,stdout) {
  let text=stdout;
  if (provider==='opencode') {
    text=stdout.split('\n').flatMap(line=>{
      try {const event=JSON.parse(line);return event.type==='text'?[event.part.text]:[];} catch {return [];}
    }).join('');
  }
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
}
async function runAlternative({provider,executable,model,prompt,env,directory,onChild}) {
  fs.mkdirSync(directory,{recursive:true});
  const input='Return only JSON matching {"segments":[{"id":"0","text":"..."}],"glossary":[{"source":"...","persian":"..."}]}. Use the exact target IDs. No Markdown.\n'+prompt;
  const agy=provider==='agy';
  const args=agy ? ['--disable-slash-commands','--sandbox','--model',model,'--output-format','text','--print-timeout','220s','--print='+input]
    : ['run','--model',model,'--format','json','--archived'];
  const options={cwd:directory,env:agy?env:{...env,OPENCODE_CONFIG_CONTENT:'{"permission":{"*":"deny"}}'},timeout:240000,maxBuffer:4194304};
  const task=exec(executable,args,options);
  const child=task.child;
  child.directKill=true;
  child.stdin.on('error',()=>{});
  child.stdin.end(agy?'':input);
  onChild(child);
  try {return {response:parseReply(provider,(await task).stdout)};}
  catch {throw Error(names[provider]+' could not return a valid translation. Check the selected model, login and quota.');}
  finally {onChild(null);}
}
module.exports={discover,parseModels,parseReply,runAlternative,names};

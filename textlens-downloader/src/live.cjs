const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {promisify} = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const {subtitleTracks,subtitleArgs,verifySubtitle} = require('./subtitles.cjs');
const {Translator,parseSRT,normalizeOverlaps} = require('./translation.cjs');

const ORIGIN = 'chrome-extension://admjkmfedhhlchkjenmakggeckbdklnf';
const HOST = '127.0.0.1';
const PORT = 41786;

function chooseTrack(info) {
  function rank({language,source}) {
    const original = language.endsWith('-orig') || (info.language && language === info.language);
    const english = /^en($|-)/i.test(language);
    if (source === 'manual') return original ? 0 : english ? 1 : 2;
    return original ? 3 : english ? 4 : 5;
  }
  return subtitleTracks(info).sort((a,b)=>rank(a)-rank(b))[0];
}

async function extract({id,dir,backend,args,env,signal}) {
  const url = 'https://www.youtube.com/watch?v=' + id;
  const run = async flags => {
    try {
      return await exec(backend.executable,[...args,...backend.args,'--skip-download',...flags,'--',url],
        {env,signal,timeout:180000,maxBuffer:32*1024*1024});
    } catch (error) {
      if (/sign in|cookies|keychain/i.test(error.stderr)) throw Error('Check YouTube sign-in in TextLens settings.');
      throw Error('Could not fetch captions. Check YouTube access and retry.');
    }
  };
  const {stdout,stderr} = await run(['--write-subs','--write-auto-subs','--simulate','--dump-single-json']);
  const track = chooseTrack(JSON.parse(stdout));
  if (!track) throw Error(/PO Token/i.test(stderr) ? 'YouTube could not verify captions.' : 'YouTube returned no captions for this session.');
  const base = path.join(dir,'source');
  await run([...subtitleArgs(track),'--force-overwrites','-o',base+'.%(ext)s']);
  const file = base+'.'+track.language+'.srt';
  verifySubtitle(fs,null,track,file);
  return file;
}

function readCues(file) {
  if (fs.statSync(file).size > 10 * 1024 * 1024) throw Error('Subtitle too large');
  return normalizeOverlaps(parseSRT(fs.readFileSync(file,'utf8')))
    .map(({start,end,text})=>({start:start/1000,end:end/1000,text}));
}

function createLive({root,library,settings,notify=()=>{},extractSource=extract,runner}) {
  let current;
  function savedFile(id) {
    const original = path.join(root,id,id+'.fa.srt');
    if (!library) return original;
    const target = path.join(library,id+'.fa.srt');
    if (!fs.existsSync(target) && fs.existsSync(original)) {
      fs.mkdirSync(library,{recursive:true});
      fs.copyFileSync(original,target,fs.constants.COPYFILE_EXCL);
    }
    return target;
  }
  async function start(job) {
    const {id,dir,controller} = job;
    try {
      fs.mkdirSync(dir,{recursive:true});
      const output = savedFile(id);
      if (fs.existsSync(output)) {
        job.cues = readCues(output);
      } else {
        const config = settings();
        const source = await extractSource({...config,id,dir,signal:controller.signal});
        if (controller.signal.aborted) return;
        job.state='translating';
        job.manager = new Translator({dataDirectory:dir,executable:config.executable,env:config.env,runner});
        await job.manager.translate({source,output:path.join(dir,id+'.fa.srt'),model:config.model,provider:config.provider,live:job});
        savedFile(id);
      }
      job.state='done';
      job.percent=100;
    } catch (error) {
      job.state='error';
      job.error=/^(Check YouTube|YouTube |Could not fetch|Sign in with|Codex usage|Install |Wait for )/.test(error.message)
        ? error.message : 'Translation interrupted. Check translation settings and retry.';
    } finally { notify(job); }
  }
  function request(action,id,position,cursor) {
    // A page refresh can only read a finished file or reattach to an active job.
    if (action==='status' && (current?.id!==id || (current.state==='done' && !cursor))) {
      try {
        const file=savedFile(id);
        if (!fs.existsSync(file)) return {state:'missing'};
        const cues=readCues(file);
        return {state:'done',percent:100,cues:cues.slice(cursor),cursor:cues.length};
      } catch { return {state:'error',error:'Check the saved Persian subtitle file.'}; }
    }
    if (action==='start' && (current?.id!==id || current.state==='error')) {
      if (busy()) return {state:'error',error:'Another video is translating. Wait for it to finish.'};
      current = {id,dir:path.join(root,id),state:'extracting',position,controller:new AbortController(),
        cues:[],percent:0,publish(cues,count,total) {
          this.cues.push(...cues);
          this.percent=Math.floor(99*count/total);
          notify(this);
        }};
      notify(current);
      void start(current);
    }
    if (current?.id!==id) return {state:'error',error:'Click to resume translation.'};
    current.position=position;
    const {state,error,percent,cues}=current;
    return {state,error,percent,cues:cues.slice(cursor),cursor:cues.length};
  }
  function busy(){return ['extracting','translating'].includes(current?.state);}
  function stop(){current?.controller.abort();current?.manager?.cancel();}
  return {request,busy,stop};
}

function serverFor(live) {
  return http.createServer((req,res)=>{
    const match=/^\/(start|status)\/([\w-]{11})\/(\d{1,8})\/(\d{1,7})$/.exec(req.url);
    if (!match || req.method!=='POST' || req.headers.host!==HOST+':'+req.socket.localPort ||
        req.headers.origin!==ORIGIN || req.headers['x-textlens']!=='1') {
      res.writeHead(403).end(); return;
    }
    const [,action,id,position,cursor]=match;
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});
    res.end(JSON.stringify(live.request(action,id,Number(position),Number(cursor))));
  });
}
module.exports={createLive,serverFor,chooseTrack,PORT,HOST,ORIGIN};

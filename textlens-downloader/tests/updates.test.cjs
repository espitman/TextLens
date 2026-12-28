const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {createUpdater,environmentPaths,activateEnvironment}=require('../src/updates.cjs');
const basics={dataDirectory:'/tmp/not-used',binaries:{env:{},find:name=>'/bin/'+name},isBusy:()=>false,list:async()=>[]};
test('blocks updates during a download and rejects unrecognized package IDs',async()=>{
 let called=false;const updater=createUpdater({...basics,isBusy:()=>true,stage:async()=>{called=true;}});
 await assert.rejects(updater.update('all'),/current download/);assert.equal(called,false);assert.equal(updater.updating,false);
 await assert.rejects(createUpdater(basics).update('malicious;cmd'),/Unknown update/);
});
test('failed staging never replaces the working runtime',async()=>{
 let activated=false;const events=[];const updater=createUpdater({...basics,stage:async()=>{throw new Error('Network failure');},activate:()=>{activated=true;},onEvent:event=>events.push(event)});
 await assert.rejects(updater.update('yt-dlp'),/Network failure/);assert.equal(activated,false);assert.equal(updater.updating,false);assert.equal(events.at(-1).type,'error');
});
test('serializes updates and activates only a successfully validated stage',async()=>{
 let release;const gate=new Promise(resolve=>{release=resolve;});let activated=false,invalidated=false;
 const updater=createUpdater({...basics,stage:async()=>{await gate;return {pythonDirectory:'new'};},activate:(_,stage)=>{assert.equal(stage.pythonDirectory,'new');activated=true;},invalidate:()=>{invalidated=true;}});
 const pending=updater.update('curl-cffi');assert.equal(updater.updating,true);
 await assert.rejects(updater.update('yt-dlp'),/already running/);assert.equal(activated,false);
 release();await pending;assert.equal(activated,true);assert.equal(invalidated,true);assert.equal(updater.updating,false);
});
test('Update all includes Python packages, Deno and FFmpeg',async()=>{
 const actions=[];const updater=createUpdater({...basics,stage:async(_,id)=>{actions.push(id);return {};},activate:()=>{},run:async(file,args)=>{actions.push(args.join(' '));return '';}});
 await updater.update('all');assert.deepEqual(actions,['all','upgrade deno','upgrade ffmpeg']);
});
test('switches the active pointer without touching an existing download environment',()=>{
 const data=fs.mkdtempSync(path.join(os.tmpdir(),'textlens-updates-'));
 try {
 const original=environmentPaths(data);fs.mkdirSync(path.join(original.pythonDirectory,'bin'),{recursive:true});fs.writeFileSync(path.join(original.pythonDirectory,'bin','yt-dlp'),'old');
 const next={pythonDirectory:path.join(original.root,'environments','new','python'),providerDirectory:path.join(original.root,'pot-provider')};
 fs.mkdirSync(path.join(next.pythonDirectory,'bin'),{recursive:true});fs.writeFileSync(path.join(next.pythonDirectory,'bin','yt-dlp'),'new');fs.mkdirSync(path.join(next.providerDirectory,'server'),{recursive:true});fs.writeFileSync(path.join(next.providerDirectory,'server','package.json'),'{}');
 activateEnvironment(data,next);assert.equal(environmentPaths(data).pythonDirectory,next.pythonDirectory);
 assert.equal(fs.readFileSync(path.join(original.pythonDirectory,'bin','yt-dlp'),'utf8'),'old');
 assert.throws(()=>activateEnvironment(data,{...next,pythonDirectory:'/outside'}),/incomplete/);assert.equal(environmentPaths(data).pythonDirectory,next.pythonDirectory);
 } finally {fs.rmSync(data,{recursive:true,force:true});}
});
test('reports ordered stages and verifies installed versions before reporting success',async()=>{
 const events=[];
 const updater=createUpdater({...basics,stage:async()=>({}),activate(){},run:async()=>'',list:async(_,__,latest)=>{assert.equal(latest,true);return [];},onEvent:e=>events.push(e)});
 await updater.update('all');
 assert.deepEqual(events.filter(e=>e.type==='phase').map(e=>[e.component,e.step,e.total]),[['python',1,4],['deno',2,4],['ffmpeg',3,4],['verify',4,4]]);
 assert.equal(events.at(-1).type,'done');
});
test('numeric version check does not offer older versions',()=>{
 const {isNewer}=require('../src/updates.cjs');
 assert.equal(isNewer('2.9.9','2.9.10'),false);
 assert.equal(isNewer('2026.12.12','2026.12.6'),true);
 assert.equal(isNewer('9.1','9.1'),false);
});

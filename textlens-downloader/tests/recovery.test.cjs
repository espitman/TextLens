const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {createTaskStore,validateTask}=require('../src/recovery.cjs');
const task={url:'https://youtu.be/abcdefghijk',height:1080,mode:'video',directory:'/downloads',title:'Video',progress:43,elapsedSeconds:90,track:{id:'automatic:en-orig',source:'automatic',language:'en-orig'},formatSelector:'137+140'};
test('persists an unfinished download across application launches and clears it after success',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'textlens-recovery-'));
 try{createTaskStore(root).save(task);const next=createTaskStore(root).load();assert.equal(next.url,'https://www.youtube.com/watch?v=abcdefghijk');assert.equal(next.progress,43);assert.equal(next.elapsedSeconds,90);assert.equal(next.formatSelector,'137+140');assert.equal(next.directory,'/downloads');createTaskStore(root).clear();assert.equal(createTaskStore(root).load(),null);}finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('rejects malformed restored selections and unsafe format expressions',()=>{
 assert.throws(()=>validateTask({...task,formatSelector:'best/anything'}),/format/);
 assert.throws(()=>validateTask({...task,track:{id:'automatic:en.*',source:'automatic',language:'en.*'}}),/subtitle/);
 assert.throws(()=>validateTask({...task,directory:'relative/path'}),/invalid/);
 assert.throws(()=>validateTask({...task,url:'https://evil.example/video'}),/YouTube/);
});

const {test}=require('node:test');const assert=require('node:assert/strict');
const {assessCompletion}=require('../src/completion.cjs');
const valid={fs:{statSync:()=>({isFile:()=>true,size:1000}),existsSync:()=>false,readFileSync:()=> '1\n00:00:01,000 --> 00:00:02,000\nHello'},probe:async()=>({streams:[{codec_type:'video'},{codec_type:'audio'}],format:{duration:'120'}}),mode:'video',videoPath:'/out/video.mp4',expectedDuration:120,code:0,cancelled:false};
test('verified complete output succeeds despite a nonzero process status and diagnostic warnings',async()=>{
 const result=await assessCompletion({...valid,code:1,errors:'WARNING: old yt-dlp version\nWARNING: browser compatibility unavailable'});assert.equal(result.type,'done');assert.equal(result.videoPath,'/out/video.mp4');assert.ok(result.warning);
});
test('zero exit code cannot claim success for missing, empty, partial or invalid output',async()=>{
 assert.equal((await assessCompletion({...valid,videoPath:undefined})).type,'error');
 assert.equal((await assessCompletion({...valid,fs:{...valid.fs,statSync:()=>({isFile:()=>true,size:0})}})).type,'error');
 assert.equal((await assessCompletion({...valid,fs:{...valid.fs,existsSync:()=>true}})).type,'error');
 assert.equal((await assessCompletion({...valid,probe:async()=>({streams:[],format:{duration:120}})})).type,'error');
 assert.equal((await assessCompletion({...valid,probe:async()=>({streams:[{codec_type:'video'}],format:{duration:60}})})).type,'error');
});
test('completed video and requested SRT must both validate before success',async()=>{
 const track={language:'en',source:'manual'};const result=await assessCompletion({...valid,track});assert.equal(result.type,'done');assert.equal(result.subtitlePath,'/out/video.en.srt');
 assert.equal((await assessCompletion({...valid,track,fs:{...valid.fs,readFileSync:()=>''}})).type,'error');
});
test('subtitle-only success validates SRT without probing a video',async()=>{
 const result=await assessCompletion({...valid,mode:'subtitles',videoPath:undefined,explicitSubtitlePath:'/out/video.en.srt',track:{language:'en'},probe:async()=>{throw new Error('Must not probe');}});assert.equal(result.type,'done');assert.equal(result.videoPath,undefined);
});
test('cancellation and proven transfer loss remain distinct from successful completion',async()=>{
 assert.equal((await assessCompletion({...valid,cancelled:true})).type,'cancelled');
 assert.equal((await assessCompletion({...valid,code:1,errors:'ERROR: [Errno 28] No space left on device'})).type,'error');
 assert.equal((await assessCompletion({...valid,code:1,errors:'WARNING: Skipping fragment 240'})).type,'error');
});
test('audio-only completion requires a real audio stream and full duration',async()=>{
 const audio={...valid,mode:'audio',videoPath:'/out/audio.mp3',probe:async()=>({streams:[{codec_type:'audio'}],format:{duration:120}})};
 const result=await assessCompletion(audio);assert.equal(result.type,'done');assert.equal(result.audioPath,'/out/audio.mp3');assert.equal(result.videoPath,undefined);
 assert.equal((await assessCompletion({...audio,probe:async()=>({streams:[{codec_type:'video'}],format:{duration:120}})})).type,'error');
 assert.equal((await assessCompletion({...audio,probe:async()=>({streams:[{codec_type:'audio'}],format:{duration:20}})})).type,'error');
 assert.equal((await assessCompletion({...audio,videoPath:undefined})).type,'error');
});

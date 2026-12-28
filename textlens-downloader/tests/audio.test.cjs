const {test}=require('node:test');const assert=require('node:assert/strict');
const {downloadModeArgs}=require('../src/subtitles.cjs');
const {validateTask}=require('../src/recovery.cjs');
test('audio-only downloads extract MP3 and can resume without subtitles',()=>{
 assert.deepEqual(downloadModeArgs('audio',null),['--extract-audio','--audio-format','mp3','--audio-quality','0']);
 const saved=validateTask({url:'https://youtu.be/jzFrnFP--RA',height:1080,mode:'audio',track:null,directory:'/out',formatSelector:'251'});
 assert.equal(saved.mode,'audio');assert.equal(saved.formatSelector,'251');
});

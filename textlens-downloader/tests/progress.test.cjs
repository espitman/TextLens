const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createProgress } = require('../src/progress.cjs');
test('HLS estimates and fragment changes never move overall progress backward', () => {
  const progress = createProgress(); progress.plan(null);
  const values = [
    { downloaded: 100, estimated: 1000 }, { downloaded: 200, estimated: 4000 },
    { fragment: 1, fragments: 10 }, { fragment: 2, fragments: 12 },
    { fragment: 1, fragments: 15 }, { fragment: 9, fragments: 10 }, { status: 'finished' }
  ].map(data => progress.update(data));
  assert.deepEqual(values, [...values].sort((a,b) => a-b));
  assert.equal(values.at(-1), 95); assert.equal(progress.finishing(), 97);
});
test('audio starts without resetting the completed video stream', () => {
  const progress = createProgress(); progress.plan([{format_id:'video'}, {format_id:'audio'}]);
  assert.equal(progress.update({format:'video',status:'finished'}), 47.5);
  assert.equal(progress.update({format:'audio',downloaded:0,total:100}), 47.5);
  assert.equal(progress.update({format:'audio',downloaded:50,total:100}), 71.25);
  assert.equal(progress.update({format:'audio',status:'finished'}), 95);
  assert.equal(progress.update({format:'audio',downloaded:1,total:100}), 95);
});
test('subtitle downloads, unknown sizes and retries cannot jump to completion', () => {
  const progress = createProgress(); assert.equal(progress.update({status:'finished'}), 0);
  progress.plan(null); assert.equal(progress.update({downloaded:1}), 0);
  assert.ok(progress.update({downloaded:200,total:100}) < 95);
  assert.ok(progress.finishing() < 100);
  assert.equal(createProgress().plan(null), 0);
});
test('aggregates downloaded bytes and ETA across video and audio without resetting elapsed time', () => {
  let clock=0;const progress=createProgress(()=>clock);
  progress.plan([{format_id:'video',filesize:1000},{format_id:'audio',filesize:200}]);
  clock=10000;progress.update({format:'video',downloaded:500,total:1000,speed:100});
  assert.deepEqual(progress.metrics(),{downloadedBytes:500,totalBytes:1200,estimatedTotal:false,speedBytesPerSecond:100,elapsedSeconds:10,etaSeconds:7});
  progress.update({format:'video',status:'finished',downloaded:1000,total:1000});
  clock=20000;progress.update({format:'audio',downloaded:100,total:200,speed:50});
  assert.equal(progress.metrics().downloadedBytes,1100);assert.equal(progress.metrics().elapsedSeconds,20);assert.equal(progress.metrics().etaSeconds,2);
  progress.update({format:'audio',downloaded:50,total:200,speed:25});assert.equal(progress.metrics().downloadedBytes,1100);
});
test('distinguishes estimated totals from unknown totals and never invents a speed or ETA', () => {
  const progress=createProgress(()=>0);progress.plan(null);progress.update({downloaded:100,estimated:1000,speed:100});
  assert.equal(progress.metrics().estimatedTotal,true);assert.equal(progress.metrics().totalBytes,1000);
  progress.update({downloaded:200,total:900,speed:null});assert.equal(progress.metrics().estimatedTotal,false);assert.equal(progress.metrics().speedBytesPerSecond,null);assert.equal(progress.metrics().etaSeconds,null);
  const unknown=createProgress(()=>0);unknown.plan([{format_id:'a'},{format_id:'b'}]);unknown.update({format:'a',downloaded:100,total:1000,speed:100});assert.equal(unknown.metrics().totalBytes,null);assert.equal(unknown.metrics().etaSeconds,null);
});
test('restored downloads preserve their previous elapsed time and monotonic progress',()=>{
 const progress=createProgress(()=>1000,{percent:60,elapsedSeconds:120});progress.plan(null);assert.equal(progress.update({downloaded:1,total:100}),60);assert.equal(progress.metrics().elapsedSeconds,120);
});

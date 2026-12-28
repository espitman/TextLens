const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
function setup() {
  const elements = new Map(); let onEvent; let created = 0; const installs=[]; const resumes=[];
  function element(id) {
    if (!elements.has(id)) elements.set(id, {value:'',textContent:'',checked:false,options:[],lastChild:{},classList:{toggle(){}},events:{},addEventListener(name, fn){this.events[name]=fn;},replaceChildren(...children){this.options=children;},append(...children){this.options.push(...children);},showModal(){this.open=true;},close(){this.open=false;},focus(){this.focused=true;},removeAttribute(){},setAttribute(name,value){this[name]=value;}});
    return elements.get(id);
  }
  vm.runInNewContext(fs.readFileSync(path.resolve(__dirname,'../src/renderer.js'),'utf8'), {
    document:{getElementById:element,createElement:()=>element('created-'+(++created))},
    window:{downloader:{info:async()=>({session:{browser:'chrome',profile:''},profiles:[],runtimeReady:true,directory:'/tmp',ready:true}),clearPreview:async()=>{},resumeTask:async()=>{resumes.push(true);return {url:'https://youtu.be/abcdefghijk',directory:'/tmp',mode:'video',progress:45,elapsedSeconds:120};},inspect:async()=>({title:'Video',channel:'Channel',duration:19,thumbnail:'',qualities:[144],subtitles:[{id:'manual:en',name:'English',language:'en',source:'manual'}]}),listUpdates:async()=>[{id:'curl-cffi',name:'Browser compatibility',description:'curl-cffi',installed:'0.15.0',latest:'0.15.0'}],installUpdate:async id=>{installs.push(id);return [];},onLive(){},onTranslation(){},onUpdate(){},onEvent:fn=>{onEvent=fn;}}},
    Option:function(text,value){this.textContent=text;this.value=value;},clearTimeout,setTimeout,clearInterval,setInterval,URL,console
  });
  return {element,event:data=>onEvent(data),installs,resumes};
}
test('displayed progress only increases, including merge, errors and cancellation', () => {
  const {element,event}=setup();
  event({type:'log',text:'',percent:60}); event({type:'log',text:'',percent:20});
  assert.equal(element('progress').value,60);
  event({type:'log',text:'[Merger] merging'}); assert.equal(element('progress').value,60);
  event({type:'error',text:'network failed'}); assert.equal(element('progress').value,60);
  event({type:'cancelled'}); assert.equal(element('progress').value,60);
});
test('success opens a modal and preserves the form until Done is confirmed', () => {
  const {element,event}=setup();
  element('url').value='https://youtu.be/abcdefghijk'; element('subtitle-only').checked=true;
  event({type:'done',mode:'subtitles',subtitlePath:'/tmp/video.en.srt'});
  assert.equal(element('progress').value,100); assert.equal(element('complete-dialog').open,true);
  assert.equal(element('url').value,'https://youtu.be/abcdefghijk');
  assert.match(element('complete-description').textContent,/subtitles/);
  element('complete-confirm').onclick();
  assert.equal(element('complete-dialog').open,false); assert.equal(element('url').value,'');
  assert.equal(element('subtitle-only').checked,false); assert.equal(element('progress').value,0);
  assert.equal(element('start').disabled,true); assert.equal(element('url').focused,true);
});

test('a loaded preview enables video download and subtitle-only mode requires a language', async () => {
  const {element}=setup();
  element('url').value='https://youtu.be/abcdefghijk';
  await element('inspect').onclick();
  assert.equal(element('start').disabled,false);
  element('subtitle-only').checked=true; element('subtitle-only').onchange();
  assert.equal(element('start').disabled,true);
  element('subtitle').value='manual:en'; element('subtitle').onchange();
  assert.equal(element('start').disabled,false);
  assert.equal(element('quality').disabled,true);
});

test('Settings Updates tab renders versions and Update all invokes the updater', async () => {
 const {element,installs}=setup();
 element('tab-updates').onclick();await new Promise(resolve=>setImmediate(resolve));
 assert.equal(element('panel-general').hidden,true);assert.equal(element('panel-updates').hidden,false);
 assert.equal(element('tab-updates')['aria-selected'],'true');
 assert.equal(element('updates-list').options.length,1);
 const row=element('updates-list').options[0];assert.match(row.options[0].options[2].textContent,/0.15.0/);
 await element('updates-all').onclick();assert.deepEqual(installs,['all']);assert.match(element('updates-status').textContent,/complete/);
});
test('renders speed, bytes, estimated totals and both durations under progress', () => {
 const {element,event}=setup();event({type:'log',text:'',percent:40,metrics:{downloadedBytes:125000000,totalBytes:500000000,estimatedTotal:true,speedBytesPerSecond:2500000,elapsedSeconds:125,etaSeconds:150}});
 assert.equal(element('download-stats').hidden,false);assert.equal(element('stat-speed').textContent,'2.5 MB/s');assert.equal(element('stat-downloaded').textContent,'125.0 MB');assert.equal(element('stat-total').textContent,'500.0 MB');assert.equal(element('stat-total-label').textContent,'Total · est.');assert.equal(element('stat-elapsed').textContent,'2:05');assert.equal(element('stat-remaining').textContent,'2:30');
 event({type:'log',text:'',percent:45,metrics:{downloadedBytes:126000000,totalBytes:null,estimatedTotal:true,speedBytesPerSecond:null,elapsedSeconds:126,etaSeconds:null}});assert.equal(element('stat-total').textContent,'—');assert.equal(element('stat-speed').textContent,'—');assert.equal(element('stat-remaining').textContent,'—');
});

test('resume requires confirmation; Not now starts nothing and Resume restores the saved task',async()=>{
 const {element,resumes,event}=setup();element('recovery-dialog').showModal();element('recovery-later').onclick();assert.equal(resumes.length,0);assert.equal(element('recovery-dialog').open,false);
 await element('recovery-resume').onclick();assert.equal(resumes.length,1);assert.equal(element('url').value,'https://youtu.be/abcdefghijk');assert.equal(element('url').disabled,true);assert.equal(element('progress').value,45);
 event({type:'cancelled'});
});

test('renderer controls exist in the shipped page',()=>{
  const html=fs.readFileSync(path.resolve(__dirname,'../src/index.html'),'utf8');
  const js=fs.readFileSync(path.resolve(__dirname,'../src/renderer.js'),'utf8');
  for(const [,id] of js.matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes('id="'+id+'"'),id);
});

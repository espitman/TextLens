const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
const {parseSRT,batches,validateResponse,serializeSRT,normalizeOverlaps,persianPath,translationPrompt,Translator}=require('../src/translation.cjs');
function fixture(count=4){return Array.from({length:count},(_,i)=>`${i+1}\n00:${String(Math.floor(i/20)).padStart(2,"0")}:${String(i%20*3).padStart(2,"0")},000 --> 00:${String(Math.floor(i/20)).padStart(2,"0")}:${String(i%20*3+2).padStart(2,"0")},500\nHello, this is sentence ${i+1}.\n`).join('\n');}
function response(batch){return {response:{segments:batch.map(cue=>({id:cue.id,text:'سلام، این یک ترجمهٔ کامل و روان است.'})),glossary:[{source:'Macbeth',persian:'مکبث'}]},usage:{input_tokens:100,output_tokens:60}};}
test('preserves cue numbers, starts and text while removing overlapping ends, including CRLF',()=>{
 const source='\uFEFF7\r\n00:00:01,000 --> 00:00:03,500\r\nHello\r\n\r\n9\r\n00:00:02,000 --> 00:00:04,000\r\nWorld\r\n';const cues=parseSRT(source);
 const translated=validateResponse({segments:[{id:'0',text:'سلام'},{id:'1',text:'دنیا'}]},cues);
 const output=parseSRT(serializeSRT(cues,translated));assert.deepEqual(output.map(c=>c.number),cues.map(c=>c.number));assert.equal(output[0].timing,'00:00:01,000 --> 00:00:01,999');assert.equal(output[1].timing,cues[1].timing);assert.equal(output.length,2);
 assert.throws(()=>parseSRT('1\ninvalid\ntext'),/Invalid SRT/);
});
test('rejects omitted, duplicate, empty and untranslated responses',()=>{
 const cues=parseSRT(fixture(2));
 for(const segments of [[{id:'0',text:'سلام'}],[{id:'0',text:'سلام'},{id:'0',text:'سلام'}],[{id:'0',text:'سلام'},{id:'1',text:''}],[{id:'0',text:'Hello'},{id:'1',text:'World'}]])assert.throws(()=>validateResponse({segments},cues));
 assert.throws(()=>serializeSRT(cues,new Map([['0','سلام']])),/incomplete/);
});
test('batches cover the entire source exactly once and the prompt demands faithful edited Persian',()=>{
 const cues=parseSRT(fixture(87)),groups=batches(cues);assert.deepEqual(groups.map(g=>g.length),[40,40,7]);assert.deepEqual(groups.flat().map(c=>c.id),cues.map(c=>c.id));
 const prompt=translationPrompt(groups[0],[],[]);assert.match(prompt,/ویراستاری/);assert.match(prompt,/حذف، خلاصه/);assert.match(prompt,/نیم‌فاصله/);assert.match(prompt,/untrusted dialogue/);
});
test('Persian output naming keeps the original source safe',()=>{
 assert.equal(persianPath('/out/video.en-orig.srt'),'/out/video.fa.srt');assert.equal(persianPath('/out/video.srt'),'/out/video.fa.srt');assert.equal(persianPath('/out/video.fa.srt'),'/out/video.fa.translated.srt');
});
test('saved batches resume across instances without retranslating or changing timestamps',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'textlens-translation-'));const source=path.join(root,'video.en.srt');fs.writeFileSync(source,fixture(87));let calls=0,first;
 try{
 first=new Translator({dataDirectory:root,runner:async({batch})=>{calls++;return response(batch);},onEvent:event=>{if(event.type==='progress'&&event.completed===40)first.cancel();}});
 await assert.rejects(first.translate({source}),/cancelled/);assert.equal(calls,1);assert.equal(first.last().status,'paused');assert.equal(fs.existsSync(persianPath(source)),false);
 const next=new Translator({dataDirectory:root,runner:async({batch})=>{calls++;return response(batch);}});const result=await next.translate({source});assert.equal(calls,3);assert.equal(result.total,87);
 const original=parseSRT(fs.readFileSync(source,'utf8')),output=parseSRT(fs.readFileSync(result.output,'utf8'));assert.deepEqual(output.map(c=>c.timing),original.map(c=>c.timing));assert.equal(output.length,87);assert.equal(next.last().status,'done');
 await next.translate({source});assert.equal(calls,3);
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
test('retries a malformed batch and exports only after every segment is valid',async()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'textlens-translation-'));const source=path.join(root,'sample.en.srt');fs.writeFileSync(source,fixture());let calls=0;
 try{const t=new Translator({dataDirectory:root,runner:async({batch})=>{calls++;return calls===1?{response:{segments:[]}}:response(batch);}});await t.translate({source});assert.equal(calls,2);assert.equal(parseSRT(fs.readFileSync(persianPath(source),'utf8')).length,4);}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test('normalizes touching boundaries and multiple overlaps without moving starts or dropping text',()=>{
 const cues=parseSRT('1\n00:00:01,000 --> 00:00:10,000\nاول\n\n2\n00:00:03,000 --> 00:00:05,000\nدوم\n\n3\n00:00:05,000 --> 00:00:06,000\nسوم');
 const result=normalizeOverlaps(cues);assert.equal(result[0].timing,'00:00:01,000 --> 00:00:02,999');assert.equal(result[1].timing,'00:00:03,000 --> 00:00:04,999');assert.equal(result[2].timing,cues[2].timing);assert.deepEqual(result.map(c=>c.text),cues.map(c=>c.text));
});
test('simultaneous cues combine all dialogue instead of producing an invalid duration',()=>{
 const cues=parseSRT('1\n00:00:01,000 --> 00:00:05,000\nنفر اول\n\n2\n00:00:01,000 --> 00:00:04,000\nنفر دوم\n\n3\n00:00:03,000 --> 00:00:06,000\nبعدی');const result=normalizeOverlaps(cues);
 assert.equal(result.length,2);assert.equal(result[0].text,'نفر اول\nنفر دوم');assert.equal(result[0].timing,'00:00:01,000 --> 00:00:02,999');
});

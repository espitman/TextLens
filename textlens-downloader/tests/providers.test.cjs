const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseReply,parseModels,discover}=require('../src/providers.cjs');
test('CLI model discovery excludes headers, duplicates and malformed IDs',async()=>{
  assert.deepEqual(parseModels('agy','Fetching available models...\nmodel-1\tModel 1\nmodel-1\tModel 1'),['model-1']);
  assert.deepEqual(parseModels('opencode','example/test\n--untrusted\nbad model'),['example/test']);
  assert.ok((await discover(()=>null,{},'/')).every(row=>row.error && !row.models.length));
});
test('parse only final text from OpenCode and accept fenced agy JSON',()=>{
  const text='{"segments":[]}';
  assert.deepEqual(parseReply('opencode',JSON.stringify({type:'text',part:{text}})),{segments:[]});
  assert.deepEqual(parseReply('agy','```json\n'+text+'\n```'),{segments:[]});
  assert.throws(()=>parseReply('opencode','{"type":"error"}'));
});

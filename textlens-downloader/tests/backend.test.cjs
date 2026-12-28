const {test}=require('node:test');const assert=require('node:assert/strict');
const {youtubeBackend}=require('../src/backend.cjs');
test('uses managed yt-dlp and the matching local token provider for both paths',()=>{
 const backend=youtubeBackend({existsSync:()=>true},'/data with spaces','/system/yt-dlp');
 assert.equal(backend.executable,'/data with spaces/runtime/python/bin/yt-dlp');
 assert.equal(backend.providerReady,true);
 assert.equal(backend.args[1],'youtubepot-bgutilscript:server_home=/data with spaces/runtime/pot-provider/server');
 const fallback=youtubeBackend({existsSync:()=>false},'/data','/system/yt-dlp');
 assert.equal(fallback.executable,'/system/yt-dlp');assert.equal(fallback.providerReady,false);
});

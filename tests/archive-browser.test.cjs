'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const playwright=process.env.DUBDOJO_PLAYWRIGHT_MODULE,chromiumPath=process.env.DUBDOJO_CHROMIUM;
test('bundled archive decoder extracts 7Z, RAR4/5, TAR compression and alternate ZIP', {skip:!playwright||!chromiumPath},async()=>{
 const root=path.resolve(__dirname,'..');
 const server=http.createServer((req,res)=>{
  if(req.url==='/'){res.setHeader('Content-Type','text/html');res.end('<!doctype html><title>Archive test</title>');return;}
  const file=path.join(root,decodeURIComponent(new URL(req.url,'http://localhost').pathname));
  fs.readFile(file,(e,data)=>{if(e){res.writeHead(404);res.end();return;}res.setHeader('Content-Type',file.endsWith('.wasm')?'application/wasm':/\.(m?js)$/.test(file)?'text/javascript':'application/octet-stream');res.end(data);});
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 let browser;
 try{
  const {chromium}=require(playwright);browser=await chromium.launch({executablePath:chromiumPath});const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.addScriptTag({url:'/pack-archive.js'});
  for(const name of ['lzma2.7z','test-v4.rar','test-v5.rar','test.tar.gz','test.tar.bz2','test.tar.xz','bzip2.zip']){
   const result=await page.evaluate(async name=>{
    const blob=await(await fetch('/tests/fixtures/archives/'+name)).blob();
    const z=await PackArchive.unpack(new File([blob],name));
    return {names:z.names,readme:await(await z.get('README.md')).text()};
   },name);
   assert.equal(result.names.length,4,name);assert.ok(result.readme.length>0,name);
  }
  assert.deepEqual(errors,[]);
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});

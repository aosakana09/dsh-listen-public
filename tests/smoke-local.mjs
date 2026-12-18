import {mkdtemp,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createTools} from '../lib/index.js';
const path=process.argv[2];
if(!path)throw new Error('请传入本地音频路径');
const dataDir=await mkdtemp(join(tmpdir(),'listen-audio-'));
const tools=Object.fromEntries(createTools({dataDir}).map(t=>[t.name,t.execute]));
for(const name of ['listen_doctor','listen_scan','listen_view']){
  const result=await tools[name](name==='listen_doctor'?{}:name==='listen_scan'?{path}:{path,start:0,end:3});
  assert.ok(result.ok,result.text);assert.deepEqual(JSON.parse(JSON.stringify(result)),result);
  if(result.report)assert.equal(JSON.parse(await readFile(result.report,'utf8')).status,'completed');
  console.log(name,result.report||'通过');
}

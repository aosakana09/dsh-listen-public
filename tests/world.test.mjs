import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createListenModule} from 'dsh-listen/world';
import {apply} from '../lib/index.js';

async function fixture(t) {
  const worldDir=await mkdtemp(join(tmpdir(),'listen-world-'));
  t.after(()=>rm(worldDir,{recursive:true,force:true}));
  const roomDir=join(worldDir,'room'),assets=join(worldDir,'assets');
  await mkdir(roomDir);await mkdir(join(assets,'models','medium'),{recursive:true});
  await writeFile(join(assets,'models','medium','model.bin'),'fixture');
  await writeFile(join(roomDir,'test.wav'),'fixture');await writeFile(join(worldDir,'other.wav'),'fixture');
  const options=[];
  const mod=createListenModule({worldDir,roomDir,config:{assets,offline:true},prepareEnvironment:async o=>{
    options.push(o);return {pythonPath:'python',ffmpegPath:'ffmpeg',soundAssets:o.assets,model:o.model};
  },run:async(cmd,args,signal,timeout,env)=>{
    assert.equal(env.SOUNDTRY_MODEL,'medium');assert.equal(env.SOUNDTRY_SEPARATOR,'auto');
    assert.equal(env.SOUNDTRY_DEVICE,'cpu');assert.ok(!signal.aborted);return 'local result';
  }});
  return {mod,options};
}

test('World 复用资源、合并并发检查、按目录限制输入并撤回旧引用',async t=>{
  const {mod,options}=await fixture(t);assert.deepEqual(mod.tools(),[]);
  await Promise.all([mod.probe(),mod.probe()]);assert.equal(options.length,1);assert.equal(options[0].offline,true);
  const tools=Object.fromEntries(mod.tools().map(t=>[t.name,t]));
  assert.equal(Object.keys(tools).length,9);assert.ok(!tools.listen_stems);
  const fn=tools.sound_transcribe.execute;
  assert.equal(await fn({input:'test.wav'}),'local result');
  await assert.rejects(fn({input:'../other.wav'}),/允许/);
  await assert.rejects(fn({input:'test.wav',srt:'other.srt'}),/不支持/);
  await assert.rejects(fn({input:'test.wav',head:-1}),/行数/);
  mod.stop();mod.stop();assert.deepEqual(mod.tools(),[]);await assert.rejects(fn({input:'test.wav'}));
});

test('与 World 合用时可仅加载歌架，不作全局工具注册',()=>{
  const services=[];apply({inject:deps=>services.push(...deps)},{registerTools:false});assert.deepEqual(services,['connection']);
});

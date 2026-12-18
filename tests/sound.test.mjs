import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTools,apply} from '../lib/index.js';
import {readLibrary} from '../lib/library.js';

test('空目录无需唱歌插件即可读取歌架和使用六项独立声音工具', async t=>{
  const home=await mkdtemp(join(tmpdir(),'listen-isolated-'));
  t.after(()=>rm(home,{recursive:true,force:true}));
  const cfg={dataDir:home, singingDir:join(home,'absent'),pythonPath:'local-python',ffmpegPath:'local-ffmpeg'};
  const old={...process.env};
  try {
    process.env.DSH_HOME=home;process.env.SOUNDTRY_FAKE_VRAM='0';delete process.env.LISTEN_ASSETS;
    const {songs}=await readLibrary(cfg);assert.deepEqual(songs,[]);
    const routes=[];
    apply({inject:(_deps,cb)=>cb({effect:fn=>fn(),tools:{register(){}},connection:{fetch:{register:r=>routes.push(r)}}})},cfg);
    const route=routes.find(r=>r.path.endsWith('/sound/settings'));
    const req=new Request('http://localhost'+route.path,{method:'POST',body:JSON.stringify({device:'cpu',assets:'ignored'})});
    const result=await (await route.fetch(req)).json();assert.equal(result.config.device,'cpu');
    assert.deepEqual(JSON.parse(await readFile(join(home,'dsh-listen','sound.json'),'utf8')),{device:'cpu'});
    const calls=[];
    const tools=createTools(cfg,async(cmd,args,timeout,env)=>{calls.push({cmd,args,env});return {code:0,out:'报告@@JSON@@{}'};}).filter(t=>t.name.startsWith('sound_'));
    assert.equal(tools.length,6);
    for(const t of tools)assert.equal((await t.execute({input:'中文 文件.wav',separate:false},{})).text,'报告');
    for(const {cmd,args,env} of calls){
      assert.equal(cmd,cfg.pythonPath);assert.equal(args[2],'中文 文件.wav');assert.equal(env.DSH_FFMPEG_PATH,cfg.ffmpegPath);
      assert.equal(env.LISTEN_ASSETS,join(home,'dsh-listen','assets'));assert.equal(env.SOUNDTRY_DEVICE,'cpu');
      assert.doesNotMatch(args[0]+env.LISTEN_ASSETS,/cixisound/i);
      assert.ok(args.includes('--no-separate'));
    }
  } finally {for(const k of ['DSH_HOME','SOUNDTRY_FAKE_VRAM','LISTEN_ASSETS']){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}}
});

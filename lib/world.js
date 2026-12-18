import {realpath,stat} from 'node:fs/promises';
import {join,resolve,relative,extname,isAbsolute,dirname,sep} from 'node:path';
import {createTools,run} from './index.js';
import {prepareEnvironment} from './bootstrap.js';

const media = /\.(wav|mp3|flac|ogg|opus|m4a|aac|mp4|webm|aiff?|wma|mkv)$/i;
const output = {schema:{type:'string'},render:(_,text)=>[{type:'text',text}]};
const hidden = new Set(['model','out','srt','gridCsv','barsCsv','video','lyrics','separator']);
const inside = (root,file) => {
  const path=relative(root,file);
  return path !== '..' && !path.startsWith('..'+sep) && !isAbsolute(path);
};
async function validate(path,base,roots,pattern) {
  if(typeof path!=='string'||!path.trim()||/^\w+:\/\//.test(path))throw new Error('请指定本地文件');
  const file=await realpath(resolve(base,path));
  const allowed=await Promise.all(roots.map(r=>realpath(r).catch(()=>null)));
  if(!allowed.some(r=>r&&inside(r,file)))throw new Error('文件不在当前世界允许的目录内');
  const info=await stat(file);
  if(!info.isFile()||!info.size||!pattern.test(extname(file)))throw new Error('文件为空或格式不支持');
  return file;
}

// 只暴露 World 所需的读操作，报告位置、模型和导出参数不由会话指定。
function scoped(tool,{roomDir,roots,reports,lifetime}) {
  const sound=tool.name.startsWith('sound_');
  const rename=k=>k==='win'?'window':k==='mix'?'path':k;
  const properties=Object.fromEntries(Object.entries(tool.parameters.properties)
    .filter(([k])=>!hidden.has(k)).map(([k,v])=>[rename(k),v]));
  return {name:tool.name,description:tool.description,output,
    parameters:{type:'object',properties,required:tool.parameters.required.map(rename),additionalProperties:false},
    async execute(args={},context={}) {
      const signal=context.signal?AbortSignal.any([context.signal,lifetime]):lifetime;
      signal.throwIfAborted();
      const a={};
      for(const [key,value] of Object.entries(args)) {
        if(!Object.hasOwn(properties,key))throw new Error('当前世界不支持此参数');
        a[key]=value;
      }
      const key=sound?'input':'path';
      a[key]=await validate(a[key],roomDir,roots,media);
      if(tool.name==='listen_scan'){a.win=a.window;delete a.window;}
      if(tool.name==='listen_segments') {
        a.mix=a.path;delete a.path;
        a.sections=await validate(a.sections,roomDir,roots,/^\.json$/i);
        a.stemDir=dirname(await validate(join(a.stemDir,'vocals.wav'),roomDir,[reports],/^\.wav$/i));
      }
      signal.throwIfAborted();
      const result=await tool.execute(a,{signal});
      signal.throwIfAborted();
      if(result.ok===false)throw new Error(result.text);
      return [result.text,...(result.artifacts||[])].join('\n');
    }};
}

export function createListenModule(deps) {
  const {worldDir,roomDir,config:cfg={}}=deps;
  const controller=new AbortController(),signal=controller.signal;
  const reports=join(worldDir,'senses','listen_song');
  const roots=cfg.musicDir?[roomDir,cfg.musicDir]:[roomDir];
  let pending,definitions=[];
  const runner=deps.run?async(cmd,args,timeout,env,signal)=>({code:0,out:await deps.run(cmd,args,signal,timeout,{...process.env,...env}),err:''}):run;
  async function initialize() {
    signal.throwIfAborted();
    const assets=cfg.assets || process.env.LISTEN_ASSETS || join(worldDir,'senses','listen-runtime','assets');
    let model=cfg.model;
    if(!model){
      for(const candidate of ['medium','small','base','tiny','large-v3']){
        const bin=await stat(join(assets,'models',candidate,'model.bin')).catch(()=>null);
        if(bin?.isFile() && bin.size){model=candidate;break;}
      }
    }
    signal.throwIfAborted();
    const env=await (deps.prepareEnvironment??prepareEnvironment)({dataDir:join(worldDir,'senses','listen-runtime'),
      pythonPath:cfg.python,ffmpegPath:cfg.ffmpeg,assets,model:model||'tiny',offline:cfg.offline===true,
      signal,runner:run,onProgress:deps.onProgress});
    signal.throwIfAborted();
    const tools=createTools({...env,worldScoped:true,device:'cpu',separator:'auto',demucsPython:cfg.demucsPython,
      dataDir:reports,outputRoot:reports},runner);
    definitions=tools.filter(t=>!['listen_doctor','listen_table'].includes(t.name)&&
      (t.name!=='listen_stems'||cfg.demucsPython)).map(t=>scoped(t,{roomDir,roots,reports,lifetime:signal}));
  }
  return {
    probe(){if(signal.aborted)return Promise.reject(signal.reason);return pending??=initialize().catch(e=>{pending=undefined;throw e;});},
    tools:()=>definitions.slice(),
    stop(){definitions=[];controller.abort(new Error('当前世界已关闭听歌'));},
  };
}

// Node 22+ and local React 19, React DOM 19, Chromium. No network or live DSH required.
// LISTEN_BROWSER selects a Chromium executable. LISTEN_ARTIFACTS overrides the temporary output directory.
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { createServer } from 'node:http';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = join(HERE, '..');
const browserPath=()=>[
  process.env.LISTEN_BROWSER,
  ...['ProgramFiles(x86)','ProgramFiles','LOCALAPPDATA'].flatMap(k=>process.env[k] ? [
    join(process.env[k],'Microsoft','Edge','Application','msedge.exe'),
    join(process.env[k],'Google','Chrome','Application','chrome.exe')
  ] : []),
  '/usr/bin/chromium','/usr/bin/chromium-browser','/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge'
].find(path=>path&&existsSync(path));

// Use the same CommonJS sources that ship with React 19. The bootstrap lives only in this test page.
async function localSource(id) {
  const pkg=id.split('/')[0];
  const from=pkg==='scheduler'?createRequire(createRequire(import.meta.url).resolve('react-dom')):createRequire(import.meta.url);
  return readFile(join(dirname(from.resolve(pkg+'/package.json')),'cjs',id.replace('/','-')+'.production.js'),'utf8');
}
async function reactBundle(source){
  const ids=['react','scheduler','react-dom','react-dom/client'];
  const modules=await Promise.all(ids.map(async id=>JSON.stringify(id)+':function(module,exports,require){\n'+await source(id)+'\n}'));
  return `const modules={${modules.join(',')}},cache={};
    function require(id){ if(!cache[id]){const m=cache[id]={exports:{}};modules[id](m,m.exports,require);} return cache[id].exports; }
    window.React=require('react'); window.ReactDOM=require('react-dom/client');`;
}
function silentWav(){
  const bytes=8000*2*12, buf=Buffer.alloc(44+bytes);
  buf.write('RIFF');buf.writeUInt32LE(bytes+36,4);buf.write('WAVEfmt ',8);buf.writeUInt32LE(16,16);
  buf.writeUInt16LE(1,20);buf.writeUInt16LE(1,22);buf.writeUInt32LE(8000,24);buf.writeUInt32LE(16000,28);
  buf.writeUInt16LE(2,32);buf.writeUInt16LE(16,34);buf.write('data',36);buf.writeUInt32LE(bytes,40);
  return buf;
}
const PLOT=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 88">
  <rect width="800" height="88" fill="#12314a"/>
  <path d="M20,58 L180,30 340,60 500,35 680,46 780,16" stroke="#78d6de" stroke-width="2" fill="none"/>
  <text x="20" y="22" font-size="13" fill="#eef8ff">TEST FIXTURE</text></svg>`;

const fixture = {
  song: {
    id: 'fixture-song', songId: 'fixture-song', title: '隔离验收歌', artist: '测试歌手', durationSec: 12,
    version: 'fixture-version-001122334455', dir: 'fixture',
    audio: [{kind:'source',key:'fixture:original',file:'sample.wav',sha256:'old'}],
    lyrics: {available: true, key: 'fixture:lrc', origin: '隔离 LRC', method: 'local-lrc', hit: .99},
    source: {status: 'fingerprint-matched', origin: '隔离来源'}, historicalSource: 'fixture',
    machine: {estimatedBpm: 128.5, key: 'C# minor'},
    training: {label: '已学', state: 'done', voice: '测试嗓子', model: 'fixture-model', modelVersion: 'fixture-model-v1', endedAt: '2024-01-09T10:00:00.000Z'},
    problems: [],
    learningRecords: [
      {id:'learn-a', voice:'示例-主声', sourceVersion:'来源 A / 版本 1', label:'已学', state:'done', model:'voice-a', modelVersion:'a1', endedAt:'2024-01-08T10:00:00.000Z'},
      {id:'learn-b', voice:'示例-低声', sourceVersion:'来源 B / 版本 2', label:'已学', state:'done', model:'voice-b', modelVersion:'b1', endedAt:'2024-01-09T10:00:00.000Z'},
      {id:'learn-c', voice:'示例-主声', sourceVersion:'来源 B / 版本 2', label:'待复核', state:'done', model:'voice-c', modelVersion:'c1', endedAt:'2024-01-10T10:00:00.000Z'}
    ],
    legacyJudgments: [],
    records: [
      {id:'record-old', createdAt:'2024-01-08T09:00:00.000Z', conditions:{source:'来源 A',hasLocalLrc:true,voice:'示例-主声',version:'1',label:'耳机初听'}, marker:'', judgments:[{text:'最早记录听感：先收住，再慢慢推高。',at:'2024-01-08T09:01:00.000Z'}], reports:[{runId:'report-old',kind:'view',createdAt:'2024-01-08T09:00:00.000Z',input:{path:'fixture/old.wav',sha256:'old'},text:'最早报告文本：逐秒表与频谱。',interval:{start:0,end:10},artifacts:[{key:'fixture:old.png',name:'old-spectrum.png'},{key:'fixture:old.tsv',name:'old-per-second.tsv'}],stale:false}]},
      {id:'record-new', createdAt:'2024-01-09T09:00:00.000Z', conditions:{source:'来源 B',hasLocalLrc:false,voice:'示例-低声',version:'2',label:'新版本'}, marker:'', judgments:[{text:'新记录听感：副歌更亮，尾音要留。',at:'2024-01-09T09:01:00.000Z'}], reports:[{runId:'report-new',kind:'scan',createdAt:'2024-01-09T09:00:00.000Z',input:{path:'fixture/new.wav',sha256:'new'},text:'新报告文本：块扫描。',interval:null,artifacts:[{key:'fixture:new.png',name:'new-spectrum.png'},{key:'fixture:new.tsv',name:'new-per-second.tsv'}],stale:false}]}
    ]
  }
};

fixture.song.records[0].reports.push({runId:'sections',kind:'segments',input:{sha256:'old'},
  measurements:{sections:[{name:'前奏',a:0,b:2.5},{name:'副歌',a:5.25,b:10}]},artifacts:[]});
function json(res, value, status=200) {
  const body = Buffer.from(JSON.stringify(value));
  res.writeHead(status, {'content-type':'application/json; charset=utf-8','content-length':body.length,'cache-control':'no-store'});
  res.end(body);
}
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function snapshot() { const song=clone(fixture.song);song.reports=song.records.flatMap(r=>r.reports);return {ok:true,schemaVersion:1,songs:[song],warnings:[]}; }
function requestBody(req) { return new Promise((resolve, reject) => { let s=''; req.setEncoding('utf8'); req.on('data', c=>{s+=c; if(s.length>100000) reject(new Error('body too large'));}); req.on('end',()=>{try{resolve(JSON.parse(s||'{}'));}catch(e){reject(e);}}); req.on('error',reject); }); }
function html() { return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
  :root{color-scheme:light dark}html,body,#root{height:100%;margin:0;background:Canvas;color:CanvasText}
  body{font-family:system-ui,sans-serif}</style></head><body><div id="root"></div>
  <script src="/react.js"></script><script>
  window.__ModuleLoader__={load:payload=>{window.__listenPlugin=payload.factory(name=>{if(name==='react')return React;throw new Error('unexpected require '+name);});}};
  </script><script src="/client.js"></script><script>
  window.__listenRoot=ReactDOM.createRoot(document.getElementById('root'));
  window.__listenRoot.render(React.createElement(window.__listenPlugin.__test.Library));
  window.__listenReady=true;</script></body></html>`; }

async function server(bundle) {
  return await new Promise(resolve => {
    const s = createServer(async (req,res) => {
      try {
        const u = new URL(req.url, 'http://127.0.0.1');
        if(req.method==='GET' && u.pathname==='/') { const body=Buffer.from(html()); res.writeHead(200,{'content-type':'text/html; charset=utf-8','content-length':body.length}); return res.end(body); }
        if(req.method==='GET' && u.pathname==='/client.js') { const body=await readFile(join(PLUGIN,'lib','client.js')); res.writeHead(200,{'content-type':'text/javascript; charset=utf-8'}); return res.end(body); }
        if(req.method==='GET' && u.pathname==='/react.js') { const body=bundle; res.writeHead(200,{'content-type':'text/javascript; charset=utf-8'}); return res.end(body); }
        if(req.method==='GET' && u.pathname==='/api/dsh-listen/sound/settings')return json(res,{ok:true,config:{model:'small',separator:'none'},sources:{}});
        if(req.method==='GET' && u.pathname==='/api/dsh-listen/library') return json(res,snapshot());
        if(req.method==='GET' && u.pathname==='/api/dsh-listen/asset') {
          const key=u.searchParams.get('key')||'';
          if(key==='fixture:original'){res.writeHead(200,{'content-type':'audio/wav'});return res.end(silentWav());}
          if(key==='fixture:lrc') { const body=Buffer.from('[00:00.00]隔离歌词'); res.writeHead(200,{'content-type':'text/plain; charset=utf-8'}); return res.end(body); }
          if(/\.png$/.test(key)) { res.writeHead(200,{'content-type':'image/svg+xml'}); return res.end(PLOT); }
          if(/\.tsv$/.test(key)) { const body=Buffer.from('片段秒\t原曲秒\tRMS\n0\t0\t-18.2\n1\t1\t-14.9\n'); res.writeHead(200,{'content-type':'text/tab-separated-values; charset=utf-8'}); return res.end(body); }
          return json(res,{ok:false,error:'missing fixture asset'},404);
        }
        if(req.method==='POST' && u.pathname==='/api/dsh-listen/report-marker') {
          const body=await requestBody(req), record=fixture.song.records.find(r=>r.id===body.recordId);
          if(!record || body.songId!==fixture.song.id) return json(res,{ok:false,error:'record not found'},404);
          record.marker=String(body.marker??'').trim().slice(0,500); return json(res,{ok:true,recordId:record.id,marker:record.marker});
        }
        if(req.method==='POST' && u.pathname==='/api/dsh-listen/report-recycle') {
          const body=await requestBody(req);
          if(body.songId!==fixture.song.id || body.confirmed!==true) return json(res,{ok:false,error:'confirmation required'},400);
          const i=fixture.song.records.findIndex(r=>r.id===body.recordId); if(i<0)return json(res,{ok:false,error:'record not found'},404);
          const [record]=fixture.song.records.splice(i,1); return json(res,{ok:true,recordId:record.id,recycledPath:`fixture/.recycle/${record.id}`,recycledAt:new Date().toISOString()});
        }
        res.writeHead(404); res.end('not found');
      } catch(e) { json(res,{ok:false,error:e.message},500); }
    });
    s.listen(0,'127.0.0.1',()=>resolve(s));
  });
}

class CDP {
  constructor(url) { this.ws=new WebSocket(url); this.next=0; this.waiters=new Map(); this.ready=new Promise((resolve,reject)=>{this.ws.addEventListener('open',resolve,{once:true});this.ws.addEventListener('error',reject,{once:true});}); this.ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id&&this.waiters.has(m.id)){const {resolve,reject}=this.waiters.get(m.id);this.waiters.delete(m.id);m.error?reject(new Error(m.error.message)):resolve(m.result);}}); }
  async send(method,params={}) { await this.ready; const id=++this.next; return await new Promise((resolve,reject)=>{this.waiters.set(id,{resolve,reject});this.ws.send(JSON.stringify({id,method,params}));}); }
  async evaluate(expression) { const r=await this.send('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true}); if(r.exceptionDetails)throw new Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text||'browser evaluation failed'); return r.result?.value; }
  close(){this.ws.close();}
}
async function wait(ms){return new Promise(r=>setTimeout(r,ms));}
async function waitFor(cdp, expression, timeout=8000) { const end=Date.now()+timeout; while(Date.now()<end){if(await cdp.evaluate(`Boolean(${expression})`))return;await wait(100);} throw new Error('timeout waiting for '+expression); }
async function click(cdp, expression) { await cdp.evaluate(`(()=>{const e=${expression};if(!e)throw new Error('element not found');e.click();return true})()`); }
async function clickText(cdp,text) { const lit=JSON.stringify(text); await click(cdp,`Array.from(document.querySelectorAll('button')).find(e=>e.textContent.trim()===${lit})`); }
async function setValue(cdp, selector, value) { const s=JSON.stringify(selector),v=JSON.stringify(value); await cdp.evaluate(`(()=>{const e=document.querySelector(${s});if(!e)throw new Error('field '+${s}+' not found');const p=e.tagName==='SELECT'?HTMLSelectElement.prototype:e.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;const set=Object.getOwnPropertyDescriptor(p,'value').set;set.call(e,${v});e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true})()`); }
async function screenshot(cdp,path){const r=await cdp.send('Page.captureScreenshot',{format:'png'});await writeFile(path,Buffer.from(r.data,'base64'));}
async function getTarget(port,url){for(let i=0;i<80;i++){try{const rows=await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();const x=rows.find(v=>v.type==='page'&&v.url.startsWith(url));if(x)return x;}catch{}await wait(100);}throw new Error('Edge CDP page target not found');}
async function portFree(){const net=await import('node:net');return await new Promise(resolve=>{const s=net.createServer();s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>resolve(p));});});}

export async function runSmoke(source=localSource){
const EDGE=browserPath();
if(!EDGE)throw new Error('Set LISTEN_BROWSER to an installed Chromium executable.');
const bundle=await reactBundle(source);
const ARTIFACTS=process.env.LISTEN_ARTIFACTS||await mkdtemp(join(tmpdir(),'listen-artifacts-'));
const profile=await mkdtemp(join(tmpdir(),'listen-browser-'));
const checks=[];function ok(name,pass,detail=''){checks.push({name,pass,detail});if(!pass)throw new Error(name+(detail?': '+detail:''));}
let http, browser, cdp;
try {
  await mkdir(ARTIFACTS,{recursive:true});
  http=await server(bundle);const port=http.address().port,url=`http://127.0.0.1:${port}/`;
  const debugPort=await portFree();
  browser=spawn(EDGE,['--headless=new','--disable-gpu','--mute-audio','--window-size=1160,900','--no-first-run','--no-default-browser-check','--disable-background-networking','--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1','--remote-debugging-port='+debugPort,url],{stdio:'ignore',windowsHide:true});
  const target=await getTarget(debugPort,url);cdp=new CDP(target.webSocketDebuggerUrl);await cdp.send('Runtime.enable');await cdp.send('Page.enable');
  await waitFor(cdp,'window.__listenReady===true');await waitFor(cdp,'document.body.innerText.includes("查看分析报告和听感")');
  await waitFor(cdp,'document.querySelector("audio")?.duration===12');
  await click(cdp,'document.querySelectorAll(".listen-player .listen-cues button")[1]');
  await waitFor(cdp,'document.querySelector("audio").currentTime===5.25');
  ok('real original seek preserves pause',await cdp.evaluate('document.querySelector("audio").paused'));
  await screenshot(cdp,join(ARTIFACTS,'library.png'));
  const machine=await cdp.evaluate('document.querySelector("[aria-label=机器测量]")?.innerText||""');ok('machine measurements remain outside',machine.includes('128.5 BPM')&&machine.includes('C# minor'),machine);
  await clickText(cdp,'查看分析报告和听感');await waitFor(cdp,'document.querySelector("[role=dialog][aria-label*=分析报告和听感]")');
  await waitFor(cdp,'document.querySelectorAll(".listen-cell").length===2');
  await click(cdp,'document.querySelectorAll(".listen-cell")[1]');
  await waitFor(cdp,'document.querySelector("audio").currentTime===1');
  ok('report controls the original player',await cdp.evaluate('document.querySelectorAll("audio").length===1'));
  let modal=await cdp.evaluate('document.querySelector("[role=dialog]")?.innerText||""');ok('history overlay opens',modal.includes('分析报告')&&modal.includes('听感'));
  ok('oldest record is default',modal.includes('最早记录听感')&&!modal.includes('新记录听感'));
  ok('report and judgment share one screen',modal.includes('最早报告文本')&&modal.includes('最早记录听感')&&await cdp.evaluate('!!document.querySelector("[role=dialog] img")'));
  await screenshot(cdp,join(ARTIFACTS,'report-panel.png'));
  await cdp.send('Emulation.setDeviceMetricsOverride',{width:390,height:850,deviceScaleFactor:1,mobile:false});
  for(const theme of ['dark','light']){
    await cdp.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:theme}]});
    await wait(100);
    const narrow=await cdp.evaluate(`['.listen-dialog','.listen-dialog-body','.listen-report-player','.listen-root'].every(selector=>{
      const el=document.querySelector(selector);return el&&el.scrollWidth<=el.clientWidth+1;
    })`);
    ok('narrow '+theme+' layout with data fits',narrow);
    await screenshot(cdp,join(ARTIFACTS,'report-panel-narrow-'+theme+'.png'));
  }
  await cdp.send('Emulation.clearDeviceMetricsOverride');
  await click(cdp,'document.querySelector(".listen-dialog .listen-close")');await waitFor(cdp,'!document.querySelector("[role=dialog]")');
  await clickText(cdp,'查看分析报告和听感');await waitFor(cdp,'document.querySelector("[role=dialog]")');
  await cdp.evaluate('document.querySelector(".listen-picker>button").click()');await waitFor(cdp,'document.querySelectorAll(".listen-record").length===2');
  await click(cdp,'Array.from(document.querySelectorAll(".listen-record")).find(e=>e.innerText.includes("来源 B"))');await wait(150);modal=await cdp.evaluate('document.querySelector("[role=dialog]")?.innerText||""');ok('history switches to newer record',modal.includes('新记录听感')&&modal.includes('新报告文本'));
  ok('different source cannot seek',await cdp.evaluate('!document.querySelector(".listen-cell")'));
  await clickText(cdp,'填写标记');await waitFor(cdp,'document.querySelector(".listen-marker-input")');await setValue(cdp,'.listen-marker-input','耳机夜听');await clickText(cdp,'保存标记');await waitFor(cdp,'document.body.innerText.includes("标记已保存")');
  await click(cdp,'document.querySelector(".listen-picker>button")');await setValue(cdp,'input[aria-label="筛选听歌记录"]','耳机夜听');await waitFor(cdp,'document.querySelectorAll(".listen-record").length===1');ok('marker can filter record',await cdp.evaluate('document.querySelector(".listen-record")?.innerText.includes("标记：耳机夜听")'));
  await click(cdp,'document.querySelector(".listen-picker>button")');await clickText(cdp,'删除这次记录');await waitFor(cdp,'document.querySelector("[role=dialog][aria-label*=删除这次记录]")');await clickText(cdp,'取消');await waitFor(cdp,'document.body.innerText.includes("新记录听感")');ok('delete cancel leaves record',true);
  await clickText(cdp,'删除这次记录');await clickText(cdp,'确认删除这次记录');await waitFor(cdp,'document.body.innerText.includes("这次记录已放进回收目录")');
  await clickText(cdp,'删除这次记录');await clickText(cdp,'确认删除这次记录');await waitFor(cdp,'document.body.innerText.includes("还没有听歌记录")');ok('delete success reaches empty state',true);
  await click(cdp,'document.querySelector(".listen-dialog .listen-close")');await waitFor(cdp,'!document.querySelector("[role=dialog]")');
  const voiceSel='select[aria-label="筛选学习记录的嗓子"]',versionSel='select[aria-label="筛选学习记录的来源或版本"]';
  await setValue(cdp,voiceSel,'示例-主声');await wait(100);ok('voice filter narrows learning records',await cdp.evaluate('document.querySelector(".listen-training-head").parentElement.innerText.includes("2 / 3 条")'));
  await setValue(cdp,versionSel,'来源 B / 版本 2');await wait(100);ok('source/version filter combines',await cdp.evaluate('document.querySelector(".listen-training-head").parentElement.innerText.includes("1 / 3 条")'));
  await clickText(cdp,'刷新');await waitFor(cdp,'document.body.innerText.includes("隔离验收歌")');


  await cdp.evaluate(`(()=>{let component;window.__listenPlugin.apply({slots:{inject:(k,fn)=>fn(),register:(s,C)=>{if(s.id==='listen-sound-detail')component=C;}}});window.__listenRoot.render(React.createElement(component,{subject:{name:'dsh-listen'}}));return true;})()`);
  await waitFor(cdp,'document.querySelector(".sdt-detail")');
  ok('diagnostics initially collapsed',await cdp.evaluate('!document.querySelector(".sdt-detail").open'));
  ok('models and separator choices match host',await cdp.evaluate(`['tiny','base','small','medium','large-v3','none'].every(v=>document.querySelector('.sdt-detail option[value="'+v+'"]'))`));
  console.log(JSON.stringify({ok:true,checks:checks.map(r=>r.name),artifacts:ARTIFACTS}));
} finally {
  cdp?.close();http?.close();
  if(browser?.pid&&browser.exitCode===null&&browser.signalCode===null){
    const exit=once(browser,'exit');browser.kill();await exit;
  }
  // This isolated profile was created with mkdtemp above, never taken from user input.
  await rm(profile,{recursive:true,force:true,maxRetries:6,retryDelay:200});
}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await runSmoke();

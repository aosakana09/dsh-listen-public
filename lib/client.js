window.__ModuleLoader__.load({id:"dsh-listen",factory:(require)=>{
  "use strict";
  const React=require("react"), h=React.createElement;
  const {useState,useEffect,useRef}=React, PANEL="dsh-listen", dialogs=[];
  const assetUrl=key=>"/api/dsh-listen/asset?key="+encodeURIComponent(key);
  const duration=n=>Number.isFinite(n)?Math.floor(n/60)+":"+String(Math.floor(n%60)).padStart(2,"0"):"时长未记录";
  const date=n=>n&&Number.isFinite(new Date(n).getTime())?new Date(n).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false}):"时间未记录";
  const kinds={scan:"粗扫",view:"频谱与逐秒表",stems:"分轨",segments:"分段分析"};
  const sortedRecords=records=>(records||[]).slice().sort((a,b)=>(Date.parse(a.createdAt)||Number.MAX_SAFE_INTEGER)-(Date.parse(b.createdAt)||Number.MAX_SAFE_INTEGER)||a.id.localeCompare(b.id));
  const conditionText=r=>{const c=r.conditions||{};return [c.source||"来源未记录",c.hasLocalLrc===true?"有本地 LRC":c.hasLocalLrc===false?"无本地 LRC":"当时 LRC 未记录",c.voice?"嗓子："+c.voice:null,c.version?"版本 "+c.version.slice(0,12):null,r.marker?"标记："+r.marker:null].filter(Boolean).join(" · ");};
  const matchingRecords=(records,query)=>{const q=query.trim().toLocaleLowerCase();return sortedRecords(records).filter(r=>[date(r.createdAt),conditionText(r),...(r.reports||[]).map(p=>kinds[p.kind]||p.kind)].join(" ").toLocaleLowerCase().includes(q));};
  const trainingRows=song=>Array.isArray(song.learningRecords)?song.learningRecords:[{...song.training,id:song.id,sourceVersion:(song.source?.origin||"来源未核实")+" · 版本 "+song.version.slice(0,8)}];
  const filterTraining=(rows,voice,version)=>rows.filter(r=>(!voice||r.voice===voice)&&(!version||r.sourceVersion===version));
  async function post(path,body){const response=await fetch("/api/dsh-listen/"+path,{method:"POST",credentials:"same-origin",headers:{"content-type":"application/json"},body:JSON.stringify(body)});const value=await response.json();if(!response.ok||!value.ok)throw new Error(value.error||"保存失败（HTTP "+response.status+"）");return value;}
  // Use original seconds only. Summing a legacy report's durations loses gaps.
  const second=value=>typeof value==='number'?value:typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value.trim())?Number(value):NaN;
  function cueTime(n){
    const ms=Math.round(n*1000),fraction=String(ms%1000).padStart(3,'0').replace(/0+$/,'');
    return duration(ms/1000)+(fraction?'.'+fraction:'');
  }
  function reportCues(report){
    const data=report.measurements||{};
    const rows=report.kind==='segments'?data.sections:report.kind==='scan'?data.blocks:null;
    if(!Array.isArray(rows))return [];
    const cues=[];
    for(const row of rows){
      const start=second(row?.a??row?.start),end=second(row?.b??row?.end);
      if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||end<=start||start<(cues.at(-1)?.end??0))return [];
      cues.push({start,end,name:typeof row.name==='string'?row.name.trim():'',rms:row.rmsDb});
    }
    return cues;
  }
  function canSeekReport(report,source){
    return Boolean(source?.kind==='source'&&source.sha256&&report.input?.sha256===source.sha256&&!report.stale&&(!report.status||report.status==='completed'));
  }
  function seekOriginal(audio,seconds){
    if(!audio||!Number.isFinite(audio.duration)||!Number.isFinite(seconds)||seconds<0||seconds>=audio.duration)return false;
    try{audio.currentTime=seconds;return true;}catch{return false;}
  }
  function Cues({report,player}){
    const rows=reportCues(report);
    if(!rows.length)return null;
    const blocks=report.kind==='scan';
    const choices=h('div',{className:'listen-cues'},rows.map((row,i)=>{
      const active=player.time>=row.start&&player.time<row.end;
      return h('button',{key:row.start,disabled:!(player.total>row.start),'aria-current':active?'time':undefined,
        title:'定位到原曲 '+row.start+' 秒',onClick:()=>player.seek(row.start)},
        h('span',null,row.name||(blocks?'区间 ':'第 ')+(i+1)+(blocks?'':' 段')),
        h('span',{className:'listen-clock'},cueTime(row.start)+' – '+cueTime(row.end)),
        Number.isFinite(row.rms)?h('span',{className:'listen-meta'},row.rms.toFixed(1)+' dB'):null);
    }));
    return blocks?h('details',{className:'listen-disclosure'},h('summary',null,'粗扫区间 · '+rows.length+' 段'),choices):choices;
  }
  const CSS=[
  '.listen-root{height:100%;overflow:auto;box-sizing:border-box;padding:26px clamp(14px,3vw,40px);color:var(--dsw-alias-text-primary,inherit);background:var(--dsw-alias-surface-base,transparent);font:14px/1.6 system-ui,sans-serif;--listen-line:#8693a044;--listen-dialog:var(--dsw-alias-surface-base,Canvas)}',
  '.listen-root *{box-sizing:border-box}.listen-root button,.listen-root input,.listen-root select,.listen-root textarea{font:inherit;color:inherit}.listen-root button,.listen-root input,.listen-root select,.listen-root textarea{border:1px solid var(--listen-line);background:transparent;border-radius:9px;padding:8px 12px}.listen-root button{cursor:pointer}.listen-root button:hover{background:#74899f18}.listen-root button:disabled{opacity:.5;cursor:wait}.listen-root :is(button,input,select,textarea,a):focus-visible{outline:2px solid #5f8bbd;outline-offset:3px}',
  '.listen-head{display:flex;gap:14px;align-items:center;justify-content:space-between;flex-wrap:wrap;margin-bottom:22px}.listen-head h1{font-size:24px;margin:0;font-weight:650;letter-spacing:.06em}.listen-sub{opacity:.7;margin:4px 0 0}.listen-actions{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.listen-root input{width:clamp(180px,27vw,350px)}.listen-layout{display:grid;grid-template-columns:minmax(230px,320px) minmax(0,1fr);gap:22px;max-width:1300px;margin:auto}',
  '.listen-list{display:flex;flex-direction:column;gap:8px;align-self:start}.listen-root .listen-song{text-align:left;padding:15px;display:block;width:100%;border-color:#8693a029}.listen-song[aria-pressed=true]{background:#6b96c222;border-color:#6b96c2}.listen-title{font-size:16px;font-weight:650}.listen-meta{font-size:13px;opacity:.73;margin-top:4px;overflow-wrap:anywhere}.listen-tag{display:inline-block;font-size:12px;padding:2px 7px;border:1px solid var(--listen-line);border-radius:20px;margin:7px 5px 0 0}',
  '.listen-detail{min-width:0;border:1px solid #8693a033;border-radius:14px;padding:24px}.listen-detail h2{font-size:27px;line-height:1.25;margin:0 0 7px}.listen-detail h3{margin:24px 0 10px;font-size:15px}.listen-detail h3:first-child{margin-top:0}.listen-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.listen-block{border-top:1px solid #8693a033;padding-top:16px;margin-top:20px}.listen-root audio{display:block;width:100%;max-width:600px;margin:12px 0 6px}.listen-field{margin:7px 0;word-break:break-word}.listen-field b{font-weight:500;opacity:.68;margin-right:10px}.listen-path{font:12px/1.5 ui-monospace,monospace;word-break:break-all;opacity:.7}',
  '.listen-root a{color:inherit;text-decoration:underline;text-underline-offset:3px}.listen-note{background:#6b96c211;border-left:3px solid #6b96c2;padding:10px 14px;border-radius:4px;margin:14px 0}.listen-warning{border-left-color:#bd8b45;background:#bd8b4512}.listen-error{border-left-color:#cf6868;background:#cf686814}.listen-muted{opacity:.65}.listen-lyrics{white-space:pre-wrap;max-height:300px;overflow:auto;font:13px/1.8 system-ui,sans-serif;border:1px solid #8693a033;border-radius:9px;padding:15px}.listen-foot{opacity:.6;margin-top:24px;font-size:12px}',
  '.listen-training-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:12px}.listen-detail .listen-training-head h3{margin:0 auto 0 0}.listen-filter{display:flex;gap:6px;align-items:center;font-size:13px;max-width:100%}.listen-filter select{max-width:270px;min-width:100px}.listen-training{padding:10px 0;border-top:1px solid #8693a022}',
  '.listen-overlay{position:fixed;inset:0;z-index:2000;background:#070e1c88;display:flex;align-items:center;justify-content:center;padding:clamp(8px,2vw,28px);backdrop-filter:blur(4px)}.listen-dialog{position:relative;display:flex;flex-direction:column;width:min(1180px,100%);max-height:92vh;max-height:92dvh;min-width:0;color:var(--dsw-alias-text-primary,CanvasText);background:var(--listen-dialog);border:1px solid var(--listen-line);border-radius:16px;box-shadow:0 24px 90px #0006;overflow:hidden}.listen-dialog-small{width:min(520px,100%)}.listen-dialog-head{display:flex;align-items:center;justify-content:space-between;gap:14px;padding:18px 24px;border-bottom:1px solid var(--listen-line)}.listen-dialog-head h2{font-size:19px;margin:0;overflow-wrap:anywhere}.listen-root .listen-close{flex-shrink:0;font-size:21px;line-height:1;padding:9px 12px}.listen-dialog-body{min-height:0;overflow:auto;padding:20px 24px;overscroll-behavior:contain}',
  '.listen-toolbar{display:flex;gap:12px;align-items:start;justify-content:space-between;flex-wrap:wrap;margin-bottom:16px}.listen-picker{position:relative;max-width:100%;min-width:220px}.listen-picker>button{text-align:left;max-width:100%;min-width:220px}.listen-dropdown{position:absolute;left:0;top:calc(100% + 6px);width:min(530px,calc(100vw - 80px));max-height:440px;overflow:auto;padding:10px;border:1px solid var(--listen-line);border-radius:12px;background:var(--listen-dialog);box-shadow:0 10px 34px #0004;z-index:2}.listen-root .listen-dropdown input{width:100%;margin-bottom:8px}.listen-root .listen-record{display:block;width:100%;text-align:left;padding:12px;margin:5px 0}.listen-record[aria-pressed=true]{background:#6b96c222;border-color:#6b96c2}',
  '.listen-root .listen-danger{color:#c65757;border-color:#c6575766}.listen-root .listen-primary{background:#6b96c222;border-color:#6b96c2}.listen-report-section{padding:16px 0;border-top:1px solid var(--listen-line);min-width:0}.listen-report-section h3{font-size:18px;margin:0 0 12px}.listen-report-section h4{margin:10px 0;font-size:15px}.listen-report-text{white-space:pre-wrap;overflow-wrap:anywhere;font:13px/1.7 ui-monospace,monospace;max-height:420px;overflow:auto;border-radius:8px;background:#8693a00d;padding:14px}.listen-figure{margin:20px 0}.listen-figure img{display:block;width:100%;height:auto;border:1px solid var(--listen-line);border-radius:8px;background:white}.listen-figure figcaption{font-size:13px;margin-top:8px}.listen-artifact{margin:12px 0;min-width:0}.listen-table-scroll{max-height:450px;overflow:auto;border:1px solid var(--listen-line);border-radius:8px;margin-top:10px}.listen-table{border-collapse:collapse;min-width:100%;font-size:12px;font-variant-numeric:tabular-nums;white-space:nowrap}.listen-table th,.listen-table td{text-align:right;padding:7px 12px;border-bottom:1px solid var(--listen-line)}.listen-table th{position:sticky;top:0;background:var(--listen-dialog);font-weight:600}.listen-judgment{white-space:pre-wrap;line-height:1.9;overflow-wrap:anywhere}.listen-empty{padding:32px 12px;text-align:center;opacity:.7}.listen-root .listen-marker-input{width:100%;min-height:110px;resize:vertical}.listen-modal-actions{display:flex;gap:10px;justify-content:flex-end;flex-wrap:wrap;margin-top:20px}.listen-status{font-size:13px;padding:8px 0}',
  '@media(max-width:760px){.listen-root{padding:18px 12px}.listen-layout{grid-template-columns:1fr}.listen-list{max-height:260px;overflow:auto}.listen-detail{padding:18px}.listen-grid{grid-template-columns:1fr}.listen-actions{width:100%}.listen-root input{flex:1;width:100%}.listen-dialog{max-height:96vh;max-height:96dvh}.listen-dialog-head{padding:14px}.listen-dialog-body{padding:14px}.listen-dialog-head h2{font-size:17px}.listen-toolbar{gap:10px}.listen-toolbar .listen-actions{width:auto}.listen-dropdown{width:min(530px,calc(100vw - 64px))}.listen-filter{width:100%;justify-content:space-between}.listen-filter select{flex:1;min-width:0;max-width:75%}}',
  '.listen-ghost{white-space:nowrap}.listen-record-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid #8693a033}.listen-record-row:last-child{border-bottom:0}',
  `
  .listen-root{container-type:inline-size;--listen-accent:var(--dsw-alias-brand-primary,#397ca6);--listen-soft:color-mix(in srgb,var(--listen-accent) 9%,transparent);--listen-line:var(--dsw-alias-border-l2,#8693a044);color:var(--dsw-alias-label-primary,inherit)}
  .listen-head,.listen-layout{max-width:1160px;margin-inline:auto}.listen-head{margin-bottom:18px}
  .listen-layout{grid-template-columns:minmax(204px,26%) minmax(0,1fr);gap:clamp(12px,2vw,28px)}
  .listen-list{min-width:0;gap:4px;max-height:74vh;overflow:auto;padding:4px}.listen-list .listen-meta{margin:0}
  .listen-root .listen-song{padding:12px 14px;border-color:transparent;overflow-wrap:anywhere}
  .listen-root .listen-song[aria-pressed=true]{background:var(--listen-soft);border-color:transparent;box-shadow:inset 3px 0 var(--listen-accent)}
  .listen-title{font-size:15px}.listen-detail{padding:clamp(14px,2vw,26px);overflow-wrap:anywhere}.listen-detail h2{font-size:clamp(21px,3vw,30px)}
  .listen-player{padding:16px;border-radius:14px;background:var(--listen-soft);margin:16px 0 12px}
  .listen-root audio{max-width:none;margin:10px 0 0}.listen-clock{font-size:13px;white-space:nowrap;font-variant-numeric:tabular-nums}
  .listen-track{display:flex;gap:6px 14px;align-items:center;justify-content:space-between;flex-wrap:wrap}
  .listen-root .listen-report-open{padding:9px 16px;background:var(--listen-accent);color:#fff;border:0;font-weight:600}.listen-report-open:hover{filter:brightness(.9)}
  .listen-disclosure{margin-top:14px;padding-block:8px;border-top:1px solid var(--listen-line)}.listen-root summary{cursor:pointer;padding-block:6px;font-weight:550}
  .listen-cues{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,155px),1fr));gap:7px;max-height:235px;overflow:auto;padding:4px;margin:10px -4px 0}
  .listen-cues button{text-align:left;display:grid;gap:2px;min-width:0;padding:9px 12px;overflow-wrap:anywhere}.listen-cues .listen-clock{opacity:.8;white-space:normal}
  .listen-cues button[aria-current=time]{background:var(--listen-soft);border-color:var(--listen-accent)}.listen-root button:disabled{cursor:not-allowed}
  .listen-report-player{position:sticky;top:-20px;z-index:1;background:var(--listen-dialog);padding:10px 0;border-bottom:1px solid var(--listen-line);margin-bottom:12px}
  .listen-report-player input[type=range]{accent-color:var(--listen-accent);padding:0;flex:1;min-width:70px;width:auto;cursor:pointer}
  .listen-root .listen-cell{padding:2px 8px;min-width:46px;color:inherit;background:var(--listen-soft);font-variant-numeric:tabular-nums}
  .listen-dialog-body,.listen-root .listen-picker,.listen-root .listen-picker>button,.listen-root .listen-actions{min-width:0;overflow-wrap:anywhere}
  .listen-dialog-body{container-type:inline-size}.listen-root .listen-dropdown{max-height:min(400px,47vh);width:min(530px,calc(100vw - 92px))}
  .listen-root :is(audio,summary):focus-visible{outline:2px solid var(--listen-accent);outline-offset:2px}
  @container (max-width:680px){.listen-layout{grid-template-columns:minmax(0,1fr)}.listen-list{max-height:176px}.listen-root .listen-song{padding:8px 12px}.listen-filter{width:100%;justify-content:space-between}.listen-filter select{min-width:0;max-width:68%}.listen-actions{width:100%}.listen-actions input{flex:1;min-width:90px}.listen-player{padding:10px}.listen-detail h2{font-size:22px}.listen-toolbar .listen-actions{width:auto}}
  @media(max-width:760px){.listen-report-player{top:-14px}}
  `,
].join('\n');
  function Field({label,value}){return h("div",{className:"listen-field"},h("b",null,label),value??"未记录");}
  function Modal({title,onClose,small=false,children}){
    const root=useRef(null),close=useRef(onClose);close.current=onClose;
    useEffect(()=>{
      const token={},previous=document.activeElement;dialogs.push(token);const node=root.current;
      const items=()=>Array.from(node?.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),summary,a[href],[tabindex="0"]')||[]).filter(e=>e.getClientRects().length);
      (node?.querySelector('[data-autofocus]')||items()[0]||node)?.focus();
      const key=e=>{if(dialogs[dialogs.length-1]!==token)return;if(e.key==="Escape"){e.preventDefault();e.stopImmediatePropagation();close.current();return;}if(e.key!=="Tab")return;const els=items(),first=els[0],last=els[els.length-1];if(!els.length){e.preventDefault();node?.focus();}else if(e.shiftKey&&(document.activeElement===first||!node.contains(document.activeElement))){e.preventDefault();last.focus();}else if(!e.shiftKey&&(document.activeElement===last||!node.contains(document.activeElement))){e.preventDefault();first.focus();}};
      document.addEventListener("keydown",key);return()=>{const i=dialogs.indexOf(token);if(i>=0)dialogs.splice(i,1);document.removeEventListener("keydown",key);if(previous?.isConnected)previous.focus();};
    },[]);
    return h("div",{className:"listen-overlay",onMouseDown:e=>{if(e.target===e.currentTarget)onClose();}},h("section",{role:"dialog","aria-modal":true,"aria-label":title,className:"listen-dialog"+(small?" listen-dialog-small":""),ref:root,tabIndex:-1},h("header",{className:"listen-dialog-head"},h("h2",null,title),h("button",{className:"listen-close","aria-label":"关闭"+title,onClick:onClose},"×")),h("div",{className:"listen-dialog-body"},children)));
  }
  function Artifact({item,player}){
    const [content,setContent]=useState(null),[error,setError]=useState("");
    const image=/\.(png|jpe?g|webp)$/i.test(item.name),table=/\.tsv$/i.test(item.name),readable=table||/\.(md|txt)$/i.test(item.name);
    useEffect(()=>{setContent(null);setError("");if(!readable)return;const ctrl=new AbortController();fetch(assetUrl(item.key),{credentials:"same-origin",signal:ctrl.signal}).then(async r=>{if(!r.ok)throw new Error("文件读取失败（HTTP "+r.status+"）");return r.text();}).then(v=>{if(!ctrl.signal.aborted)setContent(v);}).catch(e=>{if(!ctrl.signal.aborted)setError(e.message);});return()=>ctrl.abort();},[item.key,readable]);
    const link=h("a",{href:assetUrl(item.key),target:"_blank",rel:"noreferrer"},item.name+" ↗");
    if(image)return h("figure",{className:"listen-figure"},h("a",{href:assetUrl(item.key),target:"_blank",rel:"noreferrer"},h("img",{src:assetUrl(item.key),alt:item.name,loading:"lazy",onError:()=>setError("图片读取失败，可点文件名重试。")})),h("figcaption",null,link),error?h("p",{role:"alert",className:"listen-note listen-error"},error):null);
    const rows=table&&content!==null?content.replace(/^\uFEFF/,"").trimEnd().split(/\r?\n/).map(row=>row.split("\t")):[];
    const originalColumn=rows[0]?.findIndex(name=>name.trim()==='原曲秒')??-1;
    function cellValue(cell,j){
      const t=second(cell);
      return player&&j===originalColumn&&Number.isFinite(t)&&t>=0
        ?h('button',{className:'listen-cell',disabled:!(player.total>t),'aria-label':'定位到原曲 '+t+' 秒',onClick:()=>player.seek(t)},cell):cell;
    }
    return h("div",{className:"listen-artifact"},link,error?h("p",{role:"alert",className:"listen-note listen-error"},error):null,readable&&content===null&&!error?h("p",{className:"listen-muted"},"正在读取…"):null,
      table&&rows.length?h("div",{className:"listen-table-scroll",tabIndex:0,"aria-label":item.name+"，可横向和纵向滚动"},h("table",{className:"listen-table"},h("caption",{className:"listen-meta"},originalColumn>=0&&player?'逐秒数据 · 点击原曲秒定位':'逐秒数据'),h("thead",null,h("tr",null,rows[0].map((cell,i)=>h("th",{key:i,scope:"col"},cell)))),h("tbody",null,rows.slice(1).map((row,i)=>h("tr",{key:i},row.map((cell,j)=>h("td",{key:j},cellValue(cell,j)))))))):null,
      !table&&readable&&content!==null?h("pre",{className:"listen-report-text"},content):null);
  }
  function ReportView({report:r,player}){
    const linked=canSeekReport(r,player?.source)?player:null;
    const start=second(r.interval?.start);
    return h("section",{className:"listen-report-section"},h("h4",null,(kinds[r.kind]||r.kind)+" · "+date(r.createdAt)),r.stale?h("div",{className:"listen-note listen-warning"},"输入文件已变化，这份报告属于旧版本。"):null,
      r.status&&r.status!=="completed"?h("div",{className:"listen-note listen-warning"},"这次分析"+(r.status==="failed"?"失败":r.status==="cancelled"?"已取消":"尚未完成")+"。",r.error||""):null,
      r.interval?h("p",{className:"listen-meta"},"原曲区间："+r.interval.start+"–"+(r.interval.end??"结尾")+" 秒；片段从 0 计时，逐秒表保留原曲秒。"):null,
      linked&&Number.isFinite(start)&&start>=0?h('button',{disabled:!(linked.total>start),onClick:()=>linked.seek(start)},'定位原曲 '+cueTime(start)):null,
      linked?h(Cues,{report:r,player:linked}):null,
      !linked&&player?.source&&!r.stale?h('p',{className:'listen-meta'},'这份报告未匹配到当前原曲，仅供查阅。'):null,
      r.kind==='scan'&&r.measurements?h('p',{className:'listen-meta'},[duration(r.measurements.durationSec),Number.isFinite(r.measurements.estimatedBpm)?'估速 '+r.measurements.estimatedBpm.toFixed(1)+' BPM':null].filter(Boolean).join(' · ')):null,
      r.text?h("pre",{className:"listen-report-text"},r.text):null,(r.artifacts||[]).length?r.artifacts.map(item=>h(Artifact,{key:item.key,item,player:linked})):h("p",{className:"listen-muted"},"这份记录还没有图表文件。"),
      h("details",null,h("summary",{className:"listen-meta"},"输入文件与指纹"),h("div",{className:"listen-path"},r.input?.path||"未记录"),h("div",{className:"listen-path"},"SHA256 "+(r.input?.sha256||"未记录"))));
  }
  function History({song,onClose,onChange,player}){
    const [chosen,setChosen]=useState(""),[picker,setPicker]=useState(false),[query,setQuery]=useState(""),[action,setAction]=useState(null),[draft,setDraft]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState(""),[overrides,setOverrides]=useState({}),[recycle,setRecycle]=useState(null);
    const records=sortedRecords(song.records).filter(r=>!overrides[r.id]?.deleted).map(r=>({...r,...overrides[r.id]})),record=records.find(r=>r.id===chosen)||records[0],listed=matchingRecords(records,query);
    const closeAction=()=>{if(!busy){setAction(null);setError("");}};
async function openRecycle(){setAction("recycle");setError("");setRecycle(null);try{const r=await fetch("/api/dsh-listen/recycle",{credentials:"same-origin"});const v=await r.json();if(!r.ok||!v.ok)throw new Error(v.error||"回收目录读取失败（HTTP "+r.status+"）");setRecycle(Array.isArray(v.items)?v.items:[]);}catch(e){setRecycle([]);setError(e.message);}}
async function restoreItem(item){if(!item||busy)return;setBusy(true);setError("");try{await post("recycle-restore",{recycleId:item.id,confirmed:true});setOverrides({});setRecycle(list=>(list||[]).filter(x=>x.id!==item.id));setNotice("分析报告与记录标记已还原。");onChange();}catch(e){setError(e.message);}finally{setBusy(false);}}
    async function saveMarker(){if(!record||busy)return;setBusy(true);setError("");try{const result=await post("report-marker",{songId:song.id,recordId:record.id,marker:draft});setOverrides(old=>({...old,[record.id]:{marker:result.marker??draft.trim()}}));setAction(null);setNotice("标记已保存。");onChange();}catch(e){setError(e.message);}finally{setBusy(false);}}
    async function remove(){if(!record||busy)return;setBusy(true);setError("");try{await post("report-recycle",{songId:song.id,recordId:record.id,confirmed:true});setOverrides(old=>({...old,[record.id]:{deleted:true}}));setAction(null);setChosen("");setNotice("这次记录已放进回收目录，报告和标记至少保留 7 天。");onChange();}catch(e){setError(e.message);}finally{setBusy(false);}}
    return h(React.Fragment,null,h(Modal,{title:song.title+" · 分析报告和听感",onClose:()=>{if(!busy)onClose();}},
      player?.total?h('div',{className:'listen-track listen-report-player'},
        h('button',{onClick:player.toggle},player.playing?'暂停原曲':'播放原曲'),
        h('input',{type:'range',min:0,max:player.total,step:0.01,value:player.time,'aria-label':'原曲进度','aria-valuetext':duration(player.time),onChange:e=>player.seek(Number(e.target.value))}),
        h('span',{className:'listen-clock'},duration(player.time)+' / '+duration(player.total)),
        player.error?h('span',{role:'alert'},player.error):null):null,
      h("div",{className:"listen-toolbar"},h("div",{className:"listen-picker"},h("button",{"aria-expanded":picker,"aria-controls":"listen-record-options",disabled:!records.length,onClick:()=>setPicker(v=>!v)},record?date(record.createdAt)+" ▾":"暂无记录",h("div",{className:"listen-meta"},records.length+" 次 · 从旧到新")),h("button",{className:"listen-ghost",disabled:busy,onClick:openRecycle},"最近删的"),
        picker?h("div",{className:"listen-dropdown",id:"listen-record-options"},h("input",{type:"search",value:query,"aria-label":"筛选听歌记录",placeholder:"筛时间、来源、LRC 或标记",onChange:e=>setQuery(e.target.value)}),h("nav",{"aria-label":"听歌记录"},listed.map(r=>h("button",{key:r.id,className:"listen-record","aria-pressed":record?.id===r.id,onClick:()=>{setChosen(r.id);setPicker(false);setNotice("");}},h("strong",null,date(r.createdAt)),h("div",{className:"listen-meta"},conditionText(r))))),!listed.length?h("p",{className:"listen-muted"},"没有符合条件的记录。换个标记或来源试试。"):null):null),
        record?h("div",{className:"listen-actions"},h("button",{onClick:()=>{setDraft(record.marker||"");setError("");setAction("marker");}},"填写标记"),h("button",{className:"listen-danger",onClick:()=>{setError("");setAction("delete");}},"删除这次记录")):null),
      notice?h("p",{role:"status",className:"listen-status"},notice):null,
      record?h(React.Fragment,null,h("p",{className:"listen-meta"},conditionText(record)),record.stale?h("p",{className:"listen-note listen-warning"},"这次记录包含旧版本报告，查看时请核对音源。"):null,
        h("section",{className:"listen-report-section","aria-label":"分析报告"},h("h3",null,"分析报告"),(record.reports||[]).length?record.reports.map(report=>h(ReportView,{key:report.runId,report,player})):h("p",{className:"listen-muted"},"这次还没有保存分析报告。")),
        h("section",{className:"listen-report-section","aria-label":"听感"},h("h3",null,"听感"),(record.judgments||[]).length?record.judgments.map((j,i)=>h("div",{key:i},h("div",{className:"listen-judgment"},j.text),h("p",{className:"listen-meta"},date(j.at)))):h("p",{className:"listen-muted"},"这次还没有保存听感。听过后再写。"))):h("div",{className:"listen-empty"},"还没有听歌记录。每次分析会留下新的一份，听感等认真听过后再写。"),
      (song.legacyJudgments||[]).length?h("details",{className:"listen-report-section"},h("summary",null,"未关联某次记录的历史听感"),h("p",{className:"listen-meta"},"这些记录没有单次编号，保留原样供查阅。"),song.legacyJudgments.map((j,i)=>h("div",{key:i},h("p",{className:"listen-judgment"},j.text),h("div",{className:"listen-meta"},date(j.at))))):null),
      action==="marker"?h(Modal,{title:"给这次记录填写标记",small:true,onClose:closeAction},h("p",null,record?date(record.createdAt):""),h("label",null,"自定义标记",h("textarea",{className:"listen-marker-input",value:draft,maxLength:500,"data-autofocus":true,disabled:busy,placeholder:"例如：耳机听、现场版、想学副歌……",onChange:e=>setDraft(e.target.value)})),h("p",{className:"listen-meta"},"最多 500 字；保存后可在记录列表里按标记筛选。清空后保存可移除标记。"),error?h("p",{role:"alert",className:"listen-note listen-error"},error):null,h("div",{className:"listen-modal-actions"},h("button",{disabled:busy,onClick:closeAction},"取消"),h("button",{className:"listen-primary",disabled:busy,onClick:saveMarker},busy?"保存中…":"保存标记"))):null,
      action==="delete"?h(Modal,{title:"删除这次记录？",small:true,onClose:closeAction},h("p",null,record?date(record.createdAt):""),h("p",null,"本次分析报告和记录标记将一起移入回收目录。原始音频和曲目听感均不移动。仅在下次确认回收时清理已满 7 天且清单完整的条目。"),h("p",{className:"listen-meta"},record?conditionText(record):""),error?h("p",{role:"alert",className:"listen-note listen-error"},error):null,h("div",{className:"listen-modal-actions"},h("button",{disabled:busy,"data-autofocus":true,onClick:closeAction},"取消"),h("button",{className:"listen-danger",disabled:busy,onClick:remove},busy?"正在回收…":"确认删除这次记录"))):null,action==="recycle"?h(Modal,{title:"最近删的",small:true,onClose:closeAction},h("p",{className:"listen-meta"},"报告和记录标记一起还原。如有重名，整批拒绝还原。仅在下次确认回收时清理已满 7 天且清单完整的条目。"),error?h("p",{role:"alert",className:"listen-note listen-error"},error):null,recycle===null?h("p",{className:"listen-meta"},"正在读取…"):recycle.length?recycle.map(item=>h("div",{key:item.id,className:"listen-record-row"},h("div",null,h("div",null,date(item.recycledAt)),h("div",{className:"listen-meta"},((item.kinds||[]).map(k=>kinds[k]||k).join(" + ")||"报告")+" · 还剩 "+item.daysLeft+" 天")),h("button",{className:"listen-primary",disabled:busy,onClick:()=>restoreItem(item)},"还原"))):h("p",{className:"listen-muted"},"回收目录是空的。"),h("div",{className:"listen-modal-actions"},h("button",{disabled:busy,"data-autofocus":true,onClick:closeAction},"关掉"))):null);
  }
  function Learning({song}){
    const [voice,setVoice]=useState(""),[version,setVersion]=useState("");const rows=trainingRows(song),visible=filterTraining(rows,voice,version),options=key=>Array.from(new Set(rows.map(r=>r[key]).filter(Boolean))).sort((a,b)=>a.localeCompare(b,"zh-CN"));
    return h("section",{className:"listen-block"},h("div",{className:"listen-training-head"},h("h3",null,"学习记录"),h("label",{className:"listen-filter"},"嗓子",h("select",{"aria-label":"筛选学习记录的嗓子",value:voice,onChange:e=>setVoice(e.target.value)},h("option",{value:""},"全部嗓子"),options("voice").map(value=>h("option",{key:value,value},value)))),h("label",{className:"listen-filter"},"来源 / 版本",h("select",{"aria-label":"筛选学习记录的来源或版本",value:version,onChange:e=>setVersion(e.target.value)},h("option",{value:""},"全部来源 / 版本"),options("sourceVersion").map(value=>h("option",{key:value,value},value))))),h("div",{className:"listen-meta"},visible.length+" / "+rows.length+" 条；现有目录保存的学习记录。"),
      visible.length?visible.map((row,i)=>h("div",{key:row.id||i,className:"listen-training"},h(Field,{label:"状态",value:row.label+"（"+row.state+"）"}),h(Field,{label:"嗓子",value:row.voice}),h(Field,{label:"来源 / 版本",value:row.sourceVersion}),h("details",null,h("summary",null,"模型参数"),h(Field,{label:"模型",value:row.model}),h("p",{className:"listen-meta"},row.modelVersion)),h(Field,{label:"完成时间",value:date(row.endedAt)}))):h("div",{className:"listen-note"},"没有同时符合这两个条件的学习记录。",h("button",{onClick:()=>{setVoice("");setVersion("");}},"清除筛选")));
  }
  function Detail({song,onChange=()=>{}}){
    const [lyrics,setLyrics]=useState(""),[lyricError,setLyricError]=useState(""),[audioState,setAudioState]=useState(null),[history,setHistory]=useState(false);const source=song.audio.find(a=>a.kind==="source");
    useEffect(()=>{setLyrics("");setLyricError("");if(!song.lyrics.available)return;const ctrl=new AbortController();fetch(assetUrl(song.lyrics.key),{credentials:"same-origin",signal:ctrl.signal}).then(async r=>{if(!r.ok)throw new Error("歌词读取失败（HTTP "+r.status+"）");return r.text();}).then(v=>{if(!ctrl.signal.aborted)setLyrics(v);}).catch(e=>{if(!ctrl.signal.aborted)setLyricError(e.message);});return()=>ctrl.abort();},[song.id,song.version,song.lyrics.key]);
    useEffect(()=>{setTime(0);setTotal(0);setPlaying(false);setError('');if(!source){setAudioState(null);return;}const ctrl=new AbortController();let objectUrl=null;setAudioState({key:source.key,status:"loading"});fetch(assetUrl(source.key),{credentials:"same-origin",signal:ctrl.signal}).then(async r=>{if(!r.ok)throw new Error("原曲读取失败（HTTP "+r.status+"）");const blob=await r.blob();if(!blob.size)throw new Error("原曲文件为空");return blob;}).then(blob=>{if(ctrl.signal.aborted)return;objectUrl=URL.createObjectURL(blob);setAudioState({key:source.key,status:"ready",url:objectUrl});}).catch(e=>{if(!ctrl.signal.aborted)setAudioState({key:source.key,status:"error",message:e.message});});return()=>{ctrl.abort();if(objectUrl)URL.revokeObjectURL(objectUrl);};},[source?.key]);
    const ready=source&&audioState?.key===source.key&&audioState.status==="ready";
    const media=useRef(null),[time,setTime]=useState(0),[total,setTotal]=useState(0),[playing,setPlaying]=useState(false),[error,setError]=useState('');
    const seek=seconds=>{
      if(!ready||!seekOriginal(media.current,seconds)){setError('原曲还未就绪或位置超出时长。');return;}
      setTime(seconds);setError('');
    };
    const toggle=async()=>{
      const node=media.current;if(!node||!ready)return;
      setError('');
      try{if(node.paused)await node.play();else node.pause();}
      catch{if(media.current===node)setError('无法播放，请检查原曲或浏览器权限。');}
    };
    const player={source,time,total:ready?total:0,playing:ready&&playing,seek,toggle,error};
    const reports=song.reports||[],sections=reports.filter(r=>r.kind==='segments'&&canSeekReport(r,source)&&reportCues(r).length)
      .sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt))[0];
    const problem=audioState?.key===source?.key&&audioState?.status==='error';
    const onMetadata=e=>setTotal(Number.isFinite(e.currentTarget.duration)?e.currentTarget.duration:0);
    return h('article',{className:'listen-detail'},
      h('h2',null,song.title),
      h('div',{className:'listen-track'},h('span',{className:'listen-sub'},song.artist),
        h('span',{className:'listen-meta'},song.training.label+' · '+(song.lyrics.available?'本地歌词':'无本地歌词'))),
      h('section',{className:'listen-player','aria-label':'原曲试听'},
        h('div',{className:'listen-track'},h('strong',null,'原曲试听'),
          h('span',{className:'listen-clock'},source&&ready?duration(time)+' / '+duration(total||song.durationSec):duration(song.durationSec))),
        !source?h('p',{className:'listen-note listen-warning'},'没有可试听的原曲。可导入本地原曲。'):
          problem?h('div',{role:'alert',className:'listen-note listen-error'},audioState.message):
          !ready?h('p',{className:'listen-muted'},'正在载入原曲…'):
          h('audio',{key:source.key,ref:media,controls:true,preload:'metadata',src:audioState.url,'aria-label':song.title+' 原曲',
            onLoadedMetadata:onMetadata,onDurationChange:onMetadata,onTimeUpdate:e=>setTime(e.currentTarget.currentTime),
            onPlay:()=>{setPlaying(true);setError('');},onPause:()=>setPlaying(false),onEnded:()=>setPlaying(false),
            onError:()=>setAudioState({key:source.key,status:'error',message:'原曲无法解码或播放。'})}),
        error?h('p',{role:'alert'},error):null,
        sections&&ready?h(React.Fragment,null,h('div',{className:'listen-meta'},'最近一次分段 · 点击定位，保持当前播放状态'),h(Cues,{report:sections,player})):null),
      h('div',{className:'listen-track'},h('button',{className:'listen-report-open','aria-haspopup':'dialog',onClick:()=>setHistory(true)},'查看分析报告和听感'),
        h('span',{className:'listen-meta'},(song.records||[]).length+' 次听歌记录')),
      song.problems.length?h('details',{className:'listen-note listen-warning'},h('summary',null,'文件提示 · '+song.problems.length),song.problems.map((p,i)=>h('p',{key:i},p))):null,
      h('section',{className:'listen-block','aria-label':'机器测量'},h('div',{className:'listen-track'},h('strong',null,'机器测量'),
        h(Field,{label:'学歌插件估速',value:song.machine.estimatedBpm==null?'未测':song.machine.estimatedBpm+' BPM'}),h(Field,{label:'调性',value:song.machine.key||'未测'})),
        h('span',{className:'listen-meta'},'估速可能存在半拍或倍拍误差。')),
      h('details',{className:'listen-disclosure'},h('summary',null,song.lyrics.available?'歌词 · 展开本地 LRC':'歌词 · 暂无本地 LRC'),
        lyricError?h('div',{role:'alert',className:'listen-note listen-error'},lyricError):song.lyrics.available?h('pre',{className:'listen-lyrics'},lyrics||'正在读取…'):null,
        h(Field,{label:'来源',value:song.lyrics.origin}),h(Field,{label:'采用方式',value:song.lyrics.method}),
        h(Field,{label:'历史对词命中',value:Number.isFinite(song.lyrics.hit)?song.lyrics.hit.toFixed(3):'未记录'}),
        h('p',{className:'listen-meta'},'命中值来自学习时的歌词，当前文件可能已变化。')),
      h('details',{className:'listen-disclosure'},h('summary',null,'音源、版本与文件指纹'),
        h(Field,{label:'来源声明',value:song.source?.status==='fingerprint-matched'?'文件指纹匹配，来源链未独立核实 · '+song.source.origin:song.source?.status==='invalid'?'历史声明已失效，实际来源未核实':'未核实'}),
        source?h('div',{className:'listen-path'},source.file):null,
        song.source?.evidence?h('p',{className:'listen-meta'},song.source.evidence):null,
        song.source?.status==='invalid'&&song.source.declaredPath?h('div',{className:'listen-path'},'原声明路径 '+song.source.declaredPath):null,
        song.historicalSource?h('p',{className:'listen-meta'},'历史来源（未核实） ',/^https?:\/\//.test(song.historicalSource)?h('a',{href:song.historicalSource,target:'_blank',rel:'noreferrer'},song.historicalSource):song.historicalSource):null,
        h('div',{className:'listen-path'},'记录版本 SHA256 '+song.version),h('div',{className:'listen-path'},song.dir)),
      h(Learning,{key:song.id,song}),history?h(History,{song,player,onClose:()=>setHistory(false),onChange}):null);
  }
  function Library(){
    const [data,setData]=useState(null),[query,setQuery]=useState(""),[id,setId]=useState(""),[error,setError]=useState(""),[loading,setLoading]=useState(false),[revision,reload]=useState(0);
    useEffect(()=>{const ctrl=new AbortController();setLoading(true);setError("");fetch("/api/dsh-listen/library",{credentials:"same-origin",signal:ctrl.signal}).then(async r=>{const value=await r.json();if(!r.ok||!value.ok)throw new Error(value.error||"歌库读取失败（HTTP "+r.status+"）");return value;}).then(v=>{if(ctrl.signal.aborted)return;setData(v);setId(old=>v.songs.some(s=>s.id===old)?old:v.songs[0]?.id||"");}).catch(e=>{if(!ctrl.signal.aborted)setError(e.message);}).finally(()=>{if(!ctrl.signal.aborted)setLoading(false);});return()=>ctrl.abort();},[revision]);
    const q=query.trim().toLocaleLowerCase(),songs=(data?.songs||[]).filter(s=>[s.title,s.artist,s.songId,s.source?.origin,s.training.voice].join(" ").toLocaleLowerCase().includes(q)),song=songs.find(s=>s.id===id)||songs[0];
    return h("main",{className:"listen-root"},h("style",null,CSS),h("header",{className:"listen-head"},h("div",null,h("h1",null,"听歌 · 歌架"),h("p",{className:"listen-sub"},"试听原曲，按段回看分析和听感。")),h("div",{className:"listen-actions"},h("input",{type:"search",value:query,placeholder:"搜索歌名、歌手或嗓子","aria-label":"搜索歌曲",onChange:e=>setQuery(e.target.value)}),h("button",{onClick:()=>reload(v=>v+1),disabled:loading},loading?"读取中…":"刷新"))),error?h("div",{role:"alert",className:"listen-note listen-error"},error):null,data?.warnings?.length?h("details",{className:"listen-note listen-warning"},h("summary",null,"有 "+data.warnings.length+" 条文件提示"),data.warnings.map((w,i)=>h("p",{key:i},w))):null,h("div",{className:"listen-layout"},h("nav",{className:"listen-list","aria-label":"歌曲列表"},h("div",{className:"listen-meta"},loading&&!data?"正在读取歌库…":songs.length+" 首歌曲"),songs.map(s=>h("button",{className:"listen-song",key:s.id,"aria-pressed":song?.id===s.id,onClick:()=>setId(s.id)},h("div",{className:"listen-title"},s.title),h("div",{className:"listen-meta"},s.artist+" · "+duration(s.durationSec)),h("div",{className:"listen-meta"},[s.training.label,s.lyrics.available?"LRC":null].filter(Boolean).join(" · "))))),song?h(Detail,{key:song.id,song,onChange:()=>reload(v=>v+1)}):h("div",{className:"listen-detail"},loading?"正在读取…":query?"没有匹配的歌，换个词试试。":"歌架还没有歌曲。已有学歌目录会在这里出现。")));
  }
  function Icon(){return h("span",{"aria-hidden":true,style:{fontSize:20}},"♫");}
// 改编自 CixiSVesper 的声音分析实现，MIT 许可见 lib/sound/LICENSE。
  const SoundDetail=(()=>{

    const { useCallback } = React;

    const API = '/api/dsh-listen/sound';
    const CSS_ID = 'dsh-listen/section.css';
    const CSS = `
.sdt{max-width:760px;display:flex;flex-direction:column;gap:6px;color:var(--dsw-alias-label-primary)}
.sdt-detail summary{cursor:pointer;padding:8px 0;font-weight:550}.sdt-detail{overflow-wrap:anywhere}.sdt-detail select{max-width:100%;min-width:min(190px,100%)}.sdt-title{margin:0;font-size:16px;font-weight:500;line-height:24px}
.sdt-intro{color:var(--dsw-alias-label-tertiary);margin:0 0 4px;font-size:13px;line-height:20px}
.sdt-row{display:flex;justify-content:space-between;align-items:flex-start;gap:12px 20px;padding:10px 0;border-bottom:.5px solid var(--dsw-alias-border-l2);flex-wrap:wrap}
.sdt-row:last-child{border-bottom:none}
.sdt-label{font-size:13px;line-height:19px}
.sdt-hint{color:var(--dsw-alias-label-tertiary);margin-top:3px;font-size:11.5px;line-height:17px}
.sdt-select{background:transparent;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;color:var(--dsw-alias-label-primary);font-size:12.5px;height:28px;padding:0 8px;min-width:190px;outline:none}
.sdt-select:focus-visible{border-color:var(--dsw-alias-brand-primary)}
.sdt-warn{margin-top:10px;padding:8px 10px;border-radius:6px;font-size:12.5px;line-height:18px;background:rgba(255,176,32,.12);border:1px solid rgba(255,176,32,.35);color:#ffb020}
.sdt-ok{color:#3fb950}
.sdt-actions{margin-top:14px;display:flex;gap:8px;align-items:center}
.sdt-btn{background:var(--dsw-alias-brand-primary);color:#fff;border:none;border-radius:6px;font-size:13px;height:30px;padding:0 14px;cursor:pointer}
.sdt-btn:disabled{opacity:.5;cursor:default}
.sdt-btn2{background:transparent;color:var(--dsw-alias-label-primary);border:1px solid var(--dsw-alias-border-l2)}
.sdt-dirty{font-size:12.5px;color:#ffb020}
.sdt-err{margin-top:10px;color:#f85149;font-size:12.5px;white-space:pre-wrap}
`;

    function injectCss() {
      if (document.getElementById(CSS_ID)) return;
      const el = document.createElement('style');
      el.id = CSS_ID;
      el.textContent = CSS;
      document.head.appendChild(el);
    }

    const DEVICE_OPTS = [
      ['auto', '自动（显存 ≥ 4 GB 用 GPU，否则 CPU）'],
      ['gpu', '优先 GPU（显存不足自动使用 CPU）'],
      ['cpu', '只用 CPU（最稳，最慢）'],
    ];
    const SEP_OPTS = [
      ['auto', '自动（ONNX → Demucs → HPSS）'],
      ['onnx', 'MDX-Net ONNX（不需要 torch）'],
      ['demucs', 'Demucs（需要 torch，GPU 时更快）'],
      ['hpss', 'HPSS（基础分离，无需额外模型）'],
      ['none', '不分离（直接分析原音频）'],
    ];
    const MODEL_OPTS = [['tiny', 'tiny'], ['base', 'base'], ['small', 'small'], ['medium', 'medium（1.46 GB）'], ['large-v3', 'large-v3（2.95 GB，可选）']];

    function Row({ label, hint, children }) {
      return h('div', { className: 'sdt-row' },
        h('div', null,
          h('div', { className: 'sdt-label' }, label),
          hint ? h('div', { className: 'sdt-hint' }, hint) : null),
        children);
    }

    function SoundTrySection() {
      const [cfg, setCfg] = useState(null);
      const [saved, setSaved] = useState(null);
      const [meta, setMeta] = useState(null);
      const [busy, setBusy] = useState('');
      const [err, setErr] = useState('');
      const [out, setOut] = useState('');

      const load = useCallback(async () => {
        setBusy('load'); setErr('');
        try {
          const r = await fetch(`${API}/settings`, { credentials: 'same-origin' });
          const j = await r.json();
          if (!r.ok || !j.ok) throw new Error(j.error || '读取失败');
          setCfg(j.config); setSaved(j.config); setMeta(j);
        } catch (e) { setErr(String(e.message || e)); }
        finally { setBusy(''); }
      }, []);

      useEffect(() => { injectCss(); load(); }, [load]);

      const save = useCallback(async () => {
        setBusy('save'); setErr(''); setOut('');
        try {
          const r = await fetch(`${API}/settings`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(cfg),
          });
          const j = await r.json();
          if (!r.ok || !j.ok) throw new Error(j.error || '保存失败');
          setCfg(j.config); setSaved(j.config); setMeta(j);
          setOut('已保存，下次分析生效。');
        } catch (e) { setErr(String(e.message || e)); }
        finally { setBusy(''); }
      }, [cfg]);

      if (!cfg) {
        return h('div', { className: 'sdt' },
          h('h3', { className: 'sdt-title' }, '声音分析'),
          err ? h('div', { className: 'sdt-err' }, err) : h('div', { className: 'sdt-hint' }, '读取中…'));
      }

      const dirty = saved && JSON.stringify(cfg) !== JSON.stringify(saved);
      const vram = meta?.vram;
      const eff = meta?.effective;
      const set = (k) => (e) => setCfg({ ...cfg, [k]: e.target.value });

      return h('div', { className: 'sdt' },
        h('h3', { className: 'sdt-title' }, '声音分析'),
        h('p', { className: 'sdt-intro' }, '本地分析节奏、旋律、和弦与结构。转写需要另备模型。'),

        h('details', {className:'sdt-detail'},h('summary', null, '分析参数和设备诊断'),
        h(Row, { label: '推理设备', hint: '显存小于 4 GB 时 GPU 不可用，会自动使用 CPU。' },
          h('select', { className: 'sdt-select', 'aria-label': '推理设备', value: cfg.device, onChange: set('device'), disabled: !!busy },
            DEVICE_OPTS.map(([v, t]) => h('option', { key: v, value: v }, t)))),

        h(Row, { label: '分离后端', hint: 'MDX-Net 需要 ONNX 运行库和模型，Demucs 需要 torch 和本地权重。' },
          h('select', { className: 'sdt-select', 'aria-label': '分离后端', value: cfg.separator, onChange: set('separator'), disabled: !!busy },
            SEP_OPTS.map(([v, t]) => h('option', { key: v, value: v }, t)))),

        h(Row, { label: '转写模型', hint: 'medium 已够用；large-v3 需另备本地模型。' },
          h('select', { className: 'sdt-select', 'aria-label': '转写模型', value: cfg.model, onChange: set('model'), disabled: !!busy },
            MODEL_OPTS.map(([v, t]) => h('option', { key: v, value: v }, t)))),

        h(Row, { label: '检测到的 GPU' },
          h('div', { className: vram === null ? 'sdt-hint' : 'sdt-ok' },
            vram === null ? '未检测到 NVIDIA 显卡' : `${vram} GB 显存 · 预计使用 ${eff === 'gpu' ? 'GPU' : 'CPU'}`)),

        meta?.warning ? h('div', { className: 'sdt-warn' }, meta.warning) : null,

        h('div', { className: 'sdt-actions' },
          h('button', { className: 'sdt-btn', onClick: save, disabled: !!busy || !dirty },
            busy === 'save' ? '保存中…' : '保存'),
          h('button', { className: 'sdt-btn sdt-btn2', onClick: load, disabled: !!busy }, '重新读取'),
          dirty ? h('span', { className: 'sdt-dirty' }, '● 有改动还没保存') : null),

        err ? h('div', { className: 'sdt-err' }, err) : null,
        out ? h('div', { className: 'sdt-hint' }, out) : null,
        meta?.configPath ? h('div', { className: 'sdt-hint' }, `配置文件 ${meta.configPath}`) : null));
    }


    const OWN = 'dsh-listen';

    /**
     * 插件详情页（插件 → 已安装 → 点进来）的 subject 形状：
     *   { kind: 'bundle' | 'row' | 'package', name, version, spec, pkg? }
     * 契约要求：不是自己负责的页面就返回 null，否则这个区块会挂到所有插件上。
     */
    function isOwnSubject(subject) {
      if (!subject) return false;
      const bag = [
        subject.name, subject.spec, subject.key, subject.id,
        subject.pkg?.name, subject.pkg?.spec,
      ].filter(Boolean).map(String).join(' ');
      return bag.split(/\s+/).some(s => s === OWN || s.startsWith(OWN + "@"));
    }

    function SoundTryDetailSection(props) {
      if (!isOwnSubject(props?.subject)) return null;
      return h(SoundTrySection, null);
    }


    return SoundTryDetailSection;
  })();
  function apply(ctx){const slots=ctx.slots||ctx.get?.("slots");if(slots?.inject&&slots?.register){slots.inject("plugins.detail.section",()=>slots.register({name:"plugins.detail.section",id:"listen-sound-detail",order:100,label:()=>"声音分析"},SoundDetail));slots.inject("main",()=>slots.register({name:"main",key:PANEL},Library));slots.inject("sidebar.panellist",()=>slots.register({name:"sidebar.panellist",id:PANEL,order:4,label:()=>"听歌"},Icon));}ctx.inject?.(["betterSidebar"],scope=>{if(!scope.betterSidebar?.registerTab)return;scope.effect(()=>scope.betterSidebar.registerTab({id:PANEL+":library",title:()=>"听歌",description:()=>"歌架、音源与分析记录",icon:()=>h(Icon),order:41,single:true,component:props=>props?.visible===false?null:h(Library)}),"dsh-listen 歌架");});}
  return {name:PANEL,inject:["slots"],apply,__test:{Library,Detail,History,Learning,Artifact,ReportView,Cues,reportCues,seekOriginal,canSeekReport,cueTime,duration,date,sortedRecords,matchingRecords,conditionText,filterTraining,trainingRows}};
}});

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const loadPlugin=async()=>{
  const states=[],effects=[];
  let cursor=0;
  const React={
    Fragment:Symbol('Fragment'),
    createElement:(type,props,...children)=>({type,props:props||{},children}),
    useState:(initial)=>{
      const i=cursor++;
      if(!(i in states))states[i]=initial;
      return [states[i],next=>{states[i]=typeof next==='function'?next(states[i]):next;}];
    },
    useRef(initial){const i=cursor++;return states[i]??={current:initial};},
    useEffect:fn=>effects.push(fn)
  };
  const issued=[],revoked=[];
  const objectUrls={
    createObjectURL:blob=>{assert.equal(blob.size,4);issued.push('blob:original');return 'blob:original';},
    revokeObjectURL:url=>revoked.push(url)
  };
  let calls=0,plugin;
  const context={
    window:{__ModuleLoader__:{load:p=>{plugin=p.factory(()=>React)}}},
    URL:objectUrls,AbortController,
    fetch:async (_url,options)=>{
      calls++;assert.equal(options.credentials,'same-origin');
      return {ok:true,blob:async()=>new Blob(['test'],{type:'audio/mpeg'}),text:async()=> '\uFEFF秒\t原曲秒\n0\t42.125\n1\t43\n2\t\n'};
    }
  };
  vm.runInNewContext(await readFile(new URL('../lib/client.js',import.meta.url),'utf8'),context);
  return {plugin,React,cursor:()=>cursor,reset:()=>{cursor=0;effects.length=0;},effects,objectUrls,issued,revoked,count:()=>calls};
};

test('详情页只播原曲，听感挪到「分析报告和听感」浮层里', async()=>{
  const {plugin,effects,revoked,issued,count,reset}=await loadPlugin();
  const song={
    id:'song',version:'v1',title:'测试',artist:'未记',durationSec:60,
    audio:[{kind:'source',key:'source-key',sha256:'source-hash',file:'orig.mp3',source:null},
      {kind:'mix',key:'mix-key',sha256:'mix-hash',file:'mix.mp3'}],
    lyrics:{available:false,key:null,origin:'未记',method:'未记',hit:null},
    problems:[],training:{label:'已学',state:'done',voice:'未记',model:'未记',modelVersion:'未记'},
    source:{status:'unverified'},machine:{estimatedBpm:null},
    judgments:[{audioSha256:'source-hash',text:'原曲听感',at:'今天'},
      {audioSha256:'mix-hash',text:'演唱版听感',at:'昨天'}],
    records:[{id:'rec-1',createdAt:'2024-01-07T04:30:00.000Z',conditions:{source:'本地音源',hasLocalLrc:true},marker:'',
      stale:false,reports:[],judgments:[{text:'原曲听感',at:'2024-01-07T04:50:00.000Z'}]}],
    legacyJudgments:[],reports:[]
  };
  const render=()=>{reset();return plugin.__test.Detail({song});};
  const walk=node=>{
    if(Array.isArray(node))return node.flatMap(walk);
    if(!node||typeof node!=='object')return [];
    return [node,...(node.children||[]).flatMap(walk)];
  };
  const first=render();
  assert.equal(walk(first).filter(x=>x.type==='audio').length,0);
  assert.equal(effects.length,2);
  const dispose=effects[1]();
  await new Promise(resolve=>setTimeout(resolve,0));
  const nodes=walk(render());
  const audios=nodes.filter(x=>x.type==='audio');
  assert.equal(audios.length,1);
  assert.equal(audios[0].props.src,'blob:original');
  assert.equal(audios[0].props.controls,true);
  assert.equal(audios[0].props.preload,'metadata');
  assert.equal(audios[0].props.autoPlay,undefined);
  assert.equal(count(),1);
  // 报告和听感不再铺在详情页，只有一个按钮开着它。
  const historyButton=nodes.find(x=>x.children?.includes('查看分析报告和听感'));
  assert.equal(historyButton.props['aria-haspopup'],'dialog');
  assert.ok(nodes.some(x=>x.type==='details'&&!x.props.open));
  const media={currentTime:0,duration:60,paused:true,play(){this.paused=false;},pause(){this.paused=true;}};
  const audio=audios[0].props;
  audio.ref.current=media;
  audio.onLoadedMetadata({currentTarget:media});
  historyButton.props.onClick();
  const player=walk(render()).find(n=>n.type===plugin.__test.History).props.player;
  assert.equal(player.total,60);
  player.seek(13.25);
  assert.equal(media.currentTime,13.25);
  assert.equal(media.paused,true);
  await player.toggle();
  assert.equal(media.paused,false);
  media.currentTime=45;
  audio.onTimeUpdate({currentTarget:media});
  assert.ok(walk(render()).some(n=>n.children?.includes('0:45 / 1:00')));
  await player.toggle();
  assert.equal(media.paused,true);
  assert.ok(!nodes.some(x=>x.children?.includes('原曲听感')));
  assert.ok(!nodes.some(x=>x.children?.includes('演唱版听感')));
  // 机器测量留在外面：学歌之前要扫一眼。
  assert.ok(nodes.some(x=>x.children?.includes('机器测量')));
  const fieldLabels=nodes.map(x=>x.props?.label).filter(Boolean);
  assert.ok(fieldLabels.includes('学歌插件估速'));
  assert.ok(fieldLabels.includes('调性'));
  // 学习记录旁边那两个筛选栏（Learning 是组件引用，得单独渲染）。
  reset();
  const learning=walk(plugin.__test.Learning({song}));
  const selects=learning.filter(x=>x.type==='select');
  assert.equal(selects.length,2);
  assert.deepEqual(selects.map(s=>s.props['aria-label']),['筛选学习记录的嗓子','筛选学习记录的来源或版本']);
  dispose();
  assert.deepEqual(revoked,issued);
});

test('记录按旧到新排，条件文字写清来源、LRC 和自定义标记', async()=>{
  const {plugin}=await loadPlugin();
  const {sortedRecords,conditionText,trainingRows,matchingRecords}=plugin.__test;
  const records=[
    {id:'b',createdAt:'2024-01-08T02:00:00.000Z',conditions:{source:'本地音源',hasLocalLrc:true}},
    {id:'a',createdAt:'2024-01-07T02:00:00.000Z',conditions:{source:'本地音源',hasLocalLrc:false}}
  ];
  assert.deepEqual(sortedRecords(records).map(r=>r.id),['a','b']);
  assert.equal(conditionText({conditions:{source:'本地音源',hasLocalLrc:false}}),'本地音源 · 无本地 LRC');
  assert.equal(conditionText({conditions:{source:'本地音源',hasLocalLrc:null}}),'本地音源 · 当时 LRC 未记录');
  assert.equal(conditionText({conditions:{source:'本地音源',hasLocalLrc:true},marker:'耳机听'}),'本地音源 · 有本地 LRC · 标记：耳机听');
  assert.deepEqual(matchingRecords(records,'标记').map(r=>r.id),[]);
  const rows=trainingRows({training:{label:'已学',state:'done',voice:'voice-demo',model:'m',modelVersion:'mv',endedAt:1},version:'0123456789abcdef',source:{origin:'本地音源'}});
  assert.equal(rows[0].sourceVersion,'本地音源 · 版本 01234567');
  assert.equal(rows[0].voice,'voice-demo');
});

test('分段保留真实秒数和空档，拒绝猜测旧报告、倒序或非法秒数',async()=>{
  const {plugin}=await loadPlugin();
  const {reportCues,canSeekReport,seekOriginal,cueTime,Cues}=plugin.__test;
  const source={kind:'source',sha256:'abcdef'};
  const report={kind:'segments',input:{sha256:'abcdef'},measurements:{sections:[
    {a:0,b:3.5,name:'前奏'},{a:42.125,b:50,name:'副歌'}
  ]}};
  assert.equal(canSeekReport(report,source),true);
  assert.equal(canSeekReport({...report,stale:true},source),false);
  assert.equal(canSeekReport({...report,status:'failed'},source),false);
  assert.equal(canSeekReport(report,{...source,kind:'mix'}),false);
  assert.equal(canSeekReport(report,{...source,sha256:'changed'}),false);
  assert.equal(canSeekReport({input:{}},{kind:'source'}),false);
  assert.equal(reportCues(report)[1].start,42.125);
  assert.equal(cueTime(42.125),'0:42.125');
  assert.equal(cueTime(59.9999),'1:00');
  assert.equal(reportCues({kind:'segments',text:'副歌 / 36.33'}).length,0);
  assert.equal(reportCues({kind:'scan',measurements:{blocks:[{start:10,end:20}]}})[0].start,10);
  for(const a of [null,'',NaN,Infinity,-1,2,50]){
    const r={kind:'segments',measurements:{sections:[{a:0,b:3.5},{a,b:50}]}};
    assert.equal(reportCues(r).length,0);
  }
  const media={duration:60,currentTime:1};
  const player={time:45,total:60,seek:t=>seekOriginal(media,t)};
  const rows=Cues({report,player}).children.flat();
  assert.equal(rows[1].props['aria-current'],'time');
  rows[1].props.onClick();
  assert.equal(media.currentTime,42.125);
  for(const t of [NaN,-1,Infinity,60,61])assert.equal(seekOriginal(media,t),false);
  assert.equal(seekOriginal(null,0),false);
  assert.equal(media.currentTime,42.125);
});

test('逐秒表只让原曲秒跳转，片段秒和缺失值保持普通文本',async()=>{
  const {plugin,effects,reset}=await loadPlugin();
  const clicks=[],item={key:'test',name:'seconds.tsv'};
  const walk=n=>Array.isArray(n)?n.flatMap(walk):!n?.type?[]:[n,...n.children.flatMap(walk)];
  const render=player=>{reset();return walk(plugin.__test.Artifact({item,player})).filter(n=>n.type==='button');};
  render();const cleanup=effects[0]();
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(render().length,0);
  const choices=render({total:43,seek:t=>clicks.push(t)});
  assert.equal(choices.length,2);
  choices[0].props.onClick();
  assert.deepEqual(clicks,[42.125]);
  assert.equal(choices[1].props.disabled,true);
  cleanup();
});

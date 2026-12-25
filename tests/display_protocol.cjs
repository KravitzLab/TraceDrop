// Run with Node 22+ from any directory. The actual inline client runs with in-memory
// storage, local fetches and a recording canvas. No browser profile or network is used.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const source = html.split('<script>')[1].split('</script>')[0];
const elements = new Map(), storage = new Map();
const noop = () => {};
let points = [];
const ctx = {
  beginPath(){ points=[]; }, moveTo(x,y){ points.push([x,y]); },
  lineTo(x,y){ points.push([x,y]); }, stroke:noop, clearRect:noop, clip:noop,
  rect:noop, save:noop, restore:noop, setTransform:noop
};
function element(id){
  if(!elements.has(id)) elements.set(id, {
    hidden:false, disabled:true, style:{setProperty:noop}, clientWidth:364, clientHeight:166,
    addEventListener:noop, setAttribute:noop, append:noop, getContext:()=>ctx
  });
  return elements.get(id);
}
const client = vm.createContext({
  document:{getElementById:element,addEventListener:noop,createElement:element,createElementNS:element},
  window:{devicePixelRatio:1}, localStorage:{
    getItem:k=>storage.get(k)??null, setItem:(k,v)=>storage.set(k,v)
  },
  console,performance,crypto,atob,Blob,Response,DecompressionStream,TextDecoder,
  requestAnimationFrame:noop,cancelAnimationFrame:noop,setTimeout:noop,clearTimeout:noop,
  ResizeObserver:class {observe(){}},
  fetch:async file=>new Response(fs.readFileSync(path.join(root,file)))
});
const run = code=>vm.runInContext(code,client);
const close = (a,b)=>assert.ok(Math.abs(a-b)<1e-9, a+' != '+b);
async function test(){
  await run(source);
  assert.equal(element('go').disabled,false);
  assert.equal(run('realBank.length'),562);
  assert.equal(run('simBank.length'),240);
  assert.equal(run('Object.keys(fpMetrics).length'),802);
  const render=run(`t=>{
    trace=t;
    currentWindow={start_s:isSim(t.trace_id)?0:90,duration_s:120};
    currentDisplay=prepareDisplay(t,currentWindow);
    draw();
    return rowFor(t.trace_id,'right',120,'keyboard');
  }`);
  let n=0, short=0, low=Infinity, high=-Infinity;
  for(const t of run('bank')){
    const before=JSON.stringify(t);
    const row=render(t), d=row.display;
    assert.equal(row.protocol_version,'34');
    assert.equal(row.snippet_id,t.trace_id+(t.trace_id.startsWith('SIM')?':0-120':':90-210'));
    if(t.trace_id.startsWith('SIM')){
      assert.equal(row.simulation.display_clipped_fraction,t.display_clipped_fraction);
      assert.equal(row.simulation.score,t.score);
      assert.equal(row.simulation.model,'td-sim-v2');
      assert.equal(row.simulation.normalization,'whole_window_z');
    }else assert.equal(row.simulation,undefined);
    assert.equal(d.display_renderer,'window-z-linear-v1');
    assert.equal(d.display_min,-6);
    assert.equal(d.display_max,13);
    assert.equal(d.display_clipped_fraction,0);
    assert.equal(d.display_flat,false);
    assert.equal(JSON.stringify(t),before);
    const start=t.trace_id.startsWith('SIM')?0:90;
    const times=t.z.map((_,i)=>t.offset_s+i*t.sample_interval_s);
    const samples=t.z.filter((_,i)=>times[i]>=start&&times[i]<start+120);
    const visible=times.filter(v=>v>=start&&v<start+120);
    const mean=samples.reduce((s,x)=>s+x,0)/samples.length;
    const sd=Math.hypot(...samples.map(x=>x-mean))/Math.sqrt(samples.length);
    close(d.display_center,mean);
    close(d.display_divisor,sd);
    assert.equal(d.display_n,samples.length);
    assert.equal(points.length,samples.length);
    if(samples.length===1199)short++;
    for(const [i,[x,y]] of points.entries()){
      const z=(samples[i]-mean)/sd;
      close(x,2+(visible[i]-start)*3);
      close(y,163-(z+6)*160/19);
      low=Math.min(low,z);high=Math.max(high,z);
      n++;
    }
  }
  assert.equal(short,63);
  assert.equal(n,962337);
  console.log('802 windows,',n,'canvas points, range',low,high);
  const scale=run('z=>prepareDisplay({z,offset_s:0,sample_interval_s:1},{start_s:0,duration_s:120})');
  assert.ok(scale([.1,.1,.1]).values.every(x=>x===0));
  assert.equal(scale([0,0]).metadata.display_flat,true);
  assert.equal(scale([...Array(100).fill(0),-1]).metadata.display_clipped_fraction,1/101);
  for(const invalid of [[],[1,null],[NaN],[Infinity]])assert.throws(()=>scale(invalid));
  const old=Array.from({length:12},(_,i)=>({
    trace_id:'FP'+String(i+1).padStart(4,'0'),protocol_version:i?'33':'32',
    snippet_start_s:90,snippet_duration_s:120,trial_type:'new',outcome:'right'
  }));
  old.push({trace_id:'SIM20392',protocol_version:'33',snippet_start_s:0,snippet_duration_s:120,
    outcome:'left',trial_type:'new',simulation:{model:'td-sim-v2',normalization:'whole_window_z',
      score:null,display_clipped_fraction:0.0075}});
  const saved={id:'example',participant:'test',order:[...old.map(r=>r.trace_id),'FP0001'],
    windows:old.map(r=>({start_s:r.snippet_start_s,duration_s:120})),rows:old,
    hybrid:{version:2,start:0,block:1,slots:['repeat']}};
  storage.set('tracedrop-v1-session',JSON.stringify(saved));
  storage.set('tracedrop-v1-history',JSON.stringify([{id:'legacy',participant:'test',rows:[{trace_id:'FP0001',outcome:'left'}]},saved]));
  run('launchGame()');
  assert.equal(run('session.hybrid.start'),old.length);
  assert.equal(run('eligibleRepeat(session)'),null);
  assert.equal(run('session.hybrid.slots.filter(x=>x==="real").length'),2);
  assert.equal(run('session.hybrid.slots.filter(x=>x==="simulated").length'),8);
  assert.equal(run('currentWindow.trial_type'),'new');
  run("finish('right','keyboard',321)");
  const latest=JSON.parse(storage.get('tracedrop-v1-session'));
  assert.deepEqual(latest.rows.slice(0,-1),old);
  assert.deepEqual(JSON.parse(storage.get('tracedrop-v1-history'))[0].rows,[{trace_id:'FP0001',outcome:'left'}]);
  assert.equal(latest.rows.at(-1).protocol_version,'34');
  assert.equal(latest.rows.at(-1).display.display_clipped_fraction,0);
  const lines=run('csvFor(session)').trim().split('\r\n');
  assert.ok(lines[0].endsWith('display_clipped_fraction,display_flat'));
  for(const line of lines.slice(1,-1))assert.ok(line.endsWith(',""'.repeat(9)));
  assert.ok(lines.at(-2).includes('"td-sim-v2"')&&lines.at(-2).includes('"0.0075"'));
  assert.ok(lines.at(-1).includes('"window-z-linear-v1","window_z_population"'));
  assert.ok(lines.at(-1).endsWith(',"0","false"'));
  run('session=restore();initHybrid(session)');
  assert.equal(run('session.hybrid.start'),old.length);
  run("for(let i=0;i<9;i++){newTrial();finish('no_response','timeout',3000)}");
  const repeat=run('eligibleRepeat(session)');
  assert.equal(repeat.trial,old.length+1);
  assert.equal(repeat.id,latest.rows.at(-1).trace_id);
  run("session.hybrid.block=1;session.hybrid.slots=['repeat'];newTrial()");
  assert.equal(run('currentWindow.trial_type'),'repeat');
  assert.equal(run('currentWindow.repeat_lag_trials'),10);
  assert.equal(JSON.stringify(run('currentDisplay.metadata')),JSON.stringify(latest.rows.at(-1).display));
  console.log('Flat, invalid, clipping, saved sessions, export, schedule and repeat checks passed.');
}
test().catch(error=>{console.error(error);process.exitCode=1;});

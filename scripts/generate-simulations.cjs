// Reproducible TraceDrop synthetic bank v1. Run with pinned FPViz engine.js and numerics.js beside this file.
const fs=require('node:fs'),zlib=require('node:zlib');require('./numerics.js');const {createEngine}=require('./engine.js');
const VERSION='td-sim-v1',ENGINE='2da12015576b11c8ae6456d02de33d786fa431e1',HZ=10,N=1200,REPS=6;
const FACTORS={
 transient_amp_pct:[.35,.8,1.5,3],transient_rate_per_min:[4,8,15,25],
 rise_time_s:[.1,.2,.35,.6],decay_rise_ratio:[1,2,4,6],negative_event_fraction:[0,.05,.15,.45],
 white_noise_pct:[.02,.06,.2,.6],colored_noise_pct:[0,.03,.1,.35],colored_noise_tau_s:[.3,1,3,8],
 motion_amp_pct:[0,.1,.35,1.2],motion_rate_per_min:[0,2,5,12],
 reference_neural_leakage:[0,.03,.12,.4],bleach_pct:[0,1,4,10],baseline_drift_pct:[0,.05,.2,.7]
};
const keys=Object.keys(FACTORS);
function rng(seed){let x=seed>>>0;return()=>{x=(x+0x6D2B79F5)>>>0;let t=x;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;};}
function shuffle(a,r){a=a.slice();for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]];}return a;}
function gaussian(r){return Math.sqrt(-2*Math.log(Math.max(1e-12,r())))*Math.cos(2*Math.PI*r());}
function mul(a,b){let x=0;for(let i=0;i<2;i++){if(b&1)x^=a;b>>=1;a<<=1;if(a&4)a^=7;}return x;}
const cols=[];for(let b=0;b<4;b++)for(let c=0;c<4;c++)cols.push([1,b,c]);for(let c=0;c<4;c++)cols.push([0,1,c]);cols.push([0,0,1]);
function design(){const r=rng(193401),out=[];for(let block=0;block<REPS;block++){const c=shuffle(cols,r).slice(0,keys.length);const perms=keys.map(()=>shuffle([0,1,2,3],r));for(let a=0;a<64;a++){const v=[a>>4,(a>>2)&3,a&3];const p=Object.fromEntries(keys.map((k,i)=>[k,FACTORS[k][perms[i][mul(c[i][0],v[0])^mul(c[i][1],v[1])^mul(c[i][2],v[2])]]]));out.push({trace_id:'SIM'+String(block*64+a+1).padStart(4,'0'),seed:812309+block*64+a,design_block:block+1,params:p});}}return out;}
function moments(a){const m=a.reduce((s,x)=>s+x,0)/a.length;const sd=Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/a.length);return [m,sd];}
function standardized(a){const [m,s]=moments(a);return a.map(x=>(x-m)/Math.max(s,1e-12));}
function corr(a,b){const x=standardized(a),y=standardized(b);return x.reduce((s,v,i)=>s+v*y[i],0)/x.length;}
function events(r,rate,amp,signFraction,rise,decay){
 const out=new Float64Array(N);if(!rate||!amp)return {out,count:0};let count=0;
 // Poisson event times with 15 s prehistory to avoid an artificial zero baseline at onset.
 let t=-15;while(true){t+=-Math.log(Math.max(1e-12,r()))*60/rate;if(t>=120)break;const a=amp*Math.exp(.3*gaussian(r)-.045)*(r()<signFraction?-1:1);
 if(t>=0)count++;
 // Piecewise rise to peak then exponential decay. The latent waveform is normalized to unit peak.
 const peak=t+rise;const lo=Math.max(0,Math.floor(t*HZ)),hi=Math.min(N,Math.ceil((peak+decay*8)*HZ));for(let i=lo;i<hi;i++){const s=i/HZ-t;if(s<0)continue;out[i]+=a*(s<=rise?(1-Math.exp(-3*s/rise))/(1-Math.exp(-3)):Math.exp(-(s-rise)/decay));}}
 return {out,count};
}
function build(d){const r=rng(d.seed),p=d.params;
 const sig=events(r,p.transient_rate_per_min,p.transient_amp_pct,p.negative_event_fraction,p.rise_time_s,p.rise_time_s*p.decay_rise_ratio);
 const mot=events(r,p.motion_rate_per_min,p.motion_amp_pct,.5,.12,.55);
 let color=gaussian(r),refcolor=gaussian(r);const alpha=Math.exp(-1/(HZ*p.colored_noise_tau_s)),beta=Math.sqrt(1-alpha*alpha),phase=r()*2*Math.PI;
 let csv='TimeStamp,CH1-470,CH1-410\n';
 for(let i=0;i<N;i++){let t=i/HZ;const bleach=p.bleach_pct*(1-Math.exp(-t/50))/(1-Math.exp(-120/50));color=alpha*color+beta*gaussian(r);refcolor=.97*refcolor+Math.sqrt(1-.97**2)*gaussian(r);
 const slow=p.baseline_drift_pct*Math.sin(2*Math.PI*t/170+phase);
 const fl=1000*(1+(sig.out[i]+mot.out[i]+p.white_noise_pct*gaussian(r)+p.colored_noise_pct*color+slow-bleach)/100);
 const uv=800*(1+(p.reference_neural_leakage*sig.out[i]+.8*mot.out[i]+.10*gaussian(r)+.08*refcolor-.85*bleach)/100);
 csv+=t.toFixed(1)+','+fl.toFixed(6)+','+uv.toFixed(6)+'\n';}
 const call=createEngine();call('load',{text:csv,name:d.trace_id,unit:'s'});const c=call('quality_data',{includeTrace:true,percentile:25})[0];if(!c.corrected||c.corrected.z.length!==N)throw Error('No corrected trace '+d.trace_id);
 // Match the real bank's standardized visualization by affine whole-window z normalization.
 const z=standardized(Array.from(c.corrected.z));if(z.some(x=>!Number.isFinite(x)))throw Error('Nonfinite '+d.trace_id);
 const packed=Buffer.alloc(N*2);z.forEach((x,i)=>packed.writeInt16LE(Math.round(x*1000),2*i));
 const metricKeys=['peak_dominance','low_fraction','decay_rise','reference_r','transient_z'];const metrics=metricKeys.map(k=>Number.isFinite(c.metrics[k])?+c.metrics[k].toPrecision(8):null);
 return {...d,score:Number.isFinite(c.score.value)?c.score.value:null,metrics,realized_transients:sig.count,realized_motion_events:mot.count,ground_truth_r:+corr(sig.out,z).toFixed(6),display_clipped_fraction:+(z.filter(v=>v < -4 || v > 9).length/N).toFixed(6),z_b64:packed.toString('base64')};
}
const data=design().map((d,i)=>{let x;for(let attempt=0;attempt<16;attempt++){try{x=build({...d,seed:d.seed+attempt*1000000,fit_retry:attempt});break;}catch(e){if(attempt===15)throw e;console.log('retry',d.trace_id,attempt+1,e.message);}}if((i+1)%32===0)console.log('generated',i+1);return x;});
const bs=48;for(let i=0;i<data.length;i+=bs){const j=String(i/bs).padStart(2,'0');const json=JSON.stringify({version:VERSION,engine_commit:ENGINE,sample_interval_s:.1,scale:1000,items:data.slice(i,i+bs)});fs.writeFileSync('sim-'+j+'.json',json);fs.writeFileSync('sim-'+j+'.json.gz.b64',zlib.gzipSync(json,{level:9}).toString('base64'));}
fs.writeFileSync('sim-design.json',JSON.stringify({version:VERSION,engine_commit:ENGINE,factors:FACTORS,design:'6 randomized orthogonal 64-run four-level arrays, pairwise balanced',count:data.length,shards:data.length/bs,sample_interval_s:.1,duration_s:120,display_norm:'whole_window_z'},null,2));
console.log('completed',data.length,'scored',data.filter(x=>x.score!==null).length);

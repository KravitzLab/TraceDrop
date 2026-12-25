// TraceDrop v2: paired clean anchors and targeted degradation. Requires pinned FPViz engine/numerics.
const fs=require('node:fs'),zlib=require('node:zlib');require('./numerics.js');const {createEngine}=require('./engine.js');
const VERSION='td-sim-v2',ENGINE='2da12015576b11c8ae6456d02de33d786fa431e1',HZ=10,N=1200;
const families=['white_noise','colored_noise','motion','reference_leakage','baseline_drift','bleaching','negative_transients','transient_shape'];
function rng(seed){let x=seed>>>0;return()=>{x=(x+0x6D2B79F5)>>>0;let t=x;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return ((t^t>>>14)>>>0)/4294967296;};}
function gaussian(r){return Math.sqrt(-2*Math.log(Math.max(1e-12,r())))*Math.cos(2*Math.PI*r());}
function round(x){return +x.toFixed(5);}
function base(seed){const r=rng(seed+7000),u=(a,b)=>round(a+(b-a)*r());return {transient_amp_pct:u(1.1,2.7),transient_rate_per_min:u(7,19),rise_time_s:u(.15,.35),decay_rise_ratio:u(3,6),negative_event_fraction:0,white_noise_pct:u(.05,.13),colored_noise_pct:u(.025,.085),colored_noise_tau_s:u(.5,2),motion_amp_pct:.025,motion_rate_per_min:8,reference_neural_leakage:0,bleach_pct:u(.5,2.2),baseline_drift_pct:u(0,.05)};}
function variant(p,f,level){const q={...p},heavy=level==='poor';
 switch(f){
 case 'white_noise':q.white_noise_pct=p.transient_amp_pct*(heavy?.65:.25);break;
 case 'colored_noise':q.colored_noise_pct=p.transient_amp_pct*(heavy?.8:.30);break;
 case 'motion':q.motion_amp_pct=p.transient_amp_pct*(heavy?2.5:.8);break;
 case 'reference_leakage':q.reference_neural_leakage=heavy?.85:.30;break;
 case 'baseline_drift':q.baseline_drift_pct=p.transient_amp_pct*(heavy?2.2:.8);break;
 case 'bleaching':q.bleach_pct=heavy?16:7;break;
 case 'negative_transients':q.negative_event_fraction=heavy?.7:.30;break;
 case 'transient_shape':q.decay_rise_ratio=heavy?.4:1.3;break;
 }
 for(const k of Object.keys(q))q[k]=round(q[k]);return q;
}
function moments(a){const m=a.reduce((s,x)=>s+x,0)/a.length;return [m,Math.sqrt(a.reduce((s,x)=>s+(x-m)**2,0)/a.length)];}
function standardized(a){const [m,s]=moments(a);return a.map(x=>(x-m)/Math.max(s,1e-12));}
function corr(a,b){const x=standardized(a),y=standardized(b);return x.reduce((s,v,i)=>s+v*y[i],0)/x.length;}
function events(r,rate,amp,negative,rise,decay){
 const out=new Float64Array(N);let count=0,t=-20;
 // Smooth rise and decay: product of exponential activation and deactivation, normalized to 1 at its peak.
 // rise is a nominal rise timescale; falling time is the decay constant.
 const riseK=rise/Math.log1p(decay/rise),peakTime=riseK*Math.log1p(decay/riseK),norm=(1-Math.exp(-peakTime/riseK))*Math.exp(-peakTime/decay);
 while(true){t+=-Math.log(Math.max(1e-12,r()))*60/rate;if(t>=120)break;const a=amp*Math.exp(.32*gaussian(r)-.0512)*(r()<negative?-1:1);if(t>=0)count++;
 const lo=Math.max(0,Math.floor(t*HZ)),hi=Math.min(N,Math.ceil((t+peakTime+decay*9)*HZ));for(let i=lo;i<hi;i++){const s=i/HZ-t;if(s>=0)out[i]+=a*(1-Math.exp(-s/riseK))*Math.exp(-s/decay)/norm;}}
 return {out,count};
}
function build(d){const p=d.params;
 // Separate RNG streams ensure the same latent event times, amplitudes and noise draws across a matched family.
 const sig=events(rng(d.seed+101),p.transient_rate_per_min,p.transient_amp_pct,p.negative_event_fraction,p.rise_time_s,p.rise_time_s*p.decay_rise_ratio);
 const mot=events(rng(d.seed+202),p.motion_rate_per_min,p.motion_amp_pct,.5,.12,.55);
 const r=rng(d.seed+303);let color=gaussian(r),refcolor=gaussian(r);const alpha=Math.exp(-1/(HZ*p.colored_noise_tau_s)),beta=Math.sqrt(1-alpha*alpha),phase=r()*Math.PI*2;
 let csv='TimeStamp,CH1-470,CH1-410\n';
 for(let i=0;i<N;i++){const t=i/HZ;let bleach=p.bleach_pct*(1-Math.exp(-t/45))/(1-Math.exp(-120/45));color=alpha*color+beta*gaussian(r);refcolor=.97*refcolor+Math.sqrt(1-.97**2)*gaussian(r);
 const slow=p.baseline_drift_pct*(.7*Math.sin(Math.PI*2*t/85+phase)+.3*(t/120-.5));const mismatch=.55*Math.abs(mot.out[i]);
 const fl=1000*(1+(sig.out[i]+mot.out[i]+mismatch+p.white_noise_pct*gaussian(r)+p.colored_noise_pct*color+slow-bleach)/100);
 const uv=800*(1+(p.reference_neural_leakage*sig.out[i]+.8*mot.out[i]+.075*gaussian(r)+.04*refcolor-.85*bleach)/100);
 csv+=t.toFixed(1)+','+fl.toFixed(6)+','+uv.toFixed(6)+'\n';}
 const call=createEngine();call('load',{text:csv,name:d.trace_id,unit:'s'});const c=call('quality_data',{includeTrace:true,percentile:25})[0];if(!c.corrected||c.corrected.z.length!==N)throw Error('no corrected trace');
 const z=standardized(Array.from(c.corrected.z));if(z.some(x=>!Number.isFinite(x)))throw Error('nonfinite');const packed=Buffer.alloc(N*2);z.forEach((x,i)=>packed.writeInt16LE(Math.round(x*1000),2*i));
 const metrics=['peak_dominance','low_fraction','decay_rise','reference_r','transient_z'].map(k=>Number.isFinite(c.metrics[k])?+c.metrics[k].toPrecision(8):null);
 return {...d,score:Number.isFinite(c.score.value)?c.score.value:null,metrics,realized_transients:sig.count,realized_motion_events:mot.count,ground_truth_r:+corr(sig.out,z).toFixed(6),display_clipped_fraction:+(z.filter(v=>v < -4 || v > 9).length/N).toFixed(6),z_b64:packed.toString('base64')};
}
const rows=[];
for(let a=0;a<96;a++){let family=families[a%8];const anchor='A'+String(a+1).padStart(3,'0'),levels=['clean','intermediate',...(Math.floor(a/8)%2===0?['poor']:[])];let group;
 for(let retry=0;retry<32;retry++){try{
 const seed=281070+a+retry*1000000,p=base(seed);
 group=levels.map((severity,j)=>build({trace_id:'SIM2'+String(a+1).padStart(3,'0')+String(j),seed,design_block:Math.floor(a/8)+1,fit_retry:retry,anchor_id:anchor,perturbation_family:severity==='clean'?'none':family,matched_family:family,severity,params:severity==='clean'?p:variant(p,family,severity)}));
 // Clean anchor eligibility based on simulated latent recovery, not FPViz's quality label.
 if(group[0].ground_truth_r<.8||group[0].realized_transients<8||group[0].display_clipped_fraction>.005)throw Error('anchor fidelity/visibility');
 break;
 }catch(e){group=null;if(retry===31)throw Error(anchor+': '+e.message);}}
 rows.push(...group);if((a+1)%12===0)console.log('anchors',a+1,'traces',rows.length);
}
const bs=48;for(let i=0;i<rows.length;i+=bs){const j=String(i/bs).padStart(2,'0');const json=JSON.stringify({version:VERSION,engine_commit:ENGINE,sample_interval_s:.1,scale:1000,items:rows.slice(i,i+bs)});fs.writeFileSync('sim2-'+j+'.json',json);fs.writeFileSync('sim2-'+j+'.json.gz.b64',zlib.gzipSync(json,{level:9}).toString('base64'));}
fs.writeFileSync('sim2-design.json',JSON.stringify({version:VERSION,engine_commit:ENGINE,design:'96 paired anchors, one intermediate per anchor and a severe variant for 48 anchors; 8 balanced perturbation families',families,count:rows.length,shards:rows.length/bs,sample_interval_s:.1,duration_s:120,display_norm:'whole_window_z',clean_anchor_eligibility:'latent recovery r >= 0.8; >= 8 generated events; <= 0.5% clipped; no FPViz score selection'},null,2));
console.log('completed',rows.length);

// Parallel, reproducible hill-climbing batches using the actual driving loop.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const execute=promisify(execFile);
const TRACKS=['figure','ridge','akina','playground'];

// Independent verification settings. Training trials stay short; promotion is
// gated by a full-length AI run using the same --check as the test scripts.
const VALIDATION={
  figure:{seconds:90,policyEnv:'DRIVING_POLICY'},
  ridge:{seconds:60,policyEnv:'DRIVING_POLICY'},
  playground:{seconds:90,policyEnv:'DRIVING_PLAYGROUND_POLICY'},
  akina:{seconds:200,policyEnv:'DRIVING_AKINA_POLICY'},
};
export const validationConfig=track => VALIDATION[track] ?? null;
export const promotionAllowed=({promote,improved,validation}) => Boolean(promote && improved && validation && validation.ok);

async function runValidation({track,candidate,env}) {
  const config=validationConfig(track);
  if (!config) throw new Error(`No validation configured for track: ${track}`);
  const directory=await mkdtemp(resolve(root,'training/.candidate-'));
  const policyFile=resolve(directory,'policy.json');
  try {
    await writeFile(policyFile,JSON.stringify(candidate,null,2)+'\n');
    let stdout='', stderr='', exitCode=0;
    try {
      const run=await execute(process.execPath,[
        resolve(root,'scripts/test-driving.mjs'),String(config.seconds),'ai','--check',
      ],{cwd:root,env:{...env,[config.policyEnv]:policyFile},maxBuffer:64*1024*1024});
      stdout=run.stdout; stderr=run.stderr;
    } catch (error) {
      stdout=error.stdout ?? ''; stderr=error.stderr ?? '';
      exitCode=typeof error.code==='number' ? error.code : 1;
    }
    let result;
    try { result=JSON.parse(stdout); }
    catch { return {track,durationSeconds:config.seconds,policyEnv:config.policyEnv,ok:false,exitCode,error:'Validation did not return JSON',stderr:stderr.slice(-2000)}; }
    return {
      track,
      durationSeconds:config.seconds,
      policyEnv:config.policyEnv,
      ok:exitCode===0 && result.check?.ok===true,
      exitCode,
      check:result.check,
      meanSpeed:result.meanSpeed,
      maxSpeed:result.maxSpeed,
      maxSlideDegrees:result.maxSlideDegrees,
      spinSeconds:result.spinSeconds,
      estimatedResets:result.estimatedResets,
      finished:result.finished,
      finishSeconds:result.finishSeconds,
    };
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
}

async function main() {
  const trackArg=process.argv.find(arg=>arg.startsWith('--track='))?.split('=')[1];
  const track=trackArg || process.env.DRIVING_TRACK || 'figure';
  const workers=Number(process.argv[2] || 4);
  const seconds=Number(process.argv[3] || (track==='akina' ? 11000 : 600));
  const promote=process.argv.includes('--promote');
  if (!TRACKS.includes(track)) throw new Error(`Unknown track: ${track}`);
  if (!Number.isInteger(workers) || workers<1 || workers>16 || !Number.isFinite(seconds) || seconds<21 || seconds>1000000) {
    throw new Error('Usage: node scripts/train-driving.mjs [workers 1-16] [seconds 21-1000000] [--track=figure|ridge|akina|playground] [--promote]');
  }
  const trialSeconds=track==='akina' ? 220 : track==='playground' ? 90 : 60;
  const policyFile=resolve(root,track==='akina' ? 'src/driving-policy-akina.json' : track==='playground' ? 'src/driving-policy-playground.json' : 'src/driving-policy.json');
  const reportFile=resolve(root,track==='figure' ? 'training/driving-latest.json' : `training/driving-${track}-latest.json`);
  const startPolicy=JSON.parse(await readFile(policyFile,'utf8'));
  const sourceHash=createHash('sha256').update(await readFile(resolve(root,'src/driving.js'))).digest('hex');
  const seeds=Array.from({length:workers},(_,i)=>7249+i*7919);
  const childEnv={...process.env,DRIVING_TRACK:track,DRIVING_TRIAL_SECONDS:String(trialSeconds)};
  if (track==='akina') childEnv.DRIVING_AKINA_POLICY=policyFile;
  if (track==='playground') childEnv.DRIVING_PLAYGROUND_POLICY=policyFile;
  const runs=await Promise.all(seeds.map(async seed => {
    const {stdout}=await execute(process.execPath,[resolve(root,'scripts/test-driving.mjs'),String(seconds),'train',String(seed)],{cwd:root,env:childEnv,maxBuffer:64*1024*1024});
    return JSON.parse(stdout);
  }));
  const allTrials=runs.flatMap(run=>run.trials.map(trial=>({...trial,seed:run.trainingSeed})));
  if (!allTrials.length) throw new Error('No training trials completed.');
  const winner=allTrials.reduce((best,trial)=>trial.score>best.score ? trial : best);
  const baseline=allTrials.find(trial=>trial.trial===1);
  // Reject same-policy timing noise and marginal score differences.
  const changed=Object.keys(startPolicy).some(key=>Math.abs(winner.policy[key]-startPolicy[key])>1e-9);
  const improved=Boolean(baseline && changed && winner.score>baseline.score+1);
  // A training score alone is not evidence: the candidate must pass the same
  // full-length AI check used for verification before it can replace a policy.
  const validation=promote && improved ? await runValidation({track,candidate:winner.policy,env:childEnv}) : null;
  const promoted=promotionAllowed({promote,improved,validation});
  const report={createdAt:new Date().toISOString(),track,trialSeconds,sourceHash,workers,secondsPerWorker:seconds,seeds,startPolicy,baselineScore:baseline?.score,winner,improved,validation,promoted,trialCount:allTrials.length,runs};
  await mkdir(resolve(root,'training'),{recursive:true});
  await writeFile(reportFile,JSON.stringify(report,null,2)+'\n');
  if (promoted) await writeFile(policyFile,JSON.stringify(winner.policy,null,2)+'\n');
  console.log(JSON.stringify({track,workers,secondsPerWorker:seconds,trialSeconds,trialCount:allTrials.length,baselineScore:baseline?.score,bestScore:winner.score,winnerSeed:winner.seed,winnerTrial:winner.trial,bestPolicy:winner.policy,improved,validation,promoted,report:reportFile.slice(root.length+1)},null,2));
}

const isMain=process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url;
if (isMain) await main();

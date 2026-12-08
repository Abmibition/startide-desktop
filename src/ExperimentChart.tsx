import {sparkPaths} from './extTools';
import type {ExperimentResult} from './extTools';
export function ExperimentChart({result}:{result:ExperimentResult}){
 return <div className="experiment-result">
  <dl>{result.metrics.map(([name,value])=><div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
  {result.series.map(s=><figure key={s.name}><figcaption>{s.name||'采样曲线'} · {s.values.length} 个采样点</figcaption><svg viewBox="0 0 300 72" role="img" aria-label={s.name||'实验曲线'}><path d={sparkPaths([s.values],300,72)[0]} fill="none" stroke="currentColor" strokeWidth="2"/></svg></figure>)}
 </div>;
}

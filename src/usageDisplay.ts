import type {UsageStats} from './types';
export function usageDisplay(usage?:UsageStats){
 const time=usage?.requestMs||usage?.durationMs||0;
 const speed=usage&&usage.outputTokens>0&&time>0?usage.outputTokens/(time/1000):null;
 const complete=usage?.cachedTokens!==undefined&&!!usage.inputTokens,detail=usage?.cacheDetails;
 const cached=complete?usage!.cachedTokens:detail?.reportedRounds?detail.reportedCachedTokens:undefined;
 const input=complete?usage!.inputTokens:detail?.reportedInputTokens;
 const invalidCache=cached!==undefined&&!!input&&cached>input;
 const hit=cached!==undefined&&input&&!invalidCache?Math.max(0,cached/input*100):null;
 return {speed,rateBasis:usage?.requestMs?'模型请求平均速度（包含首响应等待，不包含工具执行）':'本轮平均速度（旧记录包含工具与等待时间）',hit,invalidCache,cacheLabel:invalidCache?'缓存计数异常':hit===null?(detail?'缓存未返回':usage?'缓存无明细':'缓存待统计'):(complete?'缓存命中 ':'部分缓存 ')+(Number.isInteger(hit)?hit:hit.toFixed(1))+'%',complete};
}

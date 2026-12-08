import {describe,it,expect} from 'vitest';
import {usageDisplay} from '../src/usageDisplay';
import type {UsageStats} from '../src/types';
const usage:UsageStats={inputTokens:1000,outputTokens:1000,totalTokens:2000,durationMs:120000,generationMs:100,requestMs:100000};
describe('observed usage presentation',()=>{
 it('includes first-response waiting instead of dividing buffered output by a tiny receive burst',()=>{const display=usageDisplay(usage);expect(display.speed).toBe(10);expect(display.rateBasis).toContain('首响应');});
 it('uses full elapsed time for old history rather than reusing the unreliable stream duration',()=>{const display=usageDisplay({...usage,requestMs:undefined});expect(display.speed).toBeCloseTo(8.333);expect(display.rateBasis).toContain('旧记录');});
 it('distinguishes complete, partial and absent cache counters',()=>{
  expect(usageDisplay({...usage,cachedTokens:0}).cacheLabel).toBe('缓存命中 0%');
  expect(usageDisplay({...usage,cachedTokens:996}).cacheLabel).toBe('缓存命中 99.6%');
  const partial=usageDisplay({...usage,cacheDetails:{rounds:2,reportedRounds:1,reportedInputTokens:800,reportedCachedTokens:600,lastInputTokens:800,lastCachedTokens:600}});expect(partial.cacheLabel).toBe('部分缓存 75%');expect(partial.complete).toBe(false);
  expect(usageDisplay(usage).hit).toBeNull();
  expect(usageDisplay({...usage,cachedTokens:2000}).cacheLabel).toBe('缓存计数异常');
 });
});

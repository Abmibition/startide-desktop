import {describe,it,expect} from 'vitest';
import {appendDictation,HoldDelivery} from '../src/speech';
describe('hold to talk delivery',()=>{
 it('sends exactly once when recognition completes after release',()=>{const s=new HoldDelivery();expect(s.release()).toBeNull();expect(s.result(' 你好 ')).toBe('你好');expect(s.release()).toBeNull();expect(s.result('重复')).toBeNull();});
 it('waits for release when a duration limit produces a result first',()=>{const s=new HoldDelivery();expect(s.result('已识别')).toBeNull();expect(s.release()).toBe('已识别');});
 it('never sends a cancelled recording or late callbacks',()=>{const s=new HoldDelivery();s.result('不发送');s.cancel();expect(s.release()).toBeNull();expect(s.result('迟到')).toBeNull();});
 it('never sends empty recognition',()=>{const s=new HoldDelivery();s.release();expect(s.result('  ')).toBeNull();});
 it('keeps sessions independent',()=>{const old=new HoldDelivery(),next=new HoldDelivery();old.cancel();expect(old.result('旧录音')).toBeNull();next.release();expect(next.result('新录音')).toBe('新录音');});
 it('preserves typed drafts',()=>{expect(appendDictation('草稿',' 语音 ')).toBe('草稿 语音');expect(appendDictation('草稿\n','语音')).toBe('草稿\n语音');});
});

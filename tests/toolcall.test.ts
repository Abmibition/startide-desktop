import {describe,it,expect} from 'vitest';
import {fixToolCalls} from '../src/toolcall';
describe('tool-call markup from relays',()=>{
 it('turns a Write call into a fenced code block',()=>{
  const t='好的：\n<function_calls>\n<invoke name="Write">\n<parameter name="file_path">pelican_bicycle.html</parameter>\n<parameter name="content"><!DOCTYPE html>\n<html></html></parameter>\n</invoke>\n</function_calls>\n完成';
  const r=fixToolCalls(t);
  expect(r).toContain('**pelican_bicycle.html**');expect(r).toContain('```html\n<!DOCTYPE html>\n<html></html>\n```');expect(r).not.toContain('<invoke');expect(r).toContain('完成');
 });
 it('handles an unclosed call while streaming',()=>{
  const r=fixToolCalls('<invoke name="Write"> <parameter name="file_path">a.py</parameter> <parameter name="content">print(1)');
  expect(r).toContain('```python\nprint(1)\n```');
 });
 it('leaves normal text alone',()=>{expect(fixToolCalls('普通回答 `<div>`')).toBe('普通回答 `<div>`');});
});

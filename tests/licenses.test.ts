import {describe,it,expect} from 'vitest';
import {reflow} from '../src/licenseText';
describe('license reflow',()=>{
 it('joins hard-wrapped lines but keeps paragraphs and lists',()=>{
  const t='Permission is hereby granted, free of charge, to any person\nobtaining a copy of this software.\n\nConditions:\n  1. Keep the notice\n  2. Do not sue\n\nA. HISTORY\n=========\nPython was created';
  const r=reflow(t);
  expect(r).toContain('to any person obtaining a copy');
  expect(r).toContain('\n  1. Keep the notice\n  2. Do not sue');
  expect(r).toContain('A. HISTORY\n=========\nPython was created');
 });
});

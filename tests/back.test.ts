import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {handleBack,backDepth} from '../src/back';
describe('back stack',()=>{it('returns false when nothing is open',()=>{expect(backDepth()).toBe(0);expect(handleBack()).toBe(false);expect(typeof renderToStaticMarkup).toBe('function');});});

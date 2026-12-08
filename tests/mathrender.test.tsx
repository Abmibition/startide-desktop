import {describe,it,expect} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import {normalizeMath} from '../src/math';
const render=(s:string)=>renderToStaticMarkup(<Markdown remarkPlugins={[remarkGfm,[remarkMath,{singleDollarTextMath:false}]]} rehypePlugins={[[rehypeKatex,{throwOnError:false,strict:'ignore',output:'html'}]]}>{normalizeMath(s)}</Markdown>);
const cases:Record<string,string>={
 sameLineOpen:'设 $K=[k_0\\ k_1\\ k_2]$（行向量），则\n$$A+bK\n=\\begin{bmatrix}1&2&0\\\\3&-1&1\\end{bmatrix}$$ 闭环特征多项式：\n$$\\det(sI-A-bK)=s^3$$\n后面的文字',
 closerOnContentLine:'则\n$$\nA+bK=\\begin{bmatrix}1&2\\\\3&4\\end{bmatrix}$$ 闭环特征多项式：$$s^3+1$$\n\n结束',
 lineStartsWithPair:'$$x^2$$ 是平方，$$y$$ 也是\n\n结束',
 normalBlock:'前文\n\n$$\n\\det(sI-A)=s^3-9s+2\n$$\n\n后文',
};
it('keeps text after a same-line opening $$',()=>{expect(render(cases.sameLineOpen)).toContain('mathnormal">A</span>');});
describe('math render',()=>{for(const [k,v] of Object.entries(cases))it(k,()=>{const html=render(v);expect(html).not.toContain('katex-error');expect(html).toContain('结束'.length&&v.includes('结束')?'结束':'');});});

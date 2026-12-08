import {describe,expect,it} from 'vitest';
import {unified} from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkCjkFriendly from 'remark-cjk-friendly';
const strongs=(md:string)=>{const tree=unified().use(remarkParse).use(remarkGfm).use(remarkCjkFriendly).parse(md);const out:string[]=[];const walk=(n:any)=>{if(n.type==='strong')out.push(n.children.map((c:any)=>c.value).join(''));(n.children||[]).forEach(walk);};walk(unified().use(remarkGfm).use(remarkCjkFriendly).runSync(tree));return out;};
describe('CJK bold', () => {
  it('bold ending with Chinese punctuation followed by Chinese', () => {
    expect(strongs('- **单片机／MCU：**外设、接口协议')).toEqual(['单片机／MCU：']);
    expect(strongs('**Linux 驱动／BSP：**内核基础')).toEqual(['Linux 驱动／BSP：']);
  });
  it('ordinary bold still works', () => {
    expect(strongs('这是**重点**内容')).toEqual(['重点']);
  });
});

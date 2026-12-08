/** 许可文本大多按 72 列硬换行，手机上会再折一次：把段落内的单个换行接成空格，空行、缩进行、列表项和分隔线保留 */
export function reflow(t:string){return t.split(/\n{2,}/).map(p=>p.split('\n').reduce((acc,line,i)=>{if(i===0)return line;const keepBreak=/^\s|^([-*•]|\(?[0-9a-z]{1,3}[.)])\s|^[=\-_]{3,}/i.test(line)||/[=\-_]{3,}\s*$/.test(acc.split('\n').pop()||'');return acc+(keepBreak?'\n'+line:' '+line.trim());},'')).join('\n\n');}

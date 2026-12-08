import {describe,expect,it,vi} from 'vitest';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFileSync} from 'node:fs';
import {ComposerPermissions,Confirm} from '../src/App';
import {DesktopWelcome,SectionIcon} from '../src/SectionIcons';
import {AutoDebugPanel} from '../src/AutoDebug';
import {ExtDialog} from '../src/TeamPanel';
import {demoExtChats} from '../src/demo-ext';
import {useHwTask} from '../src/useHwTask';

vi.hoisted(()=>{
 vi.stubGlobal('window',{});
 vi.stubGlobal('document',{body:{},compatMode:'CSS1Compat'});
 vi.stubGlobal('location',new URL('https://demo.invalid/'));
});
vi.mock('react-dom',async original=>({...await original<typeof import('react-dom')>(),createPortal:(child:unknown)=>child}));
const noop=()=>{};
const styles=readFileSync(new URL('../src/extensions.css',import.meta.url),'utf8');

function DebugPanel(){
 const chat=demoExtChats().find(c=>c.kind==='autodebug')!;
 const task=useHwTask(chat.ext?.autodebug?.taskId,noop,chat.debugRecord);
 return <AutoDebugPanel chat={chat} task={task} onClose={noop}/>;
}

describe('桌面空白页的栏目图标',()=>{
 it.each(['team','autodebug'] as const)('%s 有三种不同的 SVG，首页采用第一种',kind=>{
  const drawings=([1,2,3] as const).map(variant=>{
   const svg=renderToStaticMarkup(<SectionIcon kind={kind} variant={variant}/>);
   expect(svg).toContain('<rect width="40" height="40" rx="12"');
   // 一页可出现多个渐变，比较前景图形，避免把不同的渐变 ID 当成不同款式。
   return svg.slice(svg.indexOf('<g '),svg.indexOf('</svg>'));
  });
  expect(new Set(drawings).size).toBe(3);
  const html=renderToStaticMarkup(<DesktopWelcome kind={kind} onNew={noop}/>);
  expect(html).toContain(drawings[0]);
  expect(html).toContain(kind==='team'?'新建协作对话':'新建调试任务');
  expect(html).not.toContain('st-logo');
  expect(html).not.toContain('section-icon-demo');
 });
 it('普通对话保留 StarTide 标志，演示页并排列出两组各三款',()=>{
  const normal=renderToStaticMarkup(<DesktopWelcome kind="chat"/>);
  expect(normal).toContain('st-logo');expect(normal).toContain('<h1>StarTide</h1>');
  expect(normal).not.toContain('section-icon');
  const demo=renderToStaticMarkup(<DesktopWelcome kind="chat" preview/>);
  for(const [kind,title] of [['team','多模型协作'],['autodebug','自动调试']]){
   const row=demo.split('<legend>'+title+'</legend>')[1].split('</fieldset>')[0];
   expect(row.match(/<svg /g)).toHaveLength(3);
   const radios=row.match(new RegExp('<input[^>]+name="icon-'+kind+'"[^>]*>','g'))!;
   expect(radios).toHaveLength(3);
   expect(radios.map(input=>input.includes('checked=""'))).toEqual([true,false,false]);
  }
  const ids=Array.from(demo.matchAll(/<linearGradient id="([^"]+)"/g),match=>match[1]);
  expect(new Set(ids).size).toBe(6);
  for(const id of ids)expect(demo).toContain('fill="url(#'+id+')"');
 });
});

describe('调试任务的输入区和弹窗',()=>{
 it('后台审批与前台会话的权限菜单同时出现时，菜单及其遮罩给审批和提示让位',()=>{
  const desktop=readFileSync(new URL('../src/desktop.css',import.meta.url),'utf8');
  expect(desktop.match(/\.permission-scrim\s*\{([^}]*)\}/)?.[1]).not.toMatch(/z-index:[^;]*!important/);
  expect(styles).toMatch(/\.permission-scrim\b[^{}]*\{[^}]*z-index:\s*calc\(var\(--z-dialog\) - 2\)/);
  expect(styles).toMatch(/\.permission-menu\b[^{}]*\{[^}]*z-index:\s*calc\(var\(--z-dialog\) - 1\)/);
  expect(styles).toMatch(/html\[data-platform=desktop\]\s+\.tool-approval\s*\{[^}]*z-index:\s*calc\(var\(--z-toast\) \+ 1\)/);
  expect(styles.indexOf('html[data-platform=desktop] .tool-approval')).toBeGreaterThan(styles.indexOf('.confirm-backdrop'));
 });
 it.each(['ask','workspace','full','readonly','review'] as const)('%s 档位在普通与调试工具栏只显示盾牌，悬停可读当前权限',mode=>{
  for(const debugTask of [true,false]){
   const html=renderToStaticMarkup(<ComposerPermissions mode={mode} onMode={noop} disabled={false} debugTask={debugTask}/>);
   expect(html).toContain('aria-label="工具执行权限"');
   expect(html).toMatch(/title="执行权限：[^"]+"/);
   expect(html.match(/<button/g)).toHaveLength(1);
   expect(html).not.toContain('烧录');
   expect(html).not.toContain('只读查询在任何档位都不弹窗');
   expect(html.includes('permission-current full')).toBe(mode==='full');
  }
 });
 it('删除确认的遮罩和扩展弹窗使用高于调试记录的层级',()=>{
  const html=renderToStaticMarkup(<>
   <DebugPanel/>
   <Confirm title="删除这段对话？" text="删除后无法恢复。" confirm="删除" onConfirm={noop} onCancel={noop}/>
   <ExtDialog title="新建调试任务" onClose={noop}>任务设置</ExtDialog>
  </>);
  expect(html).toMatch(/<aside class="hw-panel(?: [^"]+)?" aria-label="调试记录"><header>/);
  expect(html).toContain('aria-label="收起调试记录"');
  expect(html).toMatch(/class="confirm-backdrop"><div[^>]*role="alertdialog"[^>]*aria-label="删除这段对话？"/);
  expect(html).toContain('<dialog class="ext-dialog"');
  const desktop=readFileSync(new URL('../src/desktop.css',import.meta.url),'utf8');
  expect(desktop).toMatch(/dialog::backdrop,[^{}]*\.confirm-backdrop[^{}]*\.overlay[^{}]*\{[^}]*position:fixed;inset:0;[^}]*backdrop-filter:blur\(6px\)/);
  expect(styles).toMatch(/--z-panel:\s*40\b/);expect(styles).toMatch(/--z-dialog:\s*60\b/);expect(styles).toMatch(/--z-toast:\s*70\b/);
  expect(styles).toMatch(/\.hw-panel\s*\{[^}]*z-index:\s*var\(--z-panel\)/);
  expect(styles).toMatch(/\bdialog\b[^{}]*\.confirm-backdrop[^{}]*\{[^}]*z-index:\s*var\(--z-dialog\)/);
  expect(styles).toMatch(/\.toast\s*\{[^}]*z-index:\s*var\(--z-toast\)/);
  const report=readFileSync(new URL('../src/report.css',import.meta.url),'utf8');
  expect(report).toContain('margin-top:var(--instrument-title-h');
  expect(report).toContain('inset-block:var(--instrument-title-h');
 });
});

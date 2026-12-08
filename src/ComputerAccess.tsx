import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Monitor} from 'lucide-react';
import {desktop} from './desktop';
export function ComputerAccess({enabled,vision,onChange,notify}:{enabled:boolean;vision:boolean;onChange:(value:boolean)=>void;notify:(value:string)=>void}){
 const [prompt,setPrompt]=useState(false),[busy,setBusy]=useState(false);const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{if(prompt&&!dialog.current?.open)dialog.current?.showModal();},[prompt]);
 async function change(value:boolean){setBusy(true);try{await desktop!.invoke('computer.enable',{enabled:value});onChange(value);setPrompt(false);}catch(error){notify(String(error));}finally{setBusy(false);}}
 return <><button type="button" className={'computer-access'+(enabled?' active':'')} aria-label="运行位置：此计算机" aria-pressed={enabled} title={'运行位置：此计算机'+(enabled?' · 已启用电脑操作':'')} disabled={busy} onClick={()=>enabled?void change(false):setPrompt(true)}><Monitor size={16}/>{enabled&&<i/>}</button>{prompt&&createPortal(<dialog ref={dialog} className="full-permission-dialog computer-access-dialog" aria-labelledby="computer-access-title" onCancel={event=>{event.preventDefault();setPrompt(false);}}><h2 id="computer-access-title"><Monitor size={21}/>允许操作此计算机？</h2><p>模型可以切换窗口、操作鼠标键盘，以及通过已安装软件的自动化接口完成任务。截图会发送给你当前选择的 API 接入。</p><p>{vision?'已启用视觉能力，可查看屏幕后操作。':'当前模型未启用视觉，可使用窗口、键盘及自动化脚本。按屏幕点击需要选择支持视觉的模型。'} 执行仍遵循会话的权限设置；点击“此计算机”可关闭并停止相关任务；Ctrl+Alt+Esc 可紧急停止并返回 StarTide。</p><div className="full-permission-actions"><button autoFocus type="button" onClick={()=>setPrompt(false)}>取消</button><button type="button" className="confirm-full-permission" disabled={busy} onClick={()=>void change(true)}>允许操作</button></div></dialog>,document.body)}</>;
}

/** 输入框右侧的圆环图标（对话页和看图页共用） */
const ringProps={width:30,height:30,viewBox:'0 0 30 30',fill:'none',stroke:'currentColor',strokeWidth:2.3,strokeLinecap:'round' as const,strokeLinejoin:'round' as const,'aria-hidden':true};
export function RingVoice(){return <svg {...ringProps}><circle cx="15" cy="15" r="13"/><circle cx="11.2" cy="15" r="1.3" fill="currentColor" stroke="none"/><path d="M14.6 11.6a4.8 4.8 0 0 1 0 6.8"/><path d="M17.8 8.6a9 9 0 0 1 0 12.8"/></svg>;}
export function RingKeyboard(){return <svg {...ringProps}><circle cx="15" cy="15" r="13"/>{[9.6,13.2,16.8,20.4].map(x=>[11.4,14.6].map(y=><circle key={x+'-'+y} cx={x} cy={y} r="1.15" fill="currentColor" stroke="none"/>))}<path d="M11.4 19.2h7.2"/></svg>;}
export function RingPlus(){return <svg {...ringProps}><circle cx="15" cy="15" r="13"/><path d="M15 9.6v10.8M9.6 15h10.8"/></svg>;}

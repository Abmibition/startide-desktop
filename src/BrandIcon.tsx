// 服务商 / 搜索服务的品牌 logo：来自 @lobehub/icons-static-svg（MIT），打包进 App，不联网加载
const files=import.meta.glob('./brand/*.svg',{eager:true,query:'?raw',import:'default'}) as Record<string,string>;
const SVG:Record<string,string>=Object.fromEntries(Object.entries(files).map(([k,v])=>[k.replace(/^\.\/brand\/|\.svg$/g,''),v.replace(/width="1em"|height="1em"/g,'')]));
const BY_NAME:Record<string,string>={OpenAI:'openai',Claude:'claude',Gemini:'gemini',DeepSeek:'deepseek','通义千问':'qwen',Kimi:'kimi','智谱 GLM':'zhipu','硅基流动':'siliconflow','火山方舟':'volcengine',OpenRouter:'openrouter','xAI Grok':'xai',
 bing:'bing',bocha:'bocha',brave:'brave',tavily:'tavily',searxng:'searxng'};
/** 有 logo 就显示 logo，没有就显示首字母方块 */
export function BrandIcon({name,size=22}:{name:string;size?:number}){
 const svg=SVG[BY_NAME[name]||name.toLowerCase()];
 if(!svg)return <span className="brand-fallback" style={{width:size,height:size}}>{name.slice(0,1).toUpperCase()}</span>;
 return <span className="brand-icon" style={{width:size,height:size}} dangerouslySetInnerHTML={{__html:svg}}/>;
}
/** 按接口地址猜服务商，用在接入列表里 */
export function brandOf(name:string,baseUrl:string){const u=baseUrl.toLowerCase();
 const m:[RegExp,string][]=[[/openai\.com/,'openai'],[/anthropic\.com/,'claude'],[/googleapis\.com|generativelanguage/,'gemini'],[/deepseek\.com/,'deepseek'],[/dashscope|aliyuncs/,'qwen'],[/moonshot/,'kimi'],[/bigmodel\.cn/,'zhipu'],[/siliconflow/,'siliconflow'],[/volces\.com/,'volcengine'],[/openrouter\.ai/,'openrouter'],[/x\.ai/,'xai']];
 for(const [r,k] of m)if(r.test(u))return k;return BY_NAME[name]||name;}

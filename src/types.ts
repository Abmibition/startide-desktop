import type {ChatExt,ChatKind,DebugRecord,DocMode} from './ext';
export interface User {id:number; username:string; display_name?:string; quota?:number; used_quota?:number; group?:string}
// kind='reference'：拖入的本机文件/文件夹路径引用（不读内容，模型按需用工具只读访问）；label 在拖入时定好，之后不变（保持缓存前缀稳定）
export interface Attachment {id:string; name:string; kind:'image'|'document'|'reference'; mime:string; size:number; data?:string; text?:string; path?:string; folder?:boolean; label?:string; note?:string;
 /** 大文档（设计第四章）：docId 是后端 doc.store 给的；mode=paged 时消息里只放「书的信息」，发出后不再保存全文 */doc?:DocAttachment}
export interface DocAttachment {docId?:string; mode:DocMode; tokens:number; pages:number; outline?:{title:string;page:number}[]; scanned?:number[]}
export interface SearchHit {title:string; url:string; snippet:string}
export interface SearchInfo {query:string; hits:SearchHit[]; error?:string; at:number}
export interface ToolActivity {phoneReply?:{status:'done'|'cannot';checkedSteps:number[];inputs:Record<string,string|number>;files:string[];note?:string;reason?:string};callId:string;server:string;name:string;args:Record<string,unknown>;status:'waiting'|'running'|'done'|'error'|'denied'|'canceled';preview?:string;/** 工具原始输出的字数；超过 preview 时 preview 是首尾节选 */size?:number;/** 超长输出的全文落盘位置（会话私有临时目录），模型可用读文件工具回看 */spill?:string;startedAt?:number;finishedAt?:number;at?:number}
export interface WorkspaceChangeSet {files:{path:string;added:number;removed:number;unavailable?:boolean;kind:string;patch?:{value:string;added?:boolean;removed?:boolean}[]}[];added:number;removed:number;partial:boolean}
export interface RunStatus {phase:'requesting'|'reconnecting'|'compacting';message:string;at:number}
export interface CompactionInfo {beforeTokens?:number;afterTokens?:number;at:number;engine?:'claude-code';/** 只精简了较早的工具结果，没有做摘要 */pruned?:boolean}
export interface ContextParts {engine?:'claude-code';limit?:number;system:number;tools:number;messages:number;actual?:number;at:number}
export interface Message {compaction?:CompactionInfo;engine?:'claude-code';context?:ContextParts;steer?:boolean;changes?:WorkspaceChangeSet;runStatus?:RunStatus;id:string; role:'user'|'assistant'; content:string; reasoning?:string; attachments?:Attachment[]; model?:string; effort?:string; error?:string; interrupted?:boolean; createdAt:number; draw?:DrawInfo; search?:SearchInfo;tools?:ToolActivity[];usage?:UsageStats}
export interface DrawInfo {prompt:string; size:string; quality:string; edit?:boolean; image?:string; revised?:string; tokenId?:number; provider?:string; source?:string}
/** /compact 之后：upto 这条消息（含）之前的内容只以 text 摘要的形式进上下文 */
export interface ChatSummary {upto:string; text:string; at:number}
export interface UsageStats {inputTokens:number;outputTokens:number;reasoningTokens?:number;cachedTokens?:number;cacheWriteTokens?:number;cacheHint?:{level:number;marked:boolean;kind:string};totalTokens:number;durationMs:number;generationMs:number;requestMs?:number;requests?:number;cacheDetails?:{rounds:number;reportedRounds:number;reportedInputTokens:number;reportedCachedTokens:number;lastInputTokens:number;lastCachedTokens?:number;lastCacheWriteTokens?:number}}
export interface Chat {/** 侧栏分栏：旧会话没有这个字段，按 chat 处理 */kind?:ChatKind;/** 多模型搭配、自动调试任务参数（见 ext.ts） */ext?:ChatExt;debugRecord?:DebugRecord;pinned?:boolean;workspaceId?:string;permissionMode?:'readonly'|'workspace'|'full'|'review';id:string; title:string; messages:Message[]; model:string; group?:string; provider?:string; summary?:ChatSummary;/** 此消息（含）之前的工具记录只发精简版：上下文接近上限时先剪旧工具结果，够用就不摘要 */toolsPrunedUpto?:string; archived?:boolean; updatedAt:number; titleSource?:'auto'|'manual'|'fallback'}
export interface History {version:1; chats:Chat[]}
export interface StreamEvent {paused?:boolean;summary?:ChatSummary;compaction?:CompactionInfo;engine?:'claude-code';context?:ContextParts;steered?:{steerId:string};changes?:WorkspaceChangeSet;runStatus?:RunStatus;replace?:{content:string;reasoning:string};id:string; line?:string; done?:boolean; error?:string;tool?:ToolActivity;usage?:UsageStats}
export const uid=()=>crypto.randomUUID();
/** 用户自己添加的 API 接入；Key 只在原生层，这里只有打码提示 */
export type ProviderKind='openai'|'anthropic'|'responses';
/** 单个模型的能力设置；没设置的项用 guessCaps 按模型名推测 */
export interface ModelCaps {/** 能不能调用工具（多模型协作的主力必须能）；没设过时由 team.probeTools 试探 */tools?:boolean;vision?:boolean; reasoning?:boolean; efforts?:string[]; context?:number; maxOutput?:number}
export interface Provider {engine?:'api'|'claude-code';cacheTtl?:'5m'|'1h';id:string; name:string; kind:ProviderKind; baseUrl:string; keyHint:string; models:string[]; modelSettings?:Record<string,ModelCaps>}
export type SearchKind='bing'|'tavily'|'bocha'|'brave'|'searxng';
export interface SearchConfig {kind:SearchKind; baseUrl:string; keyHint:string; count:number}

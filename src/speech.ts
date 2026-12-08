export interface SpeechEvent {id:string;state:'recording'|'processing'|'level'|'limit';text?:string;level?:number}
export function appendDictation(draft:string,text:string){const clean=text.trim();if(!clean)return draft;return draft+(draft&&!/\s$/.test(draft)?' ':'')+clean;}
/** Both finger release and successful recognition are required; either may happen first. */
export class HoldDelivery {
 private released=false;private cancelled=false;private delivered=false;private text:string|null=null;
 release(){this.released=true;return this.take();}
 result(text:string){this.text=text.trim();return this.take();}
 cancel(){this.cancelled=true;}
 private take(){if(!this.released||this.cancelled||this.delivered||!this.text)return null;this.delivered=true;return this.text;}
}

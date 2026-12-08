export interface DocPages {pages:{n:number;text:string}[];outline:{title:string;page:number}[];scanned:number[]}
export class UnreadableFileError extends Error {}
export function validateFile(file:Pick<File,'size'|'name'|'type'>,big?:boolean):void;
export function chunkText(text:string,size?:number):string[];
export function wordPages(file:File,parser:DOMParser):Promise<{pages:string[];text:string}|null>;
export function nonPdfDocument(file:File,makeParser:()=>DOMParser,extractWord:(file:File)=>Promise<string>):Promise<{text:string;doc:DocPages}>;
export function pdfPages(pdf:import('pdfjs-dist').PDFDocumentProxy,opts?:{signal?:AbortSignal;onProgress?:(done:number,total:number)=>void;onSample?:(text:string)=>void}):Promise<DocPages>;

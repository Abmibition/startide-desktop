declare module 'mammoth/mammoth.browser' { export function extractRawText(input:{arrayBuffer:ArrayBuffer}):Promise<{value:string;messages:unknown[]}>; export function convertToHtml(input:{arrayBuffer:ArrayBuffer}):Promise<{value:string;messages:unknown[]}>; }

declare const __APP_VERSION__: string;

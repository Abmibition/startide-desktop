// 二维码编码（ISO/IEC 18004 Model 2），给「设置 → 手机」把配对码画成二维码，手机扫码填入。
// 不加依赖：只需要编码，配对码固定是 STL1- + base32（大写字母和数字），走字母数字模式比字节模式省约三成，
// 700 字符左右的码能压在 17 版上下，屏幕上更好扫。其他文字自动退回 UTF-8 字节模式。
// 正确性靠测试用 jsQR 实际解回原文（tests/qr.test.ts）。

export type QrLevel='L'|'M'|'Q'|'H';

const ALNUM='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
// 每块纠错码字数、块数，按 [L, M, Q, H][版本]，下标 0 不用（标准表 13、9）
const ECC_PER_BLOCK=[
 [-1,7,10,15,20,26,18,20,24,30,18,20,24,26,30,22,24,28,30,28,28,28,28,30,30,26,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
 [-1,10,16,26,18,24,16,18,22,22,26,30,22,22,24,24,28,28,26,26,26,26,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28],
 [-1,13,22,18,26,18,24,18,22,20,24,28,26,24,20,30,24,28,28,26,30,28,30,30,30,30,28,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
 [-1,17,28,22,16,22,28,26,26,24,28,24,28,22,24,24,30,28,28,26,28,30,24,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30,30],
];
const BLOCKS=[
 [-1,1,1,1,1,1,2,2,2,2,4,4,4,4,4,6,6,6,6,7,8,8,9,9,10,12,12,12,13,14,15,16,17,18,19,19,20,21,22,24,25],
 [-1,1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16,17,17,18,20,21,23,25,26,28,29,31,33,35,37,38,40,43,45,47,49],
 [-1,1,1,2,2,4,4,6,6,8,8,8,10,12,16,12,17,16,18,21,20,23,23,25,27,29,34,34,35,38,40,43,45,48,51,53,56,59,62,65,68],
 [-1,1,1,2,4,4,4,5,6,8,8,11,11,16,16,18,16,19,21,25,25,25,34,30,32,35,37,40,42,45,48,51,54,57,60,63,66,70,74,77,81],
];
const LEVEL_INDEX:Record<QrLevel,number>={L:0,M:1,Q:2,H:3};
const FORMAT_BITS:Record<QrLevel,number>={L:1,M:0,Q:3,H:2};

/** 去掉功能图形后能放数据+纠错的模块数 */
function rawModules(ver:number){
 let n=(16*ver+128)*ver+64;
 if(ver>=2){const align=Math.floor(ver/7)+2;n-=(25*align-10)*align-55;if(ver>=7)n-=36;}
 return n;
}
const dataCodewords=(ver:number,l:number)=>Math.floor(rawModules(ver)/8)-ECC_PER_BLOCK[l][ver]*BLOCKS[l][ver];

// GF(256)，本原多项式 0x11D
function gfMul(x:number,y:number){let z=0;for(let i=7;i>=0;i--){z=(z<<1)^((z>>>7)*0x11d);z^=((y>>>i)&1)*x;}return z&0xff;}
function rsDivisor(degree:number){
 const r=new Array<number>(degree).fill(0);r[degree-1]=1;let root=1;
 for(let i=0;i<degree;i++){for(let j=0;j<degree;j++){r[j]=gfMul(r[j],root);if(j+1<degree)r[j]^=r[j+1];}root=gfMul(root,2);}
 return r;
}
function rsRemainder(data:number[],divisor:number[]){
 const r=new Array<number>(divisor.length).fill(0);
 for(const b of data){const f=b^(r.shift() as number);r.push(0);divisor.forEach((c,i)=>{r[i]^=gfMul(c,f);});}
 return r;
}

class Bits{
 bits:number[]=[];
 put(value:number,len:number){for(let i=len-1;i>=0;i--)this.bits.push((value>>>i)&1);}
}

function segment(text:string){
 if([...text].every(c=>ALNUM.includes(c))){
  const b=new Bits();
  for(let i=0;i+1<text.length;i+=2)b.put(ALNUM.indexOf(text[i])*45+ALNUM.indexOf(text[i+1]),11);
  if(text.length%2)b.put(ALNUM.indexOf(text[text.length-1]),6);
  return {mode:0x2,count:text.length,bits:b.bits,countBits:[9,11,13]};
 }
 const bytes=new TextEncoder().encode(text),b=new Bits();
 for(const x of bytes)b.put(x,8);
 return {mode:0x4,count:bytes.length,bits:b.bits,countBits:[8,16,16]};
}

function alignmentPositions(ver:number,size:number){
 if(ver===1)return [];
 const n=Math.floor(ver/7)+2,step=ver===32?26:Math.ceil((ver*4+4)/(n*2-2))*2,out=[6];
 for(let pos=size-7;out.length<n;pos-=step)out.splice(1,0,pos);
 return out;
}

const MASKS:((x:number,y:number)=>boolean)[]=[
 (x,y)=>(x+y)%2===0,(_x,y)=>y%2===0,(x)=>x%3===0,(x,y)=>(x+y)%3===0,
 (x,y)=>(Math.floor(x/3)+Math.floor(y/2))%2===0,(x,y)=>x*y%2+x*y%3===0,
 (x,y)=>(x*y%2+x*y%3)%2===0,(x,y)=>((x+y)%2+x*y%3)%2===0,
];

/** 文字 → 二维码模块矩阵（true 为深色），[行][列]，不含四周留白。装不下时抛错。 */
export function qrMatrix(text:string,level:QrLevel='M'):boolean[][]{
 const l=LEVEL_INDEX[level],seg=segment(text);
 let ver=1,used=0;
 for(;ver<=40;ver++){
  const cb=seg.countBits[ver<10?0:ver<27?1:2];
  used=4+cb+seg.bits.length;
  if(seg.count<2**cb&&used<=dataCodewords(ver,l)*8)break;
 }
 if(ver>40)throw new Error('内容太长，放不进二维码');
 const cap=dataCodewords(ver,l)*8,bb=new Bits();
 bb.put(seg.mode,4);bb.put(seg.count,seg.countBits[ver<10?0:ver<27?1:2]);bb.bits.push(...seg.bits);
 bb.put(0,Math.min(4,cap-bb.bits.length));
 bb.put(0,(8-bb.bits.length%8)%8);
 for(let pad=0xec;bb.bits.length<cap;pad^=0xec^0x11)bb.put(pad,8);
 const data:number[]=[];
 for(let i=0;i<bb.bits.length;i+=8)data.push(parseInt(bb.bits.slice(i,i+8).join(''),2));

 // 分块加纠错，再交错
 const nBlocks=BLOCKS[l][ver],eccLen=ECC_PER_BLOCK[l][ver],raw=Math.floor(rawModules(ver)/8);
 const nShort=nBlocks-raw%nBlocks,shortLen=Math.floor(raw/nBlocks),div=rsDivisor(eccLen),blocks:number[][]=[];
 for(let i=0,k=0;i<nBlocks;i++){
  const dat=data.slice(k,k+shortLen-eccLen+(i<nShort?0:1));k+=dat.length;
  const ecc=rsRemainder(dat,div);if(i<nShort)dat.push(0);
  blocks.push([...dat,...ecc]);
 }
 const codewords:number[]=[];
 for(let i=0;i<blocks[0].length;i++)blocks.forEach((b,j)=>{if(i!==shortLen-eccLen||j>=nShort)codewords.push(b[i]);});

 const size=ver*4+17;
 const mod=Array.from({length:size},()=>new Array<boolean>(size).fill(false));
 const fn=Array.from({length:size},()=>new Array<boolean>(size).fill(false));
 const set=(x:number,y:number,dark:boolean)=>{mod[y][x]=dark;fn[y][x]=true;};
 for(let i=0;i<size;i++){set(6,i,i%2===0);set(i,6,i%2===0);}
 const finder=(cx:number,cy:number)=>{for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){const x=cx+dx,y=cy+dy,d=Math.max(Math.abs(dx),Math.abs(dy));if(x>=0&&x<size&&y>=0&&y<size)set(x,y,d!==2&&d!==4);}};
 finder(3,3);finder(size-4,3);finder(3,size-4);
 const align=alignmentPositions(ver,size);
 align.forEach((ax,i)=>align.forEach((ay,j)=>{
  if((i===0&&j===0)||(i===0&&j===align.length-1)||(i===align.length-1&&j===0))return;
  for(let dy=-2;dy<=2;dy++)for(let dx=-2;dx<=2;dx++)set(ax+dx,ay+dy,Math.max(Math.abs(dx),Math.abs(dy))!==1);
 }));
 const drawFormat=(mask:number)=>{
  const d=FORMAT_BITS[level]<<3|mask;let r=d;
  for(let i=0;i<10;i++)r=(r<<1)^((r>>>9)*0x537);
  const bits=((d<<10)|r)^0x5412,bit=(i:number)=>((bits>>>i)&1)===1;
  for(let i=0;i<=5;i++)set(8,i,bit(i));
  set(8,7,bit(6));set(8,8,bit(7));set(7,8,bit(8));
  for(let i=9;i<15;i++)set(14-i,8,bit(i));
  for(let i=0;i<8;i++)set(size-1-i,8,bit(i));
  for(let i=8;i<15;i++)set(8,size-15+i,bit(i));
  set(8,size-8,true);
 };
 drawFormat(0);// 先占住格式区，放数据时跳过
 if(ver>=7){
  let r=ver;for(let i=0;i<12;i++)r=(r<<1)^((r>>>11)*0x1f25);
  const bits=ver<<12|r;
  for(let i=0;i<18;i++){const b=((bits>>>i)&1)===1,a=size-11+i%3,c=Math.floor(i/3);set(a,c,b);set(c,a,b);}
 }
 // 之字形放码字
 let i=0;
 for(let right=size-1;right>=1;right-=2){
  if(right===6)right=5;
  for(let v=0;v<size;v++)for(let j=0;j<2;j++){
   const x=right-j,up=((right+1)&2)===0,y=up?size-1-v:v;
   if(!fn[y][x]&&i<codewords.length*8){mod[y][x]=((codewords[i>>>3]>>>(7-(i&7)))&1)===1;i++;}
  }
 }
 // 八种掩码挑罚分最低的
 let best:boolean[][]|null=null,bestScore=Infinity;
 for(let m=0;m<8;m++){
  const g=mod.map((row,y)=>row.map((d,x)=>fn[y][x]?d:d!==MASKS[m](x,y)));
  const saved=mod.map(r=>[...r]);
  for(let y=0;y<size;y++)mod[y]=g[y];
  drawFormat(m);
  const s=penalty(mod);
  if(s<bestScore){bestScore=s;best=mod.map(r=>[...r]);}
  for(let y=0;y<size;y++)mod[y]=saved[y];
 }
 return best!;
}

/** 掩码罚分（标准 7.8.3 的四条规则），只影响好不好扫，不影响能不能解 */
function penalty(m:boolean[][]){
 const n=m.length;let score=0,dark=0;
 const line=(get:(i:number)=>boolean)=>{
  let s=0,run=1;
  for(let i=1;i<=n;i++){if(i<n&&get(i)===get(i-1))run++;else{if(run>=5)s+=run-2;run=1;}}
  // 1:1:3:1:1 的类定位图形，前后带 4 格浅色
  for(let i=0;i+10<n;i++){
   const p=[1,0,1,1,1,0,1].every((b,k)=>get(i+k)===!!b);
   if(p&&[7,8,9,10].every(k=>!get(i+k)))s+=40;
   const q=[1,0,1,1,1,0,1].every((b,k)=>get(i+4+k)===!!b);
   if(q&&[0,1,2,3].every(k=>!get(i+k)))s+=40;
  }
  return s;
 };
 for(let y=0;y<n;y++){score+=line(x=>m[y][x]);score+=line(x=>m[x][y]);}
 for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){const c=m[y][x];if(c===m[y][x+1]&&c===m[y+1][x]&&c===m[y+1][x+1])score+=3;}
 for(const row of m)for(const d of row)if(d)dark++;
 score+=Math.floor(Math.abs(dark*20-n*n*10)/(n*n))*10;
 return score;
}

/** 矩阵 → SVG path（每个深色格一个 1×1 方块），配合 viewBox="0 0 size+2*border size+2*border" 用 */
export function qrPath(m:boolean[][],border=4){
 let d='';
 m.forEach((row,y)=>row.forEach((dark,x)=>{if(dark)d+=`M${x+border} ${y+border}h1v1h-1z`;}));
 return d;
}

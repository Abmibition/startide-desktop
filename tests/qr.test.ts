import {describe,expect,it} from 'vitest';
import jsQR from 'jsqr';
import {qrMatrix,qrPath,type QrLevel} from '../src/qr';

// 把矩阵画成 RGBA 像素（每格 scale 像素，四周 4 格留白），交给手机端同一个解码库 jsQR 解
function decode(m:boolean[][],scale=3){
 const n=m.length+8,w=n*scale,px=new Uint8ClampedArray(w*w*4).fill(255);
 m.forEach((row,y)=>row.forEach((dark,x)=>{
  if(!dark)return;
  for(let dy=0;dy<scale;dy++)for(let dx=0;dx<scale;dx++){const o=(((y+4)*scale+dy)*w+(x+4)*scale+dx)*4;px[o]=px[o+1]=px[o+2]=0;}
 }));
 return jsQR(px,w,w,{inversionAttempts:'dontInvert'})?.data;
}
const BASE32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const code=(len:number,seed=1)=>{let s='STL1-',x=seed;while(s.length<len){x=(x*1103515245+12345)>>>0;s+=BASE32[x>>>27];}return s;};

describe('二维码编码',()=>{
 it('真实长度的配对码（约 720 字符）能被 jsQR 原样解回',()=>{
  const text=code(720),m=qrMatrix(text);
  expect(m.length).toBeLessThanOrEqual(89); // 字母数字模式下不超过 18 版，屏幕上扫得动
  expect(decode(m)).toBe(text);
 });
 it('字母数字模式：各版本、四种纠错等级都能解回',()=>{
  for(const level of ['L','M','Q','H'] as QrLevel[])
   for(const len of [1,2,10,25,47,77,114,154,195,224,279,335,395,468,535,614,718,850,1000,1250,1600,2000]){
    let m:boolean[][];
    try{m=qrMatrix(code(len,len),level);}catch{continue;} // H 级放不下最长的几个
    expect(decode(m,2),`${level} ${len}`).toBe(code(len,len));
   }
 });
 it('其他文字退回 UTF-8 字节模式',()=>{
  for(const text of ['hello, world','中文配对码：STL1-ABC','x'.repeat(300),'混合 Mixed 内容 '.repeat(40)])expect(decode(qrMatrix(text))).toBe(text);
 });
 it('7 版起带版本信息，版本 40 也能解',()=>{
  const text=code(4290,7),m=qrMatrix(text,'L');
  expect(m.length).toBe(177);
  expect(decode(m,2)).toBe(text);
 });
 it('放不下时报错，不画出错码',()=>{
  expect(()=>qrMatrix(code(5000),'M')).toThrow('放不进二维码');
 });
 it('SVG 路径只画深色格，带留白偏移',()=>{
  const m=[[true,false],[false,true]];
  expect(qrPath(m,1)).toBe('M1 1h1v1h-1zM2 2h1v1h-1z');
 });
});

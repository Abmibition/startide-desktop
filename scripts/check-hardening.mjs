import {getCurrentFuseWire,FuseV1Options} from '@electron/fuses';
import {getRawHeader,extractFile} from '@electron/asar';
import crypto from 'node:crypto';import fs from 'node:fs';import path from 'node:path';
const dir=process.argv[2],exe=path.join(dir,'StarTide.exe'),asar=path.join(dir,'resources','app.asar');
const wire=await getCurrentFuseWire(exe),fuses={};for(const [k,v] of Object.entries(FuseV1Options))if(typeof v==='number')fuses[k]=wire[v]===49?'on':wire[v]===48?'off':String(wire[v]);
const header=crypto.createHash('sha256').update(getRawHeader(asar).headerString).digest('hex');
const embedded=fs.readFileSync(exe).includes(Buffer.from(header));
console.log(JSON.stringify({version:JSON.parse(extractFile(asar,'package.json')).version,fuses,asarHeader:header.slice(0,16),headerHashEmbeddedInExe:embedded},null,1));

import {palette} from './helper.js';
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
function draw(t){canvas.width=innerWidth;canvas.height=innerHeight;ctx.fillStyle='#060e23';ctx.fillRect(0,0,innerWidth,innerHeight);for(let i=0;i<18;i++){ctx.strokeStyle=palette[i%2]+Math.round(18+i*3).toString(16).padStart(2,'0');ctx.lineWidth=1;ctx.beginPath();ctx.ellipse(innerWidth*.5+Math.sin(t/2500+i)*14,innerHeight*.5,150+i*28,70+i*16,-.35+t/40000,0,Math.PI*2);ctx.stroke();}requestAnimationFrame(draw);}requestAnimationFrame(draw);
// Only the opening has sound. StarTide's audio switch controls the output.
if(document.querySelector('main')){
 const context=new AudioContext(),volume=context.createGain(),now=context.currentTime;volume.gain.setValueAtTime(0,now);volume.gain.linearRampToValueAtTime(.008,now+1.2);volume.connect(context.destination);
 for(const frequency of [220,277.18,329.63,440]){const oscillator=context.createOscillator();oscillator.type='sine';oscillator.frequency.value=frequency;oscillator.connect(volume);oscillator.start();}
}

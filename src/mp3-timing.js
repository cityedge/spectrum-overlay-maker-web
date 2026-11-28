// Browser Media I/O 0.7.1 exposes the packet timeline. A recognized gapless tag
// can map that timeline onto the original program samples without scanning PCM.
async function mp3Timing(file, sampleRate, packetDuration) {
  const ascii=(bytes,i,n)=>String.fromCharCode(...bytes.subarray(i,i+n));
  const head=new Uint8Array(await file.slice(0,10).arrayBuffer());
  let offset=0;
  if(ascii(head,0,3)==='ID3') {
    if(head.length<10 || head.subarray(6,10).some(x=>x>=128)) return null;
    offset=10+head.subarray(6,10).reduce((n,x)=>n*128+x,0);
    if(head[3]===4 && (head[5]&16))offset+=10;
  }
  const frame=new Uint8Array(await file.slice(offset,offset+2048).arrayBuffer());
  if(frame.length<160 || frame[0]!==255 || (frame[1]&0xe6)!==0xe2)return null;
  const version=(frame[1]>>3)&3, mono=(frame[3]>>6)===3;
  if(version===1)return null;
  const mpeg1=version===3;
  const headerRate=[44100,48000,32000][(frame[2]>>2)&3]/(mpeg1?1:version===2?2:4);
  if(headerRate!==sampleRate)return null;
  const xing=4+(mpeg1?(mono?17:32):(mono?9:17));
  if(!['Xing','Info'].includes(ascii(frame,xing,4)))return null;
  const view=new DataView(frame.buffer), flags=view.getUint32(xing+4);
  if((flags&3)!==3 || flags>15)return null;
  const packets=view.getUint32(xing+8), encodedBytes=view.getUint32(xing+12);
  // Ignore stale tags, e.g. two concatenated files or a truncated download.
  const remainder=file.size-offset-encodedBytes;
  if(![0,128].includes(remainder))return null;
  const tag=xing+16+(flags&4?100:0)+(flags&8?4:0);
  if(tag+24>frame.length || !['LAME','Lavc','Lavf'].includes(ascii(frame,tag,4)))return null;
  const delay=frame[tag+21]*16+(frame[tag+22]>>4), padding=(frame[tag+22]&15)*256+frame[tag+23];
  const total=packets*(mpeg1?1152:576);
  if(Math.abs(packetDuration*sampleRate-total)>1 || padding<529 || delay+padding>=total)return null;
  // Layer III synthesis contributes 528 samples plus one sample of decoder delay.
  return {skip:delay+529,length:total-delay-padding};
}

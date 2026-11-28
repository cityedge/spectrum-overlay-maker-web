function mediaWorker() {
  const { rate, Analyzer, Resampler, draw } = spectrumEngine();
  let input, track, active, skipSamples=0, sampleLimit=Infinity, stop = '', sequence = Promise.resolve();
  const pendingWrites = new Map();
  let requestNumber = 0;
  async function open(file, signal) {
    input?.close();
    input = await BrowserMediaIO.openMedia(file);
    let info = await input.probe({ mode:'metadata', signal });
    track = info.tracks.find(t=>t.kind==='audio' && t.canDecode);
    if (!track) throw Error('NO_AUDIO');
    if (!(track.duration.seconds>0)) {
      info = await input.probe({ mode:'scan', signal });
      track = info.tracks.find(t=>t.id===track.id);
    }
    if (!(track.duration.seconds>0)) throw Error('NO_DURATION');
    const sr=track.audio.sampleRate;
    const timing=track.codec==='mp3'?await mp3Timing(file,sr,track.duration.seconds):null;
    skipSamples=timing?.skip??0;
    sampleLimit=timing?.length??(info.mimeType?.includes('mp4')?Math.round(track.duration.seconds*sr):Infinity);
    return { duration:Number.isFinite(sampleLimit)?sampleLimit/sr:track.duration.seconds, codec:track.codec, ...track.audio };
  }
  // Place every block on the source sample grid. Emit gaps in bounded pieces.
  async function* blocks(start, end, signal) {
    const sr=track.audio.sampleRate, channels=track.audio.channels;
    let cursor=Math.round(start*sr);
    const limit=Math.min(sampleLimit,Number.isFinite(end)?Math.round(end*sr):Infinity);
    if(cursor>=limit)return;
    const reader=input.audioPcmBlocks({start:(cursor+skipSamples)/sr,end:(limit+skipSamples)/sr,trackId:track.id,signal});
    try {
      for await(const pcm of reader) {
        if (pcm.sampleRate!==sr || pcm.numberOfChannels!==channels) throw Error('TRACK_CHANGE');
        const at=Math.round(pcm.timestamp*sr)-skipSamples;
        while(cursor<Math.min(at,limit)) {
          const len=Math.min(4096,at-cursor,limit-cursor);
          yield {at:cursor,planes:Array(channels).fill(new Float32Array(len))}; cursor+=len;
        }
        const skip=Math.max(0,cursor-at), count=Math.min(pcm.length-skip,limit-cursor);
        if(count>0) {
          yield {at:cursor,planes:pcm.channelData.map(p=>p.subarray(skip,skip+count))}; cursor+=count;
        }
      }
    } finally { await reader.return(); }
  }
  async function excerpt(msg, signal) {
    const sr=track.audio.sampleRate, channels=track.audio.channels;
    const startSample=Math.round(msg.start*sr), endSample=Math.round(msg.end*sr);
    const sourceAt=Math.max(0,Math.floor((msg.start-.5-.06)*sr)-64);
    const readAt=Math.max(0,sourceAt-(track.codec?.startsWith('pcm')?0:Math.ceil(.25*sr)));
    const pastEnd=Math.ceil((msg.end+.06)*sr)+64;
    const audio=Array.from({length:channels},()=>new Float32Array(endSample-startSample));
    const converter=new Resampler(sr,sourceAt), base=converter.next;
    const mono=new Float32Array(Math.ceil(pastEnd*rate/sr)-base+1);
    const append=chunk=>mono.set(chunk.data,chunk.first-base);
    for await(const {at,planes} of blocks(readAt/sr,pastEnd/sr,signal)) {
      const last=at+planes[0].length;
      const from=Math.max(startSample,at), to=Math.min(endSample,last);
      if(to>from) for(let c=0;c<channels;c++) audio[c].set(planes[c].subarray(from-at,to-at),from-startSample);
      if(last>sourceAt) append(converter.push(planes.map(p=>p.subarray(Math.max(0,sourceAt-at)))));
    }
    append(converter.push([new Float32Array()],true));
    return {base,mono,audio,sr,start:startSample/sr,end:endSample/sr};
  }

  // Sample the desktop estimator's evenly spaced Hann windows without retaining the scan.
  async function estimateRange(msg, signal) {
    const meta=await open(msg.file,signal);
    const seconds=Math.min(120,meta.duration), total=Math.round(seconds*rate), n=2048;
    const windows=Math.max(0,Math.floor((total-n)/(n/2))+1), count=Math.min(600,windows);
    const fft=new Analyzer({fft:n,bars:1}), power=new Float64Array(n/2+1);
    const ring=new Float32Array(n), frame=new Float32Array(n);
    const first=i=>windows>600?Math.floor(i*(total-n)/(count-1)):i*n/2;
    let seen=0, done=0;
    function consume(data) {
      for(const sample of data) {
        ring[seen++%n]=sample;
        if(done===count || seen!==first(done)+n)continue;
        for(let i=0;i<n;i++)frame[i]=ring[(seen+i)%n];
        fft.transformWindow(frame,0);
        for(let k=0;k<power.length;k++)power[k]+=fft.real[k]**2+fft.imag[k]**2;
        done++;
      }
    }
    const converter=new Resampler(meta.sampleRate);
    for await(const {planes} of blocks(0,seconds,signal))consume(converter.push(planes).data);
    consume(converter.push([new Float32Array()],true).data);
    const start=Math.ceil(20*n/rate), smooth=new Float64Array(power.length);
    let sum=0, peak=0;
    for(let k=start;k<power.length;k++){
      for(let j=-2;j<=2;j++)if(k+j>=start && k+j<power.length)smooth[k]+=(3-Math.abs(j))*power[k+j];
      sum+=smooth[k];peak=Math.max(peak,smooth[k]);
    }
    if(!sum)return {minHz:80,maxHz:12000};
    let cumulative=0, low=start, high=start, energetic=start;
    for(let k=start;k<smooth.length;k++){
      if(cumulative<sum*.002)low=k;
      if(cumulative<sum*.992)high=k;
      if(smooth[k]>=peak*.02)energetic=k;
      cumulative+=smooth[k];
    }
    const lower=Math.max(60,Math.min(160,low*rate/n)), step=lower<100?10:20;
    return {minHz:Math.round(lower/step)*step,maxHz:Math.round(Math.max(5000,Math.min(high,energetic)*rate/n)/100)*100};
  }

  function destination(index) {
    function send(action, data, transfer=[]) {
      const ticket=++requestNumber;
      return new Promise((resolve,reject)=>{
        pendingWrites.set(ticket,{resolve,reject});
        postMessage({kind:'disk',ticket,index,action,data},transfer);
      });
    }
    return new WritableStream({
      write(command) { const data=command.data.slice(); return send('write',{type:'write',position:command.position,data},[data.buffer]); },
      close() { return send('close'); }, abort() { return send('abort'); },
    });
  }
  async function render(msg, signal) {
    const writers=[], s=msg.settings, fps=s.fps, hop=rate/fps;
    try {
      await open(msg.file,signal);
      // Chromium can stretch canvas columns during RGB conversion at widths of 4n+2.
      // Render into aligned storage and pass the exact output crop to the writer.
      const surfaceWidth=Math.ceil(s.canvasW/4)*4;
      const canvas=new OffscreenCanvas(surfaceWidth,s.canvasH);
      const visibleRect={x:0,y:0,width:s.canvasW,height:s.canvasH};
      const ctx=canvas.getContext('2d',{alpha:false});
      for(let i=0;i<(s.pair?2:1);i++) {
        writers.push(await BrowserMediaIO.createMp4Writer({width:s.canvasW,height:s.canvasH,
          fps,videoBitrateMode:'quantizer',videoQuantizer:s.videoQuantizer,signal,target:{kind:'stream',stream:destination(i)}}));
      }
      const analyzer=new Analyzer(s), converter=new Resampler(track.audio.sampleRate);
      const capacity=8192, ring=new Float32Array(capacity), window=new Float32Array(s.fft);
      let frame=0, available=0, lastProgress=0;
      async function emit() {
        const first=frame*hop-s.fft/2;
        for(let i=0;i<window.length;i++) {
          const at=first+i;
          window[i]=at<0 || at>=available ? 0:ring[at%capacity];
        }
        analyzer.frame(window, first, frame);
        for(let i=0;i<writers.length;i++) {
          draw(ctx,s,analyzer,frame,i===1);
          if(surfaceWidth===s.canvasW)await writers[i].addVideoFrame(canvas);
          else {
            const source=new VideoFrame(canvas,{timestamp:Math.round(frame*1e6/fps),visibleRect});
            try { await writers[i].addVideoFrame(source); }
            finally { source.close(); }
          }
        }
        frame++;
        if(performance.now()-lastProgress>200) {
          postMessage({kind:'progress',frame,bytes:writers.reduce((n,w)=>n+w.bytes,0)});
          lastProgress=performance.now();
        }
      }
      async function consume(chunk) {
        for(const sample of chunk.data) {
          ring[available++%capacity]=sample;
          if(available>=frame*hop+s.fft/2) await emit();
          if(stop || signal.aborted) return;
        }
      }
      for await(const {planes} of blocks(0,Infinity,signal)) {
        if(stop) break;
        await consume(converter.push(planes));
      }
      if(!stop) {
        await consume(converter.push([new Float32Array()],true));
        while(!stop && frame*hop<available) await emit();
      }
      signal.throwIfAborted();
      if(frame===0) throw Error(stop?'EMPTY_PARTIAL':'NO_AUDIO');
      for(let i=0;i<writers.length;i++) {
        await writers[i].finish(); postMessage({kind:'saved',index:i,frames:frame});
      }
      return {frames:frame,partial:Boolean(stop)};
    } finally {
      await Promise.allSettled(writers.filter(w=>w.state==='open').map(w=>w.cancel()));
      input?.close();
    }
  }
  onmessage=({data:m})=>{
    if(m.kind==='ack') {
      const op=pendingWrites.get(m.ticket); if(op) { pendingWrites.delete(m.ticket); m.error?op.reject(Error(m.error)):op.resolve(); }
      return;
    }
    if(m.kind==='stop') { stop=m.mode; if(stop==='discard') active?.abort(); return; }
    if(m.kind==='invalidate') { active?.abort(); return; }
    if(!['open','excerpt','export','estimate'].includes(m.kind)) return;
    const controller=new AbortController();
    active?.abort(); active=controller;
    sequence=sequence.then(async()=>{
      try {
        controller.signal.throwIfAborted();
        let result;
        if(m.kind==='open') result=await open(m.file,controller.signal);
        if(m.kind==='estimate') result=await estimateRange(m,controller.signal);
        if(m.kind==='excerpt') result=await excerpt(m,controller.signal);
        if(m.kind==='export') {stop=''; result=await render(m,controller.signal);}
        controller.signal.throwIfAborted();
        postMessage({kind:'result',id:m.id,result},result.audio?[result.mono.buffer,...result.audio.map(p=>p.buffer)]:[]);
      } catch(e) { postMessage({kind:'error',id:m.id,error:[e.operation,e.message].filter(Boolean).join(' · ')}); }
    });
  };
}

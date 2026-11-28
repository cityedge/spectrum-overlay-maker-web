'use strict';

// The bundled PCM has already passed through the real preview's mono resampler.
function createDemoPreview(engine) {
  const bytes=atob(demoPcm16), length=bytes.length/2;
  const pad=1024; // Half of the largest selectable FFT window.
  const pcm=new Float32Array(length+2*pad);
  for(let i=0;i<length;i++) {
    const word=bytes.charCodeAt(2*i) | (bytes.charCodeAt(2*i+1)<<8);
    pcm[pad+i]=(word>=32768?word-65536:word)/32768;
  }
  // At first entry the recording has no preceding samples. At a loop seam it does.
  const intro=pcm.slice(0,3*pad);
  pcm.set(pcm.subarray(length,length+pad),0);
  pcm.set(pcm.subarray(pad,2*pad),pad+length);

  let analyzer=null, lastFrame=-1;
  return {
    resetAnalysis() { analyzer=null; },
    draw(ctx,style,time,force) {
      const frame=Math.floor(time*style.fps);
      if(analyzer && frame===lastFrame && !force)return;
      // Bound catch-up after a suspended tab, and prime a new analyzer at the current beat.
      const warmup=Math.ceil(.5*style.fps);
      const seed=!analyzer || frame<lastFrame || frame-lastFrame>warmup;
      if(seed) {
        analyzer=new engine.Analyzer(style);
        lastFrame=Math.max(0,frame-warmup)-1;
      }
      for(let i=lastFrame+1;i<=frame;i++) {
        const center=((i*analyzer.hop)%length+length)%length;
        const samples=i*analyzer.hop<pad?intro:pcm;
        analyzer.frame(samples,-(pad+center),0,seed && i>0 && i===lastFrame+1);
      }
      lastFrame=frame;
      engine.draw(ctx,style,analyzer,frame,false,true);
    }
  };
}

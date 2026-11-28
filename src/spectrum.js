// Shared by the preview, the export Worker and the numerical tests.
function spectrumEngine() {
  const rate = 24000, fps = 30, hop = rate / fps;
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
  const kernels = new Map();

  function filterBank(sourceRate) {
    if (kernels.has(sourceRate)) return kernels.get(sourceRate);
    const radius = 32, phases = 256;
    const cutoff = 0.94 * Math.min(1, rate / sourceRate);
    const table = Array.from({ length: phases }, (_, phase) => {
      const taps = new Float64Array(radius * 2);
      let sum = 0;
      for (let j = 0; j < taps.length; j++) {
        const x = j - radius + 1 - phase / phases;
        const window = .42 + .5 * Math.cos(Math.PI * x / radius) + .08 * Math.cos(2 * Math.PI * x / radius);
        taps[j] = window * (x === 0 ? cutoff : Math.sin(Math.PI * cutoff * x) / (Math.PI * x));
        sum += taps[j];
      }
      return taps.map(value => value / sum);
    });
    kernels.set(sourceRate, table);
    return table;
  }

  // Absolute integer positions keep the phase independent of PCM block boundaries.
  class Resampler {
    constructor(sourceRate, first = 0) {
      this.sourceRate = sourceRate;
      this.end = first;
      this.next = Math.ceil(first * rate / sourceRate);
      this.tail = new Float32Array();
      this.bank = sourceRate === rate ? null : filterBank(sourceRate);
    }
    push(planes, flush = false) {
      const length = planes[0].length, first = this.next;
      const mono = new Float32Array(length);
      for (const plane of planes) for (let i = 0; i < length; i++) mono[i] += plane[i] / planes.length;
      this.end += length;
      if (!this.bank) { this.next += length; return { first, data: mono }; }
      const samples = new Float32Array(this.tail.length + length);
      samples.set(this.tail); samples.set(mono, this.tail.length);
      const base = this.end - samples.length;
      const until = Math.max(first, Math.ceil((this.end - (flush ? 0 : 32)) * rate / this.sourceRate));
      const data = new Float32Array(until - first);
      for (let n = first; n < until; n++) {
        const product = n * this.sourceRate, center = Math.floor(product / rate);
        const taps = this.bank[Math.floor((product % rate) * 256 / rate)];
        const offset = center - 31 - base;
        let sum = 0;
        for (let j = Math.max(0, -offset), stop = Math.min(64, samples.length - offset); j < stop; j++)
          sum += samples[offset + j] * taps[j];
        data[n - first] = sum;
      }
      this.tail = samples.slice(-64); this.next = until;
      return { first, data };
    }
  }

  const boostExponents={gentle:2, standard:4, moderately_steep:6, steep:8, legacy:3};
  // NumPy rounds halfway group boundaries to the nearest even integer.
  function bandBoundary(position) {
    const below=Math.floor(position);
    return position-below===.5 ? below+below%2 : Math.round(position);
  }

  function aggregateBand(group) {
    const {values,topCount,scratch}=group;
    if(values.length===1)return values[0];
    let sum=0, highest=0;
    for(const value of values){sum+=value;highest=Math.max(highest,value);}
    let topMean=highest;
    if(topCount>1) {
      scratch.set(values);scratch.sort();
      let topSum=0;
      for(let i=scratch.length-topCount;i<scratch.length;i++)topSum+=scratch[i];
      topMean=topSum/topCount;
    }
    return .35*sum/values.length+.65*topMean;
  }

  class Analyzer {
    constructor(settings) {
      this.s = settings;
      this.fps = settings.fps ?? fps;
      this.hop = rate / this.fps;
      const n=settings.fft, display=settings.bars;
      const bands=Math.max(display,settings.analysisBands??0);
      this.relative=settings.motionMode==='relative';
      // The nominal band centers are logarithmically spaced, so their normalized log positions are evenly spaced.
      const exponent=boostExponents[settings.boostCurve]??3;
      this.boostDb=Float64Array.from({length:bands},(_,b)=>(settings.boost??0)*(b/Math.max(1,bands-1))**exponent);
      this.real = new Float64Array(n); this.imag = new Float64Array(n);
      this.permutation = new Uint16Array(n);
      this.window = new Float64Array(n); this.cos = new Float64Array(n/2); this.sin = new Float64Array(n/2);
      for (let i = 0; i < n; i++) {
        this.permutation[i] = (this.permutation[i >> 1] >> 1) | ((i & 1) * (n >> 1));
        this.window[i] = .5 - .5 * Math.cos(2 * Math.PI * i / (n - 1));
        if (i < n/2) { this.cos[i] = Math.cos(-2*Math.PI*i/n); this.sin[i] = Math.sin(-2*Math.PI*i/n); }
      }
      const high = Math.min(n/2+1,Math.floor((settings.maxHz??12000)*n/rate)+1);
      const low = Math.min(high-1,Math.max(1, Math.ceil((settings.minHz??80)*n/rate)));
      const binHz=rate/n, logLow=Math.log10(low*binHz);
      const logStep=(Math.log10((high-1)*binHz)-logLow)/bands;
      this.edges = [low]; this.ends = [];
      for (let b=1; b<bands; b++) {
        let edge;
        if(high-low>=bands) {
          // Match desktop geomspace in Hz, followed by search for the first FFT bin at or above each edge.
          const bin=this.relative ? 10**(logLow+b*logStep)/binHz : low*(high/low)**(b/bands);
          edge=clamp(Math.ceil(bin),this.edges[b-1]+1,high-(bands-b));
        } else {
          const bin=low+(high-1-low)*b/(bands-1);
          edge=this.relative?bandBoundary(bin):Math.round(bin);
        }
        this.edges.push(edge);
      }
      this.edges.push(high);
      for(let b=0;b<bands;b++) this.ends.push(Math.max(this.edges[b]+1,this.edges[b+1]));
      this.db=new Float32Array(bands);this.baseline=new Float32Array(bands);
      this.smoothed=new Float32Array(bands);
      this.heights=bands===display?this.smoothed:new Float32Array(display);
      this.peaks=new Float32Array(display);this.holds=new Int32Array(display);
      if(bands!==display) {
        this.groups=Array.from({length:display},(_,i)=>{
          const lo=bandBoundary(i*bands/display), hi=bandBoundary((i+1)*bands/display);
          const values=this.smoothed.subarray(lo,hi), topCount=Math.ceil(values.length*.35);
          return {values,topCount,scratch:topCount>1?new Float32Array(values.length):null};
        });
      }
      if(this.relative) {
        this.adjusted=new Float32Array(bands);this.sortedDb=new Float32Array(bands);
        this.percentileIndex=(bands-1)*settings.peakPercentile/100;
      }
    }
    transformWindow(samples, first) {
      const { s, real, imag, permutation, window } = this, n = s.fft;
      for (let i=0; i<n; i++) { real[permutation[i]] = (samples[first+i] || 0)*window[i]; imag[i] = 0; }
      for (let size=2; size<=n; size*=2) {
        const half = size/2, step = n/size;
        for (let k=0; k<n; k+=size) for (let j=0; j<half; j++) {
          const a=k+j, b=a+half, phase=j*step;
          const r=real[b]*this.cos[phase]-imag[b]*this.sin[phase];
          const v=real[b]*this.sin[phase]+imag[b]*this.cos[phase];
          real[b]=real[a]-r; imag[b]=imag[a]-v; real[a]+=r; imag[a]+=v;
        }
      }
    }
    spectrum(samples, base, index) {
      const {s,real,imag}=this, n=s.fft;
      this.transformWindow(samples,index*this.hop-n/2-base);
      for (let b=0; b<this.db.length; b++) {
        let sum = 0;
        for (let k=this.edges[b]; k<this.ends[b]; k++) sum += real[k]*real[k]+imag[k]*imag[k];
        const rms = 4/(n-1)*Math.sqrt(sum/(this.ends[b]-this.edges[b]));
        this.db[b]=20*Math.log10(Math.max(this.relative?1e-8:1e-9,rms));
      }
      return this.db;
    }
    motion(levels, seed=false) {
      const s=this.s;
      let floor=-72, range=66, gate=1;
      if(this.relative) {
        for(let b=0;b<levels.length;b++)this.adjusted[b]=levels[b]+s.gain+this.boostDb[b];
        this.sortedDb.set(this.adjusted);this.sortedDb.sort();
        const index=this.percentileIndex, lo=Math.floor(index);
        const peak=this.sortedDb[lo]+(index-lo)*(this.sortedDb[Math.ceil(index)]-this.sortedDb[lo]);
        // Removing the bottom fraction of the relative range leaves the same peak at 1.
        range=s.relativeRange*(1-s.baseCut);
        floor=peak-range;
        const energy=clamp((peak-s.gateMinDb)/Math.max(1e-6,s.gateMaxDb-s.gateMinDb),0,1);
        gate=energy*energy*(3-2*energy);
      }
      for(let b=0;b<levels.length;b++) {
        const db=this.relative?this.adjusted[b]:levels[b]+s.gain+this.boostDb[b];
        let target=clamp((db-floor)/range,0,1)*gate;
        if(s.pulse) {
          this.baseline[b]=seed?target:this.baseline[b]+(s.pulseSpeed??.25)*(target-this.baseline[b]);
          const transient=Math.max(0,target-this.baseline[b])/Math.max(.0001,1-this.baseline[b]);
          target=(1-s.pulse)*target+s.pulse*transient;
        }
        const old=this.smoothed[b];
        this.smoothed[b]=seed ? target : old+(target-old)*(target >= old ? s.attack : s.release);
      }
      for(let b=0;b<s.bars;b++) {
        if(this.groups)this.heights[b]=aggregateBand(this.groups[b]);
        // Compare at the precision shared by both arrays so a steady peak refreshes its hold.
        const value=this.heights[b];
        if (seed || value>=this.peaks[b]) { this.peaks[b]=value; this.holds[b]=Math.round(s.hold*this.fps); }
        else if (this.holds[b]>0) this.holds[b]--;
        else this.peaks[b]=Math.max(value,this.peaks[b]-1/Math.max(1,s.decay*this.fps));
      }
      return this;
    }
    frame(samples,base,index,seed=false) { return this.motion(this.spectrum(samples,base,index),seed); }
  }

  // Each settings snapshot is immutable and can serve every frame of an export.
  const palettes = new WeakMap();
  function colorPalette(settings, count, cells) {
    let byCount=palettes.get(settings);
    if (!byCount) { byCount=new Map(); palettes.set(settings,byCount); }
    if (byCount.has(count)) return byCount.get(count);
    const channels = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    const low = channels(settings.low), high = channels(settings.high);
    const palette = Array.from({length: count}, (_, index) => {
      const position = count === 1 ? Number(cells) : index / (count - 1);
      const mix = settings.colorMode === 'loop_band' ? 1 - Math.abs(2 * position - 1) : position;
      const rgb = low.map((value, i) => Math.round(value + (high[i] - value) * mix));
      return 'rgb(' + rgb.join(',') + ')';
    });
    byCount.set(count, palette);
    return palette;
  }

  // Gradients repeat at the same pixel heights throughout an export.
  const gradients = new WeakMap();
  function bodyColor(ctx, s, mid, height) {
    const pixels = Math.round(height);
    if (pixels <= 1 || s.low === s.high) return s.high;
    let cache = gradients.get(s);
    if (!cache || cache.mid !== mid) {
      cache = {mid, colors: new Map()};
      gradients.set(s, cache);
    }
    if (cache.colors.has(pixels)) return cache.colors.get(pixels);
    // The tip and root pixel centres receive the two endpoint colors.
    const tip = pixels - .5;
    const gradient = ctx.createLinearGradient(0, mid - tip, 0, s.dual ? mid + tip : mid - .5);
    gradient.addColorStop(0, s.high);
    if (s.dual) {
      gradient.addColorStop((tip - .5) / (2 * tip), s.low);
      gradient.addColorStop((tip + .5) / (2 * tip), s.low);
      gradient.addColorStop(1, s.high);
    } else {
      gradient.addColorStop(1, s.low);
    }
    cache.colors.set(pixels, gradient);
    return gradient;
  }

  function roundedBarWidth(width, height) {
    if (height >= width) return width;
    const initial = Math.min(width, Math.max(1.5, width * .24));
    const t = Math.min(1, height / Math.max(1, width * .85));
    return initial + (width - initial) * t * t * (3 - 2 * t);
  }

  function ledGrid(range, settings) {
    const pixels = Math.max(1, Math.round(range));
    const count = Math.min(pixels, settings.ledSegments ?? 16);
    // Preserve at least one lit pixel per cell, even on a short mirrored bar.
    const maxGap = count > 1 ? Math.floor((pixels - count) / (count - 1)) : 0;
    const gap = Math.min(settings.ledGap ?? 2, maxGap);
    const cellHeight = Math.floor((pixels - (count - 1) * gap) / count);
    return {count, gap, cellHeight, pitch:cellHeight + gap};
  }

  const glowShifts = {light:3, standard:2, strong:1};
  let glowContext, glowOutput;
  function prepareGlowSurface(width, height) {
    if (!glowContext || glowOutput.width!==width || glowOutput.height!==height) {
      glowContext=new OffscreenCanvas(width,height).getContext('2d',{alpha:false,willReadFrequently:true});
      glowOutput=glowContext.createImageData(width,height);
    }
    glowContext.fillStyle='black';
    glowContext.fillRect(0,0,width,height);
    return glowContext;
  }

  function applyEdgeGlow(ctx, result, shift) {
    const {width,height}=result, stride=width*4;
    const source=ctx.getImageData(0,0,width,height).data, dest=result.data;
    dest.set(source);
    // Read only original RGB values. A new halo pixel must never seed another pixel.
    for(let y=0;y<height;y++) {
      for(let x=0,i=y*stride;x<width;x++,i+=4) {
        if(source[i] || source[i+1] || source[i+2])continue;
        const up=y>0?i-stride:i, down=y+1<height?i+stride:i;
        const left=x>0?i-4:i, right=x+1<width?i+4:i;
        for(let c=0;c<3;c++)dest[i+c]=Math.max(source[up+c],source[down+c],source[left+c],source[right+c])>>shift;
      }
    }
    ctx.putImageData(result,0,0);
  }

  function draw(ctx, s, values, frameIndex, matte = false, preview = false) {
    const {width:w,height:h} = ctx.canvas;
    ctx.globalAlpha=1; ctx.fillStyle=matte?'white':'black'; ctx.fillRect(0,0,w,h);
    if(preview && s.opacity<1) {
      ctx.fillStyle='#343b39';ctx.fillRect(0,0,w,h);ctx.fillStyle='#454d4a';
      for(let y=0;y<h;y+=24) for(let x=(y%48?24:0);x<w;x+=48) ctx.fillRect(x,y,24,24);
    }
    if (!values) return;
    const sw=s.rectW??768, sh=s.rectH??128;
    // Keep the odd-size encoder padding outside the logical placement area.
    const native=s.size==='small';
    const areaW=native?sw:(s.canvasWidth??w), areaH=native?sh:(s.canvasHeight??h);
    const [row,column='center']=(s.anchor??'bottom').split('_');
    function position(space,edge,offset) {
      if(edge==='right'||edge==='bottom')return space-offset;
      if(edge==='center')return Math.floor(space/2)+offset;
      return offset;
    }
    const x=native?0:position(areaW-sw,column,s.offsetX??0), y=native?0:position(areaH-sh,row,s.offsetY??0);
    const left=Math.max(0,x), upper=Math.max(0,y);
    const visibleWidth=Math.min(areaW,x+sw)-left, visibleHeight=Math.min(areaH,y+sh)-upper;
    if(visibleWidth<=0 || visibleHeight<=0)return;
    ctx.save();ctx.beginPath();ctx.rect(left,upper,visibleWidth,visibleHeight);ctx.clip();
    const shift=!matte && s.opacity===1 && glowShifts[s.edgeGlow];
    if(shift) {
      // Include the neighbouring source pixel beyond each crop edge before placing the rectangle.
      const sx=Math.max(0,Math.floor(left-x)-1), sy=Math.max(0,Math.floor(upper-y)-1);
      const width=Math.min(sw,Math.ceil(left-x+visibleWidth)+1)-sx;
      const height=Math.min(sh,Math.ceil(upper-y+visibleHeight)+1)-sy;
      const layer=prepareGlowSurface(width,height);
      if(drawBars(layer,s,values,frameIndex,false,-sx,-sy,sw,sh)) {
        applyEdgeGlow(layer,glowOutput,shift);
        ctx.drawImage(layer.canvas,x+sx,y+sy);
      }
    } else {
      drawBars(ctx,s,values,frameIndex,matte,x,y,sw,sh);
    }
    ctx.restore();
  }

  function drawBars(ctx,s,values,frameIndex,matte,x,y,sw,sh) {
    const side=sw*(s.sideMargin??3)/100, margin=sh*(s.bottomMargin??7)/100;
    const half=s.dual?sh/2:sh;
    const range=Math.min(half-margin,half*(s.maxHeight??86)/100);
    const mid=y+(s.dual?half:sh-margin);
    const pitch=(sw-2*side)/s.bars, bw=Math.min(pitch,Math.max(1,pitch*s.width));
    const grid=s.led ? ledGrid(range,s) : null;
    const ledBase=Math.round(mid);
    const markerLength=clamp(Math.round(range*(s.peakLength??4)/100),2,10);
    const horizontal=s.colorMode==='band' || s.colorMode==='loop_band';
    const tipCells=grid && !matte && !horizontal && s.gradientEnd==='tip';
    const barTipGradient=!grid && !matte && !horizontal && s.gradientEnd!=='area';
    let bandColors, cellColors;
    if (matte) {
      ctx.fillStyle='#000';
    } else if (horizontal) {
      bandColors=colorPalette(s,s.bars,false);
    } else if (grid && !tipCells) {
      cellColors=colorPalette(s,grid.count,true);
    } else if (!grid && !barTipGradient) {
      ctx.fillStyle=bodyColor(ctx,s,mid,range);
    }
    let offset=0;
    if (s.scrollMode==='left' || s.scrollMode==='right') {
      const steps=Math.floor(frameIndex/s.scrollStep)%s.bars;
      offset=s.scrollMode==='left'?steps:s.bars-steps;
    }
    ctx.globalAlpha=s.opacity;
    let drew=false;
    const rect=(x,y,w,h,radius=s.radius)=>{ if (h<=0) return; drew=true; if (radius) {
      ctx.beginPath(); ctx.roundRect(x,y,w,h,Math.min(w/2,h/2,radius)); ctx.fill();
    } else ctx.fillRect(x,y,w,h); };
    function normalRect(bx, by, height, rise, narrow) {
      if(narrow && s.radius && rise<bw) {
        const center=bx+bw/2, width=roundedBarWidth(bw,rise);
        const left=Math.round(center-width/2), right=Math.round(center+width/2);
        rect(left,by,Math.max(1,right-left),height);
      } else {
        rect(bx,by,bw,height);
      }
    }
    function drawCells(bx, first, end, colors) {
      if(first>=end)return;
      if(grid.gap===0 && !colors) {
        // Contiguous cells form one stepped bar, including when corners are rounded.
        drew=true;
        const length=(end-first)*grid.cellHeight;
        ctx.fillRect(bx,ledBase-end*grid.cellHeight,bw,length);
        if(s.dual)ctx.fillRect(bx,ledBase+first*grid.cellHeight,bw,length);
        return;
      }
      for(let cell=first;cell<end;cell++) {
        const offset=cell*grid.pitch;
        if(colors)ctx.fillStyle=colors[cell];
        const radius=grid.gap===0?0:s.radius;
        rect(bx,ledBase-offset-grid.cellHeight,bw,grid.cellHeight,radius);
        if(s.dual)rect(bx,ledBase+offset,bw,grid.cellHeight,radius);
      }
    }
    const peaksOnly=s.peakMode==='peaks_only';
    const markers=s.peakMode==='marker' || peaksOnly;
    const body=s.peakMode==='peak_bars'?values.peaks:values.heights;
    const gamma=s.gamma??1;
    for(let b=0;b<s.bars;b++) {
      // Keep motion and held peaks in source-band order until the final draw.
      const band=(b+offset)%s.bars;
      const bx=x+side+b*pitch+(pitch-bw)/2;
      const rawLevel=peaksOnly?0:body[band], rawPeak=values.peaks[band];
      const level=gamma===1?rawLevel:rawLevel**gamma;
      const hasMarker=markers && rawPeak>rawLevel+1e-5;
      const held=hasMarker && gamma!==1?rawPeak**gamma:rawPeak;
      if(bandColors)ctx.fillStyle=bandColors[band];
      if(grid) {
        const lit=Math.round(level*grid.count);
        if(lit)drawCells(bx,0,lit,tipCells?colorPalette(s,lit,true):cellColors);
        if(hasMarker) {
          const end=Math.min(grid.count, Math.floor(held*grid.count)+1);
          if(tipCells)ctx.fillStyle=s.high;
          drawCells(bx,Math.max(lit,end-(s.peakSegments??1)),end,cellColors);
        }
      } else {
        const height=level*range, peak=held*range;
        if(height>0) {
          if(barTipGradient)ctx.fillStyle=bodyColor(ctx,s,mid,height);
          normalRect(bx,mid-height,height*(s.dual?2:1),height,!s.dual);
        }
        if(hasMarker && (peaksOnly?Math.round(peak)>0:peak>height+1)) {
          const length=Math.min(markerLength,peak-height);
          if(barTipGradient)ctx.fillStyle=s.high;
          normalRect(bx,mid-peak,length,peak,true);
          if(s.dual)rect(bx,mid+peak-length,bw,length);
        }
      }
    }
    return drew;
  }
  return { Resampler, Analyzer, draw, fps, hop, rate };
}
if (typeof module !== 'undefined') module.exports = spectrumEngine();

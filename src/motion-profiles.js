'use strict';

const motionChoiceIds = ['responseSpeed', 'bounceStrength', 'sensitivityLevel', 'motionDetail', 'heightContrast'];

// Desktop qualitative profiles for the selected number of displayed bars.
// Keep percentages as whole numbers until the final conversion to slider units.
function quickMotionSettings({bars, fps = 30, responseSpeed, bounceStrength, sensitivityLevel, motionDetail, heightContrast}) {
  const speed = {
    slow: {fft: 2048, attack: 84, release: 58},
    standard: {fft: 1024, attack: 95, release: 76},
    fast: {fft: 512, attack: 100, release: 88}
  }[responseSpeed];
  const bounce = {
    subtle: {range: 34, cut: 10, pulse: 65, tracking: 18},
    standard: {range: 30, cut: 12, pulse: 80, tracking: 25},
    large: {range: 28, cut: 16, pulse: 90, tracking: 35}
  }[bounceStrength];
  const gain = {low: 4, standard: 8, high: 12}[sensitivityLevel];
  const detailBands = {smooth: 48, standard: 64, detailed: 96}[motionDetail];
  const contrast = {
    flat: {range: 4, cut: -3, percentile: 88, gamma: .95},
    standard: {range: 0, cut: 0, percentile: 90, gamma: .85},
    high: {range: -4, cut: 4, percentile: 92, gamma: .80}
  }[heightContrast];
  if (!speed || !bounce || !gain || !detailBands || !contrast) return null;

  let {fft, release} = speed;
  let pulse = bounce.pulse;
  let analysisBands = detailBands;
  if (bars <= 18) {
    analysisBands = Math.max(72, detailBands);
    release += 5;
    pulse += 4;
  } else if (bars >= 48) {
    analysisBands = Math.max(bars, detailBands);
    release -= 3;
    pulse -= 4;
  } else if (bars >= 32) {
    analysisBands = Math.max(64, detailBands);
    release -= 2;
    pulse -= 3;
  }
  let tracking = bounce.tracking;
  if (motionDetail === 'smooth') {
    fft = Math.max(fft, 1024);
    release -= 4;
    tracking -= 3;
  } else if (motionDetail === 'detailed') {
    fft = Math.min(fft, 1024);
    release += 5;
    tracking += 5;
  }
  if (fps >= 50) {
    release -= 5;
    tracking -= 4;
  }
  return {
    motionMode: 'relative', fft, gain, analysisBands,
    attack: speed.attack / 100, release: release / 100,
    pulse: pulse / 100, pulseSpeed: tracking / 100,
    relativeRange: bounce.range + contrast.range, baseCut: (bounce.cut + contrast.cut) / 100,
    peakPercentile: contrast.percentile, gamma: contrast.gamma, gateMinDb: -60, gateMaxDb: -6
  };
}

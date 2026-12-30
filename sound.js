// All sound is synthesised, so nothing has to load. Started by the opening click.
let ctx, out, wet, on = true;

function boot() {
  if (ctx) { ctx.resume(); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  out = ctx.createGain(); out.gain.value = on ? 0.9 : 0;
  const limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -10;
  out.connect(limiter).connect(ctx.destination);
  // room: decaying noise as an impulse response
  const n = ctx.sampleRate * 3.2, ir = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let c = 0; c < 2; c++) { const d = ir.getChannelData(c); for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.4); }
  const conv = ctx.createConvolver(); conv.buffer = ir;
  wet = ctx.createGain(); wet.gain.value = 0.55;
  wet.connect(conv).connect(out);
}

function noise(at, dur, { f0, f1, q = 1, gain, attack = 0.02, type = 'bandpass', send = 0.3, grain = 0 }) {
  const n = Math.ceil(ctx.sampleRate * dur), b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0);
  let g = 1;
  for (let i = 0; i < n; i++) {
    if (grain && Math.random() < grain) g = Math.random() ** 3 * 2.4; // crackle, for paper
    g += ((grain ? 0.12 : 1) - g) * 0.004;
    d[i] = (Math.random() * 2 - 1) * (grain ? g : 1);
  }
  const s = ctx.createBufferSource(); s.buffer = b;
  const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
  f.frequency.setValueAtTime(f0, at); f.frequency.exponentialRampToValueAtTime(f1, at + dur);
  const a = ctx.createGain(); a.gain.setValueAtTime(0.0001, at); a.gain.linearRampToValueAtTime(gain, at + attack); a.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  s.connect(f).connect(a); a.connect(out);
  const w = ctx.createGain(); w.gain.value = send; a.connect(w).connect(wet);
  s.start(at);
}

function bell(at, freq, gain, dur = 3.2, pan = 0) {
  const p = ctx.createStereoPanner(); p.pan.value = pan;
  [[1, 1], [2.001, 0.34], [3.01, 0.14], [5.43, 0.05]].forEach(([m, g]) => {
    const o = ctx.createOscillator(), a = ctx.createGain(); o.frequency.value = freq * m;
    a.gain.setValueAtTime(0.0001, at); a.gain.exponentialRampToValueAtTime(gain * g, at + 0.008); a.gain.exponentialRampToValueAtTime(0.0001, at + dur / Math.sqrt(m));
    o.connect(a).connect(p); o.start(at); o.stop(at + dur + 0.1);
  });
  p.connect(out); const w = ctx.createGain(); w.gain.value = 0.8; p.connect(w).connect(wet);
}

function pad(at, freqs, gain, dur) {
  const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(220, at); f.frequency.exponentialRampToValueAtTime(1700, at + dur * 0.35); f.frequency.exponentialRampToValueAtTime(260, at + dur);
  const a = ctx.createGain(); a.gain.setValueAtTime(0.0001, at); a.gain.linearRampToValueAtTime(gain, at + dur * 0.3); a.gain.linearRampToValueAtTime(0.0001, at + dur);
  freqs.forEach(q => [-5, 5].forEach(det => { const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = q; o.detune.value = det; o.connect(f); o.start(at); o.stop(at + dur + 0.1); }));
  f.connect(a); a.connect(out); a.connect(wet);
}

export const sound = {
  get on() { return on; },
  toggle() { on = !on; if (ctx) out.gain.linearRampToValueAtTime(on ? 0.9 : 0, ctx.currentTime + 0.15); return on; },
  wake() { if (ctx && ctx.state === 'suspended') ctx.resume(); }, // touch screens only allow sound once the finger lifts
  lift() { try { boot(); const t = ctx.currentTime + 0.01; noise(t, 0.7, { f0: 500, f1: 1500, q: 0.6, gain: 0.16, attack: 0.15, send: 0.4 }); } catch (e) { /* no audio, carry on */ } },
  thud(k) { try { boot(); const t = ctx.currentTime + 0.005; noise(t, 0.22, { f0: 300, f1: 70, gain: 0.25 + 0.45 * k, attack: 0.003, type: 'lowpass', send: 0.2 }); } catch (e) { /* no audio, carry on */ } },
  found() {
    try {
      boot(); const t = ctx.currentTime + 0.02;
      [880, 1108.73, 1318.51, 1760, 2217.46].forEach((f, i) => bell(t + i * 0.085, f, 0.075 - i * 0.007, 3, (i % 2 ? 1 : -1) * 0.3));
      noise(t + 0.05, 1.2, { f0: 5200, f1: 3000, q: 0.8, gain: 0.14, attack: 0.04, grain: 0.0035, send: 0.4 });
      pad(t, [146.83, 220, 277.18, 329.63], 0.03, 4);
    } catch (e) { /* no audio, carry on */ }
  },
  // times match the opening timeline in main.js
  open() {
    try {
      boot(); const t = ctx.currentTime + 0.03;
      noise(t, 0.16, { f0: 260, f1: 90, gain: 0.5, attack: 0.004, type: 'lowpass', send: 0.15 });          // press
      noise(t + 0.3, 0.55, { f0: 1900, f1: 3400, q: 0.7, gain: 0.34, attack: 0.08, grain: 0.004 });         // lid slides
      pad(t + 0.35, [73.42, 110, 146.83, 220, 277.18, 329.63], 0.05, 7.5);                                  // light blooms
      noise(t + 1.15, 1.1, { f0: 300, f1: 1500, q: 0.6, gain: 0.26, attack: 0.3, send: 0.6 });              // whoosh
      [587.33, 739.99, 880, 1108.73, 1318.51, 1760].forEach((f, i) => bell(t + 1.25 + i * 0.105, f, 0.075 - i * 0.006, 3.4, (i % 2 ? 1 : -1) * 0.35));
      noise(t + 1.3, 1.4, { f0: 5200, f1: 3000, q: 0.8, gain: 0.16, attack: 0.05, grain: 0.0035, send: 0.4 }); // confetti
      noise(t + 2.2, 0.9, { f0: 1300, f1: 2600, q: 0.7, gain: 0.2, attack: 0.15, grain: 0.005 });           // card leaves the shred
      bell(t + 4.0, 440, 0.07, 4.5); bell(t + 4.0, 659.25, 0.05, 4.5, 0.3); bell(t + 4.12, 1108.73, 0.04, 4.5, -0.3);
    } catch (e) { /* no audio, carry on */ }
  },
  close() {
    try {
      boot(); const t = ctx.currentTime + 0.02;
      noise(t + 0.2, 1.1, { f0: 1300, f1: 320, q: 0.6, gain: 0.18, attack: 0.3, send: 0.5 });
      noise(t + 2.35, 0.2, { f0: 340, f1: 80, gain: 0.5, attack: 0.004, type: 'lowpass', send: 0.2 });
    } catch (e) { /* no audio, carry on */ }
  }
};

// The microphone for calls. The browser removes echo, then RNNoise, a small speech
// model that runs on this device, removes background noise. If the model can't run
// here, the call uses the browser's own noise filter alone.
const DIR = '/vendor/rnnoise/';
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

export async function openMic() {
  const raw = await navigator.mediaDevices.getUserMedia({
    // voiceIsolation is the system's own filter. Browsers that can't use it ignore it.
    audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, voiceIsolation: true, channelCount: 1 },
  });
  const plain = raw.getAudioTracks()[0];
  const mic = { track: plain, raw: plain, canFilter: false, filtering: false, setFilter() {}, close() { plain.stop(); } };
  if (plain.getSettings().voiceIsolation) return mic;

  let ctx;
  try {
    // The model only understands sound at 48 kHz.
    ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    const file = WebAssembly.validate(SIMD) ? 'rnnoise_simd.wasm' : 'rnnoise.wasm';
    const [wasm] = await Promise.all([
      fetch(DIR + file).then((r) => { if (!r.ok) throw new Error(`noise filter ${r.status}`); return r.arrayBuffer(); }),
      ctx.audioWorklet.addModule(`${DIR}worklet.js`),
      ctx.resume(),
    ]);
    const source = ctx.createMediaStreamSource(raw);
    const filter = new AudioWorkletNode(ctx, '@sapphi-red/web-noise-suppressor/rnnoise', {
      channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1], processorOptions: { maxChannels: 1, wasmBinary: wasm },
    });
    const out = ctx.createMediaStreamDestination();
    out.channelCount = 1;
    filter.connect(out);
    source.connect(filter);
    return Object.assign(mic, {
      track: out.stream.getAudioTracks()[0], canFilter: true, filtering: true,
      setFilter(on) {
        if (on === mic.filtering) return;
        mic.filtering = on;
        source.disconnect();
        source.connect(on ? filter : out);
      },
      close() { plain.stop(); filter.port.postMessage('destroy'); ctx.close(); },
    });
  } catch (e) {
    console.info('Using the browser’s own noise filter.', e);
    ctx?.close();
    return mic;
  }
}

async function openCapture({ onFrame, onError, signal }) {
  const target = 16000;
  const frameSize = 1280; // 80 ms, mono PCM16LE on the browser host.
  const devices = globalThis.navigator?.mediaDevices;
  const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
  const cancelled = () => Object.assign(new Error('录音已取消'), { name: 'AbortError' });
  if (signal?.aborted) throw cancelled();
  if (!devices?.getUserMedia || !Context) throw new Error('当前页面不支持麦克风录音');

  let stream, context, source, node, moduleURL, timer, drain, wake;
  let started = false, closed = false, closing, stopping, failure;
  const interrupted = new Promise(resolve => { wake = resolve; });

  function stopTracks(media) {
    for (const track of media.getTracks()) {
      track.removeEventListener('ended', lostInput);
      track.stop();
    }
  }

  function release() {
    if (closed) return closing;
    closed = true;
    signal?.removeEventListener('abort', release);
    clearTimeout(timer);
    wake();
    drain?.();
    if (moduleURL) URL.revokeObjectURL(moduleURL);
    if (stream) stopTracks(stream);
    if (node?.port) {
      node.port.onmessage = node.port.onmessageerror = node.onprocessorerror = null;
      node.port.close();
    } else if (node) node.onaudioprocess = null;
    source?.disconnect();
    node?.disconnect();
    if (context) context.onstatechange = null;
    closing = (async () => {
      try { if (context && context.state !== 'closed') await context.close(); } catch {}
    })();
    return closing;
  }

  function fail(message) {
    if (closed) return;
    failure = new Error(message);
    release();
    if (started) onError?.(failure);
  }

  function lostInput() { fail('麦克风连接已断开'); }

  let frame = new Int16Array(frameSize), used = 0;
  function sendFrame() {
    const ready = frame;
    frame = new Int16Array(frameSize);
    used = 0;
    try { onFrame(ready); } catch { fail('音频帧处理失败'); }
  }

  function emit(sample) {
    const x = Math.max(-1, Math.min(1, sample));
    frame[used++] = Math.round(x * (x < 0 ? 32768 : 32767));
    if (used === frameSize) sendFrame();
  }

  // Windowed-sinc low-pass with fractional delays. Keep both history and
  // integer clock across blocks, including at non-integral ratios (44.1 kHz).
  function resampler(rate) {
    if (rate === target) return samples => {
      for (let i = 0; !closed && i < samples.length; i++) emit(samples[i]);
    };
    const radius = Math.ceil(16 * Math.max(1, rate / target));
    const cutoff = 0.9 * Math.min(1, target / rate);
    const kernels = Array.from({ length: 65 }, (_, phase) => {
      const taps = new Float32Array(2 * radius + 1);
      let sum = 0;
      for (let i = 0; i < taps.length; i++) {
        const t = i - radius - phase / 64;
        if (Math.abs(t) >= radius) continue;
        const a = Math.PI * t;
        const sinc = t === 0 ? cutoff : Math.sin(a * cutoff) / a;
        taps[i] = sinc * (1 + Math.cos(a / radius)) / 2;
        sum += taps[i];
      }
      for (let i = 0; i < taps.length; i++) taps[i] /= sum;
      return taps;
    });
    let history = new Float32Array(radius), tick = 0;
    return (samples = new Float32Array(radius)) => {
      const block = new Float32Array(history.length + samples.length);
      block.set(history);
      block.set(samples, history.length);
      while (!closed && tick < (block.length - 2 * radius) * target) {
        const i = Math.floor(tick / target);
        const taps = kernels[Math.round((tick % target) * 64 / target)];
        let x = 0;
        for (let j = 0; j < taps.length; j++) x += block[i + j] * taps[j];
        tick += rate;
        emit(x);
      }
      const consumed = Math.floor(tick / target);
      history = block.slice(consumed);
      tick -= consumed * target;
    };
  }

  // The worklet writes no output, so connecting it to the destination keeps
  // the graph pulling without monitoring the microphone through the speakers.
  const processor = `
    class MicInput extends AudioWorkletProcessor {
      constructor() {
        super();
        this.block = new Float32Array(512);
        this.used = 0;
        this.port.onmessage = () => {
          this.done = true;
          if (this.used) this.port.postMessage(this.block.slice(0, this.used));
          this.port.postMessage(null);
        };
      }
      process(inputs) {
        if (this.done) return false;
        const input = inputs[0][0];
        if (input) for (let i = 0; i < input.length; i++) {
          this.block[this.used++] = input[i];
          if (this.used === this.block.length) {
            this.port.postMessage(this.block, [this.block.buffer]);
            this.block = new Float32Array(512);
            this.used = 0;
          }
        }
        return true;
      }
    }
    registerProcessor('qwen-mic-input', MicInput);
  `;

  let feed;
  async function start() {
    const media = await devices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false,
    });
    // The permission prompt cannot be cancelled. A late grant must never start audio.
    if (closed) return stopTracks(media);
    stream = media;
    const track = stream.getAudioTracks()[0];
    if (!track || track.readyState === 'ended') return lostInput();
    track.addEventListener('ended', lostInput);
    context = new Context();
    if (context.state !== 'running') {
      timer = setTimeout(() => fail('音频启动超时，请点击重试'), 4000);
      await context.resume();
      clearTimeout(timer);
      if (closed) return;
    }
    source = context.createMediaStreamSource(stream);
    feed = resampler(context.sampleRate);
    if (context.audioWorklet && globalThis.AudioWorkletNode) {
      try {
        moduleURL = URL.createObjectURL(new Blob([processor], { type: 'text/javascript' }));
        await context.audioWorklet.addModule(moduleURL);
        if (closed) return;
        node = new AudioWorkletNode(context, 'qwen-mic-input', {
          channelCount: 1, channelCountMode: 'explicit', outputChannelCount: [1],
        });
      } catch {
        // Some browser policies disallow blob modules. Use ScriptProcessor below.
        if (closed) return;
      } finally {
        if (moduleURL && !closed) URL.revokeObjectURL(moduleURL);
        moduleURL = undefined;
      }
    }
    if (node) {
      node.port.onmessage = ({ data }) => {
        if (closed) return;
        if (data === null) drain?.();
        else feed(data);
      };
      node.onprocessorerror = node.port.onmessageerror = () => fail('音频采集异常');
    } else {
      node = context.createScriptProcessor(512, 1, 1);
      node.onaudioprocess = event => {
        if (closed) return;
        feed(event.inputBuffer.getChannelData(0));
        drain?.();
      };
    }
    context.onstatechange = () => {
      if (context.state !== 'running' && !stopping) fail('录音已中断');
    };
    if (context.state !== 'running') return fail('音频启动失败，请点击重试');
    source.connect(node);
    node.connect(context.destination);
  }

  async function finish() {
    if (closed) return closing;
    try {
      // Worklet posts its tail before the null acknowledgement. Legacy capture
      // delivers one more buffer. Never hold the mic indefinitely for either.
      await new Promise(resolve => {
        drain = resolve;
        timer = setTimeout(resolve, 180);
        node.port?.postMessage('flush');
      });
      if (closed) return;
      if (context.sampleRate !== target) feed(); // zero-extend only the FIR lookahead
      if (!closed && used) sendFrame(); // pad only a non-empty last frame
    } finally {
      await release();
    }
  }

  signal?.addEventListener('abort', release, { once: true });
  try {
    await Promise.race([start(), interrupted]);
    if (closed) throw failure || cancelled();
    started = true;
    return { stop: () => (stopping ??= finish()) };
  } catch (error) {
    await release();
    if (signal?.aborted) throw cancelled();
    if (failure) throw failure;
    if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') throw new Error('请允许使用麦克风');
    if (error?.name === 'NotFoundError') throw new Error('未找到麦克风');
    if (error?.name === 'NotReadableError') throw new Error('麦克风被占用或不可用');
    throw new Error('无法启动麦克风录音');
  }
}

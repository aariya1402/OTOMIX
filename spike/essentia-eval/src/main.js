const status = document.querySelector('#status');
const fileInput = document.querySelector('#audio-file');
const durationInput = document.querySelector('#analysis-seconds');
const result = document.querySelector('#result');
const worker = new Worker(new URL('./analysis.worker.js', import.meta.url), { type: 'module' });
const navigationStart = performance.timeOrigin;

worker.addEventListener('message', ({ data }) => {
  if (data.type === 'ready') {
    const coldLoadMs = Math.round(performance.timeOrigin + performance.now() - navigationStart);
    status.textContent = `Ready; worker and WASM initialized in ${coldLoadMs} ms`;
    fileInput.disabled = false;
    durationInput.disabled = false;
    console.log('ESSENTIA_READY', { coldLoadMs, version: data.version });
    return;
  }

  if (data.type === 'result') {
    status.textContent = `Analysis completed in ${data.elapsedMs} ms`;
    result.textContent = JSON.stringify(data.features, null, 2);
    console.log('ESSENTIA_RESULT', data);
    return;
  }

  if (data.type === 'error') {
    status.textContent = `Error: ${data.message}`;
    console.error('ESSENTIA_ERROR', data);
  }
});

worker.addEventListener('error', (event) => {
  status.textContent = `Worker error: ${event.message}`;
  console.error('ESSENTIA_WORKER_ERROR', event.message);
});

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;

  status.textContent = `Decoding ${file.name}…`;
  result.textContent = '';
  try {
    const context = new AudioContext();
    const audioBuffer = await context.decodeAudioData(await file.arrayBuffer());
    const maxSeconds = Number(durationInput.value);
    const sampleCount = maxSeconds === 0
      ? audioBuffer.length
      : Math.min(audioBuffer.length, Math.floor(maxSeconds * audioBuffer.sampleRate));
    const channel = audioBuffer.getChannelData(0).subarray(0, sampleCount).slice();
    await context.close();
    status.textContent = `Analyzing ${file.name}…`;
    worker.postMessage({
      type: 'analyze',
      filename: file.name,
      pcm: channel.buffer,
      sampleRate: audioBuffer.sampleRate,
      sourceDurationSeconds: audioBuffer.duration,
    }, [channel.buffer]);
  } catch (error) {
    status.textContent = `Decode error: ${error instanceof Error ? error.message : String(error)}`;
    console.error('AUDIO_DECODE_ERROR', error);
  }
});

worker.postMessage({ type: 'init' });

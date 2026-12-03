export function attachAnalyzer(analyze) {
  const fileInput = document.querySelector('#audio-file');
  const durationInput = document.querySelector('#duration');
  const status = document.querySelector('#status');
  const result = document.querySelector('#result');

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    if (!file) return;

    const context = new AudioContext();
    status.textContent = `Decoding ${file.name}`;
    result.textContent = '';

    try {
      let decoded = await context.decodeAudioData(await file.arrayBuffer());
      const requestedSeconds = Number(durationInput.value);
      const sampleCount = Math.min(
        decoded.length,
        Math.floor(requestedSeconds * decoded.sampleRate),
      );
      const excerpt = context.createBuffer(
        decoded.numberOfChannels,
        sampleCount,
        decoded.sampleRate,
      );

      for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
        excerpt.copyToChannel(
          decoded.getChannelData(channel).subarray(0, sampleCount),
          channel,
        );
      }

      const metadata = {
        filename: file.name,
        sizeBytes: file.size,
        sourceDurationSeconds: decoded.duration,
        analyzedSeconds: sampleCount / decoded.sampleRate,
        sampleRate: decoded.sampleRate,
      };
      decoded = null;
      await context.close();

      status.textContent = `Analyzing ${file.name}`;
      const startedAt = performance.now();
      const features = await analyze(excerpt);
      const elapsedMs = Math.round(performance.now() - startedAt);
      status.textContent = `Completed in ${elapsedMs} ms`;
      result.textContent = JSON.stringify({ ...metadata, elapsedMs, features }, null, 2);
    } catch (error) {
      status.textContent = `Error: ${error instanceof Error ? error.message : String(error)}`;
      result.textContent = '';
    } finally {
      if (context.state !== 'closed') await context.close();
    }
  });
}

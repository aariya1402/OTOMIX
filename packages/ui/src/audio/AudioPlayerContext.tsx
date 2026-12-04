import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { AudioParamAutomation, TransitionPlan } from '@otomix/core';
import { fetchAudioBlob } from '../api/client';
import { createDspChain } from './dsp-chain';
import type { DspChain } from './dsp-chain';

export interface AudioTrackSource {
  readonly trackId: string;
  readonly title: string;
  readonly url?: string | null;
  readonly localUrl?: string;
}

export interface ScheduleTransitionRequest {
  readonly plan: TransitionPlan;
  readonly automations: readonly AudioParamAutomation[];
  /** Delay from now before beat 0 of the transition; defaults to 0. */
  readonly startDelay?: number;
}

interface AudioPlayerValue {
  readonly currentTrackId: string | null;
  readonly isPlayingMix: boolean;
  readonly isExporting: boolean;
  readonly error: string | null;
  /** True when the AudioWorklet DSP is unavailable (chop windows are skipped, gain/EQ/filter still apply). */
  readonly isDspDegraded: boolean;
  readonly playTrack: (track: AudioTrackSource) => Promise<void>;
  readonly playMix: (tracks: readonly AudioTrackSource[]) => Promise<void>;
  readonly exportMix: (tracks: readonly AudioTrackSource[]) => Promise<void>;
  readonly stop: () => void;
  /** Applies a compiled transition (DspPort.scheduleTransition) to the live playback chain. */
  readonly scheduleTransition: (request: ScheduleTransitionRequest) => void;
}

interface AudioEngine {
  readonly context: AudioContext;
  readonly masterGain: GainNode;
  readonly recordingDestination: MediaStreamAudioDestinationNode;
  readonly dsp: DspChain;
}

interface AudioSession {
  readonly controller: AbortController;
  readonly audios: Set<HTMLAudioElement>;
  readonly sources: Set<MediaElementAudioSourceNode>;
  readonly gains: Set<GainNode>;
  readonly objectUrls: Set<string>;
}

interface PreparedAudio {
  readonly track: AudioTrackSource;
  readonly audio: HTMLAudioElement;
  readonly gain: GainNode;
}

const AudioPlayerContext = createContext<AudioPlayerValue | null>(null);
const CROSSFADE_SECONDS = 4;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : 'Audio playback failed';
}

function waitForMetadata(audio: HTMLAudioElement, signal: AbortSignal): Promise<void> {
  if (audio.readyState >= HTMLMediaElement.HAVE_METADATA && Number.isFinite(audio.duration)) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      audio.removeEventListener('loadedmetadata', onLoaded);
      audio.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Unable to load audio track: ${audio.currentSrc || audio.src}`));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Playback was stopped', 'AbortError'));
    };
    audio.addEventListener('loadedmetadata', onLoaded);
    audio.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

function waitForEnded(audio: HTMLAudioElement, signal: AbortSignal): Promise<void> {
  if (audio.ended) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
      signal.removeEventListener('abort', onAbort);
    };
    const onEnded = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error(`Audio playback failed: ${audio.currentSrc || audio.src}`));
    };
    const onAbort = () => {
      cleanup();
      reject(new DOMException('Playback was stopped', 'AbortError'));
    };
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

function waitFor(seconds: number, signal: AbortSignal): Promise<void> {
  if (seconds <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, seconds * 1000);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Playback was stopped', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

export function AudioPlayerProvider({ children }: { readonly children: React.ReactNode }): React.ReactElement {
  const engineRef = useRef<AudioEngine | null>(null);
  const enginePromiseRef = useRef<Promise<AudioEngine> | null>(null);
  const unmountedRef = useRef(false);
  const sessionRef = useRef<AudioSession | null>(null);
  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [isPlayingMix, setIsPlayingMix] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isDspDegraded, setIsDspDegraded] = useState(false);

  const getEngine = useCallback((): Promise<AudioEngine> => {
    if (engineRef.current) return Promise.resolve(engineRef.current);
    if (enginePromiseRef.current) return enginePromiseRef.current;
    if (typeof window.AudioContext !== 'function') {
      return Promise.reject(new Error('This browser does not support Web Audio'));
    }
    const context = new window.AudioContext();
    const masterGain = context.createGain();
    const recordingDestination = context.createMediaStreamDestination();
    masterGain.connect(context.destination);
    masterGain.connect(recordingDestination);
    const pending = createDspChain(context, masterGain, {
      onWorkletError: (message) => setError(`DSP worklet rejected a schedule: ${message}`),
    }).then((dsp) => {
      const engine: AudioEngine = { context, masterGain, recordingDestination, dsp };
      if (unmountedRef.current) {
        dsp.dispose();
        void context.close().catch(() => undefined);
        throw new DOMException('Audio player was unmounted', 'AbortError');
      }
      engineRef.current = engine;
      setIsDspDegraded(dsp.driver.isDegraded());
      return engine;
    });
    enginePromiseRef.current = pending;
    pending.catch(() => {
      if (enginePromiseRef.current === pending) enginePromiseRef.current = null;
    });
    return pending;
  }, []);

  const disposeSession = useCallback((session: AudioSession) => {
    session.controller.abort();
    for (const audio of session.audios) {
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    for (const source of session.sources) source.disconnect();
    for (const gain of session.gains) gain.disconnect();
    for (const objectUrl of session.objectUrls) URL.revokeObjectURL(objectUrl);
    session.audios.clear();
    session.sources.clear();
    session.gains.clear();
    session.objectUrls.clear();
    engineRef.current?.dsp.driver.flush();
  }, []);

  const prepareAudio = useCallback(async (
    track: AudioTrackSource,
    session: AudioSession,
    engine: AudioEngine,
    initialGain: number
  ): Promise<PreparedAudio> => {
    let sourceUrl = track.localUrl;
    if (!sourceUrl?.startsWith('blob:')) {
      if (!track.url) throw new Error(`${track.title} has no local audio file`);
      const blob = await fetchAudioBlob(track.url, session.controller.signal);
      if (session.controller.signal.aborted) {
        throw new DOMException('Playback was stopped', 'AbortError');
      }

      sourceUrl = URL.createObjectURL(blob);
      session.objectUrls.add(sourceUrl);
    }

    const audio = new Audio();
    audio.preload = 'auto';
    audio.src = sourceUrl;
    session.audios.add(audio);
    audio.load();
    await waitForMetadata(audio, session.controller.signal);

    const source = engine.context.createMediaElementSource(audio);
    const gain = engine.context.createGain();
    gain.gain.setValueAtTime(initialGain, engine.context.currentTime);
    source.connect(gain);
    gain.connect(engine.dsp.input);
    session.sources.add(source);
    session.gains.add(gain);
    return { track, audio, gain };
  }, []);

  const playPrepared = useCallback(async (prepared: PreparedAudio): Promise<void> => {
    await prepared.audio.play();
    setCurrentTrackId(prepared.track.trackId);
  }, []);

  const runPlayback = useCallback(async (
    tracks: readonly AudioTrackSource[],
    exportToFile: boolean
  ): Promise<void> => {
    setError(null);
    if (tracks.length === 0) {
      setError('Add audio tracks to the Queue before playing a mix');
      return;
    }

    if (sessionRef.current) disposeSession(sessionRef.current);
    const session: AudioSession = {
      controller: new AbortController(),
      audios: new Set(),
      sources: new Set(),
      gains: new Set(),
      objectUrls: new Set(),
    };
    sessionRef.current = session;
    setIsPlayingMix(tracks.length > 1);
    setIsExporting(exportToFile);

    let recorder: MediaRecorder | null = null;
    let recorderStopped: Promise<void> | null = null;
    const recordedChunks: Blob[] = [];

    try {
      const engine = await getEngine();
      await engine.context.resume();
      if (exportToFile) {
        if (typeof window.MediaRecorder !== 'function') {
          throw new Error('This browser does not support audio recording');
        }
        const mimeType = 'audio/webm';
        if (!window.MediaRecorder.isTypeSupported(mimeType)) {
          throw new Error('This browser does not support WebM audio export');
        }
        recorder = new window.MediaRecorder(engine.recordingDestination.stream, { mimeType });
        recorder.addEventListener('dataavailable', (event: BlobEvent) => {
          if (event.data.size > 0) recordedChunks.push(event.data);
        });
        recorderStopped = new Promise<void>((resolve, reject) => {
          recorder?.addEventListener('stop', () => resolve(), { once: true });
          recorder?.addEventListener('error', () => reject(new Error('Audio export recording failed')), { once: true });
        });
        recorder.start();
      }

      let current = await prepareAudio(tracks[0]!, session, engine, 1);
      await playPrepared(current);
      let currentEnded = waitForEnded(current.audio, session.controller.signal);

      for (const track of tracks.slice(1)) {
        const next = await prepareAudio(track, session, engine, 0);
        const fadeDuration = Math.min(CROSSFADE_SECONDS, current.audio.duration, next.audio.duration);
        const untilFade = Math.max(0, current.audio.duration - fadeDuration);
        await Promise.race([waitFor(untilFade, session.controller.signal), currentEnded]);
        if (session.controller.signal.aborted) return;

        await playPrepared(next);
        const now = engine.context.currentTime;
        current.gain.gain.cancelScheduledValues(now);
        current.gain.gain.setValueAtTime(current.gain.gain.value, now);
        current.gain.gain.linearRampToValueAtTime(0, now + fadeDuration);
        next.gain.gain.cancelScheduledValues(now);
        next.gain.gain.setValueAtTime(0, now);
        next.gain.gain.linearRampToValueAtTime(1, now + fadeDuration);

        await currentEnded;
        current.audio.pause();
        current = next;
        currentEnded = waitForEnded(current.audio, session.controller.signal);
      }

      await currentEnded;
      if (recorder) {
        recorder.stop();
        await recorderStopped;
        const recording = new Blob(recordedChunks, { type: recorder.mimeType || 'audio/webm' });
        if (recording.size === 0) throw new Error('Audio export produced an empty recording');
        const downloadUrl = URL.createObjectURL(recording);
        const link = document.createElement('a');
        link.href = downloadUrl;
        link.download = 'otomix-mix.webm';
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 0);
      }
    } catch (playbackError) {
      if (!session.controller.signal.aborted) setError(messageOf(playbackError));
      if (recorder?.state === 'recording') recorder.stop();
      if (recorderStopped && recorder?.state === 'inactive') {
        await recorderStopped.catch(() => undefined);
      }
    } finally {
      disposeSession(session);
      if (sessionRef.current === session) {
        sessionRef.current = null;
        setCurrentTrackId(null);
        setIsPlayingMix(false);
        setIsExporting(false);
      }
    }
  }, [disposeSession, getEngine, playPrepared, prepareAudio]);

  const playTrack = useCallback(
    (track: AudioTrackSource) => runPlayback([track], false),
    [runPlayback]
  );
  const playMix = useCallback(
    (tracks: readonly AudioTrackSource[]) => runPlayback(tracks, false),
    [runPlayback]
  );
  const exportMix = useCallback(
    (tracks: readonly AudioTrackSource[]) => runPlayback(tracks, true),
    [runPlayback]
  );
  const stop = useCallback(() => {
    if (sessionRef.current) {
      disposeSession(sessionRef.current);
      sessionRef.current = null;
    }
    setCurrentTrackId(null);
    setIsPlayingMix(false);
    setIsExporting(false);
  }, [disposeSession]);

  const scheduleTransition = useCallback((request: ScheduleTransitionRequest) => {
    const engine = engineRef.current;
    if (!engine) {
      setError('Start playback before scheduling a transition');
      return;
    }
    try {
      engine.dsp.driver.scheduleTransition(request.plan, request.automations, request.startDelay);
      setError(null);
    } catch (scheduleError) {
      setError(messageOf(scheduleError));
    }
  }, []);

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      if (sessionRef.current) disposeSession(sessionRef.current);
      const engine = engineRef.current;
      if (engine) {
        engine.dsp.dispose();
        if (engine.context.state !== 'closed') {
          void engine.context.close().catch((closeError: unknown) => {
            console.error('Failed to close audio context', closeError);
          });
        }
      }
    };
  }, [disposeSession]);

  const value: AudioPlayerValue = {
    currentTrackId,
    isPlayingMix,
    isExporting,
    error,
    isDspDegraded,
    playTrack,
    playMix,
    exportMix,
    stop,
    scheduleTransition,
  };

  return <AudioPlayerContext.Provider value={value}>{children}</AudioPlayerContext.Provider>;
}

export function useAudioPlayer(): AudioPlayerValue {
  const context = useContext(AudioPlayerContext);
  if (!context) throw new Error('useAudioPlayer must be used within AudioPlayerProvider');
  return context;
}

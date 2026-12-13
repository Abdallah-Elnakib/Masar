import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Pause, Play, Rewind, FastForward } from "lucide-react";

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

const NoSeekAudioPlayer = forwardRef(function NoSeekAudioPlayer({ src, onEnded, autoPlay = false, allowSeek = false, onPlayStateChange, onPlaybackError }, ref) {
  const audioRef = useRef(null);
  const lastTimeRef = useRef(0);
  const maxPositionRef = useRef(0);
  const seekingLockRef = useRef(false);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(0);
  const playbackErrorHandler = useRef(onPlaybackError);
  playbackErrorHandler.current = onPlaybackError;

  function startPlayback() {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = 1;
    audio.defaultPlaybackRate = 1;
    void audio.play().catch((error) => {
      playbackErrorHandler.current?.(error.message || "The recording could not be played by this browser.");
    });
  }

  useImperativeHandle(ref, () => ({
    play() {
      startPlayback();
    },
    pause() {
      audioRef.current?.pause();
    },
    toggle() {
      const audio = audioRef.current;
      if (!audio) return;
      if (audio.paused) return startPlayback();
      audio.pause();
    },
  }), []);

  useEffect(() => {
    lastTimeRef.current = 0;
    maxPositionRef.current = 0;
    setCurrent(0);
    setDuration(0);
    setPlaying(false);
  }, [src]);

  useEffect(() => {
    if (!autoPlay || !src || !audioRef.current) return;
    startPlayback();
  }, [autoPlay, src]);

  function restorePosition() {
    const audio = audioRef.current;
    if (allowSeek || !audio || seekingLockRef.current) return;
    if (Math.abs(audio.currentTime - lastTimeRef.current) <= 0.35) return;
    seekingLockRef.current = true;
    audio.currentTime = lastTimeRef.current;
    seekingLockRef.current = false;
  }

  function togglePlayback() {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) startPlayback();
    else audio.pause();
  }

  function skipBackward() {
    const audio = audioRef.current;
    if (!audio) return;
    const newTime = Math.max(0, audio.currentTime - 10);
    lastTimeRef.current = newTime;
    audio.currentTime = newTime;
  }

  function skipForward() {
    const audio = audioRef.current;
    if (!audio) return;
    const maxAllowed = allowSeek ? duration : maxPositionRef.current;
    const newTime = Math.min(maxAllowed, audio.currentTime + 10);
    lastTimeRef.current = newTime;
    audio.currentTime = newTime;
    setCurrent(newTime);
  }

  function seekTo(value) {
    const audio = audioRef.current;
    if (!allowSeek || !audio) return;
    const newTime = Math.min(Math.max(Number(value), 0), duration);
    lastTimeRef.current = newTime;
    maxPositionRef.current = Math.max(maxPositionRef.current, newTime);
    audio.currentTime = newTime;
    setCurrent(newTime);
  }

  const progress = duration > 0 ? Math.min((current / duration) * 100, 100) : 0;
  const canSkipForward = allowSeek
    ? duration > 0 && current < duration
    : maxPositionRef.current > current + 0.5;

  return <div className={`no-seek-audio-player${allowSeek ? " is-seekable" : ""}`}>
    <audio
      ref={audioRef}
      src={src}
      preload="metadata"
      onPlay={() => { setPlaying(true); onPlayStateChange?.(true); }}
      onPause={() => { setPlaying(false); onPlayStateChange?.(false); }}
      onRateChange={(event) => {
        if (event.currentTarget.playbackRate !== 1) {
          event.currentTarget.playbackRate = 1;
          event.currentTarget.defaultPlaybackRate = 1;
        }
      }}
      onEnded={() => {
        setPlaying(false);
        onPlayStateChange?.(false);
        onEnded?.();
      }}
      onLoadedMetadata={(event) => setDuration(event.currentTarget.duration || 0)}
      onError={(event) => {
        const code = event.currentTarget.error?.code;
        const detail = code === 4
          ? "The recording format is not supported by this browser."
          : "The recording could not be decoded or played.";
        onPlaybackError?.(detail);
      }}
      onTimeUpdate={(event) => {
        const nextTime = event.currentTarget.currentTime;
        const delta = nextTime - lastTimeRef.current;
        if (!allowSeek && (delta < -0.25 || delta > 1.5)) {
          restorePosition();
          return;
        }
        lastTimeRef.current = nextTime;
        if (nextTime > maxPositionRef.current) {
          maxPositionRef.current = nextTime;
        }
        setCurrent(nextTime);
      }}
      onSeeking={allowSeek ? undefined : restorePosition}
      onSeeked={allowSeek ? undefined : restorePosition}
    />
    <button type="button" className="no-seek-skip no-seek-skip-back" onClick={skipBackward} aria-label="Rewind 10 seconds" title="Rewind 10 seconds">
      <Rewind size={16} />
    </button>
    <button type="button" className="no-seek-play" onClick={togglePlayback} aria-label={playing ? "Pause" : "Play"}>
      {playing ? <Pause size={16} /> : <Play size={16} />}
    </button>
    <button
      type="button"
      className={`no-seek-skip no-seek-skip-forward ${!canSkipForward ? 'disabled' : ''}`}
      onClick={skipForward}
      disabled={!canSkipForward}
      aria-label="Forward 10 seconds"
      title={canSkipForward ? "Forward 10 seconds" : "End of recording"}
    >
      <FastForward size={16} />
    </button>
    {allowSeek ? (
      <input
        className="no-seek-progress no-seek-progress-input"
        type="range"
        min="0"
        max={duration || 0}
        step="0.1"
        value={Math.min(current, duration || 0)}
        onChange={(event) => seekTo(event.target.value)}
        disabled={!duration}
        aria-label="Seek recording"
        title="Seek to any point in the recording"
      />
    ) : (
      <div className="no-seek-progress" aria-hidden="true">
        <div className="no-seek-progress-fill" style={{ width: `${progress}%` }} />
      </div>
    )}
    <span className="no-seek-time">{formatTime(current)} / {formatTime(duration)}</span>
  </div>;
});

export default NoSeekAudioPlayer;

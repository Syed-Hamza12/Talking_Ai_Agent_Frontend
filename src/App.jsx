import React, { useState, useEffect, useRef } from 'react';
import RobotExperienceScene from './Robot.jsx';
import { AudioPipeline, VoiceGate } from './audio.js';

const MAX_STORED_HISTORY = 50;
const MAX_INIT_HISTORY = 20;
const STORAGE_KEY = 'expo_history';

// ---------------------------------------------------------------
// VOICE FILTER SETTINGS (loudness units: quiet room ~30-80, close speech ~1500-4000)
// ---------------------------------------------------------------
const GATE = {
  MIN_RMS: 500,          // anything quieter than this is never treated as speech
  NOISE_MULT: 3,         // speech must be this many times louder than the room noise
  MAX_THRESHOLD: 2500,   // threshold never goes above this, so a normal voice is always heard
  MAX_FLOOR: 1000,
  HANGOVER_CHUNKS: 4,    // keep sending ~1 s after speech so Gemini hears the pause and answers
  PREROLL_CHUNKS: 2,     // also send the ~0.5 s before speech so the first word is not cut
  TAIL_GUARD_MS: 500,    // mic stays closed this long after the robot stops (echo fade-out)

  // Interrupting the robot by voice. OFF = robot always finishes its short answer (most reliable).
  // Turn ON only when you use a close microphone that is NOT the laptop's built-in mic.
  ALLOW_BARGE_IN: false,
  BARGE_MIN_RMS: 2500,
  BARGE_ECHO_MULT: 2.2,
  BARGE_CHUNKS: 3,
};
const DEBUG_GATE = false; // true = print loudness / threshold in the browser console

export default function App() {
  const [started, setStarted] = useState(false);
  const [robotState, setRobotState] = useState('offline'); // idle, hearing, thinking, speaking, offline
  const [volumeLevel, setVolumeLevel] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);

  const wsRef = useRef(null);
  const pipelineRef = useRef(null);
  const isPlayingRef = useRef(false);
  const lastPlayEndRef = useRef(0);
  const isMutedRef = useRef(false);
  const robotStateRef = useRef('offline');
  const startedRef = useRef(false);
  const thinkingTimerRef = useRef(null);
  const awaitingEndRef = useRef(false);   // Gemini is still producing a reply
  const awaitingSinceRef = useRef(0);
  const gateRef = useRef(null);
  if (!gateRef.current) gateRef.current = new VoiceGate(GATE);

  isMutedRef.current = isMuted;
  robotStateRef.current = robotState;
  startedRef.current = started;

  const changeState = (next) => {
    if (robotStateRef.current !== next) {
      robotStateRef.current = next;
      setRobotState(next);
    }
  };

  const saveTurnToHistory = (userText, aiText) => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      if (userText) saved.push({ role: 'user', text: userText });
      if (aiText) saved.push({ role: 'model', text: aiText });
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved.slice(-MAX_STORED_HISTORY)));
    } catch (e) { }
  };

  // Called for every ~256 ms of microphone audio
  const handleMicChunk = (buffer, rms) => {
    const ws = wsRef.current;
    const gate = gateRef.current;
    if (isMutedRef.current || !ws || ws.readyState !== WebSocket.OPEN) {
      gate.reset();
      return;
    }

    const playing = isPlayingRef.current;
    const now = Date.now();
    // mic stays closed for the WHOLE reply (also during short pauses inside it), not only while sound plays
    const replyInProgress = awaitingEndRef.current && now - awaitingSinceRef.current < 30000;
    const busy = playing || replyInProgress || now - lastPlayEndRef.current < GATE.TAIL_GUARD_MS;
    const r = gate.process(buffer, rms, busy, playing);

    if (DEBUG_GATE) {
      console.log(
        `[GATE] rms=${Math.round(rms)} threshold=${Math.round(gate.threshold())} floor=${Math.round(
          gate.noiseFloor
        )} busy=${busy} sent=${r.send.length}`
      );
    }

    if (r.bargeIn) {
      pipelineRef.current?.clear();
      awaitingEndRef.current = false;
      lastPlayEndRef.current = 0; // reopen the mic immediately
      ws.send(JSON.stringify({ type: 'barge_in' })); // tell server to drop the rest of the old reply
      changeState('hearing');
    }
    if (r.speaking && (robotStateRef.current === 'idle' || robotStateRef.current === 'thinking')) {
      changeState('hearing');
    }
    for (const chunk of r.send) ws.send(chunk);

    if (r.gateClosed && robotStateRef.current === 'hearing') {
      changeState('thinking');
      clearTimeout(thinkingTimerRef.current);
      thinkingTimerRef.current = setTimeout(() => {
        if (robotStateRef.current === 'thinking') changeState('idle');
      }, 15000);
    }
  };

  // Keyboard (for staff only): R = new visitor, F = fullscreen
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'r') handleNewVisitor();
      else if (k === 'f') toggleFullscreen();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const connectWebSocket = () => {
    if (
      wsRef.current &&
      (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/live`);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onopen = () => {
      changeState('idle');
      let savedHistory = [];
      try {
        savedHistory = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      } catch (e) { }
      ws.send(JSON.stringify({ type: 'init', history: savedHistory.slice(-MAX_INIT_HISTORY) }));
    };

    ws.onmessage = async (event) => {
      if (event.data instanceof ArrayBuffer) {
        if (!awaitingEndRef.current) {
          awaitingEndRef.current = true;
          awaitingSinceRef.current = Date.now();
        }
        pipelineRef.current?.queueAudioChunk(event.data);
        return;
      }
      try {
        const msg = JSON.parse(event.data);
        if (msg.type === 'ready') {
          gateRef.current.reset();
          awaitingEndRef.current = false;
          try {
            await pipelineRef.current?.startMic(); // safe to call again, repeats are ignored
          } catch (err) {
            console.error('[AUDIO] Could not start microphone:', err);
          }
          changeState('idle');
        } else if (msg.type === 'user_text') {
          if (robotStateRef.current !== 'speaking') changeState('hearing');
        } else if (msg.type === 'ai_text') {
          if (!awaitingEndRef.current) {
            awaitingEndRef.current = true;
            awaitingSinceRef.current = Date.now();
          }
          if (!isPlayingRef.current) changeState('thinking');
        } else if (msg.type === 'turn_complete') {
          saveTurnToHistory(msg.userText, msg.aiText);
        } else if (msg.type === 'turn_end') {
          awaitingEndRef.current = false;
        } else if (msg.type === 'ignored') {
          // visitor only said "acha / ok / hmm": robot stays quiet
          awaitingEndRef.current = false;
          if (!isPlayingRef.current) changeState('idle');
        } else if (msg.type === 'interrupted') {
          pipelineRef.current?.clear();
          awaitingEndRef.current = false;
          lastPlayEndRef.current = 0;
          changeState('hearing');
        } else if (msg.type === 'reconnecting') {
          gateRef.current.reset();
          awaitingEndRef.current = false;
          changeState('offline');
        }
      } catch (e) { }
    };

    ws.onclose = (ev) => {
      if (wsRef.current !== ws) return; // an older socket closing must not touch the new one
      changeState('offline');
      if (ev && ev.code === 4000) return; // another browser window took over: stay offline, do not fight it
      if (startedRef.current) {
        setTimeout(() => {
          if (startedRef.current) connectWebSocket();
        }, 1500);
      }
    };
  };

  const handleStart = async () => {
    setStarted(true);
    startedRef.current = true;

    if (!pipelineRef.current) {
      pipelineRef.current = new AudioPipeline({
        onAudioChunk: handleMicChunk,
        onPlayStateChange: (isPlaying) => {
          isPlayingRef.current = isPlaying;
          if (isPlaying) {
            changeState('speaking');
          } else {
            lastPlayEndRef.current = Date.now();
            if (robotStateRef.current === 'speaking') changeState('idle');
          }
        },
        onVolumeLevel: (lvl) => setVolumeLevel(lvl),
        onMicLevel: (micLvl) => setMicLevel(micLvl),
      });
    }

    await pipelineRef.current.initAudioContexts();
    connectWebSocket();
  };

  const handleNewVisitor = () => {
    localStorage.removeItem(STORAGE_KEY);
    pipelineRef.current?.clear();
    gateRef.current.reset();
    if (wsRef.current) wsRef.current.close();
  };

  const toggleMute = () => setIsMuted((prev) => !prev);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => { });
    } else {
      document.exitFullscreen().catch(() => { });
    }
  };

  return (
    <div className="app-container">
      <RobotExperienceScene state={robotState} level={volumeLevel} micLevel={micLevel} />

      <header className="top-bar">
        <div className="brand-section">
          <span className="logo-badge">EXPO 2026</span>
          <div className="brand-titles-wrap">
            <span className="brand-title">MUSTAFA ENTERPRISES</span>
            <span className="brand-badge-pill">AI STALL RECEPTIONIST</span>
          </div>
          <span className="brand-sub">Garment Trims & Belt Manufacturers • Karachi Expo Centre</span>
        </div>

        <div className="controls-group">
          <div className={`state-pill ${robotState}`}>
            <span className="state-dot"></span>
            <span className="state-text">
              {robotState === 'idle' && 'Listening'}
              {robotState === 'hearing' && 'Receiving Audio'}
              {robotState === 'thinking' && 'Processing'}
              {robotState === 'speaking' && 'Speaking'}
              {robotState === 'offline' && 'Reconnecting'}
            </span>
          </div>

          <button
            className={`ctrl-btn ${isMuted ? 'active' : ''}`}
            onClick={toggleMute}
            title="Mute / Unmute Microphone"
          >
            {isMuted ? 'UNMUTE MIC' : 'MUTE MIC'}
          </button>

          <button
            className="ctrl-btn"
            onClick={handleNewVisitor}
            title="Reset conversation for new visitor (Key: R)"
          >
            NEW VISITOR
          </button>

          <button className="ctrl-btn" onClick={toggleFullscreen} title="Toggle Fullscreen Mode (Key: F)">
            FULLSCREEN
          </button>
        </div>
      </header>

      {!started && (
        <div className="start-overlay" onClick={handleStart}>
          <div className="brand-section" style={{ marginBottom: 12 }}>
            <span className="logo-badge">EXPO 2026</span>
            <span className="brand-title">MUSTAFA ENTERPRISES</span>
          </div>
          <button className="start-btn">TAP TO ENGAGE</button>
          <p className="start-hint">Activate microphone & live cybernetic neural session</p>
        </div>
      )}
    </div>
  );
}
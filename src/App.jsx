import React, { useState, useEffect, useRef } from 'react';
import RobotExperienceScene from './Robot.jsx';
import { AudioPipeline, VoiceGate, DEFAULT_MIC_CONFIG, DEFAULT_GATE_CONFIG } from './audio.js';

const MAX_STORED_HISTORY = 50;
const MAX_INIT_HISTORY = 20;
const STORAGE_KEY = 'expo_history';

// ---------------------------------------------------------------
// VOICE FILTER SETTINGS (Conservative, configurable noise gate)
// ---------------------------------------------------------------
const GATE = {
  ...DEFAULT_GATE_CONFIG,
  TAIL_GUARD_MS: 500,    // mic stays closed this long after the robot stops (echo fade-out)

  // Preserved from existing milestone rules (to be addressed in Milestone 2)
  ALLOW_BARGE_IN: false,
  BARGE_MIN_RMS: 2500,
  BARGE_ECHO_MULT: 2.2,
  BARGE_CHUNKS: 3,
};
const DEBUG_GATE = false;

export default function App() {
  const [started, setStarted] = useState(false);
  const [robotState, setRobotState] = useState('offline'); // idle, hearing, thinking, speaking, offline
  const [volumeLevel, setVolumeLevel] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);

  // Milestone 1 - Configurable microphone & devices state
  const [audioDevices, setAudioDevices] = useState([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [echoCancellation, setEchoCancellation] = useState(true);
  const [noiseSuppression, setNoiseSuppression] = useState(true);
  const [autoGainControl, setAutoGainControl] = useState(false);
  const [micSensitivity, setMicSensitivity] = useState(1.0);
  const [gateEnabled, setGateEnabled] = useState(true);
  const [micError, setMicError] = useState(null);
  const [showSettings, setShowSettings] = useState(false);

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

  // Called for every ~32 ms of microphone audio
  const handleMicChunk = (buffer, rms, isAiPlaying, playbackRms) => {
    const ws = wsRef.current;
    const gate = gateRef.current;
    if (isMutedRef.current || !ws || ws.readyState !== WebSocket.OPEN) {
      gate.reset();
      return;
    }

    // Process chunk through conservative noise gate (full-duplex, no artificial speaker suppression)
    const r = gate.process(buffer, rms);

    if (DEBUG_GATE) {
      console.log(
        `[GATE] rms=${Math.round(rms)} thresh=${Math.round(gate.threshold())} floor=${Math.round(
          gate.noiseFloor
        )} aiPlaying=${isAiPlaying} playbackRms=${playbackRms ? playbackRms.toFixed(3) : 0} sent=${r.send.length}`
      );
    }

    if (r.speaking && (robotStateRef.current === 'idle' || robotStateRef.current === 'thinking')) {
      changeState('hearing');
    }

    // Transmit all speech chunks (including pre-roll) directly to Gemini over WebSocket
    for (const chunk of r.send) {
      ws.send(chunk);
    }

    if (r.gateClosed && robotStateRef.current === 'hearing') {
      changeState('thinking');
      clearTimeout(thinkingTimerRef.current);
      thinkingTimerRef.current = setTimeout(() => {
        if (robotStateRef.current === 'thinking') changeState('idle');
      }, 15000);
    }
  };

  const loadAudioDevices = async () => {
    if (pipelineRef.current) {
      const devices = await pipelineRef.current.getAudioInputDevices();
      setAudioDevices(devices);
      // If currently selected device is no longer available in the device list, fall back to default
      if (selectedDeviceId && !devices.some((d) => d.deviceId === selectedDeviceId)) {
        console.warn('[AUDIO] Previously selected device was removed. Falling back to system default.');
        setSelectedDeviceId('');
        if (pipelineRef.current) {
          pipelineRef.current.setMicConfig({ deviceId: '' }).catch(console.error);
        }
      }
    }
  };

  // Keyboard: R = new visitor, F = fullscreen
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
            await pipelineRef.current?.startMic();
            await loadAudioDevices();
            setMicError(null);
          } catch (err) {
            console.error('[AUDIO] Could not start microphone:', err);
            setMicError(err.name === 'NotAllowedError' ? 'Microphone permission denied' : err.message);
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
      if (wsRef.current !== ws) return;
      changeState('offline');
      if (ev && ev.code === 4000) return;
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
    setMicError(null);

    if (!pipelineRef.current) {
      pipelineRef.current = new AudioPipeline({
        micConfig: {
          deviceId: selectedDeviceId,
          echoCancellation,
          noiseSuppression,
          autoGainControl,
          sensitivity: micSensitivity,
        },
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
        onDeviceChange: () => loadAudioDevices(),
        onError: (err) => {
          setMicError(err.name === 'NotAllowedError' ? 'Microphone permission denied' : err.message);
        },
      });
    }

    try {
      await pipelineRef.current.initAudioContexts();
    } catch (e) {
      console.warn('AudioContext init:', e);
    }
    connectWebSocket();
  };

  const handleDeviceChange = async (e) => {
    const deviceId = e.target.value;
    setSelectedDeviceId(deviceId);
    if (pipelineRef.current) {
      try {
        await pipelineRef.current.setMicConfig({ deviceId });
        setMicError(null);
      } catch (err) {
        setMicError(err.message);
      }
    }
  };

  const handleAecToggle = async () => {
    const nextVal = !echoCancellation;
    setEchoCancellation(nextVal);
    if (pipelineRef.current) {
      await pipelineRef.current.setMicConfig({ echoCancellation: nextVal });
    }
  };

  const handleNsToggle = async () => {
    const nextVal = !noiseSuppression;
    setNoiseSuppression(nextVal);
    if (pipelineRef.current) {
      await pipelineRef.current.setMicConfig({ noiseSuppression: nextVal });
    }
  };

  const handleAgcToggle = async () => {
    const nextVal = !autoGainControl;
    setAutoGainControl(nextVal);
    if (pipelineRef.current) {
      await pipelineRef.current.setMicConfig({ autoGainControl: nextVal });
    }
  };

  const handleSensitivityChange = (e) => {
    const val = parseFloat(e.target.value);
    setMicSensitivity(val);
    if (pipelineRef.current) {
      pipelineRef.current.setSensitivity(val);
    }
  };

  const handleGateToggle = () => {
    const next = !gateEnabled;
    setGateEnabled(next);
    if (gateRef.current) {
      gateRef.current.updateConfig({ enabled: next });
    }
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
          {/* Live Mic Level Meter */}
          <div className="mic-meter-container" title={`Mic Input Level: ${Math.round(micLevel * 100)}%`}>
            <span className="meter-label">MIC</span>
            <div className="meter-bar-track">
              <div
                className="meter-bar-fill"
                style={{
                  width: `${Math.min(100, Math.round(micLevel * 100))}%`,
                  backgroundColor: micLevel > 0.8 ? '#ef4444' : micLevel > 0.5 ? '#f59e0b' : '#10b981',
                }}
              />
            </div>
          </div>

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
            className={`ctrl-btn ${showSettings ? 'active' : ''}`}
            onClick={() => setShowSettings((prev) => !prev)}
            title="Audio & Microphone Settings"
          >
            AUDIO SETTINGS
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

      {/* Audio & Mic Configuration Dropdown / Panel */}
      {showSettings && (
        <div className="audio-settings-panel">
          <div className="settings-header">
            <h4>Microphone Configuration</h4>
            <button className="close-btn" onClick={() => setShowSettings(false)}>✕</button>
          </div>

          {micError && <div className="settings-error-banner">{micError}</div>}

          <div className="settings-row">
            <label>Device:</label>
            <select value={selectedDeviceId} onChange={handleDeviceChange} className="settings-select">
              <option value="">Default (Built-in Microphone)</option>
              {audioDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Microphone ${d.deviceId.slice(0, 5)}...`}
                </option>
              ))}
            </select>
          </div>

          <div className="settings-row">
            <label>Sensitivity: {micSensitivity.toFixed(1)}x</label>
            <input
              type="range"
              min="0.5"
              max="3.0"
              step="0.1"
              value={micSensitivity}
              onChange={handleSensitivityChange}
              className="settings-slider"
            />
          </div>

          <div className="settings-row-toggles">
            <button
              className={`toggle-pill ${echoCancellation ? 'on' : ''}`}
              onClick={handleAecToggle}
            >
              AEC: {echoCancellation ? 'ON' : 'OFF'}
            </button>

            <button
              className={`toggle-pill ${noiseSuppression ? 'on' : ''}`}
              onClick={handleNsToggle}
            >
              Noise Suppr: {noiseSuppression ? 'ON' : 'OFF'}
            </button>

            <button
              className={`toggle-pill ${autoGainControl ? 'on' : ''}`}
              onClick={handleAgcToggle}
            >
              AGC: {autoGainControl ? 'ON' : 'OFF'}
            </button>

            <button
              className={`toggle-pill ${gateEnabled ? 'on' : ''}`}
              onClick={handleGateToggle}
            >
              Gate: {gateEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
      )}

      {micError && !showSettings && (
        <div className="mic-error-toast">
          ⚠️ {micError}. Please check browser microphone permissions or device connection.
        </div>
      )}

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
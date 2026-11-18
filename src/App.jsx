import React, { useState, useEffect, useRef } from 'react';
import RobotExperienceScene from './Robot.jsx';
import { AudioPipeline } from './audio.js';

const HALF_DUPLEX = true;
const MAX_STORED_HISTORY = 50;
const MAX_INIT_HISTORY = 20;
const STORAGE_KEY = 'expo_history';

export default function App() {
  const [started, setStarted] = useState(false);
  const [robotState, setRobotState] = useState('offline'); // idle, hearing, thinking, speaking, offline
  const [volumeLevel, setVolumeLevel] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [isMuted, setIsMuted] = useState(false);

  // Refs
  const wsRef = useRef(null);
  const pipelineRef = useRef(null);
  const isPlayingRef = useRef(false);
  const halfDuplexTimerRef = useRef(null);
  const isMutedRef = useRef(false);
  const robotStateRef = useRef('offline');
  const startedRef = useRef(false);

  isMutedRef.current = isMuted;
  robotStateRef.current = robotState;
  startedRef.current = started;

  const saveTurnToHistory = (userText, aiText) => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      if (userText) saved.push({ role: 'user', text: userText });
      if (aiText) saved.push({ role: 'model', text: aiText });
      const trimmed = saved.slice(-MAX_STORED_HISTORY);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
    } catch (e) {}
  };

  // Keyboard shortcuts: R for New Visitor, F for Fullscreen
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'r' || e.key === 'R') {
        handleNewVisitor();
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const connectWebSocket = () => {
    if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/live`;

    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onopen = () => {
      setRobotState('idle');
      const savedHistory = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      const turnsToSend = savedHistory.slice(-MAX_INIT_HISTORY);

      ws.send(
        JSON.stringify({
          type: 'init',
          history: turnsToSend,
        })
      );
    };

    ws.onmessage = async (event) => {
      if (event.data instanceof ArrayBuffer) {
        pipelineRef.current?.queueAudioChunk(event.data);
      } else {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ready') {
            await pipelineRef.current?.startMic();
            setRobotState('idle');
          } else if (msg.type === 'user_text') {
            if (robotStateRef.current !== 'speaking') {
              setRobotState('hearing');
            }
          } else if (msg.type === 'ai_text') {
            if (!isPlayingRef.current) {
              setRobotState('thinking');
            }
          } else if (msg.type === 'turn_complete') {
            saveTurnToHistory(msg.userText, msg.aiText);
          } else if (msg.type === 'interrupted') {
            pipelineRef.current?.clear();
            setRobotState('hearing');
          }
        } catch (e) {}
      }
    };

    ws.onclose = () => {
      setRobotState('offline');
      if (startedRef.current) {
        setTimeout(() => {
          if (startedRef.current) {
            connectWebSocket();
          }
        }, 1500);
      }
    };
  };

  const handleStart = async () => {
    setStarted(true);
    startedRef.current = true;

    if (!pipelineRef.current) {
      pipelineRef.current = new AudioPipeline({
        onAudioChunk: (chunkBuffer) => {
          if (isMutedRef.current) return;
          if (HALF_DUPLEX && isPlayingRef.current) return;

          if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
            wsRef.current.send(chunkBuffer);
          }
        },
        onPlayStateChange: (isPlaying) => {
          isPlayingRef.current = isPlaying;
          if (isPlaying) {
            clearTimeout(halfDuplexTimerRef.current);
            setRobotState('speaking');
          } else {
            if (HALF_DUPLEX) {
              halfDuplexTimerRef.current = setTimeout(() => {
                if (robotStateRef.current !== 'offline') {
                  setRobotState('idle');
                }
              }, 300);
            } else {
              if (robotStateRef.current !== 'offline') {
                setRobotState('idle');
              }
            }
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
    if (wsRef.current) {
      wsRef.current.close();
    }
  };

  const toggleMute = () => {
    setIsMuted((prev) => !prev);
  };

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  return (
    <div className="app-container">
      {/* 3D WebGL Glossy Cyber Robot & Particle Ocean Scene */}
      <RobotExperienceScene
        state={robotState}
        level={volumeLevel}
        micLevel={micLevel}
      />

      {/* Futuristic Enterprise Top Bar (Only Necessary Elements) */}
      <header className="top-bar">
        {/* Company Identity */}
        <div className="brand-section">
          <span className="logo-badge">EXPO 2026</span>
          <div className="brand-titles-wrap">
            <span className="brand-title">MUSTAFA ENTERPRISES</span>
            <span className="brand-badge-pill">AI STALL RECEPTIONIST</span>
          </div>
          <span className="brand-sub">Garment Trims & Belt Manufacturers • Karachi Expo Centre</span>
        </div>

        {/* Essential Stall Controls */}
        <div className="controls-group">
          {/* Subtle Dynamic Status Indicator */}
          <div className={`state-pill ${robotState}`}>
            <span className="state-dot"></span>
            <span className="state-text">
              {robotState === 'idle' && 'Listening'}
              {robotState === 'hearing' && 'Receiving Audio'}
              {robotState === 'thinking' && 'Processing'}
              {robotState === 'speaking' && 'Speaking'}
              {robotState === 'offline' && 'Offline'}
            </span>
          </div>

          {/* MUTE MIC BUTTON */}
          <button
            className={`ctrl-btn ${isMuted ? 'active' : ''}`}
            onClick={toggleMute}
            title="Mute / Unmute Microphone"
          >
            {isMuted ? 'UNMUTE MIC' : 'MUTE MIC'}
          </button>

          {/* NEW VISITOR BUTTON */}
          <button
            className="ctrl-btn"
            onClick={handleNewVisitor}
            title="Reset conversation for new visitor (Key: R)"
          >
            NEW VISITOR
          </button>

          {/* FULLSCREEN BUTTON */}
          <button
            className="ctrl-btn"
            onClick={toggleFullscreen}
            title="Toggle Fullscreen Mode (Key: F)"
          >
            FULLSCREEN
          </button>
        </div>
      </header>

      {/* Initial Engagement Barrier (For Browser Mic & Audio autoplay permissions) */}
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

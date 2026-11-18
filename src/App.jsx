import React, { useState, useEffect, useRef } from 'react';
import HologramStage from './Robot.jsx';
import { AudioPipeline } from './audio.js';

const HALF_DUPLEX = true;
const MAX_STORED_HISTORY = 50;
const MAX_INIT_HISTORY = 20;
const STORAGE_KEY = 'expo_history';

export default function App() {
  const [started, setStarted] = useState(false);
  const [robotState, setRobotState] = useState('offline');
  const [volumeLevel, setVolumeLevel] = useState(0);
  const [micLevel, setMicLevel] = useState(0);

  // Live debug metrics
  const [debugInfo, setDebugInfo] = useState({
    micPacketsSent: 0,
    lastRms: 0,
    aiAudioChunksReceived: 0,
    geminiStatus: 'Disconnected'
  });

  // Captions
  const [userCaption, setUserCaption] = useState('');
  const [aiCaption, setAiCaption] = useState('');

  // History
  const [history, setHistory] = useState([]);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [isMuted, setIsMuted] = useState(false);

  // Refs
  const wsRef = useRef(null);
  const pipelineRef = useRef(null);
  const isPlayingRef = useRef(false);
  const halfDuplexTimerRef = useRef(null);
  const isMutedRef = useRef(false);
  const robotStateRef = useRef('offline');
  const startedRef = useRef(false);
  const packetsSentRef = useRef(0);
  const aiChunksRef = useRef(0);

  isMutedRef.current = isMuted;
  robotStateRef.current = robotState;
  startedRef.current = started;

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setHistory(parsed);
        }
      }
    } catch (e) {
      console.warn('Failed to load history:', e);
    }
  }, []);

  const saveTurnToHistory = (userText, aiText) => {
    setHistory((prev) => {
      const updated = [...prev];
      if (userText) updated.push({ role: 'user', text: userText });
      if (aiText) updated.push({ role: 'model', text: aiText });
      const trimmed = updated.slice(-MAX_STORED_HISTORY);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
      } catch (e) {}
      return trimmed;
    });
  };

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'h' || e.key === 'H') {
        setShowHistoryModal((prev) => !prev);
      } else if (e.key === 'r' || e.key === 'R') {
        handleNewVisitor();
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
    console.log('[DEBUG-CLIENT] Connecting WebSocket to:', wsUrl);

    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    ws.onopen = () => {
      console.log('[DEBUG-CLIENT] Connected to Express server. Sending init...');
      setDebugInfo(prev => ({ ...prev, geminiStatus: 'Connecting...' }));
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
        aiChunksRef.current++;
        setDebugInfo(prev => ({ ...prev, aiAudioChunksReceived: aiChunksRef.current }));
        pipelineRef.current?.queueAudioChunk(event.data);
      } else {
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ready') {
            console.log('[DEBUG-CLIENT] Gemini Live session confirmed READY.');
            setDebugInfo(prev => ({ ...prev, geminiStatus: 'Ready / Listening' }));
            await pipelineRef.current?.startMic();
            setRobotState('idle');
          } else if (msg.type === 'user_text') {
            console.log('[DEBUG-CLIENT] User transcript chunk:', msg.text);
            setUserCaption((prev) => prev + msg.text);
            if (robotStateRef.current !== 'speaking') {
              setRobotState('hearing');
            }
          } else if (msg.type === 'ai_text') {
            console.log('[DEBUG-CLIENT] AI transcript chunk:', msg.text);
            setAiCaption((prev) => prev + msg.text);
            if (!isPlayingRef.current) {
              setRobotState('thinking');
            }
          } else if (msg.type === 'turn_complete') {
            saveTurnToHistory(msg.userText, msg.aiText);
          } else if (msg.type === 'interrupted') {
            console.log('[DEBUG-CLIENT] Interrupted signal received.');
            pipelineRef.current?.clear();
            setRobotState('hearing');
          } else if (msg.type === 'error') {
            console.warn('[DEBUG-CLIENT] Server error:', msg.message);
            setDebugInfo(prev => ({ ...prev, geminiStatus: `Error: ${msg.message}` }));
          }
        } catch (e) {
          console.error('[DEBUG-CLIENT] Failed to parse message:', e);
        }
      }
    };

    ws.onclose = () => {
      console.warn('[DEBUG-CLIENT] WebSocket closed.');
      setRobotState('offline');
      setDebugInfo(prev => ({ ...prev, geminiStatus: 'Disconnected' }));
      if (startedRef.current) {
        setTimeout(() => {
          if (startedRef.current) {
            connectWebSocket();
          }
        }, 2000);
      }
    };

    ws.onerror = (err) => {
      console.error('[DEBUG-CLIENT] WebSocket error:', err);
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
            packetsSentRef.current++;
            if (packetsSentRef.current % 10 === 0) {
              setDebugInfo(prev => ({ ...prev, micPacketsSent: packetsSentRef.current }));
            }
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
        onMicLevel: (micLvl) => {
          setMicLevel(micLvl);
          setDebugInfo(prev => ({ ...prev, lastRms: Math.round(micLvl * 100) }));
        },
      });
    }

    await pipelineRef.current.initAudioContexts();
    connectWebSocket();
  };

  const handleNewVisitor = () => {
    localStorage.removeItem(STORAGE_KEY);
    setHistory([]);
    setUserCaption('');
    setAiCaption('');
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
      {/* Start Screen Overlay */}
      {!started && (
        <div className="start-overlay">
          <div className="brand-section">
            <span className="logo-badge">EXPO 2026</span>
            <span className="brand-title">AURA AI • NexaCore Intelligent Assistant</span>
          </div>

          <div style={{ width: '100%', height: '50vh', position: 'relative' }}>
            <HologramStage state="idle" level={0} micLevel={0} />
          </div>

          <button className="start-btn" onClick={handleStart}>
            TAP TO ENGAGE
          </button>
          <p className="start-hint">Activate microphone & real-time holographic neural link</p>
        </div>
      )}

      {/* Top Header & Controls */}
      <header className="top-bar">
        <div className="brand-section">
          <span className="logo-badge">EXPO 2026</span>
          <span className="brand-title">AURA AI • NexaCore Voice Assistant</span>
        </div>

        <div className="controls-group">
          {/* Real-time telemetry inspector */}
          <div className="debug-telemetry" style={{ fontSize: '11px', color: '#64748b', fontFamily: 'monospace' }}>
            MIC: {debugInfo.micPacketsSent} pkts | MIC-LVL: {debugInfo.lastRms}% | AI-AUDIO: {debugInfo.aiAudioChunksReceived} pkts
          </div>

          <div className={`status-chip ${robotState}`}>
            <span className="status-dot"></span>
            <span className="status-label">
              {robotState === 'idle' && 'Listening...'}
              {robotState === 'hearing' && 'Receiving Audio...'}
              {robotState === 'thinking' && 'Processing Neural Link...'}
              {robotState === 'speaking' && 'Speaking (24kHz)'}
              {robotState === 'offline' && 'Offline / Reconnecting'}
            </span>
          </div>

          <button
            className={`ctrl-btn ${isMuted ? 'active' : ''}`}
            onClick={toggleMute}
            title="Mute/Unmute Mic"
          >
            {isMuted ? 'UNMUTE MIC' : 'MUTE MIC'}
          </button>

          <button className="ctrl-btn" onClick={handleNewVisitor} title="Reset session (Key: R)">
            NEW VISITOR
          </button>

          <button className="ctrl-btn" onClick={toggleFullscreen} title="Toggle Fullscreen">
            FULLSCREEN
          </button>
        </div>
      </header>

      {/* Center Stage: Interactive Holographic Sci-Fi Agent */}
      <main className="center-stage">
        <HologramStage state={robotState} level={volumeLevel} micLevel={micLevel} />
      </main>

      {/* Captions Area with RTL/LTR Auto Direction */}
      <footer className="captions-area">
        {userCaption && (
          <div className="caption-line caption-user" dir="auto">
            {userCaption}
          </div>
        )}
        {aiCaption && (
          <div className="caption-line caption-ai" dir="auto">
            {aiCaption}
          </div>
        )}
      </footer>

      {/* Hidden History Panel (Toggle with 'H') */}
      {showHistoryModal && (
        <div className="history-modal">
          <div className="history-header">
            <h3>Neural Session Logs</h3>
            <button className="ctrl-btn" onClick={() => setShowHistoryModal(false)}>
              CLOSE
            </button>
          </div>
          <div className="history-list">
            {history.length === 0 ? (
              <p style={{ color: '#64748b', textAlign: 'center', margin: '20px 0' }}>
                No active session logs.
              </p>
            ) : (
              history.map((turn, index) => (
                <div key={index} className={`history-turn ${turn.role}`} dir="auto">
                  <strong>{turn.role === 'user' ? 'Visitor: ' : 'AURA: '}</strong>
                  {turn.text}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

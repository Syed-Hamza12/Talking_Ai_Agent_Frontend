import React, { useState, useEffect, useRef, useCallback } from 'react';
import RobotExperienceScene from './Robot.jsx';
import Showcase from './Showcase.jsx';

// ---------------------------------------------------------------------------
// The browser does NO audio any more. Python (voice_chat.py) owns mic, speaker,
// echo cancellation and Gemini. This page only:
//   - shows the robot animation from the state Python sends
//   - lets the operator change settings / send commands
// Override the address with VITE_PY_WS in .env, e.g. VITE_PY_WS=ws://192.168.1.20:8765
// ---------------------------------------------------------------------------
const WS_URL =
  (import.meta.env && import.meta.env.VITE_PY_WS) ||
  `ws://${window.location.hostname || 'localhost'}:8765`;

const STATE_LABEL = {
  idle: 'Listening',
  hearing: 'Hearing Visitor',
  thinking: 'Thinking',
  speaking: 'Speaking',
  offline: 'Reconnecting',
};

const TOAST_TEXT = {
  barge_in: 'Visitor interrupted the AI',
  manual_interrupt: 'AI stopped',
  interrupted: 'AI interrupted',
  ignored_backchannel: 'Ignored a short acknowledgement',
};

// sqrt scale so quiet and loud levels are both visible on the meter
const pos = (v) => Math.min(100, Math.sqrt(Math.max(0, v) / 4000) * 100);

// Live level meter with threshold markers (the main tuning tool for a noisy hall)
function ThresholdMeter({ levelsRef }) {
  const fillRef = useRef(null);
  const thrRef = useRef(null);
  const bargeRef = useRef(null);
  const floorRef = useRef(null);

  useEffect(() => {
    let id;
    const loop = () => {
      const r = levelsRef.current.raw;
      if (fillRef.current) {
        fillRef.current.style.width = `${pos(r.rms)}%`;
        fillRef.current.style.background = r.gate ? '#9333ea' : '#38bdf8';
      }
      if (thrRef.current) thrRef.current.style.left = `${pos(r.thr)}%`;
      if (bargeRef.current) bargeRef.current.style.left = `${pos(r.barge_thr)}%`;
      if (floorRef.current) floorRef.current.style.left = `${pos(r.floor)}%`;
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [levelsRef]);

  return (
    <div className="threshold-meter-wrap">
      <div className="threshold-meter">
        <div ref={fillRef} className="tm-fill" />
        <div ref={floorRef} className="tm-mark floor" title="Background noise" />
        <div ref={thrRef} className="tm-mark thr" title="Voice threshold" />
        <div ref={bargeRef} className="tm-mark barge" title="Interrupt threshold" />
      </div>
      <div className="tm-legend">
        <span><i className="dot floor" />noise</span>
        <span><i className="dot thr" />voice starts</span>
        <span><i className="dot barge" />interrupt AI</span>
      </div>
    </div>
  );
}

export default function App() {
  const [link, setLink] = useState('connecting'); // browser <-> python: connecting | connected | disconnected
  const [conn, setConn] = useState('connecting'); // python <-> gemini
  const [robotState, setRobotState] = useState('offline');
  const [muted, setMuted] = useState(false);
  const [settings, setSettings] = useState({});
  const [schema, setSchema] = useState([]);
  const [info, setInfo] = useState({});
  const [liveUser, setLiveUser] = useState('');
  const [liveAi, setLiveAi] = useState('');
  const [lastTurn, setLastTurn] = useState({ user: '', ai: '' });
  const [toast, setToast] = useState('');
  const [showSettings, setShowSettings] = useState(false);
  const [showHud, setShowHud] = useState(false);
  const [hud, setHud] = useState({ rms: 0, floor: 0, thr: 0, far: 0, gate: false, ai_active: false, r_est: 0, underruns: 0 });

  // Visual showcase state
  const [visualMode, setVisualMode] = useState('HIDDEN'); // 'HIDDEN' | 'SHOWCASE_OPEN' | 'IMAGE_EXPANDED'
  const [visualData, setVisualData] = useState(null);

  const wsRef = useRef(null);
  const meterFillRef = useRef(null);
  const lastEditRef = useRef(0);
  const lastHudRef = useRef(0);
  const toastTimerRef = useRef(null);
  // Levels live in a ref (NOT state) so 20 updates/second never re-render React or the 3D scene.
  const levelsRef = useRef({
    ai: 0, mic: 0, tAi: 0, tMic: 0,
    raw: { rms: 0, thr: 0, barge_thr: 0, floor: 0, gate: false },
  });

  const send = useCallback((obj) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }, []);

  const showToast = (text) => {
    setToast(text);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(''), 2200);
  };

  // ---- WebSocket to Python (auto-reconnect) ----
  useEffect(() => {
    let closed = false;
    let retry = null;

    const handle = (m) => {
      switch (m.type) {
        case 'hello':
          setSettings(m.settings || {});
          setSchema(m.schema || []);
          setInfo(m.info || {});
          setConn(m.conn || 'connecting');
          setRobotState(m.state || 'offline');
          setMuted(!!m.muted);
          if (m.last_turn) setLastTurn(m.last_turn);
          break;
        case 'settings':
          // ignore echoes right after the operator moved a slider (prevents jitter)
          if (Date.now() - lastEditRef.current > 400) setSettings(m.settings || {});
          break;
        case 'state':
          setRobotState(m.state);
          setMuted(!!m.muted);
          break;
        case 'conn':
          setConn(m.status);
          break;
        case 'levels': {
          const L = levelsRef.current;
          L.tAi = m.ai || 0;
          L.tMic = m.mic || 0;
          L.raw = m;
          const now = performance.now();
          if (now - lastHudRef.current > 250) {
            lastHudRef.current = now;
            setHud({ rms: m.rms, floor: m.floor, thr: m.thr, far: m.far, gate: m.gate, ai_active: m.ai_active, r_est: m.r_est, underruns: m.underruns });
          }
          break;
        }
        case 'user_text':
          setLiveUser((p) => p + m.text);
          break;
        case 'ai_text':
          setLiveAi((p) => p + m.text);
          break;
        case 'turn_complete':
          setLastTurn({ user: m.userText || '', ai: m.aiText || '' });
          setLiveUser('');
          setLiveAi('');
          break;
        case 'event':
          if (m.name === 'ignored_backchannel' || m.name === 'interrupted' || m.name === 'manual_interrupt') {
            setLiveAi('');
            if (m.name === 'ignored_backchannel') setLiveUser('');
          }
          if (TOAST_TEXT[m.name]) showToast(TOAST_TEXT[m.name]);
          break;
        case 'reset':
          setLiveUser('');
          setLiveAi('');
          setLastTurn({ user: '', ai: '' });
          setVisualMode('HIDDEN');
          setVisualData(null);
          showToast('New visitor - conversation cleared');
          break;
        case 'visual_action':
          console.log('[CLIENT] Received visual_action:', m);
          if (m.action === 'CLOSE_SHOWCASE' || m.mode === 'HIDDEN') {
            setVisualMode('HIDDEN');
            setVisualData(null);
            showToast('Showcase closed');
          } else {
            setVisualMode(m.mode || 'SHOWCASE_OPEN');
            setVisualData(m);
            showToast(`Displaying ${m.product?.product_name || 'Product'}`);
          }
          break;
        default:
          break;
      }
    };

    const connect = () => {
      setLink('connecting');
      const ws = new WebSocket(WS_URL);
      wsRef.current = ws;
      ws.onopen = () => setLink('connected');
      ws.onmessage = (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch (e) { return; }
        handle(m);
      };
      ws.onclose = () => {
        if (wsRef.current === ws) {
          setLink('disconnected');
          setRobotState('offline');
        }
        if (!closed) retry = setTimeout(connect, 1500);
      };
      ws.onerror = () => { try { ws.close(); } catch (e) { } };
    };

    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  // ---- smooth the 20 Hz levels into 60 fps values for the robot + top-bar meter ----
  useEffect(() => {
    let id;
    const loop = () => {
      const L = levelsRef.current;
      L.ai += (L.tAi - L.ai) * 0.35;
      L.mic += (L.tMic - L.mic) * 0.35;
      const el = meterFillRef.current;
      if (el) {
        el.style.width = `${Math.min(100, Math.round(L.mic * 100))}%`;
        el.style.backgroundColor = L.mic > 0.8 ? '#ef4444' : L.mic > 0.5 ? '#f59e0b' : '#10b981';
      }
      id = requestAnimationFrame(loop);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, []);

  // ---- controls ----
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => { });
    else document.exitFullscreen().catch(() => { });
  };
  const cmd = (name) => send({ type: 'cmd', name });
  const setSetting = (key, value) => {
    lastEditRef.current = Date.now();
    setSettings((s) => ({ ...s, [key]: value }));
    send({ type: 'set', key, value });
  };

  // Keyboard (works while this page is focused): SPACE stop AI, R new visitor, M mute, F fullscreen
  useEffect(() => {
    const onKey = (e) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); cmd('interrupt'); }
      else if (k === 'r') cmd('new_visitor');
      else if (k === 'm') cmd('toggle_mute');
      else if (k === 'f') toggleFullscreen();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [send]);

  // group the settings schema for the panel
  const groups = [];
  schema.forEach((sp) => {
    let g = groups.find((x) => x.name === sp.group);
    if (!g) { g = { name: sp.group, items: [] }; groups.push(g); }
    g.items.push(sp);
  });

  const renderControl = (sp) => {
    const v = settings[sp.key];
    if (v === undefined) return null;
    if (sp.kind === 'bool') {
      return (
        <div className="settings-row" key={sp.key}>
          <button className={`toggle-pill wide ${v ? 'on' : ''}`} onClick={() => setSetting(sp.key, !v)}>
            {sp.label}: {v ? 'ON' : 'OFF'}
          </button>
        </div>
      );
    }
    if (sp.kind === 'select') {
      return (
        <div className="settings-row" key={sp.key}>
          <label>{sp.label}</label>
          <select className="settings-select" value={v} onChange={(e) => setSetting(sp.key, Number(e.target.value))}>
            {sp.options.map(([val, name]) => <option key={val} value={val}>{name}</option>)}
          </select>
        </div>
      );
    }
    const shown = sp.kind === 'int' ? Math.round(v) : Number(v).toFixed(sp.step < 0.1 ? 2 : 1);
    return (
      <div className="settings-row" key={sp.key}>
        <label>{sp.label}: <strong>{shown}</strong></label>
        <input
          type="range" className="settings-slider"
          min={sp.min} max={sp.max} step={sp.step} value={v}
          onChange={(e) => setSetting(sp.key, Number(e.target.value))}
        />
        {sp.hint && <span className="settings-hint">{sp.hint}</span>}
      </div>
    );
  };

  const handleAck = useCallback((ackObj) => {
    send(ackObj);
  }, [send]);

  const handleNack = useCallback((nackObj) => {
    send(nackObj);
  }, [send]);

  const handleCloseShowcase = useCallback(() => {
    setVisualMode('HIDDEN');
    setVisualData(null);
  }, []);

  const handleExpandImage = useCallback(() => {
    setVisualMode('IMAGE_EXPANDED');
  }, []);

  const handleBackToShowcase = useCallback(() => {
    setVisualMode('SHOWCASE_OPEN');
  }, []);

  const connected = link === 'connected';

  return (
    <div className={`app-container ${visualMode !== 'HIDDEN' ? 'showcase-active' : ''}`}>
      <div className={`main-stage ${visualMode === 'IMAGE_EXPANDED' ? 'stage-expanded' : visualMode === 'SHOWCASE_OPEN' ? 'stage-split' : 'stage-normal'}`}>
        <div className="robot-pane">
          <RobotExperienceScene state={robotState} levelsRef={levelsRef} />
        </div>

        {visualMode !== 'HIDDEN' && (
          <div className="showcase-pane">
            <Showcase
              visualMode={visualMode}
              visualData={visualData}
              onAck={handleAck}
              onNack={handleNack}
              onClose={handleCloseShowcase}
              onExpand={handleExpandImage}
              onBackToShowcase={handleBackToShowcase}
            />
          </div>
        )}
      </div>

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
          <div className="mic-meter-container" title="Microphone level (after echo/noise filtering)">
            <span className="meter-label">MIC</span>
            <div className="meter-bar-track">
              <div ref={meterFillRef} className="meter-bar-fill" style={{ width: '0%' }} />
            </div>
          </div>

          <div className={`state-pill ${robotState}`}>
            <span className="state-dot"></span>
            <span className="state-text">{muted ? 'Mic Muted' : STATE_LABEL[robotState] || robotState}</span>
          </div>

          <button className="ctrl-btn" onClick={() => cmd('interrupt')} title="Stop the AI talking (Key: Space)">
            STOP AI
          </button>
          <button className={`ctrl-btn ${muted ? 'active' : ''}`} onClick={() => cmd('toggle_mute')} title="Mute / unmute microphone (Key: M)">
            {muted ? 'UNMUTE MIC' : 'MUTE MIC'}
          </button>
          <button className={`ctrl-btn ${showSettings ? 'active' : ''}`} onClick={() => setShowSettings((p) => !p)}>
            AUDIO SETTINGS
          </button>
          <button className={`ctrl-btn hud-btn ${showHud ? 'active' : ''}`} onClick={() => setShowHud((p) => !p)}>
            OPERATOR HUD
          </button>
          <button className="ctrl-btn" onClick={() => cmd('new_visitor')} title="Reset conversation for new visitor (Key: R)">
            NEW VISITOR
          </button>
          <button className="ctrl-btn" onClick={toggleFullscreen} title="Fullscreen (Key: F)">
            FULLSCREEN
          </button>
        </div>
      </header>

      {toast && <div className="event-toast">{toast}</div>}

      {/* Live captions for the audience */}
      {(liveUser || liveAi) && (
        <div className="caption-bar">
          {liveUser && <p className="cap-user"><strong>Visitor:</strong> {liveUser}</p>}
          {liveAi && <p className="cap-ai"><strong>AI:</strong> {liveAi}</p>}
        </div>
      )}

      {/* ---------------- Settings panel (sent live to Python) ---------------- */}
      {showSettings && (
        <div className="audio-settings-panel wide">
          <div className="settings-header">
            <h4>Audio &amp; Voice Settings</h4>
            <button className="close-btn" onClick={() => setShowSettings(false)}>✕</button>
          </div>

          <ThresholdMeter levelsRef={levelsRef} />
          <p className="settings-hint">
            Purple bar = visitor voice detected. Raise <em>Noise strictness</em> until the bar stays
            below the “voice starts” line in background noise.
          </p>

          {groups.map((g) => (
            <div className="settings-group" key={g.name}>
              <h5>{g.name}</h5>
              {g.items.map(renderControl)}
            </div>
          ))}

          <div className="settings-footer">
            <button className="toggle-pill" onClick={() => cmd('reset_settings')}>RESET TO DEFAULTS</button>
            <span className="settings-hint">Saved automatically on the stall laptop.</span>
          </div>
        </div>
      )}

      {/* ---------------- Operator HUD ---------------- */}
      {showHud && (
        <aside className="operator-hud-panel" aria-label="Operator Diagnostics">
          <div className="hud-header">
            <h3><span>⚡</span> STALL OPERATOR DIAGNOSTICS</h3>
            <button className="close-btn" onClick={() => setShowHud(false)}>✕</button>
          </div>

          <div className="hud-grid">
            <div className="hud-card">
              <span className="hud-card-label">Voice Engine (Python)</span>
              <span className="hud-card-value"><span className={`hud-pill ${link === 'connected' ? 'ready' : link}`}>{link}</span></span>
            </div>
            <div className="hud-card">
              <span className="hud-card-label">Gemini Session</span>
              <span className="hud-card-value"><span className={`hud-pill ${conn === 'ready' ? 'ready' : conn}`}>{conn}</span></span>
            </div>
            <div className="hud-card">
              <span className="hud-card-label">Receptionist State</span>
              <span className="hud-card-value"><span className={`hud-pill ${robotState}`}>{robotState}</span></span>
            </div>
            <div className="hud-card">
              <span className="hud-card-label">Voice Gate</span>
              <span className="hud-card-value">
                <span className={`hud-pill ${hud.gate ? 'hearing' : 'offline'}`}>{hud.gate ? 'VOICE' : 'CLOSED'}</span>
              </span>
            </div>
            <div className="hud-card">
              <span className="hud-card-label">Mic Level / Noise Floor</span>
              <span className="hud-card-value">{hud.rms} / {hud.floor}</span>
            </div>
            <div className="hud-card">
              <span className="hud-card-label">Voice Threshold</span>
              <span className="hud-card-value">{hud.thr}</span>
            </div>
            <div className="hud-card">
              <span className="hud-card-label">Echo (AI loudness / leak)</span>
              <span className="hud-card-value" style={{ fontSize: 11 }}>{hud.far} / {Math.round((hud.r_est || 0) * 100)}%</span>
            </div>
            <div className="hud-card">
              <span className="hud-card-label">Playback Underruns</span>
              <span className="hud-card-value">{hud.underruns}</span>
            </div>
            <div className="hud-card" style={{ gridColumn: '1 / -1' }}>
              <span className="hud-card-label">Devices</span>
              <span className="hud-card-value" style={{ fontSize: 11, whiteSpace: 'normal' }}>
                Mic: {info.mic || '—'} &nbsp;|&nbsp; Speaker: {info.speaker || '—'}
              </span>
            </div>
          </div>

          <div className="hud-transcription-box">
            <span className="hud-card-label">Live Visitor Speech</span>
            <div className={`hud-transcription-content ${/[\u0600-\u06FF]/.test(liveUser) ? 'urdu' : ''}`}>
              {liveUser ? <span><strong>Visitor: </strong>{liveUser}</span>
                : <span style={{ color: '#64748b', fontStyle: 'italic' }}>Listening for visitor speech...</span>}
            </div>
          </div>

          {lastTurn.user && (
            <div className="hud-transcription-box" style={{ background: 'rgba(30, 41, 59, 0.45)' }}>
              <span className="hud-card-label">Last Answered Turn</span>
              <div className="hud-transcription-content" style={{ maxHeight: 70 }}>
                <p style={{ color: '#93c5fd' }}><strong>Q:</strong> {lastTurn.user}</p>
                <p style={{ color: '#86efac', marginTop: 4 }}><strong>A:</strong> {lastTurn.ai || '—'}</p>
              </div>
            </div>
          )}

          <button className="hud-touch-reset-btn" onClick={() => cmd('new_visitor')}>
            🔄 NEW VISITOR SESSION RESET
          </button>
        </aside>
      )}

      {/* Shown until the Python voice engine is running */}
      {!connected && (
        <div className="start-overlay">
          <div className="brand-section" style={{ marginBottom: 12 }}>
            <span className="logo-badge">EXPO 2026</span>
            <span className="brand-title">MUSTAFA ENTERPRISES</span>
          </div>
          <p className="start-hint">
            {link === 'connecting' ? 'Connecting to voice engine…' : 'Voice engine offline – start voice_chat.py'}
          </p>
          <p className="start-hint" style={{ textTransform: 'none', opacity: 0.7 }}>{WS_URL}</p>
        </div>
      )}
    </div>
  );
}
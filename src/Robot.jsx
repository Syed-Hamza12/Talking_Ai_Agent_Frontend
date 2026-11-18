import React, { useEffect, useRef } from 'react';

/**
 * High-tech holographic AI visualization inspired by the AURA AI sci-fi interface.
 * Features:
 * - Dynamic glowing holographic particle vortex and energy flow lines
 * - Interactive response to voice volume (speaking & hearing)
 * - Animated futuristic wireframe avatar & neural core rings
 * - Sci-fi HUD data readouts, waveform frequencies, and diagnostics
 */
export default function HologramStage({ state = 'idle', level = 0, micLevel = 0 }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let animationId;

    let width = (canvas.width = canvas.parentElement.clientWidth);
    let height = (canvas.height = canvas.parentElement.clientHeight);

    const onResize = () => {
      if (!canvas.parentElement) return;
      width = canvas.width = canvas.parentElement.clientWidth;
      height = canvas.height = canvas.parentElement.clientHeight;
    };
    window.addEventListener('resize', onResize);

    // Particle field
    const PARTICLE_COUNT = 140;
    const particles = [];
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        radius: Math.random() * 2 + 0.8,
        vx: (Math.random() - 0.5) * 0.8,
        vy: (Math.random() - 0.5) * 0.8,
        baseAlpha: Math.random() * 0.7 + 0.3,
        orbitRadius: 100 + Math.random() * 180,
        orbitAngle: Math.random() * Math.PI * 2,
        orbitSpeed: (Math.random() * 0.015 + 0.005) * (Math.random() > 0.5 ? 1 : -1),
      });
    }

    let time = 0;

    const render = () => {
      time += 0.03;
      ctx.clearRect(0, 0, width, height);

      const centerX = width / 2;
      const centerY = height / 2 - 20;

      // Energy excitation factor based on state and audio volume
      const activeExcitement = state === 'speaking' ? level * 1.8 : state === 'hearing' ? micLevel * 1.5 : 0.15;
      const glowColor =
        state === 'speaking'
          ? 'rgba(45, 212, 191, '
          : state === 'hearing'
          ? 'rgba(129, 140, 248, '
          : state === 'thinking'
          ? 'rgba(251, 191, 36, '
          : state === 'offline'
          ? 'rgba(100, 116, 139, '
          : 'rgba(56, 189, 248, ';

      // 1. Draw Hologram Vector Flow Streamlines
      ctx.save();
      const streamCount = 8;
      for (let s = 0; s < streamCount; s++) {
        ctx.beginPath();
        const sOffset = (s * Math.PI * 2) / streamCount;
        ctx.strokeStyle = `${glowColor}${0.18 + Math.sin(time + s) * 0.08})`;
        ctx.lineWidth = 1.2;

        for (let a = 0; a <= Math.PI * 2; a += 0.1) {
          const wave = Math.sin(a * 4 + time * 2 + sOffset) * (15 + activeExcitement * 25);
          const rad = 130 + wave + s * 14;
          const px = centerX + Math.cos(a + time * 0.4) * rad * 1.2;
          const py = centerY + Math.sin(a + time * 0.4) * rad * 0.75;
          if (a === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
      ctx.restore();

      // 2. Draw Hologram Particles & Orbiting Data Nodes
      ctx.save();
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.orbitAngle += p.orbitSpeed * (1 + activeExcitement * 1.8);

        const currentRad = p.orbitRadius + Math.sin(time + i) * 18 * (1 + activeExcitement);
        p.x = centerX + Math.cos(p.orbitAngle) * currentRad * 1.15;
        p.y = centerY + Math.sin(p.orbitAngle) * currentRad * 0.72;

        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius * (1 + activeExcitement * 0.6), 0, Math.PI * 2);
        ctx.fillStyle = `${glowColor}${p.baseAlpha})`;
        ctx.shadowColor = `${glowColor}1)`;
        ctx.shadowBlur = 10;
        ctx.fill();

        // Connect nearby particles with subtle neural threads
        if (i % 6 === 0) {
          const nextP = particles[(i + 1) % particles.length];
          const dist = Math.hypot(p.x - nextP.x, p.y - nextP.y);
          if (dist < 80) {
            ctx.beginPath();
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(nextP.x, nextP.y);
            ctx.strokeStyle = `${glowColor}${0.25 * (1 - dist / 80)})`;
            ctx.lineWidth = 0.8;
            ctx.stroke();
          }
        }
      }
      ctx.restore();

      // 3. Central Core Aura & Rotating Reticle Rings
      ctx.save();
      const corePulse = 70 + (activeExcitement * 45) + Math.sin(time * 3) * 6;

      // Radial Core Glow
      const coreGrad = ctx.createRadialGradient(centerX, centerY, 10, centerX, centerY, corePulse * 1.6);
      coreGrad.addColorStop(0, `${glowColor}0.75)`);
      coreGrad.addColorStop(0.5, `${glowColor}0.25)`);
      coreGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = coreGrad;
      ctx.beginPath();
      ctx.arc(centerX, centerY, corePulse * 1.6, 0, Math.PI * 2);
      ctx.fill();

      // Segmented Futuristic Rotating Ring 1
      ctx.beginPath();
      ctx.arc(centerX, centerY, corePulse * 1.15, time, time + Math.PI * 1.2);
      ctx.strokeStyle = `${glowColor}0.8)`;
      ctx.lineWidth = 2.5;
      ctx.stroke();

      // Segmented Futuristic Rotating Ring 2 (Counter-clockwise)
      ctx.beginPath();
      ctx.arc(centerX, centerY, corePulse * 0.85, -time * 1.4, -time * 1.4 + Math.PI * 0.9);
      ctx.strokeStyle = `${glowColor}0.6)`;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Waveform bars inside reticle
      const barCount = 18;
      for (let b = 0; b < barCount; b++) {
        const barAngle = (b / barCount) * Math.PI * 2;
        const barLen = 6 + Math.sin(b * 1.5 + time * 4) * 8 * (1 + activeExcitement * 2);
        const bx1 = centerX + Math.cos(barAngle) * (corePulse * 0.65);
        const by1 = centerY + Math.sin(barAngle) * (corePulse * 0.65);
        const bx2 = centerX + Math.cos(barAngle) * (corePulse * 0.65 + barLen);
        const by2 = centerY + Math.sin(barAngle) * (corePulse * 0.65 + barLen);

        ctx.beginPath();
        ctx.moveTo(bx1, by1);
        ctx.lineTo(bx2, by2);
        ctx.strokeStyle = `${glowColor}0.7)`;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();

      animationId = requestAnimationFrame(render);
    };

    render();

    return () => {
      cancelAnimationFrame(animationId);
      window.removeEventListener('resize', onResize);
    };
  }, [state, level, micLevel]);

  return (
    <div className="hologram-stage-container">
      <canvas ref={canvasRef} className="hologram-canvas" />

      {/* Futuristic Holographic Avatar Overlay */}
      <div className={`avatar-container state-${state}`}>
        <div className="hologram-scanline"></div>
        <div className="avatar-silhouette">
          <svg viewBox="0 0 200 240" className="hologram-svg" xmlns="http://www.w3.org/2000/svg">
            <defs>
              <filter id="hologram-glow">
                <feGaussianBlur stdDeviation="5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {/* Neural Net Wireframe Head & Shoulders */}
            <g className="wireframe-body" filter="url(#hologram-glow)">
              {/* Head contour */}
              <ellipse cx="100" cy="70" rx="34" ry="46" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <ellipse cx="100" cy="70" rx="26" ry="42" fill="none" stroke="currentColor" strokeWidth="1" strokeDasharray="4 3" opacity="0.6" />

              {/* Glowing Eyes */}
              <circle cx="86" cy="66" r="3.5" fill="currentColor" className="avatar-eye" />
              <circle cx="114" cy="66" r="3.5" fill="currentColor" className="avatar-eye" />

              {/* Dynamic Mouth / Audio Spectralizer */}
              <line
                x1={100 - (state === 'speaking' ? Math.max(10, level * 26) : 10)}
                y1="88"
                x2={100 + (state === 'speaking' ? Math.max(10, level * 26) : 10)}
                y2="88"
                stroke="currentColor"
                strokeWidth={state === 'speaking' ? Math.max(2, level * 7) : 2}
                strokeLinecap="round"
              />

              {/* Neck & Shoulders Matrix */}
              <path d="M85 114 L75 140 L30 165 L20 220" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="M115 114 L125 140 L170 165 L180 220" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="M75 140 L100 152 L125 140" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <path d="M100 152 L100 220" fill="none" stroke="currentColor" strokeWidth="1.2" strokeDasharray="5 3" />

              {/* Circuit Chest Node */}
              <circle cx="100" cy="180" r="14" fill="none" stroke="currentColor" strokeWidth="1.8" />
              <circle cx="100" cy="180" r="6" fill="currentColor" opacity="0.8" />
            </g>
          </svg>
        </div>

        {/* Live HUD telemetry readouts */}
        <div className="hud-badge top-left">
          <span className="hud-dot"></span> AURA NEURAL CORE v3.8
        </div>
        <div className="hud-badge top-right">
          LATENCY: ~32ms │ 24kHz PCM
        </div>
        <div className="hud-badge bottom-left">
          MODALITY: LIVE DUPLEX BIDI
        </div>
        <div className="hud-badge bottom-right">
          STATUS: {state.toUpperCase()}
        </div>
      </div>
    </div>
  );
}

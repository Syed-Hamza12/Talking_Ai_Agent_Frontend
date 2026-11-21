import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { buildGlossyRobot } from './robotModel.js';

/**
 * High-End Cybernetic Enterprise Robot & 3D Wave Environment:
 * - Spherical White Glossy Robot with dark reflective visor, LED arched eyes, and expressive gesturing
 * - Listening to visitor: Vivid PURPLE lighting, eyes, and particle glow
 * - AI Speaking: Radiant GREEN lighting, mouth equalizer bar, and wave excitement
 * - Idle: Electric Cyan & Deep Sapphire
 * - Dense 3D fluid particle wave ocean (flowing cyan and gold particle streams)
 * - Volumetric lighting beams, floor grid, and cinematic depth
 */
export default function RobotExperienceScene({ state = 'idle', level = 0, micLevel = 0, levelsRef = null }) {
  const mountRef = useRef(null);

  const stateRef = useRef(state);
  const levelRef = useRef(level);
  const micLevelRef = useRef(micLevel);

  stateRef.current = state;
  levelRef.current = level;
  micLevelRef.current = micLevel;

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let width = container.clientWidth || window.innerWidth;
    let height = container.clientHeight || window.innerHeight;

    // 1. Scene, Camera, High-Precision WebGL Renderer (Pristine Luxury Studio White)
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0xf4f7fa, 0.0025);

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 1000);
    camera.position.set(0, 0.15, 4.6);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0xf8fafc, 1.0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    // 2. High-End Architectural Studio 3-Point Lighting with Soft Shadowing
    const ambientLight = new THREE.AmbientLight(0xffffff, 2.2);
    scene.add(ambientLight);

    const keyLight = new THREE.DirectionalLight(0x0284c7, 1.8);
    keyLight.position.set(-4, 5, 4);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0x6366f1, 1.2);
    fillLight.position.set(4, 3, 3.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 2.0);
    rimLight.position.set(0, 5, -4);
    scene.add(rimLight);

    const auraLight = new THREE.PointLight(0x0284c7, 1.8, 6);
    auraLight.position.set(0, 0.3, 1.2);
    scene.add(auraLight);

    // Soft Studio Drop-Shadow Ground Disc beneath robot for grounding
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sCtx = shadowCanvas.getContext('2d');
    const sGrad = sCtx.createRadialGradient(64, 64, 0, 64, 64, 64);
    sGrad.addColorStop(0, 'rgba(15, 23, 42, 0.32)');
    sGrad.addColorStop(0.5, 'rgba(15, 23, 42, 0.1)');
    sGrad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 128, 128);
    const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
    const shadowGeo = new THREE.PlaneGeometry(3.5, 2.2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      depthWrite: false,
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.set(0, -1.35, 0);
    scene.add(shadowMesh);

    // 3. Ultra-Clean Professional Ambient Wave Ribbon (Positioned exclusively in background, behind robot)
    const particleCount = 14000;
    const waveGeom = new THREE.BufferGeometry();
    const positions = new Float32Array(particleCount * 3);
    const colors = new Float32Array(particleCount * 3);
    const originalY = new Float32Array(particleCount);
    const waveFreqs = new Float32Array(particleCount);

    const primaryColor = new THREE.Color(0x0284c7); // Executive sapphire
    const secondaryColor = new THREE.Color(0x38bdf8); // Light cyan
    const accentColor = new THREE.Color(0x64748b);  // Subtle slate

    for (let i = 0; i < particleCount; i++) {
      const u = (i % 160) / 160 - 0.5;
      const v = Math.floor(i / 160) / 90 - 0.5;

      // Keep particles pushed deep in the background (-2.2 to -5.0) so they NEVER obstruct the robot's face
      const x = u * 24 + (Math.random() - 0.5) * 0.1;
      const z = -2.4 + v * 5.0 + Math.sin(u * 4) * 0.8;
      const y = Math.sin(u * 3.2) * 1.2 + (Math.random() - 0.5) * 0.15;

      positions[i * 3] = x;
      positions[i * 3 + 1] = y;
      positions[i * 3 + 2] = z;

      originalY[i] = y;
      waveFreqs[i] = 0.8 + Math.random() * 1.2;

      const col = Math.random() > 0.4 ? primaryColor : secondaryColor;

      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }

    waveGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    waveGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    // Crisp soft particle sprite
    const cCanvas = document.createElement('canvas');
    cCanvas.width = 32;
    cCanvas.height = 32;
    const ctx = cCanvas.getContext('2d');
    const grad = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    grad.addColorStop(0, 'rgba(2, 132, 199, 0.9)');
    grad.addColorStop(0.3, 'rgba(56, 189, 248, 0.5)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 32, 32);

    const spriteTexture = new THREE.CanvasTexture(cCanvas);

    const waveMaterial = new THREE.PointsMaterial({
      size: 0.038,
      map: spriteTexture,
      transparent: true,
      blending: THREE.NormalBlending,
      depthWrite: false,
      vertexColors: true,
      opacity: 0.65,
    });

    const waveParticles = new THREE.Points(waveGeom, waveMaterial);
    scene.add(waveParticles);

    // 4. Instantiate 3D Glossy White Cybernetic Robot
    const robot = buildGlossyRobot();
    robot.root.position.set(0, -0.05, 0);
    scene.add(robot.root);

    // 5. Natural Animation & Reactive Color Transformation Loop
    const clock = new THREE.Clock();
    let blinkTimer = 0;
    let nextBlink = 3.2;
    let isBlinking = false;
    let blinkProgress = 0;

    let targetHeadY = 0;
    let targetHeadX = 0;
    let curHeadY = 0;
    let curHeadX = 0;

    // Color definitions
    const purpleLightColor = new THREE.Color(0x9333ea); // LISTENING: Vibrant Violet
    const greenLightColor = new THREE.Color(0x16a34a);  // AI TALKING: Deep Executive Emerald
    const defaultLightColor = new THREE.Color(0x0284c7); // IDLE: Executive Blue

    const animate = () => {
      const delta = clock.getDelta();
      const elapsed = clock.getElapsedTime();

      const curState = stateRef.current;
      const audioVol = levelsRef ? levelsRef.current.ai : levelRef.current;
      const micVol = levelsRef ? levelsRef.current.mic : micLevelRef.current;

      const activeFactor =
        curState === 'speaking'
          ? Math.max(0.2, audioVol * 2.4)
          : curState === 'hearing'
            ? Math.max(0.18, micVol * 2.0)
            : 0.12;

      // Color transitions
      let targetLighting = defaultLightColor;
      if (curState === 'hearing') {
        targetLighting = purpleLightColor; // PURPLE WHEN LISTENING
      } else if (curState === 'speaking') {
        targetLighting = greenLightColor;  // GREEN WHEN AI TALKING
      } else if (curState === 'thinking') {
        targetLighting = new THREE.Color(0xd97706);
      }

      keyLight.color.lerp(targetLighting, 0.1);
      auraLight.color.lerp(targetLighting, 0.1);
      auraLight.intensity = 1.4 + activeFactor * 1.8;

      // Update robot LED shaders, mouth equalizer, and eyes
      robot.updateState(curState, audioVol, micVol);

      // Natural Breathing & Hover Float
      const floatOffset = Math.sin(elapsed * 1.5) * 0.04;
      robot.torso.position.y = -0.65 + floatOffset * 0.7;
      robot.head.position.y = 0.22 + floatOffset;

      // Conversational Head Gesturing & Attention Tracking
      if (curState === 'speaking') {
        targetHeadY = Math.sin(elapsed * 2.8) * 0.07 * (1 + audioVol);
        targetHeadX = -0.02 + Math.cos(elapsed * 3.4) * 0.05 * (1 + audioVol);
        robot.armR.rotation.z = -0.1 + Math.sin(elapsed * 3.0) * 0.08 * (1 + audioVol);
      } else if (curState === 'hearing') {
        targetHeadY = Math.sin(elapsed * 0.8) * 0.04;
        targetHeadX = 0.05 + Math.sin(elapsed * 1.2) * 0.02;
        robot.armR.rotation.z = 0.05;
      } else if (curState === 'thinking') {
        targetHeadY = 0.07;
        targetHeadX = -0.04;
      } else {
        targetHeadY = Math.sin(elapsed * 0.5) * 0.03;
        targetHeadX = Math.cos(elapsed * 0.4) * 0.02;
        robot.armR.rotation.z = 0;
      }

      curHeadY += (targetHeadY - curHeadY) * 0.09;
      curHeadX += (targetHeadX - curHeadX) * 0.09;
      robot.head.rotation.y = curHeadY;
      robot.head.rotation.x = curHeadX;

      // Periodic Digital Eye Blinks
      blinkTimer += delta;
      if (!isBlinking && blinkTimer > nextBlink) {
        isBlinking = true;
        blinkProgress = 0;
        blinkTimer = 0;
        nextBlink = 2.8 + Math.random() * 3.8;
      }
      if (isBlinking) {
        blinkProgress += delta / 0.14;
        const blinkScale = 1.0 - Math.sin(blinkProgress * Math.PI) * 0.85;
        robot.eyeL.scale.y = blinkScale;
        robot.eyeR.scale.y = blinkScale;
        if (blinkProgress >= 1.0) {
          isBlinking = false;
          robot.eyeL.scale.y = 1.0;
          robot.eyeR.scale.y = 1.0;
        }
      }

      // Continuous Fluid Particle Wave Surface
      const pArr = waveGeom.attributes.position.array;
      const cArr = waveGeom.attributes.color.array;
      const waveSpeed = 1.1 + activeFactor * 1.6;

      for (let i = 0; i < particleCount; i++) {
        const idx = i * 3;
        const x = pArr[idx];
        const freq = waveFreqs[i];

        const w1 = Math.sin(x * 0.75 + elapsed * waveSpeed + freq) * (0.42 + activeFactor * 0.6);
        const w2 = Math.cos(x * 0.4 - elapsed * (waveSpeed * 0.7) + freq * 0.4) * (0.32 + activeFactor * 0.4);
        pArr[idx + 1] = originalY[i] + w1 + w2;

        if (curState === 'hearing' && i % 4 === 0) {
          cArr[idx] = purpleLightColor.r;
          cArr[idx + 1] = purpleLightColor.g;
          cArr[idx + 2] = purpleLightColor.b;
        } else if (curState === 'speaking' && i % 4 === 0) {
          cArr[idx] = greenLightColor.r;
          cArr[idx + 1] = greenLightColor.g;
          cArr[idx + 2] = greenLightColor.b;
        }
      }
      waveGeom.attributes.position.needsUpdate = true;
      waveGeom.attributes.color.needsUpdate = true;

      // Subtle camera breathing
      camera.position.x = Math.sin(elapsed * 0.22) * 0.06;
      camera.position.y = 0.15 + Math.cos(elapsed * 0.28) * 0.04;
      camera.lookAt(0, 0.15, 0);

      renderer.render(scene, camera);
      requestAnimationFrame(animate);
    };

    const animReq = requestAnimationFrame(animate);

    const handleResize = () => {
      if (!container) return;
      width = container.clientWidth || window.innerWidth;
      height = container.clientHeight || window.innerHeight;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };

    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(animReq);
      window.removeEventListener('resize', handleResize);
      if (container && renderer.domElement) {
        container.removeChild(renderer.domElement);
      }
      renderer.dispose();
      waveGeom.dispose();
      waveMaterial.dispose();
    };
  }, []);

  return <div ref={mountRef} className="immersive-three-container" />;
}
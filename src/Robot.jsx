import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

/**
 * Friendly Executive AI Virtual Receptionist (Head-Only, Transparent Canvas)
 * Positioned at normal scale on the left side in front of the 2-row moving product sample background.
 */

const STATE_ACCENTS = {
  idle: new THREE.Color(0x38bdf8),     // Soft sky blue
  hearing: new THREE.Color(0xa855f7),  // Listening purple
  thinking: new THREE.Color(0xf59e0b), // Thinking amber
  speaking: new THREE.Color(0x22c55e), // Speaking green
  offline: new THREE.Color(0x94a3b8),  // Muted slate
};

export default function RobotExperienceScene({
  state = 'idle',
  level = 0,
  micLevel = 0,
  levelsRef = null,
}) {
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

    // 1. Scene, Camera & Transparent Studio Renderer
    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 100);
    camera.position.set(0, 0, 4.6);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      powerPreference: 'high-performance',
      alpha: true,
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.06;
    container.appendChild(renderer.domElement);

    // 2. Soft Bright Studio Lighting
    const hemiLight = new THREE.HemisphereLight(0xffffff, 0xdbeafe, 1.9);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.5);
    keyLight.position.set(-2.5, 4.5, 5.0);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xe0f2fe, 0.95);
    fillLight.position.set(3.5, 1.5, 4.0);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x7dd3fc, 1.15);
    rimLight.position.set(0, 3.0, -4.0);
    scene.add(rimLight);

    // 3. Build the Friendly AI Receptionist Face (Normal Size, Left-Aligned)
    const BASE_X = -1.85;
    const BASE_Y = -0.02;

    const characterRoot = new THREE.Group();
    characterRoot.position.set(BASE_X, BASE_Y, 0);
    characterRoot.scale.set(0.95, 0.95, 0.95);
    characterRoot.rotation.y = 0.28;
    scene.add(characterRoot);

    const whiteShellMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.18,
      metalness: 0.03,
      clearcoat: 0.85,
      clearcoatRoughness: 0.12,
    });

    const headsetDarkMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.35,
      metalness: 0.25,
    });

    const headsetPadMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.75,
      metalness: 0.05,
    });

    const eyeSocketMat = new THREE.MeshStandardMaterial({
      color: 0x38bdf8,
      emissive: 0x0284c7,
      emissiveIntensity: 0.25,
      roughness: 0.3,
    });

    const eyeLensMat = new THREE.MeshPhysicalMaterial({
      color: 0x090d16,
      roughness: 0.05,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
    });

    const catchlightMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const browMat = new THREE.MeshStandardMaterial({
      color: 0x64748b,
      roughness: 0.4,
      metalness: 0.2,
    });

    const micLedMat = new THREE.MeshBasicMaterial({
      color: STATE_ACCENTS.idle.clone(),
    });

    // --- Head Group ---
    const headGroup = new THREE.Group();
    characterRoot.add(headGroup);

    const headMesh = new THREE.Mesh(new THREE.SphereGeometry(1.0, 64, 64), whiteShellMat);
    headMesh.scale.set(1.05, 0.95, 0.96);
    headGroup.add(headMesh);

    // --- Friendly Eyes ---
    function createEye(side) {
      const eyeHolder = new THREE.Group();
      const xPos = side * 0.34;
      eyeHolder.position.set(xPos, 0.04, 0.905);
      eyeHolder.rotation.y = side * 0.28;
      eyeHolder.rotation.x = -0.03;

      const bezel = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.026, 20, 48), eyeSocketMat);
      bezel.scale.set(0.84, 1.18, 0.7);
      eyeHolder.add(bezel);

      const pupilGroup = new THREE.Group();
      eyeHolder.add(pupilGroup);

      const lens = new THREE.Mesh(new THREE.SphereGeometry(0.195, 36, 36), eyeLensMat);
      lens.scale.set(0.84, 1.18, 0.24);
      pupilGroup.add(lens);

      const glint1 = new THREE.Mesh(new THREE.CircleGeometry(0.038, 24), catchlightMat);
      glint1.position.set(-0.052, 0.075, 0.052);
      glint1.rotation.y = -0.22;
      glint1.rotation.x = -0.25;
      pupilGroup.add(glint1);

      const glint2 = new THREE.Mesh(new THREE.CircleGeometry(0.016, 16), catchlightMat);
      glint2.position.set(-0.025, 0.025, 0.053);
      glint2.rotation.y = -0.22;
      glint2.rotation.x = -0.25;
      pupilGroup.add(glint2);

      return { eyeHolder, pupilGroup };
    }

    const leftEye = createEye(-1);
    const rightEye = createEye(1);
    headGroup.add(leftEye.eyeHolder);
    headGroup.add(rightEye.eyeHolder);

    // --- Expressive Eyebrows ---
    function createBrow(side) {
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(-0.12, -0.012, 0),
        new THREE.Vector3(0, 0.016, 0.015),
        new THREE.Vector3(0.12, -0.012, 0)
      );
      const geo = new THREE.TubeGeometry(curve, 20, 0.011, 10, false);
      const brow = new THREE.Mesh(geo, browMat);
      brow.position.set(side * 0.34, 0.34, 0.87);
      brow.rotation.y = side * 0.28;
      brow.rotation.x = -0.22;
      return brow;
    }

    const browL = createBrow(-1);
    const browR = createBrow(1);
    headGroup.add(browL);
    headGroup.add(browR);

    // --- Friendly Smile & Talking Mouth ---
    const mouthGroup = new THREE.Group();
    mouthGroup.position.set(0, -0.35, 0.905);
    mouthGroup.rotation.x = 0.24;
    headGroup.add(mouthGroup);

    const upperSmileCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-0.15, 0.025, -0.015),
      new THREE.Vector3(0, -0.02, 0.012),
      new THREE.Vector3(0.15, 0.025, -0.015)
    );
    const upperLip = new THREE.Mesh(
      new THREE.TubeGeometry(upperSmileCurve, 28, 0.013, 12, false),
      headsetPadMat
    );
    mouthGroup.add(upperLip);

    const lowerSmileCurve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(-0.14, 0.022, -0.015),
      new THREE.Vector3(0, -0.022, 0.012),
      new THREE.Vector3(0.14, 0.022, -0.015)
    );
    const lowerLip = new THREE.Mesh(
      new THREE.TubeGeometry(lowerSmileCurve, 28, 0.012, 12, false),
      headsetPadMat
    );
    mouthGroup.add(lowerLip);

    const mouthCavity = new THREE.Mesh(
      new THREE.CircleGeometry(0.11, 24),
      new THREE.MeshBasicMaterial({ color: 0x0f172a })
    );
    mouthCavity.scale.set(1.15, 0.05, 1);
    mouthCavity.position.set(0, -0.002, -0.004);
    mouthGroup.add(mouthCavity);

    // --- Concierge Headset & Boom Microphone ---
    const headsetGroup = new THREE.Group();
    headGroup.add(headsetGroup);

    const headband = new THREE.Mesh(
      new THREE.TorusGeometry(1.06, 0.036, 16, 64, Math.PI * 1.04),
      headsetDarkMat
    );
    headband.rotation.z = -Math.PI * 0.02;
    headband.position.y = 0.04;
    headsetGroup.add(headband);

    function createEarcup(side) {
      const cupGroup = new THREE.Group();
      cupGroup.position.set(side * 1.07, -0.03, 0.02);

      const cushion = new THREE.Mesh(
        new THREE.CylinderGeometry(0.24, 0.24, 0.09, 32),
        headsetPadMat
      );
      cushion.rotation.z = Math.PI / 2;
      cushion.scale.set(1.18, 1, 0.92);
      cupGroup.add(cushion);

      const shell = new THREE.Mesh(
        new THREE.BoxGeometry(0.11, 0.42, 0.34),
        headsetDarkMat
      );
      shell.position.x = side * 0.05;
      cupGroup.add(shell);

      const stripeMat = new THREE.MeshBasicMaterial({ color: 0xe2e8f0 });
      for (let i = -1; i <= 1; i++) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.02, 0.07), stripeMat);
        stripe.position.set(side * 0.106, i * 0.042, 0);
        cupGroup.add(stripe);
      }

      return cupGroup;
    }

    headsetGroup.add(createEarcup(-1));
    headsetGroup.add(createEarcup(1));

    const boomCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1.11, -0.14, 0.08),
      new THREE.Vector3(1.06, -0.28, 0.45),
      new THREE.Vector3(0.84, -0.36, 0.78),
      new THREE.Vector3(0.46, -0.37, 0.95),
    ]);
    const boomArm = new THREE.Mesh(
      new THREE.TubeGeometry(boomCurve, 28, 0.015, 12, false),
      headsetDarkMat
    );
    headsetGroup.add(boomArm);

    const micTip = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.026, 0.045, 8, 16),
      headsetPadMat
    );
    micTip.position.set(0.44, -0.37, 0.96);
    micTip.rotation.z = Math.PI * 0.45;
    micTip.rotation.y = -0.35;
    headsetGroup.add(micTip);

    const micLed = new THREE.Mesh(new THREE.SphereGeometry(0.014, 12, 12), micLedMat);
    micLed.position.set(0.395, -0.37, 0.975);
    headsetGroup.add(micLed);

    // 4. Animation Loop
    const clock = new THREE.Clock();
    let animId;

    let blinkTimer = 0;
    let nextBlink = 3.0;
    let isBlinking = false;
    let blinkProgress = 0;

    let curHeadX = 0;
    let curHeadY = 0;
    let curHeadZ = 0;
    let curHeadPosZ = 0;
    let curMouthOpen = 0;
    let curBrowLY = 0.34;
    let curBrowRY = 0.34;
    let curBrowLZ = 0;
    let curBrowRZ = 0;

    const animate = () => {
      const delta = clock.getDelta();
      const elapsed = clock.getElapsedTime();
      const curState = stateRef.current;

      const aiVol = levelsRef ? levelsRef.current.ai : levelRef.current;
      const micVol = levelsRef ? levelsRef.current.mic : micLevelRef.current;

      const targetAccent = STATE_ACCENTS[curState] || STATE_ACCENTS.idle;
      micLedMat.color.lerp(targetAccent, 0.12);
      eyeSocketMat.emissive.lerp(targetAccent, 0.08);

      const hoverY = Math.sin(elapsed * 1.6) * 0.036;
      characterRoot.position.y = BASE_Y + hoverY;

      let targetHeadX = 0;
      let targetHeadY = 0;
      let targetHeadZ = 0;
      let targetHeadPosZ = 0;
      let targetMouthOpen = 0;
      let targetBrowLY = 0.34;
      let targetBrowRY = 0.34;
      let targetBrowLZ = 0;
      let targetBrowRZ = 0;

      if (curState === 'hearing') {
        const nod = Math.min(0.06, micVol * 0.14) * Math.sin(elapsed * 9);
        targetHeadX = 0.06 + nod;
        targetHeadY = Math.sin(elapsed * 0.9) * 0.04;
        targetHeadZ = 0.045;
        targetHeadPosZ = 0.08;
        targetBrowLY = 0.365;
        targetBrowRY = 0.365;
        targetBrowLZ = 0.04;
        targetBrowRZ = -0.04;
      } else if (curState === 'thinking') {
        targetHeadX = -0.085 + Math.sin(elapsed * 1.5) * 0.015;
        targetHeadY = 0.13 + Math.cos(elapsed * 1.1) * 0.03;
        targetHeadZ = -0.04;
        targetBrowLY = 0.37;
        targetBrowRY = 0.325;
        targetBrowLZ = 0.06;
        targetBrowRZ = 0.05;
      } else if (curState === 'speaking') {
        const speechEnergy = Math.min(1, aiVol * 2.6);
        const syllableWave = 0.55 + 0.45 * Math.sin(elapsed * 17);
        targetMouthOpen = speechEnergy * syllableWave;

        targetHeadX = Math.sin(elapsed * 3.2) * 0.035 * (0.4 + speechEnergy);
        targetHeadY = Math.sin(elapsed * 1.9) * 0.06 * (0.4 + speechEnergy);
        targetHeadZ = Math.cos(elapsed * 2.4) * 0.025;
        targetBrowLY = 0.34 + speechEnergy * 0.03;
        targetBrowRY = 0.34 + speechEnergy * 0.03;
      } else if (curState === 'offline') {
        targetHeadX = 0.12;
        targetHeadY = 0;
        targetHeadZ = 0;
        targetBrowLY = 0.325;
        targetBrowRY = 0.325;
      } else {
        targetHeadX = Math.sin(elapsed * 0.7) * 0.02;
        targetHeadY = Math.sin(elapsed * 0.45) * 0.045;
        targetHeadZ = Math.cos(elapsed * 0.5) * 0.015;
      }

      curHeadX += (targetHeadX - curHeadX) * 0.1;
      curHeadY += (targetHeadY - curHeadY) * 0.1;
      curHeadZ += (targetHeadZ - curHeadZ) * 0.1;
      curHeadPosZ += (targetHeadPosZ - curHeadPosZ) * 0.08;
      curMouthOpen += (targetMouthOpen - curMouthOpen) * 0.28;
      curBrowLY += (targetBrowLY - curBrowLY) * 0.12;
      curBrowRY += (targetBrowRY - curBrowRY) * 0.12;
      curBrowLZ += (targetBrowLZ - curBrowLZ) * 0.12;
      curBrowRZ += (targetBrowRZ - curBrowRZ) * 0.12;

      headGroup.rotation.set(curHeadX, curHeadY, curHeadZ);
      headGroup.position.z = curHeadPosZ;

      browL.position.y = curBrowLY;
      browR.position.y = curBrowRY;
      browL.rotation.z = curBrowLZ;
      browR.rotation.z = curBrowRZ;

      const openDrop = curMouthOpen * 0.068;
      lowerLip.position.y = -openDrop;
      lowerLip.scale.y = 1 + curMouthOpen * 0.5;
      mouthCavity.scale.set(
        0.95 + curMouthOpen * 0.25,
        Math.max(0.03, curMouthOpen * 0.62),
        1
      );
      mouthCavity.position.y = -openDrop * 0.48;

      blinkTimer += delta;
      if (!isBlinking && blinkTimer >= nextBlink) {
        isBlinking = true;
        blinkProgress = 0;
        blinkTimer = 0;
        nextBlink = 2.6 + Math.random() * 3.4;
      }
      if (isBlinking) {
        blinkProgress += delta / 0.14;
        const blinkScale = Math.max(0.06, 1.0 - Math.sin(blinkProgress * Math.PI) * 0.94);
        leftEye.pupilGroup.scale.y = blinkScale;
        rightEye.pupilGroup.scale.y = blinkScale;
        if (blinkProgress >= 1.0) {
          isBlinking = false;
          leftEye.pupilGroup.scale.y = 1.0;
          rightEye.pupilGroup.scale.y = 1.0;
        }
      }

      renderer.render(scene, camera);
      animId = requestAnimationFrame(animate);
    };

    animId = requestAnimationFrame(animate);

    const handleResize = () => {
      if (!container) return;
      width = container.clientWidth || window.innerWidth;
      height = container.clientHeight || window.innerHeight;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };

    const resizeObserver = new ResizeObserver(handleResize);
    resizeObserver.observe(container);
    window.addEventListener('resize', handleResize);

    return () => {
      cancelAnimationFrame(animId);
      resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      if (container && renderer.domElement) {
        container.removeChild(renderer.domElement);
      }
      renderer.dispose();
    };
  }, []);

  return <div ref={mountRef} className="immersive-three-container" />;
}
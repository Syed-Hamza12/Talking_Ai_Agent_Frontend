import * as THREE from 'three';

/**
 * Builds a 3D White High-Gloss Cybernetic Robot matching the reference images:
 * - Spherical white glossy head with dark gloss visor/faceplate
 * - Side audio ear modules with glowing LED rings
 * - Expressive digital LED eyes (arched smile, blinking, glowing)
 * - Articulated chest, mechanical arms, and welcoming gesture
 * - Color modulation:
 *    - Listening: PURPLE glow & eyes
 *    - Speaking: GREEN glow & eyes + animated audio-reactive mouth equalizer
 *    - Idle: Electric Blue / Cyan
 */
export function buildGlossyRobot() {
  const robotRoot = new THREE.Group();

  // Pristine High-Gloss Pearlescent Enterprise Shell (Apple / Tesla / Medical Robotics aesthetic)
  const whiteGlossMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 0.1,
    metalness: 0.05,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    reflectivity: 0.9,
  });

  // Dark brushed aerospace titanium / obsidian joints
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.25,
    metalness: 0.85,
  });

  // Deep Obsidian OLED Glass Visor with subtle blue sheen
  const visorMat = new THREE.MeshPhysicalMaterial({
    color: 0x030712,
    roughness: 0.02,
    metalness: 0.95,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
  });

  // Dynamic High-Definition LED Emissive Material
  const ledColor = new THREE.Color(0x0284c7); // Corporate Sapphire Blue
  const ledMat = new THREE.MeshBasicMaterial({
    color: ledColor,
    transparent: true,
    opacity: 1.0,
  });

  // 1. Torso & Upper Body
  const torsoGroup = new THREE.Group();
  torsoGroup.position.set(0, -0.65, 0);
  robotRoot.add(torsoGroup);

  // Upper Chest Pod - smooth organic aerodynamic curvature
  const chestGeom = new THREE.SphereGeometry(0.68, 64, 64);
  chestGeom.scale(1.0, 1.08, 0.86);
  const chest = new THREE.Mesh(chestGeom, whiteGlossMat);
  torsoGroup.add(chest);

  // Black accent trim band on torso
  const bandGeom = new THREE.TorusGeometry(0.62, 0.035, 24, 64);
  bandGeom.scale(1.0, 0.9, 0.86);
  const band = new THREE.Mesh(bandGeom, darkMetalMat);
  band.rotation.x = Math.PI / 2;
  band.position.set(0, -0.22, 0);
  torsoGroup.add(band);

  // Neck Pivot & Mechanical Joint
  const neckGeom = new THREE.CylinderGeometry(0.22, 0.25, 0.25, 32);
  const neckJoint = new THREE.Mesh(neckGeom, darkMetalMat);
  neckJoint.position.set(0, 0.52, 0);
  torsoGroup.add(neckJoint);

  // 2. Head Pivot & Spherical Head Pod
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 0.22, 0);
  robotRoot.add(headPivot);

  // Spherical Head Outer Shell - High fidelity subdivision
  const headGeom = new THREE.SphereGeometry(0.82, 64, 64);
  headGeom.scale(1.08, 1.0, 1.02);
  const headMesh = new THREE.Mesh(headGeom, whiteGlossMat);
  headPivot.add(headMesh);

  // Recessed Dark Glass Visor Faceplate
  const visorGeom = new THREE.SphereGeometry(0.76, 64, 64, 0, Math.PI * 2, 0, Math.PI / 2);
  visorGeom.rotateX(Math.PI / 2);
  visorGeom.scale(0.88, 0.62, 0.72);
  const visor = new THREE.Mesh(visorGeom, visorMat);
  visor.position.set(0, 0.04, 0.35);
  headPivot.add(visor);

  // Glowing Visor Frame Trim
  const visorRimGeom = new THREE.TorusGeometry(0.48, 0.022, 20, 64);
  visorRimGeom.scale(1.22, 0.82, 1.0);
  const visorRim = new THREE.Mesh(visorRimGeom, ledMat);
  visorRim.position.set(0, 0.05, 0.64);
  headPivot.add(visorRim);

  // Left & Right Ear Modules (Side Cylinders with LED Rings)
  const earGeom = new THREE.CylinderGeometry(0.24, 0.24, 0.16, 32);
  const earL = new THREE.Mesh(earGeom, darkMetalMat);
  earL.rotation.z = Math.PI / 2;
  earL.position.set(-0.86, 0.06, 0);
  headPivot.add(earL);

  const earRingGeom = new THREE.TorusGeometry(0.22, 0.02, 16, 40);
  const earRingL = new THREE.Mesh(earRingGeom, ledMat);
  earRingL.rotation.y = Math.PI / 2;
  earRingL.position.set(-0.95, 0.06, 0);
  headPivot.add(earRingL);

  const earR = new THREE.Mesh(earGeom, darkMetalMat);
  earR.rotation.z = Math.PI / 2;
  earR.position.set(0.86, 0.06, 0);
  headPivot.add(earR);

  const earRingR = new THREE.Mesh(earRingGeom, ledMat);
  earRingR.rotation.y = Math.PI / 2;
  earRingR.position.set(0.95, 0.06, 0);
  headPivot.add(earRingR);

  // 3. Digital LED Eyes (Expressive Arched Smile / Oval eyes on visor)
  const eyeLGeom = new THREE.TorusGeometry(0.12, 0.026, 20, 48, Math.PI * 0.95);
  const eyeL = new THREE.Mesh(eyeLGeom, ledMat);
  eyeL.position.set(-0.25, 0.12, 0.68);
  eyeL.rotation.z = -0.05;
  headPivot.add(eyeL);

  const eyeRGeom = new THREE.TorusGeometry(0.12, 0.026, 20, 48, Math.PI * 0.95);
  const eyeR = new THREE.Mesh(eyeRGeom, ledMat);
  eyeR.position.set(0.25, 0.12, 0.68);
  eyeR.rotation.z = 0.05;
  headPivot.add(eyeR);

  // 4. Digital Speaking Mouth / Audio Equalizer Bar on Visor
  const mouthBarGeom = new THREE.BoxGeometry(0.28, 0.035, 0.02);
  const mouthBar = new THREE.Mesh(mouthBarGeom, ledMat);
  mouthBar.position.set(0, -0.16, 0.68);
  headPivot.add(mouthBar);

  // 5. Articulated Enterprise Shoulders, Natural Arms & Polished Multi-Segment Hands
  const armLGroup = new THREE.Group();
  armLGroup.position.set(-0.76, 0.18, 0);
  torsoGroup.add(armLGroup);

  const shoulderBallL = new THREE.Mesh(new THREE.SphereGeometry(0.22, 32, 32), darkMetalMat);
  armLGroup.add(shoulderBallL);

  const bicepL = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.52, 28), whiteGlossMat);
  bicepL.position.set(-0.16, -0.32, 0.05);
  bicepL.rotation.z = 0.4;
  armLGroup.add(bicepL);

  const elbowL = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 24), darkMetalMat);
  elbowL.position.set(-0.28, -0.56, 0.05);
  armLGroup.add(elbowL);

  const forearmL = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.48, 28), whiteGlossMat);
  forearmL.position.set(-0.35, -0.8, 0.15);
  forearmL.rotation.z = 0.2;
  armLGroup.add(forearmL);

  // Executive Welcoming Right Arm (Posed gracefully forward to greet delegates)
  const armRGroup = new THREE.Group();
  armRGroup.position.set(0.76, 0.18, 0);
  torsoGroup.add(armRGroup);

  const shoulderBallR = new THREE.Mesh(new THREE.SphereGeometry(0.22, 32, 32), darkMetalMat);
  armRGroup.add(shoulderBallR);

  const bicepR = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.52, 28), whiteGlossMat);
  bicepR.position.set(0.18, -0.28, 0.1);
  bicepR.rotation.z = -0.45;
  bicepR.rotation.x = -0.2;
  armRGroup.add(bicepR);

  const elbowR = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 24), darkMetalMat);
  elbowR.position.set(0.32, -0.52, 0.18);
  armRGroup.add(elbowR);

  const forearmR = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.1, 0.48, 28), whiteGlossMat);
  forearmR.position.set(0.48, -0.42, 0.42);
  forearmR.rotation.z = -0.85;
  forearmR.rotation.x = -0.55;
  armRGroup.add(forearmR);

  // Modern Hand / Palm with finger styling
  const handRGroup = new THREE.Group();
  handRGroup.position.set(0.66, -0.32, 0.58);
  handRGroup.rotation.z = -0.5;
  handRGroup.rotation.y = -0.4;
  armRGroup.add(handRGroup);

  const palmMesh = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.18, 0.06), darkMetalMat);
  handRGroup.add(palmMesh);

  // Smooth welcoming fingers
  for (let f = -1; f <= 1; f++) {
    const finger = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.02, 0.14, 16), whiteGlossMat);
    finger.position.set(f * 0.05, 0.12, 0);
    handRGroup.add(finger);
  }

  // Color Definitions
  const purpleCol = new THREE.Color(0xa855f7); // Listening: PURPLE
  const greenCol = new THREE.Color(0x22c55e);  // AI Talking: GREEN
  const cyanCol = new THREE.Color(0x38bdf8);   // Idle: Electric Cyan

  return {
    root: robotRoot,
    head: headPivot,
    torso: torsoGroup,
    armR: armRGroup,
    eyeL,
    eyeR,
    mouthBar,
    ledMat,
    visorRim,
    updateState: (state, audioVol, micVol) => {
      let targetColor = cyanCol;
      if (state === 'hearing') {
        targetColor = purpleCol; // PURPLE WHEN LISTENING
      } else if (state === 'speaking') {
        targetColor = greenCol;  // GREEN WHEN AI SPEAKING
      } else if (state === 'thinking') {
        targetColor = new THREE.Color(0xf59e0b);
      }

      ledMat.color.lerp(targetColor, 0.14);

      if (state === 'speaking') {
        const mouthScaleY = Math.max(1.0, 1.0 + audioVol * 9.5);
        const mouthScaleX = Math.max(1.0, 1.0 + audioVol * 1.8);
        mouthBar.scale.set(mouthScaleX, mouthScaleY, 1.0);
        mouthBar.visible = true;

        eyeL.scale.set(1.0, 1.0 + audioVol * 0.4, 1.0);
        eyeR.scale.set(1.0, 1.0 + audioVol * 0.4, 1.0);
      } else if (state === 'hearing') {
        mouthBar.scale.set(1.0, 1.0, 1.0);
        eyeL.scale.set(1.15, 1.15, 1.0);
        eyeR.scale.set(1.15, 1.15, 1.0);
      } else {
        mouthBar.scale.set(1.0, 1.0, 1.0);
        eyeL.scale.set(1.0, 1.0, 1.0);
        eyeR.scale.set(1.0, 1.0, 1.0);
      }
    },
  };
}

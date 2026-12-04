import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { Boundary } from '@/engines/track/boundary';
import { getAssets } from '@/core/assets';
import { stage } from '@/core/stage';
import { revealUniforms } from '@/engines/track/reveal';
import { withLogDepth } from '@/engines/shaders/logDepth';
import { buildChevrons, buildCornerMarkers, buildRacingLine, buildSectorGates, type TelemetryInput } from './maqGeoTelemetry';

/**
 * Telemetry layer of the Monza maquette (world 1:1, data only — no numbers, no text):
 *   - racing line (monza-line.json) as a fine emissive strip; light pulses flow along it at the model's real
 *     speed (phase = lap time t(s) of lap-nominal.json, so spacing and motion follow v(s));
 *   - sector gates at the sector starts (bar across the paved width, two posts, faint curtain; double bar at s = 0);
 *   - corner reference markers at every apex (ground ring, slim pin, light head);
 *   - direction chevrons on the straights, flashing in phase with the flow.
 * (Track-edge light lines belong to the look-dev materials, so the layer does not trace them again.)
 * Every strip keeps a minimum on-screen width (vertex shader), so it reads from 2.6 km without being wide below.
 * Adaptive visibility: faded in by camera height above the ground (invisible at car level, full above ~140 m),
 * faded out near the camera, clipped to the already-real part of the world while a reveal transition runs
 * (uRevealRadius), and the racing line / chevrons step back while a scene's TrackRibbon is shown
 * (stage.v.ribbonOpacity). 4 draw calls, additive, all animation on the GPU.
 */
const shared = { uTime: { value: 0 }, uPxWorld: { value: 0.001 }, uPeriod: { value: 0.7 } };

const VERT = /* glsl */ `
  uniform float uPxWorld;
  attribute vec3 aOff; attribute vec4 aGeo; attribute vec4 aDat; attribute vec2 aFx;
  varying vec4 vDat; varying vec2 vFx; varying vec2 vQ; varying float vMode; varying float vDist; varying vec2 vXZ;
  void main() {
    vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
    vec3 toCam = cameraPosition - wp;
    float D = length(toCam);
    float hw = max(aGeo.y, aGeo.z * D * uPxWorld);
    float mode = aGeo.w;
    if (mode < 0.5) {
      // flat strip on the ground, lifted a little more with distance (log-depth precision)
      wp += aOff * aGeo.x * hw; wp.y += 0.08 + D * 0.00006;
    } else if (mode < 1.5) {
      // vertical strip turned toward the camera around the Y axis
      vec2 h = toCam.xz; h = dot(h, h) < 1e-6 ? vec2(0.0, 1.0) : normalize(h);
      wp += vec3(h.y, 0.0, -h.x) * aGeo.x * hw;
    } else if (mode > 2.5) {
      vec3 cr = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vec3 cu = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      wp += (cr * aOff.x + cu * aOff.y) * hw;
    }
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
    vDat = aDat; vFx = aFx; vMode = mode; vDist = D; vXZ = wp.xz;
    vQ = mode > 2.5 ? aOff.xy : vec2(aGeo.x, 0.0);
  }`;

const FRAG = /* glsl */ `
  uniform float uTime; uniform float uPeriod; uniform float uVis; uniform vec3 uColor; uniform vec3 uHot;
  uniform vec3 uRevealCenter; uniform float uRevealRadius;
  varying vec4 vDat; varying vec2 vFx; varying vec2 vQ; varying float vMode; varying float vDist; varying vec2 vXZ;
  void main() {
    // during a reveal transition only the part already rebuilt as the real world keeps its telemetry
    if (uRevealRadius < 1e5 && distance(vXZ, uRevealCenter.xz) > uRevealRadius) discard;
    float across;
    if (vMode > 2.5) { float r2 = dot(vQ, vQ); if (r2 > 1.0) discard; across = exp(-r2 * 4.0); }
    else if (vMode > 1.5) across = 1.0;
    else across = 1.0 - smoothstep(0.3, 1.0, abs(vQ.x));
    // fade toward the far end (pins, posts: linear · curtains: quadratic)
    float fade = vFx.x > 0.99 ? pow(max(1.0 - vDat.y, 0.0), 2.0) : 1.0 - vFx.x * vDat.y;
    // flow: phase in lap time, a bright head with a short tail moving at v(s)
    float phi = fract((vDat.x - uTime) / uPeriod);
    float pulse = exp(-(1.0 - phi) * 11.0);
    float shimmer = vFx.y > 0.0 ? 0.62 + 0.38 * sin(vFx.y * 0.018 - uTime * 1.1) : 1.0;
    float nearF = smoothstep(30.0, 120.0, vDist);
    float k = vDat.w * pulse;
    float I = vDat.z * (1.0 + k) * across * fade * shimmer * nearF * uVis;
    if (I < 0.002) discard;
    gl_FragColor = vec4(mix(uColor, uHot, clamp(k * 0.6, 0.0, 1.0)) * I, 1.0);
  }`;

function telemetryMaterial(color: THREE.Color, hot: THREE.Color) {
  return withLogDepth(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, side: THREE.DoubleSide,
    uniforms: { ...shared, uRevealCenter: revealUniforms.uRevealCenter, uRevealRadius: revealUniforms.uRevealRadius, uVis: { value: 0 }, uColor: { value: color }, uHot: { value: hot } },
    vertexShader: VERT, fragmentShader: FRAG,
  }));
}

const SCARLET = new THREE.Color('#ff2a1a');
const smooth = (a: number, b: number, x: number) => { const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function MaquetteTelemetry({ boundary }: { boundary: Boundary }) {
  const { line, profile } = getAssets();

  const parts = useMemo(() => {
    const d = line.data;
    const lapTime = profile?.lapTime ?? d.length / 60;
    const input: TelemetryInput = { line: d, lapTime, timeAtS: (s) => (profile ? profile.timeAtS(s) : s / 60) };
    // flow period: an integer number of pulses per lap so the phase wraps seamlessly at s = 0
    shared.uPeriod.value = lapTime / Math.max(1, Math.round(lapTime / 0.7));

    const mk = (geo: THREE.BufferGeometry, color: THREE.Color, hot: THREE.Color, order: number) => {
      const m = new THREE.Mesh(geo, telemetryMaterial(color, hot)); m.renderOrder = order; m.frustumCulled = false; m.visible = false;
      return m;
    };
    const hot = new THREE.Color(1.0, 0.5, 0.38).multiplyScalar(3.4);
    const pulse = SCARLET.clone().multiplyScalar(5.5);
    return {
      // racing line: pale data trace (the track edges of the look-dev are already scarlet), scarlet flow pulses
      line: mk(buildRacingLine(input), new THREE.Color(1.0, 0.9, 0.86).multiplyScalar(1.05), pulse, 4),
      chevrons: mk(buildChevrons(input), new THREE.Color(1.0, 0.9, 0.86).multiplyScalar(0.8), pulse, 4),
      gates: mk(buildSectorGates(input), SCARLET.clone().multiplyScalar(3.0), hot, 4),
      corners: mk(buildCornerMarkers(input), new THREE.Color(1.0, 0.82, 0.76).multiplyScalar(1.5), hot, 4),
    };
  }, [line, profile]);

  useEffect(() => () => { for (const m of Object.values(parts)) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }, [parts]);

  useFrame((state) => {
    shared.uTime.value = state.clock.elapsedTime;
    const cam = state.camera as THREE.PerspectiveCamera;
    shared.uPxWorld.value = (2 * Math.tan(THREE.MathUtils.degToRad((cam.fov ?? 40) * 0.5))) / Math.max(1, state.size.height);
    // camera height above the ground under it (terrain field; the void around the plinth counts as ~track level)
    const ground = Math.max(boundary.heightAt(cam.position.x, cam.position.z), 185);
    const alt = smooth(18, 140, cam.position.y - ground);
    const ribbon = THREE.MathUtils.clamp(stage.v.ribbonOpacity ?? 0, 0, 1);
    const base = alt;
    const set = (m: THREE.Mesh, v: number) => { (m.material as THREE.ShaderMaterial).uniforms.uVis.value = v; m.visible = v > 0.002; };
    set(parts.line, base * (1 - 0.85 * ribbon));
    set(parts.chevrons, base * (1 - 0.9 * ribbon));
    set(parts.gates, base);
    set(parts.corners, base);
  });

  return (
    <group name="MaquetteTelemetry">
      <primitive object={parts.line} />
      <primitive object={parts.chevrons} />
      <primitive object={parts.gates} />
      <primitive object={parts.corners} />
    </group>
  );
}

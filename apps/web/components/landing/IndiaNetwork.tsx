'use client';
// S-13 hero: React Three Fiber scene (handoff §5 S-13, system.md §7, tokens.json → three). Loaded with next/dynamic
// (ssr:false) after first paint by components/landing/Hero.tsx, which owns the fallbacks and the pause logic.
//
// Scene graph: hemisphere fill (canvas) · key light with 1024² PCF-soft shadow · accent rim light · world group:
// shadow-only ground, extruded India (official boundary, public/geo/india.json) with a top-edge line, 10 instanced
// pillars / caps / rings, 16 lane tubes (5 bad), one InstancedMesh of 48 shipments. ~24 draw calls (budget ≤ 40).
// Timeline: land rise 1.1 s · lanes draw 0.5 s + 60 ms × i, 900 ms each · shipments from 1.4 s · ring pulse 2 s ·
// bad-lane pulse 2.4 s · fix beat from 2.2 s every 7 s (900 ms in, 3.7 s hold, 900 ms out) · camera drift ±6° / 24 s,
// pointer parallax ±3° (lerp 0.06), scroll tilt 34° → 48° over 600 px. Reduced motion: one static frame at t = 10 s.
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { three as T } from '@/lib/design-tokens';
import { CITY_LIST, easeStandard as ease, LANES, laneLabels, project, type BadLaneFact } from './network-data';

/** The callout label is written with innerHTML; its text comes from the public headline API, so escape it. */
const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export interface Palette { canvas: string; surface: string; border: string; borderStrong: string; ink: string; accent: string; bad: string }

/** HTML overlays the scene positions every frame. Passed as refs (named *Ref so React treats them as mutable). */
export interface OverlayRefs {
  calloutRef: React.RefObject<HTMLDivElement | null>;
  tipRef: React.RefObject<HTMLDivElement | null>;
  pointerRef: React.RefObject<{ x: number; y: number }>;
}

const S = T.scene;
const DEG = Math.PI / 180;
const TOP = S.extrudeDepth + 0.035;
const PER = S.shipmentsPerLane;

export default function IndiaNetwork({
  polygons, palette, reduced, running, shift, calloutRef, tipRef, pointerRef, facts, onReady, onError,
}: OverlayRefs & {
  polygons: number[][][][]; palette: Palette; reduced: boolean; running: boolean; shift: boolean; facts?: BadLaneFact[] | null;
  onReady?: () => void; onError?: () => void;
}) {
  return (
    <Canvas
      dpr={[1, T.budget.dprCap]}
      shadows="percentage"
      flat
      frameloop={reduced ? 'demand' : running ? 'always' : 'never'}
      gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}
      camera={{ fov: 30, near: 0.1, far: 100, up: [0, 0, 1], position: [0, -12, 10] }}
      onCreated={({ gl }) => {
        gl.setClearColor(0x000000, 0);
        gl.domElement.addEventListener('webglcontextlost', () => onError?.(), { once: true });
      }}
      aria-hidden="true"
    >
      <Network polygons={polygons} palette={palette} reduced={reduced} shift={shift} calloutRef={calloutRef} tipRef={tipRef} pointerRef={pointerRef} facts={facts} onReady={onReady} />
    </Canvas>
  );
}

function Network({ polygons, palette, reduced, shift, calloutRef, tipRef, pointerRef, facts, onReady }: OverlayRefs & {
  polygons: number[][][][]; palette: Palette; reduced: boolean; shift: boolean; facts?: BadLaneFact[] | null; onReady?: () => void;
}) {
  const { camera, size, invalidate } = useThree();
  const C = useMemo(() => ({
    canvas: new THREE.Color(palette.canvas), surface: new THREE.Color(palette.surface), border: new THREE.Color(palette.border),
    edge: new THREE.Color(palette.borderStrong), ink: new THREE.Color(palette.ink), accent: new THREE.Color(palette.accent), bad: new THREE.Color(palette.bad),
    white: new THREE.Color(0xffffff),
  }), [palette]);

  // ---------------- geometry (built once, disposed on unmount)
  const geo = useMemo(() => {
    const toV2 = (r: number[][]) => r.map(([lon, lat]) => new THREE.Vector2(...project(lon, lat)));
    const shapes = polygons.map((poly) => {
      const s = new THREE.Shape(toV2(poly[0]));
      s.holes = poly.slice(1).map((h) => new THREE.Path(toV2(h)));
      return s;
    });
    const land = new THREE.ExtrudeGeometry(shapes, { depth: S.extrudeDepth, bevelEnabled: true, bevelThickness: 0.035, bevelSize: S.bevel, bevelSegments: 4, curveSegments: 1 });
    const seg: number[] = [];
    for (const poly of polygons) for (const ring of poly) {
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = project(ring[i][0], ring[i][1]);
        const [bx, by] = project(ring[(i + 1) % ring.length][0], ring[(i + 1) % ring.length][1]);
        seg.push(ax, ay, S.extrudeDepth + 0.036, bx, by, S.extrudeDepth + 0.036);
      }
    }
    const edge = new THREE.BufferGeometry();
    edge.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
    const caps = new Map<string, THREE.Vector3>();
    for (const c of CITY_LIST) {
      const [x, y] = project(c.lon, c.lat);
      caps.set(c.id, new THREE.Vector3(x, y, TOP + S.pillarHeight + 0.02));
    }
    const lanes = LANES.map((l, i) => {
      const A = caps.get(l.from)!;
      const B = caps.get(l.to)!;
      const mid = A.clone().add(B).multiplyScalar(0.5);
      mid.z += 0.35 + A.distanceTo(B) * 0.22;
      const curve = new THREE.QuadraticBezierCurve3(A, mid, B);
      const g = new THREE.TubeGeometry(curve, 64, l.bad ? 0.017 : 0.011, 8, false);
      return { ...l, i, curve, g, total: g.index!.count, delay: i * (S.entrance.laneStaggerMs / 1000) };
    });
    return {
      land, edge, caps, lanes,
      pillar: new THREE.CylinderGeometry(0.028, 0.028, S.pillarHeight, 16),
      cap: new THREE.SphereGeometry(0.06, 24, 16),
      ring: new THREE.RingGeometry(0.07, 0.085, 40),
      ship: new THREE.SphereGeometry(0.032, 12, 8),
      ground: new THREE.PlaneGeometry(40, 40),
    };
  }, [polygons]);
  useEffect(() => () => {
    [geo.land, geo.edge, geo.pillar, geo.cap, geo.ring, geo.ship, geo.ground, ...geo.lanes.map((l) => l.g)].forEach((g) => g.dispose());
  }, [geo]);

  const landG = useRef<THREE.Group>(null);
  const pillars = useRef<THREE.InstancedMesh>(null);
  const caps = useRef<THREE.InstancedMesh>(null);
  const rings = useRef<THREE.InstancedMesh>(null);
  const ships = useRef<THREE.InstancedMesh>(null);
  const laneMats = useRef<(THREE.MeshBasicMaterial | null)[]>([]);
  const rig = useRef({ px: 0, py: 0 });
  const ready = useRef(false);
  // Per-lane "re-routed" amount (0 → 1) during the fix beat; frame state lives in a ref, not in memoised geometry.
  const fixedRef = useRef<number[]>([]);
  const tmp = useMemo(() => new THREE.Object3D(), []);
  const col = useMemo(() => new THREE.Color(), []);
  const v3 = useMemo(() => new THREE.Vector3(), []);

  // Static instance placement: pillars and caps.
  useEffect(() => {
    CITY_LIST.forEach((c, i) => {
      const p = geo.caps.get(c.id)!;
      tmp.position.set(p.x, p.y, TOP + S.pillarHeight / 2);
      tmp.rotation.set(Math.PI / 2, 0, 0);
      tmp.scale.setScalar(1);
      tmp.updateMatrix();
      pillars.current?.setMatrixAt(i, tmp.matrix);
      tmp.position.copy(p);
      tmp.rotation.set(0, 0, 0);
      tmp.updateMatrix();
      caps.current?.setMatrixAt(i, tmp.matrix);
    });
    if (pillars.current) pillars.current.instanceMatrix.needsUpdate = true;
    if (caps.current) caps.current.instanceMatrix.needsUpdate = true;
    invalidate();
  }, [geo, tmp, invalidate]);

  // Fix beat: one bad lane at a time re-routes (ease 900 ms, hold 3.7 s, ease back 900 ms) every 7 s from 2.2 s.
  const badLanes = useMemo(() => geo.lanes.filter((l) => l.bad), [geo]);
  const labels = useMemo(() => new Map(badLanes.map((l) => [l.i, laneLabels(l, facts)])), [badLanes, facts]);
  const tr = S.fixBeat.transitionMs / 1000;
  const hold = S.fixBeat.holdMs / 1000;
  const fixState = (t: number) => {
    const start = 2.2;
    if (t < start) return null;
    const k = Math.floor((t - start) / S.fixBeat.everyS);
    const local = t - start - k * S.fixBeat.everyS;
    const lane = badLanes[k % badLanes.length];
    const f = local < tr ? ease(local / tr) : local < tr + hold ? 1 : local < 2 * tr + hold ? 1 - ease((local - tr - hold) / tr) : 0;
    return { lane, f, local };
  };

  const screen = (p: THREE.Vector3): [number, number] => {
    v3.copy(p).project(camera);
    return [((v3.x + 1) / 2) * size.width, ((1 - v3.y) / 2) * size.height];
  };

  useFrame((state) => {
    const t = reduced ? 10 : state.clock.elapsedTime;
    const scroll = Math.min(Math.max((typeof window === 'undefined' ? 0 : window.scrollY) / 600, 0), 1);
    // camera: drift, parallax (lerp 0.06), scroll tilt; map shifted right on wide viewports
    const ptr = pointerRef.current ?? { x: 0, y: 0 };
    rig.current.px += (ptr.x * T.scene.parallaxDeg * DEG - rig.current.px) * 0.06;
    rig.current.py += (ptr.y * T.scene.parallaxDeg * 0.6 * DEG - rig.current.py) * 0.06;
    const aspect = size.width / Math.max(1, size.height);
    const mapShift = shift && aspect > 1.4 ? Math.min(4.2, (aspect - 1) * 3.4) : 0;
    const az = -Math.PI / 2 + (reduced ? 0 : S.driftDeg * DEG * Math.sin((t * 2 * Math.PI) / S.driftPeriodS)) + (reduced ? 0 : rig.current.px);
    const el = (S.tiltDeg + scroll * S.scrollTiltDeg) * DEG + (reduced ? 0 : rig.current.py);
    const r = aspect > 1.4 ? 16.5 : 17.5;
    const tx = -mapShift;
    camera.position.set(tx + r * Math.cos(el) * Math.cos(az), -0.2 + r * Math.cos(el) * Math.sin(az), 0.3 + r * Math.sin(el));
    camera.lookAt(tx, -0.2, 0.3);

    // entrance
    const rise = ease(Math.min(t / (S.entrance.landMs / 1000), 1));
    if (landG.current) landG.current.scale.z = 0.02 + 0.98 * rise;
    for (const l of geo.lanes) {
      const p = ease(Math.min(Math.max((t - 0.5 - l.delay) / (S.entrance.laneDrawMs / 1000), 0), 1));
      l.g.setDrawRange(0, Math.floor((l.total * p) / 6) * 6);
    }
    // ground rings: 2 s expanding pulse, fading toward the canvas colour
    if (rings.current) {
      CITY_LIST.forEach((c, i) => {
        const ph = reduced ? 0.3 : (t * 0.5 + i * 0.13) % 1;
        const p = geo.caps.get(c.id)!;
        tmp.position.set(p.x, p.y, TOP + 0.003);
        tmp.rotation.set(0, 0, 0);
        tmp.scale.set(1 + 0.35 * ph, 1 + 0.35 * ph, 1);
        tmp.updateMatrix();
        rings.current!.setMatrixAt(i, tmp.matrix);
        rings.current!.setColorAt(i, col.copy(C.accent).lerp(C.canvas, ph));
      });
      rings.current.instanceMatrix.needsUpdate = true;
      if (rings.current.instanceColor) rings.current.instanceColor.needsUpdate = true;
    }
    const fx = reduced ? null : fixState(t);
    const fixed = fixedRef.current;
    geo.lanes.forEach((l) => (fixed[l.i] = fx && fx.lane === l ? fx.f : 0));
    // lanes + shipments
    const appear = Math.min(Math.max((t - S.entrance.shipmentsAtMs / 1000) / 0.6, 0), 1);
    geo.lanes.forEach((l, i) => {
      const m = laneMats.current[i];
      if (m && l.bad) {
        const pulse = reduced ? 1 : S.pulseOpacity[0] + (S.pulseOpacity[1] - S.pulseOpacity[0]) * (0.5 + 0.5 * Math.sin((t * 2 * Math.PI) / S.pulsePeriodS + i));
        m.color.copy(C.bad).lerp(C.accent, fixed[i]);
        m.opacity = 0.95 * pulse * (1 - fixed[i]) + 0.75 * fixed[i];
      }
      for (let k = 0; k < PER; k++) {
        const speed = l.bad ? 0.05 + 0.1 * fixed[i] : 0.16;
        let u = (k / PER + i * 0.137 + t * speed) % 1;
        if (l.bad && fixed[i] < 0.5 && u > 0.42 && u < 0.62) u = 0.42 + (u - 0.42) * 0.25; // bad lanes bunch mid-route
        tmp.position.copy(l.curve.getPoint(u));
        tmp.rotation.set(0, 0, 0);
        tmp.scale.setScalar(appear * (0.6 + 0.4 * Math.sin(Math.PI * u)));
        tmp.updateMatrix();
        ships.current?.setMatrixAt(i * PER + k, tmp.matrix);
        ships.current?.setColorAt(i * PER + k, col.copy(l.bad ? C.bad : C.accent).lerp(C.accent, l.bad ? fixed[i] : 0).lerp(C.white, 0.25));
      }
    });
    if (ships.current) {
      ships.current.instanceMatrix.needsUpdate = true;
      if (ships.current.instanceColor) ships.current.instanceColor.needsUpdate = true;
    }

    // HTML callout over the lane being fixed (static: the first bad lane, in its bad state)
    const lane = fx ? fx.lane : badLanes[0];
    const el2 = calloutRef.current;
    if (el2 && lane) {
      const [x, y] = screen(lane.curve.getPoint(0.5));
      el2.style.left = `${x}px`;
      el2.style.top = `${y}px`;
      el2.dataset.on = fx ? (fx.local > 0.2 && fx.local < 2 * tr + hold - 0.1 ? '1' : '0') : t > 1.6 ? '1' : '0';
      const text = labels.get(lane.i)!;
      const rerouted = fx ? fx.f > 0.5 : false;
      const html = rerouted
        ? `<span class="risk risk-low risk-xs">Re-routed</span> <span class="mono">${esc(text.fix ?? `${lane.carrier} → ${lane.region} · safer carrier`)}</span>`
        : `<span class="risk risk-high risk-xs">Bad lane</span> <span class="mono">${esc(text.bad)}</span>`;
      if (el2.dataset.h !== html) {
        el2.innerHTML = html;
        el2.dataset.h = html;
      }
    }
    if (!ready.current) {
      ready.current = true;
      requestAnimationFrame(() => onReady?.());
    }
  });

  // Hover labels: raycast on the instanced pillars and caps (instanceId → city).
  const hover = (e: { instanceId?: number; stopPropagation: () => void }) => {
    e.stopPropagation();
    const c = e.instanceId !== undefined ? CITY_LIST[e.instanceId] : null;
    const tip = tipRef.current;
    if (!tip || !c) return;
    const [x, y] = screen(geo.caps.get(c.id)!);
    tip.style.display = 'block';
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.textContent = `${c.id} ${c.city} · ${c.region}`;
    document.body.style.cursor = 'pointer';
  };
  const leave = () => {
    if (tipRef.current) tipRef.current.style.display = 'none';
    document.body.style.cursor = '';
  };

  return (
    <>
      <hemisphereLight args={[0xffffff, C.canvas, 1.6]} />
      <directionalLight position={[-5, -7, 12]} intensity={1.6} castShadow shadow-mapSize={[T.budget.shadowMap, T.budget.shadowMap]}
        shadow-camera-left={-8} shadow-camera-right={8} shadow-camera-top={8} shadow-camera-bottom={-8} shadow-bias={-0.0005} shadow-radius={6} />
      <directionalLight position={[4, 9, 2.5]} intensity={1.1} color={C.accent} />
      <group>
        <mesh geometry={geo.ground} receiveShadow>
          <shadowMaterial opacity={T.shadowOpacity} />
        </mesh>
        <group ref={landG}>
          <mesh geometry={geo.land} castShadow receiveShadow>
            <meshStandardMaterial attach="material-0" color={C.surface} roughness={0.82} metalness={0} />
            <meshStandardMaterial attach="material-1" color={C.border} roughness={0.9} metalness={0} />
          </mesh>
          <lineSegments geometry={geo.edge}>
            <lineBasicMaterial color={C.edge} transparent opacity={0.9} />
          </lineSegments>
        </group>
        <instancedMesh ref={pillars} args={[geo.pillar, undefined, CITY_LIST.length]} castShadow onPointerMove={hover} onPointerOut={leave}>
          <meshStandardMaterial color={C.ink} roughness={0.5} />
        </instancedMesh>
        <instancedMesh ref={caps} args={[geo.cap, undefined, CITY_LIST.length]} onPointerMove={hover} onPointerOut={leave}>
          <meshBasicMaterial color={C.accent} />
        </instancedMesh>
        <instancedMesh ref={rings} args={[geo.ring, undefined, CITY_LIST.length]} raycast={() => null}>
          <meshBasicMaterial transparent opacity={0.55} depthWrite={false} />
        </instancedMesh>
        {geo.lanes.map((l, i) => (
          <mesh key={`${l.from}-${l.to}`} geometry={l.g} raycast={() => null}>
            <meshBasicMaterial ref={(m) => { laneMats.current[i] = m; }} color={l.bad ? C.bad : C.accent} transparent opacity={l.bad ? 0.95 : 0.55} />
          </mesh>
        ))}
        <instancedMesh ref={ships} args={[geo.ship, undefined, geo.lanes.length * PER]} raycast={() => null}>
          <meshBasicMaterial />
        </instancedMesh>
      </group>
    </>
  );
}

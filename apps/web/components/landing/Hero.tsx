'use client';
// S-13 hero band: HTML headline over the 3D scene (handoff §5 S-13). This wrapper picks the mode and owns the lifecycle:
// - 3D: IndiaNetwork via next/dynamic (ssr:false), mounted after hydration so three never sits on the LCP path.
// - Still image (public/hero/india-network-{light,dark}.avif): no WebGL, viewport < 640 px, or any scene error.
// - prefers-reduced-motion: the scene renders one static frame (frameloop "demand").
// - rAF pauses when the band is off-screen (IntersectionObserver) or the tab is hidden; ResizeObserver is R3F's.
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { Component, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useTheme } from '@/lib/theme';
import type { Palette } from './IndiaNetwork';
import { NETWORK_LABEL, type BadLaneFact } from './network-data';

const IndiaNetwork = dynamic(() => import('./IndiaNetwork'), { ssr: false, loading: () => null });

// ---------------- environment probes (client-only snapshots; the server snapshot is "unknown")
function useMedia(query: string): boolean | null {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    () => window.matchMedia(query).matches,
    () => null,
  );
}
let glCache: boolean | null = null;
function hasWebGL(): boolean {
  if (glCache === null) {
    try {
      const c = document.createElement('canvas');
      glCache = !!(c.getContext('webgl2') || c.getContext('webgl'));
    } catch {
      glCache = false;
    }
  }
  return glCache;
}
const noop = () => () => {};
const useWebGL = () => useSyncExternalStore(noop, hasWebGL, () => null);

function readPalette(): Palette {
  const s = getComputedStyle(document.documentElement);
  const v = (n: string) => s.getPropertyValue(n).trim();
  return { canvas: v('--canvas'), surface: v('--surface'), border: v('--border'), borderStrong: v('--border-strong'), ink: v('--ink'), accent: v('--accent'), bad: v('--risk-high-solid') };
}

class SceneBoundary extends Component<{ onError: () => void; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export function HeroStill({ theme }: { theme: 'light' | 'dark' }) {
  return (
    <Image src={`/hero/india-network-${theme}.avif`} alt="" fill sizes="100vw" unoptimized loading="eager" fetchPriority="high" style={{ objectFit: 'cover', objectPosition: '70% 50%' }} />
  );
}

export function HeroStage({ children, facts }: { children: React.ReactNode; facts?: BadLaneFact[] | null }) {
  const theme = useTheme();
  const reduced = useMedia('(prefers-reduced-motion: reduce)');
  const small = useMedia('(max-width: 639px)');
  const wide = useMedia('(min-width: 1024px)');
  const gl = useWebGL();
  const [failed, setFailed] = useState(false);
  const [polygons, setPolygons] = useState<number[][][][] | null>(null);
  const [running, setRunning] = useState(true);
  const stage = useRef<HTMLDivElement>(null);
  const callout = useRef<HTMLDivElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const pointer = useRef({ x: 0, y: 0 });

  const known = reduced !== null && small !== null && gl !== null;
  const mode: 'pending' | '3d' | 'still' = !known ? 'pending' : failed || !gl || small ? 'still' : '3d';
  // Read the token colours for the scene; re-read when the theme flips (tokens.json → three.colors).
  const palette = useMemo(() => (mode === '3d' ? readPalette() : null), [mode, theme]); // eslint-disable-line react-hooks/exhaustive-deps

  // The official-boundary outline, baked by scripts/build-india-outline.mjs (public/geo/india.json).
  useEffect(() => {
    if (mode !== '3d' || polygons) return;
    let live = true;
    fetch('/geo/india.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`india.json ${r.status}`))))
      .then((g: { geometry: { type: string; coordinates: number[][][][] | number[][][] } }) => {
        if (!live) return;
        setPolygons(g.geometry.type === 'Polygon' ? [g.geometry.coordinates as number[][][]] : (g.geometry.coordinates as number[][][][]));
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [mode, polygons]);

  // Pause when off-screen or hidden.
  useEffect(() => {
    if (mode !== '3d' || !stage.current) return;
    let visible = true;
    const update = () => setRunning(visible && !document.hidden);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      update();
    });
    io.observe(stage.current);
    document.addEventListener('visibilitychange', update);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [mode]);

  return (
    <section className="hero-band" aria-labelledby="hero-h1">
      <div
        className="stage"
        ref={stage}
        role="img"
        aria-label={NETWORK_LABEL}
        data-mode={mode}
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          pointer.current = { x: ((e.clientX - r.left) / r.width) * 2 - 1, y: -(((e.clientY - r.top) / r.height) * 2 - 1) };
        }}
        onPointerLeave={() => {
          pointer.current = { x: 0, y: 0 };
          if (tip.current) tip.current.style.display = 'none';
        }}
      >
        {mode === 'still' ? <HeroStill theme={theme} /> : null}
        {mode === '3d' && polygons && palette ? (
          <SceneBoundary onError={() => setFailed(true)}>
            <IndiaNetwork
              polygons={polygons}
              palette={palette}
              reduced={!!reduced}
              running={running}
              shift={!!wide}
              calloutRef={callout}
              tipRef={tip}
              pointerRef={pointer}
              facts={facts}
              onError={() => setFailed(true)}
              onReady={() => {
                (window as unknown as { __heroReady?: boolean }).__heroReady = true;
              }}
            />
          </SceneBoundary>
        ) : null}
        {mode === '3d' ? (
          <>
            <div className="callout" ref={callout} aria-hidden="true" />
            <div className="tip" ref={tip} aria-hidden="true" />
          </>
        ) : null}
      </div>
      {children}
    </section>
  );
}

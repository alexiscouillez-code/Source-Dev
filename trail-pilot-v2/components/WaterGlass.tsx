"use client";

/**
 * WaterGlass — panneau de verre épais dont la surface se comporte comme de l'eau.
 *
 * - Fond : jardin zen généré (sable ratissé, pierres noires) ou image de ton choix (`background`).
 * - Verre : flou d'arrière-plan, teinte, réfraction, bords biseautés, reflets et liseré lumineux, ombre portée.
 * - Eau : simulation d'ondes (équation des ondes sur une grille) ; la souris ou le doigt laisse un sillage,
 *   un appui lâche une goutte, et des gouttes tombent d'elles-mêmes si `ambient`.
 * - Rendu : WebGL (1 ou 2) en une passe ; simulation en JavaScript sur une petite grille (quelques dizaines
 *   de milliers de cases), normales envoyées comme texture. 60 images/s sur téléphone, pause hors écran,
 *   onglet caché ou eau calme. Sans WebGL, sur rendu logiciel ou si « réduire les animations » : verre fixe en CSS.
 * - Son (facultatif, coupé par défaut) : gouttes synthétisées en Web Audio, rien à télécharger.
 *
 * Exemple :
 *   <WaterGlass tint="#d6e6ff" opacity={0.1} intensity={1} audio={false} audioToggle background="zen">
 *     <h2>Titre</h2><p>Texte dans le verre</p>
 *   </WaterGlass>
 */
import { useCallback, useEffect, useRef, useState } from "react";
import "./water-glass.css";

export interface WaterGlassProps {
  children?: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  /** Classe du panneau de verre (taille, marges) */
  panelClassName?: string;
  /** « zen » (par défaut) pour le jardin zen généré, ou l'URL d'une image (servie avec CORS si autre domaine) */
  background?: "zen" | (string & {});
  /** Couleur du verre (CSS) */
  tint?: string;
  /** Opacité de la teinte, de 0 (verre clair) à 1 (verre coloré) */
  opacity?: number;
  /** Flou de l'arrière-plan à travers le verre, en px */
  blur?: number;
  /** Force des ondulations (0 : aucune, 1 : normale, 2 : forte) */
  intensity?: number;
  /** Amortissement des ondes (0,95 : s'éteignent vite ; 0,995 : longtemps) */
  damping?: number;
  /** Son des gouttes (coupé par défaut) */
  audio?: boolean;
  /** Affiche un bouton pour couper ou remettre le son */
  audioToggle?: boolean;
  /** Gouttes qui tombent d'elles-mêmes de temps en temps */
  ambient?: boolean;
  /** Rayon des coins du panneau, en px */
  radius?: number;
  /** Largeur du biseau, en px */
  bevel?: number;
  /** Libellé du panneau pour les lecteurs d'écran */
  label?: string;
}

// ---------------------------------------------------------------------------------------------------------
// Fond : jardin zen (sable ratissé autour de pierres noires), dessiné une fois en Canvas 2D
// ---------------------------------------------------------------------------------------------------------
function mulberry(seed: number) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function drawZen(c: HTMLCanvasElement, w: number, h: number, scale: number) {
  c.width = w; c.height = h;
  const g = c.getContext("2d")!;
  const rnd = mulberry(7);
  // Sable sombre, légèrement plus clair au centre
  const base = g.createRadialGradient(w * 0.45, h * 0.4, 0, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
  base.addColorStop(0, "#23252a"); base.addColorStop(0.6, "#16181b"); base.addColorStop(1, "#0b0c0e");
  g.fillStyle = base; g.fillRect(0, 0, w, h);
  const s = Math.min(w, h);
  const stones = [
    { x: w * 0.16, y: h * 0.32, rx: s * 0.13, ry: s * 0.095, rot: -0.25 },
    { x: w * 0.82, y: h * 0.7, rx: s * 0.1, ry: s * 0.075, rot: 0.35 },
    { x: w * 0.71, y: h * 0.23, rx: s * 0.055, ry: s * 0.044, rot: 0.1 },
    { x: w * 0.36, y: h * 0.84, rx: s * 0.06, ry: s * 0.045, rot: -0.5 },
  ];
  const gap = Math.max(7, 9 * scale);
  const rings = 7;
  const reach = (st: (typeof stones)[number]) => Math.max(st.rx, st.ry) * 1.12 + rings * gap;
  // Sillons : une ombre en creux et une crête claire, décalées d'un pixel
  const groove = (draw: () => void) => {
    g.lineWidth = Math.max(1.2, 1.6 * scale);
    g.save(); g.translate(0, 0.9 * scale); g.strokeStyle = "rgba(0,0,0,.42)"; draw(); g.restore();
    g.save(); g.translate(0, -0.9 * scale); g.strokeStyle = "rgba(255,255,255,.055)"; draw(); g.restore();
  };
  // Lignes parallèles, légèrement ondulées, interrompues autour des pierres
  groove(() => {
    for (let y = gap / 2; y < h + gap; y += gap) {
      g.beginPath();
      let pen = false;
      for (let x = -4; x <= w + 4; x += 4) {
        const yy = y + Math.sin(x * 0.006 + y * 0.01) * 2.2 * scale;
        const inside = stones.some((st) => Math.hypot(x - st.x, yy - st.y) < reach(st));
        if (inside) { pen = false; continue; }
        if (!pen) { g.moveTo(x, yy); pen = true; } else g.lineTo(x, yy);
      }
      g.stroke();
    }
  });
  // Cercles concentriques autour de chaque pierre
  groove(() => {
    for (const st of stones) for (let i = 1; i <= rings; i++) {
      g.beginPath();
      g.ellipse(st.x, st.y, st.rx * 1.12 + i * gap, st.ry * 1.12 + i * gap, st.rot, 0, Math.PI * 2);
      g.stroke();
    }
  });
  // Pierres : noires, polies, ombre portée douce et reflet en haut à gauche
  for (const st of stones) {
    g.save(); g.translate(st.x, st.y); g.rotate(st.rot);
    g.fillStyle = "rgba(0,0,0,.55)"; g.filter = "none";
    g.beginPath(); g.ellipse(st.rx * 0.08, st.ry * 0.22, st.rx * 1.04, st.ry * 1.02, 0, 0, Math.PI * 2); g.fill();
    const sg = g.createRadialGradient(-st.rx * 0.35, -st.ry * 0.45, st.rx * 0.05, 0, 0, st.rx * 1.05);
    sg.addColorStop(0, "#5b5f66"); sg.addColorStop(0.18, "#2a2d32"); sg.addColorStop(0.7, "#121316"); sg.addColorStop(1, "#060607");
    g.fillStyle = sg; g.beginPath(); g.ellipse(0, 0, st.rx, st.ry, 0, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  // Grain du sable
  const img = g.getImageData(0, 0, w, h), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const n = (rnd() - 0.5) * 14; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(img, 0, 0);
  // Vignette
  const v = g.createRadialGradient(w / 2, h / 2, s * 0.3, w / 2, h / 2, Math.hypot(w, h) * 0.6);
  v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, "rgba(0,0,0,.6)");
  g.fillStyle = v; g.fillRect(0, 0, w, h);
}

function drawCover(c: HTMLCanvasElement, img: HTMLImageElement, w: number, h: number) {
  c.width = w; c.height = h;
  const g = c.getContext("2d")!;
  const k = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const iw = img.naturalWidth * k, ih = img.naturalHeight * k;
  g.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
  const v = g.createLinearGradient(0, 0, 0, h);
  v.addColorStop(0, "rgba(0,0,0,.25)"); v.addColorStop(1, "rgba(0,0,0,.45)");
  g.fillStyle = v; g.fillRect(0, 0, w, h);
}

/** Version floue (petite) du fond : ce que l'on voit à travers le verre. */
function blurred(src: HTMLCanvasElement, blurPx: number) {
  const k = 6;
  const c = document.createElement("canvas");
  c.width = Math.max(8, Math.round(src.width / k)); c.height = Math.max(8, Math.round(src.height / k));
  const g = c.getContext("2d")!;
  g.imageSmoothingQuality = "high";
  if ("filter" in g) { g.filter = `blur(${Math.max(1, blurPx / k)}px)`; }
  g.drawImage(src, 0, 0, c.width, c.height);
  // Un second passage adoucit encore (et sert de flou là où le filtre n'existe pas)
  const c2 = document.createElement("canvas");
  c2.width = Math.max(4, c.width >> 1); c2.height = Math.max(4, c.height >> 1);
  const g2 = c2.getContext("2d")!; g2.imageSmoothingQuality = "high"; g2.drawImage(c, 0, 0, c2.width, c2.height);
  g.filter = "none"; g.clearRect(0, 0, c.width, c.height); g.drawImage(c2, 0, 0, c.width, c.height);
  return c;
}

// ---------------------------------------------------------------------------------------------------------
// Son : goutte d'eau synthétisée (sinus dont la fréquence monte vite, comme une bulle qui se referme)
// ---------------------------------------------------------------------------------------------------------
class DropSound {
  ctx: AudioContext; out: GainNode; last = 0;
  constructor() {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    this.out = this.ctx.createGain(); this.out.gain.value = 0.5;
    // Petit écho feutré : la goutte sonne dans un bassin
    const delay = this.ctx.createDelay(1); delay.delayTime.value = 0.11;
    const fb = this.ctx.createGain(); fb.gain.value = 0.28;
    const lp = this.ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 2400;
    this.out.connect(lp); lp.connect(this.ctx.destination);
    lp.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(this.ctx.destination);
  }
  drop(strength = 1) {
    const now = this.ctx.currentTime;
    if (now - this.last < 0.07) return;
    this.last = now;
    const o = this.ctx.createOscillator(), g = this.ctx.createGain();
    const f0 = 380 + Math.random() * 420, f1 = f0 * (2.4 + Math.random() * 1.2);
    o.type = "sine";
    o.frequency.setValueAtTime(f0, now); o.frequency.exponentialRampToValueAtTime(f1, now + 0.06 + Math.random() * 0.04);
    const v = Math.min(0.22, 0.05 + strength * 0.08);
    g.gain.setValueAtTime(0.0001, now); g.gain.exponentialRampToValueAtTime(v, now + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    o.connect(g); g.connect(this.out); o.start(now); o.stop(now + 0.2);
  }
  close() { this.ctx.close().catch(() => {}); }
}

// ---------------------------------------------------------------------------------------------------------
// Rendu WebGL
// ---------------------------------------------------------------------------------------------------------
const VERT = `attribute vec2 p; varying vec2 vUv; void main(){ vUv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const FRAG = `precision highp float;
varying vec2 vUv;
uniform sampler2D uBg, uBlur, uNrm;
uniform vec2 uRes; uniform vec4 uRect; uniform vec2 uLight;
uniform float uRadius, uBevel, uRefr, uOpacity, uDpr, uTime;
uniform vec3 uTint;
float sdr(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main(){
  vec2 px = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  vec2 c = uRect.xy + uRect.zw * 0.5, hb = uRect.zw * 0.5;
  float d = sdr(px - c, hb, uRadius);
  // Dehors : le fond net, assombri par l'ombre portée du panneau
  vec3 bg = texture2D(uBg, px / uRes).rgb;
  float sd = sdr(px - c - vec2(0.0, 18.0 * uDpr), hb, uRadius);
  float shadow = 1.0 - smoothstep(-10.0 * uDpr, 46.0 * uDpr, sd);
  vec3 outside = bg * (1.0 - 0.5 * shadow);
  if (d > 1.5 * uDpr) { gl_FragColor = vec4(outside, 1.0); return; }
  // Dedans : normale de l'eau + biseau des bords
  vec2 luv = clamp((px - uRect.xy) / uRect.zw, 0.0, 1.0);
  vec2 wn = (texture2D(uNrm, luv).xy - 0.5) * 2.0;
  vec2 e = vec2(1.0, 0.0);
  vec2 g = vec2(sdr(px + e.xy - c, hb, uRadius) - sdr(px - e.xy - c, hb, uRadius), sdr(px + e.yx - c, hb, uRadius) - sdr(px - e.yx - c, hb, uRadius));
  g = g / max(length(g), 1e-4);
  float t = clamp(-d / (uBevel * uDpr), 0.0, 1.0);
  float bev = pow(1.0 - t, 2.2);
  vec2 en = g * bev;
  vec3 N = normalize(vec3(wn * 0.85 + en * 1.25, 1.0));
  // Réfraction : les ondes et le biseau déplacent l'image vue à travers le verre (avec une légère dispersion)
  vec2 off = (wn * uRefr + en * uRefr * 1.8) * uDpr;
  vec3 seen = vec3(
    texture2D(uBlur, (px - off * 1.06) / uRes).r,
    texture2D(uBlur, (px - off) / uRes).g,
    texture2D(uBlur, (px - off * 0.94) / uRes).b);
  vec3 glass = mix(seen * 1.06 + 0.018, uTint, uOpacity);
  // Lumière en haut à gauche : reflet net, reflet large, liseré du bord, frange sur le biseau
  vec3 L = normalize(vec3(-0.5, -0.65, 0.75));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float nh = max(dot(N, H), 0.0);
  float spec = pow(nh, 160.0) * 0.7 + pow(nh, 30.0) * 0.06;
  // Ombre et lumière des vagues : les flancs tournés vers la lumière s'éclairent, les autres s'assombrissent
  float shade = 1.0 + (dot(N, L) - L.z) * 0.85;
  float fres = pow(1.0 - N.z, 1.6) * 0.22;
  float topness = clamp(dot(-g, normalize(vec2(-0.55, -0.85))) * 0.5 + 0.5, 0.0, 1.0);
  float rim = (1.0 - smoothstep(0.0, 1.6 * uDpr, abs(d + 1.2 * uDpr))) * (0.12 + 0.45 * topness);
  float sheen = exp(-dot(px - uLight, px - uLight) / (2.0 * pow(180.0 * uDpr, 2.0))) * 0.05;
  vec3 col = glass * shade + spec + fres + rim + sheen;
  // Ombre intérieure au bas du biseau, grain très fin
  col *= 1.0 - bev * 0.16 * clamp(g.y, 0.0, 1.0);
  col += (hash(px + fract(uTime) * 97.0) - 0.5) * 0.014;
  float aa = clamp(0.5 - d / (1.2 * uDpr), 0.0, 1.0);
  gl_FragColor = vec4(mix(outside, col, aa), 1.0);
}`;

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
  return s;
}

/** Rendu logiciel (SwiftShader, llvmpipe…) : trop lent pour une animation plein cadre. Forçable pour les tests
 *  avec localStorage « trail-pilot-gl » = « on ». */
function softwareGL(gl: WebGLRenderingContext) {
  try { if (localStorage.getItem("trail-pilot-gl") === "on") return false; } catch { /* stockage indisponible */ }
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const r = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : "";
  return /swiftshader|llvmpipe|software|basic render/i.test(r);
}

// ---------------------------------------------------------------------------------------------------------
// Composant
// ---------------------------------------------------------------------------------------------------------
export default function WaterGlass({
  children, className = "", style, panelClassName = "", background = "zen", tint = "#d8e6ff", opacity = 0.1, blur = 18,
  intensity = 1, damping = 0.986, audio = false, audioToggle = false, ambient = true, radius = 28, bevel = 22, label,
}: WaterGlassProps) {
  const root = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), panel = useRef<HTMLDivElement>(null);
  const [live, setLive] = useState(false);
  const [sound, setSound] = useState(audio);
  const soundRef = useRef(sound); soundRef.current = sound;
  const audioRef = useRef<DropSound | null>(null);
  const props = useRef({ tint, opacity, blur, intensity, damping, ambient, radius, bevel });
  props.current = { tint, opacity, blur, intensity, damping, ambient, radius, bevel };
  useEffect(() => setSound(audio), [audio]);

  const playDrop = useCallback((strength: number) => {
    if (!soundRef.current) return;
    try { audioRef.current ??= new DropSound(); if (audioRef.current.ctx.state === "suspended") audioRef.current.ctx.resume(); audioRef.current.drop(strength); } catch { /* audio indisponible */ }
  }, []);
  useEffect(() => () => audioRef.current?.close(), []);

  useEffect(() => {
    const el = root.current, cv = canvas.current, pn = panel.current;
    if (!el || !cv || !pn) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let gl: WebGLRenderingContext | null = null;
    try { gl = (cv.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" }) ?? cv.getContext("webgl", { antialias: false, alpha: false })) as WebGLRenderingContext | null; } catch { gl = null; }
    if (!gl || softwareGL(gl)) return;

    // --- Programme et quad plein cadre
    let prog: WebGLProgram;
    try {
      prog = gl.createProgram()!;
      gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VERT)); gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FRAG));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? "link");
    } catch (e) { console.warn("WaterGlass : WebGL indisponible", e); return; }
    gl.useProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const U = (n: string) => gl!.getUniformLocation(prog, n);
    const u = { bg: U("uBg"), blur: U("uBlur"), nrm: U("uNrm"), res: U("uRes"), rect: U("uRect"), light: U("uLight"), radius: U("uRadius"), bevel: U("uBevel"), refr: U("uRefr"), opacity: U("uOpacity"), dpr: U("uDpr"), time: U("uTime"), tint: U("uTint") };
    const tex = (unit: number) => {
      const t = gl!.createTexture()!; gl!.activeTexture(gl!.TEXTURE0 + unit); gl!.bindTexture(gl!.TEXTURE_2D, t);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR); gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE); gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
      return t;
    };
    const tBg = tex(0), tBlur = tex(1), tNrm = tex(2);
    gl.uniform1i(u.bg, 0); gl.uniform1i(u.blur, 1); gl.uniform1i(u.nrm, 2);

    // --- Simulation (grille sur le panneau)
    let W = 0, H = 0, cur = new Float32Array(0), prev = new Float32Array(0), nrm = new Uint8Array(0);
    let dpr = 1, rect = { x: 0, y: 0, w: 1, h: 1 }, cell = 4;
    const bgCanvas = document.createElement("canvas");
    let image: HTMLImageElement | null = null;

    const paintBackground = () => {
      const cw = cv.width, ch = cv.height;
      if (background !== "zen" && image?.complete && image.naturalWidth) drawCover(bgCanvas, image, cw, ch);
      else drawZen(bgCanvas, cw, ch, dpr);
      gl!.activeTexture(gl!.TEXTURE0); gl!.bindTexture(gl!.TEXTURE_2D, tBg);
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, bgCanvas);
      gl!.activeTexture(gl!.TEXTURE1); gl!.bindTexture(gl!.TEXTURE_2D, tBlur);
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, blurred(bgCanvas, props.current.blur * dpr));
    };

    const layout = () => {
      const coarse = window.matchMedia("(pointer: coarse)").matches;
      dpr = Math.min(window.devicePixelRatio || 1, coarse ? 1.5 : 2);
      const r = el.getBoundingClientRect(), p = pn.getBoundingClientRect();
      const cw = Math.max(2, Math.round(r.width * dpr)), ch = Math.max(2, Math.round(r.height * dpr));
      if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; paintBackground(); }
      rect = { x: (p.left - r.left) * dpr, y: (p.top - r.top) * dpr, w: p.width * dpr, h: p.height * dpr };
      // Une case pour ~4 px affichés, 240 cases au plus en largeur
      cell = Math.max(4, p.width / 240);
      const nw = Math.max(16, Math.round(p.width / cell)), nh = Math.max(16, Math.round(p.height / cell));
      if (nw !== W || nh !== H) {
        W = nw; H = nh; cur = new Float32Array(W * H); prev = new Float32Array(W * H); nrm = new Uint8Array(W * H * 4).fill(128);
        gl!.activeTexture(gl!.TEXTURE2); gl!.bindTexture(gl!.TEXTURE_2D, tNrm);
        gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, W, H, 0, gl!.RGBA, gl!.UNSIGNED_BYTE, nrm);
      }
      gl!.viewport(0, 0, cv.width, cv.height);
      wake();
    };

    /** Goutte : creux arrondi de rayon r (en cases), centré en (x, y) cases. */
    const splash = (x: number, y: number, r: number, amp: number) => {
      const r2 = r * r, x0 = Math.max(1, Math.floor(x - r)), x1 = Math.min(W - 2, Math.ceil(x + r)), y0 = Math.max(1, Math.floor(y - r)), y1 = Math.min(H - 2, Math.ceil(y + r));
      for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
        const q = ((i - x) ** 2 + (j - y) ** 2) / r2;
        if (q < 1) cur[j * W + i] -= amp * (0.5 + 0.5 * Math.cos(Math.PI * q));
      }
    };
    let energy = 0;
    const step = () => {
      const k = props.current.damping;
      let e = 0;
      for (let j = 1; j < H - 1; j++) {
        const row = j * W;
        for (let i = 1; i < W - 1; i++) {
          const n = row + i;
          const v = ((cur[n - 1] + cur[n + 1] + cur[n - W] + cur[n + W]) * 0.5 - prev[n]) * k;
          prev[n] = v; e += v < 0 ? -v : v;
        }
      }
      const t = prev; prev = cur; cur = t;
      energy = e / (W * H);
    };
    const normals = () => {
      const s = 0.26 * Math.max(0.15, props.current.intensity);
      for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const n = j * W + i;
        const dx = (cur[i > 0 ? n - 1 : n] - cur[i < W - 1 ? n + 1 : n]) * s, dy = (cur[j > 0 ? n - W : n] - cur[j < H - 1 ? n + W : n]) * s;
        const o = n * 4;
        nrm[o] = Math.max(0, Math.min(255, 128 + dx * 127)); nrm[o + 1] = Math.max(0, Math.min(255, 128 + dy * 127)); nrm[o + 2] = 128; nrm[o + 3] = 255;
      }
      gl!.activeTexture(gl!.TEXTURE2); gl!.bindTexture(gl!.TEXTURE_2D, tNrm);
      gl!.texSubImage2D(gl!.TEXTURE_2D, 0, 0, 0, W, H, gl!.RGBA, gl!.UNSIGNED_BYTE, nrm);
    };

    // --- Interaction : sillage à la souris ou au doigt, goutte à l'appui
    const light = { x: -9999, y: -9999 };
    let last: { x: number; y: number; t: number } | null = null, touched = 0;
    const toCells = (cx: number, cy: number) => { const p = pn.getBoundingClientRect(); return { x: (cx - p.left) / p.width * W, y: (cy - p.top) / p.height * H, inside: cx >= p.left && cx <= p.right && cy >= p.top && cy <= p.bottom }; };
    const trail = (cx: number, cy: number) => {
      const q = toCells(cx, cy), r = el.getBoundingClientRect();
      light.x = (cx - r.left) * dpr; light.y = (cy - r.top) * dpr;
      if (!q.inside) { last = null; return; }
      const now = performance.now();
      if (last) {
        const dist = Math.hypot(q.x - last.x, q.y - last.y), dt = Math.max(8, now - last.t);
        const speed = Math.min(3, dist / dt * 16);
        const n = Math.ceil(dist / 1.5);
        const amp = (0.35 + speed * 0.55) * props.current.intensity;
        for (let s = 1; s <= n; s++) splash(last.x + (q.x - last.x) * s / n, last.y + (q.y - last.y) * s / n, 3.4, amp / Math.max(1, n * 0.4));
        if (speed > 1.6 && Math.random() < 0.25) playDrop(speed * 0.4);
      }
      last = { x: q.x, y: q.y, t: now }; touched = now; wake();
    };
    const drop = (cx: number, cy: number) => {
      const q = toCells(cx, cy);
      if (!q.inside) return;
      splash(q.x, q.y, 5, 6 * props.current.intensity); playDrop(1); touched = performance.now(); wake();
    };
    const onMove = (e: PointerEvent) => { if (e.pointerType === "mouse" || e.pointerType === "pen") trail(e.clientX, e.clientY); };
    const onDown = (e: PointerEvent) => { if (e.pointerType !== "touch") drop(e.clientX, e.clientY); };
    const onLeave = () => { last = null; };
    const onTouchStart = (e: TouchEvent) => { const t = e.touches[0]; if (t) { drop(t.clientX, t.clientY); last = null; trail(t.clientX, t.clientY); } };
    const onTouchMove = (e: TouchEvent) => { const t = e.touches[0]; if (t) trail(t.clientX, t.clientY); };
    pn.addEventListener("pointermove", onMove); pn.addEventListener("pointerdown", onDown); pn.addEventListener("pointerleave", onLeave);
    pn.addEventListener("touchstart", onTouchStart, { passive: true }); pn.addEventListener("touchmove", onTouchMove, { passive: true });

    // --- Boucle : pas de simulation fixes (60 par seconde), pause quand l'eau est calme ou hors écran
    let raf = 0, running = false, visible = true, acc = 0, prevT = 0, ambientAt = performance.now() + 1500;
    const tintRGB = () => { const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(props.current.tint.trim()); return m ? [1, 2, 3].map((k) => parseInt(m[k], 16) / 255) : [0.85, 0.9, 1]; };
    const draw = (t: number) => {
      const P = props.current, [r, g, b] = tintRGB();
      gl!.uniform2f(u.res, cv.width, cv.height); gl!.uniform4f(u.rect, rect.x, rect.y, rect.w, rect.h); gl!.uniform2f(u.light, light.x, light.y);
      gl!.uniform1f(u.radius, P.radius * dpr); gl!.uniform1f(u.bevel, P.bevel); gl!.uniform1f(u.refr, 16 * Math.max(0.2, P.intensity));
      gl!.uniform1f(u.opacity, P.opacity); gl!.uniform1f(u.dpr, dpr); gl!.uniform1f(u.time, t / 1000); gl!.uniform3f(u.tint, r, g, b);
      gl!.drawArrays(gl!.TRIANGLE_STRIP, 0, 4);
    };
    const frame = (t: number) => {
      raf = 0;
      if (!visible || document.hidden) { running = false; return; }
      acc += Math.min(100, prevT ? t - prevT : 16.7); prevT = t;
      const P = props.current;
      if (P.ambient && t > ambientAt) {
        splash(2 + Math.random() * (W - 4), 2 + Math.random() * (H - 4), 2.5 + Math.random() * 2.5, (2 + Math.random() * 3) * P.intensity);
        if (Math.random() < 0.5) playDrop(0.4);
        ambientAt = t + 2200 + Math.random() * 3800;
      }
      let n = 0;
      while (acc >= 16.67 && n < 3) { step(); acc -= 16.67; n++; }
      if (n) normals();
      draw(t);
      // Eau calme depuis un moment, pas de goutte prévue bientôt : on s'arrête (la batterie dit merci)
      if (energy < 0.0006 && t - touched > 800 && (!P.ambient || ambientAt - t > 400)) {
        running = false; prevT = 0;
        if (P.ambient) setTimeout(wake, Math.max(0, ambientAt - performance.now() - 200));
        return;
      }
      raf = requestAnimationFrame(frame);
    };
    function wake() { if (!running && visible && !document.hidden) { running = true; prevT = 0; raf = requestAnimationFrame(frame); } }

    const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) wake(); }, { rootMargin: "120px" });
    io.observe(el);
    const ro = new ResizeObserver(() => layout()); ro.observe(el); ro.observe(pn);
    const vis = () => { if (!document.hidden) wake(); };
    document.addEventListener("visibilitychange", vis);

    if (background !== "zen") {
      image = new Image(); image.crossOrigin = "anonymous"; image.decoding = "async";
      image.onload = () => { if (cv.width > 2) { paintBackground(); wake(); } };
      image.src = background;
    }
    layout();
    setLive(true);
    // Première goutte au centre : on comprend tout de suite que c'est de l'eau
    setTimeout(() => { if (W) { splash(W / 2, H / 2, 6, 5 * props.current.intensity); wake(); } }, 600);

    return () => {
      cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); document.removeEventListener("visibilitychange", vis);
      pn.removeEventListener("pointermove", onMove); pn.removeEventListener("pointerdown", onDown); pn.removeEventListener("pointerleave", onLeave);
      pn.removeEventListener("touchstart", onTouchStart); pn.removeEventListener("touchmove", onTouchMove);
      gl?.getExtension("WEBGL_lose_context")?.loseContext();
      setLive(false);
    };
    // Le fond et l'image ne changent qu'en remontant le composant ; les autres réglages sont lus à chaque image.
  }, [background, playDrop]);

  // Flou CSS du repli (sans WebGL) recalculé si les réglages changent
  const fallback: React.CSSProperties = { ["--wg-tint" as string]: tint, ["--wg-op" as string]: String(opacity), ["--wg-blur" as string]: `${blur}px`, ["--wg-radius" as string]: `${radius}px` };
  const bgStyle: React.CSSProperties = background !== "zen" ? { backgroundImage: `url("${background}")` } : {};
  return (
    <div ref={root} className={`wg${live ? " wg-live" : ""}${background === "zen" ? " wg-zen" : ""} ${className}`} style={{ ...bgStyle, ...fallback, ...style }}>
      <canvas ref={canvas} className="wg-canvas" aria-hidden="true" />
      <div ref={panel} className={`wg-panel ${panelClassName}`} role={label ? "group" : undefined} aria-label={label}>
        {children}
      </div>
      {audioToggle && (
        <button type="button" className="wg-sound" aria-pressed={sound} onClick={() => { const v = !sound; setSound(v); soundRef.current = v; if (v) playDrop(1); }}>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" />
            {sound ? <path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" /> : <path d="M16 9.5l5 5M21 9.5l-5 5" />}
          </svg>
          {sound ? "Son activé" : "Son coupé"}
        </button>
      )}
    </div>
  );
}

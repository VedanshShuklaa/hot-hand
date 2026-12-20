/**
 * Background, cartoon fire and burning paper.
 * Each fragment names its GLSL version because smooth edges need fwidth, which WebGL 1 lacks.
 */
import { Filter, GlProgram, Mesh, MeshGeometry, Shader, defaultFilterVert } from 'pixi.js'

const NOISE = `
float hash(vec2 p) { p = fract(p * vec2(234.34, 435.345)); p += dot(p, p + 34.23); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return noise(p) * 0.55 + noise(p * 2.1 + 7.3) * 0.3 + noise(p * 4.3 + 3.1) * 0.15; }
`

const INK = 'vec3(0.106, 0.059, 0.078)', RED = 'vec3(0.937, 0.227, 0.173)', ORANGE = 'vec3(1.0, 0.478, 0.102)', YELLOW = 'vec3(1.0, 0.776, 0.102)', CREAM = 'vec3(1.0, 0.98, 0.94)'

// --- Background: rays, halftone edges, and the sweep from teal to red ------

export interface BackdropUniforms { uSize: Float32Array; uCentre: Float32Array; uTime: number; uHeat: number; uTurn: number; uPulse: number; uDark: number }

export function createBackdrop() {
  const geometry = new MeshGeometry({
    positions: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  })
  const shader = Shader.from({
    gl: {
      vertex: `
        in vec2 aPosition; in vec2 aUV; out vec2 vUV;
        uniform mat3 uProjectionMatrix; uniform mat3 uWorldTransformMatrix; uniform mat3 uTransformMatrix;
        void main() { vUV = aUV; gl_Position = vec4((uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix * vec3(aPosition, 1.0)).xy, 0.0, 1.0); }`,
      fragment: `#version 300 es
        precision highp float;
        in vec2 vUV; out vec4 finalColor;
        uniform vec2 uSize; uniform vec2 uCentre;
        uniform float uTime; uniform float uHeat; uniform float uTurn; uniform float uPulse; uniform float uDark;
        ${NOISE}
        vec3 scheme(vec3 teal, vec3 red, float hot) { return mix(teal, red, hot); }
        void main() {
          vec2 px = vUV * uSize, d = px - uCentre;
          float far = length(uSize) * 0.5, r = length(d) / far, a = atan(d.y, d.x) + uTurn;
          // Fire climbs the screen: everything below the edge has already turned red.
          float edge = (1.0 - vUV.y) + (fbm(vec2(px.x * 0.012, px.y * 0.012 + uTime * 1.6)) - 0.5) * 0.34;
          float sweep = uHeat * 1.5 - 0.25 - edge, hot = step(0.0, sweep);
          // Rays, with edges that wander a little like cut paper.
          float wob = (noise(vec2(a * 3.0, r * 5.0)) - 0.5) * 0.05, ray = sin(a * 14.0 + wob * 14.0);
          float w = fwidth(ray) * 0.8 + 0.001, on = smoothstep(-w, w, ray);
          vec3 base = scheme(vec3(0.043, 0.478, 0.490), vec3(0.827, 0.149, 0.114), hot), deep = scheme(vec3(0.034, 0.405, 0.420), vec3(0.720, 0.108, 0.086), hot);
          vec3 c = mix(deep, base, on);
          c = mix(c, scheme(vec3(0.10, 0.60, 0.60), vec3(0.97, 0.36, 0.20), hot), (1.0 - smoothstep(0.0, 0.62, r)) * (0.30 + uPulse * 0.5));
          // Halftone shade that grows towards the corners.
          vec2 cell = px / 11.0; cell = vec2(cell.x + cell.y, cell.x - cell.y) * 0.7071;
          float dot_ = length(fract(cell) - 0.5), size = smoothstep(0.45, 1.15, r + uDark * 0.4) * 0.62;
          float dw = fwidth(dot_) + 0.001;
          c = mix(c, scheme(vec3(0.022, 0.300, 0.325), vec3(0.50, 0.055, 0.055), hot), (1.0 - smoothstep(size - dw, size + dw, dot_)) * step(0.02, size) * 0.75);
          c *= 1.0 - uDark * 0.45;
          // The burning edge itself.
          float glow = abs(sweep);
          if (uHeat > 0.001 && uHeat < 0.999) {
            if (glow < 0.10) c = ${ORANGE};
            if (glow < 0.06) c = ${YELLOW};
            if (glow < 0.025) c = ${CREAM};
            if (sweep < 0.0 && glow > 0.10 && glow < 0.125) c = ${INK};
          }
          finalColor = vec4(c, 1.0);
        }`,
    },
    resources: {
      u: {
        uSize: { value: new Float32Array([1, 1]), type: 'vec2<f32>' }, uCentre: { value: new Float32Array([0, 0]), type: 'vec2<f32>' },
        uTime: { value: 0, type: 'f32' }, uHeat: { value: 0, type: 'f32' }, uTurn: { value: 0, type: 'f32' }, uPulse: { value: 0, type: 'f32' }, uDark: { value: 0, type: 'f32' },
      },
    },
  })
  return { mesh: new Mesh({ geometry, shader }), u: shader.resources.u.uniforms as BackdropUniforms }
}

// --- Fire: soft blobs go in, flat bands of ink, red, orange and yellow come out

export interface FireUniforms { uTime: number }

export function createFireFilter() {
  const filter = new Filter({
    glProgram: GlProgram.from({
      vertex: defaultFilterVert,
      fragment: `#version 300 es
        precision highp float;
        in vec2 vTextureCoord; out vec4 finalColor;
        uniform sampler2D uTexture; uniform highp vec4 uInputSize; uniform highp vec4 uOutputFrame; uniform highp vec4 uInputClamp;
        uniform float uTime;
        ${NOISE}
        float band(float edge, float x) { float w = fwidth(x) * 0.75 + 0.002; return smoothstep(edge - w, edge + w, x); }
        float look(vec2 at) { return texture(uTexture, clamp(at, uInputClamp.xy, uInputClamp.zw)).a; }
        void main() {
          vec2 px = vTextureCoord * uInputSize.xy + uOutputFrame.xy;
          // Rising noise bends the blobs into tongues.
          vec2 n = vec2(noise(px * 0.045 + vec2(0.0, uTime * 3.4)), noise(px * 0.045 + vec2(31.0, uTime * 3.4))) - 0.5;
          vec2 at = vTextureCoord + n * vec2(13.0, 9.0) * uInputSize.zw;
          float a = look(at);
          float heat = a + (noise(px * 0.09 + vec2(0.0, uTime * 4.6)) - 0.5) * 0.2 * smoothstep(0.02, 0.3, a);
          // Keep the ink line about the same thickness on small and large flames.
          vec2 e = 3.0 * uInputSize.zw;
          float slope = length(vec2(look(at + vec2(e.x, 0.0)) - look(at - vec2(e.x, 0.0)), look(at + vec2(0.0, e.y)) - look(at - vec2(0.0, e.y)))) / 6.0;
          float ink = clamp(slope * 4.5, 0.035, 0.15);
          float shape = band(0.11, heat);
          vec3 c = ${INK};
          c = mix(c, ${RED}, band(0.11 + ink, heat));
          c = mix(c, ${ORANGE}, band(0.43, heat));
          c = mix(c, ${YELLOW}, band(0.62, heat));
          c = mix(c, ${CREAM}, band(0.9, heat));
          finalColor = vec4(c, 1.0) * shape;
        }`,
    }),
    resources: { u: { uTime: { value: 0, type: 'f32' } } },
    resolution: 1, padding: 24,
  })
  return { filter, u: filter.resources.u.uniforms as FireUniforms }
}

// --- Burning paper: eaten from one corner, with a charred, glowing edge -----

export interface BurnUniforms { uBurn: number; uTime: number; uFrom: Float32Array; uSeed: number; uChar: number }

export function createBurnFilter(seed = Math.random() * 50) {
  const filter = new Filter({
    glProgram: GlProgram.from({
      vertex: defaultFilterVert,
      fragment: `#version 300 es
        precision highp float;
        in vec2 vTextureCoord; out vec4 finalColor;
        uniform sampler2D uTexture; uniform highp vec4 uInputSize; uniform highp vec4 uOutputFrame;
        uniform float uBurn; uniform float uTime; uniform vec2 uFrom; uniform float uSeed; uniform float uChar;
        ${NOISE}
        void main() {
          vec4 t = texture(uTexture, vTextureCoord);
          vec2 uv = vTextureCoord * uInputSize.xy / uOutputFrame.zw, q = vec2(uv.x * uOutputFrame.z / uOutputFrame.w, uv.y);
          float reach = distance(uv, uFrom) / 1.42;
          float front = reach * 0.72 + fbm(q * 7.0 + uSeed) * 0.42 - 0.07, gone = uBurn * 1.12 - front;
          float lick = (noise(q * 16.0 + vec2(uSeed, uTime * 2.6)) - 0.5) * 0.03;
          gone += lick * step(0.001, uBurn);
          vec3 c = t.rgb;
          if (uBurn > 0.0005) {
            float near = -gone;
            c = mix(c, c * 0.45 + ${INK} * 0.3 * t.a, smoothstep(0.17, 0.05, near) * 0.9);
            float w = min(fwidth(near), 0.02) * 0.8 + 0.0005;
            c = mix(${INK} * t.a, c, smoothstep(0.072 - w, 0.072 + w, near));
            c = mix(${RED} * t.a, c, smoothstep(0.046 - w, 0.046 + w, near));
            c = mix(${ORANGE} * t.a, c, smoothstep(0.031 - w, 0.031 + w, near));
            c = mix(${YELLOW} * t.a, c, smoothstep(0.016 - w, 0.016 + w, near));
            float left = smoothstep(-w, w, near);
            c *= left;
            t.a *= left;
          }
          c = mix(c, ${INK} * t.a, uChar);
          finalColor = vec4(c, t.a);
        }`,
    }),
    resources: { u: {
      uBurn: { value: 0, type: 'f32' }, uTime: { value: 0, type: 'f32' }, uFrom: { value: new Float32Array([1, 0]), type: 'vec2<f32>' },
      uSeed: { value: seed, type: 'f32' }, uChar: { value: 0, type: 'f32' },
    } },
    resolution: 'inherit', padding: 0,
  })
  return { filter, u: filter.resources.u.uniforms as BurnUniforms }
}

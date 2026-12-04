// A dust devil wandering across the plain (v3.4, rewritten in metres).
// Shape: a thin, dense foot a few metres wide where the vortex touches the ground, widening upward into a funnel and
// thinning out into a diffuse plume; a low skirt of churned dust round the foot. Motion: the wall rotates, faster low
// down (tangential speed roughly constant, so angular speed ~ 1/radius), the dust rises along the wall in helical bands,
// and the whole column leans with the wind and snakes slowly. Lit by the sun (forward-scattering dust, a short shadow
// march toward the sun) and hazed by the scene's atmosphere. Debris - grit, twigs, leaves - is thrown out at the foot,
// spirals up and is flung out of the wall, every piece a pure function of time.
// Density ideas started from glsl-studies volumes/08 "dust devil" (gokayfem, MIT).
import * as THREE from 'three';
import { U, mulberry } from './core.js';
import { ATMO } from './glsl.js';

export function buildDustDevil(scene, heightAt, { base = [-450, 250], height = 150, width = 30 } = {}) {
  const H = height, R1 = width, R0 = 2.4, LEAN = 0.12, PAD = R1 * 1.5 + H * LEAN;
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...U, uC: { value: new THREE.Vector3() }, uDT: { value: 0 }, uK: { value: 1 }, uG: { value: new THREE.Vector4(H, R0, R1, LEAN) }, uBox: { value: new THREE.Vector3(PAD, H, PAD) } },
    transparent: true, depthWrite: false, side: THREE.BackSide,
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix*vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `varying vec3 vW; uniform vec3 uC, uBox; uniform float uDT, uK; uniform vec4 uG;
      ${ATMO}
      float lat(vec3 c){ uvec3 q = uvec3(ivec3(c) + 4096); uint h = q.x*1597334677u + q.y*3812015801u + q.z*2798796415u; h = (h ^ (h >> 16u))*2246822519u; return float((h ^ (h >> 13u)) >> 8u)/16777216.0; }
      float vn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.0 - 2.0*f);
        vec4 a = vec4(lat(i), lat(i + vec3(0,1,0)), lat(i + vec3(0,0,1)), lat(i + vec3(0,1,1))); i.x += 1.0;
        vec4 b = vec4(lat(i), lat(i + vec3(0,1,0)), lat(i + vec3(0,0,1)), lat(i + vec3(0,1,1)));
        vec4 v = mix(a, b, f.x); return mix(mix(v.x, v.y, f.y), mix(v.z, v.w, f.y), f.z); }
      float fbm(vec3 p){ return 0.52*vn(p) + 0.28*vn(p*2.03 + 7.1) + 0.14*vn(p*4.11 - 3.3) + 0.06*vn(p*8.3 + 1.7); }
      // centre line of the vortex at height y: leans downwind and snakes
      vec2 axis(float y){ float h = y/uG.x;
        return vec2(0.94, 0.34)*uG.w*y*(0.6 + 0.4*h) + vec2(sin(h*3.1 + uDT*0.21), cos(h*2.3 + uDT*0.17))*(1.0 + 9.0*h*h); }
      float radiusAt(float y){ float h = clamp(y/uG.x, 0.0, 1.0); return uG.y + (uG.z - uG.y)*pow(h, 1.5) + 1.2*smoothstep(0.0, 0.08, h); }
      float density(vec3 p){
        float y = p.y; if (y < 0.0 || y > uG.x) return 0.0;
        float h = y/uG.x; vec2 q = p.xz - axis(y);
        float r = length(q), rc = radiusAt(y);
        float th = atan(q.y, q.x);
        // the wall turns at ~14 m/s, so the narrow foot spins fastest. Differential rotation winds any pattern into thin
        // rings over time, so the pattern is advected in two phases 6 s long, offset by half, and cross-faded (flow-map trick)
        float om = 14.0/max(rc, 2.0), P = 6.0, ph1 = fract(uDT/P), ph2 = fract(uDT/P + 0.5), w1 = 1.0 - abs(2.0*ph1 - 1.0);
        float n = 0.0, n2 = 0.0, band = 0.0;
        for (int k = 0; k < 2; k++) {
          float tl = (k == 0 ? ph1 : ph2)*P, wk = k == 0 ? w1 : 1.0 - w1, seed = k == 0 ? floor(uDT/P)*13.1 : floor(uDT/P + 0.5)*13.1 + 5.3;
          float a = th - om*tl;
          vec3 s = vec3(cos(a)*rc, y - tl*6.0, sin(a)*rc);         // a point on the rotating wall, dust rising 6 m/s
          n += wk*fbm(s*vec3(0.11, 0.045, 0.11) + seed);
          n2 += wk*fbm(vec3(cos(a), sin(a), 0.0)*2.2 + vec3(seed, y*0.06 - tl*0.5, 0.0));
          band += wk*(0.55 + 0.45*cos(2.0*a + y*0.11));             // two helical bands wound round the funnel
        }
        float wallW = 0.9 + 0.32*rc;
        float wall = exp(-pow((r - rc*(0.92 + 0.16*n2))/wallW, 2.0));
        float core = exp(-pow(r/(rc*0.85), 2.0))*0.35*(1.0 - smoothstep(0.0, 0.3, h));    // the foot is filled, the funnel is hollow
        float skirt = exp(-pow(y/3.2, 2.0))*exp(-pow(max(r - rc, 0.0)/(5.0 + 2.0*n2), 2.0))*(0.6 + 0.6*vn(vec3(q*0.25, uDT*0.4)));
        float d = (wall*(0.35 + 0.65*band) + core)*smoothstep(0.25, 0.75, n + 0.15) + skirt*1.3;
        d *= mix(2.2, 0.35, smoothstep(0.0, 0.55, h))*(1.0 - smoothstep(0.62, 1.0, h));   // dense foot, thin diffuse top
        return d;
      }
      float phaseHG(float mu, float g){ float d = 1.0 + g*g - 2.0*g*clamp(mu, -1.0, 1.0); return (1.0 - g*g)/(12.5663706*d*sqrt(d)); }
      void main(){
        vec3 ro = cameraPosition - uC, rd = normalize(vW - cameraPosition);
        vec3 bmin = vec3(-uBox.x, 0.0, -uBox.z), bmax = vec3(uBox.x, uBox.y, uBox.z);
        vec3 inv = 1.0/rd, ta = (bmin - ro)*inv, tb = (bmax - ro)*inv, tn = min(ta, tb), tf = max(ta, tb);
        float t0 = max(max(max(tn.x, tn.y), tn.z), 0.0), t1 = min(min(tf.x, tf.y), tf.z);
        if (t1 <= t0) discard;
        const int N = 80; float ds = (t1 - t0)/float(N), j = lat(vec3(gl_FragCoord.xy, floor(uDT*24.0)));
        vec3 sun = normalize(uSunDir), Lsun = uSunCol*1.3, amb = vec3(0.28, 0.27, 0.26)*0.7;
        vec3 albedo = vec3(0.58, 0.47, 0.37);
        float ph = phaseHG(dot(rd, sun), 0.25)*12.566, sigK = 0.16, T = 1.0; vec3 L = vec3(0.0), pw = vec3(0.0); float ww = 0.0;
        for (int i = 0; i < N; i++) {
          vec3 p = ro + rd*(t0 + (float(i) + j)*ds); float d = density(p); if (d < 0.004) continue;
          float od = 0.0; for (int k = 1; k <= 3; k++) od += density(p + sun*3.5*float(k));
          float sig = d*sigK, att = exp(-sig*ds);
          float lowAmb = 0.55 + 0.45*clamp(p.y/(uG.x*0.6), 0.0, 1.0);                   // the foot sits in its own dust: darker
          vec3 Li = albedo*(Lsun*exp(-od*3.5*sigK)*ph + amb*lowAmb);
          L += T*(1.0 - att)*Li; pw += T*(1.0 - att)*p; ww += T*(1.0 - att); T *= att; if (T < 0.02) break;
        }
        float alpha = (1.0 - T)*uK; if (alpha < 0.002) discard;
        vec3 col = L/max(1.0 - T, 1e-4);
        vec3 wp = uC + (ww > 0.0 ? pw/ww : ro);
        col = atmoApply(col, wp, cameraPosition);
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  const box = new THREE.Mesh(new THREE.BoxGeometry(PAD * 2, H, PAD * 2).translate(0, H / 2, 0), mat);
  box.frustumCulled = false; box.renderOrder = 5; scene.add(box);

  // debris: thrown out at the foot, spirals up the wall, flung out higher up, falls; deterministic in time
  const ND = 900, R = mulberry(5150), g = new THREE.BufferGeometry(), pr = new Float32Array(ND * 4), pr2 = new Float32Array(ND * 4);
  for (let i = 0; i < ND; i++) { pr.set([R(), R(), R(), R()], i * 4); pr2.set([R(), R(), R(), R()], i * 4); }
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ND * 3), 3)); g.setAttribute('aP', new THREE.BufferAttribute(pr, 4)); g.setAttribute('aR', new THREE.BufferAttribute(pr2, 4));
  const dm = new THREE.ShaderMaterial({
    uniforms: { ...U, uC: mat.uniforms.uC, uDT: mat.uniforms.uDT, uG: mat.uniforms.uG, uPx: { value: 1 } },
    transparent: true, depthWrite: false,
    vertexShader: `attribute vec4 aR, aP; uniform vec3 uC; uniform float uDT, uPx; uniform vec4 uG; varying float vA; varying vec3 vW;
      vec2 axis(float y){ float h = y/uG.x;
        return vec2(0.94, 0.34)*uG.w*y*(0.6 + 0.4*h) + vec2(sin(h*3.1 + uDT*0.21), cos(h*2.3 + uDT*0.17))*(1.0 + 9.0*h*h); }
      void main(){
        vec4 r = aP; float per = 4.0 + 6.0*r.x, age = mod(uDT*0.9 + r.y*per*3.7, per), u = age/per;
        float yTop = 6.0 + 55.0*r.z*r.z;                                   // how high this piece is carried
        float up = min(age*(4.0 + 6.0*r.w), yTop), fly = max(age - yTop/(4.0 + 6.0*r.w), 0.0);
        float rr = uG.y*(1.2 + 1.5*r.y) + up*0.12 + fly*(5.0 + 6.0*r.x);    // stays on the wall, then is flung out
        float y = max(up - fly*fly*4.9, 0.0);
        float th = r.w*6.2832 + (14.0/max(rr, 2.0))*age*(1.0 - 0.6*min(fly, 1.0));
        vec2 c = axis(y) + vec2(cos(th), sin(th))*rr;
        vW = uC + vec3(c.x, y + 0.2, c.y);
        vec4 mv = viewMatrix*vec4(vW, 1.0);
        float sz = (0.25 + 0.7*aR.x*aR.x)*uPx*600.0/max(-mv.z, 1.0);
        gl_PointSize = max(sz, 1.0);
        vA = smoothstep(0.0, 0.05, u)*(1.0 - smoothstep(0.85, 1.0, u))*min(1.0, sz*sz)*(y > 0.05 || fly < 0.1 ? 1.0 : 0.0);
        gl_Position = projectionMatrix*mv;
      }`,
    fragmentShader: `varying float vA; varying vec3 vW; ${ATMO}
      void main(){ vec2 q = gl_PointCoord*2.0 - 1.0; if (dot(q, q) > 1.0) discard;
        vec3 c = vec3(0.16, 0.12, 0.09)*(0.6 + 0.6*uSunCol);
        gl_FragColor = vec4(atmoApply(c, vW, cameraPosition), vA*0.9); }`,
  });
  const deb = new THREE.Points(g, dm); deb.frustumCulled = false; deb.renderOrder = 6; scene.add(deb);

  // wanders slowly; deterministic in world time
  return function update(time, pxScale = 1) {
    const x = base[0] + 38 * Math.sin(time * 0.031 + 0.7) + 12 * Math.sin(time * 0.083), z = base[1] + 26 * Math.cos(time * 0.027) + 9 * Math.sin(time * 0.071 + 2.0);
    const gy = heightAt(x, z);
    mat.uniforms.uC.value.set(x, gy - 0.5, z); box.position.set(x, gy - 0.5, z);
    mat.uniforms.uDT.value = time; dm.uniforms.uPx.value = pxScale;
  };
}

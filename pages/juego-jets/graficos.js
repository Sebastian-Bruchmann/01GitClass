'use strict';
/* =====================================================================
   MOTOR GRÁFICO de Alas de acero (three.js r128 + WebGL2)

   Orden de dibujo de cada cuadro:
   A escena opaca en HDR + profundidad  ->  V velocidad de los objetos
   N nubes volumétricas (baja resolución)
   C aire + nubes sobre la escena, y encima las partículas
   B desenfoque de movimiento + tono    ->  F suavizado de bordes (FXAA)

   1 Calidad · 2 Ruido y texturas PBR · 3 Atmósfera · 4 Mar · 5 Mundo abierto y ciudad
   6 Nubes · 7 Partículas en GPU · 8 Modelos · 9 Pases y dibujo
   ===================================================================== */
window.crearGraficos = function (lienzo) {
const { sin, cos, PI, max, min, abs, floor, hypot, sqrt, ceil } = Math;
const limitar = (v, a, b) => max(a, min(b, v));
const mezcla = (a, b, t) => a + (b - a) * t;
const suave = (a, b, x) => { const t = limitar((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
// Generador pseudoaleatorio: la misma semilla da siempre el mismo resultado
const sorteo = s => () => { s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const lineal = c => new THREE.Color(c).convertSRGBToLinear();

const render = new THREE.WebGLRenderer({ canvas: lienzo, antialias: false, powerPreference: 'high-performance' });
if (!render.capabilities.isWebGL2) throw new Error('Se necesita WebGL2');
render.autoClear = false; render.setClearColor(0, 0);
const escena = new THREE.Scene(), escenaPart = new THREE.Scene();
const CERCA = 2, LEJOS = 60000;
const camara = new THREE.PerspectiveCamera(62, 1, CERCA, LEJOS);
const SOL = new THREE.Vector3(-0.62, 0.40, -0.68).normalize(), COLOR_SOL = new THREE.Color(1, 0.80, 0.58);
const luz = new THREE.DirectionalLight(COLOR_SOL, 3.4); luz.position.copy(SOL); escena.add(luz, luz.target);
// Sombras reales alrededor de la cámara
render.shadowMap.enabled = true; render.shadowMap.type = THREE.PCFSoftShadowMap; render.shadowMap.autoUpdate = false; luz.castShadow = true;
const AREA_SOMBRA = 1500, camSombra = luz.shadow.camera; Object.assign(camSombra, { left: -AREA_SOMBRA, right: AREA_SOMBRA, top: AREA_SOMBRA, bottom: -AREA_SOMBRA, near: 50, far: 7000 }); luz.shadow.bias = -0.0005; luz.shadow.normalBias = 1.2; luz.shadow.mapSize.set(2048, 2048);
const lx = new THREE.Vector3(), ly = new THREE.Vector3(), foco = new THREE.Vector3();
function moverSombra() {                                   // sigue a la cámara a saltos de un píxel de sombra, para que no tiemble
  camara.getWorldDirection(foco); foco.y = 0; if (foco.lengthSq() < 0.01) foco.set(0, 0, -1); foco.normalize().multiplyScalar(AREA_SOMBRA * 0.7).add(camara.position); foco.y = 60;
  const p = 2 * AREA_SOMBRA / luz.shadow.mapSize.x, a = Math.round(foco.dot(lx) / p) * p, b = Math.round(foco.dot(ly) / p) * p, c = foco.dot(SOL);
  luz.target.position.set(0, 0, 0).addScaledVector(lx, a).addScaledVector(ly, b).addScaledVector(SOL, c); luz.position.copy(luz.target.position).addScaledVector(SOL, 3500); render.shadowMap.needsUpdate = true;
}

/* ---------- 1. Calidad ---------- */
const CALIDADES = {
  baja: { px: 0.7, nubes: 0.3, pasos: 20, luz: 2, estela: 5, ciudad: 4500, detalle: 1500, sombra: 1024 },
  media: { px: 1, nubes: 0.34, pasos: 28, luz: 3, estela: 8, ciudad: 8000, detalle: 2600, sombra: 2048 },
  alta: { px: 1.5, nubes: 0.5, pasos: 48, luz: 4, estela: 13, ciudad: 11000, detalle: 3600, sombra: 4096 },
};
const ajustes = { modo: 'auto', nivel: 'media', desenfoque: true, extra: 1 };

/* ---------- 2. Ruido y texturas PBR generadas ---------- */
const azarFijo = (x, y, s) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1274126177) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
function ruido(x, y, s = 0, p = 0) {                       // ruido de valor; p > 0 lo hace repetible
  let i = floor(x), j = floor(y); const u = x - i, v = y - j, a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  let i1 = i + 1, j1 = j + 1; if (p) { i = (i % p + p) % p; j = (j % p + p) % p; i1 = (i1 % p + p) % p; j1 = (j1 % p + p) % p; }
  return mezcla(mezcla(azarFijo(i, j, s), azarFijo(i1, j, s), a), mezcla(azarFijo(i, j1, s), azarFijo(i1, j1, s), a), b);
}
function fractal(x, y, s, oct, p = 0) { let t = 0, a = 0.5, f = 1; for (let o = 0; o < oct; o++) { t += a * ruido(x * f, y * f, s + o, p * f); a /= 2; f *= 2; } return t / (1 - a * 2); }
function crestas(x, y, s, oct, p = 0) { let t = 0, a = 0.5, f = 1; for (let o = 0; o < oct; o++) { const n = 1 - abs(ruido(x * f, y * f, s + o, p * f) * 2 - 1); t += a * n * n; a /= 2; f *= 2; } return t / (1 - a * 2); }
const byte = v => limitar(v, 0, 1) * 255;
// De un mapa de alturas repetible saca las normales y la oclusión, en RGBA
function normales(alt, T, fuerza, salida, base = 0) {
  for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) {
    const i = y * T + x, h = (a, b) => alt[((y + b + T) % T) * T + (x + a + T) % T];
    const dx = (h(-1, 0) - h(1, 0)) * fuerza, dy = (h(0, -1) - h(0, 1)) * fuerza, l = 1 / hypot(dx, dy, 1), k = (base + i) * 4;
    salida[k] = byte(dx * l * 0.5 + 0.5); salida[k + 1] = byte(dy * l * 0.5 + 0.5); salida[k + 2] = byte(l * 0.5 + 0.5);
    salida[k + 3] = byte(0.85 + (alt[i] - (h(-3, 0) + h(3, 0) + h(0, -3) + h(0, 3)) / 4) * 3);
  }
}
const ANISO = min(8, render.capabilities.getMaxAnisotropy());
function textura(datos, T, srgb) {
  const t = new THREE.DataTexture(datos, T, T, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = ANISO;
  if (srgb) t.encoding = THREE.sRGBEncoding; t.needsUpdate = true; return t;
}

// Terreno: 4 capas (arena, hierba, roca, nieve), color+rugosidad y normal+oclusión
let capasColor, capasNormal;
{
  const T = 256, n = T * T, color = new Uint8Array(n * 16), norm = new Uint8Array(n * 16), alt = new Float32Array(n);
  const capas = [
    { a: [.80, .69, .49], b: [.93, .84, .64], r: .85, f: 3, h: (u, v) => 0.5 + 0.2 * sin((v * 14 + fractal(u * 4, v * 4, 11, 3, 4) * 1.6) * 2 * PI) + 0.3 * fractal(u * 32, v * 32, 12, 2, 32) },
    { a: [.17, .27, .09], b: [.42, .50, .20], r: .92, f: 5, h: (u, v) => fractal(u * 8, v * 8, 21, 2, 8) * 0.5 + fractal(u * 48, v * 48, 22, 2, 48) * 0.5 },
    { a: [.27, .22, .20], b: [.62, .54, .48], r: .8, f: 9, h: (u, v) => crestas(u * 5, v * 9, 31, 5, 1) * 0 + crestas(u * 6, v * 6, 31, 5, 6) * 0.75 + fractal(u * 40, v * 40, 33, 2, 40) * 0.25 },
    { a: [.80, .84, .90], b: [.97, .97, .98], r: .45, f: 2, h: (u, v) => fractal(u * 6, v * 6, 41, 4, 6) },
  ];
  capas.forEach((c, k) => {
    for (let i = 0; i < n; i++) alt[i] = c.h((i % T) / T, floor(i / T) / T);
    normales(alt, T, c.f, norm, k * n);
    for (let i = 0; i < n; i++) {
      const m = suave(0.2, 0.8, alt[i]), q = (k * n + i) * 4; for (let j = 0; j < 3; j++) color[q + j] = byte(mezcla(c.a[j], c.b[j], m));
      color[q + 3] = byte(c.r + (0.5 - alt[i]) * 0.25);
    }
  });
  const hacer = d => {
    const t = new THREE.DataTexture2DArray(d, T, T, 4); t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = ANISO; t.needsUpdate = true; return t;
  };
  capasColor = hacer(color); capasNormal = hacer(norm);
}

// Fuselaje: paneles, remaches y desgaste
const metal = {};
{
  const T = 512, n = T * T, alt = new Float32Array(n), color = new Uint8Array(n * 4), orm = new Uint8Array(n * 4), norm = new Uint8Array(n * 4);
  const r = sorteo(7), paneles = [];
  (function partir(x, y, w, h, k) {                        // subdivisión recursiva en paneles
    if (k && max(w, h) > 60) { const c = 0.35 + r() * 0.3; if (w > h) { const a = floor(w * c); partir(x, y, a, h, k - 1); partir(x + a, y, w - a, h, k - 1); } else { const a = floor(h * c); partir(x, y, w, a, k - 1); partir(x, y + a, w, h - a, k - 1); } }
    else paneles.push([x, y, w, h, r()]);
  })(0, 0, T, T, 6);
  for (const [px, py, w, h, tono] of paneles) for (let y = py; y < py + h; y++) for (let x = px; x < px + w; x++) {
    const i = y * T + x, borde = min(x - px, y - py, px + w - 1 - x, py + h - 1 - y), sucio = fractal(x / 64, y / 64, 5, 4, 8), raya = fractal(x / 8, y / 128, 9, 2, 0);
    const remache = borde > 5 && borde < 9 && hypot(((x - px) % 16) - 8, ((y - py) % 16) - 8) < 11 && ((x - px) % 16 > 6 && (x - px) % 16 < 10) && ((y - py) % 16 > 6 && (y - py) % 16 < 10);
    alt[i] = (borde < 2 ? 0 : 0.5) + (remache ? 0.25 : 0) + sucio * 0.05;
    const c = (borde < 2 ? 0.55 : 0.86 + tono * 0.12) * (0.86 + 0.14 * suave(0.25, 0.6, sucio)) * (0.95 + raya * 0.05);
    color[i * 4] = color[i * 4 + 1] = color[i * 4 + 2] = byte(c); color[i * 4 + 3] = 255;
    orm[i * 4] = 255; orm[i * 4 + 1] = byte(0.45 + sucio * 0.45 + tono * 0.12 + raya * 0.1); orm[i * 4 + 2] = byte(0.55 + 0.45 * suave(0.55, 0.75, sucio)); orm[i * 4 + 3] = 255;
  }
  normales(alt, T, 2.2, norm);
  metal.color = textura(color, T, true); metal.orm = textura(orm, T); metal.normal = textura(norm, T);
}
// Normales del agua y humo
let normalAgua, texHumo;
{
  const T = 256, n = T * T, alt = new Float32Array(n), d = new Uint8Array(n * 4), hu = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { const u = (i % T) / T, v = floor(i / T) / T; alt[i] = crestas(u * 5, v * 5, 51, 5, 5); }
  normales(alt, T, 7, d); normalAgua = textura(d, T);
  for (let i = 0; i < n; i++) { const u = (i % T) / T, v = floor(i / T) / T; hu[i * 4] = byte(fractal(u * 4, v * 4, 61, 5, 4) * 1.5 - 0.25); hu[i * 4 + 3] = 255; }
  texHumo = textura(hu, T);
}

/* ---------- 3. Atmósfera (Rayleigh + Mie), hora del día y clima ---------- */
const V_PASE = 'varying vec2 uv0; void main(){ uv0=uv; gl_Position=vec4(position.xy,0.,1.); }';
const camPase = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), triangulo = new THREE.BufferGeometry();
triangulo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
triangulo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
const mallaPase = new THREE.Mesh(triangulo); mallaPase.frustumCulled = false; const escenaPase = new THREE.Scene(); escenaPase.add(mallaPase);
function pase(material, destino) { mallaPase.material = material; render.setRenderTarget(destino); render.render(escenaPase, camPase); }
const nuevoPase = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ uniforms, vertexShader: V_PASE, fragmentShader, depthTest: false, depthWrite: false });
const objetivo = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, ...o });

// El cielo se integra una vez por cada clima y se guarda en una tabla
const tablaCielo = objetivo(512, 256, { wrapS: THREE.RepeatWrapping });
const matTabla = nuevoPase({ sol: { value: SOL }, nivel: { value: new THREE.Vector3(1, 1, 1) }, nublado: { value: 0 } }, `
  varying vec2 uv0; uniform vec3 sol,nivel; uniform float nublado; const float PI=3.14159265, RT=6371e3, RA=6471e3;
  const vec3 BR=vec3(5.8,13.5,33.1)*1e-6; const float BM=3.2e-6;
  float esfera(vec3 o,vec3 d,float r){ float b=dot(o,d),c=dot(o,o)-r*r,q=b*b-c; return q<0.?-1.:-b+sqrt(q); }
  void main(){
    float az=(uv0.x-.5)*2.*PI, s=uv0.y*2.-1., el=max(sign(s)*s*s*PI*.5,.004);
    vec3 d=vec3(sin(az)*cos(el),sin(el),-cos(az)*cos(el)), o=vec3(0.,RT+500.,0.);
    float L=esfera(o,d,RA), paso=L/40., mu=dot(d,sol), odR=0., odM=0., odO=0.; vec3 sR=vec3(0.), sM=vec3(0.);
    for(int i=0;i<40;i++){
      vec3 p=o+d*paso*(float(i)+.5); float h=length(p)-RT, hr=exp(-h/8000.)*paso, hm=exp(-h/1200.)*paso; odR+=hr; odM+=hm; odO+=max(0.,1.-abs(h-25000.)/15000.)*paso;
      float LL=esfera(p,sol,RA)/10., lr=0., lm=0., lo=0.;
      for(int j=0;j<10;j++){ float g=length(p+sol*LL*(float(j)+.5))-RT; lr+=exp(-g/8000.)*LL; lm+=exp(-g/1200.)*LL; lo+=max(0.,1.-abs(g-25000.)/15000.)*LL; }
      vec3 T=exp(-(BR*(odR+lr)+BM*1.1*(odM+lm)+vec3(.65,1.88,.085)*2.2e-6*(odO+lo))); sR+=T*hr; sM+=T*hm;
    }
    float g=.78, fr=.0597*(1.+mu*mu), fm=.1194*((1.-g*g)*(1.+mu*mu))/((2.+g*g)*pow(1.+g*g-2.*g*mu,1.5));
    vec3 c=(sR*BR*fr+sM*BM*fm)*26.;
    c+=vec3(.05,.09,.16)*(.35+.65*exp(-el*3.));              // aproxima la luz de dispersión múltiple
    c=mix(min(c,vec3(12.)),vec3(.36,.41,.46)*(.55+.6*sin(el)),nublado)*nivel;
    gl_FragColor=vec4(c,1.); }`);

const GLSL_CIELO = `
  uniform sampler2D tCielo; uniform float niebla,dia;
  vec3 cieloEn(vec3 d){ float el=asin(clamp(d.y,-1.,1.)); return texture2D(tCielo,vec2(atan(d.x,-d.z)*.15915494+.5,.5+.5*sign(el)*sqrt(abs(el)*.63661977))).rgb; }
  vec3 extincion(float d,float alto){ return exp(-d*vec3(.85,1.1,1.55)*.8e-4*niebla*exp(-max(alto,0.)/2200.)); }
  vec3 aire(vec3 c,vec3 d,float dist,float alto,float opaco){ vec3 T=extincion(dist,alto); return c*T+cieloEn(normalize(vec3(d.x,max(d.y,.012),d.z)))*(1.-T)*opaco; }`;
const uCielo = { value: tablaCielo.texture }, uSol = { value: SOL }, uColSol = { value: COLOR_SOL }, uTiempo = { value: 0 };
const uNiebla = { value: 1 }, uDia = { value: 1 }, uNoche = { value: 0 }, uMojado = { value: 0 }, uCob = { value: 0 }, uRayo = { value: 0 };
const matCielo = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, uniforms: { tCielo: uCielo, niebla: uNiebla, dia: uDia, sol: uSol, disco: { value: 0 }, noche: uNoche, limpio: { value: 1 } },
  vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec3 d; uniform vec3 sol; uniform float disco,noche,limpio; ${GLSL_CIELO}
    void main(){ vec3 n=normalize(d); vec3 c=cieloEn(n); float m=dot(n,sol);
      c+=disco*limpio*mix(1.,.035,noche)*(mix(vec3(1.,.8,.55),vec3(1.),noche)*40.*smoothstep(.99985,.99993,m)+mix(vec3(1.,.6,.3),vec3(.6,.7,1.),noche)*pow(max(m,0.),1500.)*2.5);
      if(noche*limpio*disco>.5&&n.y>0.){ vec3 q=n*170., f=fract(q)-.5; vec3 k=floor(q); float a=fract(sin(dot(k,vec3(12.99,78.23,37.72)))*43758.55); c+=step(.991,a)*smoothstep(.34,.0,length(f))*vec3(.8,.9,1.)*(.15+fract(a*917.)*.7)*smoothstep(0.,.25,n.y); }
      if(n.y<0.) c=mix(c,mix(vec3(.03,.10,.12),vec3(.004,.035,.052),disco)*dia,disco>.5?smoothstep(-.03,-.06,n.y):smoothstep(0.,-.25,n.y));
      gl_FragColor=vec4(c,1.);
      #include <encodings_fragment>
    }`,
});
const cielo = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 20), matCielo); cielo.renderOrder = -1; cielo.frustumCulled = false;
const CLIMAS = { // sol: dirección; color y fuerza de su luz; nivel: brillo del cielo; expo: exposición de la cámara
  tarde: { sol: [-0.62, 0.40, -0.68], color: [1, 0.80, 0.58], nivel: [1, 1, 1], nublado: 0, cob: 0, niebla: 1, expo: 0.68, noche: 0 },
  amanecer: { sol: [0.70, 0.15, -0.62], color: [1, 0.56, 0.30], nivel: [1, 0.94, 0.95], nublado: 0, cob: 0.03, niebla: 1.5, expo: 0.78, noche: 0 },
  noche: { sol: [-0.45, 0.42, -0.7], color: [0.022, 0.028, 0.042], nivel: [0.012, 0.016, 0.026], nublado: 0, cob: -0.05, niebla: 0.8, expo: 1.5, noche: 1 },
  lluvia: { sol: [-0.62, 0.55, -0.55], color: [0.13, 0.135, 0.14], nivel: [0.9, 0.95, 1], nublado: 0.92, cob: 0.2, niebla: 2.6, expo: 0.95, noche: 0.25, lluvia: 1 },
  tormenta: { sol: [-0.62, 0.55, -0.55], color: [0.045, 0.05, 0.06], nivel: [0.42, 0.47, 0.55], nublado: 1, cob: 0.3, niebla: 3, expo: 1.15, noche: 0.7, lluvia: 1.6 },
};
let ambiente = null, climaActual = CLIMAS.tarde;
function clima(nombre) {                                   // recalcula cielo, luz y reflejos
  const c = climaActual = CLIMAS[nombre] || CLIMAS.tarde; SOL.set(...c.sol).normalize(); COLOR_SOL.setRGB(...c.color); luz.color.copy(COLOR_SOL);
  lx.set(0, 1, 0).cross(SOL).normalize(); ly.copy(SOL).cross(lx);
  uNiebla.value = c.niebla; uDia.value = max(...c.nivel); uNoche.value = c.noche; uCob.value = c.cob; uMojado.value = c.lluvia ? 1 : 0; matCielo.uniforms.limpio.value = 1 - c.nublado;
  matTabla.uniforms.nivel.value.set(...c.nivel); matTabla.uniforms.nublado.value = c.nublado; pase(matTabla, tablaCielo);
  matCielo.uniforms.disco.value = 0; escena.remove(cielo); cielo.position.set(0, 0, 0); const g = new THREE.PMREMGenerator(render), s = new THREE.Scene(); s.add(cielo);
  const nuevo = g.fromScene(s, 0, 1, 2000); g.dispose(); if (ambiente) ambiente.dispose(); ambiente = nuevo; escena.environment = nuevo.texture; render.autoClear = false;
  matCielo.uniforms.disco.value = 1; escena.add(cielo);
}
clima('tarde');

/* ---------- 4. Mar ---------- */
const FONDO_MAR = 'vec3(.004,.035,.052)';
const mar = new THREE.Mesh(new THREE.PlaneGeometry(110000, 110000).rotateX(-PI / 2), new THREE.ShaderMaterial({
  uniforms: { t: uTiempo, sol: uSol, colSol: uColSol, tCielo: uCielo, niebla: uNiebla, dia: uDia, tOla: { value: normalAgua } }, transparent: true, depthWrite: true,
  vertexShader: 'varying vec3 w; void main(){ vec4 p=modelMatrix*vec4(position,1.); w=p.xyz; gl_Position=projectionMatrix*viewMatrix*p; }',
  fragmentShader: `varying vec3 w; uniform float t; uniform vec3 sol,colSol; uniform sampler2D tOla; ${GLSL_CIELO}
    vec2 ola(vec2 p){ return texture2D(tOla,p).xy*2.-1.; }
    void main(){
      vec3 v=normalize(cameraPosition-w); float d=distance(cameraPosition,w); vec2 p=w.xz;
      vec2 n2=ola(p/95.+t*vec2(.021,.013))*.5+ola(p.yx/230.-t*vec2(.011,.016))*.6+ola(p/900.+t*.004)*.5;
      float lejos=1./(1.+d*.00065); vec3 n=normalize(vec3(n2.x*.42*lejos,1.,n2.y*.42*lejos));
      float f=.02+.98*pow(1.-max(dot(n,v),0.),5.); f=mix(f,f*.72,1.-lejos);
      vec3 r=reflect(-v,n); r.y=abs(r.y)+.02;
      vec3 agua=vec3(.006,.045,.062)*1.1*dia;                    // el fondo se ve a través del agua
      vec3 c=agua*(1.-f)+cieloEn(normalize(r))*f;
      float a=mix(.012,.05,1.-lejos), nh=max(dot(n,normalize(v+sol)),0.), k=nh*nh*(a-1.)+1.;     // brillo GGX del sol
      c+=colSol*3.4*f*min(a/(3.14159*k*k),60.)*.35*min(max(sol.y,0.)*3.,1.4);
      gl_FragColor=vec4(c,mix(.42,1.,clamp(f*1.6+smoothstep(2500.,9000.,d),0.,1.))); }`,
}));
mar.frustumCulled = false; escena.add(mar);

/* ---------- 5. Mundo abierto: relieve, ciudades, tráfico y bosques ----------
   Nada está guardado: todo sale de la semilla y de la posición, así que el mapa no tiene fin.
   Se crea por losetas alrededor de la cámara y se borra lo que queda atrás. 1 unidad = 1 metro. */
let SEM = 1;
const MANZANA = 120, CIUDAD_Y = 12, CELDA_CIUDAD = 11000;
const memoCiudad = new Map();
function ciudadDe(x, z) {                                  // hay una ciudad por cada celda del mapa
  const i = Math.round(x / CELDA_CIUDAD), j = Math.round(z / CELDA_CIUDAD), k = (i + 30000) * 65536 + j + 30000; let c = memoCiudad.get(k);
  if (!c) { const casa = !i && !j, a = s => azarFijo(i, j, SEM + s) - 0.5; c = { casa, x: casa ? 0 : i * CELDA_CIUDAD + a(1) * 3400, z: casa ? -500 : j * CELDA_CIUDAD + a(2) * 3400, R: casa ? 2600 : 1500 + (a(3) + 0.5) * 900 }; memoCiudad.set(k, c); }
  return c;
}
const PISTA = { x: -300, z: 4020, ancho: 30, largo: 1000, y: CIUDAD_Y };   // nuestra base aérea, al sur de la primera ciudad
const enBase = (x, z, m = 0) => abs(x - PISTA.x) < 560 + m && abs(z - PISTA.z) < 1250 + m;
const _t = { h: 0, c: 0, d: 0 };                           // altura, cuánto hay de ciudad y distancia al centro
function terrenoEn(x, z) {
  const c = ciudadDe(x, z), dx = x - c.x, dz = z - c.z, d = (hypot(dx, dz) + (ruido(x / 700, z / 700, SEM + 4) - 0.5) * 700) / c.R, llano = 1 - suave(0.98, 1.7, d);
  let h = CIUDAD_Y;
  if (llano < 1) {
    const cont = fractal(x / 6500, z / 6500, SEM + 11, 4), tierra = suave(0.40, 0.47, cont + llano * 0.2), monte = suave(0.50, 0.66, cont);
    h = -48 + tierra * (62 + 70 * fractal(x / 1100, z / 1100, SEM + 21, 3)); if (monte > 0) h += monte * (90 + 780 * crestas(x / 2300, z / 2300, SEM + 31, 5) ** 1.6);
    h = mezcla(h, CIUDAD_Y, llano);
  }
  if (abs(x - PISTA.x) < 2100 && abs(z - PISTA.z) < 5000) h = mezcla(h, min(h, CIUDAD_Y + 25), 1 - suave(0, 1, hypot(max(abs(x - PISTA.x) - 560, 0) / 1500, max(abs(z - PISTA.z) - 1250, 0) / 3700))), h = mezcla(h, CIUDAD_Y, 1 - suave(0, 1, hypot(max(abs(x - PISTA.x) - 560, 0) / 700, max(abs(z - PISTA.z) - 1250, 0) / 700)));
  // Un río cruza cada ciudad, y la primera además da al mar
  const cauce = abs(dz - 620 - 380 * sin(dx / 950)), largo = 1 - suave(c.R * 1.5, c.R * 2, abs(dx));
  if (cauce < 150 && largo > 0) h = mezcla(h, min(h, -28), (1 - suave(75, 135, cauce)) * largo);
  if (c.casa && x > 1200) h = mezcla(h, min(h, -48), suave(1750, 1990, x + (ruido(z / 420, 3, SEM) - 0.5) * 500) * (1 - suave(4200, 5450, x)) * (1 - suave(3900, 5450, abs(z))));
  _t.h = h; _t.d = d; _t.c = 1 - suave(0.86, 0.98, d); return _t;
}

// Manzanas: solares, torres y parques
const memoManzana = new Map(), VACIA = { cajas: [], max: 0, parque: false };
function manzana(i, j) {
  const k = (i + 32768) * 65536 + j + 32768; let m = memoManzana.get(k); if (m) return m;
  const x = (i + 0.5) * MANZANA, z = (j + 0.5) * MANZANA, t = terrenoEn(x, z), dist = t.d; m = VACIA;
  if (enBase(x, z)) {                                     // hangares, torre de control y depósitos
    const l = []; if (i === -1 && j > 30 && j < 36) l.push([x, z, 62, 56, 10, 29, 0.3, 4], [x, z, 40, 57, 29, 34, 0.3, 4], [x - 31.2, z, 1, 42, 10, 25, 0.1, 3]);
    if (i === -1 && j === 30) l.push([x, z, 12, 12, 10, 46, 0.2, 1], [x, z, 18, 18, 46, 53, 0.25, 0], [x, z, 1, 1, 53, 68, 0.2, 3]); if (i === -1 && (j === 37 || j === 29)) l.push([x - 20, z, 20, 30, 10, 18, 0.5, 3], [x + 18, z + 10, 26, 18, 10, 21, 0.4, 1]);
    m = { cajas: l, max: max(0, ...l.map(c => c[5])), parque: false, base: true }; memoManzana.set(k, m); return m;
  }
  if (t.c > 0.5 && t.h > 10 && [[-1, -1], [1, -1], [-1, 1], [1, 1]].every(([a, b]) => terrenoEn(x + a * 58, z + b * 58).h > 9)) {
    const r = sorteo(Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ SEM), centro = max(0, 1 - dist / 0.95); m = { cajas: [], max: 0, parque: azarFijo(i, j, SEM % 1000) < 0.08 };
    const caja = (cx, cz, w, d, y0, y1, tipo) => { m.cajas.push([cx, cz, w, d, y0, y1, r(), tipo]); m.max = max(m.max, y1); };
    // tipos: 0 vidrio, 1 hormigón, 2 ladrillo, 3 estructura
    const edificio = (cx, cz, w, d, alto) => {
      const tipo = alto > 95 ? (r() < 0.7 ? 0 : 1) : r() < 0.45 ? 1 : r() < 0.3 ? 0 : 2; let y = 2, resta = alto, n = alto > 130 ? 2 + floor(r() * 2) : 1;
      for (let q = 0; q < n; q++) { const h = q === n - 1 ? resta : resta * (0.45 + r() * 0.25); caja(cx, cz, w, d, y, CIUDAD_Y + alto - resta + h, tipo); resta -= h; y = CIUDAD_Y + alto - resta; if (q < n - 1) { w *= 0.7 + r() * 0.15; d *= 0.7 + r() * 0.15; } }
      const alt = CIUDAD_Y + alto; if (alto > 200) caja(cx, cz, 2.2, 2.2, alt, alt + 30 + r() * 45, 3);
      if (w > 14) { caja(cx + (r() - 0.5) * w * 0.4, cz + (r() - 0.5) * d * 0.4, w * 0.3, d * 0.3, alt, alt + 4 + r() * 3, 3); if (r() < 0.6) caja(cx - w * 0.28, cz + d * 0.25, 5, 7, alt, alt + 3, 3); }
    };
    if (!m.parque) {
      if (centro > 0.52) { const w = 48 + r() * 32, d = 48 + r() * 32, a = 70 + centro * 120 * r() + max(0, centro - 0.5) * 520 * r(); if (r() < 0.35) { edificio(x - 23, z, 36, 74, a); edificio(x + 23, z + 6, 34, 60, a * (0.4 + r() * 0.5)); } else edificio(x, z, w, d, a); }
      else for (const a of [-1, 1]) for (const b of [-1, 1]) if (r() < 0.93) { const l = centro < 0.17 ? 15 + r() * 12 : 28 + r() * 11; edificio(x + a * 21.5, z + b * 21.5, l, centro < 0.17 ? 15 + r() * 12 : 28 + r() * 11, centro < 0.17 ? 7 + r() * 9 : 14 + r() * 26 + centro * 110 * r()); }
    }
  }
  memoManzana.set(k, m); if (memoManzana.size > 30000) memoManzana.clear(); return m;
}

/* Losetas de terreno en dos detalles: grandes para lo lejano y pequeñas (16 por cada grande) cerca */
const GRANDE = 4800, CHICA = 1200, DIV = 30, FILA = DIV + 3, indices = [];
for (let j = 0; j < FILA - 1; j++) for (let i = 0; i < FILA - 1; i++) { const a = j * FILA + i; indices.push(a, a + FILA, a + 1, a + 1, a + FILA, a + FILA + 1); }
const indiceTerreno = new THREE.BufferAttribute(new Uint16Array(indices), 1), chicas = new Map(), grandes = new Map(), distritos = new Map();
const clave = (i, j) => (i + 30000) * 65536 + j + 30000;
function loseta(i, j, T) {
  const paso = T / DIV, x0 = i * T, z0 = j * T, n = FILA * FILA, H = new Float32Array(n), P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n); let mayor = -99;
  for (let b = 0, k = 0; b < FILA; b++) for (let a = 0; a < FILA; a++, k++) { const t = terrenoEn(x0 + (a - 1) * paso, z0 + (b - 1) * paso); H[k] = t.h; C[k] = t.c; mayor = max(mayor, t.h); }
  const L = { x0, z0, paso, H, malla: null }; if (mayor < -36) return L;
  for (let b = 0, k = 0; b < FILA; b++) for (let a = 0; a < FILA; a++, k++) {
    // La fila exterior se pliega hacia abajo: tapa las rendijas entre losetas de distinto detalle
    const ca = limitar(a, 1, DIV + 1), cb = limitar(b, 1, DIV + 1), q = cb * FILA + ca, dx = H[q - 1] - H[q + 1], dz = H[q - FILA] - H[q + FILA], l = 1 / hypot(dx, 2 * paso, dz);
    P.set([(ca - 1) * paso, H[q] - (q === k ? 0 : paso * 0.9), (cb - 1) * paso], k * 3); N.set([dx * l, 2 * paso * l, dz * l], k * 3); C[k] = C[q];
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('ciudad', new THREE.BufferAttribute(C, 1)); g.setIndex(indiceTerreno);
  L.malla = new THREE.Mesh(g, matTerreno); L.malla.position.set(x0, 0, z0); L.malla.receiveShadow = true; L.malla.visible = false; escena.add(L.malla); return L;
}
function suelo(x, z) {                                     // altura del terreno o del agua
  const L = chicas.get(clave(floor(x / CHICA), floor(z / CHICA))); if (!L) return max(0, terrenoEn(x, z).h);
  const u = (x - L.x0) / L.paso, v = (z - L.z0) / L.paso, i = min(floor(u), DIV - 1), j = min(floor(v), DIV - 1), a = u - i, b = v - j, k = (j + 1) * FILA + i + 1, H = L.H;
  return max(0, (H[k] * (1 - a) + H[k + 1] * a) * (1 - b) + (H[k + FILA] * (1 - a) + H[k + FILA + 1] * a) * b);
}
function obstaculo(x, z) {                                 // igual, pero contando la azotea si hay un edificio
  let h = suelo(x, z); if (h !== CIUDAD_Y && abs(h - CIUDAD_Y) > 2) return h;
  for (const c of manzana(floor(x / MANZANA), floor(z / MANZANA)).cajas) if (c[5] > h && abs(x - c[0]) < c[2] / 2 && abs(z - c[1]) < c[3] / 2) h = c[5]; return h;
}
const techo = (x, z) => max(suelo(x, z), manzana(floor(x / MANZANA), floor(z / MANZANA)).max);   // para que la IA esquive manzanas enteras

const matTerreno = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), uSem = { value: 1 };
matTerreno.onBeforeCompile = s => {
  s.uniforms.tCapas = { value: capasColor }; s.uniforms.tNormales = { value: capasNormal }; s.uniforms.sem = uSem; s.uniforms.t = uTiempo; s.uniforms.noche = uNoche; s.uniforms.mojado = uMojado; s.uniforms.dia = uDia;
  s.vertexShader = 'attribute float ciudad; varying vec3 vP,vN; varying float vC;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vP=(modelMatrix*vec4(position,1.)).xyz; vN=normal; vC=ciudad;');
  s.fragmentShader = `precision highp sampler2DArray; uniform sampler2DArray tCapas,tNormales; uniform int sem; uniform float t,noche,mojado,dia; varying vec3 vP,vN; varying float vC;
    float azarI(ivec2 p,int s){ uint h=uint(p.x*374761393+p.y*668265263+s*1274126177); h=(h^(h>>13))*1274126177u; return float(h^(h>>16))/4294967296.; }\n` + s.fragmentShader
    .replace('#include <map_fragment>', `
      vec3 luzE=vec3(0.); vec2 pB=vP.xz-vec2(${PISTA.x}.,${PISTA.z}.); bool base=abs(pB.x)<560.&&abs(pB.y)<1250.;
      vec3 gN=normalize(vN); vec2 uA=vP.xz/62.;
      float macro=texture(tCapas,vec3(vP.zx/930.,1.)).g*2.2, macro2=texture(tCapas,vec3(vP.xz/410.,2.)).r*1.6, cotaNieve=430.+macro2*90.;
      float wR=smoothstep(.84,.70,gN.y+(macro-.8)*.10), wS=smoothstep(9.,4.,vP.y+macro*2.), wN=smoothstep(cotaNieve,cotaNieve+70.,vP.y)*smoothstep(.45,.68,gN.y);
      wR=max(wR,smoothstep(320.,430.,vP.y)); wR*=1.-wN; wS*=1.-wR; float wH=max(0.,1.-wR-wS-wN);
      vec4 cc=texture(tCapas,vec3(uA,1.))*wH+texture(tCapas,vec3(uA,0.))*wS+texture(tCapas,vec3(uA,3.))*wN;
      vec4 nn=texture(tNormales,vec3(uA,1.))*wH+texture(tNormales,vec3(uA,0.))*wS+texture(tNormales,vec3(uA,3.))*wN;
      vec3 b=pow(abs(gN),vec3(4.)); b/=b.x+b.y+b.z; vec3 pR=vP/85.;
      vec4 rx=texture(tNormales,vec3(pR.zy,2.)), ry=texture(tNormales,vec3(pR.xz,2.)), rz=texture(tNormales,vec3(pR.xy,2.));
      vec4 cR=texture(tCapas,vec3(pR.zy,2.))*b.x+texture(tCapas,vec3(pR.xz,2.))*b.y+texture(tCapas,vec3(pR.xy,2.))*b.z;
      cR.rgb*=mix(vec3(1.08,.96,.88),vec3(.88,.92,.98),smoothstep(.3,.9,fract(vP.y/75.+macro2*.6)));
      cc+=cR*wR;
      vec3 dR=vec3(0.,rx.y*2.-1.,rx.x*2.-1.)*b.x+vec3(ry.x*2.-1.,0.,ry.y*2.-1.)*b.y+vec3(rz.x*2.-1.,rz.y*2.-1.,0.)*b.z;
      vec3 pN=normalize(gN+vec3(nn.x*2.-(wH+wS+wN),0.,nn.y*2.-(wH+wS+wN))*.8+dR*wR*1.1);
      float pAO=nn.a+(rx.a*b.x+ry.a*b.y+rz.a*b.z)*wR, pRug=cc.a;
      diffuseColor.rgb=pow(cc.rgb,vec3(2.2))*mix(.72,1.2,clamp(macro*.55,0.,1.));
      { // Campos de cultivo en los llanos, con lindes
        vec2 q=mat2(.92,.39,-.39,.92)*vP.xz/vec2(310.,190.); q.x+=floor(q.y)*.37; ivec2 id=ivec2(floor(q)); vec2 f=abs(fract(q)-.5); float r=azarI(id,7);
        float campo=wH*smoothstep(.975,.992,gN.y)*smoothstep(110.,70.,vP.y)*(base?0.:1.)*(1.-vC)*step(.35,azarI(id/5,9));
        vec3 col=r<.3?vec3(.33,.25,.09):r<.55?vec3(.12,.19,.045):r<.8?vec3(.19,.24,.07):vec3(.17,.105,.06); col*=.85+.3*sin(q.y*190.)*.4*smoothstep(1.2,.2,fwidth(q.y*190.));
        diffuseColor.rgb=mix(diffuseColor.rgb,mix(col,vec3(.05,.085,.025),smoothstep(.484,.492,max(f.x,f.y))),campo*.85); }
      if(vC>.4&&vP.y>3.){ // Calles, aceras, líneas y parques
        vec2 q=vP.xz/${MANZANA}.; ivec2 id=ivec2(floor(q)); vec2 f=abs(fract(q)-.5)*${MANZANA}.; float e=60.-max(f.x,f.y), o=min(f.x,f.y), w=max(fwidth(vP.x),fwidth(vP.z));
        bool parque=azarI(id,sem)<.08; float grano=texture(tNormales,vec3(vP.xz/19.,2.)).x;
        vec3 calle=vec3(.040,.041,.045)*(.8+.5*grano), acera=vec3(.24,.23,.215)*(.85+.3*grano), lote=parque?diffuseColor.rgb*.8:vec3(.15,.145,.135)*(.8+.4*grano);
        float cruce=60.-o, visto=smoothstep(1.6,.3,w);
        float raya=smoothstep(.45,.2,abs(e-.55))+step(.5,fract(o/12.))*smoothstep(.4,.2,abs(e-6.5)); float cebra=step(13.5,cruce)*step(cruce,17.5)*step(.5,fract(e/2.2))*step(e,12.);
        calle=mix(calle,vec3(.5),clamp(raya*step(13.,cruce)+cebra,0.,1.)*visto*.8);
        vec3 c=mix(calle,acera,smoothstep(-.3,.3,e-13.)); c=mix(c,lote,smoothstep(-.4,.4,e-17.));
        diffuseColor.rgb=mix(diffuseColor.rgb,c,smoothstep(.4,.55,vC)); pN=normalize(mix(pN,vec3(0.,1.,0.),parque&&e>17.?0.:.85)); pAO=mix(.55,1.,parque?1.:smoothstep(0.,30.,abs(vP.y-12.)+18.)); pRug=e<13.?.62:.85;
        float farola=exp(-pow(mod(o,30.)-15.,2.)*.012)*smoothstep(26.,9.,e)+.10*smoothstep(30.,5.,e); luzE=vec3(1.,.56,.22)*farola*noche*.32*smoothstep(.4,.55,vC); }
      if(base){ // Pista, calle de rodaje y plataforma
        vec2 a=abs(pB); float w=max(fwidth(vP.x),fwidth(vP.z)), visto=smoothstep(3.,.6,w), grano=texture(tNormales,vec3(vP.xz/23.,2.)).x; vec3 c=diffuseColor.rgb; float duro=0.;
        if(pB.x>30.&&pB.x<340.){ bool plat=pB.x>130.&&a.y<480., rod=abs(pB.x-120.)<11.&&a.y<800.||pB.x<120.&&(abs(a.y-790.)<11.||a.y<11.);
          if(plat){ duro=1.; vec2 q=abs(fract(vP.xz/12.)-.5); c=vec3(.21,.205,.195)*(.8+.35*grano)*mix(1.,.75,step(.485,max(q.x,q.y))*visto); }
          if(rod){ duro=1.; c=mix(vec3(.10,.10,.105)*(.8+.4*grano),vec3(.55,.38,.03),(pB.x>108.?smoothstep(.5,.2,abs(pB.x-120.)):smoothstep(.5,.2,min(abs(a.y-790.),a.y)))*visto); } }
        if(a.x<33.&&a.y<1020.){ duro=1.; c=vec3(.055,.056,.06)*(.75+.5*grano); c*=1.-.45*exp(-a.x*a.x/60.)*smoothstep(520.,700.,a.y)*smoothstep(960.,860.,a.y);
          float raya=step(a.x,.7)*step(fract(vP.z/50.),.6)*step(a.y,930.)+step(abs(a.x-28.),.6)+step(abs(a.y-975.),16.)*step(.5,fract(pB.x/5.))*step(a.x,26.)+step(abs(a.y-800.),24.)*step(abs(a.x-11.),3.5);
          c=mix(c,vec3(.62),clamp(raya,0.,1.)*mix(.35,.85,visto)); }
        diffuseColor.rgb=c; if(duro>.5){ pN=normalize(mix(pN,vec3(0.,1.,0.),.88)); pAO=1.; pRug=.7; }
        vec2 l=vec2(abs(a.x-32.),abs(fract(vP.z/40.)-.5)*40.); vec2 fw=vec2(fwidth(vP.x),fwidth(vP.z)), rl=max(vec2(.9),fw*vec2(1.1,.9)); luzE+=vec3(1.,.85,.55)*step(a.y,1010.)*smoothstep(1.,.4,length(l/rl))*(.7+noche*2.5)*mix(1.,.2,smoothstep(6.,24.,fw.y));
        vec2 u=vec2(abs(fract(pB.x/6.)-.5)*6.,abs(a.y-1008.)); luzE+=vec3(.1,1.,.35)*step(a.x,31.)*smoothstep(1.,.4,length(u/rl))*(.8+noche*2.);
        luzE+=vec3(1.,.7,.4)*noche*.16*smoothstep(260.,120.,abs(pB.x-230.))*smoothstep(560.,380.,a.y)*step(100.,pB.x); }
      diffuseColor.rgb*=mix(.55,1.,smoothstep(0.,4.,vP.y));`)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(mix(pRug,.16,mojado*smoothstep(.9,.99,pN.y)*(vC>.4||base&&abs(vP.y-12.)<.1&&pRug<.71?1.:0.)),.05,1.);')
    .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(pN,0.)).xyz);')
    .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse*=pAO; reflectedLight.indirectSpecular*=pAO*.6;')
    // Bajo el agua: del turquesa de la orilla al azul profundo, con espuma en el borde
    .replace('gl_FragColor = vec4( outgoingLight, diffuseColor.a );', `
      outgoingLight+=luzE*(base?vec3(1.):diffuseColor.rgb*5.+.04);
      if(vP.y<.6){ float p=clamp(-vP.y/34.,0.,1.); vec3 f=mix(vec3(.10,.40,.36),FONDO,pow(p,.55)); f+=vec3(1.7)*smoothstep(-3.2,-.4,vP.y+1.1*sin(vP.y*2.2-t*1.3)+macro-.8); f*=dia; outgoingLight=mix(f,outgoingLight,smoothstep(-.2,.6,vP.y)); }
      gl_FragColor = vec4( outgoingLight, diffuseColor.a );`.replace('FONDO', FONDO_MAR));
};

// Edificios: una caja repetida miles de veces; la fachada se dibuja en el shader
const cajaUnidad = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const matEdificio = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, envMapIntensity: 1.15 });
matEdificio.onBeforeCompile = s => {
  s.uniforms.noche = uNoche; s.uniforms.mojado = uMojado;
  s.vertexShader = 'attribute vec3 dim; attribute vec2 info; varying vec2 vF; varying vec3 vI; varying float vTecho;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    vF=abs(normal.y)>.5?position.xz*dim.xz:vec2((abs(normal.x)>.5?position.z*dim.z:position.x*dim.x),position.y*dim.y); vTecho=step(.5,normal.y);
    vI=vec3(info,(instanceMatrix*vec4(position,1.)).y); vF.x+=vTecho>.5?0.:(abs(normal.x)>.5?dim.z:dim.x)*.5;`);
  s.fragmentShader = `uniform float noche,mojado; varying vec2 vF; varying vec3 vI; varying float vTecho; float azarF(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }\n` + s.fragmentShader
    .replace('#include <map_fragment>', `
      float tipo=floor(vI.y+.5), sm=vI.x, vid=0., encendida=0.; vec3 pared; vec2 paso=tipo<.5?vec2(2.4,3.9):tipo<1.5?vec2(3.6,3.7):vec2(3.1,3.3);
      vec2 g=vF/paso, c=fract(g), id=floor(g), w=fwidth(g); float lejos=smoothstep(.5,1.5,max(w.x,w.y)), hz=azarF(id+floor(sm*991.));
      vec3 tinte=mix(mix(vec3(.03,.08,.12),vec3(.07,.13,.15),fract(sm*8.9)),mix(vec3(.10,.12,.11),vec3(.13,.09,.06),step(.8,fract(sm*7.3))),step(.5,fract(sm*3.7)));
      if(tipo<.5){ pared=vec3(.16,.17,.18)*(.6+sm*.8); float m=smoothstep(.0,.05,c.x-.03)*smoothstep(.0,.05,.97-c.x)*smoothstep(.0,.04,c.y-.17); vid=mix(m,.80,lejos); }
      else if(tipo<1.5){ pared=mix(mix(vec3(.46,.42,.36),vec3(.20,.21,.23),fract(sm*5.1)),vec3(.50,.50,.48),step(.75,fract(sm*2.9))); vec2 a=step(vec2(.2,.28),c)*step(c,vec2(.8,.82)); vid=mix(a.x*a.y,.33,lejos); if(fract(sm*9.7)>.6) vid=mix(a.y*step(.04,c.x),.5,lejos); }
      else if(tipo<2.5){ pared=mix(vec3(.30,.13,.08),vec3(.46,.36,.25),step(.5,fract(sm*4.3)))*(.85+.3*azarF(floor(vF*vec2(2.,5.)))*(1.-lejos)); vec2 a=step(vec2(.3,.3),c)*step(c,vec2(.72,.78)); vid=mix(a.x*a.y,.2,lejos); }
      else if(tipo<3.5) pared=vec3(.20,.20,.21);
      else pared=vec3(.42,.46,.44)*(.8+.2*step(.5,fract(vF.x/1.6)));
      if(vTecho>.5){ vid=0.; pared=mix(vec3(.17,.165,.16),vec3(.33,.32,.30),fract(sm*6.1))*(.8+.4*azarF(floor(vF/2.5))); }
      encendida=vid*mix(step(mix(.94,.58,noche),hz),mix(.05,.13,noche),lejos)*step(vTecho,.5);
      diffuseColor.rgb=mix(pared,tinte,vid);`)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=mix(mix(.85,.3,mojado*vTecho),.10+.10*sm,vid);')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=vid*.35;')
    .replace('#include <normal_fragment_maps>', 'normal=normalize(normal+vid*(1.-lejos)*(vec3(azarF(id+3.),azarF(id+7.),azarF(id+11.))-.5)*.05);')
    .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=encendida*mix(vec3(1.5,.85,.38),vec3(1.1,1.1,.95),step(.7,azarF(id+5.)))*mix(.6,.42,noche); if(tipo>2.5&&tipo<3.5&&vI.z>95.) totalEmissiveRadiance+=vec3(1.,.04,.02)*noche*1.5*step(fract(vI.z/38.),.06);')
    .replace('#include <aomap_fragment>', 'float calle=mix(.42,1.,smoothstep(8.,75.,vI.z)); reflectedLight.indirectDiffuse*=calle; reflectedLight.indirectSpecular*=mix(.5,1.,calle)*mix(1.,2.6,vid);');
};
const geoArbol = (() => {                                  // un árbol: tronco y copa irregular
  const pos = [], nor = [], col = [];
  const pieza = (g, c) => { g = g.index ? g.toNonIndexed() : g; const p = g.attributes.position, n = g.attributes.normal; for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i) + 0.25, n.getZ(i)); const s = 0.6 + 0.6 * limitar(p.getY(i) / 13, 0, 1); col.push(c.r * s, c.g * s, c.b * s); } };
  pieza(new THREE.CylinderGeometry(0.3, 0.5, 5, 5, 1, true).translate(0, 1.5, 0), lineal(0x5a4030));
  for (const [x, y, z, r] of [[0, 7.5, 0, 3.7], [1.8, 6, 1, 2.5], [-1.6, 6.4, -1.2, 2.6]]) { const g = new THREE.IcosahedronGeometry(r, 1), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const k = 0.85 + 0.3 * azarFijo(Math.round(p.getX(i) * 9), Math.round(p.getZ(i) * 9 + p.getY(i) * 31), 1); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 1.1, p.getZ(i) * k); } pieza(g.translate(x, y, z), lineal(0x4c6a2c)); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); return g;
})(), matArbol = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
// Tráfico: cada coche se mueve solo en la GPU, con sus luces
const geoCoche = new THREE.BoxGeometry(4.6, 1.5, 2).translate(0, 0.9, 0), matCoche = new THREE.ShaderMaterial({
  uniforms: { t: uTiempo, dia: uDia }, vertexShader: `attribute vec4 ruta; attribute vec3 tono; uniform float t,dia; varying vec3 c; void main(){
    float s=mod(ruta.y+t*ruta.z,${CHICA}.), o=sign(ruta.z); vec3 p=position; p.x*=o; p.z*=o; p=ruta.w<.5?vec3(s+p.x,p.y,ruta.x+p.z):vec3(ruta.x-p.z,p.y,s+p.x);
    float punta=normal.x; c=tono*(.35+.65*max(normal.y,0.)+.2)*.9*dia; if(punta>.5) c=vec3(6.,5.2,3.8); if(punta<-.5) c=vec3(3.5,.12,.06);
    gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`, fragmentShader: 'varying vec3 c; void main(){ gl_FragColor=vec4(c,1.); }',
});
function distrito(i, j) {                                  // contenido de una loseta pequeña: edificios, puentes, tráfico y árboles
  const x0 = i * CHICA, z0 = j * CHICA, D = { mallas: [], cerca: [], x: x0 + CHICA / 2, z: z0 + CHICA / 2 }, r = sorteo(Math.imul(i, 83492791) ^ Math.imul(j, 19349663) ^ SEM), cajas = [], arb = [];
  let calles = 0; const n = CHICA / MANZANA, c = ciudadDe(D.x, D.z), urbano = hypot(D.x - c.x, D.z - c.z) < c.R * 1.15 + CHICA || enBase(D.x, D.z, CHICA);
  if (urbano) for (let b = 0; b < n; b++) for (let a = 0; a < n; a++) {
    const I = i * n + a, J = j * n + b, m = manzana(I, J); cajas.push(...m.cajas); if (m.max || m.parque) calles++;
    const mx = (I + 0.5) * MANZANA, mz = (J + 0.5) * MANZANA;
    if (m.parque) for (let q = 0; q < 26; q++) arb.push([mx + (r() - 0.5) * 80, mz + (r() - 0.5) * 80, 0.7 + r() * 0.7]);
    else if (m.max && !m.base) for (let q = -2; q < 3; q++) if (r() < 0.6) arb.push([mx + q * 17, mz + 45 * (r() < 0.5 ? -1 : 1), 0.5 + r() * 0.2]);
    // Puentes en una de cada cuatro avenidas
    if (I % 4 === 0) { const px = I * MANZANA, rz = c.z + 620 + 380 * sin((px - c.x) / 950); if (floor(rz / MANZANA) === J && terrenoEn(px, rz - 170).c > 0.5 && terrenoEn(px, rz - 170).h > 9 && terrenoEn(px, rz + 170).h > 9) { cajas.push([px, rz, 24, 330, 12, 15, 0.4, 3]); for (const s of [-60, 60]) for (const l of [-12, 12]) cajas.push([px + l, rz + s, 4, 5, -30, 62, 0.6, 3]); for (const s of [-60, 60]) cajas.push([px, rz + s, 24, 4, 52, 56, 0.6, 3]); } }
  }
  if (cajas.length) {
    const g = cajaUnidad.clone(), dim = new Float32Array(cajas.length * 3), info = new Float32Array(cajas.length * 2), M = new THREE.InstancedMesh(g, matEdificio, cajas.length), o = new THREE.Matrix4();
    cajas.forEach(([x, z, w, d, y0, y1, s, t], k) => { o.makeScale(w, y1 - y0, d).setPosition(x - x0, y0, z - z0); M.setMatrixAt(k, o); dim.set([w, y1 - y0, d], k * 3); info.set([s, t], k * 2); });
    g.setAttribute('dim', new THREE.InstancedBufferAttribute(dim, 3)); g.setAttribute('info', new THREE.InstancedBufferAttribute(info, 2)); M.position.set(x0, 0, z0); M.castShadow = M.receiveShadow = true; M.frustumCulled = false; D.mallas.push(M);
  }
  if (calles === n * n) {
    const q = 170, ruta = new Float32Array(q * 4), tono = new Float32Array(q * 3), g = new THREE.InstancedBufferGeometry(); g.index = geoCoche.index; g.setAttribute('position', geoCoche.attributes.position); g.setAttribute('normal', geoCoche.attributes.normal);
    for (let k = 0; k < q; k++) { const s = r() < 0.5 ? -1 : 1, eje = r() < 0.5 ? 0 : 1, carril = (r() < 0.5 ? 3.6 : 9) * s * (eje ? -1 : 1); ruta.set([floor(r() * n) * MANZANA + (r() < 2 ? carril : 0), r() * CHICA, s * (9 + r() * 9), eje], k * 4); const t = r(); tono.set(t < 0.3 ? [0.5, 0.5, 0.5] : t < 0.55 ? [0.03, 0.03, 0.04] : t < 0.7 ? [0.4, 0.03, 0.02] : t < 0.85 ? [0.03, 0.08, 0.25] : [0.55, 0.4, 0.04], k * 3); }
    g.setAttribute('ruta', new THREE.InstancedBufferAttribute(ruta, 4)); g.setAttribute('tono', new THREE.InstancedBufferAttribute(tono, 3)); g.instanceCount = q;
    const M = new THREE.Mesh(g, matCoche); M.position.set(x0, CIUDAD_Y, z0); M.frustumCulled = false; D.cerca.push(M);
  }
  for (let q = 0; q < 900 && arb.length < 420; q++) { const x = x0 + r() * CHICA, z = z0 + r() * CHICA; if (ruido(x / 260, z / 260, SEM + 50) < 0.56) continue; const t = terrenoEn(x, z); if (enBase(x, z, 30) || t.c > 0.05 || t.h < 7 || t.h > 330) continue; arb.push([x, z, 0.8 + r() * 0.8, t.h]); }
  if (arb.length) {
    const M = new THREE.InstancedMesh(geoArbol, matArbol, arb.length), o = new THREE.Object3D(), t = new THREE.Color();
    arb.forEach(([x, z, e, y = CIUDAD_Y], k) => { o.position.set(x - x0, y - 0.5, z - z0); o.rotation.y = r() * 6.3; o.scale.set(e, e * (0.85 + r() * 0.4), e); o.updateMatrix(); M.setMatrixAt(k, o.matrix); const b = 0.65 + r() * 0.6; M.setColorAt(k, t.setRGB(b * (0.85 + r() * 0.45), b, b * 0.85)); });
    M.position.set(x0, 0, z0); M.castShadow = true; M.frustumCulled = false; D.cerca.push(M);
  }
  for (const m of [...D.mallas, ...D.cerca]) escena.add(m); return D;
}
function quitar(m) { escena.remove(m); if (m.geometry !== geoArbol) m.geometry.dispose(); if (m.isInstancedMesh) m.dispose(); }
let cola = [], turno = 0;
function planear(px, pz) {                                 // decide qué hace falta crear y qué sobra
  const VER = 21000, CERCA_T = 5200, q = CALIDADES[ajustes.nivel], hacer = [], lejosDe = (x, z, T) => hypot(max(abs(px - x) - T / 2, 0), max(abs(pz - z) - T / 2, 0));
  const I = floor(px / GRANDE), J = floor(pz / GRANDE), R = ceil(VER / GRANDE);
  for (let j = J - R; j <= J + R; j++) for (let i = I - R; i <= I + R; i++) {
    const d = lejosDe((i + 0.5) * GRANDE, (j + 0.5) * GRANDE, GRANDE); if (d > VER) continue; if (!grandes.has(clave(i, j))) hacer.push([d + 500, 'g', i, j]);
    if (d < CERCA_T * 0.55) for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) { const u = i * 4 + a, v = j * 4 + b; if (!chicas.has(clave(u, v))) hacer.push([d, 'c', u, v]); }
  }
  const u0 = floor(px / CHICA), v0 = floor(pz / CHICA), rd = ceil(q.ciudad / CHICA);
  for (let v = v0 - rd; v <= v0 + rd; v++) for (let u = u0 - rd; u <= u0 + rd; u++) { const d = lejosDe((u + 0.5) * CHICA, (v + 0.5) * CHICA, CHICA); if (d > q.ciudad || distritos.has(clave(u, v))) continue; const c = ciudadDe((u + 0.5) * CHICA, (v + 0.5) * CHICA); if (d > 3600 && hypot((u + 0.5) * CHICA - c.x, (v + 0.5) * CHICA - c.z) > c.R + CHICA) continue; hacer.push([d, 'd', u, v]); }
  cola = hacer.sort((a, b) => b[0] - a[0]);                // se saca del final: lo más cercano primero
  for (const [k, L] of grandes) if (lejosDe(L.x0 + GRANDE / 2, L.z0 + GRANDE / 2, GRANDE) > VER + 3000) { if (L.malla) quitar(L.malla); grandes.delete(k); }
  for (const [k, L] of chicas) if (lejosDe(L.x0 + CHICA / 2, L.z0 + CHICA / 2, CHICA) > CERCA_T + 3500) { if (L.malla) quitar(L.malla); chicas.delete(k); }
  for (const [k, D] of distritos) { const d = lejosDe(D.x, D.z, CHICA); if (d > q.ciudad + 2500) { [...D.mallas, ...D.cerca].forEach(quitar); distritos.delete(k); } else for (const m of D.cerca) m.visible = d < q.detalle; }
}
function crear([, tipo, i, j]) {
  const k = clave(i, j); if (tipo === 'd') { if (!distritos.has(k)) distritos.set(k, distrito(i, j)); return; }
  const M = tipo === 'g' ? grandes : chicas; if (!M.has(k)) M.set(k, loseta(i, j, tipo === 'g' ? GRANDE : CHICA));
}
function mostrar() {                                       // las pequeñas sustituyen a la grande cuando están las 16
  for (const L of grandes.values()) {
    const i = Math.round(L.x0 / GRANDE), j = Math.round(L.z0 / GRANDE), s = []; for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) { const c = chicas.get(clave(i * 4 + a, j * 4 + b)); if (c) s.push(c); }
    const listas = s.length === 16; if (L.malla) L.malla.visible = !listas; for (const c of s) if (c.malla) c.malla.visible = listas;
  }
}
function actualizarMundo(todo) {
  const p = camara.position; if (todo || turno++ % 15 === 0) { planear(p.x, p.z); }
  const fin = performance.now() + (todo ? 1e9 : 3); let algo = todo; while (cola.length && performance.now() < fin) { crear(cola.pop()); algo = true; } if (algo) mostrar();
}
function generarMapa(semilla) {
  for (const M of [grandes, chicas]) { for (const L of M.values()) if (L.malla) quitar(L.malla); M.clear(); }
  for (const D of distritos.values()) [...D.mallas, ...D.cerca].forEach(quitar); distritos.clear(); memoCiudad.clear(); memoManzana.clear();
  SEM = 1 + semilla % 100000; uSem.value = SEM % 1000; camara.position.set(0, 520, 2100); actualizarMundo(true);
}
function ciudadCercana(x, z) { let m = null, d = 1e9; for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) { const c = ciudadDe(x + a * CELDA_CIUDAD, z + b * CELDA_CIUDAD), e = hypot(c.x - x, c.z - z); if (e < d) { d = e; m = c; } } return { x: m.x, z: m.z, d }; }

/* ---------- 6. Nubes volumétricas ---------- */
let ruido3D;
{
  const T = 64, d = new Uint8Array(T * T * T * 2), R = new Float32Array(T * T * T), r = sorteo(91); let mn = 9, mx = -9;
  const puntos = f => Float32Array.from({ length: f * f * f * 3 }, r), rejillas = [4, 8, 16].map(f => [f, puntos(f)]), valores = [4, 8, 16].map(f => [f, Float32Array.from({ length: f * f * f }, r)]);
  function celular(x, y, z, f, P) {                        // ruido de Worley repetible
    x *= f; y *= f; z *= f; const i = floor(x), j = floor(y), k = floor(z); let m = 9;
    for (let c = -1; c < 2; c++) for (let b = -1; b < 2; b++) for (let a = -1; a < 2; a++) {
      const q = (((k + c + f) % f * f + (j + b + f) % f) * f + (i + a + f) % f) * 3, X = i + a + P[q] - x, Y = j + b + P[q + 1] - y, Z = k + c + P[q + 2] - z, e = X * X + Y * Y + Z * Z; if (e < m) m = e;
    }
    return 1 - min(1, sqrt(m));
  }
  function valor(x, y, z, f, P) {
    x *= f; y *= f; z *= f; const i = floor(x), j = floor(y), k = floor(z), s = t => t * t * (3 - 2 * t), u = s(x - i), v = s(y - j), w = s(z - k), g = (a, b, c) => P[((k + c) % f * f + (j + b) % f) * f + (i + a) % f];
    return mezcla(mezcla(mezcla(g(0, 0, 0), g(1, 0, 0), u), mezcla(g(0, 1, 0), g(1, 1, 0), u), v), mezcla(mezcla(g(0, 0, 1), g(1, 0, 1), u), mezcla(g(0, 1, 1), g(1, 1, 1), u), v), w);
  }
  for (let k = 0, i = 0; k < T; k++) for (let j = 0; j < T; j++) for (let h = 0; h < T; h++, i++) {
    const x = h / T, y = j / T, z = k / T, w = rejillas.map(([f, P]) => celular(x, y, z, f, P)), v = valores.map(([f, P]) => valor(x, y, z, f, P));
    R[i] = (v[0] * 0.55 + v[1] * 0.3 + v[2] * 0.15) * 0.55 + (w[0] * 0.6 + w[1] * 0.4) * 0.45; mn = min(mn, R[i]); mx = max(mx, R[i]); d[i * 2 + 1] = byte(w[1] * 0.6 + w[2] * 0.4);
  }
  for (let i = 0; i < R.length; i++) d[i * 2] = byte((R[i] - mn) / (mx - mn));
  ruido3D = new THREE.DataTexture3D(d, T, T, T); ruido3D.format = THREE.RGFormat; ruido3D.internalFormat = 'RG8'; ruido3D.type = THREE.UnsignedByteType; ruido3D.minFilter = ruido3D.magFilter = THREE.LinearFilter;
  ruido3D.wrapS = ruido3D.wrapT = ruido3D.wrapR = THREE.RepeatWrapping; ruido3D.unpackAlignment = 1; ruido3D.needsUpdate = true;
}
const GLSL_NUBE = `
  precision highp sampler3D; uniform sampler3D tRuido; uniform float t,cob0; const float BASE=640., GROSOR=560.;
  float cobertura(vec2 p){ return smoothstep(.40-cob0,.78-cob0,texture(tRuido,vec3((p+t*vec2(14.,6.))/7600.,.37)).r); }
  float densidad(vec3 p,bool fino){
    float h=(p.y-BASE)/GROSOR; if(h<=0.||h>=1.) return 0.;
    float cob=cobertura(p.xz); if(cob<.02) return 0.;
    vec3 q=p+vec3(t*14.,0.,t*6.);
    float d=texture(tRuido,q/vec3(1700.,1250.,1700.)).r*smoothstep(0.,.10,h)*(1.-smoothstep(.25,1.,h))+cob*.86-1.02+.18*cob;
    if(fino&&d>0.) d-=texture(tRuido,q/410.).g*.34*(1.-min(d*1.6,1.))+texture(tRuido,q/130.).g*.07;
    return clamp(d*3.2,0.,1.); }`;
const uVista = { ojo: { value: new THREE.Vector3() }, invVP: { value: new THREE.Matrix4() }, tProf: { value: null } };
const GLSL_VISTA = `varying vec2 uv0; uniform vec3 ojo; uniform mat4 invVP; uniform sampler2D tProf;
  float azarP(vec2 p){ return fract(52.9829189*fract(dot(p,vec2(.06711056,.00583715)))); }
  vec3 mundo(vec2 uv,float z){ vec4 p=invVP*vec4(vec3(uv,z)*2.-1.,1.); return p.xyz/p.w+ojo; }`;
const matNubes = nuevoPase({ ...uVista, tCielo: uCielo, niebla: uNiebla, dia: uDia, tRuido: { value: ruido3D }, t: uTiempo, cob0: uCob, sol: uSol, colSol: uColSol, pasos: { value: 28 }, pasosLuz: { value: 3 } }, `
  ${GLSL_VISTA} ${GLSL_CIELO} ${GLSL_NUBE} uniform vec3 sol,colSol; uniform int pasos,pasosLuz;
  float hg(float m,float g){ return (1.-g*g)/pow(1.+g*g-2.*g*m,1.5)*.0796; }
  void main(){
    float z=texture2D(tProf,uv0).x; vec3 w=mundo(uv0,z), d=w-ojo; float fin=z>=1.?1e9:length(d); d=normalize(mundo(uv0,1.)-ojo);
    gl_FragColor=vec4(0.,0.,0.,1.);
    float a=(BASE-ojo.y)/d.y, b=(BASE+GROSOR-ojo.y)/d.y, t0=max(min(a,b),0.), t1=min(min(max(a,b),fin),14000.);
    if(t1<=t0||abs(d.y)<1e-5) return;
    float mu=dot(d,sol), fase=mix(hg(mu,.72),hg(mu,-.15),.45)+.03, T=1., peso=0., dist=0., j=azarP(gl_FragCoord.xy), antes=t0; vec3 L=vec3(0.);
    vec3 alto=cieloEn(vec3(0.,1.,0.))*1.6+.03*dia, bajo=cieloEn(normalize(vec3(-sol.x,.12,-sol.z)))*.55;
    for(int i=0;i<pasos;i++){
      float f=(float(i)+1.)/float(pasos), sig=t0+(t1-t0)*pow(f,1.6), ds=sig-antes; vec3 p=ojo+d*(antes+ds*j); antes=sig;
      float n=densidad(p,true); if(n<=.003) continue;
      float tau=0., pl=34.; vec3 q=p; for(int k=0;k<pasosLuz;k++){ q+=sol*pl; tau+=densidad(q,false)*pl; pl*=1.9; }
      tau*=.032; float h=(p.y-BASE)/GROSOR;
      vec3 luz=colSol*30.*fase*(exp(-tau)+.22*exp(-tau*.25))*(1.-.6*exp(-n*7.))+mix(bajo*.7,alto,h)*.62;
      float Ti=exp(-n*.026*ds); L+=T*(1.-Ti)*luz; peso+=T*(1.-Ti); dist+=T*(1.-Ti)*distance(p,ojo); T*=Ti; if(T<.02){ T=0.; break; }
    }
    if(peso>0.) L=aire(L,d,dist/peso,900.,1.-T);
    gl_FragColor=vec4(L,T); }`);

/* ---------- 7. Partículas en GPU ----------
   La CPU solo escribe cada partícula al nacer. El shader calcula después su
   posición, roce, gravedad, turbulencia, tamaño y color a partir de la edad. */
const NP = 32768, CAMPOS = 16, datosP = new Float32Array(NP * CAMPOS), bufP = new THREE.InterleavedBuffer(datosP, CAMPOS); bufP.setUsage(THREE.DynamicDrawUsage);
let sigP = 0, iniP = 0, nuevasP = 0, relojP = 100;
const geoP = new THREE.BufferGeometry(); [['position', 3, 0], ['nace', 1, 3], ['vel', 4, 4], ['col', 4, 8], ['tam', 4, 12]].forEach(([n, k, o]) => geoP.setAttribute(n, new THREE.InterleavedBufferAttribute(bufP, k, o)));
const matP = new THREE.ShaderMaterial({
  transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  uniforms: { t: { value: 0 }, alto: { value: 800 }, res: { value: new THREE.Vector2() }, tProf: uVista.tProf, tHumo: { value: texHumo }, sol: uSol, colSol: uColSol, tCielo: uCielo, niebla: uNiebla, dia: uDia },
  vertexShader: `attribute float nace; attribute vec4 vel,col,tam; uniform float t,alto; uniform vec3 sol; varying vec4 c; varying vec4 q; varying vec3 solV;
    vec3 remolino(vec3 p){ return vec3(sin(p.y*1.3+p.z*.7)+cos(p.z*2.1),sin(p.z*1.1+p.x*.9)+cos(p.x*1.9),sin(p.x*1.2+p.y*.8)+cos(p.y*2.3)); }
    void main(){
      float e=t-nace, k=e/max(vel.w,.001);
      if(e<0.||k>=1.){ gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=0.; return; }
      float humo=1.-step(.5,tam.z), chispa=step(1.5,tam.z), roce=mix(1.4,.7,chispa);
      vec3 p=position+vel.xyz*(1.-exp(-roce*e))/roce;
      p.y-=chispa*45.*e*e; p+=humo*(remolino(p*.035+tam.w*2.+t*.25)*2.2*e+vec3(5.,3.,2.)*e);
      vec4 v=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*v;
      float s=mix(tam.x,tam.y,sqrt(k)); gl_PointSize=clamp(s*alto/max(-v.z,1.),1.,alto*.7); if(-v.z<6.) gl_Position=vec4(2.,2.,2.,1.);
      c=vec4(col.rgb,col.a*(1.-k)*smoothstep(3.,16.,-v.z)); q=vec4(tam.w,k,-v.z,s); solV=(viewMatrix*vec4(sol,0.)).xyz; c.a*=step(0.,1.); }`,
  fragmentShader: `varying vec4 c,q; varying vec3 solV; uniform sampler2D tProf,tHumo; uniform vec2 res; uniform vec3 colSol; ${GLSL_CIELO}
    varying float nada;
    void main(){ vec2 p=gl_PointCoord*2.-1.; float r=length(p); if(r>1.) discard; p.y=-p.y;
      float z=texture2D(tProf,gl_FragCoord.xy/res).x, zl=${(CERCA * LEJOS).toFixed(1)}/(${LEJOS.toFixed(1)}-z*${(LEJOS - CERCA).toFixed(1)});
      float blando=clamp((zl-q.z)/max(q.w*.35,.6)+.5,0.,1.); if(blando<=0.) discard;
      BRILLO }`,
});
// tam.z distingue humo (0), fuego (1) y chispas (2)
matP.vertexShader = matP.vertexShader.replace('varying vec3 solV;', 'varying vec3 solV; varying float tipo;').replace('c.a*=step(0.,1.);', 'tipo=tam.z;');
matP.fragmentShader = matP.fragmentShader.replace('varying float nada;', 'varying float tipo;').replace('BRILLO', `
      float an=q.x*6.283+q.y*(q.x-.5)*1.5; vec2 g=mat2(cos(an),-sin(an),sin(an),cos(an))*p;
      float n=texture2D(tHumo,g*.23+q.x*7.).r;
      if(tipo<.5){ float a=c.a*smoothstep(1.,.15,r+(n-.5)*.9)*blando; if(a<.004) discard;
        vec3 N=normalize(vec3(p+(n-.5)*.6,sqrt(max(1.-r*r,0.))+.25)); float l=.5+.5*dot(N,solV);
        vec3 luz=colSol*2.1*l*l+cieloEn(vec3(0.,1.,0.))*1.3+.12*dia; gl_FragColor=vec4(c.rgb*luz*a,a); }
      else { float f=tipo>1.5?smoothstep(1.,0.,r):smoothstep(1.,0.,r+(n-.5)*.8*q.y); float a=c.a*f*blando;
        vec3 k=mix(c.rgb*vec3(1.6,1.5,1.4),c.rgb*vec3(1.,.45,.25),smoothstep(0.,.8,q.y)); gl_FragColor=vec4(k*a*mix(3.2,7.,min(dia,1.)),a*.25); }`);
const puntosP = new THREE.Points(geoP, matP); puntosP.frustumCulled = false; escenaPart.add(puntosP);
function particula(pos, vel, vida, t0, t1, r, g, b, alfa, brillo) {
  datosP.set([pos.x, pos.y, pos.z, relojP, vel.x, vel.y, vel.z, vida, r * r, g * g, b * b, alfa, t0, t1, brillo, Math.random()], sigP * CAMPOS); sigP = (sigP + 1) % NP; nuevasP++;
}
function limpiarParticulas() { for (let i = 0; i < NP; i++) datosP[i * CAMPOS + 3] = -999; bufP.updateRange.count = -1; bufP.needsUpdate = true; nuevasP = 0; iniP = sigP; }
limpiarParticulas();
function subirParticulas() {                               // manda a la GPU solo las recién nacidas
  if (!nuevasP) return;
  if (nuevasP >= NP || iniP + nuevasP > NP) bufP.updateRange.count = -1; else { bufP.updateRange.offset = iniP * CAMPOS; bufP.updateRange.count = nuevasP * CAMPOS; }
  bufP.needsUpdate = true; iniP = sigP; nuevasP = 0;
}

/* Lluvia: gotas que caen dentro de una caja que acompaña a la cámara, estiradas según la velocidad */
const NG = 5000, gotas = new Float32Array(NG * 8); for (let i = 0; i < NG; i++) { const a = [Math.random(), Math.random(), Math.random()]; gotas.set([...a, 0, ...a, 1], i * 8); }
const bufG = new THREE.InterleavedBuffer(gotas, 4), geoG = new THREE.BufferGeometry(); geoG.setAttribute('position', new THREE.InterleavedBufferAttribute(bufG, 3, 0)); geoG.setAttribute('punta', new THREE.InterleavedBufferAttribute(bufG, 1, 3));
const matGota = new THREE.ShaderMaterial({
  transparent: true, depthTest: false, depthWrite: false, uniforms: { corre: { value: new THREE.Vector3() }, estira: { value: new THREE.Vector3() }, dia: uDia, fuerza: { value: 0.2 } },
  vertexShader: 'attribute float punta; uniform vec3 corre,estira; varying float a; void main(){ vec3 p=(fract(position-corre)-.5)*70.; a=(1.-punta)*smoothstep(35.,20.,length(p))*smoothstep(3.,8.,length(p)); gl_Position=projectionMatrix*viewMatrix*vec4(cameraPosition+p-estira*punta,1.); }',
  fragmentShader: 'varying float a; uniform float dia,fuerza; void main(){ gl_FragColor=vec4(vec3(.75,.82,.9)*(dia*.8+.02),a*fuerza); }',
});
const lluvia = new THREE.LineSegments(geoG, matGota); lluvia.frustumCulled = false; lluvia.visible = false; escenaPart.add(lluvia);
const camAntes = new THREE.Vector3(), relGota = new THREE.Vector3();
function moverLluvia(dt) {
  lluvia.visible = !!climaActual.lluvia; if (!lluvia.visible) return; relGota.copy(camara.position).sub(camAntes); camAntes.copy(camara.position);
  const v = dt > 0 && relGota.length() < 60 ? relGota.clone().divideScalar(dt) : new THREE.Vector3(); matGota.uniforms.fuerza.value = 0.2 * climaActual.lluvia;
  const c = matGota.uniforms.corre.value; c.addScaledVector(relGota, 1 / 70); c.y += 32 * dt / 70; c.x -= 5 * dt / 70; c.set(c.x % 1, c.y % 1, c.z % 1);
  matGota.uniforms.estira.value.set(5 - v.x, -32 - v.y, -v.z).multiplyScalar(0.02);
}
let rayoMalla = null, tRayo = 0;
function rayo(pos) {                                       // relámpago quebrado desde las nubes hasta el suelo
  if (rayoMalla) { escena.remove(rayoMalla); rayoMalla.geometry.dispose(); } const P = [], d = new THREE.Vector3(pos.z - camara.position.z, 0, camara.position.x - pos.x).normalize();
  const rama = (x, y, z, fin, g) => { while (y > fin) { const X = x + (Math.random() - 0.5) * 70, Z = z + (Math.random() - 0.5) * 70, Y = y - 20 - Math.random() * 45, a = d.x * g, b = d.z * g; P.push(x - a, y, z - b, x + a, y, z + b, X + a, Y, Z + b, x - a, y, z - b, X + a, Y, Z + b, X - a, Y, Z - b); if (g > 2.5 && Math.random() < 0.18) rama(X, Y, Z, Y - 220, g * 0.45); x = X; y = Y; z = Z; } };
  rama(pos.x, 760, pos.z, pos.y, 3.5); const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); rayoMalla = new THREE.Mesh(g, matRayo); rayoMalla.frustumCulled = false; escena.add(rayoMalla); tRayo = 0.42;
}
const matRayo = new THREE.MeshBasicMaterial({ color: new THREE.Color(40, 46, 60), side: THREE.DoubleSide });
function moverRayo(dt) { tRayo = max(0, tRayo - dt); uRayo.value = tRayo > 0 ? tRayo / 0.42 * (Math.random() < 0.7 ? 1 : 0.25) : 0; if (rayoMalla) rayoMalla.visible = tRayo > 0.12; }

/* ---------- 8. Materiales y modelos ---------- */
const piel = (color, op = {}) => new THREE.MeshStandardMaterial({ color: lineal(color), map: metal.color, normalMap: metal.normal, roughnessMap: metal.orm, metalnessMap: metal.orm, roughness: 0.75, metalness: 0.6, side: THREE.DoubleSide, envMapIntensity: 1.25, ...op });
// Une todas las piezas que comparten material, y calcula las coordenadas de textura según hacia dónde mira cada cara
function fundir(grupo) {
  grupo.updateMatrixWorld(true); const lotes = new Map(), llamas = grupo.getObjectByName('llamas');
  grupo.traverse(o => {
    if (!o.isMesh || (llamas && o.parent === llamas)) return;
    const g = (o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone()).applyMatrix4(o.matrixWorld); if (!lotes.has(o.material)) lotes.set(o.material, []); lotes.get(o.material).push(g);
  });
  const s = new THREE.Group();
  for (const [mat, gs] of lotes) {
    const n = gs.reduce((a, g) => a + g.attributes.position.count, 0), P = new Float32Array(n * 3), N = new Float32Array(n * 3), U = new Float32Array(n * 2); let i = 0;
    for (const g of gs) { P.set(g.attributes.position.array, i * 3); N.set(g.attributes.normal.array, i * 3); i += g.attributes.position.count; g.dispose(); }
    for (let v = 0; v < n; v += 3) {
      const k = v * 3, x = abs(N[k] + N[k + 3] + N[k + 6]), y = abs(N[k + 1] + N[k + 4] + N[k + 7]), z = abs(N[k + 2] + N[k + 5] + N[k + 8]);
      for (let c = 0; c < 3; c++) { const q = k + c * 3, [a, b] = z > x && z > y ? [P[q], P[q + 1]] : x > y ? [P[q + 2], P[q + 1]] : [P[q + 2], P[q]]; U[(v + c) * 2] = a / 9; U[(v + c) * 2 + 1] = b / 9; }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.BufferAttribute(U, 2)); s.add(new THREE.Mesh(g, mat));
  }
  if (llamas) s.add(llamas); return s;
}
// Los objetos dinámicos recuerdan dónde estaban, para que el desenfoque siga su movimiento
let cuadroN = 0;
const matVel = new THREE.ShaderMaterial({
  side: THREE.DoubleSide, depthTest: false, depthWrite: false, uniforms: { previo: { value: new THREE.Matrix4() }, vpPrevio: { value: new THREE.Matrix4() }, res: { value: new THREE.Vector2() }, tProf: uVista.tProf },
  vertexShader: 'uniform mat4 previo,vpPrevio; varying vec4 a,b; void main(){ a=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.); b=vpPrevio*previo*vec4(position,1.); gl_Position=a; }',
  fragmentShader: 'varying vec4 a,b; uniform vec2 res; uniform sampler2D tProf; void main(){ if(gl_FragCoord.z>texture2D(tProf,gl_FragCoord.xy/res).x+4e-6) discard; gl_FragColor=vec4((a.xy/a.w-b.xy/max(b.w,.01))*.5,1.,1.); }',
});
function dinamico(grupo) {
  grupo.traverse(o => {
    if (!o.isMesh) return; o.layers.enable(1); o.castShadow = !o.material.transparent; const previo = new THREE.Matrix4(); let visto = -9;
    o.onBeforeRender = (r, s, c, g, m) => { if (m === matVel) { matVel.uniforms.previo.value.copy(visto === cuadroN - 1 ? previo : o.matrixWorld); matVel.uniformsNeedUpdate = true; } };
    o.onAfterRender = (r, s, c, g, m) => { if (m === matVel) { previo.copy(o.matrixWorld); visto = cuadroN; } };
  });
  return grupo;
}

/* ---------- 9. Pases finales ---------- */
let rtA, rtV, rtN, rtC, rtB, ancho = 0, altoP = 0, W = 1, H = 1;
const matAire = nuevoPase({ ...uVista, tCielo: uCielo, niebla: uNiebla, dia: uDia, tRuido: { value: ruido3D }, t: uTiempo, cob0: uCob, rayo: uRayo, sol: uSol, tEscena: { value: null }, tNubes: { value: null }, px: { value: new THREE.Vector2() } }, `
  ${GLSL_VISTA} ${GLSL_CIELO} ${GLSL_NUBE} uniform sampler2D tEscena,tNubes; uniform vec2 px; uniform vec3 sol; uniform float rayo;
  void main(){
    float z=texture2D(tProf,uv0).x; vec3 c=min(texture2D(tEscena,uv0).rgb,vec3(60.));
    if(z<1.){ vec3 w=mundo(uv0,z), d=w-ojo; float l=length(d);
      if(w.y<BASE&&l>60.){ vec2 s=w.xz+sol.xz/sol.y*(BASE+120.-w.y); c*=1.-.45*smoothstep(.45,.9,cobertura(s))*smoothstep(60.,400.,l); }   // sombra de las nubes
      c=aire(c,d/l,l,(w.y+ojo.y)*.5,1.); }
    vec4 n=vec4(0.); for(int i=-1;i<2;i++) for(int j=-1;j<2;j++) n+=texture2D(tNubes,uv0+vec2(float(i),float(j))*px)*(i==0?.5:.25)*(j==0?.5:.25);
    c*=1.+rayo*1.5; gl_FragColor=vec4(c*n.a+n.rgb*(1.+rayo*3.)+(1.-n.a)*rayo*vec3(.35,.42,.6),1.); }`);
const matFinal = nuevoPase({ ...uVista, tEscena: { value: null }, tVel: { value: null }, vpPrevio: { value: new THREE.Matrix4() }, expo: { value: 0.68 }, fuerza: { value: 0 }, muestras: { value: 8 } }, `
  ${GLSL_VISTA} uniform sampler2D tEscena,tVel; uniform mat4 vpPrevio; uniform float fuerza,expo; uniform int muestras;
  vec3 tono(vec3 x){ x*=expo; return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
  void main(){
    vec3 c=texture2D(tEscena,uv0).rgb;
    if(fuerza>0.){
      vec4 yo=texture2D(tVel,uv0); vec2 v=yo.xy;
      if(yo.z<.5){ vec4 a=vpPrevio*vec4(mundo(uv0,texture2D(tProf,uv0).x),1.); v=a.w>.01?uv0-(a.xy/a.w*.5+.5):vec2(0.); }
      v*=fuerza; float l=length(v); if(l>.045) v*=.045/l;
      if(l>.0006){ float peso=1., j=azarP(gl_FragCoord.xy);
        for(int i=0;i<muestras;i++){ vec2 u=uv0+v*((float(i)+j)/float(muestras)-.5); if(u.x<0.||u.y<0.||u.x>1.||u.y>1.) continue;
          float w=(yo.z<.5&&texture2D(tVel,u).z>.5)?0.:1.;                  // los aviones no manchan el fondo
          c+=texture2D(tEscena,u).rgb*w; peso+=w; }
        c/=peso; } }
    c=pow(tono(c),vec3(1./2.2)); gl_FragColor=vec4(c,dot(c,vec3(.299,.587,.114))); }`);
const matBordes = nuevoPase({ tEscena: { value: null }, px: { value: new THREE.Vector2() } }, `
  varying vec2 uv0; uniform sampler2D tEscena; uniform vec2 px;
  void main(){
    float a=texture2D(tEscena,uv0+vec2(-1.,-1.)*px).a,b=texture2D(tEscena,uv0+vec2(1.,-1.)*px).a,c=texture2D(tEscena,uv0+vec2(-1.,1.)*px).a,e=texture2D(tEscena,uv0+px).a; vec4 m=texture2D(tEscena,uv0);
    float lo=min(m.a,min(min(a,b),min(c,e))), hi=max(m.a,max(max(a,b),max(c,e)));
    vec2 d=vec2(-((a+b)-(c+e)),(a+c)-(b+e)); d=clamp(d/(min(abs(d.x),abs(d.y))+max((a+b+c+e)*.03125,.0078)),-8.,8.)*px;
    vec4 A=.5*(texture2D(tEscena,uv0-d/6.)+texture2D(tEscena,uv0+d/6.)), B=A*.5+.25*(texture2D(tEscena,uv0-d*.5)+texture2D(tEscena,uv0+d*.5));
    gl_FragColor=vec4((B.a<lo||B.a>hi)?A.rgb:B.rgb,1.); }`);

function aplicarCalidad() {
  const q = CALIDADES[ajustes.nivel], r = min(devicePixelRatio || 1, q.px) * ajustes.extra, w = max(2, floor(W * r)), h = max(2, floor(H * r));
  turno = 0; if (luz.shadow.mapSize.x !== q.sombra) { luz.shadow.mapSize.set(q.sombra, q.sombra); if (luz.shadow.map) { luz.shadow.map.dispose(); luz.shadow.map = null; } }
  matNubes.uniforms.pasos.value = q.pasos; matNubes.uniforms.pasosLuz.value = q.luz; matFinal.uniforms.muestras.value = q.estela;
  const nw = max(2, ceil(w * q.nubes)), nh = max(2, ceil(h * q.nubes)); if (w === ancho && h === altoP && rtN.width === nw) return;
  ancho = w; altoP = h; for (const t of [rtA, rtV, rtN, rtC, rtB]) if (t) { if (t.depthTexture) t.depthTexture.dispose(); t.dispose(); }
  render.setPixelRatio(1); render.setSize(w, h, false);
  const prof = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
  rtA = objetivo(w, h, { depthBuffer: true, depthTexture: prof }); rtV = objetivo(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }); rtN = objetivo(nw, nh); rtC = objetivo(w, h); rtB = objetivo(w, h, { type: THREE.UnsignedByteType });
  uVista.tProf.value = prof; matAire.uniforms.tEscena.value = rtA.texture; matAire.uniforms.tNubes.value = rtN.texture; matAire.uniforms.px.value.set(1 / nw, 1 / nh);
  matFinal.uniforms.tEscena.value = rtC.texture; matFinal.uniforms.tVel.value = rtV.texture; matBordes.uniforms.tEscena.value = rtB.texture; matBordes.uniforms.px.value.set(1 / w, 1 / h);
  matP.uniforms.res.value.set(w, h); matVel.uniforms.res.value.set(w, h);
}
function ajustar(w, h) { W = w; H = h; camara.aspect = w / h; camara.updateProjectionMatrix(); aplicarCalidad(); }

// En modo automático baja la calidad si el equipo no llega, y la sube una vez si va sobrado
let suma = 0, cuenta = 0, espera = 1.5, subio = false;
function vigilar(real) {
  if (ajustes.modo !== 'auto' || document.hidden || real > 0.5) return;
  if ((espera -= real) > 0) return;
  suma += real; cuenta++; if (suma < 2 || cuenta < 8) return;
  const media = suma / cuenta, orden = ['baja', 'media', 'alta'], i = orden.indexOf(ajustes.nivel); suma = cuenta = 0;
  if (media > 0.026) { subio = true; if (i > 0) ajustes.nivel = orden[i - 1]; else if (ajustes.extra > 0.6) ajustes.extra -= 0.2; else return; }
  else if (media < 0.0175 && !subio && i < 2) { ajustes.nivel = orden[i + 1]; subio = i + 1 === 2; } else return;
  espera = 1; aplicarCalidad();
}
function calidad(modo) { ajustes.modo = modo; ajustes.extra = 1; ajustes.nivel = CALIDADES[modo] ? modo : 'media'; subio = false; suma = cuenta = 0; espera = 1.5; aplicarCalidad(); }

const VP = new THREE.Matrix4(), vpPrevio = new THREE.Matrix4(); let primero = true;
function dibujar(dt, dtImagen) {                           // dt: tiempo del juego; dtImagen: duración del cuadro
  uTiempo.value += dt; relojP += dt; matP.uniforms.t.value = relojP; cuadroN++;
  cielo.position.copy(camara.position); mar.position.set(camara.position.x, 0, camara.position.z);
  camara.updateMatrixWorld(); VP.multiplyMatrices(camara.projectionMatrix, camara.matrixWorldInverse); if (primero) { vpPrevio.copy(VP); primero = false; }
  uVista.ojo.value.copy(camara.position); uVista.invVP.value.copy(camara.matrixWorld).setPosition(0, 0, 0).multiply(camara.projectionMatrixInverse);
  matP.uniforms.alto.value = altoP / (2 * Math.tan(camara.fov * PI / 360)); subirParticulas();

  moverLluvia(dt); moverRayo(dt); matFinal.uniforms.expo.value = climaActual.expo;
  actualizarMundo(false); moverSombra(); render.setRenderTarget(rtA); render.clear(); render.render(escena, camara);
  const borroso = ajustes.desenfoque && dt > 0;
  if (borroso) {
    matVel.uniforms.vpPrevio.value.copy(vpPrevio); matVel.uniformsNeedUpdate = true; render.setRenderTarget(rtV); render.clear();
    escena.overrideMaterial = matVel; camara.layers.set(1); render.render(escena, camara); camara.layers.set(0); escena.overrideMaterial = null;
  }
  pase(matNubes, rtN); pase(matAire, rtC); render.render(escenaPart, camara);
  matFinal.uniforms.vpPrevio.value.copy(vpPrevio); matFinal.uniforms.fuerza.value = borroso ? 0.65 * min(1, 1 / 60 / max(dtImagen, 0.001)) : 0;
  pase(matFinal, rtB); pase(matBordes, null); vpPrevio.copy(VP);
}
function corte() { primero = true; }                       // cambio brusco de cámara: sin desenfoque ese cuadro

return { render, escena, camara, suelo, obstaculo, techo, manzana, ciudadCercana, generarMapa, actualizarMundo, clima, rayo, PISTA, enBase, terrenoEn, piel, lineal, fundir, dinamico, particula, limpiarParticulas, ajustar, calidad, ajustes, vigilar, dibujar, corte };
};

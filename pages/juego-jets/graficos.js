'use strict';
/* =====================================================================
   MOTOR GRÁFICO de Alas de acero (three.js r128 + WebGL2)

   Orden de dibujo de cada cuadro:
   A escena opaca en HDR + profundidad  ->  V velocidad de los objetos
   N nubes volumétricas (baja resolución)
   C aire + nubes sobre la escena, y encima las partículas
   B desenfoque de movimiento + tono    ->  F suavizado de bordes (FXAA)

   1 Calidad · 2 Ruido y texturas PBR · 3 Atmósfera · 4 Mar · 5 Islas y árboles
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
const SOL = new THREE.Vector3(-0.55, 0.2, -0.78).normalize(), COLOR_SOL = new THREE.Color(1, 0.72, 0.45);
const luz = new THREE.DirectionalLight(COLOR_SOL, 3.4); luz.position.copy(SOL); escena.add(luz);

/* ---------- 1. Calidad ---------- */
const CALIDADES = {
  baja: { px: 0.7, nubes: 0.3, pasos: 20, luz: 2, estela: 5, arboles: 1500 },
  media: { px: 1, nubes: 0.34, pasos: 28, luz: 3, estela: 8, arboles: 4000 },
  alta: { px: 1.5, nubes: 0.5, pasos: 48, luz: 4, estela: 13, arboles: 7000 },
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

/* ---------- 3. Dispersión atmosférica (Rayleigh + Mie) ---------- */
const V_PASE = 'varying vec2 uv0; void main(){ uv0=uv; gl_Position=vec4(position.xy,0.,1.); }';
const camPase = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), triangulo = new THREE.BufferGeometry();
triangulo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
triangulo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
const mallaPase = new THREE.Mesh(triangulo); mallaPase.frustumCulled = false; const escenaPase = new THREE.Scene(); escenaPase.add(mallaPase);
function pase(material, destino) { mallaPase.material = material; render.setRenderTarget(destino); render.render(escenaPase, camPase); }
const nuevoPase = (uniforms, fragmentShader) => new THREE.ShaderMaterial({ uniforms, vertexShader: V_PASE, fragmentShader, depthTest: false, depthWrite: false });
const objetivo = (w, h, o = {}) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, ...o });

// El cielo se integra una sola vez, porque el sol no se mueve, y se guarda en una tabla
const tablaCielo = objetivo(512, 256, { wrapS: THREE.RepeatWrapping });
pase(nuevoPase({ sol: { value: SOL } }, `
  varying vec2 uv0; uniform vec3 sol; const float PI=3.14159265, RT=6371e3, RA=6471e3;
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
    gl_FragColor=vec4(min(c,vec3(12.)),1.); }`), tablaCielo);

const GLSL_CIELO = `
  uniform sampler2D tCielo;
  vec3 cieloEn(vec3 d){ float el=asin(clamp(d.y,-1.,1.)); return texture2D(tCielo,vec2(atan(d.x,-d.z)*.15915494+.5,.5+.5*sign(el)*sqrt(abs(el)*.63661977))).rgb; }
  vec3 extincion(float d,float alto){ return exp(-d*vec3(.85,1.1,1.55)*.8e-4*exp(-max(alto,0.)/2200.)); }
  vec3 aire(vec3 c,vec3 d,float dist,float alto,float opaco){ vec3 T=extincion(dist,alto); return c*T+cieloEn(normalize(vec3(d.x,max(d.y,.012),d.z)))*(1.-T)*opaco; }`;
const uCielo = { value: tablaCielo.texture }, uSol = { value: SOL }, uColSol = { value: COLOR_SOL }, uTiempo = { value: 0 };
const matCielo = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, uniforms: { tCielo: uCielo, sol: uSol, disco: { value: 0 } },
  vertexShader: 'varying vec3 d; void main(){ d=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
  fragmentShader: `varying vec3 d; uniform vec3 sol; uniform float disco; ${GLSL_CIELO}
    void main(){ vec3 n=normalize(d); vec3 c=cieloEn(n); float m=dot(n,sol);
      c+=disco*(vec3(1.,.8,.55)*40.*smoothstep(.99985,.99993,m)+vec3(1.,.6,.3)*pow(max(m,0.),1500.)*2.5);
      if(n.y<0.) c=mix(c,vec3(.03,.10,.12),(1.-disco)*smoothstep(0.,-.25,n.y));
      gl_FragColor=vec4(c,1.);
      #include <encodings_fragment>
    }`,
});
const cielo = new THREE.Mesh(new THREE.SphereGeometry(1000, 32, 20), matCielo); cielo.renderOrder = -1; cielo.frustumCulled = false;
{ // El propio cielo ilumina la escena (reflejos y luz ambiente PBR)
  const g = new THREE.PMREMGenerator(render), s = new THREE.Scene(); s.add(cielo);
  escena.environment = g.fromScene(s, 0, 1, 2000).texture; g.dispose(); render.autoClear = false;
}
matCielo.uniforms.disco.value = 1; escena.add(cielo);

/* ---------- 4. Mar ---------- */
const LADO = 8400, CELDAS = 280, PASO = LADO / CELDAS, FILA = CELDAS + 1;
const alturas = new Float32Array(FILA * FILA), fondo = new Uint8Array(FILA * FILA * 4);
const texFondo = new THREE.DataTexture(fondo, FILA, FILA, THREE.RGBAFormat); texFondo.magFilter = texFondo.minFilter = THREE.LinearFilter;
const mar = new THREE.Mesh(new THREE.PlaneGeometry(110000, 110000).rotateX(-PI / 2), new THREE.ShaderMaterial({
  uniforms: { t: uTiempo, sol: uSol, colSol: uColSol, tCielo: uCielo, tOla: { value: normalAgua }, tFondo: { value: texFondo } },
  vertexShader: 'varying vec3 w; void main(){ vec4 p=modelMatrix*vec4(position,1.); w=p.xyz; gl_Position=projectionMatrix*viewMatrix*p; }',
  fragmentShader: `varying vec3 w; uniform float t; uniform vec3 sol,colSol; uniform sampler2D tOla,tFondo; ${GLSL_CIELO}
    vec2 ola(vec2 p){ return texture2D(tOla,p).xy*2.-1.; }
    void main(){
      vec3 v=normalize(cameraPosition-w); float d=distance(cameraPosition,w); vec2 p=w.xz;
      vec2 n2=ola(p/95.+t*vec2(.021,.013))*.5+ola(p.yx/230.-t*vec2(.011,.016))*.6+ola(p/900.+t*.004)*.5;
      float lejos=1./(1.+d*.00065); vec3 n=normalize(vec3(n2.x*.42*lejos,1.,n2.y*.42*lejos));
      float f=.02+.98*pow(1.-max(dot(n,v),0.),5.); f=mix(f,f*.72,1.-lejos);
      vec3 r=reflect(-v,n); r.y=abs(r.y)+.02;
      vec2 q=p/${LADO.toFixed(1)}+.5; float bajo=(q.x>0.&&q.x<1.&&q.y>0.&&q.y<1.)?texture2D(tFondo,q).r:0.;
      vec3 agua=mix(vec3(.006,.045,.062),vec3(.05,.27,.25),bajo*bajo)*1.25;
      vec3 c=agua*(1.-f)+cieloEn(normalize(r))*f;
      float a=mix(.012,.05,1.-lejos), nh=max(dot(n,normalize(v+sol)),0.), k=nh*nh*(a-1.)+1.;     // brillo GGX del sol
      c+=colSol*3.4*f*min(a/(3.14159*k*k),60.)*.35*max(sol.y,0.)*3.;
      float esp=smoothstep(.80,.98,bajo+.13*sin(bajo*60.-t*1.4)+.22*texture2D(tOla,p/60.+t*.01).x-.11);
      c=mix(c,vec3(.75,.72,.66),esp*.75);
      gl_FragColor=vec4(c,1.); }`,
}));
mar.frustumCulled = false; escena.add(mar);

/* ---------- 5. Islas y árboles procedurales ---------- */
function suelo(x, z) {                                    // altura del terreno o del mar
  const u = (x + LADO / 2) / PASO, v = (z + LADO / 2) / PASO, i = floor(u), j = floor(v);
  if (i < 0 || j < 0 || i >= CELDAS || j >= CELDAS) return 0;
  const a = u - i, b = v - j, k = j * FILA + i, w = k + FILA;
  return max(0, (alturas[k] * (1 - a) + alturas[k + 1] * a) * (1 - b) + (alturas[w] * (1 - a) + alturas[w + 1] * a) * b);
}
const matTerreno = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 });
matTerreno.onBeforeCompile = s => {
  s.uniforms.tCapas = { value: capasColor }; s.uniforms.tNormales = { value: capasNormal };
  s.vertexShader = 'attribute float sombra; varying vec3 vP,vN; varying float vS;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vP=position; vN=normal; vS=sombra;');
  s.fragmentShader = `precision highp sampler2DArray; uniform sampler2DArray tCapas,tNormales; varying vec3 vP,vN; varying float vS;\n` + s.fragmentShader
    .replace('#include <map_fragment>', `
      vec3 gN=normalize(vN); vec2 uA=vP.xz/62.;
      float macro=texture(tCapas,vec3(vP.zx/930.,1.)).g*2.2, macro2=texture(tCapas,vec3(vP.xz/410.,2.)).r*1.6;
      float cotaNieve=330.+macro2*90.;
      float wR=smoothstep(.84,.70,gN.y+(macro-.8)*.10), wS=smoothstep(16.,7.,vP.y+macro*5.), wN=smoothstep(cotaNieve,cotaNieve+70.,vP.y)*smoothstep(.45,.68,gN.y);
      wR=max(wR,smoothstep(230.,330.,vP.y)); wR*=1.-wN; wS*=1.-wR; float wH=max(0.,1.-wR-wS-wN);
      // Hierba, arena y nieve se proyectan desde arriba; la roca desde tres lados
      vec4 cc=texture(tCapas,vec3(uA,1.))*wH+texture(tCapas,vec3(uA,0.))*wS+texture(tCapas,vec3(uA,3.))*wN;
      vec4 nn=texture(tNormales,vec3(uA,1.))*wH+texture(tNormales,vec3(uA,0.))*wS+texture(tNormales,vec3(uA,3.))*wN;
      vec3 b=pow(abs(gN),vec3(4.)); b/=b.x+b.y+b.z; vec3 pR=vP/85.;
      vec4 rx=texture(tNormales,vec3(pR.zy,2.)), ry=texture(tNormales,vec3(pR.xz,2.)), rz=texture(tNormales,vec3(pR.xy,2.));
      vec4 cR=texture(tCapas,vec3(pR.zy,2.))*b.x+texture(tCapas,vec3(pR.xz,2.))*b.y+texture(tCapas,vec3(pR.xy,2.))*b.z;
      cR.rgb*=mix(vec3(1.08,.96,.88),vec3(.88,.92,.98),smoothstep(.3,.9,fract(vP.y/75.+macro2*.6)));   // estratos
      cc+=cR*wR;
      vec3 dR=vec3(0.,rx.y*2.-1.,rx.x*2.-1.)*b.x+vec3(ry.x*2.-1.,0.,ry.y*2.-1.)*b.y+vec3(rz.x*2.-1.,rz.y*2.-1.,0.)*b.z;
      vec3 pN=normalize(gN+vec3(nn.x*2.-(wH+wS+wN),0.,nn.y*2.-(wH+wS+wN))*.8+dR*wR*1.1);
      float pAO=nn.a+(rx.a*b.x+ry.a*b.y+rz.a*b.z)*wR;
      diffuseColor.rgb=pow(cc.rgb,vec3(2.2))*mix(.72,1.2,clamp(macro*.55,0.,1.));
      diffuseColor.rgb*=mix(.55,1.,smoothstep(0.,5.,vP.y));                                        // orilla mojada`)
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(cc.a,.05,1.)*mix(.45,1.,smoothstep(0.,5.,vP.y));')
    .replace('#include <normal_fragment_maps>', 'normal=normalize((viewMatrix*vec4(pN,0.)).xyz);')
    .replace('#include <aomap_fragment>', 'reflectedLight.directDiffuse*=vS; reflectedLight.directSpecular*=vS; reflectedLight.indirectDiffuse*=pAO*mix(.75,1.,vS); reflectedLight.indirectSpecular*=pAO*.6;');
};
let terreno = null;
const MAX_ARBOLES = 7000;
const arboles = (() => {                                   // un abeto: tronco y tres conos irregulares
  const r = sorteo(3), pos = [], nor = [], col = [];
  const pieza = (g, c) => { g = g.toNonIndexed(); const p = g.attributes.position, n = g.attributes.normal; for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nor.push(n.getX(i), n.getY(i) + 0.25, n.getZ(i)); const s = 0.7 + 0.5 * limitar(p.getY(i) / 20, 0, 1); col.push(c.r * s, c.g * s, c.b * s); } };
  pieza(new THREE.CylinderGeometry(0.5, 0.8, 5, 5, 1, true).translate(0, 1.5, 0), lineal(0x5a4030));
  for (const [y, a, h] of [[7, 5.2, 9], [12, 4, 8], [17, 2.7, 8]]) {
    const g = new THREE.ConeGeometry(a, h, 7, 1, true), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getY(i) < 0) { const k = 0.85 + 0.3 * azarFijo(Math.round(p.getX(i) * 9), Math.round(p.getZ(i) * 9), 1); p.setXYZ(i, p.getX(i) * k, p.getY(i) - k, p.getZ(i) * k); }
    pieza(g.translate((r() - 0.5) * 0.6, y, 0), lineal(0x3f5c2a));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, side: THREE.DoubleSide }), MAX_ARBOLES);
  m.setColorAt(0, new THREE.Color(1, 1, 1)); m.frustumCulled = false; escena.add(m); return m;
})();
let nArboles = 0;

function generarMapa(semilla) {                            // un archipiélago distinto para cada semilla
  const r = sorteo(semilla), S = floor(r() * 9999), islas = [];
  for (let n = 0; n < 500 && islas.length < 11; n++) {
    const grande = islas.length < 7, R = grande ? 700 + r() * 500 : 260 + r() * 220, a = r() * 2 * PI, d = 500 + sqrt(r()) * 2700, x = cos(a) * d, z = sin(a) * d;
    if (hypot(x, z - 1700) < R + 330) continue;            // deja libre la zona de salida
    if (islas.some(o => hypot(x - o.x, z - o.z) < (R + o.R) * 0.72)) continue;
    islas.push({ x, z, R, alto: grande ? 330 + r() * 420 : 90 + r() * 110 });
  }
  for (let j = 0, k = 0; j < FILA; j++) for (let i = 0; i < FILA; i++, k++) {
    const x = i * PASO - LADO / 2, z = j * PASO - LADO / 2; let h = -40;
    // Deforma las coordenadas para que las costas no salgan redondas
    const dx = (fractal(x / 420, z / 420, S, 3) - 0.5) * 420, dz = (fractal(x / 420 + 40, z / 420, S + 5, 3) - 0.5) * 420;
    for (const o of islas) {
      const d = hypot(x + dx - o.x, z + dz - o.z) / o.R; if (d >= 1) continue;
      const m = (1 - d * d) ** 2; h += m * o.alto * (0.25 + 0.42 * fractal(x / 300, z / 300, S + 9, 4) + 0.95 * m * crestas(x / 430, z / 430, S + 17, 5)) + m * 26;
    }
    alturas[k] = h; fondo[k * 4] = byte(1 + h / 40);
  }
  texFondo.needsUpdate = true;

  const geo = new THREE.PlaneGeometry(LADO, LADO, CELDAS, CELDAS).rotateX(-PI / 2), p = geo.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, alturas[i]);
  geo.computeVertexNormals(); geo.deleteAttribute('uv');
  // Sombra que las montañas proyectan unas sobre otras, calculada una vez hacia el sol
  const sombra = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = alturas[i], z = p.getZ(i); let s = 1;
    if (y > -12) for (let t = 45, n = 0; n < 24; n++, t *= 1.16) { const alto = y + SOL.y * t; if (alto > 800) break; s = min(s, 1 - limitar((suelo(x + SOL.x * t, z + SOL.z * t) - alto) / (6 + t * 0.05), 0, 1)); if (!s) break; }
    sombra[i] = s;
  }
  geo.setAttribute('sombra', new THREE.BufferAttribute(sombra, 1));
  const v = geo.index.array, q = []; for (let i = 0; i < v.length; i += 3) if (max(alturas[v[i]], alturas[v[i + 1]], alturas[v[i + 2]]) > -12) q.push(v[i], v[i + 1], v[i + 2]);
  geo.setIndex(q);
  if (terreno) { escena.remove(terreno); terreno.geometry.dispose(); }
  terreno = new THREE.Mesh(geo, matTerreno); escena.add(terreno);

  const o = new THREE.Object3D(), c = new THREE.Color(), nor = geo.attributes.normal; nArboles = 0;
  for (let n = 0; n < 160000 && nArboles < MAX_ARBOLES; n++) {
    const isla = islas[floor(r() * islas.length)], a = r() * 2 * PI, d = sqrt(r()) * isla.R, x = isla.x + cos(a) * d, z = isla.z + sin(a) * d, y = suelo(x, z);
    if (y < 16 || y > 250) continue;
    const k = Math.round((z + LADO / 2) / PASO) * FILA + Math.round((x + LADO / 2) / PASO); if (!(nor.getY(k) > 0.8)) continue;
    if (fractal(x / 170, z / 170, S + 30, 2) < 0.47) continue;   // agrupa los árboles en bosques
    const t = 0.65 + r() * 0.75; o.position.set(x, y - 1, z); o.rotation.y = r() * 6.3; o.scale.set(t, t * (0.85 + r() * 0.4), t); o.updateMatrix(); arboles.setMatrixAt(nArboles, o.matrix);
    const b = (0.65 + r() * 0.6) * (0.45 + 0.55 * sombra[k]); arboles.setColorAt(nArboles++, c.setRGB(b * (0.9 + r() * 0.35), b, b * 0.9));
  }
  arboles.instanceMatrix.needsUpdate = arboles.instanceColor.needsUpdate = true; aplicarCalidad();
}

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
  precision highp sampler3D; uniform sampler3D tRuido; uniform float t; const float BASE=640., GROSOR=560.;
  float cobertura(vec2 p){ return smoothstep(.40,.78,texture(tRuido,vec3((p+t*vec2(14.,6.))/7600.,.37)).r); }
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
  vec3 mundo(vec2 uv,float z){ vec4 p=invVP*vec4(vec3(uv,z)*2.-1.,1.); return p.xyz/p.w; }`;
const matNubes = nuevoPase({ ...uVista, tCielo: uCielo, tRuido: { value: ruido3D }, t: uTiempo, sol: uSol, colSol: uColSol, pasos: { value: 28 }, pasosLuz: { value: 3 } }, `
  ${GLSL_VISTA} ${GLSL_CIELO} ${GLSL_NUBE} uniform vec3 sol,colSol; uniform int pasos,pasosLuz;
  float hg(float m,float g){ return (1.-g*g)/pow(1.+g*g-2.*g*m,1.5)*.0796; }
  void main(){
    float z=texture2D(tProf,uv0).x; vec3 w=mundo(uv0,z), d=w-ojo; float fin=z>=1.?1e9:length(d); d=normalize(mundo(uv0,1.)-ojo);
    gl_FragColor=vec4(0.,0.,0.,1.);
    float a=(BASE-ojo.y)/d.y, b=(BASE+GROSOR-ojo.y)/d.y, t0=max(min(a,b),0.), t1=min(min(max(a,b),fin),14000.);
    if(t1<=t0||abs(d.y)<1e-5) return;
    float mu=dot(d,sol), fase=mix(hg(mu,.72),hg(mu,-.15),.45)+.03, T=1., peso=0., dist=0., j=azarP(gl_FragCoord.xy), antes=t0; vec3 L=vec3(0.);
    vec3 alto=cieloEn(vec3(0.,1.,0.))*1.6+.03, bajo=cieloEn(normalize(vec3(-sol.x,.12,-sol.z)))*.55;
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
  uniforms: { t: { value: 0 }, alto: { value: 800 }, res: { value: new THREE.Vector2() }, tProf: uVista.tProf, tHumo: { value: texHumo }, sol: uSol, colSol: uColSol, tCielo: uCielo },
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
        vec3 luz=colSol*2.1*l*l+cieloEn(vec3(0.,1.,0.))*1.3+.12; gl_FragColor=vec4(c.rgb*luz*a,a); }
      else { float f=tipo>1.5?smoothstep(1.,0.,r):smoothstep(1.,0.,r+(n-.5)*.8*q.y); float a=c.a*f*blando;
        vec3 k=mix(c.rgb*vec3(1.6,1.5,1.4),c.rgb*vec3(1.,.45,.25),smoothstep(0.,.8,q.y)); gl_FragColor=vec4(k*a*7.,a*.25); }`);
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
    if (!o.isMesh) return; o.layers.enable(1); const previo = new THREE.Matrix4(); let visto = -9;
    o.onBeforeRender = (r, s, c, g, m) => { if (m === matVel) { matVel.uniforms.previo.value.copy(visto === cuadroN - 1 ? previo : o.matrixWorld); matVel.uniformsNeedUpdate = true; } };
    o.onAfterRender = (r, s, c, g, m) => { if (m === matVel) { previo.copy(o.matrixWorld); visto = cuadroN; } };
  });
  return grupo;
}

/* ---------- 9. Pases finales ---------- */
let rtA, rtV, rtN, rtC, rtB, ancho = 0, altoP = 0, W = 1, H = 1;
const matAire = nuevoPase({ ...uVista, tCielo: uCielo, tRuido: { value: ruido3D }, t: uTiempo, sol: uSol, tEscena: { value: null }, tNubes: { value: null }, px: { value: new THREE.Vector2() } }, `
  ${GLSL_VISTA} ${GLSL_CIELO} ${GLSL_NUBE} uniform sampler2D tEscena,tNubes; uniform vec2 px; uniform vec3 sol;
  void main(){
    float z=texture2D(tProf,uv0).x; vec3 c=min(texture2D(tEscena,uv0).rgb,vec3(60.));
    if(z<1.){ vec3 w=mundo(uv0,z), d=w-ojo; float l=length(d);
      if(w.y<BASE&&l>60.){ vec2 s=w.xz+sol.xz/sol.y*(BASE+120.-w.y); c*=1.-.45*smoothstep(.45,.9,cobertura(s))*smoothstep(60.,400.,l); }   // sombra de las nubes
      c=aire(c,d/l,l,(w.y+ojo.y)*.5,1.); }
    vec4 n=vec4(0.); for(int i=-1;i<2;i++) for(int j=-1;j<2;j++) n+=texture2D(tNubes,uv0+vec2(float(i),float(j))*px)*(i==0?.5:.25)*(j==0?.5:.25);
    gl_FragColor=vec4(c*n.a+n.rgb,1.); }`);
const matFinal = nuevoPase({ ...uVista, tEscena: { value: null }, tVel: { value: null }, vpPrevio: { value: new THREE.Matrix4() }, fuerza: { value: 0 }, muestras: { value: 8 } }, `
  ${GLSL_VISTA} uniform sampler2D tEscena,tVel; uniform mat4 vpPrevio; uniform float fuerza; uniform int muestras;
  vec3 tono(vec3 x){ x*=.68; return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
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
  arboles.count = min(nArboles, q.arboles); matNubes.uniforms.pasos.value = q.pasos; matNubes.uniforms.pasosLuz.value = q.luz; matFinal.uniforms.muestras.value = q.estela;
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
  uVista.ojo.value.copy(camara.position); uVista.invVP.value.multiplyMatrices(camara.matrixWorld, camara.projectionMatrixInverse);
  matP.uniforms.alto.value = altoP / (2 * Math.tan(camara.fov * PI / 360)); subirParticulas();

  render.setRenderTarget(rtA); render.clear(); render.render(escena, camara);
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

return { render, escena, camara, suelo, generarMapa, piel, lineal, fundir, dinamico, particula, limpiarParticulas, ajustar, calidad, ajustes, vigilar, dibujar, corte };
};

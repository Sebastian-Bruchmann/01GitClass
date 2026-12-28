'use strict';
{
/* =====================================================================
   ALAS DE ACERO: combate aéreo en 3D con three.js
   1 Ajustes · 2 Escena · 3 Jets · 4 Partículas · 5 Sonido · 6 Controles
   7 Armas · 8 Enemigos · 9 Partida · 10 HUD · 11 Menús · 12 Bucle
   ===================================================================== */

/* ---------- 1. Ajustes: cambia estos números para modificar el juego ---------- */
const JETS = {
  halcon: { nombre: 'Halcón', texto: 'Equilibrado para todo', canon: 1, vel: 165, giro: 1.0, vida: 100, misiles: 6, cohetes: 16, color: 0xdfe5e6, detalle: 0x1b7f8c, ala: 'trapecio', colas: 2 },
  cobra: { nombre: 'Cobra', texto: 'Rápido y muy ágil', canon: 0.85, vel: 190, giro: 1.25, vida: 75, misiles: 4, cohetes: 12, color: 0xf0c541, detalle: 0x20302f, ala: 'delta', colas: 1 },
  trueno: { nombre: 'Trueno', texto: 'Pesado y bien armado', canon: 1.35, vel: 145, giro: 0.82, vida: 145, misiles: 9, cohetes: 28, color: 0x7e8f6a, detalle: 0xe8e2cf, ala: 'recta', colas: 2 },
};
const ENEMIGOS = {
  caza: { nombre: 'Caza', vida: 45, vel: 135, giro: 0.6, pericia: 0.5, puntos: 100, color: 0x4a4d57, detalle: 0xff4b2e, ala: 'flecha', colas: 2 },
  interceptor: { nombre: 'Interceptor', vida: 35, vel: 160, giro: 0.7, pericia: 0.9, puntos: 150, color: 0x9c2f22, detalle: 0x2a2020, ala: 'delta', colas: 1 },
  as: { nombre: 'As enemigo', vida: 190, vel: 165, giro: 0.85, pericia: 1.5, puntos: 600, color: 0x17181d, detalle: 0xff4b2e, ala: 'trapecio', colas: 2 },
};
const NIVELES = {
  facil: { dano: 0.55, punteria: 0.03, atacantes: 1, misil: 20, puntos: 0.7 },
  normal: { dano: 0.9, punteria: 0.02, atacantes: 2, misil: 13, puntos: 1 },
  dificil: { dano: 1.5, punteria: 0.012, atacantes: 3, misil: 8, puntos: 1.5 },
  libre: { dano: 0.9, punteria: 0.02, atacantes: 0, misil: 99, puntos: 1 },   // vuelo libre, sin enemigos
};
const VEL_BALA = 1000, CAIDA_BALA = 10, GRAVEDAD = 14, ALCANCE_FIJADO = 1600;

const $ = id => document.getElementById(id);
const { sin, cos, PI, max, min, abs, random, hypot } = Math;
const limitar = (v, a, b) => max(a, min(b, v));
const azar = (a, b) => a + random() * (b - a);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const angulo = a => Math.atan2(sin(a), cos(a));            // lo deja entre -PI y PI
const calma = matchMedia('(prefers-reduced-motion: reduce)').matches;
const guardado = {
  leer(k, d) { try { return localStorage.getItem('alas-' + k) ?? d; } catch { return d; } },
  poner(k, v) { try { localStorage.setItem('alas-' + k, v); } catch { /* sin almacenamiento */ } },
};

/* ---------- 2. Escena: el motor gráfico está en graficos.js ---------- */
let G;
try {
  G = crearGraficos($('mundo'));
} catch (e) {
  document.querySelector('#menu header p').textContent = 'Este navegador no puede mostrar los gráficos 3D del juego. Hace falta WebGL2: actualiza el navegador o prueba con otro.';
  $('b-volar').disabled = true;
  throw e;
}
const { escena, camara, suelo, obstaculo, techo, particula } = G;
let mapaUsado = true;
function nuevoMapa() { G.generarMapa(Math.floor(random() * 1e9)); mapaUsado = false; }   // otro mundo
nuevoMapa();

/* ---------- 3. Modelos de los jets (la nariz apunta a -Z) ---------- */
const ALAS = { // puntos [x, z] del ala derecha
  trapecio: [[1, -2.2], [7.2, 2.4], [7.2, 4], [1, 4.4]],
  delta: [[0.8, -4], [6.4, 4.2], [6.2, 5], [0.8, 4.6]],
  recta: [[1, -1.2], [8.6, 0.2], [8.6, 2.2], [1, 3]],
  flecha: [[1, -2.6], [7.4, 3.8], [7.2, 5.2], [1, 3]],
};
function placa(puntos, grosor, material) {
  const f = new THREE.Shape(puntos.map(([x, z]) => new THREE.Vector2(x, z)));
  return new THREE.Mesh(new THREE.ExtrudeGeometry(f, { depth: grosor, bevelEnabled: false }).rotateX(PI / 2), material);
}
function fuselaje(secciones, material, lados = 20) {       // secciones: [z, ancho, alto, y]
  const pos = [], ind = [];
  for (const [z, a, h, y] of secciones) for (let i = 0; i < lados; i++) {
    const t = i / lados * 2 * PI; pos.push(cos(t) * a, y + sin(t) * h, z);
  }
  for (let s = 0; s < secciones.length - 1; s++) for (let i = 0; i < lados; i++) {
    const a = s * lados + i, b = s * lados + (i + 1) % lados; ind.push(a, b, a + lados, b, b + lados, a + lados);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ind); g.computeVertexNormals();
  return new THREE.Mesh(g, material);
}
// Colores por encima de 1: brillan de verdad en HDR
const matFuego = new THREE.MeshBasicMaterial({ color: new THREE.Color(3.2, 1.1, 0.3), transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
const matNucleo = new THREE.MeshBasicMaterial({ color: new THREE.Color(8, 2.6, 0.6) });
const matOscuro = G.piel(0x2c3134, { metalness: 0.9 });
const matCabina = new THREE.MeshStandardMaterial({ color: G.lineal(0x6d5a35), roughness: 0.07, metalness: 0.95, envMapIntensity: 1.6 });
const matBlanco = new THREE.MeshStandardMaterial({ color: G.lineal(0xe9e6de), roughness: 0.4 });
// Cada modelo se construye una vez y después se copia
const moldes = new Map();
function copia(clave, construir) {
  if (!moldes.has(clave)) moldes.set(clave, G.fundir(construir()));
  const g = G.dinamico(moldes.get(clave).clone()); g.rotation.order = 'YXZ'; g.userData.llamas = g.getObjectByName('llamas'); return g;
}
const modeloMisil = color => copia('misil' + color, () => construirMisil(color));
const modeloJet = tipo => copia(tipo, () => construirJet(tipo));
const modeloBateria = () => copia('bateria', construirBateria);
const modeloLancha = () => copia('lancha', construirLancha);

function construirMisil(color = 0xff4b2e, largo = 3.6) {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, largo, 8).rotateX(PI / 2), matBlanco));
  const punta = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.7, 8).rotateX(-PI / 2), G.piel(color));
  punta.position.z = -largo / 2 - 0.35; g.add(punta);
  for (const r of [0, PI / 2]) { const a = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.6), matOscuro); a.rotation.z = r; a.position.z = largo / 2 - 0.3; g.add(a); }
  return g;
}
function construirJet(t) {
  const g = new THREE.Group();
  const piel = G.piel(t.color);
  const marca = G.piel(t.detalle);
  g.add(fuselaje([[-10, 0.04, 0.04, -0.1], [-8.4, 0.5, 0.42, -0.05], [-5.6, 0.95, 0.85, 0.05], [-2.5, 1.2, 1.1, 0.1], [2, 1.65, 1.05, 0], [5.4, 1.5, 0.95, 0], [6.6, 1.25, 0.8, 0]], piel));
  const punta = fuselaje([[-10.05, 0.04, 0.04, -0.1], [-8.4, 0.52, 0.44, -0.05], [-8, 0.6, 0.52, -0.03]], marca); g.add(punta);
  const cabina = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), matCabina);
  cabina.scale.set(0.68, 0.85, 2.3); cabina.position.set(0, 0.85, -4.1); g.add(cabina);
  for (const s of [-1, 1]) {
    const ala = placa(ALAS[t.ala].map(([x, z]) => [x * s, z]), 0.2, piel); ala.position.y = 0.1; g.add(ala);
    // Franja de color en la punta del ala
    const [, b, c] = ALAS[t.ala];
    const franja = placa([[b[0] - 1.1, b[1] - 0.45], b, c, [c[0] - 1.1, c[1]]].map(([x, z]) => [x * s, z]), 0.26, marca); franja.position.y = 0.13; g.add(franja);
    const cola = placa([[0.8, 4.6], [3.6, 7], [3.6, 8], [0.8, 7.2]].map(([x, z]) => [x * s, z]), 0.16, piel); g.add(cola);
    const toma = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.25, 4.6), piel); toma.position.set(1.45 * s, -0.25, -0.4); g.add(toma);
    const boca = new THREE.Mesh(new THREE.BoxGeometry(0.75, 1.0, 0.1), matOscuro); boca.position.set(1.45 * s, -0.25, -2.72); g.add(boca);
    if (t.ala === 'delta') g.add(placa([[0.8, -5.2], [2.7, -3.6], [2.6, -3], [0.8, -3.2]].map(([x, z]) => [x * s, z]), 0.14, piel));
    for (const x of [3.2, 4.9]) { const m = construirMisil(); m.position.set(x * s, -0.6, 2.3); g.add(m); }
  }
  for (const s of t.colas === 2 ? [-1, 1] : [0]) {
    const pts = [[0.4, 3.4], [3.6, 6.4], [3.6, 7.6], [0.4, 6.8]];
    const aleta = placa(pts, 0.16, piel), borde = placa([[2.9, 5.75], [3.65, 6.45], [3.65, 7.65], [2.9, 7.4]], 0.22, marca);
    for (const p of [aleta, borde]) { p.rotation.z = PI / 2 - s * 0.32; p.position.x = s * 1.15; g.add(p); }
  }
  const llamas = new THREE.Group();
  for (const x of t.colas === 2 ? [-0.75, 0.75] : [0]) {
    const r = t.colas === 2 ? 0.68 : 0.95;
    const tobera = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.8, 1.4, 12, 1, true).rotateX(-PI / 2), matOscuro); tobera.position.set(x, 0, 7); g.add(tobera);
    const disco = new THREE.Mesh(new THREE.CircleGeometry(r * 0.75, 12), matNucleo); disco.position.set(x, 0, 7.3); g.add(disco);
    const llama = new THREE.Mesh(new THREE.ConeGeometry(r * 0.75, 5, 12, 1, true).rotateX(PI / 2).translate(0, 0, 2.5), matFuego); llama.position.set(x, 0, 7.3); llamas.add(llama);
  }
  llamas.name = 'llamas'; g.add(llamas);
  return g;
}
function construirBateria() {                             // cañón antiaéreo doble sobre plataforma
  const g = new THREE.Group(), verde = G.piel(0x5d6648), caja = (a, b, c, x, y, z, m, rx = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), m); o.position.set(x, y, z); o.rotation.x = rx; g.add(o); };
  caja(13, 2, 13, 0, 1, 0, matOscuro); caja(7, 4, 8, 0, 4, 1, verde); caja(8.5, 5, 1, 0, 6.5, -3, verde, -0.25); for (const s of [-1, 1]) caja(0.8, 0.8, 13, 1.8 * s, 9.5, -8, matOscuro, 0.4); caja(3, 3, 0.6, 0, 11, 4, G.piel(0xc83a24)); return g;
}
function construirLancha() {
  const g = new THREE.Group();
  const gris = G.piel(0x7a868d), rojo = G.piel(0xc83a24);
  const casco = fuselaje([[-26, 0.3, 1, 5], [-14, 4.5, 5, 2.5], [6, 6, 5.5, 1.5], [22, 5.4, 5, 1.5], [22.1, 0.1, 0.1, 1.5]], gris, 8); g.add(casco);
  const caja = (a, b, c, y, z, m) => { const o = new THREE.Mesh(new THREE.BoxGeometry(a, b, c), m); o.position.set(0, y, z); g.add(o); };
  caja(8, 6, 14, 9, 4, gris); caja(6, 4, 7, 14, 2, rojo); caja(0.6, 12, 0.6, 21, 4, matOscuro); caja(5, 1, 1, 24, 4, matOscuro); caja(3, 3, 4, 8, -11, rojo); caja(0.7, 0.7, 9, 9, -16, matOscuro);
  return g;
}

/* ---------- 4. Explosiones (las partículas viven en la GPU, ver graficos.js) ---------- */
const disperso = f => V(azar(-1, 1), azar(-1, 1), azar(-1, 1)).normalize().multiplyScalar(f * random());
const CERO = V();
function explosion(pos, t = 1) {
  // Último número de particula(): 0 humo, 1 fuego, 2 chispa
  particula(pos, CERO, 0.22, 120 * t, 70 * t, 1, 0.9, 0.7, 1, 1);
  for (let i = 0; i < 90 * t; i++) particula(pos, disperso(150 * t), azar(0.35, 1.1), 9 * t, 30 * t, 1, azar(0.45, 0.75), 0.25, 0.6, 1);
  for (let i = 0; i < 110 * t; i++) particula(pos, disperso(105 * t), azar(1.6, 4.2), 10 * t, 48 * t, 0.3, 0.27, 0.26, 0.5, 0);
  for (let i = 0; i < 160 * t; i++) particula(pos, disperso(420 * t), azar(0.6, 2), 1.6, 0.5, 1, 0.8, 0.45, 1, 2);
  for (let k = 0; k < 7 * t; k++) {                        // restos que caen dejando humo
    const v = disperso(260 * t); for (let i = 0; i < 9; i++) particula(pos, v.clone().multiplyScalar(1 - i * 0.07), azar(1, 2), 4, 13, 0.32, 0.28, 0.26, 0.55, 0);
  }
  const d = pos.distanceTo(camara.position);
  sonido.explosion(limitar(1.2 - d / 1500, 0.08, 1) * min(1, t), d);
  if (!calma) temblor = max(temblor, limitar(1 - d / 500, 0, 1) * t);
}

/* ---------- 5. Sonido sintetizado (sin archivos) ---------- */
const sonido = {
  ctx: null, mudo: guardado.leer('mudo', '0') === '1',
  iniciar() {
    if (this.ctx) { this.ctx.resume().catch(() => {}); return; }
    const C = window.AudioContext || window.webkitAudioContext; if (!C) return;
    const c = this.ctx = new C();
    this.salida = c.createGain(); this.salida.gain.value = this.mudo ? 0 : 0.5;
    this.salida.connect(c.createDynamicsCompressor()).connect(c.destination);
    const b = this.ruido = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = random() * 2 - 1;
    const n = c.createBufferSource(); n.buffer = b; n.loop = true;
    this.fMotor = c.createBiquadFilter(); this.fMotor.type = 'bandpass'; this.fMotor.frequency.value = 250; this.fMotor.Q.value = 0.6;
    this.gMotor = c.createGain(); this.gMotor.gain.value = 0;
    n.connect(this.fMotor).connect(this.gMotor).connect(this.salida); n.start();
    this.gFijado = c.createGain(); this.gFijado.gain.value = 0;
    const o = c.createOscillator(); o.type = 'square'; o.frequency.value = 1150; o.connect(this.gFijado).connect(this.salida); o.start();
  },
  alternar() { this.mudo = !this.mudo; guardado.poner('mudo', this.mudo ? '1' : '0'); if (this.ctx) this.salida.gain.value = this.mudo ? 0 : 0.5; },
  motor(v, turbo) {
    if (!this.ctx) return; const t = this.ctx.currentTime;
    this.gMotor.gain.setTargetAtTime(v ? 0.16 + turbo * 0.16 : 0, t, 0.15); this.fMotor.frequency.setTargetAtTime(140 + v * 1.4 + turbo * 260, t, 0.15);
  },
  fijado(on) { if (this.ctx) this.gFijado.gain.setTargetAtTime(on ? 0.018 : 0, this.ctx.currentTime, 0.01); },
  soplo(dur, f0, f1, vol, espera = 0) {
    if (!this.ctx || this.mudo) return; const c = this.ctx, t = c.currentTime + espera, n = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    n.buffer = this.ruido; f.type = 'lowpass'; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    n.connect(f).connect(g).connect(this.salida); n.start(t, random()); n.stop(t + dur);
  },
  tono(f0, f1, dur, vol, tipo = 'square', espera = 0) {
    if (!this.ctx || this.mudo) return; const c = this.ctx, t = c.currentTime + espera, o = c.createOscillator(), g = c.createGain();
    o.type = tipo; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur); o.connect(g).connect(this.salida); o.start(t); o.stop(t + dur);
  },
  canon() { this.soplo(0.09, 2600, 500, 0.45); this.tono(170, 60, 0.07, 0.2); },
  misil() { this.soplo(1.1, 4500, 300, 0.6); },
  explosion(v, d) { const e = min(4, d / 343); this.soplo(1.5 + e, 1300 / (1 + e), 45, 1.3 * v, e); this.tono(95, 28, 0.8, 0.7 * v, 'sine', e); },   // el sonido tarda en llegar
  golpe() { this.soplo(0.12, 900, 200, 0.7); },
  impacto() { this.tono(1500, 900, 0.05, 0.09); },
  alarma() { this.tono(880, 880, 0.09, 0.14); },
  aviso() { this.tono(440, 660, 0.25, 0.12, 'triangle'); },
};

/* ---------- 6. Controles ---------- */
const teclas = new Set(), raton = { x: 0, y: 0, activo: false }, tactil = { x: 0, y: 0, activo: false };
const mandos = { canon: false, turbo: false };             // botones del ratón o táctiles mantenidos
const VUELO = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const jugando = () => estado.fase === 'juego' || estado.fase === 'derribado';
addEventListener('keydown', e => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'KeyM' && !e.repeat) { sonido.alternar(); mensaje(sonido.mudo ? 'Sonido apagado' : 'Sonido encendido', 1); }
  if ((e.code === 'KeyP' || e.code === 'Escape') && !e.repeat) {
    if (jugando()) pausar(); else if (estado.fase === 'pausa') reanudar();
    return;
  }
  if (!jugando()) return;
  if (VUELO.includes(e.code) || e.code === 'Space') e.preventDefault();
  if (VUELO.includes(e.code)) raton.activo = false;
  teclas.add(e.code);
  if (e.repeat) return;
  if (e.code === 'KeyE') lanzarMisil();
  if (e.code === 'KeyR') lanzarCohetes();
  if (e.code === 'KeyF') lanzarBengalas();
  if (e.code === 'KeyT') cambiarBlanco();
});
addEventListener('keyup', e => teclas.delete(e.code));
let rx = 0, ry = 0;
$('mundo').addEventListener('pointermove', e => {
  if (e.pointerType === 'touch') return;
  if (!raton.activo && hypot(e.clientX - rx, e.clientY - ry) < 12) return;
  raton.activo = true; rx = e.clientX; ry = e.clientY;
  const r = min(innerWidth, innerHeight) * 0.42;
  raton.x = limitar((e.clientX - innerWidth / 2) / r, -1, 1); raton.y = limitar((innerHeight / 2 - e.clientY) / r, -1, 1);
});
$('mundo').addEventListener('pointerdown', e => {
  if (e.pointerType === 'touch') { document.body.classList.add('con-tactil'); return; }
  if (e.button === 0) mandos.canon = true;
  if (e.button === 2) lanzarMisil();
});
addEventListener('pointerup', e => { if (e.pointerType !== 'touch') mandos.canon = false; });
addEventListener('contextmenu', e => { if (estado.fase !== 'menu') e.preventDefault(); });
function soltarTodo() { teclas.clear(); mandos.canon = mandos.turbo = false; tactil.x = tactil.y = 0; tactil.activo = false; }
addEventListener('blur', () => { if (estado.fase === 'juego') pausar(); soltarTodo(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && jugando()) pausar(); });

if (matchMedia('(pointer: coarse)').matches) document.body.classList.add('con-tactil');
{
  const zona = $('palanca'), bola = zona.firstElementChild;
  const mover = e => {
    const r = zona.getBoundingClientRect(); let x = (e.clientX - r.left - r.width / 2) / 55, y = (e.clientY - r.top - r.height / 2) / 55;
    const l = hypot(x, y); if (l > 1) { x /= l; y /= l; }
    tactil.x = x; tactil.y = -y; tactil.activo = true; bola.style.transform = `translate(${x * 45}px,${y * 45}px)`;
  };
  zona.addEventListener('pointerdown', e => { zona.setPointerCapture(e.pointerId); mover(e); });
  zona.addEventListener('pointermove', e => { if (zona.hasPointerCapture(e.pointerId)) mover(e); });
  for (const t of ['pointerup', 'pointercancel']) zona.addEventListener(t, () => { tactil.x = tactil.y = 0; tactil.activo = false; bola.style.transform = ''; });
  for (const b of document.querySelectorAll('[data-t]')) {
    const t = b.dataset.t;
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      if (t in mandos) mandos[t] = true; else ({ misil: lanzarMisil, cohete: lanzarCohetes, bengala: lanzarBengalas })[t]();
    });
    for (const f of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(f, () => { if (t in mandos) mandos[t] = false; });
  }
}
function leerPalanca() {
  const inv = $('invertir').checked ? -1 : 1, t = (...c) => c.some(k => teclas.has(k)) ? 1 : 0;
  const x = t('KeyD', 'ArrowRight') - t('KeyA', 'ArrowLeft'), y = t('KeyW', 'ArrowUp') - t('KeyS', 'ArrowDown');
  if (x || y) return [x, y * inv];
  if (tactil.activo) return [tactil.x, tactil.y * inv];
  if (raton.activo) { const c = v => Math.sign(v) * max(0, abs(v) - 0.06) / 0.94; return [c(raton.x), c(raton.y) * inv]; }
  return [0, 0];
}

/* ---------- 7. Vuelo y armas ---------- */
const estado = { extras: guardado.leer('extras', '0') === '1', fase: 'menu', jet: guardado.leer('jet', 'halcon'), nivel: guardado.leer('nivel', 'normal') };
if (!JETS[estado.jet]) estado.jet = 'halcon';
if (!NIVELES[estado.nivel]) estado.nivel = 'normal';
let jugador = null, enemigos = [], balas = [], cohetes = [], bengalas = [], caidos = [], fuegos = [], temblor = 0, reloj = 0;

function direccion(yaw, pitch, v = V()) { return v.set(-sin(yaw) * cos(pitch), sin(pitch), -cos(yaw) * cos(pitch)); }
function crearJet(tipo, pos, yaw, bando) {
  const malla = modeloJet(tipo); malla.position.copy(pos); escena.add(malla);
  return { tipo, malla, bando, pos: malla.position, yaw, pitch: 0, gx: 0, gy: 0, arriba: V(0, 1, 0), guia: V(0, 1, 0), rAlabeo: 0, g: GRAVEDAD, v: tipo.vel, dir: direccion(yaw, 0), vel: V(), vida: tipo.vida, vidaMax: tipo.vida, radio: bando ? 14 : 8, vivo: true, recarga: 0, turbo: 0 };
}
/* Aerodinámica del jugador. La palanca pide un viraje y el avión alabea y tira para lograrlo:
   - la sustentación crece con el cuadrado de la velocidad: lento se vira peor, y muy lento entra en pérdida
   - virar fuerte crea resistencia y gasta velocidad; subir la gasta y bajar la devuelve
   - se pueden hacer rizos completos: 'guia' es la vertical de la cámara, que se endereza poco a poco */
const _der = V(), _peso = V(), _pide = V(), _rumbo = V();
const giroHacia = (de, a, eje) => Math.atan2(_a.copy(de).cross(a).dot(eje), de.dot(a));
function volar(j, x, y, turbo, freno, dt) {
  const s = 1 - Math.exp(-9 * dt), sano = 0.75 + 0.25 * limitar(j.vida / j.vidaMax * 2.5, 0, 1), gMax = j.tipo.giro * j.tipo.vel * sano, vr = j.v / j.tipo.vel, disp = gMax * min(1, (vr / 0.74) ** 2);
  j.gx += (limitar(x, -1, 1) - j.gx) * s; j.gy += (limitar(y, -1, 1) - j.gy) * s;
  j.guia.addScaledVector(j.dir, -j.guia.dot(j.dir)).normalize(); _der.copy(j.dir).cross(j.guia).normalize();
  _peso.copy(CIELO).addScaledVector(j.dir, -j.dir.y); const plano = _peso.length();
  _pide.copy(_der).multiplyScalar(j.gx * disp).addScaledVector(j.guia, j.gy * disp * (j.gy < 0 ? 0.6 : 1)); if (_pide.length() > disp) _pide.setLength(disp); _pide.addScaledVector(_peso, GRAVEDAD);
  // Las alas se inclinan hacia donde hace falta empujar
  const v = _pide.dot(j.guia); _rumbo.copy(_der).multiplyScalar(_pide.dot(_der)).addScaledVector(j.guia, max(v, abs(v) * 0.4 + gMax * 0.1)).normalize();
  const vuelco = 4.4 * j.tipo.giro * limitar(vr * 1.2, 0.4, 1); j.rAlabeo += (limitar(giroHacia(j.arriba, _rumbo, j.dir) * 6, -vuelco, vuelco) - j.rAlabeo) * (1 - Math.exp(-12 * dt)); j.arriba.applyAxisAngle(j.dir, j.rAlabeo * dt);
  const g = limitar(_pide.dot(j.arriba), -disp * 0.6, disp + GRAVEDAD); j.g += (g - j.g) * (1 - Math.exp(-11 * dt));
  _pide.addScaledVector(j.arriba, -_pide.dot(j.arriba));   // lo que falta lo pone en parte el timón
  estado.perdida = limitar((82 - j.v) / 26, 0, 1);
  j.dir.addScaledVector(j.arriba, j.g / j.v * dt).addScaledVector(_pide, 0.45 / j.v * dt).addScaledVector(_peso, -GRAVEDAD * (1 + estado.perdida * 4) / j.v * dt); if (estado.perdida) j.dir.add(disperso(estado.perdida * 0.012)); j.dir.normalize();
  j.arriba.addScaledVector(j.dir, -j.arriba.dot(j.dir)).normalize(); j.guia.addScaledVector(j.dir, -j.guia.dot(j.dir)).normalize();
  _peso.copy(CIELO).addScaledVector(j.dir, -j.dir.y); if (_peso.lengthSq() > 0.003) { const t = plano * (0.2 + 1.7 * (1 - min(1, abs(j.gy)))); j.guia.applyAxisAngle(j.dir, limitar(giroHacia(j.guia, _peso.normalize(), j.dir) * 2, -t, t) * dt); }
  // Empuje, resistencia y peso
  const aire = 1 - 0.75 * limitar((j.pos.y - 1300) / 1900, 0, 1), empuje = 30 * (turbo ? 2.7 : freno ? 0.1 : 1) * sano * aire;
  j.v += (empuje - 30 * vr * vr * (freno ? 2.3 : 1) - 17 * (j.g / gMax) ** 2 / max(vr * vr, 0.3) - GRAVEDAD * j.dir.y) * dt; j.v = limitar(j.v, 38, 340);
  j.vel.copy(j.dir).multiplyScalar(j.v); j.pos.addScaledVector(j.vel, dt); j.yaw = Math.atan2(-j.dir.x, -j.dir.z); j.pitch = Math.asin(limitar(j.dir.y, -1, 1)); ponerRumbo(j); j.malla.rotateX(limitar(j.g / gMax, -0.5, 1) * 0.09 + estado.perdida * 0.2);   // ángulo de ataque
  const carga = j.g / gMax; estado.fatiga = limitar(estado.fatiga + (carga > 0.8 ? dt / 5 : -dt / 2.2), 0, 1);
  j.malla.userData.llamas.scale.set(1, 1, (0.45 + j.turbo * 1.3) * azar(0.8, 1.15));
  if (carga > 0.6) for (const s of [-1, 1]) for (const z of [3.5, 5.2]) particula(V(6.8 * s, 0, z).applyQuaternion(j.malla.quaternion).add(j.pos), CERO, 0.6, 1.2, 1.9, 1, 0.97, 0.93, 0.26, 0);
  if (carga > 0.82 && random() < dt * 70) particula(V(azar(-4, 4), 0.8, azar(-1, 3)).applyQuaternion(j.malla.quaternion).add(j.pos), _a.copy(j.vel).multiplyScalar(0.8), 0.16, 2.5, 5, 1, 1, 1, 0.22, 0);   // condensación sobre las alas
  humear(j, dt);
}

// Vuelo realista de los cazas enemigos: para virar tienen que alabear y tirar de la palanca.
// Las alas solo empujan hacia el techo del avión, con un límite de fuerza G y de alabeo.
const _d = V(), _q = V(), _l = V(), _m4 = new THREE.Matrix4(), CIELO = V(0, 1, 0);
function pilotar(e, meta, velObjetivo, dt, esfuerzo = 1) {
  const gMax = e.tipo.giro * e.tipo.vel * esfuerzo * limitar(e.v / e.tipo.vel, 0.45, 1.1);
  _d.copy(meta).sub(e.pos).normalize(); let ang = e.dir.angleTo(_d);
  _q.copy(_d).addScaledVector(e.dir, -_d.dot(e.dir)); if (_q.lengthSq() < 1e-5) _q.copy(e.arriba); _q.normalize();
  // Empuje que hace falta: girar hacia la meta y sostener el peso
  _l.copy(_q).multiplyScalar(min(gMax, ang * e.v * 1.7)).addScaledVector(CIELO, GRAVEDAD); _l.addScaledVector(e.dir, -_l.dot(e.dir));
  const pide = _l.length(); _l.normalize();
  const seno = _a.copy(e.arriba).cross(_l).dot(e.dir), alabeo = Math.atan2(seno, e.arriba.dot(_l)), rAnt = e.rAlabeo;
  e.rAlabeo += (limitar(alabeo * 3.2, -2.6, 2.6) - e.rAlabeo) * (1 - Math.exp(-7 * dt)); e.arriba.applyAxisAngle(e.dir, e.rAlabeo * dt);
  // Solo tira fuerte cuando las alas ya apuntan hacia donde quiere ir
  const g = limitar(pide * max(0, cos(alabeo)), 0, gMax + GRAVEDAD); e.g += (g - e.g) * (1 - Math.exp(-5 * dt));
  e.dir.addScaledVector(e.arriba, e.g / e.v * dt).addScaledVector(CIELO, -GRAVEDAD / e.v * dt).normalize();
  e.arriba.addScaledVector(e.dir, -e.arriba.dot(e.dir)).normalize();
  // Energía: el viraje frena, subir frena y bajar acelera
  e.v += ((velObjetivo - e.v) * 0.7 - e.dir.y * GRAVEDAD * 1.6 - (e.g / (e.tipo.giro * e.tipo.vel)) ** 2 * 16) * dt; e.v = limitar(e.v, 70, 270);
  e.vel.copy(e.dir).multiplyScalar(e.v); e.pos.addScaledVector(e.vel, dt); if (e.pos.y > 2400) e.pos.y = 2400;
  e.gx = e.g / gMax; ponerRumbo(e);
  e.malla.userData.llamas.scale.set(1, 1, (0.45 + e.turbo * 1.3) * azar(0.8, 1.15));
  if (e.g > gMax * 0.72) for (const s of [-1, 1]) for (const z of [3.5, 5.2]) particula(V(6.8 * s, 0, z).applyQuaternion(e.malla.quaternion).add(e.pos), CERO, 0.7, 1.2, 2, 1, 0.97, 0.93, 0.28, 0);
  humear(e, dt);
}
function ponerRumbo(e) {
  _q.copy(e.dir).cross(e.arriba).normalize(); _l.copy(e.dir).negate(); _m4.makeBasis(_q, e.arriba, _l); e.malla.quaternion.setFromRotationMatrix(_m4);
}
function humear(e, dt) {                                   // humo según el daño, y fuego cuando está casi perdido
  const k = e.vida / e.vidaMax;
  if (k < 0.6 && random() < dt * 45) particula(e.pos, disperso(8), 1.6, 3, 15, k < 0.3 ? 0.17 : 0.6, k < 0.3 ? 0.15 : 0.58, k < 0.3 ? 0.15 : 0.56, 0.55, 0);
  if (k < 0.3 && random() < dt * 40) particula(e.pos, disperso(10), 0.35, 5, 2, 1, 0.55, 0.2, 0.7, 1);
}

const MAX_BALAS = 500;
const mallaBalas = new THREE.InstancedMesh(new THREE.BoxGeometry(0.55, 0.55, 15), new THREE.MeshBasicMaterial(), MAX_BALAS);
mallaBalas.frustumCulled = false; escena.add(mallaBalas);
const colorBala = [new THREE.Color(9, 6, 2), new THREE.Color(9, 1.6, 0.7)];
for (let i = 0; i < MAX_BALAS; i++) mallaBalas.setColorAt(i, colorBala[0]);
mallaBalas.count = 0;                                      // después de reservar los colores
function disparar(origen, dir, bando, dano, error = 0, trazadora = true, propia = CERO) {
  if (balas.length >= MAX_BALAS) return;
  const d = dir.clone().add(disperso(error)).normalize();
  balas.push({ pos: origen.clone().addScaledVector(d, 13), vel: d.multiplyScalar(VEL_BALA).add(propia), vida: 1.25, bando, dano, trazadora });
}
function anticipar(desde, obj, propia = CERO) {            // punto al que disparar: avance del blanco, velocidad propia y caída de la bala
  const rel = obj.vel.clone().sub(propia); let t = desde.distanceTo(obj.pos) / VEL_BALA; t = obj.pos.clone().addScaledVector(rel, t).distanceTo(desde) / VEL_BALA;
  const p = obj.pos.clone().addScaledVector(rel, t); p.y += CAIDA_BALA * t * t / 2; return p;
}
const _a = V(), _b = V();
function distSegmento(p, a, b) {                           // distancia de un punto a un segmento
  _a.copy(b).sub(a); const t = limitar(_b.copy(p).sub(a).dot(_a) / (_a.lengthSq() || 1), 0, 1); return _b.copy(a).addScaledVector(_a, t).distanceTo(p);
}
const matriz = new THREE.Object3D();
function chispazo(pos, vel) {                              // impacto en el fuselaje: destello, chispas y trozos de chapa
  particula(pos, vel, 0.16, 9, 4, 1, 0.8, 0.45, 1, 1);
  for (let i = 0; i < 7; i++) particula(pos, vel.clone().multiplyScalar(0.7).add(disperso(90)), azar(0.2, 0.6), 0.9, 0.4, 1, 0.8, 0.45, 1, 2);
  particula(pos, vel.clone().multiplyScalar(0.5), 0.6, 2, 7, 0.4, 0.38, 0.36, 0.5, 0);
}
function moverBalas(dt) {
  const antes = V();
  balas = balas.filter(b => {
    antes.copy(b.pos); b.vel.y -= CAIDA_BALA * dt; b.pos.addScaledVector(b.vel, dt); b.vida -= dt; if (b.vida <= 0) return false;
    if (b.pos.y < 460) {                                   // choca con el agua, el suelo o un edificio
      const h = obstaculo(b.pos.x, b.pos.z); if (b.pos.y < h) { if (h > 0.1) for (let i = 0; i < 3; i++) particula(antes, disperso(40), 0.35, 0.8, 0.4, 1, 0.8, 0.45, 1, 2); particula(antes, V(0, h > 0.1 ? 9 : 34, 0), 0.8, 3, 11, h > 0.1 ? 0.6 : 0.95, h > 0.1 ? 0.57 : 0.93, h > 0.1 ? 0.53 : 0.88, 0.6, 0); return false; }
    }
    if (b.bando) {
      if (jugador.vivo && distSegmento(jugador.pos, antes, b.pos) < jugador.radio) { chispazo(b.pos, jugador.vel); herirJugador(b.dano); return false; }
    } else for (const e of enemigos) if (e.vivo && distSegmento(e.pos, antes, b.pos) < e.radio) {
      estado.aciertos++; marcaImpacto = 0.15; sonido.impacto(); chispazo(b.pos, e.vel); herirEnemigo(e, b.dano * limitar(0.55 + b.vida * 0.55, 0.6, 1.15)); return false;
    }
    return true;
  });
  mallaBalas.count = balas.length;
  balas.forEach((b, i) => {
    matriz.position.copy(b.pos); matriz.lookAt(_a.copy(b.pos).add(b.vel)); if (b.trazadora) matriz.scale.set(1, 1, 1.5); else matriz.scale.set(0.3, 0.3, 0.45); matriz.updateMatrix();
    mallaBalas.setMatrixAt(i, matriz.matrix); mallaBalas.setColorAt(i, colorBala[b.bando]);
  });
  mallaBalas.instanceMatrix.needsUpdate = mallaBalas.instanceColor.needsUpdate = true;
}
function proyectil(j, objetivo, bando, lado, op) {
  const malla = modeloMisil(bando ? 0xff4b2e : 0x1b7f8c); malla.scale.setScalar(op.cohete ? 0.9 : 1.3); escena.add(malla);
  malla.position.copy(V(4 * lado, -1.4, 0).applyEuler(j.malla.rotation).add(j.pos));
  cohetes.push({ malla, pos: malla.position, dir: j.dir.clone(), v: j.v + 40, objetivo, bando, vida: op.vida, giro: op.giro, vmax: op.vmax, dano: op.dano, area: op.area, cohete: op.cohete });
  sonido.misil();
}
let ladoArma = 1;
function lanzarMisil() {
  if (!estado.extras) return;
  if (estado.fase !== 'juego') return;
  if (estado.misiles <= 0) return mensaje('Sin misiles', 0.9);
  if (!estado.blanco || estado.fijado < 1) return mensaje('Apunta hasta fijar el blanco', 1.1);
  if (estado.reMisil > 0) return;
  estado.misiles--; estado.reMisil = 0.6; ladoArma *= -1;
  proyectil(jugador, estado.blanco, 0, ladoArma, { vida: 7, giro: 2.1, vmax: 420, dano: 60, area: 20 });
}
function lanzarCohetes() {
  if (!estado.extras) return;
  if (estado.fase !== 'juego') return;
  if (estado.cohetes <= 0) return mensaje('Sin cohetes', 0.9);
  if (estado.reCohete > 0) return;
  estado.reCohete = 0.35;
  for (const l of [-1, 1]) if (estado.cohetes > 0) { estado.cohetes--; proyectil(jugador, null, 0, l, { vida: 3.2, giro: 0, vmax: 560, dano: 45, area: 34, cohete: true }); }
}
function lanzarBengalas() {
  if (!estado.extras) return;
  if (estado.fase !== 'juego' || estado.reBengala > 0) return;
  if (estado.bengalas <= 0) return mensaje('Sin bengalas', 0.9);
  estado.bengalas--; estado.reBengala = 1;
  for (let i = 0; i < 8; i++) bengalas.push({ pos: jugador.pos.clone(), vel: jugador.vel.clone().multiplyScalar(0.55).add(disperso(70)).add(V(0, -15, 0)), vida: 2.6 });
  for (const m of cohetes) if (m.objetivo === jugador && random() < 0.85) m.objetivo = bengalas[bengalas.length - 1 - Math.floor(random() * 8)];
  sonido.soplo(0.5, 6000, 1500, 0.4);
}
function estallar(m) {
  m.vida = 0; explosion(m.pos, 0.55);
  if (m.bando) { if (jugador.vivo && m.pos.distanceTo(jugador.pos) < m.area + 6) herirJugador(m.dano); return; }
  for (const e of enemigos) if (e.vivo && m.pos.distanceTo(e.pos) < m.area + e.radio) { marcaImpacto = 0.25; herirEnemigo(e, m.dano); }
}
function moverCohetes(dt) {
  const antes = V(), quiere = V();
  for (const m of cohetes) {
    if (m.vida <= 0) continue;
    m.vida -= dt; m.v = min(m.vmax, m.v + 420 * dt);
    if (m.objetivo) {
      if (m.objetivo.vida <= 0) m.objetivo = null;
      else {
        const t = m.pos.distanceTo(m.objetivo.pos) / m.v;
        quiere.copy(m.objetivo.pos).addScaledVector(m.objetivo.vel, min(t, 1.2)).sub(m.pos).normalize();
        const a = m.dir.angleTo(quiere); if (a > 0.0001) m.dir.lerp(quiere, min(1, m.giro * dt / a)).normalize();
      }
    }
    antes.copy(m.pos); m.pos.addScaledVector(m.dir, m.v * dt);
    m.malla.lookAt(_a.copy(m.pos).sub(m.dir));             // el eje +Z mira hacia atrás
    for (let k = 0; k < 3; k++) particula(_a.copy(antes).lerp(m.pos, k / 3), disperso(5), m.cohete ? 0.6 : 1.3, 2.5, 8, 0.96, 0.92, 0.88, 0.5, 0);
    particula(m.pos, CERO, 0.07, 11, 6, 1, 0.65, 0.3, 1, 1);
    let choca = m.vida <= 0 || m.pos.y < obstaculo(m.pos.x, m.pos.z) + 1;
    if (!choca && m.bando) choca = jugador.vivo && distSegmento(jugador.pos, antes, m.pos) < 12;
    if (!choca && !m.bando) choca = enemigos.some(e => e.vivo && distSegmento(e.pos, antes, m.pos) < e.radio + 5);
    if (!choca && m.objetivo && !m.objetivo.malla) choca = m.pos.distanceTo(m.objetivo.pos) < 18;  // cayó en una bengala
    if (choca) estallar(m);
  }
  cohetes = cohetes.filter(m => m.vida > 0 || (escena.remove(m.malla), false));
  bengalas = bengalas.filter(b => {
    b.vida -= dt; b.vel.multiplyScalar(Math.exp(-dt)); b.vel.y -= 25 * dt; b.pos.addScaledVector(b.vel, dt);
    particula(b.pos, CERO, 0.12, 15, 8, 1, 0.8, 0.5, 1, 1); particula(b.pos, disperso(4), 0.9, 3, 9, 1, 0.93, 0.88, 0.35, 0); return b.vida > 0;
  });
}
function herirEnemigo(e, dano) {
  e.vida -= dano; if (!e.lancha) e.tocado = true;
  if (e.vida > 0 || !e.vivo) return;
  e.vivo = false; e.vida = 0; 
  if (e.lancha || random() < 0.3) { explosion(e.pos, e.lancha ? 1.7 : 1.2); escena.remove(e.malla); }
  else { explosion(e.pos, 0.4); caidos.push(Object.assign(e, { queda: azar(2.5, 6), giroC: azar(1.5, 5) * (random() < 0.5 ? -1 : 1) })); }   // cae ardiendo
  estado.racha = reloj - estado.ultimo < 6 ? estado.racha + 1 : 1; estado.ultimo = reloj; estado.derribos++;
  const p = Math.round(e.tipo.puntos * NIVELES[estado.nivel].puntos * estado.racha); estado.puntos += p;
  mensaje((e.flota ? 'Lancha hundida' : e.lancha ? 'Batería destruida' : e.tipo === ENEMIGOS.as ? 'As derribado' : 'Derribado') + ' +' + p + (estado.racha > 1 ? ' (racha x' + estado.racha + ')' : ''), 1.5);
  if (estado.blanco === e) { estado.blanco = null; estado.fijado = 0; }
}
function moverCaidos(dt) {
  fuegos = fuegos.filter(f => {                            // incendio donde se estrelló un avión, con su columna de humo
    if (random() < dt * 14) particula(f.pos, V(azar(-6, 6), azar(16, 28), azar(-6, 6)), azar(5, 8), 9, 52, 0.17, 0.15, 0.15, 0.5, 0);
    if (random() < dt * 25) particula(_a.copy(f.pos).add(disperso(9)), V(0, 14, 0), 0.6, 9, 3, 1, 0.55, 0.2, 0.8, 1); return (f.queda -= dt) > 0;
  });
  caidos = caidos.filter(e => {
    e.queda -= dt; e.vel.y -= GRAVEDAD * 2.6 * dt; e.vel.multiplyScalar(Math.exp(-0.12 * dt)); e.pos.addScaledVector(e.vel, dt);
    e.dir.lerp(_d.copy(e.vel).normalize(), min(1, dt * 1.5)).normalize(); e.arriba.applyAxisAngle(e.dir, e.giroC * dt); e.arriba.addScaledVector(e.dir, -e.arriba.dot(e.dir)).normalize(); ponerRumbo(e);
    for (let i = 0; i < 4; i++) particula(_a.copy(e.pos).addScaledVector(e.vel, -dt * i / 4), disperso(9), azar(1.8, 3), 7, 22, 0.15, 0.13, 0.13, 0.65, 0);
    particula(e.pos, disperso(12), 0.4, 9, 3, 1, 0.6, 0.22, 0.8, 1);
    if (e.pos.y > obstaculo(e.pos.x, e.pos.z) + 3) return true;
    explosion(e.pos, 1.3); if (suelo(e.pos.x, e.pos.z) > 0.5) fuegos.push({ pos: e.pos.clone(), queda: 25 }); escena.remove(e.malla); return false;
  });
}
function herirJugador(dano) {
  if (!jugador.vivo || estado.inmune > 0) return;
  jugador.vida -= dano * NIVELES[estado.nivel].dano; estado.golpe = min(1, estado.golpe + dano / 25); sonido.golpe(); if (!calma) temblor = max(temblor, min(0.6, dano / 40));
  if (jugador.vida > 0) return;
  jugador.vida = 0; jugador.vivo = false; explosion(jugador.pos, 1.6); jugador.malla.visible = false;
  estado.fase = 'derribado'; estado.espera = 2.6; estado.fijado = 0; mensaje('Te han derribado', 2.4);
}

/* ---------- 8. Enemigos ---------- */
function crearEnemigo(tipo, i, total) {
  const a = jugador.yaw + PI + (i - (total - 1) / 2) * 0.32, r = azar(1300, 1700);   // aparecen delante
  const pos = V(sin(a) * r + jugador.pos.x, 0, cos(a) * r + jugador.pos.z);
  pos.y = max(techo(pos.x, pos.z) + 200, jugador.pos.y + azar(-150, 250));
  const e = crearJet(tipo, pos, Math.atan2(-(jugador.pos.x - pos.x), -(jugador.pos.z - pos.z)), 1);
  Object.assign(e, { tactica: 'rondar', reloj: azar(0, 2), calma: 0, lado: random() < 0.5 ? -1 : 1, huida: V(), nivelVuelo: azar(-120, 220), reMisil: azar(5, 12), rafaga: 0 });
  if (tipo === ENEMIGOS.as) { e.vida = e.vidaMax = tipo.vida + estado.ola * 10; e.malla.scale.setScalar(1.25); e.radio = 17; }
  enemigos.push(e);
}
function crearLancha() {                                   // en el agua, una lancha; si no hay agua cerca, una batería en una azotea
  const poner = (malla, x, y, z, nombre) => { malla.position.set(x, y, z); malla.rotation.y = azar(0, 6); escena.add(malla); enemigos.push({ lancha: true, flota: nombre === 'Lancha', bando: 1, tipo: { nombre, puntos: 200 }, malla, pos: malla.position, vel: V(), vida: 80, vidaMax: 80, radio: nombre === 'Lancha' ? 24 : 17, vivo: true, recarga: 0, rafaga: 0, fase: azar(0, 6) }); };
  const agua = random() < 0.5;
  for (let n = 0; n < 160; n++) {
    const a = azar(0, 2 * PI), r = azar(600, 2300), x = jugador.pos.x + sin(a) * r, z = jugador.pos.z + cos(a) * r;
    if (agua && n < 80) { if (![[0, 0], [45, 0], [-45, 0], [0, 45], [0, -45]].some(([i, j]) => suelo(x + i, z + j) > 0)) return poner(modeloLancha(), x, 0, z, 'Lancha'); continue; }
    const c = G.manzana(Math.floor(x / 120), Math.floor(z / 120)).cajas.find(c => c[7] < 3 && c[2] > 24 && c[3] > 24 && c[5] < 170); if (c && obstaculo(c[0], c[1]) < c[5] + 9) return poner(modeloBateria(), c[0], obstaculo(c[0], c[1]), c[1], 'Batería');
  }
  const x = jugador.pos.x + azar(-1500, 1500), z = jugador.pos.z + azar(-1500, 1500), y = obstaculo(x, z); poner(y > 0 ? modeloBateria() : modeloLancha(), x, y, z, y > 0 ? 'Batería' : 'Lancha');
}
function pensarLancha(e, dt) {
  if (e.flota) e.malla.rotation.z = sin(reloj * 1.1 + e.fase) * 0.05; else if (jugador.vivo) e.malla.rotation.y = Math.atan2(-(jugador.pos.x - e.pos.x), -(jugador.pos.z - e.pos.z));
  e.recarga -= dt; const d = e.pos.distanceTo(jugador.pos);
  if (d > 5000) { e.vivo = false; e.lejos = true; escena.remove(e.malla); return; }   // se quedó atrás: mapa abierto
  if (!jugador.vivo || d > 1000) return;
  if (e.recarga <= 0) {
    e.rafaga = e.rafaga > 0 ? e.rafaga - 1 : 7; e.recarga = e.rafaga > 0 ? 0.13 : azar(1.6, 2.8);
    const boca = e.pos.clone().setY(e.pos.y + (e.flota ? 18 : 9)); disparar(boca, anticipar(boca, jugador).sub(boca).normalize(), 1, 3, NIVELES[estado.nivel].punteria * 2.6);
  }
}
/* Tácticas de los cazas:
   rondar     vuelan en círculo amplio esperando turno (solo atacan unos pocos a la vez)
   atacar     pasada de tiro: se alinean, disparan una ráfaga y rompen antes de acercarse demasiado
   alejarse   siguen de largo y ganan distancia y velocidad; es el momento de perseguirlos
   defender   si te tienen detrás: viraje cerrado, tijera, picado o subida */
function cambiarTactica(e, t, dur) { e.tactica = t; e.reloj = dur; }
function romper(e, hacia) {                                // sale de la pasada hacia un lado, sin quedarse encima del jugador
  const lado = _q.copy(e.dir).cross(CIELO).normalize().multiplyScalar(_l.copy(e.dir).cross(CIELO).dot(hacia) > 0 ? -1 : 1);
  e.huida.copy(e.dir).addScaledVector(lado, e.dir.dot(jugador.dir) > 0.3 ? azar(1.6, 2.6) : azar(0.4, 0.8)).setY(e.dir.y * 0.3 + azar(-0.2, 0.4)).normalize(); cambiarTactica(e, 'alejarse', azar(4.5, 7));
}
function pensarJet(e, dt) {
  const n = NIVELES[estado.nivel], j = jugador, hacia = j.pos.clone().sub(e.pos), d = hacia.length() || 1; hacia.divideScalar(d);
  const frente = e.dir.dot(hacia), enCola = j.vivo && d < 800 && -j.dir.dot(hacia) > 0.95 && frente < 0.3;
  let meta = V(), vel = e.tipo.vel, esfuerzo = 0.75; e.turbo = 0.2; e.recarga -= dt; e.reMisil -= dt; e.reloj -= dt; e.calma -= dt;

  // Se da cuenta de que lo persigues, antes si ya lo has tocado
  if (enCola && e.tactica !== 'defender' && e.calma <= 0 && random() < dt * e.tipo.pericia * (e.tocado ? 2.2 : 1)) {
    cambiarTactica(e, 'defender', azar(2.5, 4.2)); e.tocado = false; e.lado = random() < 0.5 ? -1 : 1; e.cambio = 1.3;
    const alto = e.pos.y - techo(e.pos.x, e.pos.z), o = ['viraje', 'viraje', 'tijera', 'subida']; if (alto > 380) o.push('picado', 'picado'); e.maniobra = o[floorAzar(o.length)];
  }
  if (e.tactica === 'rondar') {
    const a = Math.atan2(e.pos.x - j.pos.x, e.pos.z - j.pos.z) + e.lado * 0.55; meta.set(j.pos.x + sin(a) * 1050, limitar(j.pos.y + e.nivelVuelo, 380, 1500), j.pos.z + cos(a) * 1050); vel *= 0.95; esfuerzo = 0.5;
    if (e.reloj <= 0) { if (j.vivo && enemigos.filter(o => o.tactica === 'atacar').length < n.atacantes) cambiarTactica(e, 'atacar', azar(9, 13)); else e.reloj = azar(0.5, 1.5); }
  } else if (e.tactica === 'atacar') {
    meta = anticipar(e.pos, j, e.vel); esfuerzo = 0.85; if (d > 800) { vel *= 1.2; e.turbo = 0.8; } else if (e.dir.dot(j.dir) > 0.5) vel = min(vel, j.v * 1.05);
    const cierre = -_a.copy(j.vel).sub(e.vel).dot(hacia);   // velocidad a la que se acercan
    if (!j.vivo || d < (e.dir.dot(j.dir) > 0.3 ? 320 : 230) || (cierre > 0 && d / cierre < 1.1) || e.reloj <= 0 || (d < 500 && frente < 0.2)) romper(e, hacia);
  } else if (e.tactica === 'alejarse') {
    meta.copy(e.pos).addScaledVector(e.huida, 600); if (e.pos.y < techo(e.pos.x, e.pos.z) + 180) meta.y += 160; esfuerzo = d < 450 ? 0.95 : 0.6; if (d < 700) { vel *= 1.12; e.turbo = 0.7; }
    if (e.reloj <= 0) cambiarTactica(e, 'rondar', azar(0.3, 2));
  } else {                                                  // defender
    esfuerzo = 1; e.turbo = 1; vel *= 1.05; e.cambio -= dt; if (e.maniobra === 'tijera' && e.cambio <= 0) { e.lado *= -1; e.cambio = azar(1.1, 1.7); }
    const lado = _q.copy(e.dir).cross(CIELO).normalize().multiplyScalar(e.lado).clone(); meta.copy(e.pos).addScaledVector(e.dir, 90);
    if (e.maniobra === 'subida') meta.addScaledVector(lado, 130).y += 190; else if (e.maniobra === 'picado') meta.addScaledVector(lado, 90).y -= 210; else meta.addScaledVector(lado, 260).y -= 12;
    if (e.reloj <= 0) { e.calma = azar(3, 5) / e.tipo.pericia; e.huida.copy(e.dir).setY(limitar(e.dir.y, -0.2, 0.3)).normalize(); cambiarTactica(e, 'alejarse', azar(3, 5)); }
  }
  // Nunca se te pega: si las trayectorias se van a cruzar muy cerca, se aparta. También evita a sus compañeros
  for (const o of [j, ...enemigos]) {
    if (o === e || o.lancha || !o.vivo) continue;
    const rel = _q.copy(o.pos).sub(e.pos).clone(), rv = _l.copy(o.vel).sub(e.vel), t = limitar(-rel.dot(rv) / (rv.lengthSq() || 1), 0, 1.8), cerca = rel.addScaledVector(rv, t), margen = o === j ? 120 : 70;
    if (cerca.length() < margen && o.pos.distanceTo(e.pos) < 420) { if (cerca.lengthSq() < 4) cerca.copy(e.arriba).negate(); meta.copy(e.pos).addScaledVector(e.dir, 120).addScaledVector(cerca.normalize(), -320); esfuerzo = 1; if (o === j && e.tactica === 'atacar') romper(e, hacia); }
  }
  // Evita montañas, edificios y mar mirando hacia delante
  let s = techo(e.pos.x, e.pos.z), sube = false; for (let t = 0.4; t < 3.7; t += 0.45) { const h = techo(e.pos.x + e.vel.x * t, e.pos.z + e.vel.z * t); s = max(s, h); if (e.pos.y + e.vel.y * t < h + 45) sube = true; }
  if (sube) { meta.copy(e.pos).addScaledVector(_q.copy(e.dir).setY(0).normalize(), 200).setY(max(e.pos.y, s) + 260); esfuerzo = 1; }
  pilotar(e, meta, vel, dt, esfuerzo);
  const piso = obstaculo(e.pos.x, e.pos.z) + 15; if (e.pos.y < piso) { e.pos.y = piso; e.dir.y = max(e.dir.y, 0.25); e.dir.normalize(); }

  if (!j.vivo || estado.tregua > 0) return;
  // Cañón: ráfagas solo cuando la mira está sobre el punto de anticipación
  const punto = anticipar(e.pos, j, e.vel).sub(e.pos).normalize();
  if (e.recarga <= 0) {
    if (e.rafaga > 0 || (d < 700 && e.dir.angleTo(punto) < 0.05)) {
      if (e.rafaga <= 0) e.rafaga = Math.round(azar(9, 16)); e.rafaga--; e.recarga = e.rafaga > 0 ? 0.055 : azar(0.8, 1.6);
      const tiro = e.dir.angleTo(punto) < 0.05 ? punto : e.dir; disparar(e.pos, tiro, 1, e.tipo === ENEMIGOS.as ? 3 : 2.4, n.punteria, e.rafaga % 2 === 0, e.vel);
      particula(_a.copy(e.pos).addScaledVector(e.dir, 11), e.vel, 0.06, 5, 3, 1, 0.8, 0.45, 1, 1); if (d < 600) sonido.soplo(0.05, 1500, 400, 0.12);
    }
  }
  if (!estado.extras) return;
  const enVuelo = cohetes.filter(m => m.bando).length, tope = estado.nivel === 'dificil' ? 3 : estado.ola > 4 ? 2 : 1;
  if (e.reMisil <= 0 && d > 350 && d < 1300 && frente > 0.96 && enVuelo < tope && (estado.ola > 1 || estado.nivel === 'dificil')) {
    e.reMisil = n.misil * azar(0.8, 1.5); proyectil(e, jugador, 1, 1, { vida: 7, giro: 1.05, vmax: 310, dano: 30, area: 16 });
  }
}
const floorAzar = k => Math.floor(random() * k);

/* ---------- 9. Partida ---------- */
function limpiar() {
  for (const e of enemigos) escena.remove(e.malla);
  for (const m of [...cohetes, ...caidos]) escena.remove(m.malla);
  if (jugador) escena.remove(jugador.malla);
  enemigos = []; balas = []; cohetes = []; bengalas = []; caidos = []; fuegos = []; jugador = null; G.limpiarParticulas();
}
function empezar() {
  limpiar(); soltarTodo(); sonido.iniciar(); raton.activo = false;
  if (mapaUsado) nuevoMapa(); mapaUsado = true; G.corte();
  const t = JETS[estado.jet]; escenaMenu.visible = false;
  jugador = crearJet(t, V(0, 520, 2100), 0, 0);
  Object.assign(estado, { fase: 'juego', ola: 0, puntos: 0, derribos: 0, disparos: 0, aciertos: 0, racha: 0, ultimo: -99, misiles: t.misiles, cohetes: t.cohetes, bengalas: 5, calor: 0, sobrecalor: false, turbo: 1, blanco: null, fijado: 0, reMisil: 0, reCohete: 0, reBengala: 0, inmune: 0, golpe: 0, fatiga: 0, perdida: 0, tregua: 0, siguiente: 0.8 });
  temblor = 0; marcaImpacto = 0; camDir.copy(jugador.dir); camArriba.set(0, 1, 0);
  document.body.classList.remove('en-menu'); $('ventana').hidden = true; document.activeElement?.blur();
}
function nuevaOla() {
  const o = ++estado.ola, t = JETS[estado.jet], jefe = o % 3 === 0;
  if (o > 1) {
    jugador.vida = min(jugador.vidaMax, jugador.vida + jugador.vidaMax * 0.4);
    estado.misiles = t.misiles; estado.cohetes = t.cohetes; estado.bengalas = 5;
  }
  const n = min(7, 1 + o) - (jefe ? 1 : 0);
  for (let i = 0; i < n; i++) crearEnemigo(o > 1 && i % 3 === 1 ? ENEMIGOS.interceptor : ENEMIGOS.caza, i, n + jefe);
  if (jefe) crearEnemigo(ENEMIGOS.as, n, n + 1);
  for (let i = 0; i < (o > 1 ? min(3, Math.floor(o / 2)) : 0) && enemigos.filter(e => e.lancha).length < 4; i++) crearLancha();
  estado.tregua = 3; sonido.aviso();
  mensaje('Oleada ' + o + (jefe ? ': llega un as enemigo' : ''), 2.4);
}
function elegibles() { return enemigos.filter(e => e.vivo); }
function cambiarBlanco() {
  const l = elegibles().sort((a, b) => a.pos.distanceTo(jugador.pos) - b.pos.distanceTo(jugador.pos)); if (!l.length) return;
  estado.blanco = l[(l.indexOf(estado.blanco) + 1) % l.length]; estado.fijado = 0; estado.manual = reloj + 6;
}
function actualizarBlanco(dt) {
  const ang = e => jugador.dir.angleTo(_b.copy(e.pos).sub(jugador.pos));
  let b = estado.blanco; if (b && !b.vivo) b = null;
  if (!(b && reloj < (estado.manual || 0))) {
    const valor = e => ang(e) + e.pos.distanceTo(jugador.pos) / 4000 - (e === b ? 0.25 : 0);
    b = elegibles().sort((x, y) => valor(x) - valor(y))[0] || null;
  }
  if (b !== estado.blanco) { estado.blanco = b; estado.fijado = 0; }
  const puede = b && estado.extras && estado.misiles > 0 && ang(b) < 0.27 && b.pos.distanceTo(jugador.pos) < ALCANCE_FIJADO;
  estado.fijado = limitar(estado.fijado + (puede ? dt / 0.9 : -dt * 2), 0, 1);
}
const camDir = V(0, 0, -1), camArriba = V(0, 1, 0); let marcaImpacto = 0, tAlarma = 0;
function moverJugador(dt) {
  for (const k of ['reMisil', 'reCohete', 'reBengala', 'inmune', 'tregua']) estado[k] = max(0, estado[k] - dt);
  const j = jugador; let [x, y] = leerPalanca();
  const turbo = (teclas.has('ShiftLeft') || teclas.has('ShiftRight') || mandos.turbo) && estado.turbo > 0.02, freno = teclas.has('KeyQ');
  estado.turbo = limitar(estado.turbo + (turbo ? -dt / 5 : dt / 9), 0, 1); j.turbo += ((turbo ? 1 : 0) - j.turbo) * min(1, dt * 6);
  volar(j, x, y, turbo, freno, dt); estado.fuera = false;
  // Aviso de choque: mira por dónde va a pasar en los próximos segundos
  estado.bajo = false; for (let t = 0.3; t < 2.2; t += 0.3) if (j.pos.y + j.vel.y * t < obstaculo(j.pos.x + j.vel.x * t, j.pos.z + j.vel.z * t) + 6) estado.bajo = true;
  const s = obstaculo(j.pos.x, j.pos.z);
  if (j.pos.y < s + 3 && estado.inmune <= 0) {
    // Rozar el suelo casi en paralelo se aguanta; estrellarse, no (en Fácil se sobrevive)
    const roce = s - suelo(j.pos.x, j.pos.z) < 1 && j.dir.y > -0.22, facil = estado.nivel === 'facil'; herirJugador((roce ? 30 : facil ? 50 : 999) / NIVELES[estado.nivel].dano); if (!j.vivo) return;
    explosion(j.pos, 0.3); j.pos.y = s + 8; j.dir.y = roce ? 0.18 : 0.6; j.dir.normalize(); j.v *= 0.85; estado.inmune = 1.2;
  } else if (j.pos.y < s + 3) j.pos.y = s + 3;
  // Cañón, con calentamiento
  j.recarga -= dt; estado.calor = max(0, estado.calor - dt * 0.42); if (estado.calor < 0.3) estado.sobrecalor = false;
  if ((mandos.canon || teclas.has('Space')) && j.recarga <= 0 && !estado.sobrecalor) {
    j.recarga = 0.045; estado.calor += 0.03; estado.disparos++; if (estado.calor >= 1) estado.sobrecalor = true;
    let d = j.dir; const b = estado.blanco;                 // ligera ayuda: si estás casi en el punto, termina de alinear
    if (b) { const a = anticipar(j.pos, b, j.vel).sub(j.pos).normalize(); if (a.angleTo(j.dir) < 0.05) d = j.dir.clone().lerp(a, 0.7).normalize(); }
    const lado = estado.disparos % 2 ? 1 : -1, boca = V(1.5 * lado, -0.2, -6).applyEuler(j.malla.rotation).add(j.pos);
    disparar(boca, d, 0, 3.6 * j.tipo.canon, 0.006, estado.disparos % 3 === 0, j.vel); sonido.canon();
    particula(boca, j.vel, 0.05, 3.4, 2, 1, 0.8, 0.4, 1, 1); if (estado.disparos % 2) particula(boca, _a.copy(j.vel).multiplyScalar(0.6), 0.45, 1, 4.5, 0.75, 0.73, 0.7, 0.3, 0);
    if (!calma) temblor = max(temblor, 0.07);
  }
  // Choque entre aviones
  for (const e of enemigos) if (e.vivo && e.pos.distanceTo(j.pos) < e.radio * 0.8 + 3 && estado.inmune <= 0) { herirJugador(30); estado.inmune = 1; herirEnemigo(e, 60); }
}
function actualizar(dt) {
  reloj += dt;
  if (estado.fase === 'juego') { moverJugador(dt); if (jugador.vivo) actualizarBlanco(dt); }
  for (const e of enemigos) if (e.vivo) (e.lancha ? pensarLancha : pensarJet)(e, dt);
  moverBalas(dt); moverCohetes(dt); moverCaidos(dt); enemigos = enemigos.filter(e => e.vivo);
  marcaImpacto = max(0, marcaImpacto - dt); estado.golpe = max(0, estado.golpe - dt * 2);
  if (estado.fase === 'juego' && estado.nivel !== 'libre' && enemigos.every(e => e.lancha)) { estado.siguiente -= dt; if (estado.siguiente <= 0) { nuevaOla(); estado.siguiente = 3; } }
  if (estado.fase === 'derribado' && (estado.espera -= dt) <= 0) terminar();
  tAlarma -= dt; estado.amenaza = jugador.vivo && cohetes.some(m => m.objetivo === jugador);
  if ((estado.amenaza || estado.bajo) && jugador.vivo && tAlarma <= 0) { tAlarma = estado.amenaza ? 0.16 : 0.3; sonido.alarma(); }
  sonido.motor(jugador.vivo ? jugador.v : 0, jugador.turbo); sonido.fijado(estado.fase === 'juego' && estado.fijado >= 1 && sin(reloj * 40) > 0);
}
function moverCamara(dt) {
  const j = jugador;
  if (!j.vivo) { camara.up.set(0, 1, 0); camara.position.lerp(V(j.pos.x + sin(reloj * 0.3) * 110, max(j.pos.y + 45, techo(j.pos.x, j.pos.z) + 40), j.pos.z + cos(reloj * 0.3) * 110), 1 - Math.exp(-1.5 * dt)); camara.lookAt(j.pos); return; }
  camDir.lerp(j.dir, 1 - Math.exp(-7 * dt)).normalize(); camArriba.lerp(_b.copy(j.guia).addScaledVector(j.arriba, 0.3).normalize(), 1 - Math.exp(-6 * dt)); camArriba.addScaledVector(camDir, -camArriba.dot(camDir)).normalize();
  const atras = (27 + j.turbo * 6 + (j.v - j.tipo.vel) * 0.03) * (W < H ? 1.5 : 1);
  camara.position.copy(j.pos).addScaledVector(camDir, -atras).addScaledVector(camArriba, 8); camara.position.y = max(camara.position.y, suelo(camara.position.x, camara.position.z) + 3);
  camara.up.copy(camArriba); camara.lookAt(_a.copy(j.pos).addScaledVector(camDir, 90).addScaledVector(camArriba, 5));
  if (!calma) temblor = max(temblor, estado.perdida * 0.25, limitar(j.g / (j.tipo.giro * j.tipo.vel) - 0.85, 0, 1) * 0.5);
  temblor = max(0, temblor - dt * 1.6); if (temblor) camara.position.add(disperso(temblor * 3));
  const f = 62 + (calma ? 0 : j.turbo * 12); if (abs(camara.fov - f) > 0.05) { camara.fov = f; camara.updateProjectionMatrix(); }
}

/* ---------- 10. HUD ---------- */
const lienzo = $('marcas'), g2 = lienzo.getContext('2d'); let W = 0, H = 0, tMensaje = 0;
function mensaje(t, s) { $('mensaje').textContent = t; $('mensaje').classList.add('ver'); clearTimeout(tMensaje); tMensaje = setTimeout(() => $('mensaje').classList.remove('ver'), s * 1000); }
const textos = {};
function poner(id, v) { if (textos[id] !== v) { textos[id] = v; $(id).textContent = v; } }
function barra(id, v, mal) { const e = $(id); e.style.width = limitar(v, 0, 1) * 100 + '%'; e.classList.toggle('mal', mal); }
function enPantalla(p) {
  _b.copy(p).applyMatrix4(camara.matrixWorldInverse); const cx = _b.x, cy = _b.y, detras = _b.z > -1;
  _b.applyMatrix4(camara.projectionMatrix);
  const x = (_b.x + 1) * W / 2, y = (1 - _b.y) * H / 2; return { x, y, cx, cy, fuera: detras || x < 0 || x > W || y < 0 || y > H };
}
function texto(t, x, y, color, tam = 15) { g2.font = `600 ${tam}px Saira, Arial, sans-serif`; g2.textAlign = 'center'; g2.lineWidth = 3; g2.strokeStyle = '#042027'; g2.strokeText(t, x, y); g2.fillStyle = color; g2.fillText(t, x, y); }
const ROJO = '#ff6a4f', BLANCO = '#fff8ef';
function dibujarHUD() {
  g2.clearRect(0, 0, W, H); const j = jugador;
  poner('h-ola', max(1, estado.ola)); poner('h-puntos', estado.puntos.toLocaleString('es')); poner('h-enemigos', enemigos.filter(e => !e.lancha).length);
  poner('h-vel', Math.round(j.v * 3.6)); poner('h-alt', Math.round(j.pos.y)); poner('h-g', (j.g / 18).toFixed(1).replace('.', ',')); poner('h-misiles', estado.misiles); poner('h-cohetes', estado.cohetes); poner('h-bengalas', estado.bengalas);
  $('a-misil').classList.toggle('agotado', !estado.misiles); $('a-cohete').classList.toggle('agotado', !estado.cohetes); $('a-bengala').classList.toggle('agotado', !estado.bengalas);
  barra('h-vida', j.vida / j.vidaMax, j.vida < j.vidaMax * 0.35); barra('h-turbo', estado.turbo, estado.turbo < 0.2); barra('h-calor', 1 - estado.calor, estado.sobrecalor);
  $('dano').style.opacity = estado.golpe * 0.7; $('negro').style.opacity = j.vivo ? limitar(estado.fatiga * 1.3 - 0.4, 0, 0.8) : 0;
  const aviso = !j.vivo ? '' : estado.amenaza ? 'Misil enemigo: suelta bengalas' : estado.bajo ? 'Vas a chocar' : estado.perdida > 0.15 ? 'Pérdida: baja el morro y acelera' : estado.sobrecalor ? 'Cañón sobrecalentado' : '';
  if (textos.alerta !== aviso) { textos.alerta = aviso; $('alerta').replaceChildren(...(aviso ? [Object.assign(document.createElement('span'), { textContent: aviso })] : [])); }
  if (!j.vivo) return;

  // Mira
  const m = enPantalla(_a.copy(j.pos).addScaledVector(j.dir, 700).clone());
  g2.lineWidth = 2; g2.strokeStyle = BLANCO; g2.shadowColor = '#042027'; g2.shadowBlur = 4;
  g2.beginPath(); g2.arc(m.x, m.y, 20, 0, 7); g2.moveTo(m.x - 32, m.y); g2.lineTo(m.x - 20, m.y); g2.moveTo(m.x + 20, m.y); g2.lineTo(m.x + 32, m.y); g2.moveTo(m.x, m.y - 32); g2.lineTo(m.x, m.y - 20); g2.stroke();
  g2.fillStyle = BLANCO; g2.fillRect(m.x - 1.5, m.y - 1.5, 3, 3);
  if (marcaImpacto > 0) { g2.strokeStyle = ROJO; g2.lineWidth = 3; g2.beginPath(); for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { g2.moveTo(m.x + a * 8, m.y + b * 8); g2.lineTo(m.x + a * 17, m.y + b * 17); } g2.stroke(); }

  // Enemigos
  for (const e of enemigos) {
    const p = enPantalla(e.pos), d = e.pos.distanceTo(j.pos), es = e === estado.blanco;
    if (p.fuera) {                                         // flecha hacia el enemigo fuera de cámara
      if (!es && d > 1200) continue;
      const a = Math.atan2(-p.cy, p.cx), r = min(W, H) * 0.36; g2.save(); g2.translate(W / 2 + cos(a) * r, H / 2 + sin(a) * r); g2.rotate(a);
      g2.fillStyle = es ? ROJO : BLANCO; g2.beginPath(); g2.moveTo(14, 0); g2.lineTo(-7, -9); g2.lineTo(-7, 9); g2.fill(); g2.restore(); continue;
    }
    const t = limitar(e.radio * H / d * 0.95, es ? 17 : 9, 90); g2.strokeStyle = ROJO; g2.lineWidth = es ? 2.5 : 1.5;
    if (!es) { g2.strokeRect(p.x - t, p.y - t, t * 2, t * 2); continue; }
    g2.beginPath(); for (const [a, b] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) { g2.moveTo(p.x + a * t, p.y + b * t * 0.45); g2.lineTo(p.x + a * t, p.y + b * t); g2.lineTo(p.x + a * t * 0.45, p.y + b * t); } g2.stroke();
    texto(e.tipo.nombre + ' ' + Math.round(d) + ' m', p.x, p.y - t - 16, BLANCO);
    g2.fillStyle = '#042027aa'; g2.fillRect(p.x - 26, p.y - t - 10, 52, 5); g2.fillStyle = ROJO; g2.fillRect(p.x - 26, p.y - t - 10, 52 * e.vida / e.vidaMax, 5);
    if (estado.fijado > 0) {
      g2.strokeStyle = estado.fijado >= 1 ? ROJO : BLANCO; g2.lineWidth = 3; g2.beginPath(); g2.arc(p.x, p.y, t + 12, -PI / 2, -PI / 2 + estado.fijado * 2 * PI); g2.stroke();
      if (estado.fijado >= 1) texto('Fijado', p.x, p.y + t + 32, ROJO, 18);
    }
    if (d < 1100) {                                        // dónde apuntar el cañón
      const q = enPantalla(anticipar(j.pos, e, j.vel));
      if (!q.fuera) { g2.strokeStyle = BLANCO; g2.lineWidth = 2; g2.setLineDash([3, 4]); g2.beginPath(); g2.moveTo(p.x, p.y); g2.lineTo(q.x, q.y); g2.stroke(); g2.setLineDash([]); g2.beginPath(); g2.arc(q.x, q.y, 7, 0, 7); g2.stroke(); }
    }
  }
  // Misiles que te persiguen
  for (const c of cohetes) if (c.objetivo === j) { const p = enPantalla(c.pos); if (!p.fuera) { g2.strokeStyle = ROJO; g2.lineWidth = 3; g2.beginPath(); g2.moveTo(p.x, p.y - 13); g2.lineTo(p.x + 13, p.y); g2.lineTo(p.x, p.y + 13); g2.lineTo(p.x - 13, p.y); g2.closePath(); g2.stroke(); } }

  // Radar
  const chico = W < 700 || H < 560, R = chico ? 38 : 66, X = chico ? 58 : 24 + R, Y = chico ? (H < 560 ? H - 200 : 112) : 24 + R;
  if (chico && H < 560) return;                            // sin sitio en móvil horizontal
  g2.shadowBlur = 0; g2.fillStyle = '#042027a0'; g2.beginPath(); g2.arc(X, Y, R, 0, 7); g2.fill(); g2.strokeStyle = '#fff8ef90'; g2.lineWidth = 1.5; g2.stroke(); g2.beginPath(); g2.arc(X, Y, R / 2, 0, 7); g2.stroke();
  const punto = (o, color, r) => {
    const dx = o.x - j.pos.x, dz = o.z - j.pos.z, a = cos(j.yaw), b = sin(j.yaw); let x = (dx * a - dz * b) / 2000 * R, y = (dx * b + dz * a) / 2000 * R;
    const l = hypot(x, y); if (l > R - 4) { x *= (R - 4) / l; y *= (R - 4) / l; } g2.fillStyle = color; g2.beginPath(); g2.arc(X + x, Y + y, r, 0, 7); g2.fill();
  };
  const c = G.ciudadCercana(j.pos.x, j.pos.z); if (c.d > 2500) { punto(c, BLANCO, 4); if (!chico) texto('Ciudad a ' + (c.d / 1000).toFixed(1).replace('.', ',') + ' km', X, Y + R + 20, BLANCO, 14); }
  for (const e of enemigos) punto(e.pos, ROJO, e === estado.blanco ? 5 : 3.2);
  for (const c of cohetes) if (c.bando) punto(c.pos, '#ffe07a', 2.5);
  g2.fillStyle = BLANCO; g2.beginPath(); g2.moveTo(X, Y - 7); g2.lineTo(X + 5, Y + 5); g2.lineTo(X - 5, Y + 5); g2.fill();
}

/* ---------- 11. Menús ---------- */
const escenaMenu = new THREE.Group(); escena.add(escenaMenu); let jetMenu = null;
function mostrarJet() { if (jetMenu) escenaMenu.remove(jetMenu); jetMenu = modeloJet(JETS[estado.jet]); escenaMenu.add(jetMenu); }
function marcar(grupo, attr, valor) { for (const b of $(grupo).children) { const si = b.dataset[attr] === valor; b.setAttribute('aria-checked', si); b.tabIndex = si ? 0 : -1; } }
function opciones(grupo, attr, elegir) {
  $(grupo).addEventListener('click', e => { const b = e.target.closest('button'); if (b) elegir(b.dataset[attr]); });
  $(grupo).addEventListener('keydown', e => {
    const s = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.code]; if (!s) return; e.preventDefault();
    const l = [...$(grupo).children], b = l[(l.indexOf(document.activeElement) + s + l.length) % l.length]; elegir(b.dataset[attr]); b.focus();
  });
}
$('jets').innerHTML = Object.entries(JETS).map(([k, j]) => `<button role="radio" data-j="${k}"><strong>${j.nombre}</strong><span>${j.texto}</span>${[['Velocidad', j.vel / 190], ['Giro', j.giro / 1.25], ['Blindaje', j.vida / 145], ['Cañón', j.canon / 1.35]].map(([n, v]) => `<span class="dato">${n}<i><u style="width:${v * 100}%"></u></i></span>`).join('')}</button>`).join('');
function elegirJet(k) { estado.jet = k; guardado.poner('jet', k); marcar('jets', 'j', k); mostrarJet(); }
function elegirNivel(k) { estado.nivel = k; guardado.poner('nivel', k); marcar('niveles', 'n', k); }
opciones('jets', 'j', elegirJet); opciones('niveles', 'n', elegirNivel); elegirJet(estado.jet); elegirNivel(estado.nivel);
$('invertir').checked = guardado.leer('invertir', '0') === '1';
$('invertir').addEventListener('change', e => guardado.poner('invertir', e.target.checked ? '1' : '0'));
const modoG = guardado.leer('graficos', 'auto'); $('graficos').value = ['auto', 'baja', 'media', 'alta'].includes(modoG) ? modoG : 'auto'; G.calidad($('graficos').value);
$('graficos').addEventListener('change', e => { guardado.poner('graficos', e.target.value); G.calidad(e.target.value); });
$('desenfoque').checked = guardado.leer('desenfoque', calma ? '0' : '1') === '1'; G.ajustes.desenfoque = $('desenfoque').checked;
$('desenfoque').addEventListener('change', e => { guardado.poner('desenfoque', e.target.checked ? '1' : '0'); G.ajustes.desenfoque = e.target.checked; });
function verExtras() { document.body.classList.toggle('solo-canon', !estado.extras); }
$('extras').checked = estado.extras; verExtras();
$('extras').addEventListener('change', e => { estado.extras = e.target.checked; guardado.poner('extras', estado.extras ? '1' : '0'); verExtras(); });
const record = () => Number(guardado.leer('record', 0)) || 0;
function verRecord() { $('record').textContent = record() ? 'Tu récord: ' + record().toLocaleString('es') : ''; }
function ventana(titulo, datos, controles, si, no, alSi, alNo) {
  $('v-titulo').textContent = titulo; $('v-datos').hidden = !datos; $('v-controles').hidden = !controles;
  $('v-datos').innerHTML = (datos || []).map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
  $('v-si').textContent = si; $('v-si').onclick = alSi; $('v-no').hidden = !no; $('v-no').textContent = no || ''; $('v-no').onclick = alNo;
  $('ventana').hidden = false; $('v-si').focus();
}
function callar() { sonido.motor(0, 0); sonido.fijado(false); }
let fasePrevia = 'juego';
function pausar() { fasePrevia = estado.fase; estado.fase = 'pausa'; soltarTodo(); callar(); ventana('Pausa', null, true, 'Seguir', 'Salir al menú', reanudar, irAlMenu); }
function reanudar() { estado.fase = fasePrevia; $('ventana').hidden = true; document.activeElement?.blur(); sonido.iniciar(); }
function irAlMenu() { limpiar(); if (mapaUsado) nuevoMapa(); G.corte(); callar(); estado.fase = 'menu'; mallaBalas.count = 0; escenaMenu.visible = true; $('ventana').hidden = true; $('dano').style.opacity = 0; document.body.classList.add('en-menu'); verRecord(); camara.fov = 62; camara.updateProjectionMatrix(); $('b-volar').focus(); }
function terminar() {
  estado.fase = 'fin'; callar(); const nuevo = estado.puntos > record(); if (nuevo) guardado.poner('record', estado.puntos);
  const pct = estado.disparos ? Math.round(estado.aciertos / estado.disparos * 100) : 0;
  ventana(nuevo ? 'Nuevo récord' : 'Fin del combate', [['Puntos', estado.puntos.toLocaleString('es')], ['Récord', record().toLocaleString('es')], ['Derribos', estado.derribos], ['Oleada alcanzada', estado.ola], ['Puntería del cañón', pct + ' %']], false, 'Volver a volar', 'Cambiar de jet', empezar, irAlMenu);
}
$('b-volar').onclick = empezar;
$('b-ayuda').onclick = () => ventana('Controles', null, true, 'Entendido', '', () => { $('ventana').hidden = true; $('b-ayuda').focus(); });
$('b-pausa').onclick = () => { if (jugando()) pausar(); };
verRecord();

/* ---------- 12. Bucle principal ---------- */
function ajustar() {
  W = innerWidth; H = innerHeight; const r = min(devicePixelRatio || 1, 2);
  G.ajustar(W, H);
  lienzo.width = W * r; lienzo.height = H * r; g2.setTransform(r, 0, 0, r, 0, 0);
}
addEventListener('resize', ajustar); ajustar();
function camaraMenu() {
  jetMenu.position.set(0, 420, 2100); jetMenu.rotation.set(0.12, calma ? -0.9 : -0.9 + sin(reloj * 0.25) * 0.5, 0.28 + sin(reloj * 0.6) * 0.06);
  jetMenu.userData.llamas.scale.z = azar(1, 1.3);
  // El jet queda en la parte alta, por encima del panel
  const lejos = W < 640 ? 46 : 32; camara.position.set(0, 424, 2100 + lejos); camara.up.set(0, 1, 0); camara.lookAt(W < 900 ? 0 : -6, 420 - lejos * (W < 640 ? 0.16 : 0.13), 2100);
}
function simular(dt) {
  if (estado.fase === 'menu') { reloj += dt; camaraMenu(); }
  else if (jugando()) { const n = Math.ceil(dt / 0.02); for (let i = 0; i < n && jugando(); i++) actualizar(dt / n); moverCamara(dt); }
}
function cuadro(dt) {
  simular(dt); G.dibujar(estado.fase === 'pausa' ? 0 : dt, dt);
  if (jugador) dibujarHUD();
}
let antes = performance.now();
function bucle(t) { const real = (t - antes) / 1000, dt = limitar(real, 0, 0.05); antes = t; G.vigilar(real); cuadro(dt); requestAnimationFrame(bucle); }
requestAnimationFrame(bucle);

// Acceso desde la consola del navegador para probar cosas
window.juego = { estado, cuadro, simular, G, get jugador() { return jugador; }, get enemigos() { return enemigos; }, get cohetes() { return cohetes; }, herirEnemigo, herirJugador };
}

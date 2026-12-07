// Runs inside the PREVIEW ROOM (our local copy of it), not in the lens. Draws what moves in the home and
// the colour its lamps give it, so it shows everywhere in the preview. Commands arrive as tiny offsets
// (under 0.2 mm) in the camera position, written by PreviewTools/mirror.ts. DATA is added by build.py.
var OFF = new vec3(42.25, 135, 204.73219), G = 0.016, L = 0.001
var W = function (x, y, z) { return new vec3(x + OFF.x, y + OFF.y, z + OFF.z) }
var OVEN = W(409.4, -99.6, -8.2), COUNTER = W(394.8, -49.4, 6.8), PLATE = W(371.4, -46, 26), MAT = W(-118, -135.3, 34), DINING = W(-74, -41.8, -336), COUCH = W(-508, -108.6, -566), OVEN_YAW = -2.356
// Where a held thing is, cm ahead and below the eyes: as PreviewProps.ts.
var HOLD = {dish: [45, -25], package: [50, -44], plate: [52, -20]}
var COLORS = [new vec3(1, 0.8, 0.52), new vec3(1, 0.98, 0.94), new vec3(0.5, 0.7, 1), new vec3(1, 0.45, 0.58), new vec3(1, 0.36, 0.3)] // as in HomeState.ts
var LAMPS = [[0, -486, 78, -678, 90, .55], [0, -208, 76, -685, 70, .55], [0, -381, 76, -858, 70, .55], [0, -276, 1, -806, 256, .9, 't'], [0, -440, -132, -640, 420, .4, 'f'],
  [1, 193, 48, -32, 90, .55], [1, 300, -132, -40, 360, .35, 'f'], [2, -46, 78, -3, 80, .55], [2, -80, -132, 0, 320, .35, 'f'],
  [1, 118, 80, 161, 70, .5], [1, 118, -132, 161, 260, .3, 'f'], [1, -57, 90, -357, 80, .5], [1, -60, -132, -350, 300, .3, 'f'],
  [3, -490, 84, -8, 90, .55], [3, -560, -132, -50, 400, .4, 'f']]
var ZONES = [W(-400, 0, -680), W(280, 0, -40), W(-60, 0, 0), W(-560, 0, -50)], REF = [.7, .8, .45, .6]
var state = {pack: 0, plate: 0, dish: 0, oven: 0, l: [.7, .8, .45, 0], color: 0, heater: 0, fridgeSet: 4}
// The heater's front glows when it is on.
var HEATER = new vec3(-743, -62, -548), HEATER_YAW = 134 * Math.PI / 180
var splat = null, visuals = [], camera = null, sample = null, things = {}, glows = [], ovenGlow = null
function walk(o) {
  var c = o.getComponent('Component.Camera'); if (c && !camera) camera = o.getTransform()
  if (o.getComponent('Component.GaussianSplattingVisual')) splat = o
  o.getComponents('Component.RenderMeshVisual').forEach(function (v) { if (v.mainMaterial) visuals.push(v); if (v.mainMaterial && v.mainMaterial.name.indexOf('Code2') === 0 && !sample) sample = {mat: v.mainMaterial, layer: o.layer} })
  for (var i = 0; i < o.getChildrenCount(); i++) walk(o.getChild(i))
}
for (var i = 0; i < global.scene.getRootObjectsCount(); i++) walk(global.scene.getRootObject(i))
// The room comes with a cardboard box on the dining table. The story's package is the only box there, so the
// room's own object at that spot (just above the table top; the table and mat stay below it) is hidden.
var BOX_SPOT = DINING.add(new vec3(0, 15, 0))
visuals = visuals.filter(function (v) {
  if (!v.mesh) return true
  var m = v.getTransform().getWorldTransform(), a = m.multiplyPoint(v.mesh.aabbMin), b = m.multiplyPoint(v.mesh.aabbMax), P = BOX_SPOT
  var hit = P.x > Math.min(a.x, b.x) && P.x < Math.max(a.x, b.x) && P.y > Math.min(a.y, b.y) && P.y < Math.max(a.y, b.y) && P.z > Math.min(a.z, b.z) && P.z < Math.max(a.z, b.z)
  if (hit) { v.enabled = false; return false }
  return true
})
// ---- Objects
function floats(s) { var b = Base64.decode(s); return new Float32Array(b.buffer, b.byteOffset, b.byteLength >> 2) }
function mesh(verts, idx) {
  var b = new MeshBuilder([{name: 'position', components: 3}, {name: 'normal', components: 3}, {name: 'texture0', components: 2}])
  b.topology = MeshTopology.Triangles; b.indexType = MeshIndexType.UInt16
  b.appendVerticesInterleaved(Array.from(verts)); b.appendIndices(Array.from(idx)); b.updateMesh(); return b.getMesh()
}
function thing(name, m, gain) {
  var o = global.scene.createSceneObject(name), v = o.createComponent('Component.RenderMeshVisual'); o.layer = sample.layer; v.mesh = m
  var mat = sample.mat.clone(); mat.mainPass.baseColor = new vec4(gain, gain, gain, 1); v.mainMaterial = mat; o.enabled = false
  return {obj: o, t: o.getTransform(), mat: mat, at: OVEN, yaw: 0, held: false, on: false, ready: false}
}
for (var k in DATA.things) (function (k) {
  var d = DATA.things[k], ib = Base64.decode(d.i), th = things[k] = thing(k, mesh(floats(d.v), new Uint16Array(ib.buffer, ib.byteOffset, ib.byteLength >> 1)), d.gain)
  Base64.decodeTextureAsync(d.tex, function (tx) { th.mat.mainPass.baseTex = tx; th.ready = true; apply() }, function () { print('ROOM texture failed ' + k) })
})(k)
// ---- Light: soft additive shapes, and a tint over the room
var quad = mesh([-.5, -.5, 0, 0, 0, 1, 0, 0, .5, -.5, 0, 0, 0, 1, 1, 0, .5, .5, 0, 0, 0, 1, 1, 1, -.5, .5, 0, 0, 0, 1, 0, 1], [0, 1, 2, 0, 2, 3])
function soft(fn) {
  var n = 128, px = new Uint8Array(n * n * 4), tx = ProceduralTextureProvider.createWithFormat(n, n, TextureFormat.RGBA8Unorm)
  for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) { var a = Math.round(255 * Math.max(0, Math.min(1, fn((x + .5) / n, (y + .5) / n)))), q = (y * n + x) * 4; px[q] = px[q + 1] = px[q + 2] = a; px[q + 3] = 255 }
  tx.control.setPixels(0, 0, n, n, px); return tx
}
var round = soft(function (x, y) { var d = Math.hypot(x - .5, y - .5) * 2; return Math.pow(Math.max(0, 1 - d), 2) })
var halo = soft(function (x, y) { var px = (x - .5) * 256, py = (y - .5) * 192, dx = Math.max(Math.abs(px) - 76, 0), dy = Math.max(Math.abs(py) - 46, 0); return dx + dy === 0 ? 0 : Math.pow(Math.max(0, 1 - Math.hypot(dx, dy) / 50), 1.8) })
function light(tx) {
  var g = thing('glow', quad, 0), p = g.mat.mainPass; if (tx) p.baseTex = tx; p.blendMode = BlendMode.Add; p.depthWrite = false; p.twoSided = true; g.obj.getComponent('Component.RenderMeshVisual').setRenderOrder(50); g.obj.enabled = true; return g
}
LAMPS.forEach(function (l) {
  var g = light(l[6] === 't' ? halo : round); g.l = l; g.now = 0; g.t.setWorldPosition(W(l[1], l[2], l[3])); g.t.setWorldScale(new vec3(l[4], l[6] === 't' ? l[4] * .75 : l[4], 1))
  if (l[6] === 't') g.t.setWorldRotation(quat.lookAt(new vec3(-.707, 0, .707), vec3.up())); else if (l[6] === 'f') g.t.setWorldRotation(quat.lookAt(vec3.up(), vec3.forward()))
  glows.push(g)
})
var og = light(null), out = quat.angleAxis(OVEN_YAW, vec3.up()); ovenGlow = og; og.now = 0; og.obj.enabled = false
og.t.setWorldRotation(out); og.t.setWorldPosition(W(397.4, -92, -20.2).add(out.multiplyVec3(new vec3(0, -5.6, 4.6)))); og.t.setWorldScale(new vec3(61.3, 71.85, 1))
var hg = light(round), hf = new vec3(Math.sin(HEATER_YAW), 0, Math.cos(HEATER_YAW)); hg.now = 0
hg.t.setWorldPosition(W(HEATER.x, HEATER.y, HEATER.z).add(hf.uniformScale(4))); hg.t.setWorldRotation(quat.lookAt(hf, vec3.up())); hg.t.setWorldScale(new vec3(95, 70, 1))
Base64.decodeTextureAsync(DATA.ovenGlow, function (tx) { og.mat.mainPass.baseTex = tx; og.obj.enabled = true }, function () { print('ROOM oven glow failed') })
// The light fittings themselves (the shade, the panel, the spot): dim grey when their light is off.
var fixtures = []
function fixtureOf(v) {
  var a = v.worldAabbMin(), b = v.worldAabbMax(), mid = a.add(b).uniformScale(.5), size = b.sub(a)
  // The room's own lamp pieces are named light, light1, light2...; any other small piece right at a lamp counts too.
  var named = /^light\d*$/.test(v.getSceneObject().name)
  if (!named && (Math.max(size.x, size.z) > 130 || mid.y < W(0, 40, 0).y)) return -1
  var best = -1, near = named ? 80 : 30
  for (var i = 0; i < LAMPS.length; i++) { var l = LAMPS[i]; if (l[6]) continue; var c = W(l[1], 0, l[3]), d = Math.hypot(mid.x - c.x, mid.z - c.z); if (d < near) { near = d; best = l[0] } }
  return best
}
// Their own material glows by itself whatever its colour, so they get a plain one (the ceiling's) to dim.
var plain = null, blank = soft(function () { return 1 })
visuals.forEach(function (v) { if (!plain && v.mainMaterial.name.indexOf('lambert19') === 0) plain = v.mainMaterial })
visuals.forEach(function (v) {
  if (/^(Code|tv)/.test(v.mainMaterial.name)) return
  var li = fixtureOf(v); if (li < 0) return
  var named = /^light\d*$/.test(v.getSceneObject().name), m = (named && plain ? plain : v.mainMaterial).clone()
  if (named) { try { m.mainPass.baseTex = blank } catch (e) {} }
  v.mainMaterial = m; v.isFixture = true; v.fixLight = li; fixtures.push({p: m.mainPass, c: named ? new vec4(.95, .94, .9, 1) : m.mainPass.baseColor, l: li})
})
// The room's painted-in light is taken out when it is built (delight.py), so the light is drawn here, live:
// a pool on the ceiling round each panel, and a wash down the wall under each spotlight.
var covers = []
var wash = soft(function (x, y) { var d = 1 - y, w = .1 + .32 * d; return Math.exp(-Math.pow((x - .5) / w, 2) * 2) * Math.pow(1 - d, 1.4) * Math.min(1, d / .06) })
// [light, x, z of the spotlight, direction to the wall behind it, distance to that wall] (lens cm, from home.json's walls)
;[[0, -381, -858, 25, -26, 36], [0, -208, -686, 25, -25, 35], [2, -46, -3, -23, 56, 60], [1, 118, 161, -44, 42, 60]].forEach(function (s) {
  var n = new vec3(s[3], 0, s[4]).normalize(), at = new vec3(s[1], 0, s[2]).add(n.uniformScale(s[5] - 1.5))
  var th = light(wash); th.t.setWorldPosition(W(at.x, 22, at.z)); th.t.setWorldRotation(quat.lookAt(n.uniformScale(-1), vec3.up())); th.t.setWorldScale(new vec3(130, 136, 1))
  covers.push({th: th, l: s[0], gain: 1.3})
})
visuals.forEach(function (v) {
  if (!v.isFixture || !/^light\d*$/.test(v.getSceneObject().name)) return
  var a = v.worldAabbMin(), b = v.worldAabbMax(), w = Math.max(b.x - a.x, b.z - a.z), li = v.fixLight
  var th = light(round); th.t.setWorldPosition(new vec3((a.x + b.x) / 2, b.y + 1, (a.z + b.z) / 2)); th.t.setWorldRotation(quat.lookAt(vec3.down(), vec3.forward())); th.t.setWorldScale(new vec3(w * 1.6, w * 1.6, 1))
  covers.push({th: th, l: li, gain: .55})
})
// The ceiling spotlights are part of the big room meshes, so each gets a small disc over its face:
// dark grey when its light is off, lit in the light's colour when on. [light, x, y of the face, z, radius]
var SPOT_FACES = [[0, -380.9, 86.9, -858.2, 6.5], [0, -208.2, 86.9, -685.6, 6.5], [2, -46, 86.9, -3, 6.5], [1, 118, 86.9, 160.8, 6.5]]
var disc = (function () { var v = [0, 0, 0, 0, 0, 1, .5, .5], ix = [], n = 24; for (var i = 0; i <= n; i++) { var a = i / n * Math.PI * 2; v.push(Math.cos(a) * .5, Math.sin(a) * .5, 0, 0, 0, 1, .5, .5) } for (var k = 1; k <= n; k++) ix.push(0, k, k + 1); return mesh(v, ix) })()
var white = soft(function () { return 1 }), faces = []
SPOT_FACES.forEach(function (f) {
  var th = thing('spotFace', disc, .1); th.mat.mainPass.baseTex = white; th.mat.mainPass.twoSided = true
  th.t.setWorldPosition(W(f[1], f[2], f[3])); th.t.setWorldRotation(quat.lookAt(vec3.down(), vec3.forward())); th.t.setWorldScale(new vec3(f[4] * 2, f[4] * 2, 1))
  th.obj.enabled = true; faces.push({th: th, l: f[0]})
})
// Each of the room's pieces takes its light from the lamps near it.
var tints = []
visuals.forEach(function (v) {
  var n = v.mainMaterial.name; if (v.isFixture || /^(Code|tv)/.test(n) || v.mainMaterial.mainPass.blendMode !== 6) return
  var a = v.worldAabbMin(), b = v.worldAabbMax(), mid = a.add(b).uniformScale(.5), big = b.sub(a).length > 900, w = ZONES.map(function (z) { var d = mid.distance(z) / 260; return big ? 1 : 1 / (1 + d * d * d) }), s = w.reduce(function (a, x) { return a + x }, 0)
  var m = v.mainMaterial.clone(), c = m.mainPass.baseColor; v.mainMaterial = m; tints.push({p: m.mainPass, c: c, w: w.map(function (x) { return x / s })})
})
var mix = function (c) { var k = .42; return new vec3(1 - k + k * c.x, 1 - k + k * c.y, 1 - k + k * c.z) }, warm = mix(COLORS[0]), col = COLORS[0], lv = REF.slice(), drawn = ''
function tint() {
  var m = mix(col), key = [m.x, m.y, m.z].concat(lv).map(function (x) { return x.toFixed(3) }).join(); if (key === drawn) return; drawn = key
  var f = lv.map(function (b, i) { return .5 + .5 * Math.pow(Math.max(0, b) / REF[i], .7) }), r = new vec3(m.x / warm.x, m.y / warm.y, m.z / warm.z)
  tints.forEach(function (t) { var k = Math.min(1.25, t.w.reduce(function (a, x, i) { return a + x * f[i] }, 0)); t.p.baseColor = new vec4(t.c.x * r.x * k, t.c.y * r.y * k, t.c.z * r.z * k, t.c.w) })
}
// ---- What the state means
function set(th, on, at, yaw, held) {
  if (!th) return
  if (!on) { th.on = false; th.obj.enabled = false; return }
  var fresh = !th.on; th.on = true; th.held = !!held; if (at) { th.at = at; th.yaw = yaw }
  if (fresh && th.ready) { th.t.setWorldPosition(th.at); th.t.setWorldRotation(quat.angleAxis(th.yaw, vec3.up())) }
  th.obj.enabled = th.ready
}
function apply() {
  var s = state
  set(things.package, s.pack > 0, s.pack === 1 ? MAT : s.pack === 3 ? DINING : null, s.pack === 1 ? 2.2 : .68, s.pack === 2)
  set(things.dish, s.dish > 0 && s.dish !== 4, s.dish === 1 ? COUNTER : s.dish === 3 ? OVEN : s.dish === 5 ? COUCH : null, s.dish === 5 ? .8 : OVEN_YAW, s.dish === 2)
  set(things.served, s.dish === 4, COUNTER, OVEN_YAW)
  set(things.plate, s.plate > 0, s.plate === 1 ? PLATE : s.plate === 3 ? COUCH : null, s.plate === 1 ? .4 : .8, s.plate === 2)
}
function command(slot, v) {
  if (slot === 0) { state.pack = v & 3; state.plate = v >> 2 & 3; state.ac = v >> 4 & 1 }
  else if (slot === 1) { state.dish = v & 7; state.oven = v >> 3 & 1; state.pc = v >> 4 & 1 }
  else if (slot < 5) state.l[slot - 2] = v / 63
  else if (slot === 5) { state.color = Math.min(v & 7, COLORS.length - 1); state.fridgeSet = (v >> 3 & 7) + 1 } // bits 3-5: the fridge's setting, 1-8 °C
  else if (slot === 6) { state.heater = v >> 1 & 1; state.dev = {oven: v >> 2 & 1, door: v >> 3 & 1, stove: v >> 4 & 1, music: v >> 5 & 1} }
  else if (slot === 7) state.l[3] = v / 63
  if (slot < 2 || slot === 6) apply()
}
// ---- Commands from the camera: 4 bits an axis = slot, value (6 bits) and a check. Counts only if two
// different poses in a row say the same, which ordinary movement practically never does.
var lastPose = '', lastCode = -1
function listen(p) {
  var key = p.x.toFixed(5) + p.y.toFixed(5) + p.z.toFixed(5); if (key === lastPose) return; lastPose = key
  var b = [p.x - OFF.x, p.y - OFF.y, p.z - OFF.z].map(function (v) { var r = v - Math.floor((v + L / 2) / G) * G, n = Math.round(r / L); return Math.abs(r - n * L) < .00025 && n < 16 ? n : -1 })
  var code = -1; if (b[0] >= 0 && b[1] >= 0 && b[2] >= 0) { var x = b[0] | b[1] << 4 | b[2] << 8, slot = x & 7, v = x >> 3 & 63; if ((x >> 9) === ((slot * 5 + v * 3 + (v >> 3) + 1) & 7)) code = slot << 6 | v }
  if (code >= 0 && code === lastCode) command(code >> 6, code & 63)
  lastCode = code
}
script.createEvent('UpdateEvent').bind(function () {
  var dt = Math.min(.1, getDeltaTime()), pos = camera.getWorldPosition(); listen(pos)
  var f = camera.forward.uniformScale(-1); f.y = 0; f = f.length > .001 ? f.normalize() : new vec3(0, 0, -1)
  var heading = quat.angleAxis(Math.atan2(-f.x, -f.z), vec3.up()), g = 1 - Math.exp(-dt * 5)
  for (var k in things) {
    var th = things[k]; if (!th.on || !th.ready) continue
    var pl = k === 'plate', hd = HOLD[k] || HOLD.dish, held = pos.add(f.uniformScale(hd[0])).add(new vec3(0, hd[1], 0)), p = th.t.getWorldPosition(), want = held
    if (!th.held) { var d = p.distance(th.at); want = d < .5 ? th.at : th.at.add(new vec3(0, Math.min(9, d * .35), 0)) }
    th.t.setWorldPosition(vec3.lerp(p, want, th.held && p.distance(held) < 14 ? 1 - Math.exp(-dt * 18) : g))
    th.t.setWorldRotation(quat.slerp(th.t.getWorldRotation(), th.held ? heading : quat.angleAxis(th.yaw, vec3.up()), g))
    // In the oven it is behind the door.
    th.obj.enabled = !(th.at === OVEN && !th.held && p.distance(OVEN) < 2)
  }
  var e = Math.min(1, dt * 3); col = vec3.lerp(col, COLORS[state.color], e)
  for (var i = 0; i < lv.length; i++) lv[i] += (state.l[i] - lv[i]) * e
  if (splat) {
    // The underfloor heating's warm patch (a soft glow on the open floor; the room light makes it fainter).
    hg.now += (state.heater - hg.now) * Math.min(1, dt * 1.2); var hk = hg.now * .7; hg.mat.mainPass.baseColor = new vec4(hk, .42 * hk, .12 * hk, 1); hg.obj.enabled = hk > .004
    splatLight(pos); if (RESORT) resort(pos); return
  }
  tint()
  glows.forEach(function (gl) {
    var b = lv[gl.l[0]] < .01 ? 0 : Math.pow(lv[gl.l[0]], .6) * gl.l[5]; gl.mat.mainPass.baseColor = new vec4(Math.pow(col.x, 1.6) * b, Math.pow(col.y, 1.6) * b, Math.pow(col.z, 1.6) * b, 1)
    if (!gl.l[6]) gl.t.setWorldRotation(camera.getWorldRotation())
  })
  fixtures.forEach(function (f) {
    var on = Math.min(1, Math.max(0, lv[f.l]) / .3), k = .28 + .9 * on, t = vec3.lerp(new vec3(1, 1, 1), col, on * .5)
    f.p.baseColor = new vec4(Math.min(1, f.c.x * k * t.x), Math.min(1, f.c.y * k * t.y), Math.min(1, f.c.z * k * t.z), f.c.w)
  })
  covers.forEach(function (c) {
    var b = lv[c.l] < .01 ? 0 : Math.pow(lv[c.l], .6) * c.gain
    c.th.mat.mainPass.baseColor = new vec4(Math.pow(col.x, 1.6) * b, Math.pow(col.y, 1.6) * b, Math.pow(col.z, 1.6) * b, 1); c.th.obj.enabled = b > 0
  })
  faces.forEach(function (f) {
    var on = Math.min(1, Math.max(0, lv[f.l]) / .3), k = .12 + .95 * on
    f.th.mat.mainPass.baseColor = new vec4(Math.min(1, k * (1 - on + on * col.x)), Math.min(1, k * (1 - on + on * col.y)), Math.min(1, k * (1 - on + on * col.z)), 1)
  })
  hg.now += (state.heater - hg.now) * Math.min(1, dt * 1.2); hg.mat.mainPass.baseColor = new vec4(1 * hg.now, .42 * hg.now, .12 * hg.now, 1)
  og.now += (state.oven - og.now) * Math.min(1, dt * 1.6); var oh = og.now * 1.5; og.mat.mainPass.baseColor = new vec4(oh, oh, oh, 1)
})
// ---- Splat room: a Gaussian splat (build.py adds it) replaces how the room looks. The room's own pieces stay
// for the world mesh but are not drawn; the splat has its light baked in, so light is a dimmer over the view
// that follows the light of the zone you stand in, and its colour.
var dim = null, back = null, frame = -1, splatVis = null, holdIn = 0, inFrame = 0
// Lens Studio sorts the splats on the CPU, and only while the view moves: when the camera stops, the last sort done
// was for a pose part-way through the move, and splats drawn in the wrong order show as black blobs (mostly at the
// edges) until the next move. So for a second after the camera settles, nudge the splat by 0.01 mm a few times:
// each nudge asks for a fresh sort from where the camera really is.
// OFF: moving the splat's transform crashes Lens Studio 5.25.1 within seconds (reproduced twice, 2026-12-06). Kept only as a record.
var RESORT = false
var lastPos = null, lastRot = null, still = 0, splatT = null, splatHome = null, NUDGES = [3, 10, 20, 35]
function resort(pos) {
  if (!splatT) { splatT = splat.getTransform(); splatHome = splatT.getLocalPosition() }
  var rot = camera.getWorldRotation()
  var moved = !lastPos || pos.distance(lastPos) > .05 || Math.abs(quat.dot(rot, lastRot)) < .99999
  lastPos = pos; lastRot = rot
  still = moved ? 0 : still + 1
  var i = NUDGES.indexOf(still)
  if (i >= 0) splatT.setLocalPosition(splatHome.add(new vec3(i % 2 ? 0 : .001, 0, 0)))
}
// How bright each room is (living, kitchen, hallway, study: as ZONES) in each of the 16 frames: opacity-weighted mean
// brightness of the splat within 2.5 m of the room's centre, measured from PreviewTools/splat/wlframes.py's output.
var ZL = [[0.129, 0.153, 0.208, 0.166], [0.314, 0.178, 0.267, 0.197], [0.147, 0.467, 0.226, 0.189], [0.331, 0.492, 0.286, 0.219], [0.142, 0.158, 0.241, 0.188], [0.326, 0.183, 0.300, 0.219], [0.159, 0.473, 0.259, 0.210], [0.343, 0.497, 0.318, 0.241], [0.143, 0.166, 0.492, 0.318], [0.327, 0.191, 0.547, 0.346], [0.160, 0.480, 0.508, 0.339], [0.344, 0.504, 0.563, 0.368], [0.156, 0.171, 0.522, 0.338], [0.340, 0.196, 0.576, 0.366], [0.173, 0.485, 0.537, 0.359], [0.357, 0.510, 0.591, 0.387]]
var FADE_DOWN = 1.8, FADE_UP = 2.2 // seconds for a full fade (a light going off takes about 1.2 s, coming on about 1.5 s)
var fade = 1, phase = 0, pend = 0, fadeTo = 1, upFrom = 1, kS = 1, lastOn = [1, 1, 1, 1]
function showFrame(bits) {
  frame = bits; splatVis.activeFrame = bits
  // A paused sequence doesn't decode new frames: play from that frame's time for a moment, then hold it (above).
  if (splatVis.fps > 0) splatVis.setAnimationTime((bits + .5) / splatVis.fps)
  splatVis.play(); holdIn = 90; inFrame = 0
  print("ROOM splat frame " + bits + " (frame " + splatVis.activeFrame + ", time " + splatVis.getAnimationTime().toFixed(2) + " of " + splatVis.getAnimationDuration().toFixed(2) + " s, fps " + splatVis.fps + ")")
}
function splatLight(pos) {
  var z = 0, best = 1e9; ZONES.forEach(function (q, i) { var d = Math.hypot(q.x - pos.x, q.z - pos.z); if (d < best) { best = d; z = i } })
  // The splat holds one baked frame per on/off mix of the four room lights (bit i = light i on; PreviewTools/splat/relight.py),
  // so a light going off really darkens its room, shadows and all. The dimmer only adds the level and the colour of a light that is on.
  // Pause only once playback itself has shown the wanted frame for a couple of updates: pausing early, or forcing
  // activeFrame / the time while paused, leaves a frame that was never decoded and the whole room draws black.
  var dt = Math.min(.1, getDeltaTime()), decoded = false
  if (holdIn > 0) {
    var at = splatVis.fps > 0 ? Math.floor(splatVis.getAnimationTime() * splatVis.fps + 1e-4) : frame
    inFrame = at === frame ? inFrame + 1 : 0; decoded = inFrame === 1
    if (inFrame >= 2 || --holdIn === 0) { splatVis.pause(); holdIn = 0; print("ROOM splat frame " + frame + " held (" + (inFrame >= 2 ? "decoded" : "timed out") + ")") }
  }
  // Lights fade rather than switch. Frames can't be blended, so the dimmer over the view carries the fade, using how
  // bright the room you stand in is in each frame (ZL): a light going off first fades the view down to the darker
  // frame's level, then that frame comes in at full; a light coming on brings its frame in darkened to the old level,
  // then fades up.
  var want = 0; for (var i = 0; i < 4; i++) if (state.l[i] > .02) want |= 1 << i
  var nf = Math.round(splatVis.getAnimationDuration() * splatVis.fps), full = nf >= 16
  if (!full) want = nf > 1 && want ? nf - 1 : 0 // a test pack with fewer frames: off / on (or a single frame)
  if (phase === 1 && want !== pend) phase = 0 // changed again while fading down: start over from here
  if (phase === 0 && want !== frame && frame >= 0) {
    var ratio = full ? ZL[want][z] / ZL[frame][z] : 1
    if (ratio < .97) { phase = 1; pend = want; fadeTo = ratio * fade }
    else { upFrom = fade / ratio; showFrame(want); phase = 2 }
  } else if (frame < 0) showFrame(want)
  if (phase === 1) { fade = Math.max(fadeTo, fade - dt / FADE_DOWN); if (fade <= fadeTo + 1e-4) { showFrame(pend); phase = 3 } }
  else if (phase === 2 && (decoded || holdIn === 0)) { fade = upFrom; phase = 0 }
  else if (phase === 3 && (decoded || holdIn === 0)) { fade = Math.min(1, fade / fadeTo); phase = 0 }
  else if (phase === 0) fade = Math.min(1, fade + dt / FADE_UP)
  // The dimmer: the light's level and colour in the room you stand in, while its frame is lit, eased.
  var lit = (frame >> z & 1) === 1; if (state.l[z] > .02) lastOn[z] = Math.min(1, state.l[z] / REF[z])
  var kT = lit ? .45 + .55 * Math.pow(lastOn[z], .8) : 1; kS += (kT - kS) * Math.min(1, dt * 2.5)
  var r = new vec3(mix(col).x / warm.x, mix(col).y / warm.y, mix(col).z / warm.z), m = lit ? Math.max(r.x, r.y, r.z) : 1, k = kS * fade
  var c = (lit ? r.uniformScale(1 / m) : new vec3(1, 1, 1)).uniformScale(k)
  dim.mat.mainPass.baseColor = new vec4(c.x, c.y, c.z, 1); dim.obj.enabled = k < .995 || m > 1.001
  dim.t.setWorldPosition(pos.add(camera.forward.uniformScale(-12))); dim.t.setWorldRotation(camera.getWorldRotation())
  og.obj.enabled = false
  deviceGlows(pos)
  back.t.setWorldPosition(pos.add(camera.forward.uniformScale(-2000))); back.t.setWorldRotation(camera.getWorldRotation())
}
// ---- The splat room's devices: soft additive glows on their displays that follow what is on (slot 6).
// [what, centre (lens cm), width, height, facing ('-z', '+z' or 'up'), colour, strength, zone (the room it is seen from), texture]
// The fridge always runs, so its panel is always lit (the real fridge has no display; this one is made up), and an open door
// throws its inside light onto the floor in front of it.
// The splat writes no depth, so a glow would show through walls: each is drawn only from its own room and from the front.
var DEVICE_GLOWS = [
  ['oven', [-163.5, -69.3, -280.5], 14, 5, '-z', [.35, .72, 1], .7, 1, 'rect'], ['oven', [-163, -73.6, -280.5], 13, 3.5, '-z', [1, .28, .14], .7, 1, 'rect'],
  ['oven', [-186, -100, -281], 52, 34, '-z', [1, .55, .22], .22, 1, 'round'],
  ['always', [-249, -12, -280.6], 10, 6, '-z', [.45, .82, 1], .9, 1, 'seg'], ['door', [-262, -133.5, -325], 110, 95, 'up', [1, .95, .85], .75, 1, 'round'],
  // The hob: the scan has its rings baked in red, so a dark cover hides them while the stove top is off,
  // and four plate glows show it on.
  ['!stove', [-196, -56.8, -258], 52, 48, 'up', [0, 0, 0], .88, 1, 'dark'],
  ['stove', [-213, -56.5, -248], 19, 19, 'up', [1, .25, .1], .9, 1, 'round'], ['stove', [-187, -56.5, -248], 16, 16, 'up', [1, .25, .1], .9, 1, 'round'],
  ['stove', [-213, -56.5, -268], 16, 16, 'up', [1, .25, .1], .9, 1, 'round'], ['stove', [-187, -56.5, -268], 19, 19, 'up', [1, .25, .1], .9, 1, 'round'],
  // The air con on the living-room wall above the door (faces +x): a green status light and cool air from its vent.
  ['ac', [-1324.5, 86, -706], 2.4, 2.4, [1, 0, 0], [.3, 1, .45], 1.2, 0, 'round'], ['ac', [-1323, 86.5, -680], 70, 5, [1, 0, 0], [.55, .8, 1], .45, 0, 'rect'],
  ['!ac', [-1324.5, 86, -706], 2, 2, [1, 0, 0], [1, .45, .2], .6, 0, 'round'],
  ['music', [-827.3, -74.8, -1130.2], 46, 7, '+z', [1, .62, .28], 1.4, 0, 'rect'], ['music', [-827, -74, -1128], 110, 50, '+z', [1, .6, .3], .3, 0, 'round'],
  ['music', [-847.5, -53.2, -1138.5], 6, 6, 'up', [1, .2, .1], .9, 0, 'rect'], ['music', [-798.5, -53, -1138], 11, 6.5, 'up', [.7, .85, 1], .8, 0, 'rect'],
  // '!' = while the device is off. The amplifier keeps a dim standby display and a red standby light;
  // the study monitor (PreviewTools/splat/desk.json screen, facing +x) goes black when the computer is off.
  ['!music', [-827.3, -74.8, -1130.1], 40, 5, '+z', [1, .5, .22], .6, 0, 'rect'], ['!music', [-850, -78, -1130.1], 2.2, 2.2, '+z', [1, .1, .05], 1, 0, 'round'],
  ['!pc', [-821.4, -35, -376.5], 74, 43, [.998, 0, -.0638], [0, 0, 0], .96, 3, 'dark'],
  // The lamps themselves (HomeSim/home-splat.json lightFixtures): a warm glow on each shade or bulb while its room light is on,
  // following the light's level. 'cam' faces you from any side. The baked frames light the room but not the lamps.
  ['l0', [-925, 22, -1131], 40, 36, 'cam', [1, .82, .55], .55, 0, 'round'], ['l0', [-925, 22, -1131], 110, 100, 'cam', [1, .75, .45], .18, 0, 'round'],
  ['l0', [-1243, 14, -858], 34, 30, 'cam', [1, .82, .55], .5, 0, 'round'], ['l0', [-444, 30, -838], 36, 26, 'cam', [1, .8, .52], .45, 0, 'round'],
  ['l0', [-238, 121, -978], 14, 14, 'cam', [1, .9, .7], .6, 0, 'round'], ['l0', [-258, 121, -708], 14, 14, 'cam', [1, .9, .7], .6, 0, 'round'],
  ['l0', [-1198, 125, -888], 14, 14, 'cam', [1, .9, .7], .6, 0, 'round'], ['l0', [-1198, 125, -708], 14, 14, 'cam', [1, .9, .7], .6, 0, 'round'],
  ['l1', [35, 30, -448], 30, 24, 'cam', [1, .82, .55], .45, 1, 'round'], ['l1', [-88, 30, -448], 30, 24, 'cam', [1, .82, .55], .45, 1, 'round'],
  ['l2', [-658, 160, -558], 16, 16, 'cam', [1, .9, .7], .6, 2, 'round'],
  ['l3', [-523, 121, -348], 14, 14, 'cam', [1, .9, .7], .6, 3, 'round'], ['l3', [-814.6, -36.1, -443.2], 20, 18, 'cam', [1, .7, .5], .5, 3, 'round']]
var panel = soft(function (x, y) { var dx = Math.max(0, Math.abs(x - .5) * 2 - .55) / .45, dy = Math.max(0, Math.abs(y - .5) * 2 - .45) / .55; return Math.pow(Math.max(0, 1 - Math.hypot(dx, dy)), 1.6) })
var devGlows = []
// A flat dark cover (a screen switched off): normal blending, its strength is how opaque.
var sharp = soft(function (x, y) { var e = Math.min(x, 1 - x, y, 1 - y); return Math.min(1, e / .02) })
function cover() {
  var g = thing('cover', quad, 0), p = g.mat.mainPass; p.baseTex = sharp; p.blendMode = BlendMode.Normal; p.depthWrite = false; p.twoSided = true
  g.obj.getComponent('Component.RenderMeshVisual').setRenderOrder(49); return g
}
// The fridge's little display: its setting as a crisp seven-segment digit and a degree sign on a faint panel
// (one texture per setting, 1-8 °C). SEG_FLIP_X / SEG_FLIP_Y turn the drawing if it shows mirrored or upside down.
var SEG_FLIP_X = false, SEG_FLIP_Y = false
var SEGS = {a: [.32, .78, .56, .86], b: [.53, .50, .58, .84], c: [.53, .16, .58, .50], d: [.32, .14, .56, .22], e: [.30, .16, .35, .50], f: [.30, .50, .35, .84], g: [.32, .46, .56, .54]}
var DIGITS = ['', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgecd', 'abc', 'abcdefg']
var segTex = []
for (var dn = 1; dn <= 8; dn++) (function (on) {
  segTex[dn] = soft(function (x, y) {
    if (SEG_FLIP_X) x = 1 - x; if (SEG_FLIP_Y) y = 1 - y
    var v = 0
    for (var i = 0; i < on.length; i++) { var r = SEGS[on[i]]; if (x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3]) v = 1 }
    var dg = Math.hypot((x - .69) * 10 / 6, y - .80); if (dg > .035 && dg < .075) v = 1 // the degree sign (the quad is 10 x 6)
    var inside = x > .12 && x < .88 && y > .06 && y < .94
    return v ? 1 : inside ? .07 : 0
  })
})(DIGITS[dn])
function deviceGlows(pos) {
  if (!devGlows.length) DEVICE_GLOWS.forEach(function (d) {
    var g = d[8] === 'dark' ? cover() : light(d[8] === 'seg' ? segTex[4] : d[8] === 'rect' ? panel : round), c = d[1]
    var n = Array.isArray(d[4]) ? new vec3(d[4][0], d[4][1], d[4][2]) : d[4] === 'up' ? vec3.up() : new vec3(0, 0, d[4] === '+z' ? 1 : -1)
    g.t.setWorldPosition(W(c[0], c[1], c[2])); g.t.setWorldRotation(d[4] === 'up' ? quat.lookAt(vec3.up(), vec3.forward()) : quat.lookAt(n, vec3.up())); g.t.setWorldScale(new vec3(d[2], d[3], 1))
    g.d = d; g.n = n; g.c = W(c[0], c[1], c[2]); g.now = 0; g.obj.enabled = false; devGlows.push(g)
  })
  var z = 0, best = 1e9; ZONES.forEach(function (q, i) { var dd = Math.hypot(q.x - pos.x, q.z - pos.z); if (dd < best) { best = dd; z = i } })
  var dt = Math.min(.1, getDeltaTime()), dev = state.dev || {}
  devGlows.forEach(function (g) {
    var d = g.d, li = /^l\d$/.test(d[0]) ? +d[0][1] : -1, rel = pos.sub(g.c)
    var off = d[0][0] === '!', key = off ? d[0].slice(1) : d[0]; dev.pc = state.pc; dev.ac = state.ac
    var on = key === 'always' ? 1 : li >= 0 ? (state.l[li] > .02 ? .35 + .65 * Math.pow(Math.min(1, state.l[li] / REF[li]), .8) : 0) : (dev[key] ? 1 : 0) ^ (off ? 1 : 0)
    if (d[4] === 'cam' && rel.length > 1) g.t.setWorldRotation(quat.lookAt(rel.normalize(), vec3.up()))
    var seen = (z === d[7] || rel.length < 250) && (d[4] === 'cam' || (d[4] === 'up' ? rel.y > 0 : rel.dot(g.n) > 0))
    g.now += (on - g.now) * Math.min(1, dt * 2.5)
    var b = seen ? g.now * d[6] : 0; g.obj.enabled = b > .004
    if (d[8] === 'seg' && g.set !== state.fridgeSet && segTex[state.fridgeSet]) { g.set = state.fridgeSet; g.mat.mainPass.baseTex = segTex[g.set] }
    if (g.obj.enabled) g.mat.mainPass.baseColor = d[8] === 'dark' ? new vec4(0, 0, 0, b) : new vec4(d[5][0] * b, d[5][1] * b, d[5][2] * b, 1)
  })
}
if (splat) {
  // Switch the old room's objects off, not just their looks: Preview walking keeps the camera out of their (invisible) walls,
  // and Colorful Home has a wall right between the splat's dining table and sofa.
  var mine = script.getSceneObject(), holds = function (o) { for (var p = mine; p; p = p.getParent()) if (p === o) return true; return false }
  var offN = 0; visuals.forEach(function (v) { v.enabled = false; var o = v.getSceneObject(); if (!holds(o) && o.enabled) { o.enabled = false; offN++ } })
  print('ROOM splat mode: ' + offN + ' Colorful Home objects off')
  glows.concat(covers.map(function (c) { return c.th }), faces.map(function (f) { return f.th })).forEach(function (g) { g.obj.enabled = false }); glows = []; covers = []; faces = []
  dim = thing('dim', quad, 1); var dp = dim.mat.mainPass; dp.baseTex = soft(function () { return 1 }); dp.blendMode = BlendMode.Multiply; dp.depthTest = false; dp.depthWrite = false; dp.twoSided = true
  dim.obj.getComponent('Component.RenderMeshVisual').setRenderOrder(1000); dim.t.setWorldScale(new vec3(400, 400, 1)); dim.obj.enabled = true
  // Behind the splat's thin spots the old room's background showed through (olive): draw a soft wall colour first.
  back = thing('backdrop', quad, 1); var bp = back.mat.mainPass; bp.baseTex = soft(function () { return 1 }); bp.baseColor = new vec4(.05, .06, .1, 1)
  bp.depthTest = false; bp.depthWrite = false; bp.twoSided = true; back.obj.getComponent('Component.RenderMeshVisual').setRenderOrder(-1000); back.t.setWorldScale(new vec3(6000, 6000, 1)); back.obj.enabled = true
  // Which light a spot is lit by: the splat's rooms (living, kitchen, hallway, study), as in HomeSim/home-splat.json.
  ZONES = [W(-738, 0, -923), W(-63, 0, -418), W(-658, 0, -558), W(-658, 0, -338)]
  // No radiator in the splat: the heating is underfloor, so its glow lies on the open floor between the dining table and the sofa
  // (HomeSim/home-splat.json "heater" draws its outline in the same place).
  hg.t.setWorldPosition(W(-738, -134.2, -858)); hg.t.setWorldRotation(quat.angleAxis(-Math.PI / 2, vec3.right())); hg.t.setWorldScale(new vec3(230, 370, 1))
  splatVis = splat.getComponent('Component.GaussianSplattingVisual'); splatVis.autoPlay = false; splatVis.pause()
  print('ROOM splat mode: the splat is the room; Colorful Home is hidden')
}
print('ROOM ready: ' + visuals.length + ' pieces, ' + tints.length + ' tinted, ' + fixtures.length + ' light fittings, ' + faces.length + ' spotlights, ' + covers.length + ' live light pools')

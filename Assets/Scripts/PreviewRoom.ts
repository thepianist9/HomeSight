/**
 * PREVIEW ONLY. The interactive preview supplies no world mesh, so in the editor this stands
 * in for it: a copy of the preview room ("Colorful Home") that hides what is behind its walls,
 * and its wall outline at head height for sight lines. On Specs it switches itself off and the
 * tracked world mesh of the real home is used instead.
 */

import {findMainCamera} from "./Squiggle"

// Wall outline at head height: x1, z1, x2, z2 in cm.
let WALLS: number[] = [
  -744,-190,-681,-251,-744,-190,-822,-113,111,-562,45,-628,111,-562,205,-466,-530,304,-513,321,-530,304,-566,268,-638,215,-611,187,-682,172,-654,145,-653,145,-612,186,-637,217,-609,189,-639,216,-611,188,-796,55,-779,38,-779,38,-769,29,-863,-12,-853,-21,-853,-21,-836,-38,-855,-16,-832,7,-791,48,-832,7,-847,-23,-834,-36,-847,-23,-855,-16,-778,35,-771,27,-778,35,-791,48,-729,122,-712,105,-712,105,-703,95,-796,55,-787,45,-787,45,-770,28,-788,51,-765,74,-725,114,-765,74,-781,43,-768,30,-781,43,-788,51,-712,101,-704,94,-712,101,-725,114,-200,-108,-179,-128,-200,-108,-231,-80,-358,-255,-328,-283,-358,-255,-380,-235,-263,-50,-286,-29,-263,-50,-231,-80,-434,-185,-402,-215,-402,-215,-380,-235,-599,271,-687,179,-748,116,-687,179,-490,-243,-434,-185,-490,-243,-570,-327,-748,116,-828,32,-884,-27,-828,32,-630,-270,-570,-327,-630,-270,-664,-237,-214,45,-165,97,-214,45,-286,-29,-478,397,-550,323,-599,271,-550,323,-478,397,-350,274,-350,274,-165,97,-730,125,-702,97,-702,96,-654,144,-682,172,-654,144,-836,-73,-808,-99,-836,-73,-884,-27,-672,-246,-664,-237,-672,-246,-679,-252,-816,-108,-808,-99,-816,-108,-822,-115,-721,-205,-718,-208,-677,-249,-675,-251,-770,-156,-768,-158,-817,-109,-814,-112,-512,319,-547,283,-564,267,-547,283,277,-363,302,-384,277,-363,261,-348,261,-348,251,-358,251,-358,244,-365,221,-344,244,-365,221,-344,205,-329,192,-343,205,-329,192,-343,184,-353,223,-392,207,-376,184,-353,207,-376,223,-392,196,-420,196,-420,177,-440,-51,-625,-27,-648,-51,-625,-68,-609,-80,-621,-68,-609,-80,-621,-97,-640,-9,-630,17,-603,-9,-630,-27,-648,461,-132,478,-146,478,-146,502,-166,499,-91,526,-63,499,-91,461,-132,161,293,311,147,311,147,526,-63,26,152,161,293,26,152,-69,53,-115,95,-96,78,-96,78,-69,53,-149,57,-115,95,-149,57,-173,31,-173,31,-105,-33,-105,-33,-58,-77,-72,-94,-58,-77,-72,-94,-82,-105,-124,-66,-107,-82,-107,-82,-82,-105,-157,-103,-124,-66,-157,-103,-179,-128,-342,-299,-328,-283,-342,-299,-362,-322,-313,-370,-342,-342,-362,-322,-342,-342,-313,-370,-323,-381,-323,-381,-338,-397,205,-466,193,-455,177,-440,193,-455,45,-628,29,-613,17,-603,29,-613,384,-295,301,-384,384,-295,502,-166,-474,-936,-451,-960,-451,-960,-429,-981,-485,-947,-474,-936,-485,-947,-497,-958,-327,-866,-324,-868,-215,-757,-213,-759,-189,-717,-187,-719,-187,-719,-181,-725,-118,-646,-112,-652,-112,-652,-110,-654,-138,-665,-118,-646,-138,-665,-189,-717,-427,-955,-425,-957,-425,-957,-419,-963,-356,-884,-350,-890,-350,-890,-348,-892,-376,-904,-356,-884,-376,-904,-427,-955,-365,-424,-355,-414,-338,-396,-355,-414,-432,-357,-415,-339,-405,-329,-415,-339,-409,-338,-386,-361,-386,-361,-346,-401,-423,-351,-409,-338,-423,-351,-430,-359,-346,-401,-359,-415,-359,-415,-367,-422,-270,-817,-97,-640,-270,-817,-451,-1003,-575,-879,-451,-1003,-575,-879,-692,-761,-474,-262,-408,-328,-408,-328,-338,-397,-828,-625,-758,-695,-758,-695,-692,-761,-474,-262,-656,-448,-828,-625,-656,-448,-666,-465,-663,-463,-616,-414,-619,-417,-666,-465,-668,-463,-666,-460,-664,-462,-619,-411,-617,-414,-619,-417,-621,-415,-290,-830,-218,-758,-290,-830,-324,-864,-622,-414,-628,-421,-628,-421,-666,-460,-131,-75,-138,-82,-138,-82,-169,-118,
]

let current: PreviewRoom | null = null
// Splat Home: sight lines test the room's 3D surfaces (World Labs meshes with colliders) instead of the wall outline.
let roomProbe: Probe | null = null
let roomColliders: ColliderComponent[] = []

@component
export class PreviewRoom extends BaseScriptComponent {
  onAwake(): void {
    current = this
    if (!global.deviceInfoSystem.isEditor()) this.sceneObject.enabled = false
  }

  /**
   * Shows the stand-in for the room in use. Splat Home: "SplatHome" (World Labs Atlas splats2Mesh of the splat, trimmed
   * and decimated) plus "SplatHomeShell" (its Relight shadow mesh, which fills the Atlas mesh's ceiling holes); otherwise
   * the Colorful Home copy. The splat meshes also get colliders, so sight lines see furniture and doorways in 3D.
   */
  useRoom(splat: boolean): void {
    roomColliders = []
    meshCache.clear()
    for (let i = 0; i < this.sceneObject.getChildrenCount(); i++) {
      const c = this.sceneObject.getChild(i)
      const isSplat = c.name.startsWith("SplatHome")
      c.enabled = isSplat === splat
      if (!(isSplat && splat)) continue
      const visual = c.getComponent("Component.RenderMeshVisual")
      let collider = c.getComponent("Physics.ColliderComponent")
      if (!collider && visual && visual.mesh) {
        try {
          collider = c.createComponent("Physics.ColliderComponent")
          const shape = Shape.createMeshShape()
          shape.mesh = visual.mesh
          collider.shape = shape
          collider.fitVisual = false
        } catch (e) {
          print(`[PreviewRoom] no collider for ${c.name}: ${e}`)
          collider = null
        }
      }
      if (collider) roomColliders.push(collider)
    }
    if (splat && !roomProbe) roomProbe = Physics.createGlobalProbe()
    print(`[PreviewRoom] stand-in: ${splat ? `Splat Home meshes (${roomColliders.length} colliders)` : "Colorful Home"}`)
  }
}

/** The simulated home's room (HomeSim/home*.json "room", or its name): picks the matching stand-in. */
export function setPreviewRoom(room: string): void {
  current?.useRoom(/splat/i.test(room))
}

// Physics raycasts answer after the call, so each target keeps its latest 3D answer (at most a frame old) and asks again;
// until the first answer arrives, the wall outline answers.
type Hits = {position: vec3; normal: vec3}[]
const meshCache = new Map<string, Hits>()
const meshPending = new Set<string>()
let meshRays = 0
/** Surfaces of the Splat Home meshes between two points, or null when there is no 3D answer for this target yet. */
function meshHits(from: vec3, to: vec3): Hits | null {
  if (!roomProbe || roomColliders.length === 0) return null
  const key = `${Math.round(to.x / 5)},${Math.round(to.y / 5)},${Math.round(to.z / 5)}`
  if (!meshPending.has(key)) {
    meshPending.add(key)
    const probe = roomProbe
    probe.rayCastAll(from, to, (hits) => {
      meshPending.delete(key)
      const out: Hits = []
      for (const h of hits) if (roomColliders.indexOf(h.collider) >= 0) out.push({position: h.position, normal: h.normal})
      if (meshCache.size > 4000) meshCache.clear()
      meshCache.set(key, out)
      if (meshRays++ === 0) print("[PreviewRoom] sight lines: 3D room meshes")
    })
  }
  return meshCache.get(key) ?? null
}

/** The first Splat Home surface along a ray (async: `then` is called later, only if something is hit). */
export function roomRay(from: vec3, to: vec3, then: (hit: vec3, normal: vec3) => void): void {
  if (!roomProbe || roomColliders.length === 0) return
  roomProbe.rayCastAll(from, to, (hits) => {
    const h = hits.filter((x) => roomColliders.indexOf(x.collider) >= 0).sort((a, b) => a.distance - b.distance)[0]
    if (h) then(h.position, h.normal)
  })
}

/** Logs where the user is and the point of the room they look at (Splat Home meshes), to place a device there. */
export function markLook(then?: (hit: vec3, normal: vec3) => void): void {
  const cam = findMainCamera()
  if (!cam) return
  const t = cam.getTransform()
  const eye = t.getWorldPosition()
  const to = eye.add(t.getWorldRotation().multiplyVec3(new vec3(0, 0, -1)).uniformScale(2000))
  const r = (v: vec3) => `[${Math.round(v.x)}, ${Math.round(v.y)}, ${Math.round(v.z)}]`
  if (!roomProbe || roomColliders.length === 0) {
    print(`[Mark] eye ${r(eye)} (no room meshes to hit)`)
    return
  }
  roomProbe.rayCastAll(eye, to, (hits) => {
    const h = hits.filter((x) => roomColliders.indexOf(x.collider) >= 0).sort((a, b) => a.distance - b.distance)[0]
    print(`[Mark] eye ${r(eye)} looking at ${h ? r(h.position) + ` (normal ${r(h.normal.uniformScale(100))})` : "nothing"}`)
    if (h && then) then(h.position, h.normal)
  })
}

/** The simulated home's walls (HomeSim/home.json): [x1, z1, x2, z2] each, cm. Replaces the built-in outline. */
export function setPreviewWalls(walls: number[][]): void {
  const flat: number[] = []
  for (const w of walls) if (w.length === 4 && w.every((n) => typeof n === "number" && isFinite(n))) flat.push(...w)
  if (flat.length >= 4) WALLS = flat
}

/** Distances along a ray (cm) at which it crosses the preview room's walls, with the wall normal. */
export function previewWallHits(from: vec3, to: vec3): {position: vec3; normal: vec3}[] {
  const fromMesh = meshHits(from, to)
  if (fromMesh) return fromMesh
  const out: {position: vec3; normal: vec3}[] = []
  const dx = to.x - from.x
  const dz = to.z - from.z
  for (let i = 0; i < WALLS.length; i += 4) {
    const ex = WALLS[i + 2] - WALLS[i]
    const ez = WALLS[i + 3] - WALLS[i + 1]
    const den = dx * ez - dz * ex
    if (Math.abs(den) < 0.0001) continue
    const wx = WALLS[i] - from.x
    const wz = WALLS[i + 1] - from.z
    const t = (wx * ez - wz * ex) / den
    const u = (wx * dz - wz * dx) / den
    if (t <= 0 || t >= 1 || u < 0 || u > 1) continue
    out.push({position: vec3.lerp(from, to, t), normal: new vec3(ez, 0, -ex).normalize()})
  }
  return out
}

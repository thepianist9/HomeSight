/**
 * Squiggle: a small bundle of animated wavy lines that stands for a sound.
 * Visual language inspired by "Beyond Hearing" (Chun-Te Ho, RCA / Imperial College London, 2022).
 *
 * The mesh is built in local XY and rebuilt each frame while visible. Opacity fades in and out
 * so squiggles never pop. Shapes, after the film's hand-drawn lines:
 * - "wave": a bundle of wavy lines (pointers at the edge of view).
 * - "outline": a wobbly rounded outline hugging a thing (the oven front), width x height.
 * - "edge": a vertical line along a door edge, height tall, with zigzag springs at both ends
 *   that jiggle while the sound plays.
 * - "ring": a wobbly oval (footsteps on the floor), width x height.
 * Outline, edge and ring are drawn twice, slightly apart, like a quick pen sketch.
 */
type Path = {n: number; closed: boolean}
/** How strongly the lines show: a quiet hint, never a distraction. */
const SUBTLE = 0.4

@component
export class Squiggle extends BaseScriptComponent {
  /** The current design shows no squiggles anywhere (alerts and edge symbols only): every squiggle stays hidden. */
  static off = true

  @input
  @allowUndefined
  @hint("Unlit, alpha-blended material. Cloned per instance so each squiggle has its own color.")
  material: Material

  @input("vec4", "{0.35,0.95,1.0,1.0}")
  @widget(new ColorWidget())
  color: vec4 = new vec4(0.35, 0.95, 1.0, 1.0)

  @input
  @hint("Overall width of the bundle in cm (along the lines).")
  width: number = 14

  @input
  @hint("Overall height of the bundle in cm (line spacing).")
  height: number = 6

  @input
  lineCount: number = 3

  @input
  @hint("Line thickness in cm.")
  thickness: number = 0.45

  @input
  @hint("Number of wave crests along each line.")
  waves: number = 2.5

  @input
  @hint("Wave speed in cycles per second.")
  speed: number = 1.1

  @input
  @hint("Rotate to face the camera each frame (for squiggles placed on objects in the room).")
  faceCamera: boolean = false

  @input
  startVisible: boolean = false

  @input
  @hint("wave, outline, edge or ring")
  shape: string = "wave"

  /** Draw over everything (head-locked pointers); squiggles in the room are hidden by walls. */
  alwaysOnTop = false

  private static readonly SEGMENTS = 36
  private builder: MeshBuilder
  private visual: RenderMeshVisual
  private mat: Material
  private opacity = 0
  private targetOpacity = 0
  private time = 0
  private hideAt = -1
  private cameraTransform: Transform | null = null

  /** True while the squiggle is (fading) visible or requested visible. */
  get isShowing(): boolean {
    return this.targetOpacity > 0
  }

  /** Current rendered opacity, 0..1. */
  get currentOpacity(): number {
    return this.opacity
  }

  private initialized = false
  private paths: Path[] = []
  /** Outline and ring: points around the shape and their outward normals, fixed at build time. */
  private loop: {p: vec2; n: vec2}[] = []

  onAwake(): void {
    // Runtime-created squiggles get their inputs set right after createComponent,
    // so building is deferred to the first use or frame.
    this.createEvent("UpdateEvent").bind(() => this.onUpdate())
  }

  private ensureInit(): boolean {
    if (this.initialized) return true
    if (!this.material) return false
    this.initialized = true
    this.visual = this.sceneObject.createComponent("Component.RenderMeshVisual")
    this.mat = this.material.clone()
    this.visual.mainMaterial = this.mat
    this.mat.mainPass.depthTest = !this.alwaysOnTop
    this.builder = new MeshBuilder([
      {name: "position", components: 3},
      {name: "normal", components: 3},
      {name: "texture0", components: 2},
    ])
    this.builder.topology = MeshTopology.Triangles
    this.builder.indexType = MeshIndexType.UInt16
    this.buildTopology()
    this.visual.mesh = this.builder.getMesh()
    this.applyColor()
    if (this.startVisible) {
      this.opacity = 1
      this.targetOpacity = 1
    }
    this.visual.enabled = this.opacity > 0 && !Squiggle.off
    return true
  }

  setColor(color: vec4): void {
    this.color = color
    this.applyColor()
  }

  /** Fade in and stay until hide(). */
  show(): void {
    this.hideAt = -1
    this.targetOpacity = 1
  }

  /** Fade in, then fade out after `seconds`. */
  pulse(seconds: number): void {
    this.targetOpacity = 1
    this.hideAt = getTime() + seconds
  }

  hide(): void {
    this.hideAt = -1
    this.targetOpacity = 0
  }

  private applyColor(): void {
    if (!this.mat) return
    const c = this.color
    this.mat.mainPass.baseColor = new vec4(c.x, c.y, c.z, c.w * this.opacity * SUBTLE)
  }

  private buildTopology(): void {
    if (this.shape !== "wave") return this.buildPathTopology()
    const seg = Squiggle.SEGMENTS
    const lines = Math.max(1, Math.round(this.lineCount))
    const verts: number[] = []
    const idx: number[] = []
    for (let l = 0; l < lines; l++) {
      const base = l * (seg + 1) * 2
      for (let s = 0; s <= seg; s++) {
        verts.push(0, 0, 0, 0, 0, 1, s / seg, 0)
        verts.push(0, 0, 0, 0, 0, 1, s / seg, 1)
        if (s < seg) {
          const a = base + s * 2
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
        }
      }
    }
    this.builder.appendVerticesInterleaved(verts)
    this.builder.appendIndices(idx)
    this.builder.updateMesh()
  }

  private buildPathTopology(): void {
    const strokes = Math.max(1, Math.min(3, Math.round(this.lineCount)))
    const w = this.width, h = this.height
    if (this.shape === "edge") {
      for (let k = 0; k < strokes; k++) this.paths.push({n: 40, closed: false}, {n: 28, closed: false}, {n: 28, closed: false})
    } else {
      // Even spacing along the shape, so the wobble is the same all round.
      const dense: vec2[] = []
      const N = 400
      if (this.shape === "ring") {
        for (let i = 0; i < N; i++) {
          const a = (i / N) * Math.PI * 2
          dense.push(new vec2((Math.cos(a) * w) / 2, (Math.sin(a) * h) / 2))
        }
      } else {
        const r = Math.min(w, h) * 0.14, hw = w / 2 - r, hh = h / 2 - r
        const corners = [new vec2(hw, hh), new vec2(-hw, hh), new vec2(-hw, -hh), new vec2(hw, -hh)]
        for (let c = 0; c < 4; c++) {
          for (let i = 0; i < N / 4; i++) {
            const a = ((c + i / (N / 4)) * Math.PI) / 2
            dense.push(corners[c].add(new vec2(Math.cos(a) * r, Math.sin(a) * r)))
          }
        }
      }
      const cum = [0]
      for (let i = 1; i <= dense.length; i++) cum.push(cum[i - 1] + dense[i % dense.length].distance(dense[i - 1]))
      const total = cum[dense.length]
      const n = 96
      let j = 0
      const pts: vec2[] = []
      for (let i = 0; i < n; i++) {
        const d = (i / n) * total
        while (cum[j + 1] < d) j++
        const f = (d - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j])
        const a = dense[j], b = dense[(j + 1) % dense.length]
        pts.push(new vec2(a.x + (b.x - a.x) * f, a.y + (b.y - a.y) * f))
      }
      for (let i = 0; i < n; i++) {
        const t = pts[(i + 1) % n].sub(pts[(i + n - 1) % n]).normalize()
        this.loop.push({p: pts[i], n: new vec2(t.y, -t.x)})
      }
      for (let k = 0; k < strokes; k++) this.paths.push({n: n, closed: true})
    }
    const verts: number[] = []
    const idx: number[] = []
    let base = 0
    for (const path of this.paths) {
      const pts = path.n + (path.closed ? 1 : 0)
      for (let s = 0; s < pts; s++) {
        verts.push(0, 0, 0, 0, 0, 1, s / path.n, 0, 0, 0, 0, 0, 0, 1, s / path.n, 1)
        if (s < pts - 1) {
          const a = base + s * 2
          idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2)
        }
      }
      base += pts * 2
    }
    this.builder.appendVerticesInterleaved(verts)
    this.builder.appendIndices(idx)
    this.builder.updateMesh()
  }

  /** Points of every path this frame, in local XY. */
  private pathPoints(t: number): vec2[][] {
    const out: vec2[][] = []
    const strokes = this.paths.length / (this.shape === "edge" ? 3 : 1)
    for (let k = 0; k < strokes; k++) {
      const ph = k * 2.4
      // The second stroke sits a little off the first and wobbles on its own, like a pen going round twice.
      const apart = (k - (strokes - 1) / 2) * 0.7
      if (this.shape === "edge") {
        const h = this.height, spring = Math.min(14, h * 0.12), top = h / 2, line = top - spring
        const main: vec2[] = []
        for (let i = 0; i < 40; i++) {
          const u = i / 39, y = -line + u * 2 * line
          main.push(new vec2(apart + 0.5 * Math.sin(y * 0.09 - t * 1.3 + ph) + 0.3 * Math.sin(y * 0.23 + t * 2.1 + ph), y))
        }
        out.push(main)
        for (const dir of [1, -1]) {
          // Zigzag that jiggles: its teeth widen and the spring stretches and squashes.
          const z: vec2[] = []
          const jig = 1 + 0.35 * Math.sin(t * 9 + ph + dir), len = spring * (1 + 0.18 * Math.sin(t * 7 + dir * 1.7 + ph))
          for (let i = 0; i < 28; i++) {
            const u = i / 27, teeth = 3.5, tri = 2 * Math.abs(2 * ((u * teeth + 0.25) % 1) - 1) - 1
            const width = 2.6 * jig * Math.sin(Math.PI * Math.min(1, u * 1.4))
            z.push(new vec2(apart + tri * width, dir * (line + u * len)))
          }
          out.push(z)
        }
      } else {
        const amp = Math.min(1.6, 0.25 + Math.min(this.width, this.height) * 0.025)
        const pts: vec2[] = []
        const n = this.loop.length
        for (let i = 0; i < n; i++) {
          const a = (i / n) * Math.PI * 2
          const off = apart + amp * (0.65 * Math.sin(a * 7 - t * 1.4 + ph) + 0.35 * Math.sin(a * 13 + t * 2.3 + ph * 1.7))
          const q = this.loop[i]
          pts.push(q.p.add(q.n.uniformScale(off)))
        }
        out.push(pts)
      }
    }
    return out
  }

  private updatePathGeometry(): void {
    const t = this.time * this.speed * 2 * Math.PI
    const all = this.pathPoints(t)
    const halfT = this.thickness / 2
    let vi = 0
    for (let p = 0; p < all.length; p++) {
      const pts = all[p], closed = this.paths[p].closed, n = pts.length, count = n + (closed ? 1 : 0)
      for (let s = 0; s < count; s++) {
        const i = s % n
        const prev = closed ? pts[(i + n - 1) % n] : pts[Math.max(0, i - 1)]
        const next = closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)]
        const d = next.sub(prev)
        const len = Math.max(1e-6, d.length)
        const nx = -d.y / len, ny = d.x / len
        // Open lines thin out at their ends; closed ones stay even.
        const u = s / (count - 1)
        const th = halfT * (closed ? 1 : 0.45 + 0.55 * Math.sin(Math.PI * u))
        const q = pts[i]
        this.builder.setVertexInterleaved(vi, [q.x - nx * th, q.y - ny * th, 0, 0, 0, 1, u, 0])
        this.builder.setVertexInterleaved(vi + 1, [q.x + nx * th, q.y + ny * th, 0, 0, 0, 1, u, 1])
        vi += 2
      }
    }
    this.builder.updateMesh()
  }

  private updateGeometry(): void {
    if (this.shape !== "wave") return this.updatePathGeometry()
    const seg = Squiggle.SEGMENTS
    const lines = Math.max(1, Math.round(this.lineCount))
    const halfW = this.width / 2
    const spacing = lines > 1 ? this.height / (lines - 1) : 0
    const amp = Math.min(this.height / Math.max(lines, 1), this.height) * 0.3 + 0.2
    const k = (this.waves * 2 * Math.PI) / this.width
    const t = this.time * this.speed * 2 * Math.PI
    const halfT = this.thickness / 2
    for (let l = 0; l < lines; l++) {
      const y0 = lines > 1 ? -this.height / 2 + l * spacing : 0
      const phase = l * 1.3
      // Each line breathes at a slightly different rate so the bundle looks alive.
      const breathe = 0.75 + 0.25 * Math.sin(t * 0.5 + l * 2.1)
      for (let s = 0; s <= seg; s++) {
        const u = s / seg
        const x = -halfW + u * this.width
        const taper = Math.sin(Math.PI * u) // ends meet the centre line
        const y = y0 + amp * breathe * taper * Math.sin(k * x - t + phase)
        // Tangent for ribbon offset.
        const dy =
          amp * breathe * (taper * k * Math.cos(k * x - t + phase) +
            (Math.PI / this.width) * Math.cos(Math.PI * u) * Math.sin(k * x - t + phase))
        const len = Math.sqrt(1 + dy * dy)
        const nx = -dy / len
        const ny = 1 / len
        const th = halfT * (0.35 + 0.65 * taper)
        const vi = (l * (seg + 1) + s) * 2
        this.builder.setVertexInterleaved(vi, [x - nx * th, y - ny * th, 0, 0, 0, 1, u, 0])
        this.builder.setVertexInterleaved(vi + 1, [x + nx * th, y + ny * th, 0, 0, 0, 1, u, 1])
      }
    }
    this.builder.updateMesh()
  }

  private onUpdate(): void {
    if (!this.ensureInit()) return
    const dt = getDeltaTime()
    if (this.hideAt > 0 && getTime() >= this.hideAt) {
      this.hideAt = -1
      this.targetOpacity = 0
    }
    // Ease in (~0.5 s) rather than pop, gentle to go (~0.6 s) so attended alerts fade away.
    if (this.opacity < this.targetOpacity) {
      this.opacity = Math.min(this.targetOpacity, this.opacity + dt * 2)
    } else if (this.opacity > this.targetOpacity) {
      this.opacity = Math.max(this.targetOpacity, this.opacity - dt * 1.7)
    }
    const visible = this.opacity > 0.001 && !Squiggle.off
    this.visual.enabled = visible
    if (!visible) return
    this.time += dt * 0.55
    this.applyColor()
    this.updateGeometry()
    if (this.faceCamera) this.faceTowardCamera()
  }

  private faceTowardCamera(): void {
    if (!this.cameraTransform) {
      const cam = findMainCamera()
      if (!cam) return
      this.cameraTransform = cam.getTransform()
    }
    const tr = this.getTransform()
    const toCam = this.cameraTransform.getWorldPosition().sub(tr.getWorldPosition())
    toCam.y = 0
    if (toCam.length < 0.001) return
    tr.setWorldRotation(quat.lookAt(toCam.normalize(), vec3.up()))
  }
}

/** Finds the scene's world camera (the one with Device Tracking). Cached. */
let cachedCamera: SceneObject | null = null
export function findMainCamera(): SceneObject | null {
  if (cachedCamera && !isNull(cachedCamera)) return cachedCamera
  const roots = global.scene.getRootObjectsCount()
  for (let i = 0; i < roots; i++) {
    const found = searchCamera(global.scene.getRootObject(i))
    if (found) {
      cachedCamera = found
      return found
    }
  }
  return null
}

function searchCamera(obj: SceneObject): SceneObject | null {
  if (obj.getComponent("Component.DeviceTracking") && obj.getComponent("Component.Camera")) {
    return obj
  }
  for (let i = 0; i < obj.getChildrenCount(); i++) {
    const r = searchCamera(obj.getChild(i))
    if (r) return r
  }
  return null
}

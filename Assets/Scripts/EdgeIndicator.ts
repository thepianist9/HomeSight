import {Squiggle, findMainCamera} from "./Squiggle"
import {SoundSource} from "./SoundSource"
import {SightHit, firstSurface} from "./RoomSight"
import {RoundedRectangle} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {ElementContent} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import {Palette, cancelFade, fadeIn, fadeOut, isFading, makeIconBadge, makeLabel, makeSurface, setRestingScale, tint} from "./UiStyle"

/** What the small pointer in view says. No title: just the icon and the arrow (the oven). */
export type PointerInfo = {icon?: Texture | null; title?: string; action?: string}

type Chip = {onTop: boolean; root: SceneObject; arrow: SceneObject; prompt: ElementContent | null; shown: boolean; side: string; at: vec2 | null; lastTurn: string}
type Target = {source: SoundSource; color: vec4; info: PointerInfo; wall: SightHit | null; nextSight: number; chip: Chip | null}

/**
 * The small notification in view: while an alert's source is out of view, a small chip sits
 * inside the view, toward the source, with an arrow pointing the way to the big card at the
 * source. It says what to do ("Turn right to answer"); some alerts (the oven) show only their
 * symbol and the arrow. When the user turns to face the source the chip goes away and the big
 * card and the squiggle on the thing take over. If a wall is in the way, a squiggle shows on the
 * wall where the sound would come through.
 *
 * Lives on its own SceneObject; places the chips relative to the camera each frame.
 */
@component
export class EdgeIndicator extends BaseScriptComponent {
  @input
  squiggleMaterial: Material

  @input
  @hint("Distance in front of the eyes, cm.")
  distance: number = 60

  @input
  @hint("Fraction of the half-width of the view where the edge squiggles sit (0 = centre, 1 = edge).")
  edgeFraction: number = 0.6

  @input
  @hint("Degrees from the view centre within which a source counts as 'in view'.")
  inViewDegrees: number = 18

  /** While a panel is open the pointers move above it, so they never cover its controls. */
  raised = false
  private lift = -0.1

  private cam: Camera | null = null
  private camTransform: Transform | null = null
  private wallObj: SceneObject
  private wallSq: Squiggle
  private targets: Target[] = []

  /**
   * Edge pointers sit well inside the view (edgeFraction), not at the very edge, which only
   * one eye can see on Spectacles.
   */

  /** Which side each active target is on this frame: "left" | "right" | "inView". */
  readonly sideOf = new Map<string, string>()

  onAwake(): void {
    this.wallObj = this.makeEdge("WallSquiggle")
    this.wallSq = this.wallObj.getComponent(Squiggle.getTypeName()) as Squiggle
    this.wallSq.alwaysOnTop = false
    this.wallSq.width = 16
    this.wallSq.height = 5
    this.wallSq.lineCount = 3
    this.wallSq.faceCamera = true
    this.createEvent("LateUpdateEvent").bind(() => this.onLateUpdate())
  }

  /** A pointer is showing on the left (right) half of the view. */
  get leftVisible(): boolean {
    return this.targets.some((t) => t.chip && t.chip.shown && t.chip.side === "left")
  }

  get rightVisible(): boolean {
    return this.targets.some((t) => t.chip && t.chip.shown && t.chip.side === "right")
  }

  get wallVisible(): boolean {
    return this.wallSq.isShowing
  }

  /** Start pointing at a source. */
  addTarget(source: SoundSource, color: vec4, info: PointerInfo = {}): void {
    if (this.targets.some((t) => t.source === source)) return
    this.targets.push({source, color, info, wall: null, nextSight: 0, chip: null})
    source.setAlerting(true)
  }

  /** Stop pointing at a source and clear its pointer. */
  removeTarget(source: SoundSource): void {
    const gone = this.targets.filter((t) => t.source === source)
    this.targets = this.targets.filter((t) => t.source !== source)
    this.sideOf.delete(source.label)
    source.setAlerting(false)
    for (const t of gone) if (t.chip) this.hideChip(t.chip, true)
  }

  hasTarget(source: SoundSource): boolean {
    return this.targets.some((t) => t.source === source)
  }

  private makeEdge(name: string): SceneObject {
    const obj = global.scene.createSceneObject(name)
    obj.setParent(this.sceneObject)
    const sq = obj.createComponent(Squiggle.getTypeName()) as Squiggle
    sq.material = this.squiggleMaterial
    return obj
  }

  /** Icon badge, an optional line of text, and an arrow that turns toward the source. */
  private makeChip(t: Target): Chip {
    const root = createChildSceneObjectWithParentLayer(`Pointer_${t.source.sceneObject.name}`, this.sceneObject)
    const text = !!t.info.title
    const d = text ? 2.3 : 2.6
    let prompt: ElementContent | null = null
    if (text) {
      const w = 12.5
      makeSurface(root, "Pill", {size: new vec2(w, 3.2), pos: new vec3(0, 0, -0.05), radius: 1.6, fill: Palette.surface, border: tint(t.color, 0.55), borderSize: 0.08})
      makeIconBadge(root, "Badge", t.info.icon ?? null, t.color, d, new vec3(-w / 2 + 1.75, 0, 0.05))
      makeLabel(root, "Title", t.info.title!, {size: 26, pos: new vec3(1.3, 0.62, 0.05), width: 8.6, height: 1.2, color: Palette.text})
      prompt = makeLabel(root, "Prompt", "", {size: 22, pos: new vec3(1.3, -0.62, 0.05), width: 8.6, height: 1.2, color: tint(t.color, 0.9)})
    } else {
      makeIconBadge(root, "Badge", t.info.icon ?? null, t.color, d, new vec3(0, 0, 0.05))
    }
    // Chevron: two short bars, set just outside the chip and turned toward the source.
    const arrow = createChildSceneObjectWithParentLayer("Arrow", root)
    for (const s of [1, -1]) {
      const bar = createChildSceneObjectWithParentLayer(s > 0 ? "Up" : "Down", arrow)
      const r = bar.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
      r.size = new vec2(1.1, 0.26)
      r.cornerRadius = 0.13
      r.backgroundColor = tint(t.color, 0.95)
      bar.getTransform().setLocalPosition(new vec3(-0.36, s * 0.36, 0.06))
      bar.getTransform().setLocalRotation(quat.fromEulerAngles(0, 0, -s * Math.PI / 4))
    }
    setRestingScale(root, vec3.one())
    root.enabled = false
    return {onTop: false, root, arrow, prompt, shown: false, side: "", at: null, lastTurn: ""}
  }

  private showChip(c: Chip): void {
    if (c.shown) return
    c.shown = true
    c.root.enabled = true
    fadeIn(c.root, this, 0.45)
    if (!c.onTop) c.onTop = EdgeIndicator.drawOnTop(c.root)
  }

  /** Like any view-fixed notice, the pointer is never hidden by a wall the user stands close to. */
  private static drawOnTop(root: SceneObject): boolean {
    let found = false
    const visit = (o: SceneObject) => {
      for (const v of o.getComponents("Component.RenderMeshVisual") as RenderMeshVisual[]) {
        if (!v.mainMaterial) continue
        v.mainMaterial = v.mainMaterial.clone()
        v.mainMaterial.mainPass.depthTest = false
        v.setRenderOrder(1000)
        found = true
      }
      for (const t of o.getComponents("Component.Text") as Text[]) {
        t.depthTest = false
        t.setRenderOrder(1001)
      }
      for (let i = 0; i < o.getChildrenCount(); i++) visit(o.getChild(i))
    }
    visit(root)
    return found
  }

  private hideChip(c: Chip, forGood = false): void {
    if (!c.shown && !forGood) return
    // Already fading or hidden: a fade cannot be restarted, so remove it now.
    if (forGood && (isFading(c.root) || !c.root.enabled)) {
      cancelFade(c.root, this)
      c.shown = false
      c.root.destroy()
      return
    }
    c.shown = false
    c.at = null
    fadeOut(c.root, this, 0.35, forGood ? () => c.root.destroy() : undefined)
    if (forGood && !c.root.enabled) c.root.destroy()
  }

  private ensureCamera(): boolean {
    if (this.cam && this.camTransform) return true
    const camObj = findMainCamera()
    if (!camObj) return false
    this.cam = camObj.getComponent("Component.Camera")
    this.camTransform = camObj.getTransform()
    return true
  }

  private onLateUpdate(): void {
    if (!this.ensureCamera()) return
    const camT = this.camTransform!
    const camPos = camT.getWorldPosition()
    const camRot = camT.getWorldRotation()
    const invRot = camRot.invert()

    let wallTarget: Target | null = null
    let stack = 0

    for (const t of this.targets) {
      const local = invRot.multiplyVec3(t.source.worldPosition.sub(camPos))
      // Camera looks down -Z.
      const forward = -local.z
      const horizDeg = Math.atan2(local.x, Math.max(forward, 0.0001)) * (180 / Math.PI)
      const vertDeg = Math.atan2(local.y, Math.max(forward, 0.0001)) * (180 / Math.PI)
      const inView = forward > 0 && Math.abs(horizDeg) < this.inViewDegrees && Math.abs(vertDeg) < this.inViewDegrees + 6
      t.source.setInView(inView)
      if (inView) {
        this.sideOf.set(t.source.label, "inView")
        if (getTime() >= t.nextSight) {
          t.nextSight = getTime() + 0.2
          t.wall = firstSurface(camPos, t.source.worldPosition)
        }
        if (t.wall && !wallTarget) wallTarget = t
        if (t.chip) this.hideChip(t.chip)
        continue
      }
      // Behind the user with almost no sideways offset: default to the left.
      const side = local.x >= 0 ? "right" : "left"
      this.sideOf.set(t.source.label, side)
      if (!t.chip) t.chip = this.makeChip(t)
      t.chip.side = side
      this.showChip(t.chip)
      this.placeChip(t, local, horizDeg, vertDeg, stack++, camPos, camRot)
    }

    this.lift += ((this.raised ? 0.85 : -0.1) - this.lift) * Math.min(1, getDeltaTime() * 6)
    this.placeOnWall(wallTarget, camPos)
  }

  /**
   * The chip sits on an oval inside the view, in the source's direction, so it already leans the
   * right way; the arrow points out along that direction.
   */
  private placeChip(t: Target, local: vec3, horizDeg: number, vertDeg: number, n: number, camPos: vec3, camRot: quat): void {
    const c = t.chip!
    const cam = this.cam!
    const halfV = cam.fov / 2
    const halfH = Math.atan(Math.tan(halfV) * cam.aspect)
    // Behind: straight to the side it is on; otherwise its real direction, kept mostly sideways.
    const behind = local.z > 0 || Math.abs(horizDeg) > 80
    let dir = behind ? new vec2(local.x >= 0 ? 1 : -1, 0) : new vec2(local.x, local.y * 0.6)
    if (dir.length < 1e-4) dir = new vec2(-1, 0)
    dir = dir.normalize()
    const rx = Math.tan(halfH) * this.distance * this.edgeFraction * 0.75
    const ry = Math.tan(halfV) * this.distance * 0.35
    const want = new vec2(dir.x * rx, dir.y * ry + Math.tan(halfV) * this.distance * this.lift - n * 4)
    c.at = c.at ? vec2.lerp(c.at, want, Math.min(1, getDeltaTime() * 8)) : want
    const tr = c.root.getTransform()
    tr.setWorldPosition(camPos.add(camRot.multiplyVec3(new vec3(c.at.x, c.at.y, -this.distance))))
    tr.setWorldRotation(camRot)
    // Arrow just outside the chip, toward the source.
    const half = t.info.title ? new vec2(6.25 + 0.9, 1.6 + 0.9) : new vec2(1.3 + 0.8, 1.3 + 0.8)
    const k = Math.min(half.x / Math.max(1e-4, Math.abs(dir.x)), half.y / Math.max(1e-4, Math.abs(dir.y)))
    const a = c.arrow.getTransform()
    a.setLocalPosition(new vec3(dir.x * k, dir.y * k, 0.1))
    a.setLocalRotation(quat.fromEulerAngles(0, 0, Math.atan2(dir.y, dir.x)))
    if (c.prompt) {
      const turn = behind ? "Turn around" : Math.abs(vertDeg) > Math.abs(horizDeg) * 1.4 ? (local.y > 0 ? "Look up" : "Look down") : local.x > 0 ? "Turn right" : "Turn left"
      if (turn !== c.lastTurn) {
        c.lastTurn = turn
        c.prompt.text = t.info.action ? `${turn} ${t.info.action}` : turn
      }
    }
  }

  private placeOnWall(target: Target | null, camPos: vec3): void {
    if (!target || !target.wall) {
      if (this.wallSq.isShowing) this.wallSq.hide()
      return
    }
    if (!this.wallSq.isShowing) this.wallSq.show()
    this.wallSq.setColor(target.color)
    const tr = this.wallObj.getTransform()
    const hit = target.wall.position
    const back = camPos.sub(hit).normalize().uniformScale(6)
    // Same apparent size near or far, and eased along the wall as the user walks.
    const pos = vec3.lerp(tr.getWorldPosition(), hit.add(back), this.wallSq.currentOpacity < 0.05 ? 1 : 0.2)
    tr.setWorldPosition(pos)
    tr.setWorldScale(vec3.one().uniformScale(Math.max(0.25, Math.min(3, camPos.distance(pos) / 150))))
  }
}

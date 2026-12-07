import {findMainCamera} from "./Squiggle"
import {firstSurface} from "./RoomSight"

/**
 * Pins a panel to a place in the room (an alert's source), not to the user's view.
 *
 * The panel sits just in front of and above the source, turned toward the user so it stays
 * readable from wherever they stand, but it never moves with their head. Panels are designed
 * to be read at about `designDistance`; when anchored further away they are scaled up so
 * they keep roughly the same apparent size.
 *
 * If the source is out of reach or behind a wall, the panel waits in the room on the way to
 * it: in the source's direction, in front of whatever is in between, at a comfortable
 * distance. So an alert can be answered from the couch. It moves to the source once the user
 * can see it.
 */
@component
export class AnchoredPanel extends BaseScriptComponent {
  @input
  @hint("Height above the source, cm.")
  lift: number = 26

  @input
  @hint("How far in front of the source (toward the user), cm.")
  towardViewer: number = 30

  @input
  @hint("Distance the panel was designed to be read at, cm.")
  designDistance: number = 55

  @input
  @hint("Largest scale-up for far-away anchors.")
  maxScale: number = 4

  private camT: Transform | null = null
  @input
  @hint("Sources further than this (cm) get their panel on the way to them instead.")
  reach: number = 300

  @input
  @hint("Distance of a panel waiting on the way to its source, cm.")
  wayDistance: number = 130

  private anchored = false
  private source: vec3 | null = null
  private extraLift = 0
  private placedFrom: vec3 | null = null
  private atSource = false
  private nextCheck = 0
  private glideFrom: {pos: vec3; scale: number; t: number} | null = null
  private goal: {pos: vec3; scale: number} = {pos: vec3.zero(), scale: 1}

  onAwake(): void {
    this.createEvent("LateUpdateEvent").bind(() => {
      this.follow()
      this.faceViewer()
    })
  }

  /** Place the panel at `source` (world position), sized for the user's current distance. */
  anchorTo(source: vec3, extraLift = 0): void {
    this.source = source
    this.extraLift = extraLift
    this.glideFrom = null
    this.place()
    const tr = this.getTransform()
    tr.setWorldPosition(this.goal.pos)
    tr.setWorldScale(vec3.one().uniformScale(this.goal.scale))
    this.anchored = true
    this.faceViewer()
  }

  /** True when the panel is at its source rather than waiting on the way to it. */
  get isAtSource(): boolean {
    return this.atSource
  }

  private canReach(camPos: vec3): boolean {
    if (!this.source || camPos.distance(this.source) > this.reach) return false
    return firstSurface(camPos, this.source) === null
  }

  /** Works out where the panel belongs from where the user is now (into `goal`). */
  private place(): void {
    const source = this.source!
    const cam = this.camera()
    let pos = source.add(new vec3(0, this.lift + this.extraLift, 0))
    if (!cam) {
      this.goal = {pos, scale: 1}
      return
    }
    const camPos = cam.getWorldPosition()
    this.placedFrom = camPos
    this.atSource = this.canReach(camPos)
    const toUser = camPos.sub(source)
    toUser.y = 0
    const dist = toUser.length
    if (dist > 0.001) {
      const dir = toUser.normalize()
      if (this.atSource) {
        pos = pos.add(dir.uniformScale(Math.min(this.towardViewer, dist * 0.5)))
      } else {
        // In the source's direction, a little below eye level, in front of any wall.
        const ahead = dir.uniformScale(-1)
        const eye = camPos.add(new vec3(0, -10, 0))
        const wall = firstSurface(eye, eye.add(ahead.uniformScale(this.wayDistance + 40)), 0)
        const d = Math.min(this.wayDistance, Math.max(55, wall ? wall.distance - 30 : this.wayDistance))
        pos = eye.add(ahead.uniformScale(d))
      }
    }
    const scale = Math.max(1, Math.min(this.maxScale, camPos.distance(pos) / this.designDistance))
    this.goal = {pos, scale}
  }

  /** A few times a second: go to the source once it is in sight, or catch up if left behind. */
  private follow(): void {
    if (!this.anchored || !this.source) return
    const cam = this.camera()
    if (!cam) return
    const tr = this.getTransform()
    if (this.glideFrom) {
      const g = this.glideFrom
      g.t = Math.min(1, g.t + getDeltaTime() / 0.9)
      const k = g.t * g.t * (3 - 2 * g.t)
      tr.setWorldPosition(vec3.lerp(g.pos, this.goal.pos, k))
      tr.setWorldScale(vec3.one().uniformScale(g.scale + (this.goal.scale - g.scale) * k))
      if (g.t >= 1) this.glideFrom = null
      return
    }
    if (this.atSource || getTime() < this.nextCheck) return
    this.nextCheck = getTime() + 0.3
    const camPos = cam.getWorldPosition()
    const left = !!this.placedFrom && camPos.distance(this.placedFrom) > 180
    if (!left && !this.canReach(camPos)) return
    const from = {pos: tr.getWorldPosition(), scale: tr.getWorldScale().x, t: 0}
    this.place()
    this.glideFrom = from
  }

  /** World position the panel is anchored at. */
  get anchorPosition(): vec3 {
    return this.getTransform().getWorldPosition()
  }

  private camera(): Transform | null {
    if (!this.camT) {
      const cam = findMainCamera()
      if (cam) this.camT = cam.getTransform()
    }
    return this.camT
  }

  /** Turn (yaw only) to face the user; position stays fixed. */
  private faceViewer(): void {
    if (!this.anchored) return
    const cam = this.camera()
    if (!cam) return
    const tr = this.getTransform()
    const toCam = cam.getWorldPosition().sub(tr.getWorldPosition())
    toCam.y = 0
    if (toCam.length < 0.001) return
    tr.setWorldRotation(quat.lookAt(toCam.normalize(), vec3.up()))
  }
}

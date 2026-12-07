import {findMainCamera} from "./Squiggle"

/**
 * Keeps a panel in front of the user, a little below eye level, facing them.
 * It follows gently (smoothed) so it stays with the user as they turn or walk,
 * without being glued to their face.
 */
@component
export class FollowInFront extends BaseScriptComponent {
  @input
  @hint("Distance in front of the eyes, cm.")
  distance: number = 50

  @input
  @hint("Height relative to the eyes, cm (negative = below eye level).")
  heightOffset: number = -8

  @input
  @hint("Sideways offset, cm (positive = right).")
  sideOffset: number = 0

  @input
  @hint("Higher = snappier. Around 3 feels gentle.")
  smoothing: number = 3

  @input
  @hint("Only follow when the panel drifts more than this many degrees from straight ahead.")
  deadZoneDegrees: number = 12

  private camT: Transform | null = null
  private targetYaw = 0
  private hasPose = false

  onAwake(): void {
    this.createEvent("OnEnableEvent").bind(() => this.snap())
    this.createEvent("LateUpdateEvent").bind(() => this.follow(false))
  }

  /** Jump straight to the target pose (used when the panel appears). */
  snap(): void {
    this.hasPose = false
    this.follow(true)
  }

  private follow(immediate: boolean): void {
    if (!this.camT) {
      const cam = findMainCamera()
      if (!cam) return
      this.camT = cam.getTransform()
    }
    const camPos = this.camT.getWorldPosition()
    const fwd = this.camT.forward.uniformScale(-1) // camera looks down -Z
    fwd.y = 0
    if (fwd.length < 0.001) return
    const camYaw = Math.atan2(fwd.x, fwd.z)

    if (!this.hasPose || immediate) {
      this.targetYaw = camYaw
      this.hasPose = true
    } else {
      let diff = camYaw - this.targetYaw
      while (diff > Math.PI) diff -= 2 * Math.PI
      while (diff < -Math.PI) diff += 2 * Math.PI
      const dead = (this.deadZoneDegrees * Math.PI) / 180
      if (Math.abs(diff) > dead) this.targetYaw += diff - Math.sign(diff) * dead
    }

    const dir = new vec3(Math.sin(this.targetYaw), 0, Math.cos(this.targetYaw))
    const right = new vec3(-dir.z, 0, dir.x)
    const goal = camPos
      .add(dir.uniformScale(this.distance))
      .add(right.uniformScale(this.sideOffset))
      .add(new vec3(0, this.heightOffset, 0))

    const tr = this.getTransform()
    const t = immediate ? 1 : 1 - Math.exp(-this.smoothing * getDeltaTime())
    const pos = vec3.lerp(tr.getWorldPosition(), goal, t)
    tr.setWorldPosition(pos)
    const toCam = camPos.sub(pos)
    if (toCam.length > 0.001) {
      tr.setWorldRotation(quat.lookAt(toCam.normalize(), vec3.up()))
    }
  }
}

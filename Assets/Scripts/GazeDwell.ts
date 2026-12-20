import {RoundedRectangle} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {findMainCamera} from "./Squiggle"
import {Palette, makeSurface, playTap} from "./UiStyle"

/** Seconds of looking at a button before it presses. Long enough that a passing glance never does. */
const DWELL = 1.1
/** Not in the first moment after something appears under the gaze. */
const SETTLE = 0.6

type Target = {obj: SceneObject; w: number; h: number; fn: () => void; shownAt: () => number; bar: RoundedRectangle | null; dwell: number}

/**
 * Hands-free pressing: look at a button and hold your gaze on it; a thin bar fills along its foot and
 * the button presses when it is full. Pinching still works the same. For when the hands are busy
 * (cooking, carrying) or pinching is hard. Only the centre of the view counts (the head's direction),
 * and a button presses once until the gaze leaves it.
 */
export class GazeDwell {
  private static targets: Target[] = []
  private static current: Target | null = null
  private static since = 0
  private static fired = false
  private static paused = false
  /** Demo recordings: only device circles open by looking; the (simulated) hand presses everything else. */
  static circlesOnly = false
  /** Off entirely (the spatial overview: looking around must not open anything). */
  static off = false

  /** `dwell`: seconds of looking before it presses (DWELL unless given). */
  static add(obj: SceneObject, w: number, h: number, fn: () => void, shownAt: () => number = () => -1, dwell = DWELL): void {
    GazeDwell.targets.push({obj, w, h, fn, shownAt, bar: null, dwell})
  }

  /** Off while something else has the user's attention (the doorbell call). */
  static pause(on: boolean): void {
    GazeDwell.paused = on
  }

  /** The button being looked at right now, for tests. */
  static get looking(): string {
    return GazeDwell.current ? GazeDwell.current.obj.name : ""
  }

  static tick(): void {
    const cam = findMainCamera()
    if (!cam) return
    const ct = cam.getTransform()
    const eye = ct.getWorldPosition()
    const fwd = ct.getWorldRotation().multiplyVec3(new vec3(0, 0, -1))
    let hit: Target | null = null
    let best = Infinity
    // Buttons that were destroyed (rebuilt device buttons) drop out.
    if (GazeDwell.targets.some((t) => isNull(t.obj))) {
      GazeDwell.targets = GazeDwell.targets.filter((t) => !isNull(t.obj))
      if (GazeDwell.current && isNull(GazeDwell.current.obj)) GazeDwell.current = null
    }
    if (!GazeDwell.paused && !GazeDwell.off) {
      for (const t of GazeDwell.targets) {
        if (!t.obj.isEnabledInHierarchy) continue
        if (GazeDwell.circlesOnly && !t.obj.name.startsWith("Spot_")) continue
        const inv = t.obj.getTransform().getInvertedWorldTransform()
        const o = inv.multiplyPoint(eye)
        const d = inv.multiplyDirection(fwd)
        if (Math.abs(d.z) < 1e-5) continue
        const s = -o.z / d.z
        if (s <= 0) continue
        const x = o.x + d.x * s
        const y = o.y + d.y * s
        if (Math.abs(x) > t.w / 2 || Math.abs(y) > t.h / 2) continue
        // Nearest wins when buttons overlap in view.
        const dist = t.obj.getTransform().getWorldPosition().distance(eye)
        if (dist < best) {
          best = dist
          hit = t
        }
      }
    }
    const now = getTime()
    if (hit !== GazeDwell.current) {
      if (GazeDwell.current) GazeDwell.show(GazeDwell.current, 0)
      GazeDwell.current = hit
      GazeDwell.since = now
      GazeDwell.fired = false
    }
    if (!hit || GazeDwell.fired) return
    // A button that appeared where the user was already looking waits for the gaze to leave and come
    // back: opening something never presses its own buttons.
    if (GazeDwell.since < hit.shownAt() + SETTLE) return
    const start = GazeDwell.since
    const p = Math.max(0, Math.min(1, (now - start) / hit.dwell))
    GazeDwell.show(hit, p)
    if (p >= 1) {
      GazeDwell.fired = true
      GazeDwell.show(hit, 0)
      playTap()
      print(`[Gaze] pressed ${hit.obj.name}`)
      hit.fn()
    }
  }

  private static show(t: Target, p: number): void {
    if (!t.bar) {
      if (p <= 0) return
      t.bar = makeSurface(t.obj, `${t.obj.name}_Dwell`, {size: new vec2(0.1, 0.32), pos: new vec3(0, -t.h / 2 + 0.45, 0.35), radius: 0.16, fill: Palette.ok})
    }
    const on = p > 0.02
    t.bar.getSceneObject().enabled = on
    if (!on) return
    const w = Math.max(0.32, (t.w - 1.6) * p)
    t.bar.size = new vec2(w, 0.32)
    t.bar.getSceneObject().getTransform().setLocalPosition(new vec3(-(t.w - 1.6) / 2 + w / 2, -t.h / 2 + 0.45, 0.35))
  }
}

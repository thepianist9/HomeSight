import {sendOut} from "./Outbox"
import {findMainCamera} from "./Squiggle"

/**
 * PREVIEW ONLY. Tells the relay each sound the lens plays, so recorded beats can be given the same sound
 * afterwards (the editor's frame grabber captures no audio). `at`: where it plays in the room, for a
 * left/right pan and a quieter far sound; null for sounds in the head (chime, taps, voices).
 */
export function reportSfx(track: AudioTrackAsset | null, at: vec3 | null = null): void {
  if (!track) return
  let pan = 0
  let gain = 1
  const cam = findMainCamera()
  if (at && cam) {
    const t = cam.getTransform()
    const to = at.sub(t.getWorldPosition())
    const d = to.length
    if (d > 1) {
      pan = Math.max(-1, Math.min(1, to.normalize().dot(t.right)))
      gain = Math.max(0.35, Math.min(1, 150 / d))
    }
  }
  sendOut({type: "sfx", name: track.name, pan, gain})
}

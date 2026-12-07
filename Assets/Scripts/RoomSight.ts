import {previewWallHits} from "./PreviewRoom"

/**
 * Sight lines through the real room, using the tracked world mesh. Where no mesh is known yet
 * the line counts as clear.
 */

/** Surfaces this close to the target belong to the target itself (a door in its wall). */
const TARGET_MARGIN = 35

export type SightHit = {position: vec3; normal: vec3; distance: number}

/** The first surface between two points, or null if nothing is in the way. */
export function firstSurface(from: vec3, to: vec3, margin = TARGET_MARGIN): SightHit | null {
  const total = from.distance(to)
  if (total <= margin) return null
  let hits: {position: vec3; normal: vec3}[] = []
  try {
    hits = global.deviceInfoSystem.isEditor() ? previewWallHits(from, to) : WorldRaycast.raycastWorldMesh(from, to)
  } catch (e) {
    return null // no world mesh on this device / preview
  }
  let best: SightHit | null = null
  for (const h of hits) {
    const distance = from.distance(h.position)
    if (distance < 10 || distance > total - margin) continue
    if (!best || distance < best.distance) best = {position: h.position, normal: h.normal, distance}
  }
  return best
}

/** Turns on world mesh tracking on the tracked camera, so walls can hide what is behind them. */
export function enableRoomMesh(camera: SceneObject): boolean {
  try {
    const tracking = camera.getComponent("Component.DeviceTracking")
    tracking.worldOptions.enableWorldMeshesTracking = true
    const ok = tracking.worldTrackingCapabilities.sceneReconstructionSupported
    print(`[RoomSight] room mesh supported: ${ok}`)
    return ok
  } catch (e) {
    print(`[RoomSight] room mesh unavailable: ${e}`)
    return false
  }
}

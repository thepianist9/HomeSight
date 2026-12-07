import {LeafHandInteractor} from "Leaf.lspkg/Interactors/interactor/LeafTwoHandInteractor"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {StoryDirector} from "../Scripts/StoryDirector"
import {findMainCamera} from "../Scripts/Squiggle"

/* Shared helpers for the Home Sound Alerts LEAF scenarios (one per done criterion in devpost/design-brief.md). */

export function director(): StoryDirector {
  const d = StoryDirector.instance
  if (!d) throw new Error("StoryDirector not found in scene")
  return d
}

export async function pinch(name: string): Promise<void> {
  await waitUntil(() => !!findInteractableByName(name, undefined, true), 5000, () => `${name} never became enabled`)
  // Like a person: read the button before pinching it. Buttons ignore presses in their first
  // 0.8 s on screen, so the pinch that opened a panel can't select something by accident.
  await sleep(1000)
  await LeafHandInteractor.get("right").trigger(findInteractableByName(name, undefined, true))
}

/** Pinch and hold `name` for `ms` (push to talk), then let go. */
export async function hold(name: string, ms: number): Promise<void> {
  await waitUntil(() => !!findInteractableByName(name, undefined, true), 5000, () => `${name} never became enabled`)
  await sleep(1000)
  // A drag that barely moves (it needs some motion to report), held for `ms`.
  await LeafHandInteractor.get("right").drag(findInteractableByName(name, undefined, true), new vec3(0.3, 0, 0), ms)
}

export async function waitDoorbell(): Promise<StoryDirector> {
  const d = director()
  await waitUntil(() => d.hasEvent("doorbell_ring"), 11000, () => "doorbell never rang")
  return d
}


/**
 * Which side of the current view a world point is on ("left" | "right"), worked out from the
 * camera's actual pose, so tests hold however the preview head happens to be turned.
 */
export function sideFromHead(point: vec3): string {
  const cam = findMainCamera()
  if (!cam) throw new Error("No camera")
  const t = cam.getTransform()
  const local = t.getWorldRotation().invert().multiplyVec3(point.sub(t.getWorldPosition()))
  return local.x >= 0 ? "right" : "left"
}

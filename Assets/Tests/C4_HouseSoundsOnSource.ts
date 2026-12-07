import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {director, pinch, waitDoorbell} from "./TestHelpers"

/** 4. Knock, door opening and footsteps show as squiggles on their source. */
@component
export class C4_HouseSoundsOnSource extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    const d = await waitDoorbell()
    // Dismiss the doorbell so the house sounds start straight away.
    await pinch("DoorbellCard")
    await pinch("DoorbellCancelButton")
    const checks: [string, () => any][] = [
      ["knock", () => d.doorSource],
      ["door_open", () => d.doorSource],
      ["footsteps", () => d.hallSource],
    ]
    for (const [name, src] of checks) {
      await waitUntil(() => d.hasEvent(name), 12000, () => `${name} never played`)
      const s = src()
      await waitUntil(() => s.objectSquiggle.currentOpacity > 0.5, 1000, () => `${name} squiggle not shown`)
      expect(s.isAudioPlaying, `${name} audio playing`).toBeTruthy()
      // Squiggle sits on the source (within 15 cm).
      const dist = s.objectSquiggle.getSceneObject().getTransform().getWorldPosition().distance(s.worldPosition)
      expect(dist, `${name} squiggle distance from source`).toBeLessThan(15)
      // And goes away after 1 to 2 s (plus fade).
      await waitUntil(() => !s.objectSquiggle.isShowing, 2600, () => `${name} squiggle stayed`)
    }
  }
}

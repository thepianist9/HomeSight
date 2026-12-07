import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {director, pinch, waitDoorbell, sideFromHead} from "./TestHelpers"

/** 1. About 5 s after start: doorbell notification + edge squiggles pointing at the door. */
@component
export class C1_DoorbellAppears extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    const d = director()
    await waitDoorbell()
    const t = d.log.find((e) => e.name === "doorbell_ring").t
    expect(t, `doorbell at ${t.toFixed(2)} s`).toBeWithinRange(6.5, 8.0)
    expect(d.doorbellAlert.isVisible, "doorbell card visible").toBeTruthy()
    expect(d.doorbellAlert.isOpen, "options hidden before pinch").toBeFalsy()
    await sleep(300)
    const edge = d.edgeIndicatorComponent
    // The pointer is on the side the source is on, from wherever the head is facing.
    const side = edge.sideOf.get("Front door")
    if (side !== "inView") {
      expect(side, "Front door side").toBe(sideFromHead(d.doorSource.worldPosition))
      expect(side === "left" ? edge.leftVisible : edge.rightVisible, "edge squiggle visible on that side").toBeTruthy()
    }
  }
}

import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {director, pinch, waitDoorbell, sideFromHead} from "./TestHelpers"

/** 5. Later, "Oven is done" with squiggles toward the kitchen; Cancel closes it. */
@component
export class C5_OvenDone extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    const d = director()
    await waitUntil(() => d.hasEvent("oven_done"), 55000, () => "oven never finished")
    const t = d.log.find((e) => e.name === "oven_done").t
    expect(t, `oven at ${t.toFixed(1)} s`).toBeWithinRange(40, 50)
    expect(d.ovenAlertCard.isVisible, "oven card visible").toBeTruthy()
    await sleep(300)
    const edge = d.edgeIndicatorComponent
    // The pointer is on the side the source is on, from wherever the head is facing.
    const side = edge.sideOf.get("Kitchen oven")
    if (side !== "inView") {
      expect(side, "Kitchen oven side").toBe(sideFromHead(d.ovenSource.worldPosition))
      expect(side === "left" ? edge.leftVisible : edge.rightVisible, "edge squiggle visible on that side").toBeTruthy()
    }
    await pinch("OvenCancelButton")
    await waitUntil(() => !d.ovenAlertCard.isVisible, 3000, () => "oven card did not close")
    expect(edge.hasTarget(d.ovenSource), "kitchen edge target removed").toBeFalsy()
  }
}

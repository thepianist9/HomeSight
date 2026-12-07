import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {director, pinch, waitDoorbell} from "./TestHelpers"

/** 2. Pinch shows View camera feed + Cancel; Cancel closes the alert. */
@component
export class C2_PinchShowsOptions_CancelCloses extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    const d = await waitDoorbell()
    await pinch("DoorbellCard")
    await waitUntil(() => d.doorbellAlert.isOpen, 3000, () => "options did not appear")
    expect(!!findInteractableByName("ViewCameraButton", undefined, true), "View camera feed shown").toBeTruthy()
    expect(!!findInteractableByName("DoorbellCancelButton", undefined, true), "Cancel shown").toBeTruthy()
    await pinch("DoorbellCancelButton")
    await waitUntil(() => !d.doorbellAlert.isVisible, 3000, () => "card did not close")
    expect(d.edgeIndicatorComponent.hasTarget(d.doorSource), "door edge target removed").toBeFalsy()
    await sleep(600)
    expect(d.edgeIndicatorComponent.leftVisible, "edge squiggles faded").toBeFalsy()
  }
}

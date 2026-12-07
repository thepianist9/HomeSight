import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {PreviewHand} from "../Scripts/PreviewHand"
import {director, pinch} from "./TestHelpers"

/** 9. Thermostat dial with the preview's IK hand (a real hand ray): turning round to a degree lands on it. */
@component
export class C9_DialByHand extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    const d = director()
    await waitUntil(() => d.hasEvent("doorbell_ring"), 11000, () => "doorbell never rang")
    const home = d.homePanelComponent
    home.state.fromJson({lights: [{on: true, b: 0.7}, {on: true, b: 0.8}, {on: false, b: 0.5}], color: 0, temp: 20, hum: 45})
    d.command("cancel")
    await waitUntil(() => home.openButtonVisible, 8000, () => "Home button never appeared")
    await pinch("HomeButton")
    await waitUntil(() => home.isOpen, 3000, () => "panel did not open")
    await sleep(1000)
    const hand = d.getSceneObject().createComponent(PreviewHand.getTypeName()) as PreviewHand
    for (const t of [24, 17.5]) {
      const before = hand.done
      void hand.run(`turn:${t}`)
      await waitUntil(() => hand.done > before, 20000, () => `hand never finished turning to ${t}`)
      expect(hand.ok, `hand turned the dial to ${t}`).toBeTruthy()
      expect(Math.abs(home.state.targetTemperature - t) <= 0.5, `dial at ${home.state.targetTemperature}, wanted ${t}`).toBeTruthy()
    }
  }
}

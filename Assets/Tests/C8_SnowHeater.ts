import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {director, pinch} from "./TestHelpers"

/** 8. Snow alert: a small chip and the card at the heater; "Turn on heater" warms the room and gives the Home button back. */
@component
export class C8_SnowHeater extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    const d = director()
    await waitUntil(() => d.hasEvent("doorbell_ring"), 11000, () => "doorbell never rang")
    const home = d.homePanelComponent
    home.state.fromJson({lights: [{on: true, b: 0.7}, {on: true, b: 0.8}, {on: false, b: 0.5}], color: 0, temp: 19, hum: 45})
    d.command("cancel")
    await sleep(1500)
    d.command("snow")
    expect(d.hasEvent("snow_alert"), "snow alert recorded").toBeTruthy()
    expect(d.isSnowActive, "snow alert showing").toBeTruthy()
    expect(home.isOpen, "Home panel stays shut under the alert").toBeFalsy()
    await pinch("SnowHeaterButton")
    expect(d.hasEvent("heater_on"), "heater switched on").toBeTruthy()
    expect(home.state.targetTemperature, "warmed to 22").toBe(22)
    await waitUntil(() => !d.isSnowActive, 2000, () => "snow alert did not close")
    await waitUntil(() => home.openButtonVisible, 8000, () => "Home button did not come back")
  }
}

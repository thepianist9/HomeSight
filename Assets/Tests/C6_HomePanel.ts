import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {LeafHandInteractor} from "Leaf.lspkg/Interactors/interactor/LeafTwoHandInteractor"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {director, pinch} from "./TestHelpers"

/** 6. Home panel: opens from its button, controls lights, colour, temperature and humidity, and gives way to alerts. */
@component
export class C6_HomePanel extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    const d = director()
    await waitUntil(() => d.hasEvent("doorbell_ring"), 11000, () => "doorbell never rang")
    const home = d.homePanelComponent
    expect(!!home, "home panel wired").toBeTruthy()
    const s = home.state
    // Start from known settings: a connected control page may have changed them.
    s.fromJson({lights: [{on: true, b: 0.7}, {on: true, b: 0.8}, {on: false, b: 0.5}], color: 0, temp: 21, hum: 45})
    await waitUntil(() => home.openButtonVisible, 4000, () => "Home button never appeared")
    await pinch("HomeButton")
    await waitUntil(() => home.isOpen, 3000, () => "panel did not open")
    expect(d.edgeIndicatorComponent.raised, "pointers moved off the panel").toBeTruthy()

    const was = s.lights[0].on
    await pinch("HomeLight_Living")
    expect(s.lights[0].on, "living room light switched").toBe(!was)
    home.getSlider(1).currentValue = 0.3
    expect(Math.round(s.lights[1].brightness * 100), "kitchen dimmed by slider").toBe(30)
    await pinch("HomeColor_Cool")
    expect(s.color.id, "light colour").toBe("Cool")
    await pinch("HomeTemperatureUp")
    expect(s.targetTemperature, "temperature up").toBe(21.5)
    // The round thermostat dial answers a pinch-drag. (LEAF's test hand reports planecastPoint offset by the
    // hit position, so only the change is checked here; the IK hand walk checks it lands on the right degree.)
    const dial = home.dialTarget!
    const toward = home.dialPoint(24).sub(dial.getTransform().getWorldPosition())
    await sleep(800)
    await LeafHandInteractor.get("right").drag(findInteractableByName("HomeDial_Touch", undefined, true), toward.uniformScale(0.1), 1000)
    expect(s.targetTemperature !== 21.5, `dial changed the temperature (${s.targetTemperature})`).toBeTruthy()
    expect(s.targetTemperature >= 15 && s.targetTemperature <= 28, "dial stays in range").toBeTruthy()
    await pinch("HomeColor_Christmas")
    expect(s.color.id, "Christmas colour").toBe("Christmas")
    await pinch("HomeHumidityDown")
    expect(s.targetHumidity, "humidity down").toBe(40)
    await pinch("HomeAllLights")
    expect(s.anyOn, "all lights off").toBeFalsy()
    expect(s.lights[1].brightness > 0.2, "brightness remembered while off").toBeTruthy()
    await pinch("HomeClose")
    await waitUntil(() => !home.isOpen, 2000, () => "panel did not close")
    await waitUntil(() => home.openButtonVisible, 3000, () => "Home button did not come back")

    // An alert takes priority over an open panel.
    await pinch("HomeButton")
    await waitUntil(() => home.isOpen, 3000, () => "panel did not reopen")
    await waitUntil(() => d.hasEvent("oven_done"), 60000, () => "oven never finished")
    await sleep(300)
    expect(home.isOpen, "panel gave way to the alert").toBeFalsy()
  }
}

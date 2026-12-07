import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {HubLink} from "../Scripts/HubLink"
import {director, pinch} from "./TestHelpers"

/** 7. Smart devices: add one, place it in the room, control it there and in the panel, remove it; a real one through the hub's messages. */
@component
export class C7_SmartDevices extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    const d = director()
    await waitUntil(() => d.hasEvent("doorbell_ring"), 11000, () => "doorbell never rang")
    const home = d.homePanelComponent
    const s = home.devices
    const before = s.list.length
    d.command("cancel")
    await waitUntil(() => home.openButtonVisible, 8000, () => "Home button never appeared")
    await pinch("HomeButton")
    await waitUntil(() => home.isOpen, 3000, () => "panel did not open")
    await pinch("HomeDevicesOpen")
    await pinch("HomeDeviceAddOpen")
    await pinch("HomeDeviceNew_lamp")
    expect(s.list.length, "lamp added").toBe(before + 1)
    const lamp = s.list[before]
    expect(home.placing, "asks where it is").toBeTruthy()
    await sleep(1000)
    await pinch("DevicePlaceHere")
    expect(!!lamp.at, "placed in the room").toBeTruthy()
    const was = lamp.on
    await pinch(`DeviceSwitch_${lamp.id}`)
    expect(lamp.on, "switched from its control in the room").toBe(!was)
    s.remove(lamp.id)
    expect(s.list.length, "removed").toBe(before)

    // A real device, as the hub reports it.
    HubLink.instance?.pause(true)
    let sent = ""
    const real = s.sendToHub
    const id = "test.lamp"
    s.sendToHub = (to, c) => (sent = `${to} ${c.on}`)
    s.setHub("connected", "Test")
    s.setOffered([{id, kind: "lamp", name: "Test lamp", on: false, level: 0.5, hasLevel: true, available: true}])
    const t = s.addFromHub(id)
    s.toggle(id)
    await sleep(500)
    expect(sent, "command sent to the hub").toBe(`${id} true`)
    s.hubRefused(id)
    expect(t.on, "goes back when the hub refuses").toBeFalsy()
    s.setHub("off")
    s.toggle(id)
    expect(t.on, "not controlled while offline").toBeFalsy()
    s.remove(id)
    s.setOffered([])
    s.sendToHub = real
    HubLink.instance?.pause(false)
  }
}

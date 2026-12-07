import {Slider} from "UIKit.lspkg/Scripts/Components/Slider/Slider"
import {ElementContent, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import type {HomePanel} from "./HomePanel"
import {DEVICE_KINDS, SmartDevice, stateText} from "./SmartDevices"
import {Palette, makeLabel, makeSurface} from "./UiStyle"

const ROWS = 5
const OFFERS = 4

type Row = {obj: SceneObject; label: ElementContent; slider: Slider; sliderObj: SceneObject; second: ElementContent; id: string}

/** The Home panel's Devices pages: the list of added devices, and adding one. */
export class DevicePages {
  readonly sliders: Slider[] = []
  private list: SceneObject
  private add: SceneObject
  private rows: Row[] = []
  private offers: {obj: SceneObject; label: ElementContent; id: string}[] = []
  private empty: SceneObject
  private more: SceneObject
  private moreOffers: SceneObject
  private hubLabel: ElementContent
  private first = 0
  private firstOffer = 0
  private shownAt = 0
  private removing = ""
  private removingAt = -10
  private refreshing = false

  constructor(private home: HomePanel, parent: SceneObject, w: number, h: number, y: number) {
    this.list = this.page(parent, "HomeDevices", "Devices", w, h, y)
    this.add = this.page(parent, "HomeDeviceAdd", "Add a device", w, h, y)
    const low = -h / 2 + 3.4
    for (let i = 0; i < ROWS; i++) this.rows.push(this.row(i, w, h / 2 - 7.7 - i * 4.5))
    this.empty = createChildSceneObjectWithParentLayer("HomeDevices_Empty", this.list)
    makeLabel(this.empty, "HomeDevices_EmptyText", "Nothing here yet. Add a device to control it.", {size: 34, pos: new vec3(0, 1.5, 0.1), width: w - 4, color: Palette.textDim, align: TextAlignment.Center})
    this.button("HomeDevicesBack", this.list, -w / 2 + 5.6, low, 8, "Back", () => home.showPage("cards"))
    this.button("HomeDeviceAddOpen", this.list, 0, low, 12, "Add device", () => home.showPage("add"))
    this.more = this.button("HomeDevicesMore", this.list, w / 2 - 5.6, low, 8, "More", () => {
      this.first = this.first + ROWS < home.devices.list.length ? this.first + ROWS : 0
      this.refresh()
    })

    const top = h / 2 - 6.6
    const col = w / 4
    makeLabel(this.add, "HomeDeviceAdd_SimTitle", "Simulated", {size: 34, pos: new vec3(-col, top, 0.1), width: 13.5, color: Palette.textDim})
    this.hubLabel = makeLabel(this.add, "HomeDeviceAdd_HubTitle", "", {size: 34, pos: new vec3(col, top, 0.1), width: 13.5, color: Palette.textDim})
    DEVICE_KINDS.forEach((k, i) => this.button(`HomeDeviceNew_${k.kind}`, this.add, -col, top - 3.4 - i * 4.7, 13.5, k.name, () => this.added(home.devices.addSimulated(k.kind))))
    for (let i = 0; i < OFFERS; i++) {
      const id = `HomeDeviceOffer_${i}`
      const o = {obj: null as any as SceneObject, label: null as any as ElementContent, id: ""}
      o.obj = this.button(id, this.add, col, top - 3.4 - i * 4.7, 13.5, "Device", () => {
        const d = home.devices.addFromHub(o.id)
        if (d) this.added(d)
      })
      o.label = home.labelOf(id)
      this.offers.push(o)
    }
    this.button("HomeDeviceAddBack", this.add, -w / 2 + 5.6, low, 8, "Back", () => home.showPage("devices"))
    this.moreOffers = this.button("HomeDeviceAddMore", this.add, w / 2 - 5.6, low, 8, "More", () => {
      this.firstOffer = this.firstOffer + OFFERS < home.devices.found.length ? this.firstOffer + OFFERS : 0
      this.refresh()
    })
    this.show("")
  }

  /** "devices", "add", or neither. */
  show(page: string): void {
    this.list.enabled = page === "devices"
    this.add.enabled = page === "add"
    this.shownAt = getTime()
    this.removing = ""
    if (page === "add") this.firstOffer = 0
    this.refresh()
  }

  /** Sliders can't fade, so they go at once. */
  hideSliders(): void {
    this.rows.forEach((r) => (r.sliderObj.enabled = false))
  }

  tick(): void {
    if (this.removing && getTime() - this.removingAt > 5) {
      this.removing = ""
      this.refresh()
    }
  }

  refresh(): void {
    if (!this.list.enabled && !this.add.enabled) return
    const s = this.home.devices
    if (this.first >= s.list.length) this.first = 0
    this.refreshing = true
    this.rows.forEach((r, i) => {
      const d = s.list[this.first + i]
      r.obj.enabled = !!d
      r.id = d ? d.id : ""
      if (!d) return
      r.label.text = `${d.name}  ${stateText(d)}`
      r.second.text = this.removing === d.id ? "Remove" : "Place"
      r.sliderObj.enabled = d.hasLevel && d.online
      const v = d.on ? d.level : 0
      if (d.hasLevel && !r.slider.isDragging && Math.abs(r.slider.currentValue - v) > 0.005) r.slider.updateCurrentValue(v, false)
    })
    this.refreshing = false
    this.empty.enabled = s.list.length === 0
    this.more.enabled = s.list.length > ROWS

    const found = s.found
    if (this.firstOffer >= found.length) this.firstOffer = 0
    this.offers.forEach((o, i) => {
      const d = found[this.firstOffer + i]
      const on = !!d && s.hubStatus === "connected"
      o.obj.enabled = on
      o.id = on ? d.id : ""
      if (on) o.label.text = d.name
    })
    this.moreOffers.enabled = s.hubStatus === "connected" && found.length > OFFERS
    this.hubLabel.text = s.hubStatus !== "connected" ? (s.hubStatus === "problem" ? "Hub can't be reached" : s.hubStatus === "connecting" ? "Connecting to your home" : "No hub connected") : found.length ? s.hubName || "Your home" : "All devices added"
  }

  private added(d: SmartDevice): void {
    print(`[Devices] added ${d.name} (${d.hub ? "hub" : "simulated"})`)
    this.home.placeDevice(d)
  }

  private page(parent: SceneObject, name: string, title: string, w: number, h: number, y: number): SceneObject {
    const o = createChildSceneObjectWithParentLayer(`${name}Page`, parent)
    o.getTransform().setLocalPosition(new vec3(0, y, 0))
    makeSurface(o, `${name}_Back`, {size: new vec2(w, h), pos: new vec3(0, 0, -0.2), radius: 2.4, fill: Palette.surface, border: Palette.edge, borderSize: 0.08})
    makeLabel(o, `${name}_Title`, title, {size: 46, pos: new vec3(-w / 2 + 12, h / 2 - 3, 0.1), width: 20, height: 2.2})
    return o
  }

  private button(id: string, parent: SceneObject, x: number, y: number, w: number, label: string, fn: () => void): SceneObject {
    return this.home.press(id, new vec3(x, y, 0.2), w, 3.7, label, undefined, fn, parent, 38, () => this.shownAt).getSceneObject()
  }

  /** Name (pinch to switch), level, place in the room, remove. */
  private row(i: number, w: number, y: number): Row {
    const obj = createChildSceneObjectWithParentLayer(`HomeDeviceRow_${i}`, this.list)
    obj.getTransform().setLocalPosition(new vec3(0, y, 0))
    const at = () => this.shownAt
    const r: Row = {obj, id: "", label: null as any, slider: null as any, sliderObj: null as any, second: null as any}
    const left = -w / 2 + 1
    const right = w / 2 - 1
    const name = `HomeDeviceSwitch_${i}`
    this.home.press(name, new vec3(left + 5.6, 0, 0.2), 11.2, 3.4, "Device", undefined, () => this.home.devices.toggle(r.id), obj, 33, at)
    r.label = this.home.labelOf(name)
    r.sliderObj = createChildSceneObjectWithParentLayer(`HomeDeviceLevel_${i}`, obj)
    r.sliderObj.getTransform().setLocalPosition(new vec3(left + 16.4, 0, 0.2))
    r.slider = r.sliderObj.createComponent(Slider.getTypeName()) as Slider
    r.slider.size = new vec3(8.2, 2.3, 1)
    ;(r.slider as any).snapToTriggerPosition = true
    r.slider.initialize()
    r.slider.onValueChange.add((v) => {
      if (!this.refreshing) this.home.devices.setLevel(r.id, v)
    })
    this.sliders.push(r.slider)
    const second = `HomeDevicePlace_${i}`
    this.home.press(second, new vec3(right - 7.6, 0, 0.2), 6.4, 3.4, "Remove", undefined, () => {
      const d = this.home.devices.byId(r.id)
      if (!d) return
      if (this.removing === d.id) {
        this.removing = ""
        this.home.devices.remove(d.id)
        print(`[Devices] removed ${d.name}`)
      } else this.home.placeDevice(d)
    }, obj, 32, at)
    r.second = this.home.labelOf(second)
    // Removing takes a second pinch, on the button next to it.
    this.home.press(`HomeDeviceRemove_${i}`, new vec3(right - 1.5, 0, 0.2), 3, 3.4, "×", undefined, () => {
      this.removing = this.removing === r.id ? "" : r.id
      this.removingAt = getTime()
      this.refresh()
    }, obj, 46, at)
    return r
  }
}

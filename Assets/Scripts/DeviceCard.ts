import {ElementContent, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import type {HomePanel} from "./HomePanel"
import {LIGHT_COLORS} from "./HomeState"
import {sendOut} from "./Outbox"
import {Palette, makeIconBadge, makeLabel, makeSurface} from "./UiStyle"

/** A device in the home, by the id the relay and the agent use too. */
export type DeviceKey = "light:0" | "light:1" | "light:2" | "light:3" | "heater" | "oven" | "fridge" | "stove" | "music" | "computer" | "ac"
export const DEVICE_KEYS: DeviceKey[] = ["light:0", "light:1", "light:2", "light:3", "heater", "oven", "fridge", "stove", "music", "computer", "ac"]
/** Devices placed by a point in the home layout (HomeSim/home*.json "devices"), not by a stand-in in the scene. */
export const POINT_KEYS: DeviceKey[] = ["stove", "music", "computer", "ac"]

export const CARD_W = 22
export const CARD_H = 17

/** The name a person would use. */
export function deviceName(home: HomePanel, key: DeviceKey): string {
  if (key === "heater") return "Heating"
  if (key === "oven") return "Oven"
  if (key === "fridge") return "Fridge"
  if (key === "stove") return "Stove top"
  if (key === "music") return "Audio"
  if (key === "computer") return "Computer"
  if (key === "ac") return "Air con"
  return home.state.lights[+key.slice(6)].name
}

/** The one value worth a glance: brightness, the room's temperature, the oven's. "" when off. */
export function glanceText(home: HomePanel, key: DeviceKey): string {
  const s = home.state
  if (key === "heater") return s.heatingOn ? `${Math.round(s.temperature)}°` : "Off"
  if (key === "oven") return s.oven.on ? `${Math.round(s.oven.temp)}°` : "Off"
  if (key === "fridge") return s.fridge.door ? "Open" : `${Math.round(s.fridge.temp)}°`
  if (key === "stove") return s.stove.on ? `${s.stove.level}` : "Off"
  if (key === "music") return s.music.on ? `${s.music.volume}%` : "Off"
  if (key === "computer") return s.computer.on ? "On" : "Sleep"
  if (key === "ac") return s.aircon.on ? `${s.aircon.target}°` : "Off"
  const l = s.lights[+key.slice(6)]
  return l.on ? `${Math.round(l.brightness * 100)}%` : "Off"
}

/** Whether it is doing something (its icon is brighter then). */
export function isActive(home: HomePanel, key: DeviceKey): boolean {
  const s = home.state
  if (key === "heater") return s.heating
  if (key === "oven") return s.oven.on
  if (key === "fridge") return s.fridge.door || s.fridge.quick
  if (key === "stove") return s.stove.on
  if (key === "music") return s.music.on
  if (key === "computer") return s.computer.on
  if (key === "ac") return s.aircon.on
  return s.lights[+key.slice(6)].on
}

/**
 * All of one device's controls, on one card: on/off, its level (brightness, temperature), and its
 * second setting (light colour, the oven timer). A line at the foot says it can be pressed by looking
 * or by voice, and "Automate" turns what it is set to now into a routine (the relay proposes one).
 * Used at the device in the room (opened from its small icon) and as a page of the master panel.
 */
export class DeviceCard {
  readonly root: SceneObject
  private status: ElementContent
  private power: ElementContent
  private value: ElementContent
  private second: ElementContent | null = null
  private hint: ElementContent
  private last = ""
  shownAt = 0
  /** Set when a voice session is listening for this card. */
  listening = false

  constructor(
    private home: HomePanel,
    readonly key: DeviceKey,
    parent: SceneObject,
    icon: Texture | null,
    accent: vec4,
    opts: {onClose?: () => void; automate?: boolean} = {},
  ) {
    const W = CARD_W
    const H = CARD_H
    const id = key.replace(":", "")
    const o = (this.root = createChildSceneObjectWithParentLayer(`Device_${id}`, parent))
    makeSurface(o, `Device_${id}_Back`, {size: new vec2(W, H), pos: new vec3(0, 0, -0.2), radius: 2.2, fill: Palette.surface, border: Palette.edge, borderSize: 0.08})
    const top = H / 2 - 2.3
    makeIconBadge(o, `Device_${id}_Badge`, icon, accent, 2.6, new vec3(-W / 2 + 2.3, top, 0.1))
    makeLabel(o, `Device_${id}_Title`, deviceName(home, key), {size: 38, pos: new vec3(-W / 2 + 8.4, top, 0.1), width: 8.6, height: 2})
    this.status = makeLabel(o, `Device_${id}_Status`, "", {size: 30, pos: new vec3(W / 2 - 8.1, top, 0.1), width: 7.4, color: accent, align: TextAlignment.Right})
    const at = () => this.shownAt
    if (opts.onClose) home.press(`${id}_Close`, new vec3(W / 2 - 2.3, top, 0.2), 3.2, 3.2, "×", undefined, opts.onClose, o, 46, at)

    const s = home.state
    const rowA = 1.6
    const rowB = -2.8
    const minus = -0.4
    const val = 3.9
    const plus = W / 2 - 2.7
    const step = (n: number) => {
      if (key === "heater") s.stepTemperature(n)
      else if (key === "oven") s.stepOvenTemperature(n)
      else if (key === "fridge") s.stepFridgeTemperature(n)
      else if (key === "stove") s.stepStove(n)
      else if (key === "music") s.stepVolume(n)
      else if (key === "ac") s.stepAircon(n)
      else if (key === "computer") return
      else {
        const i = +key.slice(6)
        const l = s.lights[i]
        s.setBrightness(i, Math.max(0.1, Math.min(1, (l.on ? l.brightness : 0) + 0.1 * n)))
      }
    }
    const toggle = () => {
      if (key === "heater") s.setHeating(!s.heatingOn)
      else if (key === "oven") s.setOven(!s.oven.on)
      else if (key === "fridge") s.setFridgeQuick(!s.fridge.quick)
      else if (key === "stove") s.setStove(!s.stove.on)
      else if (key === "music") s.setMusic(!s.music.on)
      else if (key === "computer") s.setComputer(!s.computer.on)
      else if (key === "ac") s.setAircon(!s.aircon.on)
      else s.toggleLight(+key.slice(6))
    }
    home.press(`${id}_Power`, new vec3(-W / 2 + 4.3, rowA, 0.2), 7, 3.6, "Turn on", undefined, toggle, o, 32, at)
    this.power = home.labelOf(`${id}_Power`)
    // The computer has nothing to turn up or down: its row is just on or asleep.
    if (key !== "computer") home.press(`${id}_Down`, new vec3(minus, rowA, 0.2), 3.6, 3.6, "−", undefined, () => step(-1), o, 46, at)
    this.value = makeLabel(o, `Device_${id}_Value`, "", {size: 40, pos: new vec3(val, rowA, 0.1), width: 4.8, align: TextAlignment.Center})
    if (key !== "computer") home.press(`${id}_Up`, new vec3(plus, rowA, 0.2), 3.6, 3.6, "+", undefined, () => step(1), o, 46, at)

    if (key === "oven") {
      makeLabel(o, `Device_${id}_TimerTitle`, "Timer", {size: 32, pos: new vec3(-W / 2 + 4.3, rowB, 0.1), width: 7, color: Palette.textDim, align: TextAlignment.Center})
      home.press(`${id}_TimerDown`, new vec3(minus, rowB, 0.2), 3.6, 3.6, "−", undefined, () => s.stepOvenTimer(-1), o, 46, at)
      this.second = makeLabel(o, `Device_${id}_Timer`, "", {size: 34, pos: new vec3(val, rowB, 0.1), width: 4.8, align: TextAlignment.Center})
      home.press(`${id}_TimerUp`, new vec3(plus, rowB, 0.2), 3.6, 3.6, "+", undefined, () => s.stepOvenTimer(1), o, 46, at)
    } else if (key === "fridge") {
      makeLabel(o, `Device_${id}_InsideTitle`, "Inside", {size: 32, pos: new vec3(-W / 2 + 4.3, rowB, 0.1), width: 7, color: Palette.textDim, align: TextAlignment.Center})
      this.second = makeLabel(o, `Device_${id}_Inside`, "", {size: 34, pos: new vec3(val - 2, rowB, 0.1), width: 12, align: TextAlignment.Center})
    } else if (key === "stove" || key === "music" || key === "computer" || key === "ac") {
      const title = key === "stove" ? "Surface" : key === "music" ? "Playing" : key === "computer" ? "Screen" : "Room"
      makeLabel(o, `Device_${id}_SecondTitle`, title, {size: 32, pos: new vec3(-W / 2 + 4.3, rowB, 0.1), width: 7, color: Palette.textDim, align: TextAlignment.Center})
      this.second = makeLabel(o, `Device_${id}_Second`, "", {size: 34, pos: new vec3(val - 2, rowB, 0.1), width: 12, align: TextAlignment.Center})
    } else if (key === "heater") {
      makeLabel(o, `Device_${id}_RoomTitle`, "Room", {size: 32, pos: new vec3(-W / 2 + 4.3, rowB, 0.1), width: 7, color: Palette.textDim, align: TextAlignment.Center})
      this.second = makeLabel(o, `Device_${id}_Room`, "", {size: 34, pos: new vec3(val - 2, rowB, 0.1), width: 12, align: TextAlignment.Center})
    } else {
      makeLabel(o, `Device_${id}_ColorTitle`, "Colour", {size: 32, pos: new vec3(-W / 2 + 4.3, rowB, 0.1), width: 7, color: Palette.textDim, align: TextAlignment.Center})
      home.press(`${id}_Color`, new vec3(val - 0.6, rowB, 0.2), 11.4, 3.6, "Warm", undefined, () => s.setColor((s.colorIndex + 1) % LIGHT_COLORS.length), o, 34, at)
      this.second = home.labelOf(`${id}_Color`)
    }

    // The foot: how else to press, and turning this moment into a routine.
    const foot = -H / 2 + 2.3
    const auto = opts.automate !== false
    this.hint = makeLabel(o, `Device_${id}_Hint`, "", {size: 24, pos: new vec3(auto ? -3.4 : 0, foot, 0.1), width: auto ? 14 : W - 3, color: Palette.textFaint, align: auto ? TextAlignment.Left : TextAlignment.Center})
    if (auto) home.press(`${id}_Automate`, new vec3(W / 2 - 4.6, foot, 0.2), 7.6, 3, "Automate", undefined, () => this.automate(), o, 30, at)
    this.refresh()
  }

  private automate(): void {
    const ok = sendOut({type: "automate", device: this.key, name: deviceName(this.home, this.key)})
    print(`[Device] automate ${this.key}${ok ? "" : " (no home connection)"}`)
    if (!ok) this.hint.text = "Routines need the home hub"
  }

  refresh(): void {
    const s = this.home.state
    const key = this.key
    let status = ""
    let power = ""
    let value = ""
    let second = ""
    if (key === "heater") {
      status = !s.heatingOn ? "Off" : s.heating ? "Heating" : "Steady"
      power = s.heatingOn ? "Turn off" : "Turn on"
      value = `${s.targetTemperature}°`
      second = `${s.temperature.toFixed(1)}° now`
    } else if (key === "fridge") {
      const f = s.fridge
      const t = f.temp.toFixed(1)
      status = f.door ? `Door open ${f.openFor}s` : f.quick ? "Quick cool" : f.temp > f.target + 0.5 ? "Cooling" : "Closed"
      power = f.quick ? "Stop quick" : "Quick cool"
      value = `${f.target}°`
      second = `${t}° now`
    } else if (key === "oven") {
      const o = s.oven
      const t = Math.round(o.temp)
      const left = Math.ceil(o.left)
      status = !o.on ? (t > 40 ? `Off · ${t}°` : "Off") : o.preheated ? `${t}° · Ready` : `${t}° · Heating`
      power = o.on ? "Turn off" : "Turn on"
      value = `${o.target}°`
      const two = (n: number) => (n < 10 ? "0" : "") + n
      second = left > 0 ? `${Math.floor(left / 60)}:${two(left % 60)}` : "None"
    } else if (key === "stove") {
      status = s.stove.on ? "On" : "Off"
      power = s.stove.on ? "Turn off" : "Turn on"
      value = `${s.stove.level}`
      second = s.stove.on ? "Hot" : "Cool"
    } else if (key === "music") {
      status = s.music.on ? "Playing" : "Off"
      power = s.music.on ? "Stop" : "Play"
      value = `${s.music.volume}%`
      second = s.music.on ? "Turntable" : "–"
    } else if (key === "computer") {
      status = s.computer.on ? "On" : "Asleep"
      power = s.computer.on ? "Sleep" : "Wake"
      value = s.computer.on ? "On" : "Off"
      second = s.computer.on ? "Awake" : "Asleep"
    } else if (key === "ac") {
      status = s.aircon.on ? (s.temperature > s.aircon.target + 0.2 ? "Cooling" : "Steady") : "Off"
      power = s.aircon.on ? "Turn off" : "Turn on"
      value = `${s.aircon.target}°`
      second = `${s.temperature.toFixed(1)}° now`
    } else {
      const l = s.lights[+key.slice(6)]
      status = l.on ? "On" : "Off"
      power = l.on ? "Turn off" : "Turn on"
      value = l.on ? `${Math.round(l.brightness * 100)}%` : "–"
      second = s.color.name
    }
    const hint = this.listening ? "Listening… say what to change" : "Look at a button to press it"
    const k = [status, power, value, second, hint].join("|")
    if (k === this.last) return
    this.last = k
    this.status.text = status
    this.power.text = power
    this.value.text = value
    if (this.second) this.second.text = second
    this.hint.text = hint
  }
}

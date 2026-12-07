/**
 * Smart devices the user has added. A device is either simulated (kept here) or real: real ones live in
 * a hub, reached through HubLink. Both are used the same way. A real device only changes here for good
 * when the hub says so, and is shown as offline while the hub can't be reached.
 */
export type DeviceKind = "lamp" | "plug" | "fan" | "blinds"
export const DEVICE_KINDS: {kind: DeviceKind; name: string; hasLevel: boolean}[] = [
  {kind: "lamp", name: "Lamp", hasLevel: true},
  {kind: "plug", name: "Plug", hasLevel: false},
  {kind: "fan", name: "Fan", hasLevel: true},
  {kind: "blinds", name: "Blinds", hasLevel: true},
]
/** What a hub reports about one of its devices. */
export type HubDevice = {id: string; kind: DeviceKind; name: string; on: boolean; level: number; hasLevel: boolean; available: boolean}
export type SmartDevice = {
  id: string
  hub: boolean
  kind: DeviceKind
  name: string
  on: boolean
  level: number
  hasLevel: boolean
  online: boolean
  /** Where it is in the room (world cm). Not kept between sessions: the room's origin changes. */
  at: vec3 | null
}
export type HubStatus = "off" | "connecting" | "connected" | "problem"

const KEY = "smartDevices.v1"
/** After a change here, older readings from the hub are held back this long, so a control doesn't jump. */
const SETTLE = 1.2
const SEND_EVERY = 0.2

export class SmartDevices {
  readonly list: SmartDevice[] = []
  /** Everything the hub offers, added or not. */
  readonly offered: HubDevice[] = []
  hubStatus: HubStatus = "off"
  hubName = ""
  onChange: (() => void)[] = []
  /** Set by HubLink. */
  sendToHub: ((id: string, change: {on?: boolean; level?: number}) => void) | null = null

  private nextId = 1
  private changedAt = new Map<string, number>()
  private held = new Map<string, HubDevice>()
  private outgoing = new Map<string, {change: {on?: boolean; level?: number}; at: number}>()

  constructor() {
    this.load()
  }

  byId(id: string): SmartDevice | undefined {
    return this.list.find((d) => d.id === id)
  }

  /** Real devices from the hub that have not been added yet. */
  get found(): HubDevice[] {
    return this.offered.filter((o) => !this.byId(o.id))
  }

  addSimulated(kind: DeviceKind): SmartDevice {
    const k = DEVICE_KINDS.find((x) => x.kind === kind)!
    const taken = new Set(this.list.map((d) => d.name))
    let name = k.name
    for (let n = 2; taken.has(name); n++) name = `${k.name} ${n}`
    while (this.byId(`sim-${this.nextId}`)) this.nextId++
    const d: SmartDevice = {id: `sim-${this.nextId}`, hub: false, kind, name, on: true, level: 0.7, hasLevel: k.hasLevel, online: true, at: null}
    this.list.push(d)
    this.changed()
    return d
  }

  addFromHub(id: string): SmartDevice | null {
    const o = this.offered.find((x) => x.id === id)
    if (!o || this.byId(id)) return null
    const d: SmartDevice = {...o, hub: true, online: o.available, at: null}
    this.list.push(d)
    this.changed()
    return d
  }

  /** Takes it out of the lens. A real device itself is not touched. */
  remove(id: string): void {
    const i = this.list.findIndex((d) => d.id === id)
    if (i < 0) return
    this.list.splice(i, 1)
    this.changedAt.delete(id)
    this.held.delete(id)
    this.outgoing.delete(id)
    this.changed()
  }

  place(id: string, at: vec3 | null): void {
    const d = this.byId(id)
    if (!d) return
    d.at = at
    this.changed()
  }

  toggle(id: string): void {
    const d = this.byId(id)
    if (!d || !d.online) return
    d.on = !d.on
    if (d.on && d.hasLevel && d.level < 0.02) d.level = 1
    this.command(d, {on: d.on})
  }

  /** All the way down turns it off (blinds: closes them). */
  setLevel(id: string, v: number): void {
    const d = this.byId(id)
    if (!d || !d.online || !d.hasLevel) return
    d.on = v > 0.02
    if (d.on) d.level = Math.min(1, v)
    this.command(d, d.on ? {on: true, level: d.level} : {on: false})
  }

  // ---- The hub's side (HubLink) --------------------------------------------------------------

  setHub(status: HubStatus, name = this.hubName): void {
    this.hubStatus = status
    this.hubName = name
    if (status !== "connected") {
      this.outgoing.clear()
      this.held.clear()
      for (const d of this.list) if (d.hub) d.online = false
    }
    this.changed(false)
  }

  setOffered(all: HubDevice[]): void {
    this.offered.splice(0, this.offered.length, ...all)
    for (const d of this.list) {
      if (!d.hub) continue
      const o = all.find((x) => x.id === d.id)
      if (o) this.take(d, o)
      else d.online = false
    }
    this.changed()
  }

  hubSays(o: HubDevice): void {
    const i = this.offered.findIndex((x) => x.id === o.id)
    if (i >= 0) this.offered[i] = o
    else this.offered.push(o)
    const d = this.byId(o.id)
    if (d && d.hub) {
      if (getTime() - (this.changedAt.get(d.id) ?? -100) < SETTLE) this.held.set(d.id, o)
      else this.take(d, o)
    }
    this.changed()
  }

  /** The hub could not do it: go back to what it last said. */
  hubRefused(id: string): void {
    const d = this.byId(id)
    const o = this.held.get(id) ?? this.offered.find((x) => x.id === id)
    this.held.delete(id)
    this.changedAt.delete(id)
    if (d && o) this.take(d, o)
    this.changed()
  }

  /** Call every frame. */
  tick(): void {
    const now = getTime()
    for (const [id, o] of Array.from(this.outgoing)) {
      if (now < o.at) continue
      this.outgoing.delete(id)
      if (this.sendToHub) this.sendToHub(id, o.change)
    }
    for (const [id, o] of Array.from(this.held)) {
      if (now - (this.changedAt.get(id) ?? -100) < SETTLE) continue
      this.held.delete(id)
      const d = this.byId(id)
      if (d) this.take(d, o)
      this.changed()
    }
  }

  private take(d: SmartDevice, o: HubDevice): void {
    d.name = o.name
    d.kind = o.kind
    d.hasLevel = o.hasLevel
    d.online = o.available
    d.on = o.on
    if (o.on || o.level > 0.02) d.level = o.level
  }

  private command(d: SmartDevice, change: {on?: boolean; level?: number}): void {
    if (d.hub) {
      this.changedAt.set(d.id, getTime())
      // Dragging a slider changes often; the hub gets the newest value a few times a second.
      const waiting = this.outgoing.get(d.id)
      this.outgoing.set(d.id, {change, at: waiting ? waiting.at : getTime() + SEND_EVERY})
    }
    this.changed()
  }

  private changed(save = true): void {
    if (save) this.save()
    this.onChange.forEach((f) => f())
  }

  // ---- Kept between sessions -----------------------------------------------------------------

  private saved = ""
  private save(): void {
    const txt = JSON.stringify(this.list.map((d) => ({id: d.id, hub: d.hub, kind: d.kind, name: d.name, on: d.on, level: Math.round(d.level * 100) / 100, hasLevel: d.hasLevel})))
    if (txt === this.saved) return
    this.saved = txt
    try {
      global.persistentStorageSystem.store.putString(KEY, txt)
    } catch (e) {
      print(`[Devices] not saved: ${e}`)
    }
  }

  private load(): void {
    try {
      const txt = global.persistentStorageSystem.store.getString(KEY)
      if (!txt) return
      for (const d of JSON.parse(txt)) {
        if (!DEVICE_KINDS.some((k) => k.kind === d.kind) || typeof d.id !== "string" || this.byId(d.id)) continue
        const level = typeof d.level === "number" ? Math.max(0, Math.min(1, d.level)) : 0.7
        this.list.push({id: d.id, hub: !!d.hub, kind: d.kind, name: String(d.name), on: !!d.on, level, hasLevel: !!d.hasLevel, online: !d.hub, at: null})
      }
    } catch (e) {
      print(`[Devices] could not load: ${e}`)
    }
  }
}

/** Short words for what a device is doing. */
export function stateText(d: SmartDevice): string {
  if (!d.online) return "offline"
  if (d.kind === "blinds") return d.on ? "open" : "closed"
  return d.on ? "on" : "off"
}

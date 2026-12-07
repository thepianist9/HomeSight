/**
 * STAND-IN for a smart-home hub. Holds the state of the lights, temperature and humidity; no
 * real device is controlled. To go live, send the changes from `changed()` to the hub and
 * write its readings into `temperature` / `humidity`.
 */

export type RoomLight = {id: string; name: string; short: string; on: boolean; brightness: number}
export type LightColor = {id: string; name: string; color: vec4}

export const LIGHT_COLORS: LightColor[] = [
  {id: "Warm", name: "Warm", color: new vec4(1.0, 0.8, 0.52, 1)},
  {id: "White", name: "White", color: new vec4(1.0, 0.98, 0.94, 1)},
  {id: "Cool", name: "Cool", color: new vec4(0.5, 0.7, 1.0, 1)},
  {id: "Sunset", name: "Sunset", color: new vec4(1.0, 0.45, 0.58, 1)},
  {id: "Christmas", name: "Christmas", color: new vec4(1.0, 0.36, 0.3, 1)},
]

/** The oven: on or off, what it is set to and its reading (°C), and its timer (seconds left, 0 = none). */
export type Oven = {on: boolean; target: number; temp: number; left: number; preheated: boolean}
export const OVEN_MIN = 50
export const OVEN_MAX = 250
/**
 * The kitchen fridge (an under-counter one): what it keeps the inside at and its reading (°C), its door
 * (opened and closed by hand: the phone or the Home page stand in for the door sensor), how long the
 * door has been open (seconds), and Quick cool (chills it down for new shopping, then switches off).
 */
export type Fridge = {target: number; temp: number; door: boolean; openFor: number; quick: boolean; quickLeft: number}
export const FRIDGE_MIN = 1
export const FRIDGE_MAX = 8
/** The door alarm sounds after it has been open this long, seconds. */
export const FRIDGE_DOOR_ALARM = 30
/** Above this the food is getting too warm, °C. */
export const FRIDGE_WARM = 8
/** Quick cool runs this long, seconds (a real one runs for hours). */
const QUICK_COOL = 600
/** The stove top: on or off and its heat level (1-9). */
export type Stove = {on: boolean; level: number}
/** The audio system (the hi-fi in the living room): playing or not and its volume (0-100). */
export type Music = {on: boolean; volume: number}
/** The study computer: awake or asleep. */
export type Computer = {on: boolean}
/** The air conditioning: on or off and what it cools to (°C). */
export type Aircon = {on: boolean; target: number}
export const AC_MIN = 16
export const AC_MAX = 30
/** A room with the heating off cools toward this. */
const UNHEATED = 16

export class HomeState {
  readonly lights: RoomLight[] = [
    {id: "Living", name: "Living room", short: "Living", on: true, brightness: 0.7},
    {id: "Kitchen", name: "Kitchen", short: "Kitchen", on: true, brightness: 0.8},
    {id: "Hall", name: "Hallway", short: "Hall", on: false, brightness: 0.5},
    {id: "Bedroom", name: "Bedroom", short: "Bed", on: false, brightness: 0.6},
  ]
  colorIndex = 0

  /** Readings, and what they are set to. Readings move slowly toward the setting. */
  temperature = 18
  targetTemperature = 18
  humidity = 48
  targetHumidity = 45
  /** The heating can be switched off; the setting is kept. */
  heatingOn = true
  readonly oven: Oven = {on: false, target: 180, temp: 20, left: 0, preheated: false}
  /** The oven alert showing in the room, if any (for the Home app). */
  ovenAlert: "" | "preheated" | "done" = ""
  /** The oven reached its temperature, or its timer ran out (and it switched itself off). */
  onOven: ((what: "preheated" | "done") => void)[] = []
  readonly fridge: Fridge = {target: 4, temp: 4, door: false, openFor: 0, quick: false, quickLeft: 0}
  /** The fridge alert showing in the room, if any (for the Home app). */
  fridgeAlert: "" | "open" | "warm" = ""
  /** The door was left open, it got too warm, or the door was closed again. */
  onFridge: ((what: "open" | "warm" | "closed") => void)[] = []
  private fridgeWarned = false

  readonly stove: Stove = {on: false, level: 5}
  readonly music: Music = {on: false, volume: 40}
  readonly computer: Computer = {on: true}
  readonly aircon: Aircon = {on: false, target: 22}

  /** Recent humidity readings, oldest first. */
  readonly humidityHistory: number[] = [46, 47, 47, 49, 51, 54, 55, 53, 52, 50, 50, 49, 48, 49, 48, 48]

  onChange: (() => void)[] = []
  /** Fires only when a setting changes, not when a reading drifts. */
  onSetting: (() => void)[] = []

  get color(): LightColor {
    return LIGHT_COLORS[this.colorIndex]
  }
  get anyOn(): boolean {
    return this.lights.some((l) => l.on)
  }

  toggleLight(i: number): void {
    this.lights[i].on = !this.lights[i].on
    this.changed()
  }
  /** Moving the slider up turns the light on; all the way down turns it off. */
  setBrightness(i: number, v: number): void {
    const l = this.lights[i]
    l.on = v > 0.02
    if (l.on) l.brightness = Math.min(1, v)
    this.changed()
  }
  setAll(on: boolean): void {
    this.lights.forEach((l) => (l.on = on))
    this.changed()
  }
  setColor(i: number): void {
    this.colorIndex = i
    this.changed()
  }
  /** Sets the heating, in half degrees from 15 to 28. */
  setTemperature(t: number): void {
    const v = Math.max(15, Math.min(28, Math.round(t * 2) / 2))
    if (v === this.targetTemperature) return
    this.targetTemperature = v
    this.changed()
  }
  stepTemperature(steps: number): void {
    this.targetTemperature = Math.max(15, Math.min(28, this.targetTemperature + 0.5 * steps))
    this.changed()
  }
  setHeating(on: boolean): void {
    if (on === this.heatingOn) return
    this.heatingOn = on
    this.changed()
  }
  /** The heating is on and the room is below its setting. */
  get heating(): boolean {
    return this.heatingOn && this.targetTemperature > this.temperature + 0.05
  }

  setOven(on: boolean): void {
    const o = this.oven
    if (on === o.on) return
    o.on = on
    o.preheated = false
    if (!on) o.left = 0
    this.changed()
  }
  /** In 10° steps from 50 to 250 °C. */
  setOvenTemperature(t: number): void {
    const o = this.oven
    const v = Math.max(OVEN_MIN, Math.min(OVEN_MAX, Math.round(t / 5) * 5))
    if (v === o.target) return
    // Turned up well past where it is: it tells you again when it gets there.
    if (v > o.temp + 5) o.preheated = false
    o.target = v
    this.changed()
  }
  stepOvenTemperature(steps: number): void {
    this.setOvenTemperature(this.oven.target + 10 * steps)
  }
  /** Minutes, up to 3 hours; 0 clears it. A timer switches the oven on. */
  setOvenTimer(minutes: number): void {
    const o = this.oven
    o.left = Math.max(0, Math.min(180, Math.round(minutes))) * 60
    if (o.left > 0 && !o.on) {
      o.on = true
      o.preheated = false
    }
    this.changed()
  }
  /** In 5 minute steps. */
  stepOvenTimer(steps: number): void {
    const m = Math.ceil(this.oven.left / 60)
    this.setOvenTimer(steps > 0 ? (Math.floor(m / 5) + steps) * 5 : Math.max(0, (Math.ceil(m / 5) + steps) * 5))
  }

  /** Whole degrees from 1 to 8. */
  setFridgeTemperature(t: number): void {
    const v = Math.max(FRIDGE_MIN, Math.min(FRIDGE_MAX, Math.round(t)))
    if (v === this.fridge.target) return
    this.fridge.target = v
    this.changed()
  }
  stepFridgeTemperature(steps: number): void {
    this.setFridgeTemperature(this.fridge.target + steps)
  }
  setFridgeQuick(on: boolean): void {
    const f = this.fridge
    if (on === f.quick) return
    f.quick = on
    f.quickLeft = on ? QUICK_COOL : 0
    this.changed()
  }
  /** The door sensor: someone opened or closed it (by hand, in the simulation). */
  setFridgeDoor(open: boolean): void {
    const f = this.fridge
    if (open === f.door) return
    const alarmed = f.openFor >= FRIDGE_DOOR_ALARM
    f.door = open
    f.openFor = 0
    this.changed()
    if (!open && alarmed) this.onFridge.forEach((fn) => fn("closed"))
  }

  setStove(on: boolean): void {
    if (on === this.stove.on) return
    this.stove.on = on
    this.changed()
  }
  /** Turning the heat up turns it on. */
  stepStove(steps: number): void {
    this.stove.level = Math.max(1, Math.min(9, this.stove.level + steps))
    if (steps > 0) this.stove.on = true
    this.changed()
  }
  setMusic(on: boolean): void {
    if (on === this.music.on) return
    this.music.on = on
    this.changed()
  }
  /** In 10% steps. */
  stepVolume(steps: number): void {
    this.music.volume = Math.max(0, Math.min(100, this.music.volume + 10 * steps))
    this.changed()
  }
  setComputer(on: boolean): void {
    if (on === this.computer.on) return
    this.computer.on = on
    this.changed()
  }
  setAircon(on: boolean): void {
    if (on === this.aircon.on) return
    this.aircon.on = on
    this.changed()
  }
  /** In half degrees. */
  stepAircon(steps: number): void {
    this.aircon.target = Math.max(AC_MIN, Math.min(AC_MAX, this.aircon.target + 0.5 * steps))
    this.changed()
  }

  stepHumidity(steps: number): void {
    this.targetHumidity = Math.max(30, Math.min(60, this.targetHumidity + 5 * steps))
    this.changed()
  }

  /** The simulated house drifts toward its settings. Call about every 2 s. */
  drift(): void {
    this.temperature = toward(this.temperature, this.heatingOn ? this.targetTemperature : Math.min(UNHEATED, this.temperature), 0.1)
    // The oven warms about 3° a second and cools slower; its timer counts while it is on.
    const o = this.oven
    o.temp = toward(o.temp, o.on ? o.target : 20, o.on ? 6 : 3)
    if (o.on && !o.preheated && o.temp >= o.target - 1) {
      o.preheated = true
      this.onOven.forEach((f) => f("preheated"))
    }
    if (o.on && o.left > 0) {
      o.left = Math.max(0, o.left - 2)
      if (o.left === 0) {
        o.on = false
        o.preheated = false
        this.onSetting.forEach((f) => f())
        this.onOven.forEach((f) => f("done"))
      }
    }
    // The fridge warms while its door is open and cools back when it is shut (faster with Quick cool).
    const f = this.fridge
    if (f.door) {
      f.temp = Math.min(16, Math.round((f.temp + 0.1) * 10) / 10)
      const was = f.openFor
      f.openFor += 2
      if (was < FRIDGE_DOOR_ALARM && f.openFor >= FRIDGE_DOOR_ALARM) this.onFridge.forEach((fn) => fn("open"))
    } else {
      f.temp = toward(f.temp, f.quick ? FRIDGE_MIN : f.target, f.quick ? 0.4 : 0.2)
    }
    if (f.quick) {
      f.quickLeft = Math.max(0, f.quickLeft - 2)
      if (f.quickLeft === 0) {
        f.quick = false
        this.onSetting.forEach((fn) => fn())
      }
    }
    if (f.temp > FRIDGE_WARM && !this.fridgeWarned) {
      this.fridgeWarned = true
      this.onFridge.forEach((fn) => fn("warm"))
    } else if (f.temp <= FRIDGE_WARM - 1) this.fridgeWarned = false
    this.humidity = Math.round((toward(this.humidity, this.targetHumidity, 0.5) + (Math.random() - 0.5) * 0.8) * 10) / 10
    this.humidityHistory.push(this.humidity)
    if (this.humidityHistory.length > 40) this.humidityHistory.shift()
    this.onChange.forEach((f) => f())
  }

  toJson(): any {
    return {
      lights: this.lights.map((l) => ({on: l.on, b: l.brightness})),
      color: this.colorIndex,
      temp: this.targetTemperature,
      hum: this.targetHumidity,
      // Readings, for the Home app (fromJson ignores them).
      now: Math.round(this.temperature * 10) / 10,
      nowHum: Math.round(this.humidity),
      heat: this.heatingOn,
      oven: {on: this.oven.on, set: this.oven.target, now: Math.round(this.oven.temp), left: Math.ceil(this.oven.left), alert: this.ovenAlert},
      fridge: {set: this.fridge.target, now: Math.round(this.fridge.temp * 10) / 10, door: this.fridge.door, open: this.fridge.openFor, quick: this.fridge.quick, alert: this.fridgeAlert},
      stove: {on: this.stove.on, level: this.stove.level},
      music: {on: this.music.on, vol: this.music.volume},
      pc: {on: this.computer.on},
      ac: {on: this.aircon.on, set: this.aircon.target},
    }
  }
  /** Settings from the Home app or another page. Any part may be left out. */
  fromJson(j: any): void {
    if (!j || typeof j !== "object") return
    const num = (v: any, lo: number, hi: number, old: number) => (typeof v === "number" && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : old)
    if (typeof j.heat === "boolean") this.heatingOn = j.heat
    const o = j.oven
    if (o && typeof o === "object") {
      if (typeof o.on === "boolean" && o.on !== this.oven.on) {
        this.oven.on = o.on
        this.oven.preheated = false
        if (!o.on) this.oven.left = 0
      }
      const t = num(o.set, OVEN_MIN, OVEN_MAX, this.oven.target)
      if (t > this.oven.temp + 5 && t !== this.oven.target) this.oven.preheated = false
      this.oven.target = t
    }
    const fr = j.fridge
    if (fr && typeof fr === "object") {
      if (typeof fr.set === "number" && isFinite(fr.set)) this.fridge.target = Math.round(num(fr.set, FRIDGE_MIN, FRIDGE_MAX, this.fridge.target))
      if (typeof fr.quick === "boolean" && fr.quick !== this.fridge.quick) {
        this.fridge.quick = fr.quick
        this.fridge.quickLeft = fr.quick ? QUICK_COOL : 0
      }
      // The door is its own event (closing it after the alarm says so).
      if (typeof fr.door === "boolean" && fr.door !== this.fridge.door) {
        this.setFridgeDoor(fr.door)
        if (j.lights === undefined) return
      }
    }
    const st = j.stove
    if (st && typeof st === "object") {
      if (typeof st.on === "boolean") this.stove.on = st.on
      this.stove.level = Math.round(num(st.level, 1, 9, this.stove.level))
    }
    const mu = j.music
    if (mu && typeof mu === "object") {
      if (typeof mu.on === "boolean") this.music.on = mu.on
      this.music.volume = Math.round(num(mu.vol, 0, 100, this.music.volume))
    }
    if (j.pc && typeof j.pc === "object" && typeof j.pc.on === "boolean") this.computer.on = j.pc.on
    const ac = j.ac
    if (ac && typeof ac === "object") {
      if (typeof ac.on === "boolean") this.aircon.on = ac.on
      this.aircon.target = num(ac.set, AC_MIN, AC_MAX, this.aircon.target)
    }
    // Only when someone sets the timer (the running count is not taken back).
    if (typeof j.ovenTimer === "number" && isFinite(j.ovenTimer)) {
      this.setOvenTimer(j.ovenTimer)
      return
    }
    this.lights.forEach((l, i) => {
      if (!Array.isArray(j.lights) || !j.lights[i]) return
      l.on = !!j.lights[i].on
      l.brightness = num(j.lights[i].b, 0, 1, l.brightness)
    })
    this.colorIndex = Math.round(num(j.color, 0, LIGHT_COLORS.length - 1, this.colorIndex))
    this.targetTemperature = num(j.temp, 15, 28, this.targetTemperature)
    this.targetHumidity = num(j.hum, 30, 60, this.targetHumidity)
    this.changed()
  }

  private changed(): void {
    this.onChange.forEach((f) => f())
    this.onSetting.forEach((f) => f())
  }
}

function toward(v: number, goal: number, step: number): number {
  return Math.abs(goal - v) <= step ? goal : Math.round((v + Math.sign(goal - v) * step) * 10) / 10
}

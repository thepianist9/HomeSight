import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {StoryDirector} from "./StoryDirector"
import {findMainCamera} from "./Squiggle"

/**
 * PREVIEW ONLY. Keeps track of where the package and the food are, and tells the preview room, which
 * draws them (PreviewTools/room/room.js), along with the light the home's lamps give. The room is outside
 * the lens, so it shows all over the preview, not just inside the display. Things are moved by the walk
 * ("prop:<name>" messages) or by pinching them. Remove with PreviewLink before publishing.
 */
const HELD = 2
const REACH = 280 // put down only near the place
// Package: 1 on the mat, 3 on the table. Plate: 1 by the stove, 3 at the couch. Dish (the maroni bowl): 1 on the counter,
// 3 in the oven, 4 served, 5 on the couch table. 2 is in the hands, 0 is nowhere.
type Things = {pack: number; plate: number; dish: number; oven: number}
const STEPS: {[name: string]: Partial<Things>} = {
  day: {pack: 0, plate: 0, dish: 1, oven: 0},
  dishOven: {dish: 3, oven: 1},
  deliver: {pack: 1},
  packageTake: {pack: HELD},
  packageTable: {pack: 3},
  packNone: {pack: 0},
  dishTake: {dish: HELD, oven: 0},
  dishCounter: {dish: 1},
  serve: {dish: 4, plate: 1},
  plateTake: {plate: HELD},
  plateTable: {plate: 3},
  dishTable: {dish: 5},
}
/** Where a held thing is: ahead of the user and below the eyes, within arm's reach. As room.js holds it. */
const HOLD: {[k: string]: [number, number]} = {dish: [45, -25], pack: [50, -44], plate: [52, -20]}
// What can be pinched: places by number, and the size of the area around it. Lens centimetres.
const SPOTS: {[k in "pack" | "plate" | "dish"]: {at: {[n: number]: vec3}; size: vec3}} = {
  pack: {at: {1: new vec3(-118, -121, 34), 3: new vec3(-74, -28, -336)}, size: new vec3(34, 28, 34)},
  dish: {at: {1: new vec3(394.8, -45, 6.8), 3: new vec3(405, -97, -12.5), 5: new vec3(-508, -101, -566)}, size: new vec3(30, 18, 30)},
  plate: {at: {1: new vec3(371.4, -43, 26), 3: new vec3(-508, -105, -566)}, size: new vec3(24, 14, 24)},
}
const OVEN_SIZE = new vec3(50, 42, 50)
// Where room.js stands the dish (its base), and which way it faces, so the copy in the hand starts there.
const DISH_BASE: {[n: number]: vec3} = {1: new vec3(394.8, -49.4, 6.8), 3: new vec3(409.4, -99.6, -8.2), 5: new vec3(-508, -108.6, -566)}
const DISH_YAW = -2.356
type Item = {key: "pack" | "plate" | "dish"; obj: SceneObject; shape: BoxShape}

@component
export class PreviewProps extends BaseScriptComponent {
  /** The dish model, drawn in the walk's hand while it carries the dish (the room can only draw it at its places). */
  @input
  @allowUndefined
  dishPrefab: ObjectPrefab

  private static current: PreviewProps | null = null
  private carryKey: Item["key"] | null = null
  /** Where a thing held in the hands is pinched from, within the arm's reach (set by the hand). */
  private carryAt: vec3 | null = null
  private carryFrom = 0
  private inHand: SceneObject | null = null
  private pinchAt: (() => vec3) | null = null
  private handOffset = vec3.zero()
  // Without the walk, dinner is already in the oven, so the oven alert has something to show.
  private state: Things = {pack: 0, plate: 0, dish: 3, oven: 1}
  private sent = ""
  private nextSend = 0
  private walking = false
  private items: Item[] = []
  private cooked = true

  /** The heater, switched by hand (the phone, the 3D page). It also glows while the lens's heating is on and
   * heating the room, or set to 22 degrees or more. Sent to the room in slot 6, bit 1. */
  private static heater = false
  /** The stove top and the hi-fi, switched by hand like the heater: their displays light up in the splat room
   * (slot 6, bits 4 and 5). */
  private static stove = false
  private static music = false
  static setWorld(key: string, on: boolean): void {
    if (key === "heater") PreviewProps.heater = on
    else if (key === "stove") PreviewProps.stove = on
    else if (key === "music") PreviewProps.music = on
  }

  static do(name: string): void {
    const p = PreviewProps.current
    if (!p) return
    p.walking = name !== "free" // the walk moves things itself; pinching is off meanwhile
    if (STEPS[name]) Object.assign(p.state, STEPS[name])
    if (name === "day") p.cooked = false
    if (name === "dishOven") p.cooked = true
  }

  /** The walk's hand is about to carry `key`: its pinch area, at its place. Null if it is not somewhere. */
  static carryReady(key: Item["key"]): Interactable | null {
    const p = PreviewProps.current
    if (!p || (p.state[key] !== HELD && !SPOTS[key].at[p.state[key]])) return null
    p.carryKey = key
    p.carryFrom = p.state[key]
    p.placeItems()
    const item = p.items.find((i) => i.key === key)
    return item ? (item.obj.getComponent(Interactable.getTypeName()) as Interactable) : null
  }

  /** Whether `key` is in the hands. */
  static isHeld(key: Item["key"]): boolean {
    return PreviewProps.current?.state[key] === HELD
  }

  /** Pinch a held thing at `at` (world), within the arm's reach, for the next carry. */
  static setCarryAt(at: vec3 | null): void {
    if (PreviewProps.current) PreviewProps.current.carryAt = at
  }

  /** Where `key` goes at place `n`, as its pinch area. */
  static spot(key: Item["key"], n: number): vec3 | undefined {
    return n === HELD ? PreviewProps.heldAt(5, key) : SPOTS[key].at[n]
  }

  /** Where a held thing is (its base), `up` cm higher for its pinch area. */
  static heldAt(up = 0, key: Item["key"] = "dish"): vec3 | undefined {
    const cam = findMainCamera()
    if (!cam) return undefined
    const t = cam.getTransform()
    const f = t.forward.uniformScale(-1)
    f.y = 0
    const ahead = f.length > 0.001 ? f.normalize() : new vec3(0, 0, -1)
    const [a, b] = HOLD[key]
    return t.getWorldPosition().add(ahead.uniformScale(a)).add(new vec3(0, b + up, 0))
  }

  /** The fingers closed on it: the room stops drawing it and a copy follows the pinch. */
  static carryPick(key: Item["key"], pinchAt: () => vec3): void {
    const p = PreviewProps.current
    if (!p) return
    if (key === "dish" && p.state.dish === 3) p.state.oven = 0
    const base = key !== "dish" ? undefined : p.state.dish === HELD ? (p.carryAt ? p.carryAt.sub(new vec3(0, 5, 0)) : PreviewProps.heldAt()) : DISH_BASE[p.state.dish]
    // Without a model to put in the hand, the room shows it held in front of the user instead.
    if (key !== "dish" || !base || !p.dishPrefab) {
      p.state[key] = HELD
      return
    }
    p.state[key] = 0
    if (!p.inHand) {
      p.inHand = p.dishPrefab.instantiate(p.sceneObject)
      p.inHand.name = "Preview_dishInHand"
      // The model is in metres; the lens works in centimetres.
      const find = (o: SceneObject): RenderMeshVisual | null => {
        const c = o.getComponent("Component.RenderMeshVisual") as RenderMeshVisual
        if (c) return c
        for (let i = 0; i < o.getChildrenCount(); i++) {
          const r = find(o.getChild(i))
          if (r) return r
        }
        return null
      }
      const v = find(p.inHand)
      const size = v && v.mesh ? v.mesh.aabbMax.sub(v.mesh.aabbMin).length : 1
      if (size < 3) p.inHand.getTransform().setLocalScale(vec3.one().uniformScale(100))
    }
    p.pinchAt = pinchAt
    p.handOffset = base.sub(pinchAt())
    p.inHand.getTransform().setWorldRotation(quat.angleAxis(DISH_YAW, vec3.up()))
    p.inHand.getTransform().setWorldPosition(base)
    p.inHand.enabled = true
  }

  /** Let go at place `to` (0: put back where it was). */
  static carryDrop(key: Item["key"], to: number): void {
    const p = PreviewProps.current
    if (!p) return
    const n = to || p.carryFrom
    p.state[key] = n
    if (key === "dish" && n === 3) {
      p.state.oven = 1
      p.cooked = true
    }
    p.carryKey = null
    p.carryAt = null
    p.pinchAt = null
    if (p.inHand) p.inHand.enabled = false
  }

  onAwake(): void {
    if (!global.deviceInfoSystem.isEditor()) {
      this.sceneObject.enabled = false
      return
    }
    PreviewProps.current = this
    this.createEvent("OnStartEvent").bind(() => {
      for (const key of ["pack", "plate", "dish"] as const) this.items.push(this.makeItem(key))
    })
    this.createEvent("UpdateEvent").bind(() => this.tick())
    this.createEvent("OnDestroyEvent").bind(() => {
      if (PreviewProps.current === this) PreviewProps.current = null
    })
  }

  private makeItem(key: Item["key"]): Item {
    const obj = global.scene.createSceneObject("Preview_" + key)
    const collider = obj.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createBoxShape()
    collider.fitVisual = false
    collider.shape = shape
    const i = obj.createComponent(Interactable.getTypeName()) as Interactable
    i.onTriggerEnd.add(() => this.pinch(key))
    return {key, obj, shape}
  }

  private pinch(key: Item["key"]): void {
    const s = this.state
    if (this.walking) return
    // The plates by the stove: a portion, once there is a cooked dish on the counter.
    if (key === "plate" && !s.plate) Object.assign(s, STEPS.serve)
    else if (s[key] !== HELD) {
      if (key === "dish" && s.dish === 3) s.oven = 0
      s[key] = HELD
    } else {
      const to = this.nearest(key)
      if (!to) return
      s[key] = to
      if (key === "dish" && to === 3) {
        s.oven = 1
        this.cooked = true
      }
    }
    print(`[Props] ${JSON.stringify(s)}`)
  }

  /** Where to put it down: the place closest to where the user looks, if they are near it. */
  private nearest(key: Item["key"]): number {
    const cam = findMainCamera()!.getTransform()
    const pos = cam.getWorldPosition()
    const ahead = cam.forward.uniformScale(-1)
    let best = 0
    let most = -2
    for (const n of [1, 3]) {
      const d = SPOTS[key].at[n].sub(pos)
      const dot = d.normalize().dot(ahead)
      if (d.length < REACH && dot > most) {
        best = n
        most = dot
      }
    }
    return best
  }

  private tick(): void {
    const d = StoryDirector.instance
    const home = d && d.homePanelComponent ? d.homePanelComponent.state : null
    if (!home) return
    const s = this.state
    if (this.inHand && this.pinchAt && this.inHand.enabled) this.inHand.getTransform().setWorldPosition(this.pinchAt().add(this.handOffset))
    this.placeItems()
    const light = (i: number) => (home.lights[i].on ? Math.round(home.lights[i].brightness * 63) : 0)
    // Slot 6: bit 1 the heater glows, 2 the oven is on, 3 the fridge door is open, 4 the stove top is on, 5 music plays.
    const heat = PreviewProps.heater || (home.heatingOn && (home.heating || home.targetTemperature >= 22))
    const devices = (heat ? 2 : 0) | (home.oven.on ? 4 : 0) | (home.fridge.door ? 8 : 0) | (home.stove.on ? 16 : 0) | (home.music.on ? 32 : 0)
    // Every slot carries 6 bits (0-63): the air con rides in slot 0 bit 4, the computer in slot 1 bit 4.
    const slots = [s.pack | (s.plate << 2) | (home.aircon.on ? 16 : 0), s.dish | (s.oven << 3) | (home.computer.on ? 16 : 0), light(0), light(1), light(2), home.colorIndex | ((Math.round(home.fridge.target) - 1) & 7) << 3, devices, light(3)]
    const txt = slots.join()
    // Said again now and then, for a room that was reloaded.
    if (txt === this.sent && getTime() < this.nextSend) return
    this.sent = txt
    this.nextSend = getTime() + 2
    //@ts-ignore Editor exists only inside Lens Studio
    Editor.context.postMessage({type: "room", slots})
  }

  private placeItems(): void {
    const cam = findMainCamera()
    if (!cam) return
    const t = cam.getTransform()
    const f = t.forward.uniformScale(-1)
    f.y = 0
    const s = this.state
    const carrying = s.pack === HELD || s.dish === HELD || s.plate === HELD
    for (const {key, obj, shape} of this.items) {
      if (key === this.carryKey) {
        // Being carried by the walk's hand: stays pinchable where it was, the hand moves it.
        if (!obj.enabled) obj.enabled = true
        const from = s[key] === HELD ? this.carryAt || PreviewProps.heldAt(5, key) : SPOTS[key].at[s[key]]
        if (s[key] === this.carryFrom && from) obj.getTransform().setWorldPosition(from)
        shape.size = key === "dish" && s[key] === 3 ? OVEN_SIZE : SPOTS[key].size
        continue
      }
      const held = s[key] === HELD
      const serving = key === "plate" && !s.plate && s.dish === 1 && this.cooked
      const n = serving ? 1 : s[key]
      const at = SPOTS[key].at[n]
      // With full hands, only what is in them can be pinched.
      const on = !this.walking && (held || (!!at && !carrying))
      if (obj.enabled !== on) obj.enabled = on
      if (!on) continue
      // Same place as room.js holds it.
      const ahead = f.length > 0.001 ? f.normalize() : new vec3(0, 0, -1)
      const pos = held ? t.getWorldPosition().add(ahead.uniformScale(HOLD[key][0])).add(new vec3(0, HOLD[key][1] + 5, 0)) : at
      obj.getTransform().setWorldPosition(pos)
      shape.size = key === "dish" && n === 3 ? OVEN_SIZE : SPOTS[key].size
    }
  }
}

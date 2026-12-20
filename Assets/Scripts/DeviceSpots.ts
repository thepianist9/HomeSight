import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {ElementContent, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import {CARD_H, DEVICE_KEYS, DeviceCard, DeviceKey, POINT_KEYS, glanceText, isActive} from "./DeviceCard"
import {GazeDwell} from "./GazeDwell"
import type {HomePanel} from "./HomePanel"
import {sendOut} from "./Outbox"
import {firstSurface} from "./RoomSight"
import {roomRay} from "./PreviewRoom"
import type {SoundSource} from "./SoundSource"
import {findMainCamera} from "./Squiggle"
import {Palette, fadeIn, fadeOut, makeIconBadge, makeLabel, makeSurface, opacityTargets, playTap, tint} from "./UiStyle"
import {Voice} from "./Voice"

/** Every light fitting in the room and which light it belongs to (0 living, 1 kitchen, 2 hallway, 3 bedroom),
 *  lens cm. HomeSim/home.json "lightFixtures" says the same and replaces these when the lens connects. */
let FIXTURES: {light: number; at: vec3; icon?: vec3 | null}[] = [
  {light: 0, at: new vec3(-486, 78, -678)},
  {light: 0, at: new vec3(-381, 87, -858)},
  {light: 0, at: new vec3(-208, 87, -686)},
  {light: 1, at: new vec3(193, 48, -32)},
  {light: 1, at: new vec3(118, 87, 161)},
  {light: 1, at: new vec3(-57, 96, -357)},
  {light: 2, at: new vec3(-46, 78, -3)},
  {light: 3, at: new vec3(-490, 88, -8)},
]
/** Floor outlines (x, z) of the rooms, from home.json "rooms": a button shows only in the user's room. */
type Room = {id: string; name: string; floor: vec2[]}
/** Icons show while the device is this near (cm, along the floor) and in sight. */
const RANGE: {[k: string]: number} = {light: 650, heater: 600, oven: 500, fridge: 500, camera: 600, stove: 500, music: 650, computer: 500, ac: 650}
/** Looking at a device's circle this long opens its panel in front of the user, seconds. */
const OPEN_DWELL = 5
/** The panel opens this far ahead of the user (cm), a little below the eyes. */
/** Pinching a circle and holding it this long picks it up to move it (Preview), seconds. */
const DRAG_HOLD = 0.8
const PANEL_AHEAD = 85
const PANEL_DROP = 18
/** How far above a point-placed device's spot its circle sits, cm (on top of it, not inside). */
const TOP: {[k: string]: number} = {stove: 14, music: 40, computer: 24, ac: 22}
const POINT_ACCENT: {[k: string]: vec4} = {stove: new vec4(1, 0.5, 0.3, 1), music: new vec4(1, 0.7, 0.4, 1), computer: new vec4(0.6, 0.8, 1, 1), ac: new vec4(0.6, 0.9, 1, 1)}
/** Draws a subtree over everything: a device's circle is never hidden inside the device or the room. */
function drawOnTop(o: SceneObject): void {
  for (const t of ["Component.RenderMeshVisual", "Component.Image"]) {
    for (const v of (o as any).getComponents(t) as any[]) {
      const m = v.mainMaterial as Material
      if (m) m.mainPass.depthTest = false
      v.setRenderOrder(4000)
    }
  }
  for (const t of o.getComponents("Component.Text") as Text[]) {
    t.depthTest = false
    t.setRenderOrder(4001)
  }
  for (let i = 0; i < o.getChildrenCount(); i++) drawOnTop(o.getChild(i))
}
/** A device's button fades in only while the user looks toward it (within this many degrees)... */
const LOOK_CONE = 12
/** Discover mode: how near the gaze must pass a device to reveal its circle, degrees. */
const FOUND_CONE = 22
/** ...and stays this long after they look away, so there is time to pinch it, seconds. */
const LOOK_LINGER = 2.5
/** Opening a card grows it out of its button; closing shrinks it back in, seconds. */
const OPEN_SECONDS = 0.45
/** Look-and-talk: looking straight at a device (within this many degrees) for this long makes it the one
 * the user is talking to, with no tap; it stays so for a while after they look away, seconds. */
const TALK_CONE = 8
const TALK_DWELL = 0.5
const TALK_FORGET = 2.5
const CLOSE_SECONDS = 0.3
/** The fridge's colour: cold blue. */
export const FRIDGE_COLOR = new vec4(0.55, 0.82, 1, 1)
const DESIGN = 70
/** The circle on top of each device, cm. */
const ICON_D = 4.6
/** An open card closes once the user has looked away from it this long, seconds. */
const LOOK_AWAY = 4
/** How long a note from the agent or a routine waits at its device, seconds. */
const NOTE_SECONDS = 60

/** The devices with a card, and the doorbell camera (its button opens the live view). */
type SpotKey = DeviceKey | "camera"

type Spot = {
  key: SpotKey
  /** A light's fitting (a light can have several, each with its own button). */
  at: vec3 | null
  /** A device placed by a point in the home layout (stove top, audio, computer, air con). */
  pt: vec3 | null
  /** Where its circle sits, when the home layout says ("icon": [x, y, z], lens cm). */
  iconAt: vec3 | null
  /** Pinched: while held past DRAG_HOLD it follows the hand's ray over the room's surfaces. */
  drag: {interactor: any; downAt: number; on: boolean} | null
  /** Where its panel opened: in front of the user, where they were looking then. */
  front: vec3 | null
  /** The room it is in ("" when there are no rooms, or it is in none). */
  room: string
  /** Instead of a card (the camera). */
  onOpen: (() => void) | null
  /** Looked toward until then (getTime()). */
  lookedUntil: number
  /** Discover mode: looked toward since entering its room (then it stays). */
  found: boolean
  lostAt: number
  /** The button is showing (or fading in). */
  visible: boolean
  /** The card growing out of the button, or back into it. */
  anim: {t0: number; opening: boolean; items: {opacity: number}[]} | null
  accent: vec4
  icon: SceneObject
  value: ElementContent
  badge: SceneObject
  card: DeviceCard | null
  iconTex: Texture | null
  inSight: boolean
  shownAt: number
  lastValue: string
}

type Note = {key: DeviceKey; obj: SceneObject; until: number; shownAt: number}

/**
 * The quiet layer in the room: each device carries a small, dim icon with one value (70%, 21°, Off),
 * shown only while it is near and in sight. Pinching the icon, or looking at it for a moment, opens
 * that device's full controls in place; looking away for a few seconds, or ×, folds them back.
 *
 * Changes the user did not make by hand leave a note at the device, also quiet: "Routine · Evening"
 * or "You asked", with Undo. Nothing here comes looking for the user (only alerts do that).
 */
export class DeviceSpots {
  private root: SceneObject
  private spots: Spot[] = []
  private open: Spot | null = null
  private lookedAt = 0
  private nextSight = 0
  private notes: Note[] = []
  private proposal: SceneObject | null = null
  private proposalId = ""
  private rooms: Room[] = []
  /** The room the user is standing in. */
  private here = ""
  /** The device the user is looking at, which what they say is about (look-and-talk). */
  /**
   * Discover mode (for the demo): nothing shows until it is looked toward. Entering a room and glancing
   * around reveals each device's circle as the gaze passes it; leaving the room hides them again.
   */
  discover = false
  /** Discover mode's opening: nothing at all shows yet. */
  hideAll = false
  /** Spatial overview (demo): every device's circle in its place at once, in any room, through walls. */
  showAll = false
  /** The overview's rooms shown so far (circles pop up room by room); null: every room when showAll. */
  showRooms: string[] | null = null

  private overviewAllows(s: Spot): boolean {
    if (!this.showAll) return false
    // The sweep: every room, each circle once the view has passed over it.
    if (!this.showRooms) return this.discover ? s.found : true
    return this.showRooms.indexOf(s.room || "living") >= 0
  }
  private gazeKey: Spot["key"] | null = null
  private gazeCand: Spot | null = null
  private gazeSince = 0
  private gazeSeen = 0
  private talking = false
  private icons: {light: Texture | null; heater: Texture | null}

  /** Answered elsewhere (the Home page): it goes. */
  proposalDone(id: string): void {
    const o = this.proposal
    if (!o || id !== this.proposalId) return
    this.proposal = null
    fadeOut(o, this.home, 0.4, () => o.destroy())
  }
  private voice = new Voice()

  constructor(
    private home: HomePanel,
    private sources: {heater: SoundSource | null; oven: SoundSource; fridge: SoundSource | null; camera?: SoundSource | null},
    icons: {light: Texture | null; heater: Texture | null; oven: Texture | null; fridge: Texture | null; camera?: Texture | null},
    openCamera?: () => void,
  ) {
    this.root = createChildSceneObjectWithParentLayer("DeviceSpots", home.sceneObject)
    this.icons = icons
    for (const key of DEVICE_KEYS) {
      if (key.startsWith("light") || POINT_KEYS.indexOf(key) >= 0) continue
      if (key === "heater" && !sources.heater) continue
      if (key === "fridge" && !sources.fridge) continue
      const tex = key === "heater" ? icons.heater : key === "fridge" ? icons.fridge : icons.oven
      const accent = key === "oven" ? Palette.oven : key === "fridge" ? FRIDGE_COLOR : new vec4(1, 0.72, 0.55, 1)
      this.spots.push(this.buildIcon(key, null, tex, accent))
    }
    if (sources.camera && openCamera) this.spots.push(this.buildIcon("camera", null, icons.camera ?? null, Palette.door, openCamera))
    this.buildLights()
    if (DeviceSpots.layout) this.setLayout(DeviceSpots.layout[0], DeviceSpots.layout[1], DeviceSpots.layout[2])
  }

  /** The last layout from home.json, kept for buttons built after it came. */
  static layout: [any, any, any] | null = null

  /** A button at every light fitting. */
  private buildLights(): void {
    FIXTURES.forEach((f) => {
      const key = `light:${f.light}` as DeviceKey
      if (DEVICE_KEYS.indexOf(key) < 0 || f.light >= this.home.state.lights.length) return
      const sp = this.buildIcon(key, f.at, this.icons.light, new vec4(1, 0.93, 0.72, 1))
      sp.iconAt = f.icon ?? null
      this.spots.push(sp)
    })
  }

  /** From HomeSim/home.json: the rooms' floor outlines and where the light fittings are. */
  setLayout(rooms: any, fixtures: any, devices?: any): void {
    const num = (x: any) => typeof x === "number" && isFinite(x)
    if (Array.isArray(rooms)) {
      this.rooms = rooms
        .filter((r: any) => r && typeof r.id === "string" && Array.isArray(r.floor) && r.floor.length >= 3)
        .map((r: any) => ({id: r.id, name: String(r.name || r.id), floor: r.floor.filter((p: any) => Array.isArray(p) && num(p[0]) && num(p[1])).map((p: any) => new vec2(p[0], p[1]))}))
    }
    if (Array.isArray(fixtures)) {
      const list = fixtures
        .filter((f: any) => f && num(f.light) && Array.isArray(f.at) && f.at.length === 3 && f.at.every(num))
        .map((f: any) => ({light: f.light, at: new vec3(f.at[0], f.at[1], f.at[2]), icon: Array.isArray(f.icon) && f.icon.length === 3 && f.icon.every(num) ? new vec3(f.icon[0], f.icon[1], f.icon[2]) : null}))
      if (list.length) {
        if (this.open && this.open.at) this.collapse()
        for (const s of this.spots.filter((x) => x.at)) s.icon.destroy()
        this.spots = this.spots.filter((x) => !x.at)
        FIXTURES = list
        this.buildLights()
      }
    }
    // The devices placed by a point (HomeSim/home*.json "devices" with these ids): one circle each.
    if (Array.isArray(devices)) {
      // Any device may say exactly where its circle goes ("icon"), the oven too.
      for (const dev of devices) {
        const ic = dev && dev.icon
        const sp = this.spots.find((x) => (x.key === "camera" ? "frontDoor" : x.key) === String(dev && dev.id))
        if (sp && !sp.drag) sp.iconAt = Array.isArray(ic) && ic.length === 3 && ic.every(num) ? new vec3(ic[0], ic[1], ic[2]) : null
      }
      for (const dev of devices) {
        const key = String(dev && dev.id) as DeviceKey
        const a = dev && dev.at
        if (POINT_KEYS.indexOf(key) < 0 || !Array.isArray(a) || a.length !== 3 || !a.every(num)) continue
        const old = this.spots.find((x) => x.key === key)
        if (old) {
          old.pt = new vec3(a[0], a[1], a[2])
          const ic = dev.icon
          old.iconAt = Array.isArray(ic) && ic.length === 3 && ic.every(num) ? new vec3(ic[0], ic[1], ic[2]) : null
          continue
        }
        const sp = this.buildIcon(key, null, this.pointIcon(key), POINT_ACCENT[key])
        sp.pt = new vec3(a[0], a[1], a[2])
        const ic = dev.icon
        if (Array.isArray(ic) && ic.length === 3 && ic.every(num)) sp.iconAt = new vec3(ic[0], ic[1], ic[2])
        this.spots.push(sp)
      }
    }
    for (const s of this.spots) s.room = this.roomAt(this.devicePoint(s))
    this.here = ""
    print(`[Spots] ${this.rooms.length} rooms, ${this.spots.filter((x) => x.at).length} light buttons: ${this.spots.map((x) => `${x.key}@${x.room || "-"}`).join(" ")}`)
  }

  /** Which room a point is in (along the floor), or "". */
  private roomAt(p: vec3): string {
    for (const r of this.rooms) {
      let inside = false
      const f = r.floor
      for (let i = 0, j = f.length - 1; i < f.length; j = i++) {
        if (f[i].y > p.z !== f[j].y > p.z && p.x < ((f[j].x - f[i].x) * (p.z - f[i].y)) / (f[j].y - f[i].y) + f[i].x) inside = !inside
      }
      if (inside) return r.id
    }
    return ""
  }

  /** The room the user is in, for tests and the home ("" outside them all). */
  get room(): string {
    return this.here
  }

  /** The button of a device the user is nearest (a light can have several). */
  private spotFor(key: SpotKey, head?: vec3): Spot | undefined {
    const all = this.spots.filter((x) => x.key === key)
    if (all.length < 2 || !head) return all[0]
    const mine = all.filter((x) => !this.here || x.room === this.here)
    const pool = mine.length ? mine : all
    const looked = pool.filter((x) => x.visible || getTime() < x.lookedUntil)
    return (looked.length ? looked : pool).reduce((a, b) => (this.devicePoint(a).distance(head) <= this.devicePoint(b).distance(head) ? a : b))
  }

  private head(): vec3 | undefined {
    const cam = findMainCamera()
    return cam ? cam.getTransform().getWorldPosition() : undefined
  }

  /** The device's card is open, for tests. */
  get openKey(): string {
    return this.open ? this.open.key : ""
  }

  /** Opened from the Home page: it stays until closed, wherever the user looks or stands. */
  private pinned = false

  /** Opens a device's full controls at the device (from its icon, an alert's "Controls", or the Home page). */
  expand(key: DeviceKey, pinned = false, from?: Spot): void {
    const s = from ?? this.spotFor(key, this.head())
    if (!s) return
    if (this.open === s) {
      this.pinned = this.pinned || pinned
      sendOut({type: "focus", device: key})
      return
    }
    this.collapse()
    this.pinned = pinned
    // A light's fittings share one card: it opens at the one used.
    const twin = this.spots.find((x) => x !== s && x.key === key && x.card)
    if (twin) {
      s.card = twin.card
      twin.anim = null
    }
    if (!s.card) s.card = new DeviceCard(this.home, key, this.root, s.iconTex, s.accent, {onClose: () => this.collapse()})
    // The panel comes to the user: ahead of where they look, a little below the eyes, and stays there.
    const cam = findMainCamera()
    s.front = null
    if (cam) {
      const ct = cam.getTransform()
      const eye = ct.getWorldPosition()
      const f = ct.getWorldRotation().multiplyVec3(new vec3(0, 0, -1))
      // Level ahead, but following a look up or down part way (up to about 20 degrees), so a panel opened
      // from a device high on a wall (the air con) is still in view.
      const pitch = Math.max(-0.35, Math.min(0.35, f.y))
      f.y = 0
      if (f.length > 0.01) s.front = eye.add(f.normalize().uniformScale(PANEL_AHEAD)).add(new vec3(0, pitch * PANEL_AHEAD - PANEL_DROP, 0))
    }
    s.card.root.enabled = true
    s.card.shownAt = getTime()
    s.card.refresh()
    s.anim = {t0: getTime(), opening: true, items: opacityTargets(s.card.root)}
    s.anim.items.forEach((c) => (c.opacity = 0))
    if (s.visible) {
      s.visible = false
      fadeOut(s.icon, this.home, 0.2)
    }
    this.open = s
    this.lookedAt = getTime()
    print(`[Spots] open ${key}`)
    // The home knows which device the user is at: "brighter" or "turn it off" means this one.
    sendOut({type: "focus", device: key})
    this.listen(s)
  }

  collapse(): void {
    const s = this.open
    if (!s) return
    this.open = null
    this.voice.stop()
    sendOut({type: "focus", device: this.gazeKey, by: this.gazeKey ? "look" : undefined})
    if (this.gazeKey) this.listenLooking()
    if (s.card) {
      s.card.listening = false
      s.anim = {t0: getTime(), opening: false, items: opacityTargets(s.card.root)}
    }
    print(`[Spots] close ${s.key}`)
  }

  /** Tells the home again which card is open (after the connection comes back). */
  resendFocus(): void {
    sendOut({type: "focus", device: this.open ? this.open.key : this.gazeKey, by: !this.open && this.gazeKey ? "look" : undefined})
    sendOut({type: "where", room: this.here || null})
  }

  /** Someone is talking to the home (the Mac's microphone in the editor): the open card says so. */
  setListening(on: boolean): void {
    this.talking = on
    if (this.open && this.open.card) this.open.card.listening = on
  }

  /** The device the user is looking at and so talking to, if any. */
  get lookingAt(): string {
    return this.gazeKey ?? ""
  }

  private setGaze(key: Spot["key"] | null): void {
    this.gazeKey = key
    print(`[Spots] looking at ${key ?? "nothing"}`)
    if (this.open) return // an open card already says which device
    sendOut({type: "focus", device: key, by: key ? "look" : undefined})
    if (key) this.listenLooking()
    else this.voice.stop()
  }

  /** Call every frame. `quiet`: an alert, a call or the home panel has the user's attention. */
  tick(quiet: boolean): void {
    const cam = findMainCamera()
    if (!cam) return
    const ct = cam.getTransform()
    const head = ct.getWorldPosition()
    const fwd = ct.getWorldRotation().multiplyVec3(new vec3(0, 0, -1))
    const now = getTime()
    if (now > this.nextSight) {
      this.nextSight = now + 0.4
      const here = this.roomAt(head)
      if (here !== this.here) {
        this.here = here
        print(`[Spots] room ${here || "none"}`)
        sendOut({type: "where", room: here || null})
      }
      for (const s of this.spots) {
        const at = this.devicePoint(s)
        const flat = Math.hypot(head.x - at.x, head.z - at.z)
        // Only the devices of the room the user is in (all in range when they are in none).
        const sameRoom = !here || !s.room || s.room === here
        // Seen from the circle on top of it (the device's own middle is inside it, or inside the stand-in mesh).
        // Devices: their circle is drawn over everything, so being in the same room and near enough is enough.
        // Light fittings (many, overhead) also need a clear line to them.
        const near = flat < RANGE[s.key.startsWith("light") ? "light" : s.key]
        // A fitting's own shade or bulb can be in the room mesh: ignore what is within 45 cm of it.
        // The door camera is in no room, so it also needs a clear line (else it shows through walls everywhere).
        const needSight = !!s.at || s.key === "camera"
        s.inSight = sameRoom && near && (!needSight || firstSurface(head, this.iconPoint(s), 45) === null)
        if (this.showAll) s.inSight = this.showRooms ? this.overviewAllows(s) : true
      }
    }
    // A circle being moved follows the hand's ray onto the room's surfaces, a little out from them.
    for (const s of this.spots) {
      const d = s.drag
      if (!d) continue
      if (!d.on && now - d.downAt > DRAG_HOLD) {
        d.on = true
        playTap()
        print(`[Spots] moving ${s.key}`)
      }
      if (!d.on) continue
      s.lookedUntil = now + LOOK_LINGER
      const it = d.interactor
      if (it && it.startPoint && it.direction)
        roomRay(it.startPoint, it.startPoint.add(it.direction.uniformScale(1500)), (hit, n) => {
          if (s.drag) s.iconAt = hit.add(n.uniformScale(4))
        })
    }
    // Only what the user looks toward shows its button.
    const cone = Math.cos((LOOK_CONE * Math.PI) / 180)
    const foundCone = Math.cos((FOUND_CONE * Math.PI) / 180)
    for (const s of this.spots) {
      if (!s.inSight) continue
      const a = this.iconPoint(s).sub(head).normalize().dot(fwd)
      const b = this.devicePoint(s).sub(head).normalize().dot(fwd)
      if (Math.max(a, b) > cone) s.lookedUntil = now + LOOK_LINGER
      if (Math.max(a, b) > foundCone) s.found = true
    }
    // Out of its room (or sight) for a while: hidden again until looked toward next time.
    for (const s of this.spots) {
      if (s.inSight) s.lostAt = -1
      else if (s.lostAt < 0) s.lostAt = now
      else if (s.found && now - s.lostAt > 1.5) s.found = false
    }
    // Look-and-talk: the device looked straight at for a moment is the one spoken to.
    let best: Spot | null = null
    let bestDot = Math.cos((TALK_CONE * Math.PI) / 180)
    if (!quiet)
      for (const s of this.spots) {
        if (!s.inSight) continue
        const d = Math.max(this.iconPoint(s).sub(head).normalize().dot(fwd), this.devicePoint(s).sub(head).normalize().dot(fwd))
        if (d > bestDot) {
          bestDot = d
          best = s
        }
      }
    if (best?.key !== this.gazeCand?.key) {
      this.gazeCand = best
      this.gazeSince = now
    }
    if (best) this.gazeSeen = now
    const gaze = best && now - this.gazeSince > TALK_DWELL ? best.key : now - this.gazeSeen > TALK_FORGET ? null : this.gazeKey
    if (gaze !== this.gazeKey) this.setGaze(gaze)
    if (quiet && this.open && !this.pinned) this.collapse()
    for (const s of this.spots) {
      // A device's circle stays while you are in its room; a light fitting's shows while you look toward it.
      const wanted = this.showAll ? this.overviewAllows(s) : s.at ? now < s.lookedUntil : this.discover ? s.found : true
      // (Demo: while a panel is open, the other circles step back so nothing sits on top of it.)
      const show = !!s.drag?.on || (!quiet && !this.hideAll && !(this.discover && this.open) && s.inSight && wanted && this.open?.key !== s.key && !this.notes.some((n) => n.key === s.key))
      if (show !== s.visible) {
        s.visible = show
        if (show) {
          s.icon.enabled = true
          // Show as you sweep: near circles pop first, far ones a beat later.
          s.shownAt = now + Math.max(0, Math.min(0.5, (this.iconPoint(s).distance(head) - 80) / 1400))
          drawOnTop(s.icon) // again: UI Kit builds some of its parts on the first frame they show
          fadeIn(s.icon, this.home, 0.5)
        } else fadeOut(s.icon, this.home, 0.35)
      }
      if (show) {
        // The looked-at device's button breathes while it is the one being talked to (faster while speech is heard).
        const talkTo = !this.open && s.key === this.gazeKey
        const grow = s.drag?.on ? 1.3 : talkTo ? 1.12 + 0.06 * Math.sin(now * (this.talking ? 9 : 4)) : 1
        // Overview: each circle pops in (a quick spring), and stays small.
        let pop = 1
        {
          const t = Math.max(0, Math.min(1, (now - s.shownAt) / 0.45))
          const c = 2.2
          pop = Math.max(0.01, 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2))
        }
        this.face(s.icon, head, this.iconPoint(s), 0.8, 5, grow * pop)
        this.refreshIcon(s)
      }
    }
    // The open card (and one closing): in front of its device, grown out of its button, kept while it is looked at.
    for (const s of this.spots) {
      if (!s.card || !s.card.root.enabled) continue
      const isOpen = this.open === s
      if (!isOpen && !s.anim) continue
      const at = this.cardPoint(s, head)
      let k = 1
      if (s.anim) {
        const u = Math.min(1, (now - s.anim.t0) / (s.anim.opening ? OPEN_SECONDS : CLOSE_SECONDS))
        // Opening springs out a little past full size and settles; closing speeds up into the button.
        const c1 = 1.70158
        k = s.anim.opening ? 1 + (c1 + 1) * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2) : 1 - u * u * u
        const op = s.anim.opening ? 1 - Math.pow(1 - u, 3) : 1 - u * u
        s.anim.items.forEach((c) => (c.opacity = op))
        if (u >= 1) {
          if (!s.anim.opening) s.card.root.enabled = false
          s.anim.items.forEach((c) => (c.opacity = 1))
          s.anim = null
          if (!isOpen) continue
        }
      }
      const from = this.iconPoint(s)
      const pos = from.add(at.sub(from).uniformScale(Math.max(0, Math.min(1, k))))
      // In front of the user, at arm's length like a tablet held in the hands: easy to read and reach.
      this.face(s.card.root, head, pos, s.front ? 1.05 : 0.8, 3.5, Math.max(0.05, 0.12 + 0.88 * k))
      if (!isOpen) continue
      s.card.refresh()
      const to = at.sub(head).normalize()
      if (to.dot(fwd) > Math.cos((32 * Math.PI) / 180)) this.lookedAt = now
      const far = Math.hypot(head.x - at.x, head.z - at.z) > 420
      if (!this.pinned && (now - this.lookedAt > LOOK_AWAY || far)) this.collapse()
    }
    // Notes and the proposal sit where the icon would.
    this.notes = this.notes.filter((n) => {
      if (now > n.until) {
        if (n.obj.enabled) fadeOut(n.obj, this.home, 0.5, () => n.obj.destroy())
        else n.obj.destroy()
        return false
      }
      n.obj.enabled = !quiet
      const at = this.spotFor(n.key, head)
      if (!quiet && at) this.face(n.obj, head, this.iconPoint(at).add(new vec3(0, 3, 0)), 0.8, 4)
      return true
    })
    if (this.proposal && this.proposal.enabled) {
      const key = (this.proposal as any).deviceKey as DeviceKey
      const at = this.spotFor(key, head)
      if (at) this.face(this.proposal, head, this.cardPoint(at, head).add(new vec3(0, CARD_H * 0.6, 0)), 0.8, 3.5)
    }
  }

  // ---- Notes: what the agent or a routine changed --------------------------------------------

  /** Leaves a quiet note at each device that changed. `by`: "Routine · Evening", "You asked". */
  note(keys: DeviceKey[], by: string, detail: string, undo: string | null): void {
    for (const key of keys) {
      if (!this.spots.some((s) => s.key === key)) continue
      for (const n of this.notes.filter((x) => x.key === key)) n.obj.destroy()
      this.notes = this.notes.filter((x) => x.key !== key)
      const o = createChildSceneObjectWithParentLayer(`Note_${key.replace(":", "")}`, this.root)
      const W = undo ? 21 : 16
      const H = 5.6
      makeSurface(o, "Note_Back", {size: new vec2(W, H), pos: new vec3(0, 0, -0.1), radius: H / 2, fill: Palette.surface, border: Palette.edge, borderSize: 0.06})
      const spot = this.spots.find((s) => s.key === key)!
      makeIconBadge(o, "Note_Badge", spot.iconTex, tint(spot.accent, 0.8), 3, new vec3(-W / 2 + 2.4, 0, 0.1))
      const textW = W - 5.2 - (undo ? 6.6 : 0.8)
      const tx = -W / 2 + 4.4 + textW / 2
      makeLabel(o, "Note_By", by, {size: 26, pos: new vec3(tx, 1.05, 0.1), width: textW, color: Palette.textFaint, height: 1.4})
      makeLabel(o, "Note_Detail", detail, {size: 30, pos: new vec3(tx, -1.0, 0.1), width: textW, height: 1.8})
      const n: Note = {key, obj: o, until: getTime() + NOTE_SECONDS, shownAt: getTime()}
      if (undo) {
        const id = `Note_Undo_${key.replace(":", "")}`
        this.home.press(id, new vec3(W / 2 - 3.6, 0, 0.2), 5.6, 3.4, "Undo", undefined, () => {
          sendOut({type: "undo", id: undo})
          n.until = 0
        }, o, 32, () => n.shownAt)
      }
      this.notes.push(n)
      fadeIn(o, this.home, 0.5)
      print(`[Spots] note ${key}: ${by} - ${detail}`)
    }
  }

  // ---- Proposals: a routine waiting for a yes, shown where it acts ----------------------------

  propose(p: {id: string; device: DeviceKey; title: string; detail: string}): void {
    if (this.proposal) this.proposal.destroy()
    const o = (this.proposal = createChildSceneObjectWithParentLayer("Proposal", this.root))
    this.proposalId = p.id
    ;(o as any).deviceKey = this.spots.some((s) => s.key === p.device) ? p.device : "light:0"
    const W = 24
    const H = 10.4
    const shown = getTime()
    makeSurface(o, "Proposal_Back", {size: new vec2(W, H), pos: new vec3(0, 0, -0.2), radius: 2.2, fill: Palette.surface, border: Palette.ok, borderSize: 0.1})
    makeLabel(o, "Proposal_Kind", "New routine?", {size: 26, pos: new vec3(0, H / 2 - 1.6, 0.1), width: W - 3, color: Palette.ok, align: TextAlignment.Center, height: 1.4})
    makeLabel(o, "Proposal_Title", p.title, {size: 38, pos: new vec3(0, H / 2 - 3.6, 0.1), width: W - 3, align: TextAlignment.Center})
    makeLabel(o, "Proposal_Detail", p.detail, {size: 28, pos: new vec3(0, H / 2 - 5.6, 0.1), width: W - 3, color: Palette.textDim, align: TextAlignment.Center})
    const answer = (ok: boolean) => {
      sendOut({type: "proposalAnswer", id: p.id, ok})
      fadeOut(o, this.home, 0.4, () => o.destroy())
      if (this.proposal === o) this.proposal = null
    }
    this.home.press("Proposal_Save", new vec3(-4.6, -H / 2 + 2.2, 0.2), 8.6, 3.4, "Save", undefined, () => answer(true), o, 34, () => shown)
    this.home.press("Proposal_No", new vec3(4.6, -H / 2 + 2.2, 0.2), 8.6, 3.4, "Not now", undefined, () => answer(false), o, 34, () => shown)
    fadeIn(o, this.home, 0.5)
    print(`[Spots] proposal ${p.title}`)
  }

  // ---- Building and placing ------------------------------------------------------------------

  private buildIcon(key: SpotKey, at: vec3 | null, tex: Texture | null, accent: vec4, onOpen: (() => void) | null = null): Spot {
    const id = key.replace(":", "") + (at ? `_${this.spots.filter((x) => x.key === key).length}` : "")
    const o = createChildSceneObjectWithParentLayer(`Spot_${id}`, this.root)
    // A small circle with the device's icon, and its one value just under it, faint.
    // Dim on purpose: on an additive display, dark is see-through.
    makeSurface(o, `Spot_${id}_Back`, {size: new vec2(ICON_D, ICON_D), pos: new vec3(0, 0, -0.1), radius: ICON_D / 2, fill: new vec4(0.07, 0.075, 0.085, 1)})
    const badge = makeIconBadge(o, `Spot_${id}_Badge`, tex, tint(accent, 0.55), ICON_D - 0.5, new vec3(0, 0, 0.1))
    if (!tex && key === "music") makeLabel(o, `Spot_${id}_Glyph`, "♪", {size: 60, pos: new vec3(0, 0, 0.2), width: ICON_D, align: TextAlignment.Center, height: ICON_D})
    const value = makeLabel(o, `Spot_${id}_Value`, "", {size: 42, pos: new vec3(0, -ICON_D / 2 - 1.6, 0.1), width: 8, color: Palette.textDim, align: TextAlignment.Center, height: 2.2})
    const btnObj = createChildSceneObjectWithParentLayer(`Spot_${id}_Open`, o)
    btnObj.getTransform().setLocalPosition(new vec3(0, 0, 0.3))
    const b = btnObj.createComponent(Button.getTypeName()) as Button
    b.setVariant({theme: "System3", shape: "Capsule", style: "Ghost"})
    b.size = new vec3(ICON_D, ICON_D, 1)
    b.initialize()
    const s: Spot = {key, at, pt: null, iconAt: null, drag: null, front: null, room: "", onOpen, lookedUntil: 0, found: false, lostAt: 0, visible: false, anim: null, accent, icon: o, value, badge, card: null, iconTex: tex, inSight: false, shownAt: 0, lastValue: ""}
    const open = () => {
      if (s.drag) return // being moved, not opened
      if (onOpen) onOpen()
      else this.expand(key as DeviceKey, false, s)
    }
    // A quick pinch opens it; pinching and holding picks the circle up to move it, and letting go puts it there.
    let armed = false
    b.onTriggerDown.add((e: any) => {
      armed = getTime() - s.shownAt > 0.4
      s.drag = {interactor: e ? e.interactor : null, downAt: getTime(), on: false}
    })
    const end = (press: boolean) => {
      const d = s.drag
      s.drag = null
      if (d && d.on) this.dropped(s)
      else if (press && armed) {
        playTap()
        open()
      }
      armed = false
    }
    b.onTriggerUp.add(() => end(true))
    b.onTriggerEndOutside.add(() => end(false))
    b.onTriggerCanceled.add(() => end(false))
    // Looking at the circle for a while opens the panel (a bar fills under it); a pinch opens it at once.
    GazeDwell.add(btnObj, ICON_D, ICON_D, open, () => s.shownAt, OPEN_DWELL)
    drawOnTop(o)
    o.enabled = false
    return s
  }

  private refreshIcon(s: Spot): void {
    if (s.key === "camera") {
      if (s.lastValue !== "Live") s.value.text = s.lastValue = "Live"
      return
    }
    const v = glanceText(this.home, s.key)
    if (v === s.lastValue) return
    s.lastValue = v
    s.value.text = v
    s.value.textColorOverride = isActive(this.home, s.key) ? Palette.text : Palette.textDim
  }

  /** A circle was dropped: the relay keeps where in the home layout (a light's fitting by its "at"). */
  private dropped(s: Spot): void {
    const p = s.iconAt
    if (!p) return
    const device = s.key === "camera" ? "frontDoor" : s.key
    sendOut({type: "placeIcon", device, at: [p.x, p.y, p.z], fixture: s.at ? [s.at.x, s.at.y, s.at.z] : undefined})
    print(`[Spots] ${s.key} circle put at [${Math.round(p.x)}, ${Math.round(p.y)}, ${Math.round(p.z)}]`)
  }

  /** Moves a device's circle (all of a light's fittings are separate: this moves the nearest). */
  setIconAt(key: string, at: vec3): void {
    const s = this.spotFor(key as SpotKey, this.head())
    if (s) s.iconAt = at
  }

  /** The icon for a device placed by a point: its own if the Home panel has it, else the nearest one it has. */
  private pointIcon(key: DeviceKey): Texture | null {
    const h = this.home as any
    if (key === "stove") return h.cooktopIcon ?? this.icons.heater
    if (key === "music") return h.speakerIcon ?? null
    if (key === "computer") return h.computerIcon ?? h.plugIcon ?? null
    if (key === "ac") return h.fanIcon ?? null
    return null
  }

    /** The device itself (for sight). */
  private devicePoint(s: Spot): vec3 {
    if (s.at) return s.at.add(new vec3(0, -8, 0))
    if (s.pt) return s.pt
    return this.sourceOf(s.key).shapeCentre.add(this.sourceOf(s.key).shapeFacing.uniformScale(6))
  }

  /** Where its small icon sits: just below a lamp, just above the heater and the oven door. */
  private iconPoint(s: Spot): vec3 {
    if (s.iconAt) return s.iconAt
    if (s.at) return s.at.add(new vec3(0, -16, 0))
    if (s.pt) return s.pt.add(new vec3(0, TOP[s.key] ?? 15, 0))
    const key = s.key
    const src = this.sourceOf(key)
    if (src.flat) return src.shapeCentre.add(new vec3(0, 45, 0)) // floor heating: a little above the floor's middle
    // Out in front of the device's face and above it, so it sits on top rather than inside.
    return src.shapeCentre.add(src.shapeFacing.uniformScale(key === "camera" ? 14 : 20)).add(new vec3(0, key === "oven" ? 40 : key === "fridge" ? 50 : key === "camera" ? 30 : 26, 0))
  }

  /** Where its full card opens: in front of the device, at a comfortable height. */
  private cardPoint(s: Spot, head: vec3): vec3 {
    if (s.front) return s.front
    const key = s.key
    if (s.pt) return s.pt.add(new vec3(0, 30, 0))
    if (s.at) {
      // A lamp is overhead: the card comes partway toward the user, a little above eye level.
      const lamp = s.at
      const to = head.sub(lamp)
      to.y = 0
      const d = to.length
      const toward = d > 1 ? to.normalize().uniformScale(Math.min(140, d * 0.5)) : vec3.zero()
      return new vec3(lamp.x + toward.x, head.y + 12, lamp.z + toward.z)
    }
    const src = this.sourceOf(key)
    if (src.flat) {
      // Floor heating: the card comes up off the floor, partway toward the user, a little below eye level.
      const c = src.shapeCentre, to = head.sub(c)
      to.y = 0
      const toward = to.length > 1 ? to.normalize().uniformScale(Math.min(120, to.length * 0.5)) : vec3.zero()
      return new vec3(c.x + toward.x, head.y - 10, c.z + toward.z)
    }
    return src.shapeCentre.add(src.shapeFacing.uniformScale(16)).add(new vec3(0, key === "oven" ? 26 : key === "fridge" ? 40 : 32, 0))
  }

  private sourceOf(key: SpotKey): SoundSource {
    if (key === "camera") return this.sources.camera!
    return key === "oven" ? this.sources.oven : key === "fridge" ? this.sources.fridge! : this.sources.heater!
  }

  /** Upright, facing the user, about the same apparent size from wherever they stand. */
  private face(obj: SceneObject, eye: vec3, at: vec3, minScale: number, maxScale: number, grow = 1): void {
    const to = eye.sub(at)
    const distance = to.length
    to.y = 0
    const t = obj.getTransform()
    t.setWorldPosition(at)
    if (to.length > 0.001) t.setWorldRotation(quat.lookAt(to.normalize(), vec3.up()))
    t.setWorldScale(vec3.one().uniformScale(Math.max(minScale, Math.min(maxScale, distance / DESIGN)) * grow))
  }

  // ---- Voice ---------------------------------------------------------------------------------

  /** While a device is looked at (no card open), what the user says goes to the agent about it (Spectacles). */
  private listenLooking(): void {
    if (!this.voice.available || this.open) return
    this.voice.stop()
    this.voice.start(
      (text) => {
        if (this.open || !this.gazeKey) return
        print(`[Spots] heard "${text}" looking at ${this.gazeKey}`)
        sendOut({type: "ask", text, focus: this.gazeKey, from: "lens"})
      },
      (on) => (this.talking = on),
    )
  }

  /** While a card is open, what the user says goes to the home's agent, about this device. */
  private listen(s: Spot): void {
    if (!this.voice.available) return
    this.voice.start(
      (text) => {
        if (this.open !== s) return
        print(`[Spots] heard "${text}" at ${s.key}`)
        sendOut({type: "ask", text, focus: s.key, from: "lens"})
      },
      (on) => {
        if (s.card) s.card.listening = on
      },
    )
  }
}

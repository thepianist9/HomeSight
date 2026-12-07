import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {ElementContent, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import type {HomePanel} from "./HomePanel"
import {SmartDevice, stateText} from "./SmartDevices"
import {findMainCamera} from "./Squiggle"
import {firstSurface} from "./RoomSight"
import {Palette, makeIconBadge, makeLabel, makeSurface} from "./UiStyle"

const DESIGN = 70
const FAR = 600
/** The card for choosing a place is this far away when there is no wall to land on. */
const OPEN_AIR = 160
const W = 18
const H = 10

type Marker = {obj: SceneObject; label: ElementContent; id: string; shownAt: number; inSight: boolean}

/**
 * Devices in the room: a small control at each placed device (pinch it to switch), and the card for
 * choosing where a device is. That card goes where the user looks, and stops when they stop.
 */
export class DeviceMarkers {
  /** The device being placed, if any. */
  placing: SmartDevice | null = null

  private root: SceneObject
  private markers: Marker[] = []
  private card: SceneObject
  private cardTitle: ElementContent
  private cardShownAt = 0
  private chasing = true
  private spot = vec3.zero()
  private nextSight = 0
  private done: ((placed: boolean) => void) | null = null

  constructor(private home: HomePanel) {
    this.root = createChildSceneObjectWithParentLayer("DeviceMarkers", home.sceneObject)
    this.buildCard()
    home.devices.onChange.push(() => this.sync())
    this.sync()
  }

  beginPlacing(d: SmartDevice, done: (placed: boolean) => void): void {
    const cam = this.camera()
    if (!cam) return
    this.placing = d
    this.done = done
    this.cardTitle.text = d.name
    this.chasing = true
    this.spot = this.lookedAt(cam)
    this.card.enabled = true
    this.cardShownAt = getTime()
    this.put(this.card, this.spot)
    this.sync()
    print(`[Devices] placing ${d.name}`)
  }

  finish(placed: boolean): void {
    const d = this.placing
    if (!d) return
    this.placing = null
    this.card.enabled = false
    if (placed) this.home.devices.place(d.id, this.spot)
    this.sync()
    print(`[Devices] ${placed ? "placed" : "not placed"} ${d.name}`)
    const done = this.done
    this.done = null
    if (done) done(placed)
  }

  /** Call every frame. `quiet`: an alert, a call or the panel is showing. */
  tick(quiet: boolean): void {
    const cam = this.camera()
    if (!cam) return
    if (this.placing) this.follow(cam)
    const head = cam.getWorldPosition()
    const look = getTime() > this.nextSight
    if (look) this.nextSight = getTime() + 0.3
    for (const m of this.markers) {
      const d = this.home.devices.byId(m.id)
      if (!d || !d.at) continue
      if (look) m.inSight = head.distance(d.at) < FAR && firstSurface(head, d.at) === null
      const on = !quiet && !this.placing && m.inSight
      if (on !== m.obj.enabled) {
        m.obj.enabled = on
        m.shownAt = getTime()
      }
      if (on) this.put(m.obj, d.at)
    }
  }

  private buildCard(): void {
    this.card = createChildSceneObjectWithParentLayer("DevicePlaceCard", this.root)
    makeSurface(this.card, "DevicePlaceCard_Back", {size: new vec2(W, H), pos: new vec3(0, 0, -0.2), radius: 2.2, fill: Palette.surface, border: Palette.edge, borderSize: 0.08})
    this.cardTitle = makeLabel(this.card, "DevicePlaceCard_Title", "", {size: 44, pos: new vec3(0, 3, 0.1), width: W - 2, height: 2.2, align: TextAlignment.Center})
    makeLabel(this.card, "DevicePlaceCard_Hint", "Look at where it is", {size: 32, pos: new vec3(0, 0.8, 0.1), width: W - 2, color: Palette.textDim, align: TextAlignment.Center})
    const at = () => this.cardShownAt
    this.home.press("DevicePlaceHere", new vec3(-2.9, -2.4, 0.2), 10.4, 3.6, "Place here", undefined, () => this.finish(true), this.card, 38, at)
    this.home.press("DevicePlaceCancel", new vec3(5.7, -2.4, 0.2), 5.6, 3.6, "Skip", undefined, () => this.finish(false), this.card, 36, at)
    this.card.enabled = false
  }

  /** One marker for each placed device. */
  private sync(): void {
    const placed = this.home.devices.list.filter((d) => d.at && d !== this.placing)
    for (const m of this.markers) if (!placed.some((d) => d.id === m.id)) m.obj.destroy()
    this.markers = this.markers.filter((m) => placed.some((d) => d.id === m.id))
    for (const d of placed) {
      let m = this.markers.find((x) => x.id === d.id)
      if (!m) this.markers.push((m = this.build(d)))
      m.label.text = `${d.name}  ${stateText(d)}`
    }
  }

  private build(d: SmartDevice): Marker {
    const obj = createChildSceneObjectWithParentLayer(`Device_${d.id}`, this.root)
    const m: Marker = {obj, id: d.id, label: null as any, shownAt: getTime(), inSight: false}
    makeSurface(obj, `Device_${d.id}_Back`, {size: new vec2(16.6, 4.6), pos: new vec3(0, 0, -0.05), radius: 2.3, fill: Palette.surface, border: Palette.edge, borderSize: 0.08})
    makeIconBadge(obj, `Device_${d.id}_Badge`, this.home.deviceIcon(d.kind), this.home.deviceColor(d.kind), 3, new vec3(-6.3, 0, 0.1))
    const id = `DeviceSwitch_${d.id}`
    this.home.press(id, new vec3(1.7, 0, 0.2), 12.4, 3.6, d.name, undefined, () => {
      this.home.devices.toggle(m.id)
      const now = this.home.devices.byId(m.id)
      print(`[Devices] switched ${now ? now.name + " " + stateText(now) : m.id} in the room`)
    }, obj, 34, () => m.shownAt)
    m.label = this.home.labelOf(id)
    obj.enabled = false
    return m
  }

  // ---- Placement -----------------------------------------------------------------------------

  private camera(): Transform | null {
    const c = findMainCamera()
    return c ? c.getTransform() : null
  }

  private lookedAt(cam: Transform): vec3 {
    const from = cam.getWorldPosition()
    const dir = cam.forward.uniformScale(-1)
    const hit = firstSurface(from, from.add(dir.uniformScale(350)), 0)
    const d = hit ? Math.max(45, hit.distance - 8) : OPEN_AIR
    return from.add(dir.uniformScale(d))
  }

  /** Goes to where the user looks; once there it stays still, so it is easy to pinch. */
  private follow(cam: Transform): void {
    const eye = cam.getWorldPosition()
    const want = this.lookedAt(cam)
    const angle = (Math.acos(Math.max(-1, Math.min(1, want.sub(eye).normalize().dot(this.spot.sub(eye).normalize())))) * 180) / Math.PI
    if (angle > 5) this.chasing = true
    if (this.chasing) {
      this.spot = vec3.lerp(this.spot, want, 1 - Math.exp(-6 * getDeltaTime()))
      if (angle < 0.4 && this.spot.distance(want) < 3) this.chasing = false
    }
    this.put(this.card, this.spot)
  }

  private put(obj: SceneObject, at: vec3): void {
    const eye = this.camera()!.getWorldPosition()
    const to = eye.sub(at)
    const distance = to.length
    to.y = 0
    const t = obj.getTransform()
    t.setWorldPosition(at)
    if (to.length > 0.001) t.setWorldRotation(quat.lookAt(to.normalize(), vec3.up()))
    t.setWorldScale(vec3.one().uniformScale(Math.max(0.7, Math.min(5, distance / DESIGN))))
  }
}

import {darkFeed} from "./DarkFeed"
import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {InteractorEvent} from "InteractionKit.lspkg/Core/Interactor/InteractorEvent"
import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {Slider} from "UIKit.lspkg/Scripts/Components/Slider/Slider"
import {RoundedRectangle} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {addContentToElement} from "UIKit.lspkg/Scripts/Components/Content/ElementContentFactory"
import {ElementContent, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import {onDeliberatePress} from "./AlertCard"
import {HomeState, LIGHT_COLORS} from "./HomeState"
import {DeviceKind, SmartDevice, SmartDevices} from "./SmartDevices"
import {DevicePages} from "./DevicePages"
import {DeviceCard} from "./DeviceCard"
import {DeviceMarkers} from "./DeviceMarkers"
import {findMainCamera} from "./Squiggle"
import {firstSurface} from "./RoomSight"
import {Palette, cancelFade, fadeIn, fadeOut, isFading, makeIconBadge, makeLabel, blend, makeSurface, setRestingScale, styleText, tint} from "./UiStyle"

const CARD = 16.2
const GAP = 1
const W = CARD * 2 + GAP
const HEAD = 4.8
const TOP = 19
const LOW = 14.5
const H = HEAD + GAP + TOP + GAP + LOW
/** The oven's row under the four cards, and the fridge's under it. */
const OVEN = 5.2
/** How much the two appliance rows add below the cards. */
const ROWS = 2 * (GAP + OVEN)
const DOTS = 19
const BARS = 16
const BAR_BASE = -2.6
/** The thermostat dial: a ring from 15° (lower left) round the top to 28° (lower right). */
const DIAL_R = 5
const DIAL_CY = 0.5
const DIAL_FROM = 225
const DIAL_SWEEP = 270
const dialAngle = (t: number) => ((DIAL_FROM - (DIAL_SWEEP * (t - 15)) / 13) * Math.PI) / 180
/** Distance the panel and its button are drawn for, cm. */
const DESIGN = 70

/**
 * Smart home controls in four parts: thermostat, lights, humidity monitor and outdoor camera, plus a
 * Devices page for smart devices the user adds and places in the room.
 *
 * A small, dim Home button (just the house symbol) waits in the room, low and a little to the left (inside the display). Pinching it opens the panel
 * ahead of the user; the panel then stays put. Alerts come first: the story closes the panel
 * when one arrives.
 */
@component
export class HomePanel extends BaseScriptComponent {
  @input @allowUndefined homeIcon: Texture
  @input @allowUndefined lightIcon: Texture
  @input @allowUndefined tempIcon: Texture
  @input @allowUndefined humidityIcon: Texture
  @input @allowUndefined closeIcon: Texture
  @input @allowUndefined cameraIcon: Texture
  @input @allowUndefined plugIcon: Texture
  @input @allowUndefined fanIcon: Texture
  @input @allowUndefined blindsIcon: Texture
  /** Icons for the stove top, the audio system and the computer (Assets/Icons/cooktop, speaker, computer). */
  @input @allowUndefined cooktopIcon: Texture
  @input @allowUndefined speakerIcon: Texture
  @input @allowUndefined computerIcon: Texture
  /** Set before build(): the oven's symbol (the oven alert's). */
  ovenIcon: Texture | null = null
  /** Set before build(): the fridge's symbol and colour. */
  fridgeIcon: Texture | null = null
  fridgeColor: vec4 = new vec4(0.55, 0.82, 1, 1)
  @input @allowUndefined @hint("STAND-IN for the outdoor camera: a pre-made clip of an empty porch.") outdoorVideo: Texture

  readonly state = new HomeState()
  readonly devices = new SmartDevices()

  /** While an alert is showing, the Home button stays where it is, so it never comes over the alert. */
  alerting = false
  private alertingBefore = false

  private camT: Transform | null = null
  private chip: SceneObject
  /** The demo's clean slate: the Home button stays hidden. */
  hideButton = false
  private chipButton: Button
  private panel: SceneObject
  private built = false
  private allowed = false
  private openedAt = -1
  private chipShownAt = 0
  private panelFrom: vec3 | null = null
  private lastHead: vec3 | null = null
  private stillSince = 0
  private nextDrift = 0
  private refreshing = false
  private buttons = new Map<string, Button>()
  private sliders: Slider[] = []
  private sliderObjects: SceneObject[] = []
  private lightLabels: ElementContent[] = []
  private cards: SceneObject
  private full: SceneObject
  private pages: DevicePages
  private markers: DeviceMarkers
  private dial: RoundedRectangle[] = []
  private bars: RoundedRectangle[] = []
  private feeds: RoundedRectangle[] = []
  private visitor: Texture | null = null
  private heatLabel: ElementContent
  private humState: ElementContent
  private camLabel: ElementContent
  private fullLabel: ElementContent
  private nextClock = 0
  private ready = false
  private colorRings: RoundedRectangle[] = []
  private allLabel: ElementContent
  private tempNow: ElementContent
  private tempSet: ElementContent
  private dialKnob: RoundedRectangle
  private dialTouch: SceneObject
  private humNow: ElementContent
  private humSet: ElementContent

  onAwake(): void {
    this.createEvent("UpdateEvent").bind(() => this.tick())
  }

  // ---- For the story and tests ---------------------------------------------------------------

  get isOpen(): boolean {
    return this.built && this.panel.enabled && !isFading(this.panel)
  }
  get openButtonObject(): SceneObject {
    return this.chipButton.getSceneObject()
  }
  get openButtonVisible(): boolean {
    return this.built && this.chip.enabled && !isFading(this.chip)
  }
  getButton(id: string): Button | undefined {
    return this.buttons.get(id)
  }
  /** The dial's touch area, and where on the ring temperature `t` is (world). For the preview walk. */
  get dialTarget(): SceneObject | null {
    return this.built ? this.dialTouch : null
  }
  dialPoint(t: number): vec3 {
    const a = dialAngle(t)
    return this.dialTouch.getTransform().getWorldTransform().multiplyPoint(new vec3(DIAL_R * Math.cos(a), DIAL_R * Math.sin(a), 0))
  }
  getSlider(i: number): Slider {
    return this.sliders[i]
  }

  /** Where the controls are now (world cm), for the scripted walk in the preview. */
  controlSpots(): {[id: string]: number[]} {
    const at: {[id: string]: number[]} = {}
    const add = (id: string, p: vec3) => (at[id] = [p.x, p.y, p.z].map((v) => Math.round(v * 10) / 10))
    if (this.openButtonVisible) add("HomeButton", this.openButtonObject.getTransform().getWorldPosition())
    if (this.isOpen) {
      add("HomePanel", this.panel.getTransform().getWorldPosition())
      add("HomeDial_Knob", this.dialKnob.getSceneObject().getTransform().getWorldPosition())
      this.buttons.forEach((b, id) => /^(HomeDevice(?!sOpen)|Device)/.test(id) || add(id, b.getSceneObject().getTransform().getWorldPosition()))
      const t = this.sliderObjects[0].getTransform().getWorldTransform()
      const w = this.sliders[0].size.x
      add("LivingFrom", t.multiplyPoint(new vec3((this.sliders[0].currentValue - 0.5) * w, 0, 0)))
      add("LivingTo", t.multiplyPoint(new vec3(-0.2 * w, 0, 0)))
    }
    return at
  }

  panelRects(add: (o: SceneObject, show: boolean, w: number, h: number) => void): void {
    add(this.chip, this.openButtonVisible, 8, 4)
    add(this.panel, this.isOpen, W / 2 + 1, H / 2 + 1)
  }

  /** The Home button may be shown (after the welcome, when no call is open). */
  setAvailable(on: boolean): void {
    on = on && !this.hideButton
    this.allowed = on
    if (!this.built) return
    if (on && !this.isOpen && !this.openButtonVisible && !this.placing) this.showChip()
    if (!on) {
      fadeOut(this.chip, this, 0.4)
    }
  }

  /** Builds everything. Call once, after the UI font is set. */
  build(): void {
    if (this.built) return
    this.built = true
    this.buildChip()
    this.buildPanel()
    this.markers = new DeviceMarkers(this)
    this.state.onChange.push(() => this.refresh())
    this.devices.onChange.push(() => this.isOpen && this.pages.refresh())
    this.refresh()
    this.ready = true
    this.chip.enabled = false
    this.panel.enabled = false
  }

  open(): void {
    if (!this.built || this.isOpen) return
    fadeOut(this.chip, this, 0.3)
    this.placePanel()
    this.panel.enabled = true
    this.showFull(false)
    this.refresh()
    this.showFeed()
    for (const s of [0.1, 0.6]) {
      const again = this.createEvent("DelayedCallbackEvent")
      again.bind(() => this.isOpen && this.showFeed())
      again.reset(s)
    }
    this.openedAt = getTime()
    // Sliders can't fade, so they appear once the panel has nearly arrived.
    this.sliderObjects.forEach((s) => (s.enabled = false))
    fadeIn(this.panel, this, 0.6)
    this.after(0.35, () => {
      if (this.isOpen) this.sliderObjects.forEach((s) => (s.enabled = true))
    })
    print("[Home] panel_open")
  }

  close(): void {
    if (!this.isOpen) return
    this.sliderObjects.forEach((s) => (s.enabled = false))
    this.pages.hideSliders()
    fadeOut(this.panel, this, 0.5)
    this.playFeed(false)
    print("[Home] panel_close")
    if (this.allowed) this.after(0.5, () => this.allowed && !this.isOpen && !this.placing && this.showChip())
  }

  // ---- Building ------------------------------------------------------------------------------

  private buildChip(): void {
    this.chip = createChildSceneObjectWithParentLayer("HomeButtonRoot", this.sceneObject)
    // Subtle: a small dark circle with only the house symbol (dark is see-through on the display).
    const d = 3.8
    makeSurface(this.chip, "HomeButton_Backdrop", {size: new vec2(d, d), pos: new vec3(0, 0, -0.05), radius: d / 2, fill: new vec4(0.07, 0.075, 0.085, 1), border: Palette.edge, borderSize: 0.05})
    const obj = createChildSceneObjectWithParentLayer("HomeButton", this.chip)
    const b = obj.createComponent(Button.getTypeName()) as Button
    b.setVariant({theme: "System3", shape: "Capsule", style: "Ghost"})
    b.size = new vec3(d, d, 1)
    b.initialize()
    const c = addContentToElement(obj, {leadingIcon: this.homeIcon})
    c.leadingIconSize = d * 0.5
    styleText(c, 0.4)
    this.contentOf.set("HomeButton", c)
    this.chipButton = b
    onDeliberatePress(this.chipButton, () => this.chipShownAt, () => this.open(), 0.4)
  }

  private buildPanel(): void {
    this.panel = createChildSceneObjectWithParentLayer("HomePanelRoot", this.sceneObject)
    const p = this.panel
    let y = H / 2 - HEAD / 2
    makeSurface(p, "HomePanel_Header", {size: new vec2(W, HEAD), pos: new vec3(0, y, -0.2), radius: HEAD / 2, fill: Palette.surface, border: Palette.edge, borderSize: 0.08})
    makeIconBadge(p, "HomePanel_Badge", this.homeIcon, Palette.ok, 3.4, new vec3(-W / 2 + 2.5, y, 0.1))
    makeLabel(p, "HomePanel_Title", "Home", {size: 54, pos: new vec3(-W / 2 + 8.2, y, 0.1), width: 6, height: 2.6})
    this.press("HomeDevicesOpen", new vec3(-1.6, y, 0.2), 7.8, 3.6, "Devices", undefined, () => this.showPage("devices"), p, 38)
    this.press("HomeAllLights", new vec3(7.3, y, 0.2), 7.6, 3.6, "All off", this.lightIcon, () => this.state.setAll(!this.state.anyOn), p, 38)
    this.allLabel = this.contentOf.get("HomeAllLights")!
    this.press("HomeClose", new vec3(W / 2 - 2.5, y, 0.2), 3.6, 3.6, "", this.closeIcon, () => this.close())

    // Four parts: thermostat and lights above, humidity and the outdoor camera below.
    const top = H / 2 - HEAD - GAP
    const cx = (CARD + GAP) / 2
    this.cards = createChildSceneObjectWithParentLayer("HomeCards", p)
    this.buildThermostat(-cx, top - TOP / 2)
    this.buildLights(cx, top - TOP / 2)
    this.buildHumidity(-cx, top - TOP - GAP - LOW / 2)
    this.buildCamera(cx, top - TOP - GAP - LOW / 2)
    this.buildOvenRow(-H / 2 - GAP - OVEN / 2)
    this.buildFridgeRow(-H / 2 - 2 * GAP - OVEN - OVEN / 2)
    this.buildFullCamera(top - (TOP + GAP + LOW) / 2)
    this.pages = new DevicePages(this, p, W, TOP + GAP + LOW, top - (TOP + GAP + LOW) / 2)
    this.ovenPage = new DeviceCard(this, "oven", p, this.ovenIcon ?? null, Palette.oven, {onClose: () => this.showPage("cards")})
    this.ovenPage.root.getTransform().setLocalPosition(new vec3(0, top - (TOP + GAP + LOW) / 2, 0))
    this.ovenPage.root.getTransform().setLocalScale(vec3.one().uniformScale(1.25))
    this.ovenPage.root.enabled = false
    this.fridgePage = new DeviceCard(this, "fridge", p, this.fridgeIcon ?? null, this.fridgeColor, {onClose: () => this.showPage("cards")})
    this.fridgePage.root.getTransform().setLocalPosition(new vec3(0, top - (TOP + GAP + LOW) / 2, 0))
    this.fridgePage.root.getTransform().setLocalScale(vec3.one().uniformScale(1.25))
    this.fridgePage.root.enabled = false
  }

  /** The fridge's row: its temperature and door, Quick cool, and all of its settings. */
  private buildFridgeRow(y: number): void {
    const o = createChildSceneObjectWithParentLayer("HomeFridgeRow", this.cards)
    o.getTransform().setLocalPosition(new vec3(0, y, 0))
    makeSurface(o, "HomeFridgeRow_Back", {size: new vec2(W, OVEN), pos: new vec3(0, 0, -0.2), radius: OVEN / 2, fill: Palette.surface, border: Palette.edge, borderSize: 0.08})
    makeIconBadge(o, "HomeFridgeRow_Badge", this.fridgeIcon, this.fridgeColor, 3, new vec3(-W / 2 + 2.6, 0, 0.1))
    makeLabel(o, "HomeFridgeRow_Title", "Fridge", {size: 44, pos: new vec3(-W / 2 + 7.4, 0, 0.1), width: 5.6, height: 2.2})
    this.fridgeStatus = makeLabel(o, "HomeFridgeRow_Status", "", {size: 34, pos: new vec3(-1.4, 0, 0.1), width: 11, color: Palette.textDim})
    this.press("HomeFridgeQuick", new vec3(6.4, 0, 0.2), 6.6, 3.6, "Quick cool", undefined, () => this.state.setFridgeQuick(!this.state.fridge.quick), o, 30)
    this.fridgeQuick = this.labelOf("HomeFridgeQuick")
    this.press("HomeFridgeMore", new vec3(W / 2 - 3.6, 0, 0.2), 6, 3.6, "More", undefined, () => this.showPage("fridge"), o, 34)
  }

  private fridgePage: DeviceCard
  private fridgeStatus: ElementContent
  private fridgeQuick: ElementContent

  /** The master panel holds every control: the oven's row shows its state, turns it on or off, and opens all of its settings. */
  private buildOvenRow(y: number): void {
    const o = createChildSceneObjectWithParentLayer("HomeOvenRow", this.cards)
    o.getTransform().setLocalPosition(new vec3(0, y, 0))
    makeSurface(o, "HomeOvenRow_Back", {size: new vec2(W, OVEN), pos: new vec3(0, 0, -0.2), radius: OVEN / 2, fill: Palette.surface, border: Palette.edge, borderSize: 0.08})
    makeIconBadge(o, "HomeOvenRow_Badge", this.ovenIcon, Palette.oven, 3, new vec3(-W / 2 + 2.6, 0, 0.1))
    makeLabel(o, "HomeOvenRow_Title", "Oven", {size: 44, pos: new vec3(-W / 2 + 7.4, 0, 0.1), width: 5.6, height: 2.2})
    this.ovenStatus = makeLabel(o, "HomeOvenRow_Status", "", {size: 34, pos: new vec3(-1.4, 0, 0.1), width: 11, color: Palette.textDim})
    this.press("HomeOvenPower", new vec3(6.4, 0, 0.2), 6.6, 3.6, "Turn on", undefined, () => this.state.setOven(!this.state.oven.on), o, 34)
    this.ovenPower = this.labelOf("HomeOvenPower")
    this.press("HomeOvenMore", new vec3(W / 2 - 3.6, 0, 0.2), 6, 3.6, "More", undefined, () => this.showPage("oven"), o, 34)
  }

  private ovenPage: DeviceCard
  private ovenStatus: ElementContent
  private ovenPower: ElementContent

  private card(name: string, title: string, icon: Texture, accent: vec4, x: number, y: number, h: number): SceneObject {
    const o = createChildSceneObjectWithParentLayer(`HomeCard_${name}`, this.cards)
    o.getTransform().setLocalPosition(new vec3(x, y, 0))
    makeSurface(o, `HomeCard_${name}_Back`, {size: new vec2(CARD, h), pos: new vec3(0, 0, -0.2), radius: 2.2, fill: Palette.surface, border: Palette.edge, borderSize: 0.08})
    const wash = makeSurface(o, `HomeCard_${name}_Wash`, {size: new vec2(CARD - 0.5, h - 0.5), pos: new vec3(0, 0, -0.15), radius: 2, fill: tint(accent, 0.05)})
    blend(wash, tint(accent, 0.2), tint(accent, 0.02))
    makeIconBadge(o, `HomeCard_${name}_Badge`, icon, accent, 2.6, new vec3(-CARD / 2 + 2.3, h / 2 - 2.2, 0.1))
    makeLabel(o, `HomeCard_${name}_Title`, title, {size: 40, pos: new vec3(-CARD / 2 + 8.6, h / 2 - 2.2, 0.1), width: 9, height: 2})
    return o
  }

  private buildThermostat(x: number, y: number): void {
    const o = this.card("Thermostat", "Thermostat", this.tempIcon, Palette.oven, x, y, TOP)
    const R = DIAL_R
    const cy = DIAL_CY
    const face = makeSurface(o, "HomeDial_Face", {size: new vec2(8, 8), pos: new vec3(0, cy, -0.05), radius: 4, fill: tint(Palette.oven, 0.1)})
    blend(face, tint(Palette.oven, 0.28), tint(Palette.oven, 0.03), true)
    for (let i = 0; i < DOTS; i++) {
      const a = ((225 - (270 * i) / (DOTS - 1)) * Math.PI) / 180
      this.dial.push(makeSurface(o, `HomeDial_${i}`, {size: new vec2(0.8, 0.8), pos: new vec3(R * Math.cos(a), cy + R * Math.sin(a), 0.05), radius: 0.4, fill: tint(Palette.edge, 0.5)}))
    }
    this.tempSet = makeLabel(o, "HomeTemperature_Set", "", {size: 84, pos: new vec3(0, cy + 0.5, 0.1), width: 8, height: 3, align: TextAlignment.Center})
    this.tempNow = makeLabel(o, "HomeTemperature_Now", "", {size: 30, pos: new vec3(0, cy - 1.9, 0.1), width: 7, color: Palette.textDim, align: TextAlignment.Center})
    // Between − and +: the heating's state; press it to switch the heating off or on (the setting is kept).
    this.press("HomeHeating", new vec3(0, -7, 0.2), 6.4, 3.6, "", undefined, () => this.state.setHeating(!this.state.heatingOn), o, 32)
    this.heatLabel = this.labelOf("HomeHeating")
    // A circular slider: pinch the knob (or anywhere on the ring) and move round to set the heating.
    this.dialKnob = makeSurface(o, "HomeDial_Knob", {size: new vec2(1.7, 1.7), pos: new vec3(0, cy + R, 0.15), radius: 0.85, fill: Palette.text, border: Palette.oven, borderSize: 0.3})
    const touch = global.scene.createSceneObject("HomeDial_Touch")
    touch.setParent(o)
    touch.layer = o.layer
    touch.getTransform().setLocalPosition(new vec3(0, cy, 0.2))
    const collider = touch.createComponent("Physics.ColliderComponent") as ColliderComponent
    const shape = Shape.createBoxShape()
    shape.size = new vec3(2 * R + 2, 2 * R + 2, 1)
    collider.fitVisual = false
    collider.shape = shape
    const dial = touch.createComponent(Interactable.getTypeName()) as Interactable
    const turn = (e: InteractorEvent) => {
      const w = e.interactor.planecastPoint
      if (!w) return
      const p = touch.getTransform().getInvertedWorldTransform().multiplyPoint(w)
      if (p.length < R * 0.35) return
      let a = (Math.atan2(p.y, p.x) * 180) / Math.PI
      if (a < -90) a += 360
      const u = Math.max(0, Math.min(1, (DIAL_FROM - a) / DIAL_SWEEP))
      this.state.setTemperature(15 + 13 * u)
    }
    dial.onTriggerStart.add(turn)
    dial.onDragUpdate.add(turn)
    this.dialTouch = touch
    this.press("HomeTemperatureDown", new vec3(-CARD / 2 + 2.9, -7, 0.2), 3.6, 3.6, "−", undefined, () => this.state.stepTemperature(-1), o)
    this.press("HomeTemperatureUp", new vec3(CARD / 2 - 2.9, -7, 0.2), 3.6, 3.6, "+", undefined, () => this.state.stepTemperature(1), o)
  }

  /** One row per room (press the name to switch, drag to dim), then the colour of all lights. */
  private buildLights(x: number, y: number): void {
    const o = this.card("Lights", "Lights", this.lightIcon, LIGHT_COLORS[0].color, x, y, TOP)
    const left = -CARD / 2 + 0.9
    const right = CARD / 2 - 0.9
    // Four lights fit by packing the rows a little closer.
    const many = this.state.lights.length > 3
    let ry = many ? 4.5 : 3.9
    this.state.lights.forEach((light, i) => {
      const id = `HomeLight_${light.id}`
      this.press(id, new vec3(left + 3.3, ry, 0.2), 6.6, many ? 2.7 : 3.3, light.short, undefined, () => this.state.toggleLight(i), o, 38)
      this.lightLabels.push(this.contentOf.get(id)!)
      const obj = createChildSceneObjectWithParentLayer(`${id}_Slider`, o)
      const sliderW = right - left - 7.3
      obj.getTransform().setLocalPosition(new vec3(right - sliderW / 2, ry, 0.2))
      const s = obj.createComponent(Slider.getTypeName()) as Slider
      s.size = new vec3(sliderW, many ? 2.1 : 2.3, 1)
      ;(s as any).snapToTriggerPosition = true
      s.currentValue = light.on ? light.brightness : 0
      s.initialize()
      s.onValueChange.add((v) => {
        if (!this.refreshing) this.state.setBrightness(i, v)
      })
      const fill: any = s.trackFillVisual
      if (fill) {
        const g = {enabled: true, type: "Linear", start: new vec2(-1, 0), end: new vec2(1, 0), stop0: {color: new vec4(0.5, 0.36, 0.2, 1), percent: 0, enabled: true}, stop1: {color: new vec4(1, 0.86, 0.62, 1), percent: 1, enabled: true}}
        fill.baseType = "Gradient"
        fill.defaultGradient = g
        fill.hoveredGradient = g
        fill.triggeredGradient = g
      }
      this.sliders.push(s)
      this.sliderObjects.push(obj)
      ry -= many ? 3 : 4
    })
    const dot = LIGHT_COLORS.length > 4 ? 2.6 : 3.2
    const step = (right - left - dot) / (LIGHT_COLORS.length - 1)
    LIGHT_COLORS.forEach((c, i) => {
      const at = new vec3(left + dot / 2 + i * step, many ? -7.7 : -7.2, 0)
      this.colorRings.push(makeSurface(o, `HomeColor_${c.id}_Ring`, {size: new vec2(dot + 0.1, dot + 0.1), pos: at.add(new vec3(0, 0, 0.5)), radius: (dot + 0.1) / 2, fill: c.color, border: c.color, borderSize: 0.25}))
      this.press(`HomeColor_${c.id}`, at.add(new vec3(0, 0, 0.2)), dot, dot, " ", undefined, () => this.state.setColor(i), o)
    })
  }

  private buildHumidity(x: number, y: number): void {
    const o = this.card("Humidity", "Humidity", this.humidityIcon, Palette.door, x, y, LOW)
    const left = -CARD / 2 + 0.9
    this.humNow = makeLabel(o, "HomeHumidity_Now", "", {size: 80, pos: new vec3(left + 3.4, 1.9, 0.1), width: 6.6, height: 3})
    this.humState = makeLabel(o, "HomeHumidity_State", "", {size: 32, pos: new vec3(CARD / 2 - 0.9 - 3.6, 1.9, 0.1), width: 7.2, color: Palette.door, align: TextAlignment.Right})
    const bw = (CARD - 1.8) / BARS
    for (let i = 0; i < BARS; i++) {
      const obj = createChildSceneObjectWithParentLayer(`HomeHumidity_Bar${i}`, o)
      const r = obj.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
      r.cornerRadius = 0.2
      r.size = new vec2(bw * 0.6, 1)
      r.backgroundColor = tint(Palette.door, 0.5)
      this.bars.push(r)
      obj.getTransform().setLocalPosition(new vec3(left + bw * (i + 0.5), BAR_BASE, 0.05))
    }
    this.press("HomeHumidityDown", new vec3(left + 1.7, -5.3, 0.2), 3.2, 3.2, "−", undefined, () => this.state.stepHumidity(-1), o)
    this.humSet = makeLabel(o, "HomeHumidity_Set", "", {size: 34, pos: new vec3(0, -5.3, 0.1), width: 6.4, color: Palette.textDim, align: TextAlignment.Center})
    this.press("HomeHumidityUp", new vec3(CARD / 2 - 0.9 - 1.7, -5.3, 0.2), 3.2, 3.2, "+", undefined, () => this.state.stepHumidity(1), o)
  }

  private buildCamera(x: number, y: number): void {
    const o = this.card("Camera", "Outdoor", this.cameraIcon, Palette.door, x, y, LOW)
    this.livePill(o, new vec3(CARD / 2 - 0.9 - 2.3, LOW / 2 - 2.2, 0.1))
    this.feeds.push(this.feed(o, "HomeCamera_Feed", new vec2(12.4, 7.4), new vec3(0, -0.3, 0)))
    this.camLabel = makeLabel(o, "HomeCamera_Label", "", {size: 26, pos: new vec3(0, -3.2, 0.15), width: 11.6, height: 1.4, color: Palette.text})
    // With a live doorbell (the preview's simulated home) the tile is the door's live picture and this calls it.
    this.press("HomeCameraFull", new vec3(0, -5.6, 0.2), 12.4, 2.7, this.onCameraCall ? "Call the door" : "Full view", undefined, () => (this.onCameraCall ? this.onCameraCall() : this.showFull(true)), o, 36)
  }

  private buildFullCamera(y: number): void {
    const h = TOP + GAP + LOW
    this.full = createChildSceneObjectWithParentLayer("HomeCameraFullRoot", this.panel)
    const o = this.full
    o.getTransform().setLocalPosition(new vec3(0, y, 0))
    makeSurface(o, "HomeCameraFull_Back", {size: new vec2(W, h), pos: new vec3(0, 0, -0.2), radius: 2.4, fill: Palette.surface, border: Palette.edge, borderSize: 0.08})
    makeIconBadge(o, "HomeCameraFull_Badge", this.cameraIcon, Palette.door, 3.2, new vec3(-W / 2 + 3, h / 2 - 3, 0.1))
    makeLabel(o, "HomeCameraFull_Title", "Outdoor camera", {size: 46, pos: new vec3(-W / 2 + 12.4, h / 2 - 3, 0.1), width: 14, height: 2.2})
    this.livePill(o, new vec3(W / 2 - 4.4, h / 2 - 3, 0.1))
    this.feeds.push(this.feed(o, "HomeCameraFull_Feed", new vec2(31, 18.6), new vec3(0, 1.6, 0)))
    this.fullLabel = makeLabel(o, "HomeCameraFull_Label", "", {size: 34, pos: new vec3(0, -9.6, 0.15), width: 30, color: Palette.textDim, align: TextAlignment.Center})
    this.press("HomeCameraBack", new vec3(0, -h / 2 + 3.4, 0.2), 10, 4, "Back", undefined, () => this.showFull(false), o)
    o.enabled = false
  }

  private livePill(o: SceneObject, pos: vec3): void {
    const live = makeSurface(o, "HomeCamera_Live", {size: new vec2(4.6, 1.9), pos, radius: 0.95, fill: tint(Palette.live, 0.3), border: tint(Palette.live, 0.9), borderSize: 0.1})
    makeLabel(live.getSceneObject(), "HomeCamera_LiveText", "●  LIVE", {size: 26, pos: new vec3(0, 0, 0.1), width: 4.4, align: TextAlignment.Center})
  }

  private feed(parent: SceneObject, name: string, size: vec2, pos: vec3): RoundedRectangle {
    const obj = createChildSceneObjectWithParentLayer(name, parent)
    obj.getTransform().setLocalPosition(pos)
    const r = obj.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
    r.size = size
    r.cornerRadius = 1
    r.useTexture = true
    if (this.outdoorVideo) r.texture = this.outdoorVideo
    r.border = true
    r.borderSize = 0.12
    r.borderColor = Palette.edge
    return r
  }

  private showFull(on: boolean): void {
    this.showPage(on ? "camera" : "cards")
    print(`[Home] camera_${on ? "full" : "back"}`)
  }

  showPage(page: "cards" | "camera" | "devices" | "add" | "oven" | "fridge"): void {
    this.full.enabled = page === "camera"
    if (this.ovenPage) {
      this.ovenPage.root.enabled = page === "oven"
      this.ovenPage.shownAt = getTime()
    }
    if (this.fridgePage) {
      this.fridgePage.root.enabled = page === "fridge"
      this.fridgePage.shownAt = getTime()
    }
    this.cards.enabled = page === "cards"
    this.pages.show(page)
    if (page === "camera") this.showFeed()
  }

  /** Closes the panel and asks where in the room the device is. */
  placeDevice(d: SmartDevice): void {
    this.close()
    this.markers.beginPlacing(d, () => {
      if (this.allowed && !this.isOpen && !this.openButtonVisible) this.showChip()
    })
  }

  get placing(): boolean {
    return this.built && !!this.markers.placing
  }

  deviceIcon(kind: DeviceKind): Texture | null {
    return {lamp: this.lightIcon, plug: this.plugIcon, fan: this.fanIcon, blinds: this.blindsIcon}[kind] ?? null
  }

  deviceColor(kind: DeviceKind): vec4 {
    return {lamp: Palette.oven, plug: Palette.ok, fan: Palette.door, blinds: Palette.textDim}[kind]
  }

  /** Set before build(): the camera tile's button opens a two-way call with the door instead of the full view. */
  onCameraCall: (() => void) | null = null

  /** The camera tile is on screen (the panel is open on its cards). */
  get cameraShowing(): boolean {
    return this.built && this.isOpen && this.cards.enabled
  }

  /** Where the panel is, for things that open in its place. */
  get worldPosition(): vec3 {
    return this.panel.getTransform().getWorldPosition()
  }

  /** A frame of the door's live camera, for the camera tile and the full view. */
  liveFeed(tex: Texture): void {
    if (!this.isOpen) return
    this.feeds.forEach((f) => (f.texture = tex))
  }

  /** Someone is at the door: the outdoor camera shows them (the doorbell camera's clip). */
  setVisitor(video: Texture | null): void {
    if (this.visitor === video) return
    this.visitor = video
    if (this.isOpen) this.showFeed()
  }

  /** A rectangle keeps the picture it had when it was first shown, so it is set again whenever the panel is open. */
  /** Demo with the real doorbell phone: the tile shows only its live picture (dark until it arrives). */
  static liveOnly = false

  private showFeed(): void {
    if (HomePanel.liveOnly) {
      this.feeds.forEach((f) => (f.texture = darkFeed()))
      return
    }
    const t = this.visitor ?? this.outdoorVideo
    if (t)
      this.feeds.forEach((f) => {
        f.texture = t
        const v = f.getSceneObject().getComponent("Component.RenderMeshVisual") as RenderMeshVisual
        if (v && v.mainMaterial && (v.mainMaterial.mainPass as any).backgroundTexture !== undefined) (v.mainMaterial.mainPass as any).backgroundTexture = t
      })
    this.playFeed(true)
    print(`[Home] camera shows ${this.visitor ? "visitor" : "porch"}`)
  }

  private playFeed(on: boolean): void {
    const t = this.visitor ?? this.outdoorVideo
    const control = t && (t.control as VideoTextureProvider)
    if (!control || !control.play) return
    try {
      if (on && control.getStatus() !== VideoStatus.Playing) control.play(-1)
      else if (!on && !this.visitor) control.pause()
    } catch (e) {
      print(`[Home] camera: ${e}`)
    }
  }

  private contentOf = new Map<string, ElementContent>()

  labelOf(id: string): ElementContent {
    return this.contentOf.get(id)!
  }

  press(id: string, pos: vec3, w: number, h: number, label: string, icon: Texture | undefined, fn: () => void, parent = this.panel, textSize = 46, shownAt: () => number = () => -1): Button {
    const b = this.button(parent, id, pos, w, h, label, icon, false, textSize)
    onDeliberatePress(b, () => Math.max(this.openedAt, shownAt()), fn, 0.6)
    this.buttons.set(id, b)
    return b
  }

  private button(parent: SceneObject, id: string, pos: vec3, w: number, h: number, label: string, icon: Texture | undefined, primary: boolean, textSize = 46): Button {
    const obj = createChildSceneObjectWithParentLayer(id, parent)
    obj.getTransform().setLocalPosition(pos)
    const b = obj.createComponent(Button.getTypeName()) as Button
    b.setVariant({theme: "System3", shape: "Capsule", style: primary ? "Primary" : "Secondary"})
    b.size = new vec3(w, h, 1)
    b.initialize()
    const c = addContentToElement(obj, label ? {text: label, textSize: label.length === 1 ? 64 : textSize, leadingIcon: icon, spacing: 0.5} : {leadingIcon: icon})
    if (icon) c.leadingIconSize = h * 0.44
    styleText(c, 0.4)
    this.contentOf.set(id, c)
    return b
  }

  // ---- State -> view -------------------------------------------------------------------------

  private refresh(): void {
    if (this.built && this.ready && !this.panel.enabled) return
    const s = this.state
    this.refreshing = true
    s.lights.forEach((l, i) => {
      this.lightLabels[i].text = l.on ? l.short : `${l.short} off`
      const v = l.on ? l.brightness : 0
      if (!this.sliders[i].isDragging && Math.abs(this.sliders[i].currentValue - v) > 0.005) this.sliders[i].updateCurrentValue(v, false)
    })
    this.refreshing = false
    this.colorRings.forEach((r, i) => {
      const on = i === s.colorIndex
      r.borderColor = on ? Palette.text : tint(LIGHT_COLORS[i].color, 0.6)
      r.backgroundColor = tint(LIGHT_COLORS[i].color, on ? 0.9 : 0.45)
    })
    this.allLabel.text = s.anyOn ? "All off" : "All on"
    const ov = s.oven
    const two = (n: number) => (n < 10 ? "0" : "") + n
    const left = Math.ceil(ov.left)
    this.ovenStatus.text = !ov.on
      ? `Off${ov.temp > 40 ? ` · ${Math.round(ov.temp)}°` : ""}`
      : `${Math.round(ov.temp)}° of ${ov.target}°${left > 0 ? ` · ${Math.floor(left / 60)}:${two(left % 60)}` : ov.preheated ? " · Ready" : ""}`
    this.ovenPower.text = ov.on ? "Turn off" : "Turn on"
    if (this.ovenPage && this.ovenPage.root.enabled) this.ovenPage.refresh()
    const fr = s.fridge
    this.fridgeStatus.text = fr.door ? `Door open · ${fr.temp.toFixed(1)}°` : `${fr.temp.toFixed(1)}° of ${fr.target}°${fr.quick ? " · Quick" : ""}`
    this.fridgeQuick.text = fr.quick ? "Stop quick" : "Quick cool"
    if (this.fridgePage && this.fridgePage.root.enabled) this.fridgePage.refresh()
    this.tempNow.text = `now ${s.temperature.toFixed(1)}°`
    this.tempSet.text = `${s.targetTemperature.toFixed(1)}°`
    const ka = dialAngle(s.targetTemperature)
    this.dialKnob.getSceneObject().getTransform().setLocalPosition(new vec3(DIAL_R * Math.cos(ka), DIAL_CY + DIAL_R * Math.sin(ka), 0.15))
    this.heatLabel.text = !s.heatingOn ? "Off" : s.heating ? "Heating" : "Steady"
    // The dial fills to the setting; the part the room still has to reach glows brighter.
    const at = (t: number) => ((t - 15) / 13) * (DOTS - 1)
    this.dial.forEach((d, i) => {
      const u = i / (DOTS - 1)
      const c = new vec4(0.55 + 0.45 * u, 0.85 - 0.2 * u, 1 - 0.6 * u, 1)
      const lit = i <= at(s.targetTemperature) + 0.01
      d.backgroundColor = lit ? tint(c, i > at(s.temperature) ? 1 : 0.65) : tint(Palette.edge, 0.4)
    })
    this.humNow.text = `${Math.round(s.humidity)}%`
    this.humSet.text = `Set ${s.targetHumidity}%`
    this.humState.text = s.humidity < 35 ? "Too dry" : s.humidity > 58 ? "Too humid" : "Comfortable"
    const past = s.humidityHistory
    this.bars.forEach((b, i) => {
      const v = past[past.length - BARS + i] ?? past[0] ?? s.humidity
      const h = Math.max(0.4, Math.min(3, (v - 30) * 0.1))
      b.size = new vec2(b.size.x, h)
      b.backgroundColor = tint(Palette.door, i === BARS - 1 ? 0.95 : 0.3 + (0.3 * i) / BARS)
      const tr = b.getSceneObject().getTransform()
      const p = tr.getLocalPosition()
      tr.setLocalPosition(new vec3(p.x, BAR_BASE + h / 2 - 0.2, p.z))
    })
  }

  // ---- Placement -----------------------------------------------------------------------------

  private camera(): Transform | null {
    if (!this.camT) {
      const cam = findMainCamera()
      if (cam) this.camT = cam.getTransform()
    }
    return this.camT
  }

  private flatForward(cam: Transform): vec3 {
    const f = cam.forward.uniformScale(-1)
    f.y = 0
    return f.length > 0.001 ? f.normalize() : new vec3(0, 0, -1)
  }

  private put(obj: SceneObject, dir: vec3, distance: number, drop: number): vec3 {
    const eye = this.camera()!.getWorldPosition()
    const from = eye.add(new vec3(0, -drop, 0))
    const wall = firstSurface(from, from.add(dir.uniformScale(distance + 40)), 0)
    const d = wall ? Math.max(45, Math.min(distance, wall.distance - 20)) : distance
    const tr = obj.getTransform()
    tr.setWorldPosition(from.add(dir.uniformScale(d)))
    tr.setWorldRotation(quat.lookAt(dir.uniformScale(-1), vec3.up()))
    cancelFade(obj, this)
    tr.setWorldScale(vec3.one().uniformScale(d / DESIGN))
    setRestingScale(obj, tr.getLocalScale())
    return eye
  }

  private placePanel(): void {
    const cam = this.camera()
    if (!cam) return
    // At arm's length and a little below the eyes, like a tablet held in the hands (not in front of the face).
    this.panelFrom = this.put(this.panel, this.flatForward(cam), 66, 16)
    this.panel.getTransform().setWorldScale(this.panel.getTransform().getWorldScale().uniformScale(0.82))
    // The oven's and fridge's rows make it taller: the same height in view as before, centred where it was.
    const k = H / (H + ROWS)
    const tr = this.panel.getTransform()
    const sc = tr.getWorldScale().uniformScale(k)
    tr.setWorldScale(sc)
    setRestingScale(this.panel, tr.getLocalScale())
    tr.setWorldPosition(tr.getWorldPosition().add(new vec3(0, (ROWS / 2) * sc.y, 0)))
  }

  private showChip(): void {
    const cam = this.camera()
    if (!cam) return
    // Low and to the left, clear of the device circles in the middle of the view.
    const dir = quat.angleAxis((13 * Math.PI) / 180, vec3.up()).multiplyVec3(this.flatForward(cam))
    this.put(this.chip, dir, 85, 32)
    this.chip.enabled = true
    this.chipShownAt = getTime()
    fadeIn(this.chip, this, 1)
  }

  private tick(): void {
    if (!this.built) return
    const now = getTime()
    if (now > this.nextDrift) {
      this.nextDrift = now + 2
      this.state.drift()
    }
    if (this.isOpen && now > this.nextClock) {
      this.nextClock = now + 0.5
      const d = new Date()
      const two = (n: number) => (n < 10 ? "0" : "") + n
      const t = `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
      const what = this.visitor ? "Someone at the door" : "No one at the door"
      this.camLabel.text = t
      this.fullLabel.text = `${what}   ${t}`
    }
    this.devices.tick()
    this.pages.tick()
    // Alerts come first: choosing a place stops, and the controls in the room make way.
    // An alert that was already showing when placing began does not stop it; a new one does.
    if (this.placing && ((this.alerting && !this.alertingBefore) || !this.allowed)) this.markers.finish(false)
    this.alertingBefore = this.alerting
    this.markers.tick(this.alerting || this.panel.enabled || !this.allowed)
    const cam = this.camera()
    if (!cam) return
    const head = cam.getWorldPosition()
    if (!this.lastHead || head.distance(this.lastHead) > 15) {
      this.lastHead = head
      this.stillSince = now
    }
    // Left behind: the panel closes, and the button comes along once the user stops.
    if (this.isOpen && this.panelFrom && head.distance(this.panelFrom) > 200) this.close()
    // The button, or an open panel, is lost once it's beside, behind, too near or at the wrong height
    // for where the user now is: after a short pause it's brought back in front of them.
    const still = now - this.stillSince > 1.5
    if (!this.lost(cam, this.isOpen ? this.panel : this.chip, this.isOpen ? 50 : 28, this.isOpen ? 6 : 22)) this.lostSince = now
    if (!still || this.alerting || now - this.lostSince < 2) return
    this.lostSince = now
    if (this.isOpen) {
      if (![...this.sliders, ...this.pages.sliders].some((s) => s.isDragging)) this.placePanel()
    } else if (this.allowed && this.openButtonVisible) this.showChip()
  }

  private lostSince = 0

  private lost(cam: Transform, obj: SceneObject, degrees: number, drop: number): boolean {
    const to = obj.getTransform().getWorldPosition().sub(cam.getWorldPosition())
    const height = to.y + drop
    to.y = 0
    if (to.length < 35 || to.length > 150 || Math.abs(height) > 22) return true
    return to.normalize().dot(this.flatForward(cam)) < Math.cos((degrees * Math.PI) / 180)
  }

  private after(seconds: number, fn: () => void): void {
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(fn)
    ev.reset(seconds)
  }
}

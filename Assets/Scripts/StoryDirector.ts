import {reportSfx} from "./SfxLog"
import {SoundSource} from "./SoundSource"
import {AlertCard} from "./AlertCard"
import {CameraCallScreen} from "./CameraCallScreen"
import {EdgeIndicator} from "./EdgeIndicator"
import {FollowInFront} from "./FollowInFront"
import {AnchoredPanel} from "./AnchoredPanel"
import {findMainCamera} from "./Squiggle"
import {Palette, isFading, playTap, setRestingScale, setTapSound, setUiFont} from "./UiStyle"
import {showIntro} from "./Intro"
import {enableRoomMesh} from "./RoomSight"
import {HomePanel} from "./HomePanel"
import {DeviceSpots, FRIDGE_COLOR} from "./DeviceSpots"
import {GazeDwell} from "./GazeDwell"

const DOOR_COLOR = Palette.door
/** How far in front of the eyes the house-sound alert floats, cm. */
const HOUSE_CARD_CM = 85
const OVEN_COLOR = Palette.oven
/** Snow and the heater: a cold blue for the weather, the heater's own colour on its outline. */
const SNOW_COLOR = new vec4(0.7, 0.86, 1.0, 1.0)
/** The white cube beside the oven is the fridge (its middle, lens cm; home.json can move it). */
const FRIDGE_AT = new vec3(470, -110, -61)
/** What "turn on the heater" sets the heating to. */
/** How far the oven card stands out from the oven door, cm, so it never cuts into the worktop. */
const OVEN_CARD_OUT = 22
const HEATER_ON_TEMPERATURE = 22

export type StoryEvent = {name: string; t: number}

type DoorPhase = "idle" | "ringing" | "call" | "coming" | "done"

/**
 * STAND-IN: a scripted story on a timer replaces real smart-home events and sound recognition.
 *
 *  ~5 s   the doorbell rings at the front door (notification + edge squiggles toward the door)
 *         -> pinch card -> View camera feed / Cancel -> call screen with the driver
 *         -> "Reply" ("I'm coming, give me a minute"): the driver answers, then the squiggles guide him to the door.
 *            Walking away fades the call screen; arriving at the door opens it.
 *  house sounds: knock (front door), door opening (front door), footsteps (hallway floor)
 *  ~45 s  the oven finishes in the kitchen (notification + edge squiggles toward the kitchen)
 *         -> Cancel, or walking to the kitchen, clears it.
 *
 * Back where he was sitting after collecting the food, he says it is too cold (the Home panel has the heating).
 *
 * Every alert fades away once it has been attended to (a button, or walking to it).
 * Alerts live in the room at their source (the door, the oven), never on the screen;
 * only the edge squiggles follow the view, to point at sources that are out of sight.
 */
@component
export class StoryDirector extends BaseScriptComponent {
  static instance: StoryDirector | null = null

  @input frontDoor: SceneObject
  @input hallwayFloor: SceneObject
  @input oven: SceneObject
  @input doorbellCard: SceneObject
  @input ovenCard: SceneObject
  @input callScreen: SceneObject
  @input edgeIndicator: SceneObject

  @input
  @allowUndefined
  @hint("Smart home controls (HomePanel).")
  homePanel: SceneObject

  @input doorbellSound: AudioTrackAsset
  @input knockSound: AudioTrackAsset
  @input doorOpenSound: AudioTrackAsset
  @input footstepsSound: AudioTrackAsset
  @input ovenSound: AudioTrackAsset
  @input alertChime: AudioTrackAsset

  @input @allowUndefined @hint("Said on reaching the front door.") thankYouVoice: AudioTrackAsset
  @input @allowUndefined @hint("Said back at the couch, after collecting the food.") tooColdVoice: AudioTrackAsset

  @input @allowUndefined viewCameraIcon: Texture
  @input @allowUndefined @hint("Stand-in heater (a SoundSource): the snow alert waits there.") heater: SceneObject
  @input @allowUndefined snowIcon: Texture
  @input @allowUndefined heaterIcon: Texture
  @input @allowUndefined cancelIcon: Texture

  @input
  @allowUndefined
  @hint("Font for all panel text (a sturdy, legible sans).")
  uiFont: Font

  @input
  @allowUndefined
  @hint("Soft tap played when a button press is accepted.")
  tapSound: AudioTrackAsset

  @input
  @hint("Show the short welcome before the first alert.")
  showWelcome: boolean = true

  @input
  @hint("Seconds after start when the doorbell rings.")
  doorbellAt: number = 7

  @input
  @hint("Seconds after start when the oven is done.")
  ovenAt: number = 45

  @input
  @hint("House sounds start after the call; this is the latest they start (seconds after start).")
  houseSoundsLatestAt: number = 30

  @input
  @hint("Seconds each house-sound squiggle stays (1 to 2 s per the brief).")
  houseSoundSeconds: number = 1.6

  @input
  @hint("Horizontal distance (cm) at which he has reached the front door.")
  doorArriveDistance: number = 70

  @input
  @hint("Horizontal distance (cm) at which he has reached the oven.")
  ovenArriveDistance: number = 140


  private door: SoundSource
  private hall: SoundSource
  private ovenSrc: SoundSource
  private doorCard: AlertCard
  private ovenAlert: AlertCard
  private call: CameraCallScreen
  private edge: EdgeIndicator
  private chime: AudioComponent
  private camT: Transform | null = null
  private startTime = 0
  private houseSoundsStarted = false
  private doorOpened = false
  private doorPhase: DoorPhase = "idle"
  private ovenActive = false
  private ringFrom: vec3 | null = null
  private arrivedDoorAt = -1
  private collectedFoodAt = -1
  private backAt = -1
  private saidCold = false
  private settledAt = -1
  private ovenRung = false
  /** PREVIEW ONLY: the walk rings the doorbell when its user has settled down, not a timer. */
  private paced = false
  /** The simulated home (HomeSim) is connected and its sensors drive the story. */
  private sensorsDrive = false
  private wasPaced = false
  private voice: AudioComponent
  private doorAnchor: AnchoredPanel
  private ovenAnchor: AnchoredPanel
  private callAnchor: AnchoredPanel
  private home: HomePanel | null = null
  private heaterSrc: SoundSource | null = null
  /** The fridge's stand-in, made at runtime from the heater's (placed by home.json, or under the counter by the oven). */
  private fridgeSrc: SoundSource | null = null
  private snowCard: SceneObject | null = null
  private snowAlert: AlertCard | null = null
  private snowAnchor: AnchoredPanel | null = null
  private snowActive = false

  /** Everything that happened, for tests and debugging. */
  readonly log: StoryEvent[] = []

  onAwake(): void {
    StoryDirector.instance = this
    this.createEvent("OnStartEvent").bind(() => this.onStart())
    this.createEvent("UpdateEvent").bind(() => {
      if (this.edge && this.home) this.edge.raised = this.home.isOpen
      this.watchMovement()
      this.watchSnowWindow()
      if (this.demo && getTime() > this.overRoomAt) {
        this.overRoomAt = getTime() + 0.5
        this.keepUiOverRoom()
      }
      // Hands-free pressing, everywhere except under the doorbell call.
      if (this.call) {
        GazeDwell.pause(this.call.isOpen)
        GazeDwell.tick()
      }
      // The quiet layer: device icons and their controls; alerts, the call and the home panel come first.
      if (this.spots && this.home) this.spots.tick(this.home.alerting || this.home.isOpen || this.home.placing || this.call.isOpen)
    })
    this.createEvent("OnDestroyEvent").bind(() => {
      if (StoryDirector.instance === this) StoryDirector.instance = null
    })
  }

  // ---- Read-only state for tests -------------------------------------------------------------

  get elapsed(): number {
    return getTime() - this.startTime
  }
  get doorSource(): SoundSource {
    return this.door
  }
  get hallSource(): SoundSource {
    return this.hall
  }
  get ovenSource(): SoundSource {
    return this.ovenSrc
  }
  get doorbellAlert(): AlertCard {
    return this.doorCard
  }
  get ovenAlertCard(): AlertCard {
    return this.ovenAlert
  }
  get callScreenComponent(): CameraCallScreen {
    return this.call
  }
  get edgeIndicatorComponent(): EdgeIndicator {
    return this.edge
  }
  get homePanelComponent(): HomePanel | null {
    return this.home
  }
  get currentDoorPhase(): string {
    return this.doorPhase
  }
  hasEvent(name: string): boolean {
    return this.log.some((e) => e.name === name)
  }

  get isOvenActive(): boolean {
    return this.ovenActive
  }

  get isSnowActive(): boolean {
    return this.snowActive
  }

  get snowAlertCard(): AlertCard | null {
    return this.snowAlert
  }

  /** Where the open alert's buttons are (world cm), for the preview walk. */
  alertSpots(): {[id: string]: number[]} {
    const at: {[id: string]: number[]} = {}
    if (this.snowActive && this.snowAlert) {
      for (const id of ["SnowHeaterButton", "SnowLaterButton"]) {
        const b = this.snowAlert.getOptionButton(id)
        if (b && b.getSceneObject().isEnabledInHierarchy) {
          const p = b.getSceneObject().getTransform().getWorldPosition()
          at[id] = [p.x, p.y, p.z].map((v) => Math.round(v * 10) / 10)
        }
      }
    }
    return at
  }

  /** The device stand-ins by their id in the simulated home (HomeSim/home.json). */
  sourceFor(id: string): SoundSource | null {
    const all: {[id: string]: SoundSource | null} = {frontDoor: this.door, hallway: this.hall, oven: this.ovenSrc, heater: this.heaterSrc, fridge: this.fridgeSrc}
    return all[id] ?? null
  }

  get isSensorDriven(): boolean {
    return this.sensorsDrive
  }

  /** PREVIEW: the doorbell camera call is showing (it asks the simulated home for the live camera). */
  /** Push to talk is held on the doorbell call. */
  get callTalking(): boolean {
    return !!this.call && this.call.isTalking
  }

  get callOpen(): boolean {
    return !!this.call && this.call.isOpen
  }

  /** PREVIEW: a frame from the simulated home's live doorbell camera. */
  liveFrame(tex: Texture): void {
    if (this.call) this.call.showLive(tex)
  }

  /** The simulated home is connected: from now on its sensors say when things happen, not the built-in timer. */
  useSensors(): void {
    if (this.sensorsDrive || this.doorPhase !== "idle") return
    this.sensorsDrive = true
    this.paced = this.wasPaced = true
    this.record("home_sensors")
  }

  /** A reading from a sensor in the home (simulated by HomeSim). Readings that make no sense right now are ignored. */
  sensor(m: {id: string; kind: string; device?: string | null; event?: string; value?: number; alertBelow?: number | null}): void {
    if (!this.sensorsDrive) return
    if (m.kind === "button" && m.device === "frontDoor" && m.event === "pressed") {
      const inCall = this.call.isOpen && !isFading(this.callScreen)
      if ((this.doorPhase === "idle" || this.doorPhase === "done") && !inCall) {
        this.ringDoorbell()
      }
    } else if (m.kind === "timer" && m.device === "oven" && m.event === "done") {
      // One alert at a time: it waits while the front door is busy.
      this.maybeOvenDone()
    } else if (m.kind === "temperature" && typeof m.value === "number") {
      this.record(`outdoor_${m.value}`)
      if (typeof m.alertBelow === "number" && m.value < m.alertBelow) this.snowFalls()
    }
  }

  /** PREVIEW: recording the pitch (alerts wait to be attended to by hand). Set with discover:1/2. */
  demo = false
  private overRoomAt = 0
  private uiRoots: SceneObject[] | null = null

  /** Demo: panels and alerts are drawn over the room, never hidden behind a worktop or a wall. */
  private keepUiOverRoom(): void {
    if (!this.uiRoots) {
      const names = ["Alerts UI", "DeviceSpots"]
      const found: SceneObject[] = []
      const walk = (o: SceneObject) => {
        if (names.indexOf(o.name) >= 0) found.push(o)
        else for (let i = 0; i < o.getChildrenCount(); i++) walk(o.getChild(i))
      }
      for (let i = 0; i < global.scene.getRootObjectsCount(); i++) walk(global.scene.getRootObject(i))
      if (this.homePanel) found.push(this.homePanel)
      if (this.callScreen) found.push(this.callScreen)
      this.uiRoots = found
    }
    const over = (o: SceneObject) => {
      if (!o.enabled) return
      for (const t of ["Component.RenderMeshVisual", "Component.Image"]) {
        for (const v of (o as any).getComponents(t) as any[]) {
          const m = v.mainMaterial as Material
          if (m && m.mainPass.depthTest) m.mainPass.depthTest = false
          const r = v.getRenderOrder()
          if (r < 4000) v.setRenderOrder(4000 + r)
        }
      }
      for (const t of o.getComponents("Component.Text") as Text[]) {
        t.depthTest = false
        // Words above every shape: with depth off, draw order alone decides what is on top.
        const r = t.getRenderOrder()
        if (r < 4000) t.setRenderOrder(4600 + r)
      }
      for (let i = 0; i < o.getChildrenCount(); i++) over(o.getChild(i))
    }
    for (const r of this.uiRoots) over(r)
    // Alerts waiting on the way to their device (or the call from afar) stay at arm's length.
    const near = (o: SceneObject) => {
      const ap = o.getComponent(AnchoredPanel.getTypeName()) as AnchoredPanel
      if (ap && ap.wayDistance > 95) ap.wayDistance = 95
      for (let i = 0; i < o.getChildrenCount(); i++) near(o.getChild(i))
    }
    for (const r of this.uiRoots) near(r)
  }

  /** Remote control (PreviewLink). Commands that make no sense right now are ignored. */
  command(name: string): void {
    const inCall = this.call.isOpen && !isFading(this.callScreen)
    // "snowAt:x,y,z": the weather alert waits until the user looks toward that point (a window), then shows there.
    if (name.startsWith("snowAt:")) {
      const v = name.slice(7).split(",").map(Number)
      if (v.length === 3 && v.every((x) => isFinite(x))) this.snowWaitsAt = new vec3(v[0], v[1], v[2])
      return
    }
    switch (name) {
      case "ring":
        if ((this.doorPhase === "idle" || this.doorPhase === "done") && !inCall) this.ringDoorbell()
        break
      // House sounds, made by hand (the visitor knocking, the door, someone walking in).
      case "knock":
        this.houseSound("knock", this.door, this.knockSound, this.houseSoundSeconds)
        break
      case "doorOpen":
        // Asked for by hand (preview): it can happen again, not just once per story.
        this.doorOpened = false
        this.openDoor()
        break
      case "footsteps":
        this.houseSound("footsteps", this.hall, this.footstepsSound, Math.max(this.houseSoundSeconds, 2))
        break
      case "paced":
        if (this.doorPhase === "idle") this.paced = this.wasPaced = true
        break
      case "callDoor":
        this.callFromHome()
        break
      case "view":
        this.viewCamera()
        break
      case "reply":
        if (inCall) this.call.reply()
        break
      case "end":
        if (inCall) this.endCall()
        break
      case "cancel":
        if (this.doorPhase === "ringing") this.cancelDoorbell()
        break
      case "oven":
        this.ovenDone()
        break
      case "doorDone":
        // The visitor has been dealt with: nothing more points to the door.
        this.doorPhase = "done"
        this.doorCard.dismiss()
        this.door.setAlerting(false)
        this.edge.removeTarget(this.door)
        this.home?.setAvailable(true)
        break
      case "doorLeftOpen":
        // STAND-IN for a door contact sensor: the front door has been open a while. Silent, so it matters.
        this.record("door_left_open")
        this.showHouseAlert("left_open", 0)
        break
      case "doorClosed":
        this.record("door_closed")
        this.door.emit("door_closed", this.doorOpenSound, 1.5)
        this.showHouseAlert("closed", 3, false)
        break
      case "snow":
        this.snowFalls()
        break
      case "heaterOn":
        if (this.snowActive) this.heaterOn()
        break
      case "ovenCancel":
        if (this.ovenActive) this.cancelOven()
        break
      case "intro": {
        // Shows the welcome again (for recording the opening shot without reloading the lens).
        const cam = findMainCamera()
        if (cam) showIntro(this, this.sceneObject, cam.getTransform(), this.doorIconForIntro(), {appearAt: 0.8, holdSeconds: 6})
        break
      }
      case "panelOpen":
        if (!inCall) this.home?.open()
        break
      case "panelClose":
        this.home?.close()
        break
    }
  }

  // ---- Story ---------------------------------------------------------------------------------

  private onStart(): void {
    this.door = this.frontDoor.getComponent(SoundSource.getTypeName()) as SoundSource
    this.hall = this.hallwayFloor.getComponent(SoundSource.getTypeName()) as SoundSource
    this.ovenSrc = this.oven.getComponent(SoundSource.getTypeName()) as SoundSource
    this.doorCard = this.doorbellCard.getComponent(AlertCard.getTypeName()) as AlertCard
    this.ovenAlert = this.ovenCard.getComponent(AlertCard.getTypeName()) as AlertCard
    this.call = this.callScreen.getComponent(CameraCallScreen.getTypeName()) as CameraCallScreen
    this.edge = this.edgeIndicator.getComponent(EdgeIndicator.getTypeName()) as EdgeIndicator
    this.chime = this.sceneObject.createComponent("Component.AudioComponent")
    this.voice = this.sceneObject.createComponent("Component.AudioComponent")
    setUiFont(this.uiFont ?? null)
    setTapSound(this.sceneObject, this.tapSound ?? null)
    this.doorAnchor = this.anchorFor(this.doorbellCard)
    this.ovenAnchor = this.anchorFor(this.ovenCard)
    // On the oven itself: over the upper half of its door, just in front of it (not above the worktop).
    this.ovenAnchor.lift = 12
    this.ovenAnchor.towardViewer = 12
    this.callAnchor = this.anchorFor(this.callScreen)
    this.callAnchor.designDistance = 70

    this.doorCard.build(
      [
        {id: "ViewCameraButton", label: "View camera feed", width: 14, primary: true, icon: this.viewCameraIcon, onPress: () => this.viewCamera()},
        {id: "DoorbellCancelButton", label: "Cancel", width: 8.5, primary: false, icon: this.cancelIcon, onPress: () => this.cancelDoorbell()},
      ],
      true,
    )
    // Answered at the oven: more time (or a timer), the oven's own controls, or OK.
    this.ovenAlert.cardWidth = 22
    this.ovenAlert.build(
      [
        {id: "OvenMoreButton", label: "Add 5 min", width: 9.6, primary: true, onPress: () => this.ovenMore()},
        {id: "OvenControlsButton", label: "Controls", width: 8.4, primary: false, onPress: () => this.ovenToControls()},
        {id: "OvenCancelButton", label: "OK", width: 5.4, primary: false, onPress: () => this.cancelOven()},
      ],
      false,
    )
    this.buildSnowAlert()
    this.buildFridge()
    this.buildHouseCard()
    this.call.build()
    this.call.onReply = () => this.record("reply_sent")
    this.call.onAnswerFinished = () => {
      this.record("driver_answered")
      this.doorPhase = "coming"
    }
    this.call.onEndCall = () => this.endCall()

    this.home = this.homePanel ? (this.homePanel.getComponent(HomePanel.getTypeName()) as HomePanel) : null
    if (this.home) {
      this.home.onCameraCall = () => this.callFromHome()
      this.home.ovenIcon = (this.ovenAlert as any).icon ?? null
      this.home.fridgeIcon = this.snowIcon ?? null
      this.home.fridgeColor = FRIDGE_COLOR
      this.home.build()
      this.spots = new DeviceSpots(this.home, {heater: this.heaterSrc, oven: this.ovenSrc, fridge: this.fridgeSrc, camera: this.door}, {light: this.home.lightIcon ?? null, heater: this.heaterIcon ?? null, oven: (this.ovenAlert as any).icon ?? null, fridge: this.snowIcon ?? null, camera: this.home.cameraIcon ?? null}, () => this.callFromHome())
      // The fridge says when its door was left open or it got too warm; closing the door clears it.
      this.home.state.onFridge.push((what) => {
        if (what === "closed") this.endFridge()
        else this.fridgeAlarm(what)
      })
      // The oven itself says when it is hot, and when its timer runs out.
      this.home.state.onOven.push((what) => {
        const set = this.home!.state.oven.target
        if (what === "preheated") this.ovenDone("preheated", "Oven is hot", `Ready at ${set}°`)
        else this.ovenDone("done", "Oven timer done", "The oven has switched itself off")
      })
      this.after(this.showWelcome ? Math.max(2, this.doorbellAt - 1) : 1, () => {
        if (!this.call.isOpen) this.home!.setAvailable(true)
      })
    }

    this.doorbellCard.enabled = false
    this.ovenCard.enabled = false
    this.callScreen.enabled = false

    this.startTime = getTime()
    this.record("story_start")
    const cam = findMainCamera()
    if (cam) enableRoomMesh(cam)
    if (this.showWelcome && cam) {
      showIntro(this, this.sceneObject, cam.getTransform(), this.doorIconForIntro(), {
        appearAt: 0.8,
        holdSeconds: Math.max(2, this.doorbellAt - 2.2),
      })
    }
    // Nothing happens by itself: the doorbell, the oven and the house sounds come from the simulated home's
    // sensors and controls (the phone, the 3D page), or from commands.
  }

  private ringDoorbell(): void {
    this.record("doorbell_ring")
    this.home?.close()
    this.doorPhase = "ringing"
    this.ringFrom = this.headPosition()
    this.door.emit("doorbell", this.doorbellSound, 2.0)
    this.playChime()
    this.showCard(this.doorbellCard, this.doorAnchor, this.door)
    this.doorCard.reset()
    // Subtle: only the symbol and the way to it.
    this.edge.addTarget(this.door, DOOR_COLOR, {icon: (this.doorCard as any).icon})
  }

  private viewCamera(): void {
    if (this.doorPhase !== "ringing") return
    this.record("view_camera")
    this.home?.close()
    this.home?.setAvailable(false)
    this.doorPhase = "call"
    this.doorCard.dismiss()
    // The camera feed opens where the alert was: at the front door.
    this.callAnchor.anchorTo(this.door.worldPosition, 6)
    setRestingScale(this.callScreen, this.callScreen.getTransform().getLocalScale())
    // While the call is open it stands for the door; hide the door's squiggle under it.
    this.door.setAlerting(false)
    this.call.open()
  }

  /** The home panel's camera tile: a two-way call with the door, whether or not anyone rang. */
  callFromHome(): void {
    if (this.doorPhase === "ringing") return this.viewCamera()
    if (this.doorPhase === "call" || !this.home) return
    this.record("call_from_home")
    const at = this.home.worldPosition
    this.home.close()
    this.home.setAvailable(false)
    this.doorPhase = "call"
    // Where the panel was, not lifted above it as alerts are above their objects.
    this.callAnchor.anchorTo(at, -this.callAnchor.lift)
    setRestingScale(this.callScreen, this.callScreen.getTransform().getLocalScale())
    this.call.open()
  }

  private cancelDoorbell(): void {
    this.record("doorbell_cancel")
    this.doorPhase = "done"
    this.doorCard.dismiss()
    this.edge.removeTarget(this.door)
  }

  private endCall(): void {
    this.record("call_end")
    this.call.close()
    this.home?.setAvailable(true)
    // If he said he is coming, keep pointing at the door until he gets there.
    if (this.doorPhase === "coming") this.door.setAlerting(true)
    if (this.doorPhase !== "coming") {
      this.doorPhase = "done"
      this.edge.removeTarget(this.door)
    }
  }

  // ---- Movement: attending to an alert by walking to it --------------------------------------

  private headPosition(): vec3 | null {
    if (!this.camT) {
      const cam = findMainCamera()
      if (!cam) return null
      this.camT = cam.getTransform()
    }
    return this.camT.getWorldPosition()
  }

  private static flatDistance(a: vec3, b: vec3): number {
    const dx = a.x - b.x
    const dz = a.z - b.z
    return Math.sqrt(dx * dx + dz * dz)
  }

  private watchMovement(): void {
    if (!this.door) return
    const head = this.headPosition()
    if (!head) return

    // Reaching the front door attends to the doorbell.
    const doorActive = this.doorPhase === "ringing" || this.doorPhase === "call" || this.doorPhase === "coming"
    if (doorActive && StoryDirector.flatDistance(head, this.door.worldPosition) < this.doorArriveDistance) {
      this.arriveAtDoor()
    }

    this.watchSettled(head)
    this.watchReturn(head)
    this.home?.setVisitor(this.doorPhase === "ringing" || this.doorPhase === "call" || this.doorPhase === "coming" ? this.call.videoTexture : null)
    if (this.home) {
      this.home.alerting = this.doorCard.isVisible || this.ovenAlert.isVisible || this.call.isOpen || this.fridgeActive
      this.home.state.ovenAlert = this.ovenActive ? this.ovenKind : ""
    }

    // Reaching the kitchen attends to the oven.
    // (Not in the demo recording: there the alert waits for a pinch.)
    if (!this.demo && this.ovenActive && StoryDirector.flatDistance(head, this.ovenSrc.worldPosition) < this.ovenArriveDistance) {
      this.record("arrived_kitchen")
      this.collectedFoodAt = this.elapsed
      this.ovenActive = false
      this.ovenAlert.dismiss()
      this.edge.removeTarget(this.ovenSrc)
    }
  }

  /** Back where the doorbell found him, with the food: he notices the cold. */
  private watchReturn(head: vec3): void {
    if (this.sensorsDrive || this.saidCold || this.collectedFoodAt < 0 || !this.ringFrom || this.elapsed - this.collectedFoodAt < 5) return
    if (StoryDirector.flatDistance(head, this.ringFrom) > 110) {
      this.backAt = -1
      return
    }
    if (this.backAt < 0) this.backAt = this.elapsed
    if (this.elapsed - this.backAt < 6) return
    this.saidCold = true
    this.speak("too_cold", this.tooColdVoice)
  }

  /** Back where the doorbell found him: two seconds later the oven is done. */
  private watchSettled(head: vec3): void {
    if (this.sensorsDrive || this.ovenRung || !this.ringFrom || this.arrivedDoorAt < 0 || this.elapsed - this.arrivedDoorAt < 5) return
    if (StoryDirector.flatDistance(head, this.ringFrom) > 60) this.settledAt = -1
    else if (this.settledAt < 0) this.settledAt = this.elapsed
    else if (this.elapsed - this.settledAt >= 2) this.ovenDone()
  }

  private speak(name: string, track: AudioTrackAsset | null): void {
    if (!track) return
    this.record(name)
    this.voice.audioTrack = track
    this.voice.play(1)
    reportSfx(track)
  }

  private arriveAtDoor(): void {
    this.record("arrived_door")
    this.arrivedDoorAt = this.elapsed
    this.doorPhase = "done"
    if (this.doorCard.isVisible) this.doorCard.dismiss()
    if (this.call.isOpen && !isFading(this.callScreen)) this.call.close()
    this.home?.setAvailable(true)
    this.edge.removeTarget(this.door)
    // He opens the door himself.
    if (!this.doorOpened) this.after(0.4, () => this.openDoor())
  }

  // ---- House sounds --------------------------------------------------------------------------

  private startHouseSounds(): void {
    if (this.houseSoundsStarted) return
    this.houseSoundsStarted = true
    this.record("house_sounds_start")
    const s = this.houseSoundSeconds
    // A visitor who has been answered waits; they only knock when nobody has.
    const answered = this.doorPhase === "coming" || this.arrivedDoorAt >= 0
    this.after(1.5, () => {
      if (!answered && !this.doorOpened && this.arrivedDoorAt < 0) this.houseSound("knock", this.door, this.knockSound, s)
    })
    // The door opens when he reaches it; if he never walks there it opens anyway
    // (someone else answers), later when he has said he is coming.
    this.after(this.doorPhase === "coming" ? 40 : 5.5, () => this.maybeOpenDoor(this.elapsed + 60))
  }

  /** The door doesn't open by itself while the user is on the way to it. */
  private maybeOpenDoor(latest: number): void {
    if (this.doorOpened) return
    if (this.doorPhase === "coming" && this.closerToDoor() && this.elapsed < latest) {
      this.after(2, () => this.maybeOpenDoor(latest))
      return
    }
    this.openDoor()
  }

  private openDoor(): void {
    if (this.doorOpened) return
    this.doorOpened = true
    this.houseSound("door_open", this.door, this.doorOpenSound, this.houseSoundSeconds)
  }

  private houseSound(name: string, src: SoundSource, track: AudioTrackAsset, seconds: number): void {
    this.record(name)
    // The sound plays where it happens; what it was shows as an alert in view, wherever the user is looking.
    src.emit(name, track, seconds, false)
    this.showHouseAlert(name)
  }

  // ---- House sounds: an alert in view ---------------------------------------------------------

  private houseCard: SceneObject | null = null
  private houseAlert: AlertCard | null = null
  private houseShownAt = -1

  /** A small alert that stays in front of the user: what was heard, and where. */
  private buildHouseCard(): void {
    const card = global.scene.createSceneObject("HouseCard")
    card.setParent(this.ovenCard.getParent())
    card.layer = this.ovenCard.layer
    // Out of arm's reach (a far pinch, like the other alerts) and scaled to look the same size as at 55 cm.
    card.getTransform().setLocalScale(this.ovenCard.getTransform().getLocalScale().uniformScale((HOUSE_CARD_CM / 55) * 0.85))
    const alert = card.createComponent(AlertCard.getTypeName()) as AlertCard
    alert.cardId = "HouseCard"
    alert.title = "Knock at the front door"
    alert.subtitle = "Front door"
    alert.icon = (this.doorCard as any).icon ?? null
    alert.accentColor = DOOR_COLOR
    alert.cardWidth = 21
    alert.build([{id: "HouseOkButton", label: "OK", width: 7, primary: false, icon: this.cancelIcon, onPress: () => this.endHouseAlert()}], true)
    const follow = card.createComponent(FollowInFront.getTypeName()) as FollowInFront
    follow.distance = HOUSE_CARD_CM
    follow.heightOffset = -14
    follow.smoothing = 5
    this.houseCard = card
    this.houseAlert = alert
    card.enabled = false
  }

  /** `seconds`: how long it stays (0: until dismissed). `chime`: false for good news. */
  private showHouseAlert(name: string, seconds = 7, chime = true): void {
    if (!this.houseCard || !this.houseAlert) return
    const words: {[k: string]: [string, string]} = {
      knock: ["Knock at the front door", "Front door"],
      door_open: ["Front door opened", "Front door"],
      footsteps: ["Footsteps in the hall", "Hallway"],
      left_open: ["Front door left open", "Open for 5 minutes"],
      closed: ["Front door closed", "All good"],
    }
    const [title, where] = words[name] ?? [name, ""]
    this.houseAlert.setText(title, where)
    if (chime) this.playChime()
    else playTap()
    if (!this.houseCard.enabled) {
      this.houseCard.enabled = true
      setRestingScale(this.houseCard, this.houseCard.getTransform().getLocalScale())
    }
    this.houseAlert.reset()
    const shownAt = (this.houseShownAt = getTime())
    // A passing sound: it goes by itself after a while unless another one came meanwhile.
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(() => {
      if (this.houseShownAt === shownAt) this.endHouseAlert()
    })
    if (seconds > 0) ev.reset(seconds)
  }

  private endHouseAlert(): void {
    if (!this.houseCard || !this.houseCard.enabled || !this.houseAlert) return
    this.houseShownAt = -1
    this.houseAlert.dismiss(() => {
      if (this.houseShownAt < 0 && this.houseCard) this.houseCard.enabled = false
    })
  }

  /** PREVIEW ONLY: where panels are showing, for the mirror page: [x, y, z, rotation xyzw, half width, half height]. */
  panelRects(): number[][] {
    const out: number[][] = []
    const add = (o: SceneObject, show: boolean, w: number, h: number, dy = 0) => {
      if (!show || !o || !o.isEnabledInHierarchy) return
      const t = o.getTransform()
      const p = t.getWorldTransform().multiplyPoint(new vec3(0, dy, 0))
      const q = t.getWorldRotation()
      const s = t.getWorldScale().x
      out.push([p.x, p.y, p.z, q.x, q.y, q.z, q.w, w * s, h * s].map((v) => Math.round(v * 100) / 100))
    }
    add(this.doorbellCard, true, 14, 10, -3)
    add(this.ovenCard, true, 14, 10, -3)
    add(this.callScreen, true, 15, 16)
    if (this.snowCard) add(this.snowCard, true, 14, 10, -3)
    this.home?.panelRects(add)
    for (const s of [this.door, this.ovenSrc]) add(s.getSceneObject(), true, 14, 22)
    return out
  }

  // ---- Oven ----------------------------------------------------------------------------------

  /**
   * The visitor knocks and someone else answers only if the user has not engaged with the
   * doorbell. While they are on the call, have replied, or are clearly on their way, the
   * visitor waits (checked again every few seconds, up to a limit).
   */
  private visitorGivesUp(): void {
    if (this.houseSoundsStarted || this.doorPhase === "done") return
    const engaged = this.doorPhase === "call" || this.doorPhase === "coming"
    if ((engaged || this.headingToDoor()) && this.elapsed < this.houseSoundsLatestAt + 90) {
      this.after(5, () => this.visitorGivesUp())
      return
    }
    this.startHouseSounds()
  }

  /** The doorbell is still ringing and the user is clearly closer to the door than when it rang. */
  private headingToDoor(): boolean {
    return this.doorPhase === "ringing" && this.closerToDoor()
  }

  private closerToDoor(): boolean {
    if (!this.ringFrom) return false
    const head = this.headPosition()
    if (!head) return false
    const door = this.door.worldPosition
    return StoryDirector.flatDistance(this.ringFrom, door) - StoryDirector.flatDistance(head, door) > 60
  }

  /** One alert at a time: the oven waits until the user is done with the front door. */
  private maybeOvenDone(): void {
    const doorBusy = this.doorPhase === "call" || this.doorPhase === "coming" || this.headingToDoor()
    // After the door it waits until he is back where he was (watchSettled).
    const stillUp = this.arrivedDoorAt >= 0
    if (this.ovenRung) return
    if ((doorBusy || stillUp) && this.elapsed < this.ovenAt + 120) {
      this.after(2, () => this.maybeOvenDone())
      return
    }
    this.ovenDone()
  }

  private spots: DeviceSpots | null = null

  /** The quiet layer of device icons and controls in the room. */
  get deviceSpots(): DeviceSpots | null {
    return this.spots
  }

  /** "Add 5 min" when it is done (it switches back on), "Timer 20 min" when it has just heated up. */
  private ovenMore(): void {
    const s = this.home?.state
    if (s) s.setOvenTimer(this.ovenKind === "done" ? 5 : 20)
    this.record(this.ovenKind === "done" ? "oven_more" : "oven_timer")
    this.cancelOven()
  }

  /** The alert opens into the oven's full controls, at the oven. */
  private ovenToControls(): void {
    this.record("oven_controls")
    this.cancelOven()
    this.spots?.expand("oven")
  }
  private ovenKind: "preheated" | "done" = "done"

  /** The oven alert, at the oven. With no words, the card's own (the Home app's "Kitchen oven done"). */
  private ovenDone(kind: "preheated" | "done" = "done", title?: string, subtitle?: string): void {
    this.ovenKind = kind
    this.ovenAlert.setText(title, subtitle)
    this.ovenAlert.setOptionLabel("OvenMoreButton", kind === "done" ? "Add 5 min" : "Timer 20 min")
    if (this.ovenActive) return
    this.record(kind === "preheated" ? "oven_preheated" : "oven_done")
    this.ovenRung = true
    this.home?.close()
    this.ovenActive = true
    this.ovenSrc.emit("oven", this.ovenSound, 2.0)
    this.playChime()
    // (Demo: a little above the worktop, so the kitchen never hides it.)
    this.showCard(this.ovenCard, this.ovenAnchor, this.ovenSrc, this.ovenSrc.shapeCentre.add(this.ovenSrc.shapeFacing.uniformScale(OVEN_CARD_OUT)).add(new vec3(0, this.demo ? 55 : 0, 0)))
    this.ovenAlert.reset()
    // The oven only needs its symbol and the way to it.
    this.edge.addTarget(this.ovenSrc, OVEN_COLOR, {icon: (this.ovenAlert as any).icon})
  }

  private cancelOven(): void {
    this.record("oven_cancel")
    this.ovenActive = false
    this.ovenAlert.dismiss()
    this.edge.removeTarget(this.ovenSrc)
  }

  // ---- The fridge ---------------------------------------------------------------------------

  private fridgeCard: SceneObject | null = null
  private fridgeAlert: AlertCard | null = null
  private fridgeAnchor: AnchoredPanel | null = null
  private fridgeActive = false

  /** The fridge's stand-in (the white under-counter cube beside the oven) and its alert card. */
  private buildFridge(): void {
    const proto = this.heaterSrc ?? this.ovenSrc
    const o = global.scene.createSceneObject("Fridge")
    o.setParent(proto.getSceneObject().getParent())
    o.layer = proto.getSceneObject().layer
    o.getTransform().setWorldPosition(FRIDGE_AT)
    // A copy keeps the heater's inputs (its material); a new one would stop at the missing input.
    const src = o.copyComponent(proto) as SoundSource
    src.color = FRIDGE_COLOR
    src.relayout({at: FRIDGE_AT, label: "Fridge", shape: "outline", shapeSize: new vec2(54, 46), shapeOffset: new vec3(-20, 0, -20), shapeYaw: -135})
    this.fridgeSrc = src

    const card = global.scene.createSceneObject("FridgeCard")
    card.setParent(this.ovenCard.getParent())
    card.layer = this.ovenCard.layer
    card.getTransform().setLocalScale(this.ovenCard.getTransform().getLocalScale())
    const alert = card.createComponent(AlertCard.getTypeName()) as AlertCard
    alert.cardId = "FridgeCard"
    alert.title = "Fridge door open"
    alert.subtitle = "Close it to keep the food cold"
    alert.icon = this.snowIcon
    alert.accentColor = FRIDGE_COLOR
    alert.cardWidth = 21
    alert.build(
      [
        {id: "FridgeControlsButton", label: "Controls", width: 10, primary: true, icon: this.snowIcon, onPress: () => this.fridgeToControls()},
        {id: "FridgeOkButton", label: "OK", width: 7, primary: false, icon: this.cancelIcon, onPress: () => this.endFridge()},
      ],
      false,
    )
    this.fridgeCard = card
    this.fridgeAlert = alert
    this.fridgeAnchor = this.anchorFor(card)
    card.enabled = false
  }

  private fridgeAlarm(what: "open" | "warm"): void {
    if (!this.fridgeAlert || !this.fridgeSrc) return
    this.record(what === "open" ? "fridge_open" : "fridge_warm")
    const f = this.home!.state.fridge
    this.fridgeAlert.title = what === "open" ? "Fridge door open" : "Fridge is warm"
    this.fridgeAlert.subtitle = what === "open" ? "Close it to keep the food cold" : `${f.temp.toFixed(1)}° inside, set to ${f.target}°`
    this.home!.state.fridgeAlert = what
    if (this.fridgeActive) return
    this.fridgeActive = true
    this.fridgeSrc.emit("fridge", null, 2.0)
    this.playChime()
    this.showCard(this.fridgeCard!, this.fridgeAnchor!, this.fridgeSrc)
    this.fridgeAlert.reset()
    this.edge.addTarget(this.fridgeSrc, FRIDGE_COLOR, {icon: this.snowIcon})
  }

  private fridgeToControls(): void {
    this.endFridge()
    this.spots?.expand("fridge")
  }

  private endFridge(): void {
    if (this.home) this.home.state.fridgeAlert = ""
    if (!this.fridgeActive) return
    this.fridgeActive = false
    this.fridgeAlert?.dismiss()
    if (this.fridgeSrc) this.edge.removeTarget(this.fridgeSrc)
  }

  // ---- Snow and the heater -----------------------------------------------------------------

  /**
   * STAND-IN: a weather warning from the hub. The card waits at the heater with the action
   * (turn it on); the small pointer in view says which way it is.
   */
  private buildSnowAlert(): void {
    if (!this.heater) return
    this.heaterSrc = this.heater.getComponent(SoundSource.getTypeName()) as SoundSource
    const card = global.scene.createSceneObject("SnowCard")
    card.setParent(this.ovenCard.getParent())
    card.layer = this.ovenCard.layer
    card.getTransform().setLocalScale(this.ovenCard.getTransform().getLocalScale())
    const alert = card.createComponent(AlertCard.getTypeName()) as AlertCard
    alert.cardId = "SnowCard"
    alert.title = "Snow tonight"
    alert.subtitle = "Down to -4 °C. Turn on the heater?"
    alert.icon = this.snowIcon
    alert.accentColor = SNOW_COLOR
    alert.cardWidth = 21
    alert.build(
      [
        {id: "SnowHeaterButton", label: "Turn on heater", width: 13, primary: true, icon: this.heaterIcon, onPress: () => this.heaterOn()},
        {id: "SnowLaterButton", label: "Not now", width: 8.5, primary: false, icon: this.cancelIcon, onPress: () => this.snowLater()},
      ],
      false,
    )
    this.snowCard = card
    this.snowAlert = alert
    this.snowAnchor = this.anchorFor(card)
    card.enabled = false
  }

  private snowWaitsAt: vec3 | null = null

  /** A waiting weather alert unlocks when the user looks toward its window. */
  private watchSnowWindow(): void {
    if (!this.snowWaitsAt) return
    const cam = findMainCamera()
    if (!cam) return
    const t = cam.getTransform()
    const to = this.snowWaitsAt.sub(t.getWorldPosition()).normalize()
    const fwd = t.getWorldRotation().multiplyVec3(new vec3(0, 0, -1))
    if (to.dot(fwd) < Math.cos((14 * Math.PI) / 180)) return
    const at = this.snowWaitsAt
    this.snowWaitsAt = null
    this.snowFalls(at)
  }

  private snowFalls(at?: vec3): void {
    if (this.snowActive || !this.snowAlert || !this.heaterSrc) return
    this.record("snow_alert")
    this.home?.close()
    this.home?.setAvailable(false)
    this.snowActive = true
    this.heaterSrc.emit("snow", null, 2.0)
    this.playChime()
    this.showCard(this.snowCard!, this.snowAnchor!, this.heaterSrc, at)
    this.snowAlert.reset()
    // Seen at the window it is already in view: no pointer needed.
    if (!at) this.edge.addTarget(this.heaterSrc, SNOW_COLOR, {icon: this.snowIcon})
  }

  private heaterOn(): void {
    this.record("heater_on")
    const state = this.home?.state
    if (state && state.targetTemperature < HEATER_ON_TEMPERATURE) state.stepTemperature((HEATER_ON_TEMPERATURE - state.targetTemperature) / 0.5)
    this.endSnow()
  }

  private snowLater(): void {
    this.record("snow_later")
    this.endSnow()
  }

  private endSnow(): void {
    this.snowActive = false
    this.home?.setAvailable(true)
    this.snowAlert?.dismiss()
    if (this.heaterSrc) this.edge.removeTarget(this.heaterSrc)
  }

  /** Pin a panel to the room: replaces any head-following behaviour on it. */
  private anchorFor(panel: SceneObject): AnchoredPanel {
    const follow = panel.getComponent(FollowInFront.getTypeName()) as FollowInFront
    if (follow) follow.enabled = false
    const existing = panel.getComponent(AnchoredPanel.getTypeName()) as AnchoredPanel
    return existing ?? (panel.createComponent(AnchoredPanel.getTypeName()) as AnchoredPanel)
  }

  /** Show an alert card in the room at its source. */
  private showCard(card: SceneObject, anchor: AnchoredPanel, source: SoundSource, at?: vec3): void {
    card.enabled = true
    anchor.anchorTo(at ?? source.worldPosition)
    setRestingScale(card, card.getTransform().getLocalScale())
  }

  private doorIconForIntro(): Texture | null {
    const icon = (this.doorCard as any).icon as Texture
    return icon ?? null
  }

  private playChime(): void {
    this.chime.audioTrack = this.alertChime
    this.chime.play(1)
    reportSfx(this.alertChime)
  }

  private record(name: string): void {
    const t = this.elapsed
    this.log.push({name, t})
    print(`[Story] ${t.toFixed(1)} s  ${name}`)
  }

  /** Run `fn` after `seconds` from now. */
  private after(seconds: number, fn: () => void): void {
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(fn)
    ev.reset(seconds)
  }
}

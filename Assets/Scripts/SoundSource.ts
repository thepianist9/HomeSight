import {reportSfx} from "./SfxLog"
import {Squiggle, findMainCamera} from "./Squiggle"
import {RoundedRectangle} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {addContentToElement} from "UIKit.lspkg/Scripts/Components/Content/ElementContentFactory"
import {ElementContent} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"

/**
 * A thing in the home that makes sounds (front door, hallway floor, oven).
 *
 * STAND-IN: in a real home these spots would be placed once by the user and the events would
 * come from smart devices / sound recognition. Here the spot is fixed in the scene and the
 * StoryDirector fires the sounds on a timer.
 *
 * - The marker is a small dot, always shown so the spot is obvious; its "(stand-in)" label
 *   only appears while an alert points here, to keep the view minimal.
 * - `emit()` plays a sound here (spatial) and shows a short squiggle on the object.
 * - `setAlerting()` keeps a squiggle on the object while an alert points here and it is in view.
 */
@component
export class SoundSource extends BaseScriptComponent {
  @input
  @hint("Name shown on the marker, e.g. 'Front door'.")
  label: string = "Front door"

  @input
  squiggleMaterial: Material

  @input("vec4", "{0.35,0.95,1.0,1.0}")
  @widget(new ColorWidget())
  color: vec4 = new vec4(0.35, 0.95, 1.0, 1.0)

  @input
  @hint("Size of the sound squiggle in cm (10 to 20 cm per the brief).")
  squiggleWidth: number = 16

  @input
  showMarker: boolean = true

  @input
  @hint("Lay the squiggle flat on the floor (for footsteps).")
  onFloor: boolean = false

  @input
  useSpatialAudio: boolean = true

  @input
  @hint("Squiggle shape: wave, outline (around the thing), floor (an outline lying flat, e.g. underfloor heating), edge (door edge with springs) or ring (on the floor).")
  shape: string = "wave"

  @input
  @hint("Outline / ring: width x height in cm. Edge: height is the line's length.")
  shapeSize: vec2 = new vec2(60, 60)

  @input
  @hint("Where the shape's centre sits, from this object, in cm.")
  shapeOffset: vec3 = new vec3(0, 0, 0)

  @input
  @hint("Turn of an outline that stays on its thing (degrees about up; the shape faces local +Z). Ignored for wave and edge, which turn to the user.")
  shapeYaw: number = 0

  private audio: AudioComponent
  private squiggle: Squiggle
  private alerting = false
  private alertInView = false
  private markerRoot: SceneObject | null = null

  /** Drops the stand-in dot for good (a home layout gives each device its own circle instead). */
  hideMarker(): void {
    this.showMarker = false
    if (this.markerRoot) this.markerRoot.destroy()
    this.markerRoot = null
    this.markerLabel = null
  }
  private markerLabel: SceneObject | null = null
  private cameraTransform: Transform | null = null

  /** Last time a sound was emitted here (seconds, getTime()). -1 if never. */
  lastEmitTime = -1
  /** Name of the last emitted sound. */
  lastEmitName = ""

  onAwake(): void {
    this.audio = this.sceneObject.createComponent("Component.AudioComponent")
    if (this.useSpatialAudio) {
      try {
        this.audio.spatialAudio.enabled = true
      } catch (e) {
        print(`[SoundSource] spatial audio unavailable on ${this.label}: ${e}`)
      }
    }

    this.buildSquiggle()
    if (this.showMarker) this.buildMarker()
    this.createEvent("UpdateEvent").bind(() => this.faceMarkerToCamera())
  }

  /**
   * Moves this stand-in to where the simulated home (HomeSim/home.json) says the device is, and redraws its shape.
   * World centimetres; anything left out stays as it was.
   */
  relayout(d: {at: vec3; label?: string; shape?: string; shapeSize?: vec2; shapeOffset?: vec3; shapeYaw?: number}): void {
    this.getTransform().setWorldPosition(d.at)
    if (d.label) this.label = d.label
    if (d.shape) this.shape = d.shape
    if (d.shapeSize) this.shapeSize = d.shapeSize
    if (d.shapeOffset) this.shapeOffset = d.shapeOffset
    if (d.shapeYaw !== undefined) this.shapeYaw = d.shapeYaw
    this.squiggle?.getSceneObject().destroy()
    this.buildSquiggle()
    if (this.markerRoot) {
      this.markerRoot.destroy()
      this.markerRoot = null
      this.markerLabel = null
      this.buildMarker()
      if (this.markerLabel) (this.markerLabel as SceneObject).enabled = this.alerting
    }
    this.refreshAlertSquiggle()
  }

  private buildSquiggle(): void {
    const sqObj = global.scene.createSceneObject(`${this.sceneObject.name}_Squiggle`)
    sqObj.setParent(this.sceneObject)
    sqObj.layer = this.sceneObject.layer
    // Squiggle sits on, or just above, the thing making the sound.
    const wave = this.shape === "wave"
    const at = wave ? (this.onFloor ? new vec3(0, 1, 0) : new vec3(0, 9, 0)) : this.shapeOffset
    sqObj.getTransform().setLocalPosition(at)
    if (this.onFloor) {
      sqObj.getTransform().setLocalRotation(quat.fromEulerAngles(-Math.PI / 2, 0, 0))
    } else if (this.shape === "outline") {
      sqObj.getTransform().setLocalRotation(quat.angleAxis(this.shapeYaw * MathUtils.DegToRad, vec3.up()))
    } else if (this.shape === "floor") {
      // Lying flat, facing up: width runs along the turned X, height along the turned Z.
      sqObj.getTransform().setLocalRotation(quat.angleAxis(this.shapeYaw * MathUtils.DegToRad, vec3.up()).multiply(quat.fromEulerAngles(-Math.PI / 2, 0, 0)))
    }
    this.squiggle = sqObj.createComponent(Squiggle.getTypeName()) as Squiggle
    this.squiggle.material = this.squiggleMaterial
    this.squiggle.color = this.color
    this.squiggle.shape = this.shape
    this.squiggle.width = wave ? this.squiggleWidth : this.shapeSize.x
    this.squiggle.height = wave ? this.squiggleWidth * 0.4 : this.shapeSize.y
    this.squiggle.lineCount = wave ? 3 : 2
    this.squiggle.thickness = wave ? 0.35 : 0.4
    this.squiggle.faceCamera = !this.onFloor && this.shape !== "outline" && this.shape !== "floor"
  }

  /** The squiggle drawn on this object (for tests / director). */
  get objectSquiggle(): Squiggle {
    return this.squiggle
  }

  get isAudioPlaying(): boolean {
    return this.audio.isPlaying()
  }

  get worldPosition(): vec3 {
    return this.getTransform().getWorldPosition()
  }

  /** True when the shape lies flat on the floor (underfloor heating). */
  get flat(): boolean {
    return this.onFloor || this.shape === "floor"
  }

  /** Middle of the shape drawn on the object (for the oven, its door). */
  get shapeCentre(): vec3 {
    return this.getTransform().getWorldTransform().multiplyPoint(this.shapeOffset)
  }

  /** The way the outline shape faces (out of the object's front), level. */
  get shapeFacing(): vec3 {
    const yaw = quat.angleAxis(this.shapeYaw * MathUtils.DegToRad, vec3.up())
    const f = this.getTransform().getWorldRotation().multiply(yaw).multiplyVec3(vec3.forward())
    f.y = 0
    return f.length > 0.001 ? f.normalize() : vec3.forward()
  }

  /** Play a sound here (and, if `squiggle`, show a squiggle on the object while it plays: off in the current design). */
  emit(name: string, track: AudioTrackAsset | null, seconds: number, squiggle = false): void {
    this.lastEmitTime = getTime()
    this.lastEmitName = name
    if (track) {
      this.audio.audioTrack = track
      this.audio.play(1)
      reportSfx(track, this.getSceneObject().getTransform().getWorldPosition())
    }
    if (squiggle) this.squiggle.pulse(seconds)
    print(`[SoundSource] ${this.label}: ${name} (${seconds.toFixed(1)} s)`)
  }

  /** An alert points at this object. Squiggles stay on it while it is in view. */
  setAlerting(active: boolean): void {
    this.alerting = active
    if (this.markerLabel) this.markerLabel.enabled = active
    this.refreshAlertSquiggle()
  }

  /** Called by the EdgeIndicator each frame with whether this object is in view. */
  setInView(inView: boolean): void {
    if (this.alertInView === inView) return
    this.alertInView = inView
    this.refreshAlertSquiggle()
  }

  private refreshAlertSquiggle(): void {
    if (this.alerting && this.alertInView) {
      this.squiggle.show()
    } else {
      // Let a timed emit finish instead of cutting it off.
      const since = this.lastEmitTime < 0 ? 99 : getTime() - this.lastEmitTime
      if (since < 2) this.squiggle.pulse(2 - since)
      else this.squiggle.hide()
    }
  }

  private buildMarker(): void {
    const root = createChildSceneObjectWithParentLayer(`${this.sceneObject.name}_Marker`, this.sceneObject)
    this.markerRoot = root

    const dotObj = createChildSceneObjectWithParentLayer("Dot", root)
    const dot = dotObj.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
    dot.size = new vec2(1.8, 1.8)
    dot.cornerRadius = 0.9
    dot.backgroundColor = new vec4(this.color.x * 0.8, this.color.y * 0.8, this.color.z * 0.8, 1)

    const labelObj = createChildSceneObjectWithParentLayer("Label", root)
    labelObj.getTransform().setLocalPosition(new vec3(0, -2.8, 0))
    const content: ElementContent = addContentToElement(labelObj, {
      text: `${this.label}  (stand-in)`,
      textSize: 34,
      sizeOverride: new vec2(26, 3),
    })
    this.markerLabel = labelObj
    labelObj.enabled = false
    content.useTextColorOverride = true
    content.textColorOverride = new vec4(0.92, 0.95, 1, 1)
  }

  /**
   * Turn the marker to the user, and bring marker and squiggle a little toward them, so the
   * surface the source sits on (its wall, the oven front) doesn't hide them.
   */
  private faceMarkerToCamera(): void {
    if (!this.cameraTransform) {
      const cam = findMainCamera()
      if (!cam) return
      this.cameraTransform = cam.getTransform()
    }
    const clear = this.cameraTransform.getWorldPosition().sub(this.worldPosition)
    clear.y = 0
    if (!this.onFloor && clear.length > 20) {
      const off = clear.normalize().uniformScale(10)
      const base = this.worldPosition.add(off)
      // An outline stays on its thing; the others come forward with the marker.
      if (this.shape === "wave") this.squiggle.getTransform().setWorldPosition(base.add(new vec3(0, 9, 0)))
      else if (this.shape === "edge") this.squiggle.getTransform().setWorldPosition(this.worldPosition.add(this.shapeOffset).add(off))
      if (this.markerRoot) this.markerRoot.getTransform().setWorldPosition(base)
    }
    if (!this.markerRoot) return
    const tr = this.markerRoot.getTransform()
    const toCam = this.cameraTransform.getWorldPosition().sub(tr.getWorldPosition())
    toCam.y = 0
    if (toCam.length < 0.001) return
    tr.setWorldRotation(quat.lookAt(toCam.normalize(), vec3.up()))
  }
}

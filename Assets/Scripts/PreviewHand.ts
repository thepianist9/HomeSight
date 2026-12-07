import {Interactable} from "InteractionKit.lspkg/Components/Interaction/Interactable/Interactable"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {settleHandRigs} from "Leaf.lspkg/Interactors/interactor/handInput/HandRig"
import {VERTICAL_HAND_ROTATION} from "Leaf.lspkg/Interactors/interactor/handInput/Gestures"
import {IKHandInteractor} from "Leaf.lspkg/Interactors/interactor/ik/IKHandInteractor"
import {IK} from "InteractionKit.lspkg/IK"
import {HandVisual} from "InteractionKit.lspkg/Components/Interaction/HandVisual/HandVisual"
import {findMainCamera} from "./Squiggle"
import {PreviewProps} from "./PreviewProps"
import {StoryDirector} from "./StoryDirector"
import {sendOut} from "./Outbox"

const SHOULDER = new vec3(18, -16, 0)
/** How much faster than LEAF's default the arm moves: quick, deliberate reaches. */
const ARM_SPEED = 3
/** How long a press keeps the fingers pinched. */
const PINCH_HOLD_S = 0.25
const BACK_OF_HAND = VERTICAL_HAND_ROTATION.right
/** A skin-toned lit hand, as a real hand looks through the glasses (LEAF draws a blue glow). */
const SKIN = requireAsset("../Materials/HandSkin.mat") as Material

/**
 * PREVIEW ONLY. The walk's hand: an arm with a tracked hand that reaches, pinches and drags through
 * the same hand interactor real hands use on Specs (LEAF's simulated hand). Built on first use, so
 * tests and the mouse are not affected. Remove with PreviewLink before publishing.
 */
@component
export class PreviewHand extends BaseScriptComponent {
  private hand: IKHandInteractor | null = null
  private loading: Promise<void> | null = null
  private busy = false
  /** Finished actions, and whether the last one worked; the walk waits for these. */
  done = 0
  ok = true

  onAwake(): void {
    this.createEvent("UpdateEvent").bind(() => this.tick())
  }

  private visuals: HandVisual[] | null = null
  /** The hand's turn relative to the head's heading ("hand:pose:x,y,z[,always]" in degrees); null: LEAF's. */
  // Default: LEAF's upright hand held through the pinch too, so the palm faces the panel and the back of the
  // hand faces the user (LEAF's own pinch pose turns the palm toward the user).
  private pose: quat | null = BACK_OF_HAND
  private poseAlways = true

  /** LEAF puts its glow material back whenever it shows the hand: keep the skin on. */
  private dressHands(): void {
    if (!this.visuals) {
      this.visuals = []
      const walk = (o: SceneObject) => {
        const v = o.getComponent(HandVisual.getTypeName()) as HandVisual
        if (v) this.visuals!.push(v)
        for (let i = 0; i < o.getChildrenCount(); i++) walk(o.getChild(i))
      }
      for (let i = 0; i < global.scene.getRootObjectsCount(); i++) walk(global.scene.getRootObject(i))
    }
    for (const v of this.visuals) {
      const m = v.handMeshFull
      if (m && m.mainMaterial !== SKIN) m.mainMaterial = SKIN
    }
  }

  private tick(): void {
    if (this.hand) this.dressHands()
    const cam = findMainCamera()
    const dt = getDeltaTime()
    if (!this.hand || !cam || !(dt > 0)) return
    const t = cam.getTransform()
    // LEAF's hand pose is fixed in the room; turn it with the user, so the back of the hand faces them.
    const f = t.forward.uniformScale(-1)
    const yaw = quat.angleAxis(Math.atan2(-f.x, -f.z), vec3.up())
    // At rest only: during a pinch LEAF aims the wrist itself, so the ray (and the fingers) point at the target.
    if (!this.busy || this.poseAlways) (this.hand as any)._armModel.setTarget({rotation: yaw.multiply(this.pose ?? BACK_OF_HAND)})
    // LEAF's arm eases in over a second or more; real reaches take a few tenths. Run its physics faster.
    this.hand.updateArm({position: t.getWorldPosition(), rotation: t.getWorldRotation()}, dt * ARM_SPEED)
  }

  /** "press:<name>", "drag:<name>:<from>:<to>" along the target's width (0 to 1), "carry:<thing>:<place>",
   *  "turn:<degrees>" round the thermostat dial, or "hold:<name>:<seconds>" (push to talk). */
  async run(action: string): Promise<void> {
    if (this.busy) return
    this.busy = true
    let ok = false
    const started = getTime()
    try {
      await this.prepare()
      const [kind, name, from, to] = action.split(":")
      if (kind === "pose") {
        // "turn:<deg>[,always]": LEAF's hand turned about the vertical (180: its back toward the user, fingers
        // toward what it reaches for); anything else: euler degrees.
        if ((name || "").startsWith("turn")) {
          const v = name.slice(4).split(",").map(Number)
          this.pose = quat.angleAxis((v[0] * Math.PI) / 180, vec3.up()).multiply(BACK_OF_HAND)
          this.poseAlways = v[1] === 1
        } else {
          const v = (name || "").split(",").map(Number)
          const d = Math.PI / 180
          this.pose = v.length >= 3 && v.slice(0, 3).every((x) => isFinite(x)) ? quat.fromEulerAngles(v[0] * d, v[1] * d, v[2] * d) : null
          this.poseAlways = v[3] === 1
        }
        ok = true
        return
      }
      if (kind === "hold") {
        const target = findInteractableByName(name, undefined, true)
        if (!this.hand || !target) throw new Error(`${name} is not showing`)
        // The press starts when the pinch closes: close it now, then keep holding.
        const ik = (this.hand as any)._hand
        ok = await this.hand.drag(target, vec3.zero(), async () => {
          ik.setPinching(true)
          await this.wait(Number(from) || 1)
        })
        return
      }
      if (kind === "turn") {
        const home = StoryDirector.instance?.homePanelComponent
        const touch = home?.dialTarget
        const dial = touch && (touch.getComponent(Interactable.getTypeName()) as Interactable)
        if (!this.hand || !home || !dial || !touch.isEnabledInHierarchy) throw new Error("the thermostat dial is not showing")
        const centre = touch.getTransform().getWorldPosition()
        const start = home.dialPoint(home.state.targetTemperature)
        ok = await this.hand.drag(dial, home.dialPoint(Number(name)).sub(start), undefined, start.sub(centre))
        return
      }
      if (kind === "carry") {
        if (!this.hand) throw new Error("no hand")
        ok = await this.carry(name as "dish" | "pack" | "plate", Number(from))
        return
      }
      const target = findInteractableByName(name, undefined, true)
      if (!this.hand || !target) throw new Error(`${name} is not showing`)
      ok = kind === "drag" ? await this.drag(target, Number(from), Number(to)) : await this.press(target)
    } catch (e) {
      print(`[Hand] ${action}: ${e}`)
    } finally {
      this.busy = false
      this.ok = ok
      this.done++
      print(`[Hand] ${action} ${ok ? "done" : "failed"} in ${(getTime() - started).toFixed(2)} s`)
      sendOut({type: "handDone", action, ok})
    }
  }

  /** Pinches a thing at its place, carries it to place `to` and lets go there. */
  private async carry(key: "dish" | "pack" | "plate", to: number): Promise<boolean> {
    // Into the hands, or out of them: that end is a point the arm reaches, toward where it is held or going.
    let end = PreviewProps.spot(key, to)
    const held = PreviewProps.isHeld(key)
    if (to === 2 && end) end = this.reachToward(end)
    PreviewProps.setCarryAt(held && end ? this.reachToward(end) : null)
    const target = PreviewProps.carryReady(key)
    if (!target || !end) {
      if (target) PreviewProps.carryDrop(key, 0)
      throw new Error(`${key} cannot be carried to ${to}`)
    }
    await this.wait(0.1)
    const camPos = findMainCamera()!.getTransform().getWorldPosition()
    const info = `indirect=${this.hand!.isIndirect(target)} dist=${Math.round(camPos.distance(target.getSceneObject().getTransform().getWorldPosition()))} enabled=${target.getSceneObject().isEnabledInHierarchy}`
    const ik = (this.hand as any)._hand
    const pinchAt = (): vec3 => ik.pinchEndpointWorld
    let picked = false
    let ok = false
    try {
      // A hand that cannot get there would wait for ever; give up after a while so the walk goes on.
      const drag = this.hand!.drag(target, end.sub(target.getSceneObject().getTransform().getWorldPosition()), async () => {
        picked = true
        PreviewProps.carryPick(key, pinchAt)
      })
      ok = await Promise.race([drag, this.wait(9).then(() => false)])
    } catch (e) {
      const tp = target.getSceneObject().getTransform().getWorldPosition()
      print(`[Hand] carry ${key} failed: ${info} target=${tp} cam=${camPos} end=${end}`)
      throw e
    } finally {
      PreviewProps.carryDrop(key, picked ? to : 0)
    }
    print(`[Hand] carry ${key} to ${to}: ${ok && picked ? "done" : picked ? "let go early" : "did not reach it"} (ok=${ok} ${info})`)
    return ok && picked
  }

  /** A point 38 cm from the shoulder toward `p`: always within the arm's reach. */
  private reachToward(p: vec3): vec3 {
    const t = findMainCamera()!.getTransform()
    const {shoulder} = (this.hand as any)._armModel.bodyAnchors({position: t.getWorldPosition(), rotation: t.getWorldRotation()})
    const d = p.sub(shoulder)
    return d.length <= 38 ? p : shoulder.add(d.normalize().uniformScale(38))
  }

  private async press(target: Interactable): Promise<boolean> {
    let pressed = false
    const off = target.onTriggerStart.add(() => (pressed = true))
    try {
      // A visible pinch: close thumb and index, hold a moment (a real tap is a beat, not a flicker), let go.
      // Within reach LEAF's own direct press is the one that works.
      if (!this.hand!.isIndirect(target)) await this.hand!.trigger(target)
      else {
        const ik = (this.hand as any)._hand
        await this.hand!.drag(target, vec3.zero(), async () => {
          ik.setPinching(true)
          await this.wait(PINCH_HOLD_S)
        })
      }
    } finally {
      off()
    }
    return pressed
  }

  private async drag(target: Interactable, from: number, to: number): Promise<boolean> {
    const t = target.getSceneObject().getTransform()
    const half = t.getWorldTransform().multiplyDirection(new vec3(1, 0, 0)).uniformScale(this.width(target))
    return this.hand!.drag(target, half.uniformScale(to - from), undefined, half.uniformScale(from - 0.5))
  }

  get pinching(): boolean {
    return !!this.hand && IK.HandInputData.getHand("right").isPinching()
  }

  private width(target: Interactable): number {
    const c = target.colliders[0]
    const s = c && (c.shape as BoxShape).size
    return s ? s.x : 10
  }

  private wait(seconds: number): Promise<void> {
    return new Promise((done) => {
      const ev = this.createEvent("DelayedCallbackEvent")
      ev.bind(() => done())
      ev.reset(seconds)
    })
  }

  private prepare(): Promise<void> {
    if (!this.loading)
      this.loading = settleHandRigs(5000).then(() => {
        this.hand = new IKHandInteractor("right")
        // The arm reaches along the line from the shoulder to its target. A shoulder further right and
        // lower keeps the hand beside the cards, not in front of them.
        const arm = (this.hand as any)._armModel
        const anchors = arm.bodyAnchors.bind(arm)
        arm.bodyAnchors = (head: any) => anchors({position: head.position.add(head.rotation.multiplyVec3(SHOULDER)), rotation: head.rotation})
        // Let the arm come to rest first: a reach that starts at once does not find its target.
        return this.wait(1)
      })
    return this.loading
  }
}

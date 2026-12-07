import {darkFeed} from "./DarkFeed"
import {reportSfx} from "./SfxLog"
import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {RoundedRectangle} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {ElementContent, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {FlexLayout} from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexLayout"
import {FlexDirection, FlexJustify, FlexAlign} from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexTypes"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import {makeOptionButton, onDeliberatePress} from "./AlertCard"
import {Palette, fadeIn, fadeOut, makeIconBadge, makeLabel, makeSurface, popIn, tint} from "./UiStyle"

/**
 * Doorbell camera call screen, about 25 x 15 cm, built with UIKit.
 *
 * Header: camera badge, "Front door", LIVE pill and call timer.
 * Feed: the doorbell camera clip on a rounded, bordered surface.
 * Footer: "Hold to talk" (push to talk) and "End call" pill buttons.
 *
 * STAND-IN: the feed is a pre-made clip of a generated delivery driver (plain uniform, no logo)
 * and the voice lines are pre-recorded, the user's "Who is this?" included. "Reply" stands in for speaking: it plays the user's
 * reply ("Hi! I'm coming, give me a minute."), then the driver answers once.
 * Push to talk: the user's voice goes through only while the button is held. Letting go mutes it at once
 * (the reply pauses); holding again carries on. Once the whole reply is through, the driver answers.
 */
/** Push-to-talk colour: a live microphone. */
const TALK_COLOR = new vec4(1.0, 0.36, 0.36, 1)

@component
export class CameraCallScreen extends BaseScriptComponent {
  @input
  @hint("Doorbell camera clip (VideoTexture).")
  videoTexture: Texture

  @input
  @allowUndefined
  @hint("The user asks who it is when the feed opens.")
  askWho: AudioTrackAsset

  @input
  driverHello: AudioTrackAsset

  @input
  replyComing: AudioTrackAsset

  @input
  driverAnswer: AudioTrackAsset

  @input
  @allowUndefined
  cameraIcon: Texture

  @input
  @allowUndefined
  comingIcon: Texture

  @input
  @allowUndefined
  endCallIcon: Texture

  @input
  screenWidth: number = 25

  @input
  screenHeight: number = 15

  @input
  @hint("Pause between the end of the reply and the driver's answer, seconds.")
  answerDelay: number = 0.5

  private built = false
  private timerLabel: ElementContent
  private statusChip: SceneObject
  private comingButton: Button
  private endButton: Button
  private voice: AudioComponent
  private replyAudio: AudioComponent
  private videoControl: VideoTextureProvider | null = null
  private replied = false
  private liveReplied = false
  private talkAt = 0
  private openedAt = 0
  /** Push to talk: the button is held, and the reply has started going through. */
  private talking = false
  private talkStarted = false
  private chipFill: RoundedRectangle
  private chipText: ElementContent
  private answeredAt = -1
  private feed: RoundedRectangle
  /** When the last live camera frame arrived, or -1 while the clip shows. */
  private liveAt = -1

  /** The visitor's recorded voices (asking who it is, his hello and answer). Off: the visitor is a real
   * person on the live camera, and nothing is said unless the user says it. */
  static cannedVoices = false
  /** Demo with the real doorbell phone: show only its live picture, never the built-in clip (dark until it arrives). */
  static liveOnly = false

  /** Event log for tests: "ask", "hello", "reply", "answer". */
  readonly played: string[] = []

  onReply: () => void = () => {}
  onAnswerFinished: () => void = () => {}
  onEndCall: () => void = () => {}

  get isOpen(): boolean {
    return this.sceneObject.isEnabledInHierarchy
  }

  get isVideoPlaying(): boolean {
    return !!this.videoControl && this.videoControl.getStatus() === VideoStatus.Playing
  }

  get isVoicePlaying(): boolean {
    return (this.voice && this.voice.isPlaying()) || (this.replyAudio && this.replyAudio.isPlaying())
  }

  get comingButtonObject(): SceneObject {
    return this.comingButton.getSceneObject()
  }

  get endButtonObject(): SceneObject {
    return this.endButton.getSceneObject()
  }

  onAwake(): void {
    this.createEvent("UpdateEvent").bind(() => this.tick())
  }

  build(): void {
    if (this.built) return
    this.built = true
    const W = this.screenWidth
    const H = this.screenHeight

    this.voice = this.sceneObject.createComponent("Component.AudioComponent")
    this.replyAudio = this.sceneObject.createComponent("Component.AudioComponent")

    // Header row above the feed.
    const headerY = H / 2 + 2.4
    const header = createChildSceneObjectWithParentLayer("DoorCamHeader", this.sceneObject)
    header.getTransform().setLocalPosition(new vec3(0, headerY, 0.1))
    makeIconBadge(header, "DoorCamBadge", this.cameraIcon, Palette.door, 3.4, new vec3(-W / 2 + 1.7, 0, 0))
    makeLabel(header, "DoorCamTitle", "Front door", {size: 48, pos: new vec3(-W / 2 + 4.2 + 5, 0, 0), width: 10, height: 2.4})
    const live = makeSurface(header, "DoorCamLive", {
      size: new vec2(4.6, 1.9),
      pos: new vec3(W / 2 - 7.6, 0, 0),
      radius: 0.95,
      fill: tint(Palette.live, 0.3),
      border: tint(Palette.live, 0.9),
      borderSize: 0.1,
    })
    makeLabel(live.getSceneObject(), "DoorCamLiveText", "●  LIVE", {
      size: 28,
      pos: new vec3(0, 0, 0.1),
      width: 4.4,
      color: Palette.text,
      align: TextAlignment.Center,
    })
    this.timerLabel = makeLabel(header, "DoorCamTimer", "0:00", {
      size: 34,
      pos: new vec3(W / 2 - 2.4, 0, 0),
      width: 4.4,
      color: Palette.textDim,
      align: TextAlignment.Right,
    })

    // Live feed on a rounded, bordered UIKit surface.
    const feedObj = createChildSceneObjectWithParentLayer("DoorCamFeed", this.sceneObject)
    const feed = feedObj.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
    feed.size = new vec2(W, H)
    feed.cornerRadius = 1.4
    feed.useTexture = true
    feed.texture = this.videoTexture
    this.feed = feed
    feed.border = true
    feed.borderSize = 0.12
    feed.borderColor = Palette.edge
    if (this.videoTexture && this.videoTexture.control) {
      this.videoControl = this.videoTexture.control as VideoTextureProvider
    }

    // "Reply sent" confirmation chip, bottom-left over the feed (hidden until used).
    const chip = makeSurface(this.sceneObject, "DoorCamReplyChip", {
      size: new vec2(12, 2.2),
      pos: new vec3(-W / 2 + 1 + 6, -H / 2 + 1 + 1.1, 0.15),
      radius: 1.1,
      fill: tint(Palette.ok, 0.3),
      border: tint(Palette.ok, 0.9),
      borderSize: 0.1,
    })
    this.chipFill = chip
    this.chipText = makeLabel(chip.getSceneObject(), "DoorCamReplyText", "✓  Reply sent", {
      size: 26,
      pos: new vec3(0, 0, 0.1),
      width: 11.6,
      align: TextAlignment.Center,
    })
    this.statusChip = chip.getSceneObject()
    this.statusChip.enabled = false

    // Buttons under the feed.
    const btnH = 5
    const rowObj = createChildSceneObjectWithParentLayer("DoorCamButtons", this.sceneObject)
    rowObj.getTransform().setLocalPosition(new vec3(0, -(H / 2 + 1.2 + btnH / 2), 0.2))
    const row = rowObj.createComponent(FlexLayout.getTypeName()) as FlexLayout
    row.direction = FlexDirection.Row
    row.justifyContent = FlexJustify.Center
    row.alignItems = FlexAlign.Center
    row.width = W
    row.height = btnH
    row.columnGap = 1.5

    this.comingButton = makeOptionButton(rowObj, {id: "ReplyButton", label: "Hold to talk", width: 13, primary: true, icon: this.comingIcon, onPress: () => {}}, btnH)
    // Push to talk: down opens the microphone, up (or sliding off) closes it.
    this.comingButton.onTriggerDown.add(() => {
      if (getTime() - this.openedAt > 0.8) this.talkStart()
    })
    this.comingButton.onTriggerUp.add(() => this.talkStop())
    this.comingButton.onTriggerEndOutside.add(() => this.talkStop())
    this.comingButton.onTriggerCanceled.add(() => this.talkStop())
    this.endButton = makeOptionButton(rowObj, {id: "EndCallButton", label: "End call", width: 10, primary: false, icon: this.endCallIcon, onPress: () => {}}, btnH)
    onDeliberatePress(this.endButton, () => this.openedAt, () => this.onEndCall())
    row.refreshChildren()
  }

  /** Opens the call: plays the clip, the user asks who it is and the driver answers. */
  open(): void {
    this.build()
    this.replied = false
    this.liveReplied = false
    this.talking = false
    this.talkStarted = false
    this.played.length = 0
    this.answeredAt = -1
    this.statusChip.enabled = false
    this.comingButton.inactive = false
    this.openedAt = getTime()
    this.timerLabel.text = "0:00"
    this.sceneObject.enabled = true
    fadeIn(this.sceneObject, this, 0.9)
    this.feed.texture = CameraCallScreen.liveOnly ? darkFeed() : this.videoTexture
    if (this.videoControl && !CameraCallScreen.liveOnly) {
      try {
        this.videoControl.play(-1)
      } catch (e) {
        print(`[CameraCallScreen] video play failed: ${e}`)
      }
    }
    if (!CameraCallScreen.cannedVoices) return
    if (this.askWho) {
      this.after(1.2, () => {
        if (this.replied || !this.sceneObject.enabled) return
        this.played.push("ask")
        this.replyAudio.audioTrack = this.askWho
        this.replyAudio.setOnFinish(() => {
          this.replyAudio.setOnFinish(() => {})
          if (!this.replied) this.playVoice(this.driverHello, "hello", 0.5)
        })
        this.replyAudio.play(1)
        reportSfx(this.replyAudio.audioTrack)
      })
    } else this.playVoice(this.driverHello, "hello", 0.6)
  }

  /** Closes the call: stops all media at once and fades the screen away. */
  close(): void {
    if (!this.built) return
    this.liveAt = -1
    this.feed.texture = this.videoTexture
    if (this.videoControl) {
      try {
        this.videoControl.stop()
      } catch (e) {
        print(`[CameraCallScreen] video stop failed: ${e}`)
      }
    }
    safeStop(this.voice)
    safeStop(this.replyAudio)
    fadeOut(this.sceneObject, this, 0.6)
  }

  /** Seconds since the driver finished answering, or -1 if he has not. */
  get answeredFor(): number {
    return this.answeredAt < 0 ? -1 : getTime() - this.answeredAt
  }

  private tick(): void {
    if (!this.built || !this.sceneObject.isEnabledInHierarchy) return
    const s = Math.floor(getTime() - this.openedAt)
    const txt = `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`
    if (this.timerLabel.text !== txt) this.timerLabel.text = txt
  }

  /** Whether the user's voice is going through right now (push to talk held). */
  get isTalking(): boolean {
    return this.talking
  }

  private chip(text: string, color: vec4): void {
    this.chipText.text = text
    this.chipFill.backgroundColor = tint(color, 0.3)
    this.chipFill.borderColor = tint(color, 0.9)
    if (!this.statusChip.enabled) {
      this.statusChip.enabled = true
      popIn(this.statusChip, this, 0.2)
    }
  }

  private talkStart(): void {
    if (this.replied || this.talking || !this.sceneObject.enabled) return
    this.talking = true
    this.talkAt = getTime()
    this.chip("●  Talking", TALK_COLOR)
    // Live (the preview's simulated home): the microphone itself goes to the door while held (PreviewLink);
    // no recording plays.
    if (!CameraCallScreen.cannedVoices) return
    if (this.talkStarted) {
      try {
        this.replyAudio.resume()
      } catch (e) {
        this.replyAudio.play(1)
        reportSfx(this.replyAudio.audioTrack)
      }
      return
    }
    this.talkStarted = true
    safeStop(this.voice)
    safeStop(this.replyAudio)
    this.played.push("reply")
    this.replyAudio.audioTrack = this.replyComing
    this.replyAudio.setOnFinish(() => {
      this.replyAudio.setOnFinish(() => {})
      this.replySent()
    })
    this.replyAudio.play(1)
    reportSfx(this.replyAudio.audioTrack)
  }

  private talkStop(): void {
    if (!this.talking) return
    this.talking = false
    if (this.replied) return
    if (!CameraCallScreen.cannedVoices) {
      this.chip("Muted · hold to talk", Palette.edge)
      // The first real reply counts as replying; the button stays usable for the rest of the call.
      if (!this.liveReplied && getTime() - this.talkAt > 0.6) {
        this.liveReplied = true
        this.played.push("reply")
        this.onReply()
        this.visitorAnswers()
      }
      return
    }
    // Not held: nothing goes through.
    try {
      if (this.replyAudio.isPlaying()) this.replyAudio.pause()
    } catch (e) {
      safeStop(this.replyAudio)
    }
    this.chip("Muted · hold to talk", Palette.edge)
  }

  private replySent(): void {
    if (this.replied) return
    this.replied = true
    this.talking = false
    this.comingButton.inactive = true
    this.chip("✓  Reply sent", Palette.ok)
    this.onReply()
    this.visitorAnswers()
  }

  /** The visitor heard the reply. With canned voices he answers first; otherwise it counts at once. */
  private visitorAnswers(): void {
    const done = () => {
      this.answeredAt = getTime()
      this.onAnswerFinished()
    }
    if (CameraCallScreen.cannedVoices) this.playVoice(this.driverAnswer, "answer", this.answerDelay, done)
    else done()
  }

  /** A frame from the live doorbell camera (the simulated home's camera): it replaces the clip. */
  showLive(tex: Texture): void {
    if (!this.built || !this.isOpen) return
    if (this.liveAt < 0 && this.videoControl) {
      try {
        this.videoControl.stop()
      } catch (e) {
        // not playing
      }
    }
    this.liveAt = getTime()
    this.feed.texture = tex
  }

  /** Sends the whole reply at once (the story's "reply" command, without the button). */
  reply(): void {
    if (this.replied) return
    this.replied = true
    this.comingButton.inactive = true
    this.chip("✓  Reply sent", Palette.ok)
    safeStop(this.voice)
    safeStop(this.replyAudio)
    this.played.push("reply")
    this.replyAudio.audioTrack = this.replyComing
    this.replyAudio.setOnFinish(() => {
      this.replyAudio.setOnFinish(() => {})
      this.visitorAnswers()
    })
    this.replyAudio.play(1)
    reportSfx(this.replyAudio.audioTrack)
    this.onReply()
  }

  private after(seconds: number, fn: () => void): void {
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(fn)
    ev.reset(seconds)
  }

  private playVoice(track: AudioTrackAsset, tag: string, delay: number, done?: () => void): void {
    const ev = this.createEvent("DelayedCallbackEvent")
    ev.bind(() => {
      if (!this.sceneObject.enabled || (tag === "hello" && this.replied)) return
      this.voice.audioTrack = track
      this.voice.setOnFinish(() => {
        this.voice.setOnFinish(() => {})
        if (done) done()
      })
      this.voice.play(1)
      reportSfx(this.voice.audioTrack)
      this.played.push(tag)
    })
    ev.reset(delay)
  }
}

/** Stop an AudioComponent without throwing when its player has already finished. */
function safeStop(a: AudioComponent): void {
  try {
    if (a && a.isPlaying()) a.stop(false)
  } catch (e) {
    // player already released: nothing to stop
  }
}

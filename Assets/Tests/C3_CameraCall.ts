import {Scenario} from "Leaf.lspkg/Scenarios/scenario/Scenario"
import {ScenarioConfig} from "Leaf.lspkg/Scenarios/scenario/ScenarioConfig"
import {findInteractableByName} from "Leaf.lspkg/Interactors/InteractableUtils"
import {waitUntil, sleep} from "Leaf.lspkg/Utils/common/Utils"
import {expect} from "Leaf.lspkg/Utils/common/Expect"
import {director, hold, pinch, waitDoorbell} from "./TestHelpers"

/** 3. View camera feed: video + voice; push to talk: a short hold mutes on release, holding on sends the reply
 *  and the driver answers; End call closes. */
@component
export class C3_CameraCall extends Scenario {
  async run(_config?: ScenarioConfig): Promise<void> {
    const d = await waitDoorbell()
    await pinch("DoorbellCard")
    await pinch("ViewCameraButton")
    const call = d.callScreenComponent
    await waitUntil(() => call.isOpen, 3000, () => "call screen did not open")
    // The card fades away (~0.6 s) once attended to.
    await waitUntil(() => !d.doorbellAlert.isVisible, 1500, () => "card did not fade away after opening the call")
    await waitUntil(() => call.isVideoPlaying, 3000, () => "video not playing")
    await waitUntil(() => call.played.indexOf("hello") >= 0 && call.isVoicePlaying, 7000, () => "driver hello not playing")
    // A short hold: the voice starts, and stops going through on release.
    await hold("ReplyButton", 800)
    expect(call.played.indexOf("reply") >= 0, "talking started").toBeTruthy()
    expect(call.isTalking, "muted after letting go").toBeFalsy()
    await sleep(1200)
    expect(call.played.indexOf("answer") < 0, "no answer to half a reply").toBeTruthy()
    // Hold on until the reply is through: the button goes inactive once it is sent, which ends the hold early.
    await hold("ReplyButton", 3200).catch((e) => {
      if (!d.hasEvent("reply_sent")) throw e
    })
    expect(d.hasEvent("reply_sent"), "reply sent while held").toBeTruthy()
    await waitUntil(() => call.played.indexOf("answer") >= 0, 6000, () => `answer not played: ${call.played}`)
    await waitUntil(() => d.hasEvent("driver_answered"), 5000, () => "answer did not finish")
    expect(call.played.filter((p) => p === "answer").length, "driver answers once").toBe(1)
    await pinch("EndCallButton")
    // Media stops at once; the screen then fades away.
    expect(call.isVideoPlaying, "video stopped").toBeFalsy()
    expect(call.isVoicePlaying, "voice stopped").toBeFalsy()
    await waitUntil(() => !call.isOpen, 3000, () => "call screen did not close")
  }
}

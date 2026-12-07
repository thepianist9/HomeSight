import {ScenarioMetadata} from "Leaf.lspkg/Scenarios/scenario/ScenarioMetadata"
import {scenariosIndex} from "Leaf.lspkg/Scenarios/decorator/ScenarioIndexDecorator"
import {C1_DoorbellAppears} from "./C1_DoorbellAppears"
import {C2_PinchShowsOptions_CancelCloses} from "./C2_PinchShowsOptions_CancelCloses"
import {C3_CameraCall} from "./C3_CameraCall"
import {C4_HouseSoundsOnSource} from "./C4_HouseSoundsOnSource"
import {C5_OvenDone} from "./C5_OvenDone"
import {C6_HomePanel} from "./C6_HomePanel"
import {C7_SmartDevices} from "./C7_SmartDevices"
import {C8_SnowHeater} from "./C8_SnowHeater"
import {C9_DialByHand} from "./C9_DialByHand"

@component
export class HomeSoundAlertsScenarioIndex extends BaseScriptComponent {
  @scenariosIndex
  static readonly scenarios: ScenarioMetadata[] = [
    {id: "c1_doorbell_appears", typename: C1_DoorbellAppears.getTypeName()},
    {id: "c2_pinch_options_cancel", typename: C2_PinchShowsOptions_CancelCloses.getTypeName()},
    {id: "c3_camera_call", typename: C3_CameraCall.getTypeName()},
    {id: "c4_house_sounds", typename: C4_HouseSoundsOnSource.getTypeName()},
    {id: "c5_oven_done", typename: C5_OvenDone.getTypeName(), parameters: {__leaf__timeout_secs: "90"}},
    {id: "c6_home_panel", typename: C6_HomePanel.getTypeName(), parameters: {__leaf__timeout_secs: "120"}},
    {id: "c7_smart_devices", typename: C7_SmartDevices.getTypeName(), parameters: {__leaf__timeout_secs: "90"}},
    {id: "c8_snow_heater", typename: C8_SnowHeater.getTypeName(), parameters: {__leaf__timeout_secs: "90"}},
    {id: "c9_dial_by_hand", typename: C9_DialByHand.getTypeName(), parameters: {__leaf__timeout_secs: "90"}},
  ]
}

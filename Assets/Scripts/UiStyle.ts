import {reportSfx} from "./SfxLog"
import {RoundedRectangle} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {addContentToElement} from "UIKit.lspkg/Scripts/Components/Content/ElementContentFactory"
import {ElementContent, TextAlignment} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"

/**
 * Shared visual language for HomeSight panels (see References/design-notes.md).
 *
 * Spectacles has an additive display: black is transparent and adds no light.
 * - Panels are a dark, neutral "container" with bright text on top (light surfaces halate).
 * - Accents are desaturated and lean toward white; saturated colours vanish against the room.
 * - Colour is used sparingly, mostly on the icon badge, to say which sound it is.
 */
export const Palette = {
  text: new vec4(1, 1, 1, 1),
  textDim: new vec4(0.95, 0.96, 0.98, 1),
  textFaint: new vec4(0.84, 0.86, 0.9, 1),
  // Spectacles show dark as see-through: a mid plate keeps the panel visible over a bright room.
  surface: new vec4(0.2, 0.21, 0.24, 1),
  edge: new vec4(0.36, 0.38, 0.42, 1),
  door: new vec4(0.62, 0.94, 1.0, 1.0),
  oven: new vec4(1.0, 0.84, 0.6, 1.0),
  live: new vec4(1.0, 0.6, 0.56, 1.0),
  ok: new vec4(0.66, 1.0, 0.82, 1.0),
}

// ---- Type ----------------------------------------------------------------------------------

let uiFont: Font | null = null

/** Use this font for all panel text (set once at start). */
export function setUiFont(font: Font | null): void {
  uiFont = font
}

/** Sturdy font with slightly open letter spacing, for legibility on a see-through display. */
export function styleText(c: ElementContent, spacing = 0.6): void {
  const t = c.textComponent
  if (!t) return
  if (uiFont) t.font = uiFont
  t.letterSpacing = spacing
}

// ---- Feedback sound ------------------------------------------------------------------------

let tapAudio: AudioComponent | null = null

/** Set the soft tap played when a button press is accepted. */
export function setTapSound(owner: SceneObject, track: AudioTrackAsset | null): void {
  if (!track) return
  tapAudio = owner.createComponent("Component.AudioComponent")
  tapAudio.audioTrack = track
}

/** Play the tap (confirms a press was recognised). */
export function playTap(): void {
  if (!tapAudio) return
  try {
    if (tapAudio.isPlaying()) tapAudio.stop(false)
    tapAudio.play(1)
    reportSfx(tapAudio.audioTrack)
  } catch (e) {
    // audio not ready: skip the tap
  }
}

/**
 * Dimmed version of a colour. On an additive display brightness is opacity,
 * so a dim tint reads as a translucent wash of that colour.
 */
export function tint(c: vec4, k: number): vec4 {
  return new vec4(c.x * k, c.y * k, c.z * k, 1)
}

/** A standalone text label, left/centre/right aligned inside a fixed box. */
export function makeLabel(
  parent: SceneObject,
  name: string,
  text: string,
  opts: {size: number; pos: vec3; width: number; height?: number; color?: vec4; align?: TextAlignment},
): ElementContent {
  const obj = createChildSceneObjectWithParentLayer(name, parent)
  obj.getTransform().setLocalPosition(opts.pos)
  const c = addContentToElement(obj, {
    text,
    textSize: opts.size,
    sizeOverride: new vec2(opts.width, opts.height ?? 2),
    textAlignment: opts.align ?? TextAlignment.Left,
  })
  c.useTextColorOverride = true
  c.textColorOverride = opts.color ?? Palette.text
  styleText(c)
  return c
}

/** Two-colour fill from the top-left to the bottom-right of a surface. */
export function blend(r: RoundedRectangle, a: vec4, b: vec4, radial = false): void {
  r.baseType = "Gradient"
  r.gradientType = radial ? "Radial" : "Linear"
  r.setBackgroundGradientPositions(radial ? new vec2(0, 0.2) : new vec2(-0.7, 1), radial ? new vec2(1, 1) : new vec2(0.7, -1))
  r.setBackgroundGradientStop(0, {color: a, percent: 0, enabled: true})
  r.setBackgroundGradientStop(1, {color: b, percent: 1, enabled: true})
}

/** Panels: smoked glass, lit from the top, with a rim that catches the light. */
function glass(r: RoundedRectangle): void {
  blend(r, new vec4(0.23, 0.27, 0.36, 1), new vec4(0.06, 0.07, 0.1, 1))
  r.border = true
  r.borderSize = 0.12
  r.borderType = "Gradient"
  r.borderGradientType = "Linear"
  r.setBorderGradientPositions(new vec2(-0.6, 1), new vec2(0.6, -1))
  r.setBorderGradientStop(0, {color: new vec4(0.82, 0.88, 1, 1), percent: 0, enabled: true})
  r.setBorderGradientStop(1, {color: new vec4(0.2, 0.22, 0.28, 1), percent: 1, enabled: true})
}

/** A rounded surface (fill + optional border). */
export function makeSurface(
  parent: SceneObject,
  name: string,
  opts: {size: vec2; pos: vec3; radius: number; fill: vec4; border?: vec4; borderSize?: number},
): RoundedRectangle {
  const obj = createChildSceneObjectWithParentLayer(name, parent)
  obj.getTransform().setLocalPosition(opts.pos)
  const r = obj.createComponent(RoundedRectangle.getTypeName()) as RoundedRectangle
  r.size = opts.size
  r.cornerRadius = opts.radius
  r.backgroundColor = opts.fill
  if (opts.fill === Palette.surface && opts.size.y > 3) glass(r)
  if (opts.border) {
    r.border = true
    r.borderSize = opts.borderSize ?? 0.12
    r.borderColor = opts.border
  }
  return r
}

/** Circular accent badge with an icon in the middle. */
export function makeIconBadge(parent: SceneObject, name: string, icon: Texture | null, accent: vec4, diameter: number, pos: vec3): SceneObject {
  const badge = makeSurface(parent, name, {
    size: new vec2(diameter, diameter),
    pos,
    radius: diameter / 2,
    fill: tint(accent, 0.24),
    border: tint(accent, 0.9),
    borderSize: 0.12,
  })
  blend(badge, tint(accent, 0.62), tint(accent, 0.12), true)
  if (icon) {
    const iconObj = createChildSceneObjectWithParentLayer(`${name}_Icon`, badge.getSceneObject())
    iconObj.getTransform().setLocalPosition(new vec3(0, 0, 0.1))
    const c = addContentToElement(iconObj, {leadingIcon: icon, sizeOverride: new vec2(diameter * 0.6, diameter * 0.6)})
    c.leadingIconSize = diameter * 0.56
  }
  return badge.getSceneObject()
}

/** All UIKit components in a subtree that expose `opacity` (buttons, surfaces, text, icons). */
export function opacityTargets(root: SceneObject, out: {opacity: number}[] = []): {opacity: number}[] {
  const comps = root.getComponents("Component.ScriptComponent") as any[]
  for (const c of comps) {
    try {
      if (c && typeof c.opacity === "number") out.push(c)
    } catch (e) {
      // not opacity-controllable
    }
  }
  for (let i = 0; i < root.getChildrenCount(); i++) opacityTargets(root.getChild(i), out)
  return out
}

const fading = new Map<SceneObject, UpdateEvent>()

/**
 * The resting scale of each animated panel. Anchored panels are scaled for distance, so
 * animations scale relative to this instead of assuming 1.
 */
const baseScale = new Map<SceneObject, vec3>()
function restingScale(target: SceneObject): vec3 {
  if (!running.has(target) && !fading.has(target) && !fadingIn.has(target)) {
    baseScale.set(target, target.getTransform().getLocalScale())
  }
  return baseScale.get(target) ?? target.getTransform().getLocalScale()
}

/** Call after changing a panel's scale on purpose (e.g. anchoring it), before animating. */
export function setRestingScale(target: SceneObject, scale: vec3): void {
  baseScale.set(target, scale)
}

/** True while `target` is fading out. */
export function isFading(target: SceneObject): boolean {
  return fading.has(target)
}

/**
 * Fade a panel away (opacity 1 -> 0, slight shrink), then disable it and restore opacity
 * so it is ready to be shown again. Used once an alert has been attended to.
 */
export function fadeOut(target: SceneObject, owner: BaseScriptComponent, seconds = 0.6, done?: () => void): void {
  if (!target.enabled || fading.has(target)) return
  const tr = target.getTransform()
  const items = opacityTargets(target)
  const start = items.map(() => 1)
  const scale0 = restingScale(target)
  stopFadeIn(target, owner)
  let t = 0
  const ev = owner.createEvent("UpdateEvent")
  fading.set(target, ev)
  ev.bind(() => {
    // Destroyed while fading (a device button rebuilt): stop.
    if (isNull(target)) {
      owner.removeEvent(ev)
      return
    }
    t += getDeltaTime()
    const u = Math.min(1, t / seconds)
    const e = u * u * (3 - 2 * u)
    items.forEach((c, i) => (c.opacity = start[i] * (1 - e)))
    tr.setLocalScale(scale0.uniformScale(1 - 0.05 * e))
    if (u >= 1) {
      owner.removeEvent(ev)
      fading.delete(target)
      target.enabled = false
      items.forEach((c, i) => (c.opacity = start[i]))
      tr.setLocalScale(scale0)
      if (done) done()
    }
  })
}

/** Cancel a running fade (e.g. the panel is shown again before it finished). */
export function cancelFade(target: SceneObject, owner: BaseScriptComponent): void {
  const ev = fading.get(target)
  if (!ev) return
  owner.removeEvent(ev)
  fading.delete(target)
  opacityTargets(target).forEach((c) => (c.opacity = 1))
  const b = baseScale.get(target)
  if (b) target.getTransform().setLocalScale(b)
}

const fadingIn = new Map<SceneObject, UpdateEvent>()

function stopFadeIn(target: SceneObject, owner: BaseScriptComponent): void {
  const ev = fadingIn.get(target)
  if (!ev) return
  owner.removeEvent(ev)
  fadingIn.delete(target)
}

/**
 * Gentle arrival for alerts: opacity 0 -> 1 and scale 0.96 -> 1 with ease-out, over ~1.2 s.
 * Slow enough to invite attention rather than demand it (a 0.5 s fade reads as a blink).
 */
export function fadeIn(target: SceneObject, owner: BaseScriptComponent, seconds = 1.2): void {
  cancelFade(target, owner)
  stopFadeIn(target, owner)
  const tr = target.getTransform()
  const scale1 = restingScale(target)
  const items = opacityTargets(target)
  items.forEach((c) => (c.opacity = 0))
  tr.setLocalScale(scale1.uniformScale(0.96))
  let t = 0
  const ev = owner.createEvent("UpdateEvent")
  fadingIn.set(target, ev)
  ev.bind(() => {
    // Destroyed while fading (a device button rebuilt): stop.
    if (isNull(target)) {
      owner.removeEvent(ev)
      return
    }
    t += getDeltaTime()
    const u = Math.min(1, t / seconds)
    const e = 1 - Math.pow(1 - u, 3)
    items.forEach((c) => (c.opacity = e))
    tr.setLocalScale(scale1.uniformScale(0.96 + 0.04 * e))
    if (u >= 1) {
      owner.removeEvent(ev)
      fadingIn.delete(target)
    }
  })
}

/**
 * Gentle appear animation: scale 0.9 -> 1 with a soft overshoot over ~0.25 s.
 * Runs on `owner`'s update loop; restarting cancels the previous run.
 */
const running = new Map<SceneObject, UpdateEvent>()
export function popIn(target: SceneObject, owner: BaseScriptComponent, seconds = 0.26): void {
  const tr = target.getTransform()
  const base = restingScale(target)
  const prev = running.get(target)
  if (prev) owner.removeEvent(prev)
  let t = 0
  tr.setLocalScale(base.uniformScale(0.9))
  const ev = owner.createEvent("UpdateEvent")
  running.set(target, ev)
  ev.bind(() => {
    // Destroyed while fading (a device button rebuilt): stop.
    if (isNull(target)) {
      owner.removeEvent(ev)
      return
    }
    t += getDeltaTime()
    const u = Math.min(1, t / seconds)
    // easeOutBack
    const c1 = 1.4
    const e = 1 + (c1 + 1) * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2)
    tr.setLocalScale(base.uniformScale(0.9 + 0.1 * e))
    if (u >= 1) {
      owner.removeEvent(ev)
      running.delete(target)
    }
  })
}

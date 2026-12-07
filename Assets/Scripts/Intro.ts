import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import {Palette, fadeIn, fadeOut, makeIconBadge, makeLabel, makeSurface, setRestingScale} from "./UiStyle"

/**
 * First-run moment: a short, calm welcome placed in the room ahead of the user, telling them
 * how alerts work, then it fades away before the first alert. New users may not realise they
 * can look around, so it says where alerts appear and what the edge squiggles mean.
 */
export function showIntro(
  owner: BaseScriptComponent,
  parent: SceneObject,
  camera: Transform,
  icon: Texture | null,
  opts: {appearAt: number; holdSeconds: number; distance?: number},
): SceneObject {
  const root = createChildSceneObjectWithParentLayer("IntroPanel", parent)
  const W = 27
  const H = 9.5
  makeSurface(root, "IntroBackdrop", {
    size: new vec2(W, H),
    pos: new vec3(0, 0, -0.05),
    radius: 2.2,
    fill: Palette.surface,
    border: Palette.edge,
    borderSize: 0.08,
  })
  makeIconBadge(root, "IntroBadge", icon, Palette.door, 4.6, new vec3(-W / 2 + 1.2 + 2.3, 0, 0.15))
  const textLeft = -W / 2 + 1.2 + 4.6 + 1.2
  const textW = W / 2 - 1.2 - textLeft
  const textX = textLeft + textW / 2
  makeLabel(root, "IntroTitle", "HomeSight", {size: 48, pos: new vec3(textX, 2.4, 0.15), width: textW, height: 2.4})
  makeLabel(root, "IntroLine1", "Alerts appear where the sound is.", {
    size: 33,
    pos: new vec3(textX, 0.0, 0.15),
    width: textW,
    color: Palette.textDim,
  })
  makeLabel(root, "IntroLine2", "Follow the lines at the edge of your view.", {
    size: 33,
    pos: new vec3(textX, -2.2, 0.15),
    width: textW,
    color: Palette.textDim,
  })

  // Place it in the room ahead of the user, a little below eye level, facing them.
  const distance = opts.distance ?? 100
  const camPos = camera.getWorldPosition()
  const fwd = camera.forward.uniformScale(-1)
  fwd.y = 0
  const dir = fwd.length > 0.001 ? fwd.normalize() : new vec3(0, 0, -1)
  const pos = camPos.add(dir.uniformScale(distance)).add(new vec3(0, -12, 0))
  const tr = root.getTransform()
  tr.setWorldPosition(pos)
  tr.setWorldRotation(quat.lookAt(dir.uniformScale(-1), vec3.up()))
  const scale = vec3.one().uniformScale(distance / 55)
  tr.setWorldScale(scale)
  setRestingScale(root, tr.getLocalScale())
  root.enabled = false

  const later = (seconds: number, fn: () => void) => {
    const ev = owner.createEvent("DelayedCallbackEvent")
    ev.bind(fn)
    ev.reset(seconds)
  }
  later(opts.appearAt, () => {
    root.enabled = true
    fadeIn(root, owner, 1.2)
  })
  later(opts.appearAt + opts.holdSeconds, () => fadeOut(root, owner, 0.9))
  return root
}

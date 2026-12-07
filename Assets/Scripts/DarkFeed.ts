/** A 1x1 black texture: a camera view with nothing to show yet (the demo never shows the built-in clip). */
let dark: Texture | null = null
export function darkFeed(): Texture {
  if (!dark) {
    const t = ProceduralTextureProvider.create(1, 1, Colorspace.RGBA)
    ;(t.control as ProceduralTextureProvider).setPixels(0, 0, 1, 1, new Uint8Array([8, 9, 11, 255]))
    dark = t
  }
  return dark
}

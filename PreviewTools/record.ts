// EDITOR API code, run in Lens Studio through ExecuteEditorCode (not part of the lens).
// Records Preview 1 as numbered JPEG frames for ffmpeg (no screen-recording permission needed).
// Once run, it also listens to the lens: {type: "rec", dir} starts a take, {type: "rec", stop: true} stops it
// (PreviewLink's "rec:<folder>" / "rec:stop" commands, so PreviewTools/shoot.mjs can record take after take).
// Args: {dir, fps?, width?, quality? (JPEG, default 95)} starts now, {stop: true} stops, {off: true} removes the listener. Lasts until Lens Studio closes.
const Ui: any = await import("LensStudio:Ui")
const g: any = globalThis
const a: any = args as any
const R: any = (g.__recorder = g.__recorder || {take: null, conn: null, fps: 24, width: 1600, takes: 0})
const stopTake = () => {
  const t = R.take
  if (!t) return null
  t.stop = true
  clearInterval(t.iv)
  R.take = null
  return {dir: t.dir, frames: t.n, seconds: (Date.now() - t.t0) / 1000, ms: t.ms, misses: t.misses, error: t.error}
}
const findPanel = () => {
  const gui: any = pluginSystem.findInterface(Ui.IGui)
  let panel: any = null
  for (const ws of gui.workspaces.all) for (const p of ws.dockManager.panels) if (p && p.isOfType("IPreviewPanel") && (!panel || p.title === "Preview 1")) panel = p
  return panel
}
// The panel is looked up while this script runs (pluginSystem is gone once it returns) and kept.
R.panel = findPanel() || R.panel
const startTake = (dir: string) => {
  stopTake()
  const panel = R.panel
  if (!panel) return "no preview panel"
  const t: any = (R.take = {dir, n: 0, t0: Date.now(), ms: 0, misses: 0, error: "", stop: false})
  t.iv = setInterval(() => {
    if (t.stop) return
    const t1 = Date.now()
    try {
      const w = panel.widget, im = w.grab(), bar = Math.round(29 * (w.devicePixelRatio || 1))
      im.crop(new Ui.Rect(0, bar, im.width, im.height - 2 * bar))
      if (im.width > R.width) im.resize(R.width, Math.round((im.height * R.width) / im.width))
      t.n++
      im.save(new Editor.Path(dir + "/f" + String(t.n).padStart(5, "0") + ".jpg"), R.quality || 95)
    } catch (e) {
      t.misses++
      t.error = String(e)
    }
    t.ms = Date.now() - t1
  }, Math.round(1000 / R.fps))
  R.takes++
  return {recording: panel.title, dir}
}
if (a.off) {
  if (R.conn) R.conn.disconnect()
  R.conn = null
  return stopTake() ?? "off"
}
if (a.fps) R.fps = a.fps
if (a.width) R.width = a.width
if (a.quality) R.quality = a.quality
if (R.conn && R.connPanel !== R.panel) { R.conn.disconnect(); R.conn = null }
if (!R.conn) {
  const panel = R.panel
  R.connPanel = panel
  if (panel)
    R.conn = panel.onMessage.connect((raw: any) => {
      const m = raw && raw.data
      if (!m || m.type !== "rec") return
      try {
        if (m.stop) R.last = stopTake()
        else if (typeof m.dir === "string" && m.dir.startsWith("/")) startTake(m.dir)
      } catch (e) {
        R.lastError = String(e)
      }
    })
}
if (a.stop) return stopTake() ?? R.last ?? "not recording"
if (a.dir) return startTake(a.dir)
return {listening: !!R.conn, takes: R.takes, last: R.last ?? null, lastError: R.lastError ?? ""}

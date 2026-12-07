// EDITOR API code, run in Lens Studio through ExecuteEditorCode (not part of the lens).
// Mirrors the visible preview: saves frames for the local mirror page while one is open, and applies
// the camera moves and presses that the page sends through the lens link (PreviewLink).
// Lasts until Lens Studio closes. Args: {frame: absolute path of the JPEG}, or {off: true} to stop.
const Ui: any = await import("LensStudio:Ui")
const P: any = await import("LensStudio:Preview")
const g: any = globalThis
for (const k of ["__headToPreview", "__mirror"]) if (g[k]) { g[k].off = true; if (g[k].iv) clearInterval(g[k].iv); for (const c of g[k].conns) c.disconnect(); delete g[k] }
for (const k of ["__poseProbe", "__shot", "__p", "__P", "__t"]) delete g[k]
if ((args as any).off) return "off"
const st: any = (g.__mirror = {conns: [], poses: 0, touches: 0, frames: 0, errors: 0, lastError: "", off: false})
const file = new Editor.Path((args as any).frame)
const gui: any = pluginSystem.findInterface(Ui.IGui)
const V: any = g.vec3, Q: any = g.quat, M: any = g.mat4, V2: any = g.vec2, S: any = P.GestureState
const one = new V(1, 1, 1), fail = (e: any) => { st.errors++; st.lastError = String(e) }
const attach = (panel: any) => {
  let base: any = null
  // The preview room (PreviewTools/room) reads commands from the camera position: 12 bits, in steps of
  // 0.01 mm. Changed slots go first, then all of them in turn; each is held for about a tenth of a second.
  const G = .016, L = .001, room: any = {slots: [], dirty: [], i: 0, until: 0, nudge: 0, posed: 0, last: ""}
  const place = (x: number, y: number, z: number, q: any) => {
    const now = Date.now()
    if (room.slots.length) {
      if (now > room.until) {
        const d = room.dirty.findIndex((n: number) => n > 0)
        if (d >= 0) { room.i = d; room.dirty[d]-- } else room.i = (room.i + 1) % room.slots.length
        room.until = now + 110
      }
      const v = room.slots[room.i], code = room.i | v << 3 | ((room.i * 5 + v * 3 + (v >> 3) + 1) & 7) << 9
      const enc = (a: number, n: number) => Math.round(a / G) * G + n * L
      x = enc(x, code & 15); y = enc(y, code >> 4 & 15); z = enc(z, code >> 8)
      if (room.last === [x, y, z].join()) x += G // the room only counts poses that differ
      room.last = [x, y, z].join()
    }
    panel.pose = M.compose(new V(x, y, z), q, one)
  }
  const tell = (slots: number[]) => {
    slots.forEach((v, i) => { if (room.slots[i] !== v) { room.dirty[i] = 2; room.nudge = Date.now() + 1500 } else room.dirty[i] = room.dirty[i] || 0 })
    room.slots = slots
    // The lens says it all again every 2 s: send it all again too, so a change the room missed (a dropped pose,
    // a reloaded room) is put right within a couple of seconds instead of staying wrong.
    room.nudge = Math.max(room.nudge, Date.now() + 1000)
  }
  // Nobody is moving the camera: pass a change on from where it stands.
  const tickRoom = () => {
    const now = Date.now()
    if (now > room.nudge || now - room.posed < 200) return
    const c = panel.pose
    place(c.column3.x, c.column3.y, c.column3.z, Q.fromRotationMat4(c))
  }
  const iv = setInterval(() => { try { if (st.off) clearInterval(iv); else tickRoom() } catch (e) { clearInterval(iv); fail(e) } }, 33)
  // The panel's own picture, whatever its shape, minus the toolbars (29 points above and below).
  // Synchronous; the lens ticks evenly, and only while a mirror page is open.
  const capture = () => {
    const t0 = Date.now(), w = panel.widget, im = w.grab(), bar = Math.round(29 * (w.devicePixelRatio || 1))
    im.crop(new Ui.Rect(0, bar, im.width, im.height - 2 * bar))
    const k = Math.min(1, 1400 / im.width, 1000 / im.height)
    if (k < 1) im.resize(Math.round(im.width * k), Math.round(im.height * k))
    im.save(file); st.frames++; st.ms = Date.now() - t0; st.size = [im.width, im.height]
  }
  return panel.onMessage.connect((raw: any) => {
    const m = raw && raw.data
    if (!m) return
    try {
      if (m.type === "headPing") panel.postMessage({type: "headAck"})
      else if (m.type === "mirrorTick") capture()
      else if (m.type === "room") tell(m.slots)
      else if (m.type === "mirrorTouch") {
        const at = new V2(m.x, m.y)
        if (m.s === "hover") panel.sendGesture(new P.Hover(S.Changed, at))
        else panel.sendGesture(new P.Touch(m.s === "began" ? S.Began : m.s === "changed" ? S.Changed : m.s === "ended" ? S.Ended : S.Canceled, [at]))
        st.touches++
      } else if (m.type === "headPose") {
        if (m.end) { base = null; return }
        const q = new Q(m.q[3], m.q[0], m.q[1], m.q[2])
        room.posed = Date.now()
        if (m.abs) place(m.p[0], m.p[1], m.p[2], q)
        else {
          if (m.start || !base) { // start from where the camera is, level
            const c = panel.pose, f = c.column2
            base = {x: c.column3.x, y: c.column3.y, z: c.column3.z, yaw: Q.angleAxis(Math.atan2(f.x, f.z), new V(0, 1, 0))}
          }
          const d = M.compose(new V(0, 0, 0), base.yaw, one).multiplyDirection(new V(m.p[0], m.p[1], m.p[2]))
          place(base.x + d.x, base.y + d.y, base.z + d.z, base.yaw.multiply(q))
        }
        st.poses++
      }
    } catch (e) { fail(e) }
  })
}
// Preview panels come and go (closing, reopening, layout changes): keep attached to the ones that exist.
let links: any[] = []
const scan = () => {
  if (st.off) return
  try {
    const now: any[] = []
    for (const ws of gui.workspaces.all) for (const p of ws.dockManager.panels) if (p && p.isOfType("IPreviewPanel")) now.push(p)
    links = links.filter(l => {
      const ok = l.conn.isConnected && now.some(p => p.isSame(l.panel))
      if (!ok) { l.conn.disconnect(); st.reattached = (st.reattached || 0) + 1 }
      return ok
    })
    for (const p of now) if (!links.some(l => l.panel.isSame(p))) links.push({panel: p, title: p.title, conn: attach(p)})
    st.conns = links.map(l => l.conn)
  } catch (e) { fail(e) }
}
scan()
st.iv = setInterval(scan, 1000)
return {mirroring: links.map(l => l.title), errors: st.lastError}

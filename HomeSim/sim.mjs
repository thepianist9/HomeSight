// The simulated home, outside the lens. Reads home.json (where things are, where you start, which sensors there
// are and what they report when), sends the layout to each lens preview that connects, and plays the sensors'
// script against that lens's clock. The control page can also fire any sensor by hand.
// Runs inside QuestSim/server.mjs, so it listens on 127.0.0.1 only, like the rest of it.
import fs from 'node:fs'; import path from 'node:path'; import {fileURLToPath} from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
// HOME_LAYOUT picks another layout file in HomeSim (e.g. home-splat.json for the Splat Home room); home.json by default.
export const HOME_FILE = path.join(here, path.basename(process.env.HOME_LAYOUT || 'home.json'))

const num = v => typeof v === 'number' && Number.isFinite(v)
const vec = (a, n) => Array.isArray(a) && a.length === n && a.every(num)

/** Checks a home file and returns it trimmed to what the lens understands, or throws with the reason. */
export function readHome(text) {
  const h = JSON.parse(text), out = {name: String(h.name || 'Home').slice(0, 60), room: typeof h.room === 'string' ? h.room.slice(0, 200) : undefined, devices: [], sensors: [], walls: []}
  if (h.start) {
    if (!vec(h.start.at, 3) || !vec(h.start.lookAt, 3)) throw new Error('start needs at and lookAt, [x, y, z] each')
    out.start = {at: h.start.at, lookAt: h.start.lookAt}
  }
  for (const d of h.devices || []) {
    if (!/^[A-Za-z][\w-]{0,30}$/.test(d.id || '')) throw new Error(`device id "${d.id}" is not a plain name`)
    if (!vec(d.at, 3)) throw new Error(`device ${d.id}: at must be [x, y, z]`)
    const o = {id: d.id, at: d.at}
    if (d.label) o.label = String(d.label).slice(0, 40)
    if (d.shape) o.shape = String(d.shape)
    if (d.shapeSize) { if (!vec(d.shapeSize, 2)) throw new Error(`device ${d.id}: shapeSize must be [w, h]`); o.shapeSize = d.shapeSize }
    if (d.shapeOffset) { if (!vec(d.shapeOffset, 3)) throw new Error(`device ${d.id}: shapeOffset must be [x, y, z]`); o.shapeOffset = d.shapeOffset }
    if (d.shapeYaw !== undefined) { if (!num(d.shapeYaw)) throw new Error(`device ${d.id}: shapeYaw must be a number`); o.shapeYaw = d.shapeYaw }
    // Where the lens draws the device's circle (set by dragging it in the lens, or by hand).
    if (d.icon !== undefined) { if (!vec(d.icon, 3)) throw new Error(`device ${d.id}: icon must be [x, y, z]`); o.icon = d.icon }
    out.devices.push(o)
  }
  const ids = new Set(out.devices.map(d => d.id))
  for (const s of h.sensors || []) {
    if (!/^[A-Za-z][\w-]{0,30}$/.test(s.id || '')) throw new Error(`sensor id "${s.id}" is not a plain name`)
    if (!['button', 'timer', 'temperature'].includes(s.kind)) throw new Error(`sensor ${s.id}: kind must be button, timer or temperature`)
    if (s.device && !ids.has(s.device)) throw new Error(`sensor ${s.id}: no device "${s.device}"`)
    const script = (s.script || []).map(e => {
      if (!num(e.at) || e.at < 0) throw new Error(`sensor ${s.id}: each script step needs at (seconds from the lens start)`)
      if (s.kind === 'temperature' ? !num(e.value) : typeof e.event !== 'string') throw new Error(`sensor ${s.id}: a ${s.kind} step needs ${s.kind === 'temperature' ? 'a value' : 'an event'}`)
      return s.kind === 'temperature' ? {at: e.at, value: e.value} : {at: e.at, event: e.event}
    }).sort((a, b) => a.at - b.at)
    let camera = null
    if (s.camera) {
      // Clips from Assets/Media, for the simulated doorbell camera in Apple Home.
      const clip = c => typeof c === 'string' && /^[\w/ -]+\.mp4$/.test(c) && !c.includes('..') ? c : null
      camera = {idle: clip(s.camera.idle), ringing: clip(s.camera.ringing) || clip(s.camera.idle)}
      if (!camera.idle) throw new Error(`sensor ${s.id}: camera.idle must be an .mp4 under Assets/Media`)
    }
    if (s.initial !== undefined && (s.kind !== 'temperature' || !num(s.initial))) throw new Error(`sensor ${s.id}: initial is a temperature reading`)
    out.sensors.push({id: s.id, kind: s.kind, device: s.device || null, alertBelow: num(s.alertBelow) ? s.alertBelow : null, camera, initial: num(s.initial) ? s.initial : null, script})
  }
  for (const w of h.walls || []) { if (!vec(w, 4)) throw new Error('each wall is [x1, z1, x2, z2]'); out.walls.push(w) }
  // Rooms (floor outlines, x z) and where each light's fittings are: the lens shows a room's devices while you are in it.
  out.rooms = (Array.isArray(h.rooms) ? h.rooms : []).filter(r => r && typeof r.id === 'string' && Array.isArray(r.floor) && r.floor.length >= 3 && r.floor.every(p => vec(p, 2)))
    .map(r => ({id: r.id.slice(0, 30), name: String(r.name || r.id).slice(0, 40), floor: r.floor}))
  out.lightFixtures = (Array.isArray(h.lightFixtures) ? h.lightFixtures : []).filter(f => f && Number.isInteger(f.light) && f.light >= 0 && f.light < 8 && vec(f.at, 3))
    .map(f => ({light: f.light, at: f.at, ...(vec(f.icon, 3) ? {icon: f.icon} : {})}))
  return out
}

/**
 * Hooks the simulator into the relay. `send(ws, message)` sends JSON; `lenses()` lists the lens connections;
 * `others(role)` lists the connections with that role. Returns the handlers the server calls.
 */
export function attachHomeSim({send, lenses, others, log = () => {}}) {
  let home = null, error = null
  const runs = new Map() // lens connection -> {timers, started}
  const reading = {}     // sensor id -> last value or event, for the control page
  let homekit = null    // {code, paired} once the HomeKit bridge is up, for the 3D page
  let door = null       // {url, qr, connected}: the doorbell phone's page (doorphone.mjs)
  const watchers = []    // called with (sensor, step) each time a sensor reports, e.g. by HomeKit

  function load() {
    try { home = readHome(fs.readFileSync(HOME_FILE, 'utf8')); error = null; log(`home: ${home.name}, ${home.devices.length} devices, ${home.sensors.length} sensors`) }
    catch (e) { error = String(e.message || e); log('home.json: ' + error) }
  }
  let saved = '' // what we last wrote to home.json ourselves, so the file watcher doesn't restart the sensors for it
  const status = () => ({type: 'sim', name: home?.name || null, error, reading, running: [...runs.values()].some(r => r.timers.length > 0), homekit, door,
    startedAgo: Math.max(-1, ...[...runs.values()].map(r => r.timers.length ? (Date.now() - r.started) / 1000 : -1))})
  // The 3D home page (role 'twin') gets the whole home: devices, walls, and each sensor's script.
  const twinView = () => ({type: 'twin', home})
  const tellPages = () => { for (const w of [...others('web'), ...others('twin')]) send(w, status()) }
  const layoutMsg = () => ({type: 'layout', home: {name: home.name, room: home.room, start: home.start, devices: home.devices, walls: home.walls, rooms: home.rooms, lightFixtures: home.lightFixtures, sensors: home.sensors.map(s => s.id)}})

  function fire(sensor, step, to = lenses()) {
    const m = {type: 'sensor', id: sensor.id, kind: sensor.kind, device: sensor.device}
    if (sensor.kind === 'temperature') { m.value = step.value; m.alertBelow = sensor.alertBelow; reading[sensor.id] = `${step.value} °C` }
    else { m.event = step.event; reading[sensor.id] = step.event }
    for (const w of to) send(w, m)
    log(`sensor ${sensor.id} ${m.event ?? m.value}`)
    for (const f of watchers) try { f(sensor, step) } catch (e) { log('watcher: ' + e) }
    tellPages()
  }

  function stop(w) { const r = runs.get(w); if (r) { r.timers.forEach(clearTimeout); r.timers = [] } }

  function start(w) {
    stop(w)
    if (!home) return
    send(w, layoutMsg())
    const r = {timers: [], started: Date.now()}
    runs.set(w, r)
    // Nothing happens on its own unless home.json gives a sensor a script; readings start where they are.
    for (const s of home.sensors) if (s.initial !== null) fire(s, {value: s.initial}, [w])
    for (const s of home.sensors) for (const step of s.script) r.timers.push(setTimeout(() => fire(s, step, [w]), step.at * 1000))
    tellPages()
  }

  load()
  fs.watchFile(HOME_FILE, {interval: 700}, () => {
    if (fs.readFileSync(HOME_FILE, 'utf8') === saved) return
    load(); for (const w of others('twin')) send(w, twinView()); for (const w of lenses()) start(w)
  })

  return {
    get home() { return home },
    /** Sends a message to every lens (e.g. a {type: 'cmd'} from the Home app's scene switches). */
    toLenses: m => { for (const w of lenses()) send(w, m) },
    /** Calls fn(sensor, step) whenever a sensor reports, from the script or by hand. */
    onSensor: fn => watchers.push(fn),
    /** The HomeKit bridge's setup code and whether a Home has paired with it. */
    setHomeKit: info => { homekit = info; tellPages() },
    /** The doorbell phone's link and whether a phone has it open. */
    setDoor: info => { door = info; tellPages() },
    /** A lens preview said hello: lay out the home and start its sensors. */
    lensJoined: w => start(w),
    lensLeft: w => { stop(w); runs.delete(w); tellPages() },
    pageJoined: w => { send(w, status()); if (w.role === 'twin' && home) send(w, twinView()) },
    /** The 3D page dragged a device: the lens moves its stand-in now; the sensors keep their clock. */
    move: m => {
      const d = home?.devices.find(x => x.id === m.id)
      if (!d || !vec(m.at, 3) || m.at.some(v => Math.abs(v) > 5000)) return
      d.at = m.at.map(v => Math.round(v * 10) / 10)
      for (const w of lenses()) send(w, layoutMsg())
      for (const w of others('twin')) send(w, twinView())
    },
    /** Writes the devices' current places back into home.json, keeping everything else in the file as it was. */
    save: () => {
      if (!home) return
      const file = JSON.parse(fs.readFileSync(HOME_FILE, 'utf8'))
      for (const d of file.devices || []) { const now = home.devices.find(x => x.id === d.id); if (now) d.at = now.at }
      saved = JSON.stringify(file, null, 1).replace(/\[\s+(-?[\d.]+),\s+(-?[\d.]+)(?:,\s+(-?[\d.]+))?(?:,\s+(-?[\d.]+))?\s+\]/g, m => '[' + m.slice(1, -1).split(',').map(x => x.trim()).join(',') + ']') + '\n'
      fs.writeFileSync(HOME_FILE, saved)
      log('home.json saved')
      for (const w of others('twin')) send(w, {type: 'saved'})
    },
    /** The walk drives the story itself: the sensors' script stops (the layout stays). */
    driven: () => { for (const w of runs.keys()) stop(w); tellPages() },
    /** A page fires a sensor by hand: {id, event} or {id, value}. */
    manual: m => {
      const s = home?.sensors.find(x => x.id === m.id)
      if (!s) return
      if (s.kind === 'temperature') { if (num(m.value) && Math.abs(m.value) < 80) fire(s, {value: m.value}) }
      else if (typeof m.event === 'string' && m.event.length < 30) fire(s, {event: m.event})
    },
  }
}

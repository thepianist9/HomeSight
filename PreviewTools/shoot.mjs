// Records the demo beats in Lens Studio Preview 1, one video per beat, for a voice-over.
//   cd QuestSim && node ../PreviewTools/shoot.mjs [beat ids...]      (no ids: all beats)
// Needs: the relay (QuestSim/server.mjs), the lens connected, PreviewTools/mirror.ts and PreviewTools/record.ts
// running in the editor (ExecuteEditorCode). Each beat: set the scene up off camera, record its actions,
// then ffmpeg makes Recordings/beats/<id>.mp4 from the frames (timed by their file times). Beat notes go to
// Recordings/beats/BEATS.md for the voice-over.
import {createRequire} from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const here = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(path.join(here, '../QuestSim/package.json'))
const WebSocket = require('ws')
const ROOT = path.join(here, '..'), OUT = path.join(ROOT, 'Recordings/beats')
const FRAMES = process.env.SHOOT_FRAMES || path.join(os.tmpdir(), 'homesight-rec')

// ---- Link --------------------------------------------------------------------------------------
const ws = new WebSocket('ws://localhost:8787')
let home = null
let handDone = null
ws.on('message', b => {
  try {
    const m = JSON.parse(b)
    if (m.type === 'home') home = m.home
    else if (m.type === 'handDone' && handDone) handDone(m)
    // Each sound the lens plays, for the clip's audio track.
    else if (m.type === 'sfx' && take) take.sfx.push({t: (Date.now() - take.t0) / 1000, name: m.name, pan: m.pan || 0, gain: m.gain ?? 1})
    // Live voices (the doorbell phone, and the reply into this Mac's microphone): 16 kHz mono PCM as it arrives.
    else if ((m.type === 'doorPcm' || m.type === 'talkPcm') && take) take.voice.push({t: (Date.now() - take.t0) / 1000, who: m.type, pcm: Buffer.from(m.pcm, 'base64')})
  } catch {}
})
await new Promise((ok, no) => { ws.on('open', ok); ws.on('error', no) })
const send = m => ws.send(JSON.stringify(m))
send({type: 'hello', role: 'web'})
const sleep = s => new Promise(r => setTimeout(r, s * 1000))
const cmd = name => send({type: 'cmd', name, to: 'lens'})
const sensor = (id, event) => send({type: 'sensor', id, event})
/** The preview's simulated hand: reach, pinch, let go (press:<button>, drag:<slider>:<from>:<to>, turn:<degrees>). */
/** Waits until the lens says the hand finished (about 1.5 s), then `after` seconds to let the result show. */
async function hand(action, after = 0.8) {
  const done = new Promise(ok => { handDone = ok; setTimeout(() => ok({ok: false, timeout: true}), 9000) })
  cmd('hand:' + action)
  const r = await done; handDone = null
  if (!r.ok) console.log(`  ! hand ${action}: ${r.timeout ? 'no answer' : 'failed'}`)
  await sleep(after)
  return !!r.ok
}
const ask = text => send({type: 'ask', text})
/** Changes the lens's home state (lights, devices) like the Home app does. */
async function set(fn) {
  for (let i = 0; i < 40 && !home; i++) await sleep(0.1)
  if (!home) throw new Error('no home state from the lens')
  const h = JSON.parse(JSON.stringify(home)); fn(h); home = h
  send({type: 'home', home: h})
}
/** A tap at a point of the preview (0-1 across, 0-1 down). */
async function tap(x, y) {
  send({type: 'touch', s: 'began', x, y}); await sleep(0.12); send({type: 'touch', s: 'ended', x, y})
}

// ---- Camera ------------------------------------------------------------------------------------
let cam = {p: [-850, 0, -800], yaw: 0, pitch: 0}
const look = (p, at) => { const d = [at[0] - p[0], at[1] - p[1], at[2] - p[2]]; return {yaw: Math.atan2(-d[0], -d[2]), pitch: Math.atan2(d[1], Math.hypot(d[0], d[2]))} }
function quat(yaw, pitch) { // yaw about +y, then pitch about +x; the camera looks down -z
  const cy = Math.cos(yaw / 2), sy = Math.sin(yaw / 2), cp = Math.cos(pitch / 2), sp = Math.sin(pitch / 2)
  return [cy * sp, sy * cp, -sy * sp, cy * cp] // x, y, z, w of qYaw * qPitch
}
const pose = c => send({type: 'pose', abs: true, p: c.p, q: quat(c.yaw, c.pitch)})
/** Jumps there (off camera). */
async function place(p, at) { cam = {p, ...look(p, at)}; for (let i = 0; i < 5; i++) { pose(cam); await sleep(0.05) } }
/** Moves smoothly to p looking at `at` over s seconds (eased). */
async function move(p, at, s) {
  const a = cam, b = {p: p ?? cam.p, ...look(p ?? cam.p, at)}
  let dy = b.yaw - a.yaw; while (dy > Math.PI) dy -= 2 * Math.PI; while (dy < -Math.PI) dy += 2 * Math.PI
  const n = Math.max(1, Math.round(s * 30)), t0 = Date.now()
  for (let i = 1; i <= n; i++) {
    const t = i / n, e = t * t * (3 - 2 * t)
    cam = {p: a.p.map((v, k) => v + (b.p[k] - v) * e), yaw: a.yaw + dy * e, pitch: a.pitch + (b.pitch - a.pitch) * e}
    pose(cam)
    const wait = t0 + (i * 1000) / 30 - Date.now(); if (wait > 0) await sleep(wait / 1000)
  }
}

/** Walks along `path` (eye points, cm) at an easy pace, looking where it goes, then turns to look at `at`. */
async function walk(path, at, speed = 115) {
  const pts = [cam.p, ...path], seg = []
  let L = 0
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(...pts[i].map((v, k) => v - pts[i - 1][k])); seg.push(d); L += d }
  const pointAt = u => { let d = u * L; for (let i = 0; i < seg.length; i++) { if (d <= seg[i] || i === seg.length - 1) { const f = seg[i] ? Math.min(1, d / seg[i]) : 1; return pts[i].map((v, k) => v + (pts[i + 1][k] - v) * f) } d -= seg[i] } }
  const T = L / speed + 0.8, n = Math.max(1, Math.round(T * 30)), t0 = Date.now()
  const start = {...cam}, end = look(pts.at(-1), at)
  const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a }
  let yaw = cam.yaw, pitch = cam.pitch
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = t * t * (3 - 2 * t)
    const p = pointAt(u), ahead = pointAt(Math.min(1, u + 140 / L))
    // Look ahead along the way; over the last part, turn to the thing being walked to.
    const go = Math.hypot(ahead[0] - p[0], ahead[2] - p[2]) > 5 ? {yaw: look(p, [ahead[0], p[1], ahead[2]]).yaw, pitch: -0.05} : end // eye level, not down
    const k = Math.max(0, Math.min(1, (t - 0.65) / 0.35)), want = {yaw: go.yaw + wrap(end.yaw - go.yaw) * k, pitch: go.pitch + (end.pitch - go.pitch) * k}
    yaw += wrap(want.yaw - yaw) * 0.12; pitch += (want.pitch - pitch) * 0.12
    const bob = Math.sin(t * T * 2 * Math.PI * 1.8) * 1.2 * Math.sin(Math.PI * t)
    cam = {p: [p[0], p[1] + bob, p[2]], yaw, pitch}
    pose(cam)
    const wait = t0 + (i * 1000) / 30 - Date.now(); if (wait > 0) await sleep(wait / 1000)
  }
  await move(null, at, 0.5)
}

// The house sounds are mastered quiet (about -20 dB peaks): bring each kind to a clear level in the clip.
const LEVEL = {doorPcm: 0.9, talkPcm: 5, doorbell: 5, knock: 5, door_open: 5, footsteps: 5, oven_beep: 5, ui_tap: 2, alert_chime: 0.8}

// ---- Takes -------------------------------------------------------------------------------------
const notes = []
let take = null
async function rec(id) {
  const dir = path.join(FRAMES, id)
  fs.rmSync(dir, {recursive: true, force: true}); fs.mkdirSync(dir, {recursive: true})
  take = {id, dir, t0: Date.now(), marks: [], sfx: [], voice: []}
  cmd('rec:' + dir); await sleep(0.3)
}
const mark = text => { take.marks.push({t: (Date.now() - take.t0) / 1000, text}); console.log(`  ${((Date.now() - take.t0) / 1000).toFixed(1)}s  ${text}`) }
async function cut(title) {
  cmd('rec:stop'); await sleep(0.6)
  const files = fs.readdirSync(take.dir).filter(f => f.endsWith('.jpg')).sort()
  if (files.length < 5) { console.log(`  ! ${take.id}: only ${files.length} frames`); return }
  // Each frame lasts until the next one was saved, so the video keeps real time.
  const times = files.map(f => fs.statSync(path.join(take.dir, f)).mtimeMs)
  const list = files.map((f, i) => `file '${path.join(take.dir, f)}'\nduration ${(((times[i + 1] ?? times[i] + 42) - times[i]) / 1000).toFixed(4)}`).join('\n') + `\nfile '${path.join(take.dir, files.at(-1))}'\n`
  fs.writeFileSync(path.join(take.dir, 'list.txt'), list)
  fs.mkdirSync(OUT, {recursive: true})
  const out = path.join(OUT, take.id + '.mp4'), shift = (times[0] - take.t0) / 1000
  const secs = (times.at(-1) - times[0]) / 1000
  // The preview may sit letterboxed in its panel (e.g. the PC simulation's 16:9): crop the flat bars off.
  let crop = ''
  try { crop = execFileSync('python3', [path.join(here, 'barcrop.py'), path.join(take.dir, files[Math.floor(files.length / 2)])]).toString().trim() } catch {}
  // The sounds, where the lens played them: each file delayed to its moment, panned, quieter when far.
  // Live voices: each stream laid on its own track at the time it arrived (gaps are silence).
  for (const who of ['doorPcm', 'talkPcm']) {
    const parts = take.voice.filter(v => v.who === who)
    if (!parts.length) continue
    const rate = 16000, total = Math.ceil((secs + 2) * rate), buf = Buffer.alloc(total * 2)
    let at = -1
    for (const v of parts) {
      // Chunks come in bursts; keep them back to back, but never earlier than they arrived (minus the burst).
      const n = v.pcm.length >> 1, arrive = Math.round((v.t - shift) * rate) - n
      at = Math.max(at, arrive); if (at < 0) at = 0
      if (at + n > total) break
      v.pcm.copy(buf, at * 2, 0, n * 2); at += n
    }
    const wav = path.join(take.dir, who + '.wav'), head = Buffer.alloc(44)
    head.write('RIFF', 0); head.writeUInt32LE(36 + buf.length, 4); head.write('WAVEfmt ', 8); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22)
    head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34); head.write('data', 36); head.writeUInt32LE(buf.length, 40)
    fs.writeFileSync(wav, Buffer.concat([head, buf]))
    take.sfx.push({t: shift, name: who, pan: 0, gain: 1, file: wav})
  }
  const sounds = take.sfx.map(x => ({...x, t: x.t - shift, file: x.file ?? path.join(ROOT, 'Assets/Media/Audio', x.name + '.mp3')})).filter(x => x.t > -0.5 && x.t < secs && fs.existsSync(x.file))
  const args = ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', path.join(take.dir, 'list.txt')]
  for (const x of sounds) args.push('-i', x.file)
  args.push('-f', 'lavfi', '-t', secs.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo')
  const chains = sounds.map((x, i) => {
    const a = (Math.max(-1, Math.min(1, x.pan)) + 1) * Math.PI / 4, g = (LEVEL[x.name] ?? 1) * Math.sqrt(x.gain)
    const ms = Math.max(0, Math.round(x.t * 1000))
    return `[${i + 1}:a]aformat=sample_rates=48000:channel_layouts=mono,pan=stereo|c0=${(g * Math.cos(a) * 1.414).toFixed(3)}*c0|c1=${(g * Math.sin(a) * 1.414).toFixed(3)}*c0,adelay=${ms}|${ms}[s${i}]`
  })
  const mix = `${sounds.map((_, i) => `[s${i}]`).join('')}[${sounds.length + 1}:a]amix=inputs=${sounds.length + 1}:duration=longest:normalize=0,alimiter=limit=0.95[aout]`
  args.push('-filter_complex', [...chains, mix].join(';'), '-map', '0:v', '-map', '[aout]',
    '-vf', (crop ? `crop=${crop},` : '') + 'fps=30,scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p', '-c:v', 'libx264', '-crf', '15', '-preset', 'slow', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', out)
  execFileSync('ffmpeg', args)
  if (sounds.length) console.log(`     sound: ${sounds.map(x => `${x.name}@${x.t.toFixed(1)}`).join(' ')}`)
  notes.push({id: take.id, title, secs, marks: take.marks.map(m => ({t: Math.max(0, m.t - shift), text: m.text}))})
  console.log(`  -> ${path.relative(ROOT, out)} (${secs.toFixed(1)} s, ${files.length} frames)`)
}

/** One everyday moment: settle in, a house sound happens, its alert shows in view, pinch it, OK. */
async function everyday(id, eye, at, glance, setup, doing, sound, saw, title) {
  await reset(); if (setup) await set(setup); await place(eye, at); await sleep(3)
  await rec(id); await sleep(0.4); mark(doing)
  await move(null, glance, 2.2); await move(null, at, 1.6)
  cmd(sound); mark(saw); await sleep(1.8)
  mark('Pinch it: OK'); await hand('press:HouseCard_PillOpen', 0.7); await hand('press:HouseOkButton', 1.2)
  await cut(title)
}

// ---- The home at rest --------------------------------------------------------------------------
async function reset() {
  cmd('spot:close'); cmd('panelClose'); cmd('cancel'); cmd('ovenCancel'); cmd('fridge:door=0'); cmd('prop:day'); cmd('prop:free')
  await set(h => {
    h.lights = [{on: true, b: 0.7}, {on: true, b: 0.8}, {on: false, b: 0.5}, {on: false, b: 0.6}]
    h.color = 0; h.temp = 18; h.heat = true
    h.oven.on = false; h.stove.on = false; h.music.on = false; h.pc.on = true; h.ac.on = false; h.fridge.set = 4
  })
  await sleep(2.5)
}

// The pitch's places (lens cm): eyes seated or standing, and the drawn device circles to look at.
const P = {
  seat: [-1180, -30, -900], room: [-850, -50, -720], window: [-936, -13, -954],
  kitchen: [-230, 0, -470], stripCircle: [-58, -21, -243], stoveCircle: [-184, -49, -245], oven: [-190, -69, -286], fridgeCircle: [-266, -16, -281],
  deskSeat: [-680, -20, -405], monitor: [-822, -45, -400],
  door: [-1326, -40, -690], atDoor: [-1120, 0, -700],
  hifi: [-827, -55, -1130], hifiSeat: [-827, -25, -985],
  dining: [-560, 0, -760], table: [-444, -70, -870],
}

// Places in the Splat Home (lens cm).
const LIVING = [-900, 0, -860], FRONT_DOOR = [-150, -40, 50], OVEN = [-186, -88, -282], FRIDGE = [-263, -20, -291], STOVE = [-197, -45, -240]
const HIFI = [-827, -60, -1130], SOFA = [-1000, -60, -1150], HEAT_FLOOR = [-738, -134, -858], KITCHEN_EYE = [-230, 0, -470]

const LIVING_VIEW = [-1243, 0, -900] // the sofa and the arched lamp: the front door is behind you
const HALL = [-640, 0, -560], NEAR_DOOR = [-200, 0, -260]
const beats = {
  // ==== The pitch: one continuous evening, shot by shot (p1..p9 continue from each other) ====
  /** The tour: a walk through the home with every device's circle showing, before the story. */
  async w0_tour() {
    cmd('spot:close'); cmd('panelClose'); cmd('end'); cmd('doorDone'); cmd('canned:0'); cmd('discover:0')
    await set(h => { h.lights = [{on: true, b: 0.5}, {on: true, b: 0.6}, {on: false, b: 0.6}, {on: false, b: 0.7}]; h.stove.on = false; h.oven.on = false; h.music.on = false; h.pc.on = true; h.ac.on = false })
    await place([-1150, 0, -880], [-1243, -6, -858]); await sleep(3)
    await rec('w0_tour'); await sleep(0.6); mark('A walk through the home: every device shows a small circle with its state')
    await move(null, [-1322, 70, -690], 2.2); await sleep(0.6)                 // the air con
    await move(null, [-1000, -110, -880], 1.6); await sleep(0.4)               // the floor heating
    await walk([[-950, 0, -960]], [-827, -55, -1130]); await sleep(0.8)        // the music system
    await walk([[-700, 0, -820]], [-444, 0, -838]); await sleep(0.6)            // the dining pendant
    await walk([[-420, 0, -640], P.kitchen], [-200, -45, -270]); await sleep(0.6) // the kitchen
    await move(null, [-60, -10, -260], 1.6); await move(null, [-270, -30, -285], 1.8); await sleep(0.6)
    await walk([[-450, 0, -560], [-680, 0, -560], [-680, 0, -440]], [-822, -40, -410]); await sleep(1.4) // the study
    await cut('Tour: every device in view')
    cmd('discover:1')
  },
  /** Spatial overview: rising above the open-plan home, every device's circle in its place at once. */
  async w1_overview() {
    cmd('spot:close'); cmd('panelClose'); cmd('end'); cmd('doorDone'); cmd('canned:0'); cmd('discover:0'); cmd('spotsAll:0')
    await set(h => { h.lights = [{on: true, b: 0.5}, {on: true, b: 0.6}, {on: false, b: 0.6}, {on: true, b: 0.7}]; h.stove.on = false; h.oven.on = false; h.music.on = false; h.pc.on = true; h.ac.on = false })
    await place([-1000, 0, -920], [-250, -40, -380]); await sleep(3)
    cmd('spotsAll:1'); cmd('spotsRooms:'); await sleep(1)          // the home on its own: no circles yet
    await rec('w1_overview'); await sleep(0.6); mark('Your home as it is')
    await move([-820, 70, -960], [-250, -40, -380], 3.0); await sleep(0.3)
    await move(null, [-1250, 0, -800], 2.6)
    await move(null, [-250, -40, -380], 2.6); await sleep(0.3)
    mark('Kitchen'); cmd('spotsRooms:kitchen'); await sleep(2.0)
    await move(null, [-1150, -20, -820], 2.4); mark('Living room'); cmd('spotsRooms:kitchen,living'); await sleep(2.0)
    await move(null, [-80, -100, 35], 2.2); mark('Hallway'); cmd('spotsRooms:kitchen,living,hallway'); await sleep(1.6)
    await move(null, [-822, -40, -410], 2.2); mark('Study'); cmd('spotsRooms:kitchen,living,hallway,bedroom'); await sleep(1.8)
    await move(null, [-500, -40, -560], 2.4); await sleep(1.6)     // the whole home, every device in its place
    cmd('spotsAll:0'); await sleep(0.8)
    await cut('Overview: the home, then its devices room by room')
  },
  /** Opening: on the couch in the dark, one turn across the open plan; circles cascade in as the view passes. */
  async s1_open() {
    cmd('spot:close'); cmd('panelClose'); cmd('cancel'); cmd('ovenCancel'); cmd('end'); cmd('doorDone'); cmd('fridge:door=0'); cmd('canned:0'); cmd('spotsAll:0'); cmd('discover:2')
    await set(h => {
      h.lights = [{on: true, b: 0.5}, {on: true, b: 0.6}, {on: false, b: 0.6}, {on: true, b: 0.7}]
      h.color = 0; h.temp = 18; h.heat = false; h.oven.on = false; h.stove.on = false; h.music.on = false; h.pc.on = true; h.ac.on = false; h.fridge.set = 4
    })
    await place(P.seat, [-1180, -40, -1300]); await sleep(3)
    cmd('discover:1'); cmd('spotsAll:1'); await sleep(0.4)
    await rec('s1_open'); await sleep(1.0); mark('On the couch: stand up')
    await move([-1150, 0, -880], [-827, -40, -1130], 1.8); mark('The music corner: record player and lamp'); await sleep(1.4)
    await walk([[-1020, 0, -820]], [-520, -50, -830]); mark('Facing the dining table: pendant, heating, kitchen beyond'); await sleep(2.0)
    await walk([[-700, 0, -740]], [-230, -40, -330]); mark('A little further, the kitchen: its controls pop up'); await sleep(2.0)
    await move(null, [-822, -40, -410], 1.6); mark('The desk: its controls pop up'); await sleep(1.8)
    await move(null, [-1250, -10, -800], 2.0); mark('Back to the living room: its controls'); await sleep(2.2)
    await cut('Opening walk: each area unlocks as you face it')
    cmd('spotsAll:0')
  },
  /** Kitchen, then straight on to the desk: one take. */
  async s2_kitchen_desk() {
    cmd('discover:1')
    await rec('s2_kitchen_desk'); await sleep(0.3); mark('Stand up, walk to the kitchen')
    await move([-1180, 0, -900], [-250, -40, -380], 1.2)
    await walk([[-800, 0, -780], [-420, 0, -640], P.kitchen], [-150, -40, -290])
    await move(null, [-58, 10, -243], 1.2); await move(null, P.stripCircle, 0.5)
    mark('Pinch: kitchen lights on')
    if (!(await hand('press:Spot_light1_2_Open', 0.8))) { cmd('spot:light:1'); await sleep(1) }
    await hand('press:light1_Power', 1.6); await hand('press:light1_Close', 0.4)
    await move(null, P.stoveCircle, 0.8)
    mark('Pinch: stove on'); await hand('press:Spot_stove_Open', 0.7); await hand('press:stove_Power', 1.6); await hand('press:stove_Close', 0.4)
    await move(null, [-181, -78, -285], 0.6)
    mark('Pinch: oven on to preheat'); await hand('press:Spot_oven_Open', 0.7); await hand('press:oven_Power', 1.6); await hand('press:oven_Close', 0.4)
    await move(null, P.stripCircle, 0.7)
    mark('Lights off as you turn to go')
    if (!(await hand('press:Spot_light1_2_Open', 0.6))) { cmd('spot:light:1'); await sleep(1) }
    await hand('press:light1_Power', 1.2); await hand('press:light1_Close', 0.3)
    mark('Straight on to the desk')
    await walk([[-450, 0, -560], [-680, 0, -560], [-680, 0, -440]], P.monitor)
    await move(P.deskSeat, P.monitor, 1.0); await sleep(0.6)
    ask('Turn on my desk lamp'); mark('"Turn on my desk lamp"'); await sleep(5)
    await move(null, [-813, -25, -440], 0.9); await sleep(1.5); await move(null, P.monitor, 0.9); await sleep(1)
    await cut('Kitchen to desk: one take')
  },
  /** Back on the couch: snow and heating, then on to the music corner. One take. */
  async s4_couch_music() {
    cmd('canned:0'); cmd('discover:1'); cmd('doorDone'); cmd('spot:close')
    await set(h => { h.lights = [{on: true, b: 0.5}, {on: false, b: 0.8}, {on: false, b: 0.6}, {on: true, b: 0.7}]; h.heat = false; h.temp = 18; h.stove.on = true; h.oven.on = true; h.music.on = false; h.pc.on = true })
    await place(P.atDoor, P.door); await sleep(1.5)
    await rec('s4_couch_music'); await sleep(0.3); mark('Parcel in hand, back to the couch')
    await walk([[-1150, 0, -820], [-1180, 0, -900]], P.room)
    await move(P.seat, P.room, 1.0); cmd('snowAt:' + P.window.join(',')); await sleep(0.5)
    mark('"Snow tonight" pops in at the window, the climate circles beside it'); await move(null, P.window, 1.8); await sleep(2.2)
    ask('Turn up the heating'); mark('"Turn up the heating"'); await sleep(2.5); cmd('heaterOn'); await sleep(1.2)
    mark('On to the music corner'); await move([-1180, 0, -900], P.hifi, 1.0)
    await walk([[-950, 0, -960], [-827, 0, -990]], P.hifi)
    await move(P.hifiSeat, P.hifi, 0.8); await sleep(0.5)
    mark('Pinch Play'); await hand('press:Spot_music_Open', 0.8); await hand('press:music_Power', 1.8); await hand('press:music_Close', 2.0)
    await cut('Couch to music: one take')
  },
  /** From the fridge: the door left open, closed by hand, then the couch and everything off. One take. */
  async s6_door_end() {
    cmd('spot:close'); cmd('doorDone')
    await place(P.kitchen, P.fridgeCircle); await sleep(1.5)
    await rec('s6_door_end'); await sleep(0.3); mark('Turn into the dining area')
    await walk([[-420, 0, -640], P.dining], [-1000, -40, -720])
    cmd('doorLeftOpen'); mark('"Front door left open" pops in as the entrance comes into view'); await sleep(2.6)
    await walk([[-800, 0, -760], P.atDoor], P.door); await sleep(0.4)
    cmd('hand:pose:turn0'); mark('Push the door closed: the alert clears'); cmd('doorClosed'); await sleep(2.6)
    await walk([[-1150, 0, -820], [-1180, 0, -900]], P.room)
    await move(P.seat, P.room, 1.0); cmd('homeButton:1'); await sleep(0.6)
    await move(null, [-850, -150, -720], 0.8); await sleep(0.4)
    mark('Pinch the Home button'); await hand('press:HomeButton', 1.0)
    await move(null, [-850, -70, -720], 1.0); await sleep(1.2)
    ask('Turn everything off'); mark('"Turn everything off": room by room'); await sleep(7.5)
    cmd('panelClose'); await move(null, P.room, 1.2); await sleep(3)
    await cut('Door closed, then everything off')
  },
  async p1_couch() {
    cmd('spot:close'); cmd('panelClose'); cmd('cancel'); cmd('ovenCancel'); cmd('fridge:door=0'); cmd('prop:day'); cmd('prop:free')
    cmd('canned:0'); cmd('discover:2') // live doorbell phone only: never the built-in clip
    // Each light keeps its last brightness while off: set it on first, so it comes back at a good level.
    await set(h => { h.lights = [{on: true, b: 0.7}, {on: true, b: 0.8}, {on: true, b: 0.6}, {on: true, b: 0.7}] }); await sleep(0.6)
    await set(h => {
      h.lights = [{on: false, b: 0.7}, {on: false, b: 0.8}, {on: false, b: 0.6}, {on: false, b: 0.7}]
      h.color = 0; h.temp = 18; h.heat = false
      h.oven.on = false; h.stove.on = false; h.music.on = false; h.pc.on = true; h.ac.on = false; h.fridge.set = 4
    })
    await place(P.seat, P.room); await sleep(4)
    await rec('p1_couch'); await sleep(2.5); mark('Home in the evening. Lights off, nothing on screen: HomeSight stays out of the way')
    await move(null, [-700, -40, -820], 3.5); await sleep(1.2); await cut('Opening: a quiet home')
  },
  async p2_kitchen() {
    cmd('discover:1')
    await rec('p2_kitchen'); await sleep(0.3); mark('Stand up and walk to the kitchen to start dinner')
    await move([-1180, 0, -900], P.room, 1.2)
    await walk([[-800, 0, -780], [-420, 0, -640], P.kitchen], [-40, -40, -300])
    mark('Into the kitchen, straight to the light'); await move(null, P.stripCircle, 0.9)
    mark('Pinch the light: Turn on, the kitchen lights up')
    if (!(await hand('press:Spot_light1_2_Open', 0.8))) { cmd('spot:light:1'); await sleep(1) }
    await hand('press:light1_Power', 2.0); await hand('press:light1_Close', 0.5)
    await move(null, [-150, -60, -270], 0.9); await move(null, [-181, -78, -285], 0.5)
    mark('Reach to the oven: Turn on, it starts heating'); await hand('press:Spot_oven_Open', 0.8); await hand('press:oven_Power', 2.2); await hand('press:oven_Close', 0.5)
    await move(null, [-90, 10, -260], 0.8); await move(null, P.stripCircle, 0.5)
    mark('On the way out: lights off, the oven heating')
    if (!(await hand('press:Spot_light1_2_Open', 0.6))) { cmd('spot:light:1'); await sleep(1) }
    await hand('press:light1_Power', 1.6); await hand('press:light1_Close', 0.4)
    await move(null, [-190, -60, -270], 1.0); await sleep(1.2)
    await cut('Kitchen: lights and stove by hand')
  },
  async p3_desk() {
    cmd('ovenCancel'); cmd('spot:close')
    if (!this._fromKitchen) { await place(P.kitchen, [-190, -60, -270]); await sleep(1.5) }
    const quiet = setInterval(() => cmd('ovenCancel'), 250) // no oven alert while at the desk
    await rec('p3_desk'); await sleep(0.3); mark('Walk to the desk and sit down to work')
    await walk([[-450, 0, -560], [-680, 0, -560], [-680, 0, -440]], P.monitor)
    await move(P.deskSeat, P.monitor, 1.0); await sleep(1)
    ask('Turn on my desk lamp'); mark('"Turn on my desk lamp": the AI agent does it, and notes it at the lamp'); await sleep(5.0)
    await move(null, [-813, -25, -440], 1.0); await sleep(0.8)
    ask('Make it cool white, I need to study'); mark('"Make it cool white, I need to study": the lamp turns cool'); await sleep(5.5)
    await move(null, P.monitor, 1.0); await sleep(0.8)
    await cut('Workspace: ask the home'); clearInterval(quiet)
  },
  async p4_door() {
    await rec('p4_door'); await sleep(1.0)
    cmd('ring'); mark('The doorbell: a chime, and an arrow at the edge of view points to the door'); await sleep(2.8)
    await move(null, P.door, 1.6); mark('The alert waits at the door, seen through the wall'); await sleep(1.4)
    await move([-680, 0, -430], P.door, 0.8)
    await walk([[-690, 0, -620], [-900, 0, -720], P.atDoor], P.door)
    mark('At the door: pinch the alert, View camera feed'); await hand('press:DoorbellCard_PillOpen', 0.6); await hand('press:ViewCameraButton', 2.5)
    mark('The visitor: "Hi, delivery for you"'); await sleep(4.5)
    mark('Hold to talk: "Hi, I am coming"'); await hand('hold:ReplyButton:2.6', 4.0)
    mark('End the call'); await hand('press:EndCallButton', 1.0); cmd('doorDone')
    await cut('Front door: see and talk to the visitor')
  },
  /** The door, live: your phone outside the real door is the doorbell camera; a friend rings and drops a parcel. */
  async p4_live() {
    cmd('canned:0'); send({type: 'recAudio', on: true})
    await place(P.deskSeat, P.monitor); await sleep(1)
    await rec('p4_live'); mark('At the desk, working'); await sleep(2)
    // A glance at the front door camera in the home panel: all quiet outside.
    mark('Working: waiting for the doorbell')
    // Wait for the ring (up to 10 minutes).
    for (let i = 0; i < 6000 && !take.sfx.some(x => x.name === 'doorbell'); i++) await sleep(0.1)
    mark('The doorbell: a chime, and an arrow points to the door'); await sleep(2.2)
    await move(null, P.door, 1.4); mark('Turn toward the door: the alert is right there, no need to get up'); await sleep(1.0)
    mark('Pinch it, View camera feed: the real door, live')
    // If a pinch misses, open the call anyway: the live call must happen while the visitor is there.
    if (!(await hand('press:DoorbellCard_PillOpen', 0.6)) || !(await hand('press:ViewCameraButton', 2.0))) { cmd('view'); await sleep(2) }
    mark('Live call from the desk'); await sleep(3)
    // Push to talk held through the conversation, so you are heard at the door.
    mark('Hold to talk: speak now'); cmd('hand:hold:ReplyButton:' + (process.env.TALK || 25))
    // Stays on the call until told to end it (the file appears), up to 10 minutes.
    const ENDCALL = process.env.SHOOT_ENDCALL || path.join(os.tmpdir(), 'homesight-endcall')
    fs.rmSync(ENDCALL, {force: true})
    for (let i = 0; i < 6000 && !fs.existsSync(ENDCALL); i++) await sleep(0.1)
    mark('End the call, back to work'); await hand('press:EndCallButton', 1.0); cmd('doorDone')
    send({type: 'recAudio', on: false})
    await move(null, P.monitor, 1.2); await sleep(2.5)
    mark('Later: go and pick up the parcel'); await move([-680, 0, -430], P.door, 0.8)
    await walk([[-690, 0, -620], [-900, 0, -720], P.atDoor], P.door); await sleep(2)
    await cut('Front door, live: answer from the desk, pick it up later')
  },
  /** Overview: a glance at the home panel; the front door camera shows the real doorway, live and empty. */
  async p0_doorcam() {
    cmd('end'); cmd('cancel'); cmd('doorDone'); cmd('spot:close'); cmd('panelClose'); cmd('discover:1')
    await place(P.seat, P.room); await sleep(2)
    await rec('p0_doorcam'); await sleep(1.2)
    mark('Open the home panel: the front door camera, live'); cmd('panelOpen'); await sleep(0.9)
    await move(null, [-850, -95, -720], 0.8); await sleep(6)
    mark('All quiet outside'); cmd('panelClose'); await sleep(0.6); await move(null, P.room, 0.9); await sleep(1)
    await cut('Overview: the front door camera, live')
  },
  async p5_snow() {
    cmd('canned:0'); cmd('discover:1'); cmd('doorDone'); cmd('heaterOn')
    // As the earlier shots left the home: study lamp and stove on, the living room light now on.
    await set(h => { h.lights = [{on: true, b: 0.6}, {on: false, b: 0.8}, {on: false, b: 0.6}, {on: true, b: 0.7}]; h.heat = false; h.temp = 18; h.stove.on = true; h.music.on = false; h.oven.on = false; h.pc.on = true })
    await place(P.atDoor, P.door); await sleep(1)
    await rec('p5_snow'); await sleep(0.3); mark('Back to the couch')
    await walk([[-1150, 0, -820], [-1180, 0, -900]], P.room)
    await move(P.seat, P.room, 1.0); cmd('snowAt:' + P.window.join(',')); await sleep(0.6)
    mark('Settling in, the window catches the eye: "Snow tonight"'); await move(null, P.window, 2.0); await sleep(2.4)
    ask('Turn up the heating'); mark('"Turn up the heating": the agent does it, the floor warms'); await sleep(2.5); cmd('heaterOn')
    await sleep(1.5); await move(null, [-1000, -134, -820], 1.6); await sleep(2.5)
    await cut('Couch: snow warning, heating by voice')
  },
  async p6_music() {
    await set(h => { h.music.on = false })
    await place(P.seat, P.room); await sleep(1)
    await rec('p6_music'); await sleep(0.3); mark('Over to the music corner')
    await move([-1180, 0, -900], P.room, 1.0)
    await walk([[-950, 0, -960], [-827, 0, -990]], P.hifi)
    await move(P.hifiSeat, P.hifi, 1.0); await sleep(0.8)
    mark('Pinch the music circle, Play: the amplifier lights up'); await hand('press:Spot_music_Open', 1.0); await hand('press:music_Power', 2.0); await hand('press:music_Close', 2.5)
    await cut('Music corner')
  },
  async p7_oven() {
    await set(h => { h.oven.on = true; h.stove.on = true; h.music.on = true }); await place(P.hifiSeat, P.hifi); await sleep(1)
    await rec('p7_oven'); await sleep(1.2)
    cmd('oven'); mark('A timer beeps in the kitchen over the music: an arrow points there'); await sleep(2.5)
    await move([-827, 0, -985], P.hifi, 1.0)
    await walk([[-700, 0, -800], [-420, 0, -640], P.kitchen], [-190, -40, -286])
    mark('Dinner is ready: pinch the alert, OK'); await hand('press:OvenCard_PillOpen', 0.8); await hand('press:OvenCancelButton', 0.8)
    await move(null, P.stoveCircle, 0.8)
    mark('The stove is on too: Turn it off'); await hand('press:Spot_stove_Open', 0.8); await hand('press:stove_Power', 1.6); await hand('press:stove_Close', 0.5)
    await move(null, [-330, 0, -250], 1.0); await move(null, P.fridgeCircle, 0.6)
    mark('Look at the fridge: the ring fills, its panel unlocks (the one gaze moment)'); await sleep(6.4)
    mark('4 degrees inside: pinch minus, set to 3'); await hand('press:fridge_Down', 1.0); await hand('press:fridge_Close', 0.5)
    mark('The fridge display now reads 3'); await move(null, [-262, 15, -291], 1.0); await sleep(2.2)
    await cut('Kitchen: dinner ready, stove off, fridge by look')
  },
  async p8_door_open() {
    await rec('p8_door_open'); await sleep(0.3); mark('Walk to the dining table')
    await walk([[-420, 0, -640], P.dining], P.table)
    cmd('doorLeftOpen'); mark('"Front door left open": a silent problem, shown in view'); await sleep(3.2)
    await walk([[-800, 0, -790], P.atDoor], P.door)
    cmd('doorClosed'); mark('Close it: "Front door closed, all good"'); await sleep(3.5)
    await cut('Security: door left open')
  },
  async p9_all_off() {
    await place(P.kitchen, P.fridgeCircle); await sleep(1)
    await rec('p9_all_off'); await sleep(0.3); mark('Back to the couch for the night')
    await walk([[-420, 0, -640], [-900, 0, -820], [-1180, 0, -900]], P.room)
    await move(P.seat, P.room, 1.0); cmd('homeButton:1'); await sleep(0.8)
    await move(null, [-850, -150, -720], 0.9); await sleep(0.6)
    mark('Pinch the Home button: the whole home at a glance'); await hand('press:HomeButton', 1.0)
    await move(null, [-850, -70, -720], 1.2); await sleep(2.0)
    ask('Turn everything off'); mark('"Turn everything off": music, lights and devices go out one by one'); await sleep(7)
    cmd('panelClose'); await move(null, P.room, 1.2); await sleep(3)
    await cut('Closing: everything off by voice')
  },
  async test() {
    const poses = (process.env.POSES || '90,0,90').split(';')
    cmd('spot:close'); cmd('discover:0'); await place(P.kitchen, [-190, -69, -286]); await sleep(2)
    await rec('test')
    for (const ps of poses) { cmd('hand:pose:' + ps + ',1'); await sleep(0.3); mark('pose ' + ps); await hand('press:Spot_oven_Open', 0.8); await hand('press:oven_Close', 0.6) }
    await cut('Hand pose test')
  },
  // ---- Act 1: alerts
  async b01_intro() {
    await reset(); await place(LIVING, LIVING_VIEW); await sleep(1.5)
    await rec('b01_intro'); await sleep(0.8); cmd('intro'); mark('Welcome intro fades in (alerts, edge symbols)'); await sleep(10); mark('Intro fades out'); await sleep(1); await cut('Welcome')
  },
  async b02_doorbell() {
    await reset(); await place(LIVING, LIVING_VIEW); await sleep(1.5)
    await rec('b02_doorbell'); await sleep(1.5); sensor('doorbell', 'pressed'); mark('Doorbell rings: chime, and a small door symbol at the edge points the way (the door is behind you)')
    await sleep(5.5); await cut('Doorbell rings behind you')
  },
  async b03_turn_to_door() {
    await rec('b03_turn_to_door'); await sleep(0.8); mark('Turn toward the front door')
    await move(null, FRONT_DOOR, 3.5); mark('The doorbell card waits at the door, seen through the wall')
    await sleep(1.2); mark('Pinch the card: View camera feed / Cancel'); await hand('press:DoorbellCard_PillOpen', 1.5); await sleep(1.5); await cut('Turn to the door')
  },

  async b04_cancel() {
    await rec('b04_cancel'); await sleep(0.8); mark('Pinch Cancel: the alert clears'); await hand('press:DoorbellCancelButton', 1.5); await sleep(1); await cut('Dismiss the doorbell')
  },

  // ---- Everyday moments: a house sound you would miss shows as an alert in view
  async b05a_desk() { await everyday('b05a_desk', [-680, -20, -405], [-822, -45, -400], [-805, -40, -440], h => { h.pc.on = true },
    'At the desk, studying', 'knock', 'A knock at the front door: the alert appears in view', 'At the desk: a knock') },
  async b05b_couch() { await everyday('b05b_couch', [-1180, -30, -900], [-850, -50, -720], [-900, -60, -800], null,
    'Relaxing on the couch', 'doorOpen', 'The front door opens: the alert appears in view', 'On the couch: the front door opens') },
  async b05c_music() { await everyday('b05c_music', [-827, -5, -985], [-827, -55, -1130], [-860, -45, -1130], h => { h.music.on = true },
    'Music on at the hi-fi: you would not hear the hall', 'footsteps', 'Footsteps in the hall: the alert appears in view', 'Music on: footsteps in the hall') },
  async b06_house_sounds() {
    await reset(); await place(LIVING, FRONT_DOOR); await sleep(1.5)
    await rec('b06_house_sounds'); await sleep(0.8)
    cmd('knock'); mark('Knock at the door: a small squiggle on the door')
    await move(HALL, FRONT_DOOR, 4)
    cmd('doorOpen'); mark('The front door opens: squiggle on the door')
    await move(NEAR_DOOR, FRONT_DOOR, 4.5)
    cmd('footsteps'); mark('Footsteps in the hall: squiggle on the hall floor')
    await move(null, [-80, -134, 35], 1.5); await sleep(3); await cut('Sounds of the house, where they happen')
  },
  async b07_parcel() {
    await reset(); await place(NEAR_DOOR, [-140, -130, 30]); await sleep(1.5)
    await rec('b07_parcel'); await sleep(1); cmd('prop:deliver'); cmd('prop:free'); mark('A parcel is left at the door'); await sleep(4); await cut('Parcel at the door')
    cmd('prop:packNone'); cmd('prop:free')
  },
  async b08_oven_done() {
    await reset(); cmd('prop:dishOven'); cmd('prop:free'); await set(h => { h.oven.on = true }); await place(LIVING, LIVING_VIEW); await sleep(2)
    await rec('b08_oven_done'); await sleep(1.5); cmd('oven'); mark('Oven is done: card, and the edge symbol points to the kitchen (out of sight)')
    await sleep(4); mark('Turn toward the kitchen'); await move(null, OVEN, 3.5); mark('The oven glows; its alert waits there'); await sleep(1.5)
    mark('Pinch OK'); await hand('press:OvenCancelButton', 1.5); await sleep(1.5)
    await cut('The oven is done, out of sight'); cmd('ovenCancel'); cmd('prop:day'); cmd('prop:free')
  },

  async b09_glance() {
    await reset(); await place(KITCHEN_EYE, [-40, -40, -300]); await sleep(2)
    await rec('b09_glance'); await sleep(0.8); mark('Glance across the kitchen: each device shows a small circle with its value')
    await move(null, [-330, -40, -300], 5); await sleep(1.5); mark('Look away: the circles stay with their devices'); await move(null, [-60, 30, -460], 3); await sleep(1.5)
    await cut('Device circles at a glance')
  },
  async b10_oven_card() {
    await reset(); await place(KITCHEN_EYE, [-60, -60, -330]); await sleep(2)
    await rec('b10_oven_card'); await sleep(0.8); await move(null, [-190, -69, -286], 1.5); mark('Look at the oven circle: a ring fills over 5 s')
    await sleep(5); mark('Its panel opens in front of you')
    await sleep(1); mark('Pinch + : 190 degrees'); await hand('press:oven_Up', 0.5)
    mark('Pinch Turn on: the oven starts heating'); await hand('press:oven_Power', 2.2); await sleep(1.5)
    mark('Pinch × to close'); await hand('press:oven_Close', 0.8); await sleep(1.5)
    await cut('Open a device by looking, set it by hand')
  },

  async b11a_fridge_open() {
    await reset(); await place(KITCHEN_EYE, [-262, -75, -292]); await sleep(2)
    await rec('b11a_fridge_open'); await sleep(1); cmd('fridge:door=1'); this._fridgeAt = Date.now(); mark('The fridge door is opened (from the phone): its circle says Open'); await sleep(5); await cut('Fridge door left open')
  },
  async b11b_fridge_alarm() {
    const left = 25 - (Date.now() - (this._fridgeAt ?? Date.now())) / 1000; if (left > 0) await sleep(left)
    await rec('b11b_fridge_alarm'); mark('About 30 s later'); await sleep(4.5); mark('The "Fridge door open" alert at the fridge, with a chime'); await sleep(2.5)
    mark('Pinch the alert: its options'); await hand('press:FridgeCard_PillOpen', 1.5)
    mark('Pinch OK'); await hand('press:FridgeOkButton', 1.5); await sleep(1.5); await cut('Fridge door alarm')
    cmd('fridge:door=0'); await sleep(1)
  },

  async b12_stove() {
    await reset(); await place(KITCHEN_EYE, STOVE); await sleep(2)
    await rec('b12_stove'); await sleep(1); mark('Pinch the stove circle: its panel opens'); await hand('press:Spot_stove_Open', 1.2)
    mark('Pinch Turn on: the plates glow'); await hand('press:stove_Power', 2.2)
    mark('Pinch Turn off'); await hand('press:stove_Power', 2.2); await hand('press:stove_Close', 0.8); await cut('Stove top on and off')
  },

  async b13_music() {
    await reset(); await place([-827, 0, -960], HIFI); await sleep(2)
    await rec('b13_music'); await sleep(1); mark('Pinch the music circle'); await hand('press:Spot_music_Open', 1.2)
    mark('Pinch Turn on: the amplifier and record player light up'); await hand('press:music_Power', 2.2)
    await hand('press:music_Close', 0.8); await sleep(1.5); await cut('Music')
  },

  async b14_lights() {
    await reset(); await place(LIVING, [-1243, 30, -900]); await sleep(2)
    await rec('b14_lights'); await sleep(0.8); await move(null, [-1242, -6, -858], 1.2); mark('Look at the lamp circle: a ring fills over 5 s')
    await sleep(5.5); mark('The living room light panel opens')
    await sleep(0.5); mark('Pinch Turn off: the room fades down, with real shadows'); await hand('press:light0_Power', 3)
    mark('Pinch Turn on: it fades up'); await hand('press:light0_Power', 3); await hand('press:light0_Close', 0.8); await cut('Lights fade')
  },

  async b15_heating() {
    await reset(); await place([-738, 0, -650], [-738, -70, -1000]); await sleep(2)
    await rec('b15_heating'); await sleep(1); mark('Pinch the heating circle'); await hand('press:Spot_heater_Open', 1.2)
    mark('Pinch + to raise the thermostat'); for (let i = 0; i < 4; i++) await hand('press:heater_Up', 0.5)
    await hand('press:heater_Close', 0.8); mark('The underfloor heating warms the floor'); await sleep(4); await cut('Underfloor heating')
  },

  async b19_aircon() {
    await reset(); await place([-1099, 0, -690], [-1322, 60, -690]); await sleep(2)
    await rec('b19_aircon'); await sleep(1); mark('Pinch the air con circle'); await hand('press:Spot_ac_Open', 1.2)
    mark('Pinch Turn on: cool air from the vent, green light'); await hand('press:ac_Power', 2.2)
    mark('Pinch Turn off: amber standby light'); await hand('press:ac_Power', 2.2); await hand('press:ac_Close', 0.8); await cut('Air con')
  },

  async b20_computer() {
    await reset(); await place([-680, 0, -395], [-822, -35, -400]); await sleep(2)
    await rec('b20_computer'); await sleep(1); mark('Pinch the computer circle'); await hand('press:Spot_computer_Open', 1.2)
    mark('Pinch Sleep: the screen goes dark'); await hand('press:computer_Power', 2.2)
    mark('Pinch Wake: the screen comes back'); await hand('press:computer_Power', 2.2); await hand('press:computer_Close', 0.8); await cut('Computer')
  },
  // ---- Act 3: home panel and voice
  async b16_home_panel() {
    await reset(); await place(LIVING, [-1243, -70, -900]); await sleep(2)
    await rec('b16_home_panel'); await sleep(1); mark('Pinch the Home button'); await hand('press:HomeButton', 1.5)
    mark('The home panel: lights, colour, thermostat, humidity, outdoor camera'); await move(null, [-1243, -35, -900], 1.5); await sleep(3); await cut('Home panel')
  },

  async b17_colour() {
    await rec('b17_colour'); await sleep(1); mark('Pinch a colour: Cool'); await hand('press:HomeColor_Cool', 2)
    mark('Sunset'); await hand('press:HomeColor_Sunset', 2)
    mark('Back to Warm, and close'); await hand('press:HomeColor_Warm', 2); await hand('press:HomeClose', 0.8); await cut('Light colour')
  },

  async b18_voice() {
    await reset(); await place(KITCHEN_EYE, [-30, 5, -380]); await sleep(2)
    await rec('b18_voice'); await sleep(1); ask('Dim the kitchen to 30%'); mark('Look at the kitchen and say "Dim the kitchen to 30%"'); await sleep(9)
    ask('Undo that'); mark('"Undo that"'); await sleep(8); await cut('Look and talk')
  },
}

const want = process.argv.slice(2)
// The preview hand takes a moment to build the first time: do it before any take.
cmd('hand:warmup'); await sleep(3)
for (const id of want.length ? want : Object.keys(beats).filter(k => k !== 'test')) {
  if (!beats[id]) { console.log(`no beat "${id}"`); continue }
  console.log(`beat ${id}`)
  await beats[id]()
}
if (notes.length) {
  const file = path.join(OUT, 'BEATS.md'), old = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
  const blocks = new Map((old.match(/^## [\s\S]*?(?=^## |$(?![\s\S]))/gm) || []).map(b => [b.split('\n')[0].slice(3).split(' ')[0], b.trimEnd()]))
  for (const n of notes) blocks.set(n.id, `## ${n.id} — ${n.title} (${n.secs.toFixed(1)} s)\n\n` + n.marks.map(m => `- ${m.t.toFixed(1)} s: ${m.text}`).join('\n'))
  fs.writeFileSync(file, '# Beats for the voice-over\n\nOne video per beat in this folder. Times are from the start of each clip.\n\n' + [...blocks.values()].join('\n\n') + '\n')
}
ws.close()

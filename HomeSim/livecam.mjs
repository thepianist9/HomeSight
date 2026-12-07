// The simulated doorbell's live camera: the doorbell phone (doorphone.mjs) while one is connected, else a
// camera on this Mac (its own; HOMESIM_CAMERA picks another by name). Captured by ffmpeg as JPEG frames, only while
// someone watches (the lens's call screen, the Home app), and shared between them.
// macOS asks once whether the app running this (Terminal) may use the camera.
import {spawn, spawnSync} from 'node:child_process'; import fs from 'node:fs'

const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(p => fs.existsSync(p)) || 'ffmpeg'
const FPS = 10

/** The camera's avfoundation index and name, or null. `want` matches part of the name, case-insensitively. */
function findCamera(want) {
  if (want && want.toLowerCase() === 'off') return null // HOMESIM_CAMERA=off: never use this Mac's camera
  const out = spawnSync(FFMPEG, ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', ''], {encoding: 'utf8'}).stderr || ''
  const video = out.split('AVFoundation audio devices')[0]
  const cams = [...video.matchAll(/\[(\d+)\] (.+)$/gm)].map(m => ({index: +m[1], name: m[2].trim()}))
    .filter(c => !/desk view|capture screen/i.test(c.name))
  const named = want && cams.find(c => c.name.toLowerCase().includes(want.toLowerCase()))
  if (named) return named
  return cams.find(c => !/iphone|ipad/i.test(c.name)) || null
}

export class LiveCam {
  constructor(log = () => {}) {
    this.log = log
    this.camera = findCamera(process.env.HOMESIM_CAMERA)
    this.ff = null
    this.frame = null     // the newest JPEG
    this.frameAt = 0
    this.failed = ''      // why the camera could not be used, if it could not
    this.wants = new Map() // who -> until (ms), Infinity while held
    this.listeners = new Set()
    if (!this.camera) { this.failed = /^off$/i.test(process.env.HOMESIM_CAMERA || '') ? 'turned off (HOMESIM_CAMERA=off)' : 'no camera found'; log('live camera: ' + this.failed) }
    else log(`live camera: ${this.camera.name}` + (process.env.HOMESIM_CAMERA && !this.camera.name.toLowerCase().includes(process.env.HOMESIM_CAMERA.toLowerCase()) ? ` (no camera matching "${process.env.HOMESIM_CAMERA}" is connected; restart the server once it is)` : ''))
    this.timer = setInterval(() => this.check(), 1000); this.timer.unref()
  }

  get available() { return !!this.phone?.connected || (!!this.camera && !this.failed) }
  /** A doorbell phone (doorphone.mjs) takes over from the Mac's camera while it is connected. */
  usePhone(phone) { this.phone = phone; this.check() }

  /** Keep the camera on for `seconds` more for `who`. */
  want(who, seconds) { this.wants.set(who, Date.now() + seconds * 1000); this.check() }
  hold(who) { this.wants.set(who, Infinity); this.check() }
  release(who) { this.wants.delete(who); this.check() }
  onFrame(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }

  /** The newest frame, waiting up to `ms` for one if the camera is just starting. */
  async latest(ms = 4000) {
    const t = Date.now()
    while (Date.now() - t < ms && this.available) {
      if (this.frame && Date.now() - this.frameAt < 1500) return this.frame
      await new Promise(r => setTimeout(r, 100))
    }
    return this.frame && Date.now() - this.frameAt < 1500 ? this.frame : null
  }

  check() {
    const now = Date.now()
    for (const [k, until] of this.wants) if (until < now) this.wants.delete(k)
    if (this.phone?.connected) {
      if (this.ff) { this.ff.kill('SIGTERM'); this.ff = null }
      this.phone.video(this.wants.size > 0)
      return
    }
    if (this.wants.size && !this.ff && this.camera && !this.failed) this.start()
    else if (!this.wants.size && this.ff) { this.ff.kill('SIGTERM'); this.ff = null }
  }

  start() {
    const args = ['-hide_banner', '-loglevel', 'error', '-f', 'avfoundation', '-framerate', '30', '-i', `${this.camera.index}:none`,
      '-vf', `fps=${FPS},scale=640:-2`, '-q:v', '6', '-f', 'mjpeg', 'pipe:1']
    const ff = this.ff = spawn(FFMPEG, args, {stdio: ['ignore', 'pipe', 'pipe']})
    const started = Date.now(); let buf = Buffer.alloc(0), err = '', got = 0
    ff.stdout.on('data', d => {
      buf = Buffer.concat([buf, d])
      // Each frame is one JPEG: FFD8 ... FFD9 (FF bytes inside the data are always followed by 00).
      for (;;) {
        const a = buf.indexOf(Buffer.from([0xff, 0xd8])); if (a < 0) { buf = Buffer.alloc(0); break }
        const b = buf.indexOf(Buffer.from([0xff, 0xd9]), a + 2); if (b < 0) { buf = buf.subarray(a); break }
        const jpg = buf.subarray(a, b + 2); buf = buf.subarray(b + 2)
        this.receive(jpg); got++
      }
    })
    ff.stderr.on('data', d => { err = (err + d).slice(-300) })
    ff.on('error', e => { this.failed = e.message })
    ff.on('close', code => {
      if (this.ff === ff) this.ff = null
      if (!got && Date.now() - started < 8000) {
        // It never gave a frame: most likely macOS has not allowed the camera.
        this.failed = `camera did not start (${err.trim() || 'ffmpeg ' + code}). Allow the camera for Terminal in System Settings > Privacy & Security > Camera, then restart the server.`
        this.log('live camera: ' + this.failed)
      }
    })
    this.changedAt = Date.now(); this.frozen = false
    this.log('live camera on')
  }

  /** A new JPEG frame, from the Mac's camera or the doorbell phone. */
  receive(jpg) {
    // A camera that keeps sending the same picture has stopped.
    const same = this.frame && this.frame.equals(jpg)
    if (!same || !this.changedAt) { this.changedAt = Date.now(); if (this.frozen) { this.frozen = false; this.log('live camera: moving again') } }
    else if (!this.frozen && Date.now() - this.changedAt > 3000) {
      this.frozen = true
      this.log(`live camera: the picture has not changed for 3 s. ${this.phone?.connected ? 'Is the doorbell page still open on the phone, with its screen on?' : 'Is the camera covered or in use by another app?'}`)
    }
    this.frame = jpg; this.frameAt = Date.now()
    for (const f of this.listeners) try { f(jpg) } catch (e) { this.log('live camera listener: ' + e) }
  }
}

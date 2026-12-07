// Live talking at the simulated front door.
// DoorMic: the visitor's microphone: the doorbell phone's (doorphone.mjs) while one is connected, else the
// Mac's own (HOMESIM_MIC picks another by name), captured only while someone listens, as 16 kHz mono 16-bit
// PCM. DoorSpeaker: what is said to the visitor (the lens's "Hold to talk", the Home app's talk button) plays
// on the doorbell phone, or on this Mac's speakers without one.
import {spawn, spawnSync} from 'node:child_process'; import fs from 'node:fs'

export const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(p => fs.existsSync(p)) || 'ffmpeg'
export const RATE = 16000

/** The microphone's avfoundation index and name, or null. */
function findMic(want, cameraName = '') {
  const out = spawnSync(FFMPEG, ['-hide_banner', '-f', 'avfoundation', '-list_devices', 'true', '-i', ''], {encoding: 'utf8'}).stderr || ''
  const audio = out.split('AVFoundation audio devices')[1] || ''
  const mics = [...audio.matchAll(/\[(\d+)\] (.+)$/gm)].map(m => ({index: +m[1], name: m[2].trim()}))
  const named = s => mics.find(m => m.name.toLowerCase().includes(s.toLowerCase()))
  if (want) return named(want) || null
  return mics.find(m => /microphone/i.test(m.name) && !/iphone|ipad/i.test(m.name)) || null
}

export class DoorMic {
  constructor(log = () => {}, cameraName = '') {
    this.log = log
    this.mic = findMic(process.env.HOMESIM_MIC, cameraName)
    this.ff = null
    this.failed = this.mic ? '' : 'no microphone found'
    this.wants = new Map()
    this.listeners = new Set()
    log(this.mic ? `door microphone: ${this.mic.name}` : 'door microphone: none found')
    this.timer = setInterval(() => this.check(), 1000); this.timer.unref()
  }
  get available() { return !!this.phone?.connected || (!!this.mic && !this.failed) }
  usePhone(phone) { this.phone = phone; this.check() }
  /** PCM from the doorbell phone. */
  receive(pcm) { for (const f of this.listeners) try { f(pcm) } catch (e) { this.log('door microphone listener: ' + e) } }
  want(who, seconds) { this.wants.set(who, Date.now() + seconds * 1000); this.check() }
  hold(who) { this.wants.set(who, Infinity); this.check() }
  release(who) { this.wants.delete(who); this.check() }
  /** fn(pcm Buffer): 16 kHz mono s16le, a few tens of ms at a time. */
  onAudio(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn) }

  check() {
    const now = Date.now()
    for (const [k, until] of this.wants) if (until < now) this.wants.delete(k)
    if (this.phone?.connected) {
      if (this.ff) { this.ff.kill('SIGTERM'); this.ff = null }
      this.phone.audio(this.wants.size > 0)
      return
    }
    if (this.wants.size && !this.ff && this.mic && !this.failed) this.start()
    else if (!this.wants.size && this.ff) { this.ff.kill('SIGTERM'); this.ff = null; this.log('door microphone off') }
  }

  start() {
    const ff = this.ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-fflags', 'nobuffer', '-f', 'avfoundation', '-i', `none:${this.mic.index}`,
      '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-flush_packets', '1', 'pipe:1'], {stdio: ['ignore', 'pipe', 'pipe']})
    const started = Date.now(); let got = 0, err = '', odd = null
    ff.stdout.on('data', d => {
      if (odd) { d = Buffer.concat([odd, d]); odd = null }
      if (d.length & 1) { odd = d.subarray(d.length - 1); d = d.subarray(0, d.length - 1) }
      got += d.length
      for (const f of this.listeners) try { f(d) } catch (e) { this.log('door microphone listener: ' + e) }
    })
    ff.stderr.on('data', d => { err = (err + d).slice(-300) })
    ff.on('error', e => { this.failed = e.message })
    ff.on('close', code => {
      if (this.ff === ff) this.ff = null
      if (!got && Date.now() - started < 8000) {
        this.failed = `microphone did not start (${err.trim() || 'ffmpeg ' + code}). Allow the microphone for Terminal in System Settings > Privacy & Security > Microphone, then restart the server.`
        this.log('door microphone: ' + this.failed)
      }
    })
    this.log('door microphone on')
  }
}

/** Plays 16 kHz mono s16le on this Mac's speakers; the player starts on the first sound and stops after a quiet second. */
export class DoorSpeaker {
  constructor(log = () => {}) { this.log = log; this.ff = null; this.last = 0; this.timer = null }
  usePhone(phone) { this.phone = phone }
  play(pcm) {
    if (this.phone?.connected) return this.phone.play(pcm)
    if (!this.ff) {
      const ff = this.ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-fflags', 'nobuffer', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-f', 'audiotoolbox', '-'], {stdio: ['pipe', 'ignore', 'pipe']})
      ff.stdin.on('error', () => {})
      let err = ''; ff.stderr.on('data', d => { err = (err + d).slice(-300) })
      ff.on('close', code => { if (this.ff === ff) this.ff = null; if (code && err.trim()) this.log('door speaker: ' + err.trim()) })
      this.timer = setInterval(() => { if (Date.now() - this.last > 1500) this.stop() }, 500)
    }
    this.last = Date.now()
    if (this.ff.stdin.writableLength < 64000) this.ff.stdin.write(pcm)
  }
  stop() { clearInterval(this.timer); this.timer = null; if (this.ff) { this.ff.stdin.end(); const ff = this.ff; this.ff = null; setTimeout(() => ff.kill('SIGTERM'), 1500) } }
}

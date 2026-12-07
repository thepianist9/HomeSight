// Apple Home through the Shortcuts app. Apple gives no other app on a Mac a way into the Home app, so
// each device gets one shortcut you make yourself. The bridge runs it with a single word or number:
//   "on" / "off"  turn it on or off (blinds: open or close)
//   "40"          brightness, fan speed or blind position, in percent (only if "dims" is true)
//   "state"       optional: reply with on, off or a percent so the lens shows changes made elsewhere
// Only the devices named in apple-home.json are offered, so that file is the allow-list.
import {spawn} from 'node:child_process'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'

export const KINDS = ['lamp', 'plug', 'fan', 'blinds']
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '')

/** apple-home.json -> the devices the lens may see. Throws a plain-English error for a bad file. */
export function readConfig(file) {
  let cfg; try { cfg = JSON.parse(fs.readFileSync(file, 'utf8')) } catch (e) { throw new Error(`${path.basename(file)} is not valid JSON: ${e.message}`) }
  const list = Array.isArray(cfg?.devices) ? cfg.devices : null
  if (!list?.length) throw new Error(`${path.basename(file)} needs a "devices" list`)
  const seen = new Set()
  return list.map((d, i) => {
    const where = `device ${i + 1}`
    if (typeof d?.name !== 'string' || !d.name.trim()) throw new Error(`${where} needs a "name"`)
    if (!KINDS.includes(d.kind)) throw new Error(`${d.name}: "kind" must be one of ${KINDS.join(', ')}`)
    if (typeof d.shortcut !== 'string' || !d.shortcut.trim()) throw new Error(`${d.name} needs a "shortcut"`)
    const id = 'apple.' + (slug(d.name) || i)
    if (seen.has(id)) throw new Error(`two devices are called ${d.name}`)
    seen.add(id)
    return {id, kind: d.kind, name: d.name.trim().slice(0, 40), shortcut: d.shortcut, hasLevel: d.dims === true}
  })
}

/** What a "state" shortcut said -> {on, level}, or null when it said nothing we understand. */
export function readState(text) {
  const t = String(text || '').trim().toLowerCase()
  if (['on', 'open', 'true', 'yes', '1'].includes(t)) return {on: true}
  if (['off', 'closed', 'false', 'no', '0'].includes(t)) return {on: false, level: 0}
  const n = Number(t.replace('%', ''))
  if (t && Number.isFinite(n) && n >= 0 && n <= 100) return n === 0 ? {on: false, level: 0} : {on: true, level: n / 100}
  return null
}

/** What the lens asked for -> the word or number its shortcut is given. */
export function toInput(d, c) {
  const pct = typeof c.level === 'number' && d.hasLevel ? Math.round(Math.max(0, Math.min(1, c.level)) * 100) : null
  if (c.on === false || pct === 0) return 'off'
  return pct !== null ? String(pct) : 'on'
}

export class AppleHome {
  constructor(entries, out, {bin = '/usr/bin/shortcuts', pollSeconds = 60, timeoutSeconds = 20} = {}) {
    Object.assign(this, {out, bin, timeoutMs: timeoutSeconds * 1000}); this.name = 'Apple Home'; this.status = 'connecting'
    this.devices = new Map(entries.map(e => [e.id, {id: e.id, kind: e.kind, name: e.name, on: false, level: 0, hasLevel: e.hasLevel, available: true}]))
    this.shortcut = new Map(entries.map(e => [e.id, e.shortcut]))
    this.queue = Promise.resolve()
    this.refresh().then(() => { if (!this.closed) this.poll = setInterval(() => this.refresh(), pollSeconds * 1000) })
  }
  /** Runs one shortcut, one at a time, so a burst of pinches does not start many at once. */
  run(shortcut, input) {
    const job = this.queue.then(() => new Promise(done => {
      if (this.closed) return done({ok: false})
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'home-bridge-')), inFile = path.join(dir, 'input.txt'), outFile = path.join(dir, 'output.txt')
      fs.writeFileSync(inFile, input)
      const p = spawn(this.bin, ['run', shortcut, '-i', inFile, '-o', outFile], {stdio: ['ignore', 'ignore', 'pipe']})
      let err = ''; p.stderr.on('data', b => { err += b })
      const kill = setTimeout(() => { err ||= 'took too long'; p.kill() }, this.timeoutMs)
      const finish = code => {
        clearTimeout(kill)
        let text = ''; try { text = fs.readFileSync(outFile, 'utf8') } catch {}
        fs.rmSync(dir, {recursive: true, force: true})
        if (code !== 0) console.log(`Apple Home: shortcut "${shortcut}" failed: ${err.trim() || 'exit ' + code}`)
        done({ok: code === 0, text})
      }
      p.on('error', e => { err = e.message; finish(-1) }); p.on('close', finish)
    }))
    this.queue = job.then(() => {})
    return job
  }
  async refresh() {
    let anyOk = false
    for (const [id, shortcut] of this.shortcut) {
      const {ok, text} = await this.run(shortcut, 'state'); if (this.closed) return
      anyOk ||= ok
      const old = this.devices.get(id), s = ok ? readState(text) : null
      const n = {...old, available: ok, ...(s || {})}
      if (s?.on && s.level === undefined && !old.on) n.level = 1
      if (JSON.stringify(n) !== JSON.stringify(old)) { this.devices.set(id, n); if (this.status === 'connected') this.out({type: 'device', device: n}) }
    }
    const status = anyOk ? 'connected' : 'problem'
    if (status !== this.status) {
      this.status = status; this.out({type: 'hub', status, name: this.name})
      if (status === 'connected') { console.log(`Apple Home: ${this.devices.size} devices`); this.out({type: 'devices', devices: [...this.devices.values()]}) }
      else console.log('Apple Home: none of the shortcuts ran. Check their names in apple-home.json.')
    }
  }
  control(d, c, done) {
    const input = toInput(d, c)
    this.run(this.shortcut.get(d.id), input).then(({ok}) => {
      if (!ok) return done(false)
      const n = {...d, available: true, on: input !== 'off'}
      if (input === 'off') n.level = d.hasLevel ? d.level : 0
      else n.level = input === 'on' ? (d.hasLevel ? d.level || 1 : 1) : Number(input) / 100
      this.devices.set(d.id, n); done(true); this.out({type: 'device', device: n})
    })
  }
  stop() { this.closed = true; clearInterval(this.poll) }
}

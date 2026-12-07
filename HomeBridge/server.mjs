// Home bridge: the lens talks to this, this talks to the smart home, so the lens holds no password.
// Listens on this Mac only. Apple Home (apple.mjs, through Shortcuts) is used when apple-home.json exists;
// otherwise Home Assistant if HomeBridge/.env has a token; otherwise a small simulated home.
// Lights, plugs, fans and blinds only; nothing else (no locks, alarms, garage doors or gates).
import {AppleHome, readConfig} from './apple.mjs'; import {execFileSync} from 'node:child_process'
import {createRequire} from 'node:module'; import {fileURLToPath} from 'node:url'; import fs from 'node:fs'; import path from 'node:path'
const here = path.dirname(fileURLToPath(import.meta.url))
const req = createRequire(import.meta.url)
let WS; try { WS = req('ws') } catch { WS = createRequire(path.join(here, '../QuestSim/server.mjs'))('ws') }

const SAFE_COVERS = ['blind', 'shade', 'curtain', 'shutter', 'awning']
const KIND = {light: 'lamp', switch: 'plug', fan: 'fan', cover: 'blinds'}
const clamp = v => Math.max(0, Math.min(1, v))

/** Home Assistant state -> the lens's device, or null if it is not one we control. */
export function toDevice(s) {
  const domain = String(s.entity_id).split('.')[0], kind = KIND[domain], a = s.attributes || {}
  if (!kind) return null
  if (domain === 'cover' && !SAFE_COVERS.includes(a.device_class)) return null
  const available = !['unavailable', 'unknown'].includes(s.state)
  const on = domain === 'cover' ? ['open', 'opening'].includes(s.state) : s.state === 'on'
  let hasLevel = false, level = on ? 1 : 0
  if (domain === 'light') { hasLevel = (a.supported_color_modes || []).some(m => !['onoff', 'unknown'].includes(m)); if (a.brightness != null) level = a.brightness / 255 }
  if (domain === 'fan') { hasLevel = !!((a.supported_features || 0) & 1); if (a.percentage != null) level = a.percentage / 100 }
  if (domain === 'cover') { hasLevel = !!((a.supported_features || 0) & 4); if (a.current_position != null) level = a.current_position / 100 }
  return {id: s.entity_id, kind, name: String(a.friendly_name || s.entity_id).slice(0, 40), on, level: clamp(level), hasLevel, available}
}

/** What the lens asked for -> one Home Assistant service call. */
export function toCall(d, c) {
  const pct = typeof c.level === 'number' && d.hasLevel ? Math.round(clamp(c.level) * 100) : null
  const on = c.on !== false && pct !== 0
  const dom = d.id.split('.')[0]
  if (dom === 'cover') return !on ? ['cover', 'close_cover', {}] : pct !== null ? ['cover', 'set_cover_position', {position: pct}] : ['cover', 'open_cover', {}]
  if (!on) return [dom, 'turn_off', {}]
  if (dom === 'light' && pct !== null) return ['light', 'turn_on', {brightness_pct: pct}]
  if (dom === 'fan' && pct !== null) return ['fan', 'set_percentage', {percentage: pct}]
  return [dom, 'turn_on', {}]
}

class HomeAssistant {
  constructor(url, token, out) { Object.assign(this, {url: url.replace(/^http/, 'ws').replace(/\/$/, '') + '/api/websocket', token, out}); this.name = 'Home Assistant'; this.devices = new Map(); this.status = 'problem'; this.id = 1; this.waiting = new Map(); this.connect() }
  connect() {
    const ws = this.ws = new WS(this.url, {handshakeTimeout: 8000, maxPayload: 64e6}); let rejected = false
    ws.on('error', e => console.log('Home Assistant:', e.message))
    ws.on('close', () => {
      clearInterval(this.beat); this.set('problem')
      for (const w of this.waiting.values()) w(false)
      this.waiting.clear()
      // A wrong token is not tried over and over: Home Assistant bans addresses that do.
      if (rejected) console.log('Home Assistant refused the token. Fix HomeBridge/.env and restart.')
      else if (!this.closed) setTimeout(() => this.connect(), 5000)
    })
    ws.on('message', d => {
      const m = JSON.parse(d)
      if (m.type === 'auth_required') ws.send(JSON.stringify({type: 'auth', access_token: this.token}))
      else if (m.type === 'auth_invalid') { rejected = true; ws.close() }
      else if (m.type === 'auth_ok') this.ready()
      else if (m.type === 'result') { const w = this.waiting.get(m.id); this.waiting.delete(m.id); if (w) w(m.success, m.result) }
      else if (m.type === 'pong') this.alive = true
      else if (m.type === 'event' && m.event?.event_type === 'state_changed') this.changed(m.event.data)
    })
  }
  ask(m, then = () => {}) {
    if (this.ws.readyState !== 1) return then(false)
    const id = this.id++; this.waiting.set(id, then)
    setTimeout(() => { if (this.waiting.delete(id)) then(false) }, 10000).unref()
    this.ws.send(JSON.stringify({id, ...m}))
  }
  ready() {
    this.alive = true
    this.beat = setInterval(() => { if (!this.alive) return this.ws.terminate(); this.alive = false; if (this.ws.readyState === 1) this.ws.send(JSON.stringify({id: this.id++, type: 'ping'})) }, 20000)
    this.ask({type: 'subscribe_events', event_type: 'state_changed'})
    this.ask({type: 'get_states'}, (ok, all) => {
      if (!ok) return this.ws.close()
      this.devices = new Map(all.map(toDevice).filter(Boolean).map(d => [d.id, d])); this.set('connected')
      console.log(`Home Assistant: ${this.devices.size} devices`); this.out({type: 'devices', devices: [...this.devices.values()]})
    })
  }
  changed({entity_id, new_state}) {
    if (!new_state) { if (this.devices.delete(entity_id)) this.out({type: 'devices', devices: [...this.devices.values()]}); return }
    const d = toDevice(new_state); if (!d) return
    const old = this.devices.get(d.id)
    if (!old && this.status !== 'connected') return
    if (JSON.stringify(old) === JSON.stringify(d)) return
    this.devices.set(d.id, d); this.out({type: 'device', device: d})
  }
  set(status) { if (this.status !== status) { this.status = status; this.out({type: 'hub', status, name: this.name}) } }
  control(d, c, done) { const [domain, service, service_data] = toCall(d, c); this.ask({type: 'call_service', domain, service, service_data, target: {entity_id: d.id}}, ok => done(!!ok)) }
  stop() { this.closed = true; this.ws.close() }
}

/** A small made-up home, so the whole chain can be tried without any hardware. */
class Simulated {
  constructor(out) { this.out = out; this.name = 'Simulated home'; this.status = 'connected'; this.devices = new Map([
    {id: 'light.reading', kind: 'lamp', name: 'Reading lamp', on: false, level: 0.6, hasLevel: true, available: true},
    {id: 'switch.coffee', kind: 'plug', name: 'Coffee maker', on: false, level: 0, hasLevel: false, available: true},
    {id: 'fan.bedroom', kind: 'fan', name: 'Bedroom fan', on: true, level: 0.4, hasLevel: true, available: true},
    {id: 'cover.window', kind: 'blinds', name: 'Window blinds', on: true, level: 1, hasLevel: true, available: true}].map(d => [d.id, d])) }
  control(d, c, done) { setTimeout(() => { const n = {...d}; if (c.on !== undefined) n.on = c.on; if (c.level !== undefined && d.hasLevel) { n.on = c.level > 0; if (n.on) n.level = c.level } this.devices.set(d.id, n); done(true); this.out({type: 'device', device: n}) }, 150) }
  stop() {}
}

export function start({port = 8788, url = '', token = '', apple = null, appleOptions = {}} = {}) {
  const okHost = h => h === `localhost:${port}` || h === `127.0.0.1:${port}`
  // Lens Studio sends a bare number as its origin, or none; web pages are refused.
  const wss = new WS.WebSocketServer({host: '127.0.0.1', port, maxPayload: 4096, verifyClient: ({req, origin}) => okHost(req.headers.host) && (!origin || /^\d+$/.test(origin))})
  const tell = (w, m) => { if (w.readyState === 1) w.send(JSON.stringify(m)) }
  const out = m => { for (const w of wss.clients) if (w.hello) tell(w, m) }
  const hub = apple ? new AppleHome(apple, out, appleOptions) : url && token ? new HomeAssistant(url, token, out) : new Simulated(out)
  wss.on('connection', w => {
    w.on('error', () => {})
    w.on('message', d => {
      let m; try { m = JSON.parse(d) } catch { return }
      if (m?.type === 'hello') { w.hello = true; tell(w, {type: 'hub', status: hub.status, name: hub.name}); if (hub.status === 'connected') tell(w, {type: 'devices', devices: [...hub.devices.values()]}); return }
      if (!w.hello || m?.type !== 'set') return
      const dev = hub.devices.get(m.id), c = {}
      if (typeof m.on === 'boolean') c.on = m.on
      if (Number.isFinite(m.level)) c.level = clamp(m.level)
      if (!dev || hub.status !== 'connected' || !Object.keys(c).length) return tell(w, {type: 'refused', id: m.id})
      hub.control(dev, c, ok => { if (!ok) tell(w, {type: 'refused', id: m.id}) })
    })
  })
  return {hub, wss, stop: () => { hub.stop(); for (const w of wss.clients) w.terminate(); wss.close() }}
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const env = path.join(here, '.env'); if (fs.existsSync(env)) process.loadEnvFile(env)
  const appleFile = path.join(here, 'apple-home.json')
  let apple = null
  if (fs.existsSync(appleFile)) { try { apple = readConfig(appleFile) } catch (e) { console.error(e.message); process.exit(1) } }
  if (process.argv.includes('--check')) {
    // Lists which shortcuts named in apple-home.json exist, without running any of them.
    if (!apple) { console.log('No apple-home.json yet: copy apple-home.example.json and edit it.'); process.exit(1) }
    const have = new Set(execFileSync('/usr/bin/shortcuts', ['list'], {encoding: 'utf8'}).split('\n').map(s => s.trim()))
    for (const d of apple) console.log(`${have.has(d.shortcut) ? 'found  ' : 'MISSING'}  ${d.name} (${d.kind}) -> shortcut "${d.shortcut}"`)
    process.exit(apple.every(d => have.has(d.shortcut)) ? 0 : 1)
  }
  const real = process.env.HA_URL && process.env.HA_TOKEN
  const what = apple ? `Apple Home, ${apple.length} devices` : real ? 'Home Assistant' : 'simulated home'
  start({url: process.env.HA_URL, token: process.env.HA_TOKEN, apple}).wss.on('listening', () => console.log(`Home bridge on ws://127.0.0.1:8788 (${what})`)).on('error', e => { console.error(e.message); process.exit(1) })
}

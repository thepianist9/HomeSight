// Runs the bridge against a fake Home Assistant that speaks its WebSocket protocol.
import assert from 'node:assert'; import {createRequire} from 'node:module'; import {start, toDevice} from './server.mjs'
let WS; try { WS = createRequire(import.meta.url)('ws') } catch { WS = createRequire(new URL('../QuestSim/server.mjs', import.meta.url))('ws') }
const wait = async (f, what) => { for (let i = 0; i < 150; i++) { if (f()) return; await new Promise(r => setTimeout(r, 40)) } throw new Error('timed out: ' + what) }
const states = [
  {entity_id: 'light.sofa', state: 'on', attributes: {friendly_name: 'Sofa light', brightness: 128, supported_color_modes: ['brightness']}},
  {entity_id: 'light.porch', state: 'off', attributes: {friendly_name: 'Porch', supported_color_modes: ['onoff']}},
  {entity_id: 'switch.tv', state: 'off', attributes: {}}, {entity_id: 'fan.f', state: 'on', attributes: {percentage: 40, supported_features: 1}},
  {entity_id: 'cover.b', state: 'open', attributes: {device_class: 'blind', current_position: 70, supported_features: 15}},
  {entity_id: 'cover.garage', state: 'closed', attributes: {device_class: 'garage'}}, {entity_id: 'lock.front', state: 'locked', attributes: {}}, {entity_id: 'sensor.t', state: '20', attributes: {}}]
let auths = 0, fail = false; const calls = [], socks = new Set()
const ha = new WS.WebSocketServer({host: '127.0.0.1', port: 8799, path: '/api/websocket'})
ha.on('connection', w => { socks.add(w); w.on('close', () => socks.delete(w)); const say = m => w.send(JSON.stringify(m)); say({type: 'auth_required'})
  w.on('message', d => { const m = JSON.parse(d)
    if (m.type === 'auth') { auths++; say({type: m.access_token === 'test-token' ? 'auth_ok' : 'auth_invalid'}) }
    else if (m.type === 'get_states') say({id: m.id, type: 'result', success: true, result: states})
    else if (m.type === 'subscribe_events') say({id: m.id, type: 'result', success: true})
    else if (m.type === 'call_service') { calls.push(m); say({id: m.id, type: 'result', success: !fail}) } }) })
const client = async port => { const c = {got: [], ws: new WS(`ws://127.0.0.1:${port}/`)}; c.ws.on('message', d => c.got.push(JSON.parse(d))); await new Promise(r => c.ws.on('open', r)); c.send = m => c.ws.send(JSON.stringify(m)); return c }
const b = start({port: 8798, url: 'http://127.0.0.1:8799', token: 'test-token'})
try {
  await wait(() => b.hub.status === 'connected', 'connects')
  const c = await client(8798); c.send({type: 'set', id: 'light.sofa', on: false}); c.send({type: 'hello'})
  await wait(() => c.got.some(m => m.type === 'devices'), 'device list')
  const list = c.got.find(m => m.type === 'devices').devices
  assert.deepEqual(list.map(d => d.id), ['light.sofa', 'light.porch', 'switch.tv', 'fan.f', 'cover.b']); assert.equal(calls.length, 0)
  assert.ok(Math.abs(list[0].level - .5) < .01); assert.equal(list[1].hasLevel, false); assert.equal(list[4].level, .7)
  const did = async (m, service, data) => { const n = calls.length; c.send({type: 'set', ...m}); await wait(() => calls.length > n, service); const x = calls.at(-1); assert.equal(x.service, service); assert.deepEqual(x.service_data, data); assert.equal(x.target.entity_id, m.id) }
  await did({id: 'light.sofa', on: true, level: .3}, 'turn_on', {brightness_pct: 30}); await did({id: 'light.sofa', on: false}, 'turn_off', {})
  await did({id: 'fan.f', level: .8, on: true}, 'set_percentage', {percentage: 80}); await did({id: 'cover.b', level: .5, on: true}, 'set_cover_position', {position: 50})
  await did({id: 'cover.b', on: false}, 'close_cover', {}); await did({id: 'switch.tv', on: true, level: .5}, 'turn_on', {})
  const n = calls.length
  for (const id of ['lock.front', 'cover.garage', 'nothing.x']) c.send({type: 'set', id, on: true})
  await wait(() => c.got.filter(m => m.type === 'refused').length === 3, 'refusals'); assert.equal(calls.length, n)
  fail = true; c.send({type: 'set', id: 'switch.tv', on: false}); await wait(() => c.got.filter(m => m.type === 'refused').length === 4, 'failure is told'); fail = false
  for (const s of socks) s.send(JSON.stringify({type: 'event', event: {event_type: 'state_changed', data: {entity_id: 'switch.tv', new_state: {...states[2], state: 'on'}}}}))
  await wait(() => c.got.some(m => m.type === 'device' && m.device.id === 'switch.tv' && m.device.on), 'change made elsewhere')
  for (const s of socks) s.terminate()
  await wait(() => c.got.some(m => m.type === 'hub' && m.status === 'problem'), 'loss is told'); c.got.length = 0
  await wait(() => c.got.some(m => m.type === 'hub' && m.status === 'connected') && c.got.some(m => m.type === 'devices'), 'reconnects')
  const web = new WS('ws://127.0.0.1:8798/', {origin: 'https://example.com'}); await new Promise((r, j) => { web.on('error', r); web.on('open', () => j(new Error('web page let in'))) })
  const tries = auths, bad = start({port: 8797, url: 'http://127.0.0.1:8799', token: 'wrong'}); await wait(() => auths === tries + 1, 'wrong token'); await new Promise(r => setTimeout(r, 6000)); assert.equal(auths, tries + 1); assert.equal(bad.hub.status, 'problem'); bad.stop()
  const sim = start({port: 8796}), s = await client(8796); s.send({type: 'hello'}); await wait(() => s.got.some(m => m.type === 'devices'), 'simulated'); s.send({type: 'set', id: 'light.reading', on: true, level: .9}); await wait(() => s.got.some(m => m.type === 'device' && m.device.on && m.device.level === .9), 'simulated change'); sim.stop()
  assert.equal(toDevice({entity_id: 'light.x', state: 'unavailable'}).available, false)
  console.log('ALL PASSED')
} finally { b.stop(); ha.close(); for (const s of socks) s.terminate(); setTimeout(() => process.exit(), 100) }

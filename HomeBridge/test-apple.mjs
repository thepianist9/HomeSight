// Runs the bridge's Apple Home side against a stand-in for /usr/bin/shortcuts that records each call.
import assert from 'node:assert'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import {createRequire} from 'node:module'
import {start} from './server.mjs'; import {readConfig, readState, toInput} from './apple.mjs'
let WS; try { WS = createRequire(import.meta.url)('ws') } catch { WS = createRequire(new URL('../QuestSim/server.mjs', import.meta.url))('ws') }
const wait = async (f, what) => { for (let i = 0; i < 200; i++) { if (f()) return; await new Promise(r => setTimeout(r, 40)) } throw new Error('timed out: ' + what) }
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apple-test-')), log = path.join(dir, 'calls.log'), states = path.join(dir, 'states.json'), fake = path.join(dir, 'shortcuts')
fs.writeFileSync(states, JSON.stringify({'Lens Desk lamp': '40', 'Lens Kettle': 'off'}))
// The stand-in: "Lens Broken" fails; others answer "state" from states.json and remember what they were told.
fs.writeFileSync(fake, `#!${process.execPath}
const fs = require('fs'), [, , cmd, name, , inFile, , outFile] = process.argv
if (cmd !== 'run' || name === 'Lens Broken') { process.stderr.write('no such shortcut'); process.exit(1) }
const input = fs.readFileSync(inFile, 'utf8'); fs.appendFileSync(${JSON.stringify(log)}, name + '=' + input + '\\n')
const st = JSON.parse(fs.readFileSync(${JSON.stringify(states)}, 'utf8'))
if (input === 'state') fs.writeFileSync(outFile, st[name] ?? '')
else { st[name] = input; fs.writeFileSync(${JSON.stringify(states)}, JSON.stringify(st)) }
`, {mode: 0o755})
const calls = () => fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []
const cfg = path.join(dir, 'apple-home.json')
const write = c => { fs.writeFileSync(cfg, JSON.stringify(c)); return cfg }
let b, broken
try {
  // Config is checked: only the four kinds, names and shortcuts required, no duplicates.
  for (const bad of [{}, {devices: [{name: 'Front door', kind: 'lock', shortcut: 'x'}]}, {devices: [{name: 'A', kind: 'lamp'}]}, {devices: [{name: 'A', kind: 'lamp', shortcut: 'x'}, {name: 'a', kind: 'plug', shortcut: 'y'}]}])
    assert.throws(() => readConfig(write(bad)))
  fs.writeFileSync(cfg, '{oops'); assert.throws(() => readConfig(cfg), /not valid JSON/)
  const apple = readConfig(write({devices: [{name: 'Desk lamp', kind: 'lamp', shortcut: 'Lens Desk lamp', dims: true}, {name: 'Kettle', kind: 'plug', shortcut: 'Lens Kettle'}, {name: 'Old fan', kind: 'fan', shortcut: 'Lens Broken'}]}))
  assert.deepEqual(apple.map(d => d.id), ['apple.desk_lamp', 'apple.kettle', 'apple.old_fan'])
  assert.deepEqual(readState(' On\n'), {on: true}); assert.deepEqual(readState('closed'), {on: false, level: 0}); assert.deepEqual(readState('25%'), {on: true, level: .25}); assert.equal(readState('hello'), null); assert.equal(readState(''), null)
  assert.equal(toInput({hasLevel: true}, {on: true, level: .456}), '46'); assert.equal(toInput({hasLevel: false}, {on: true, level: .5}), 'on'); assert.equal(toInput({hasLevel: true}, {level: 0}), 'off')

  b = start({port: 8795, apple, appleOptions: {bin: fake, pollSeconds: 1}})
  const c = {got: [], ws: new WS('ws://127.0.0.1:8795/')}; c.ws.on('message', d => c.got.push(JSON.parse(d))); await new Promise(r => c.ws.on('open', r))
  const send = m => c.ws.send(JSON.stringify(m)); send({type: 'hello'})
  await wait(() => c.got.some(m => m.type === 'devices'), 'device list')
  const list = c.got.find(m => m.type === 'devices').devices
  assert.deepEqual(list.map(d => [d.id, d.on, d.level, d.available]), [['apple.desk_lamp', true, .4, true], ['apple.kettle', false, 0, true], ['apple.old_fan', false, 0, false]])
  const did = async (m, expect) => { const n = calls().length; send({type: 'set', ...m}); await wait(() => calls().slice(n).includes(expect), expect) }
  await did({id: 'apple.desk_lamp', on: true, level: .75}, 'Lens Desk lamp=75')
  await wait(() => c.got.some(m => m.type === 'device' && m.device.id === 'apple.desk_lamp' && m.device.level === .75), 'lens told')
  await did({id: 'apple.desk_lamp', on: false}, 'Lens Desk lamp=off'); await did({id: 'apple.kettle', on: true, level: .3}, 'Lens Kettle=on')
  const refusedBefore = c.got.filter(m => m.type === 'refused').length
  send({type: 'set', id: 'apple.old_fan', on: true}); send({type: 'set', id: 'lock.front', on: false})
  await wait(() => c.got.filter(m => m.type === 'refused').length === refusedBefore + 2, 'failures and unknown devices refused')
  assert.ok(!calls().some(l => l.startsWith('lock')))
  // Changed in the Home app: the next check tells the lens.
  fs.writeFileSync(states, JSON.stringify({...JSON.parse(fs.readFileSync(states, 'utf8')), 'Lens Kettle': 'off'}))
  await wait(() => c.got.some(m => m.type === 'device' && m.device.id === 'apple.kettle' && !m.device.on && c.got.indexOf(m) > c.got.findIndex(x => x.type === 'device' && x.device.id === 'apple.kettle' && x.device.on)), 'change made in the Home app')
  b.stop()
  // No shortcut works at all: the lens is told the hub can't be reached.
  broken = start({port: 8794, apple: readConfig(write({devices: [{name: 'X', kind: 'plug', shortcut: 'Lens Broken'}]})), appleOptions: {bin: fake, pollSeconds: 60}})
  await wait(() => broken.hub.status === 'problem', 'problem reported')
  console.log('ALL PASSED')
} finally { b?.stop(); broken?.stop(); fs.rmSync(dir, {recursive: true, force: true}); setTimeout(() => process.exit(), 100) }

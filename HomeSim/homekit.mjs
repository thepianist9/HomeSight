// The simulated home's sensors as HomeKit accessories, so they show in the Home app on your iPhone, iPad or Mac.
// One bridge, "Simulated Home", with an accessory per sensor in home.json:
//   button / timer  -> a switch that turns itself off again (turn it on = press the doorbell, oven done)
//   temperature     -> a temperature sensor showing the reading, and a "freezing" switch that sets it below zero
// Pressing them in Home goes through the same path as the 3D page.
// Plus the scene in the Lens Studio preview room, as switches in one "Simulation" accessory: the parcel, the dish in the oven, the heater,
// and the house sounds (knock, the door opening, footsteps) as buttons that turn themselves off.
// Plus the lens's home panel, kept in step both ways: the four lights (on, brightness, colour), the
// thermostat (Off/Heat and its setting), the humidifier, and the oven: Off/Heat and its temperature (a
// thermostat), its timer (a valve: set the duration, turn it on), and an "Oven alert" contact sensor that
// opens while the lens shows the oven is hot or done (turn on its notifications in Home). And the fridge:
// its temperature (a cooling thermostat), Quick cool, its door (a switch: open and close it by hand), and a
// "Fridge alert" contact sensor that opens when the door was left open or it got too warm.
// Changing them in Home changes the lens, and the other way round. Scenes and automations in Home can use
// all of them.
//
// HomeKit pairs over the home network, so unlike the relay this listens on all interfaces (port 51827).
// Pairing needs the setup code from .homekit/setup.json, and after pairing every request is encrypted.
// The pairing keys live in .homekit/ — keep that folder out of git.
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto'; import {fileURLToPath} from 'node:url'
import hap from 'hap-nodejs'
import {DoorCam} from './doorcam.mjs'
const {Bridge, Accessory, Service, Characteristic, uuid, Categories, HAPStorage} = hap
const here = path.dirname(fileURLToPath(import.meta.url))
const MEDIA = path.join(here, '../Assets/Media')
const STORE = path.join(here, '.homekit')
export const HOMEKIT_PORT = 51827

/** The bridge's identity and setup code: made once, then kept so the pairing survives restarts. */
function setup() {
  const file = path.join(STORE, 'setup.json')
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch {}
  const digits = () => { for (;;) { const d = String(crypto.randomInt(0, 1e8)).padStart(8, '0'); if (new Set(d).size > 2 && d !== '12345678' && d !== '87654321') return d } }
  const d = digits()
  const s = {
    username: [...crypto.randomBytes(6)].map((b, i) => (i ? b : (b & 0xfc) | 0x02).toString(16).padStart(2, '0')).join(':').toUpperCase(),
    pincode: `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`,
  }
  fs.mkdirSync(STORE, {recursive: true, mode: 0o700})
  fs.writeFileSync(file, JSON.stringify(s, null, 1) + '\n', {mode: 0o600})
  return s
}

/** Starts the HomeKit bridge for `sim` (from attachHomeSim). Returns it, or null when home.json has no sensors. */
export function startHomeKit(sim, log = () => {}, live = null, audio = null, {setHome} = {}) {
  const home = sim.home
  if (!home?.sensors.length) return null
  HAPStorage.setCustomStoragePath(STORE)
  const {username, pincode} = setup()
  const bridge = new Bridge('Simulated Home', uuid.generate('homesim.bridge'))
  info(bridge, 'Bridge', 'bridge')
  const label = s => (home.devices.find(d => d.id === s.device)?.label || s.id)
  const onReport = {} // sensor id -> (step) => update what Home shows

  for (const s of home.sensors) {
    const acc = new Accessory(label(s), uuid.generate('homesim.' + s.id))
    info(acc, s.kind, s.id)
    if (s.kind === 'temperature') {
      let value = s.initial ?? s.script[0]?.value ?? 10
      const below = s.alertBelow ?? 0
      let mild = value >= below ? value : below + 3
      const sensor = acc.addService(Service.TemperatureSensor, 'Outside')
      sensor.getCharacteristic(Characteristic.CurrentTemperature).setProps({minValue: -50, maxValue: 60}).onGet(() => value)
      const cold = acc.addService(Service.Switch, 'Freezing outside', 'freezing')
      cold.addOptionalCharacteristic(Characteristic.ConfiguredName); cold.setCharacteristic(Characteristic.ConfiguredName, 'Freezing outside')
      cold.getCharacteristic(Characteristic.On)
        .onGet(() => value < below)
        .onSet(on => sim.manual({id: s.id, value: on ? below - 4 : mild}))
      onReport[s.id] = step => {
        value = step.value; if (value >= below) mild = value
        sensor.updateCharacteristic(Characteristic.CurrentTemperature, value)
        cold.updateCharacteristic(Characteristic.On, value < below)
      }
    } else {
      const event = s.script[0]?.event || (s.kind === 'timer' ? 'done' : 'pressed')
      const name = s.kind === 'button' ? `Ring ${label(s).toLowerCase()}` : `${label(s)} done`
      const sw = acc.addService(Service.Switch, name)
      sw.addOptionalCharacteristic(Characteristic.ConfiguredName); sw.setCharacteristic(Characteristic.ConfiguredName, name)
      let on = false, off = null
      const flash = () => { on = true; sw.updateCharacteristic(Characteristic.On, true); clearTimeout(off); off = setTimeout(() => { on = false; sw.updateCharacteristic(Characteristic.On, false) }, 1500) }
      sw.getCharacteristic(Characteristic.On)
        .onGet(() => on)
        .onSet(v => { if (v) sim.manual({id: s.id, event}) })
      onReport[s.id] = flash
      if (s.camera) {
        // A video doorbell: the camera shows in Home, and a ring sends a notification with a snapshot.
        const clip = c => path.join(MEDIA, c)
        if (![s.camera.idle, s.camera.ringing].every(c => fs.existsSync(clip(c)))) log(`HomeKit: camera clips for ${s.id} not found in Assets/Media`)
        else {
          const cam = new DoorCam({idle: clip(s.camera.idle), ringing: clip(s.camera.ringing)}, log, live, audio)
          const bell = cam.doorbell(label(s))
          acc.category = Categories.VIDEO_DOORBELL
          acc.configureController(bell)
          onReport[s.id] = step => { flash(); cam.rang(); bell.ringDoorbell() }
        }
      }
    }
    bridge.addBridgedAccessory(acc)
  }

  // ---- The scene: what's in the preview room, and the house sounds.
  const cmd = name => sim.toLenses({type: 'cmd', name})
  const prop = (...steps) => { for (const st of steps) cmd('prop:' + st); cmd('prop:free') }
  const scene = [
    {id: 'parcel', name: 'Parcel at the door', on: () => prop('deliver'), off: () => prop('packNone')},
    {id: 'dish', name: 'Dish in the oven', on: () => prop('dishOven'), off: () => prop('dishTake', 'dishCounter')},
    {id: 'heater', name: 'Heater', on: () => cmd('world:heater=1'), off: () => cmd('world:heater=0')},
    {id: 'stove', name: 'Stove top', on: () => cmd('world:stove=1'), off: () => cmd('world:stove=0')},
    {id: 'music', name: 'Music', on: () => cmd('world:music=1'), off: () => cmd('world:music=0')},
    {id: 'knock', name: 'Knock at the door', press: () => cmd('knock')},
    {id: 'doorOpen', name: 'Front door opens', press: () => cmd('doorOpen')},
    {id: 'footsteps', name: 'Footsteps in the hall', press: () => cmd('footsteps')},
  ]
  // One accessory holding them all, so the Home app shows them as a single "Simulation" tile, not eight.
  const sceneAcc = new Accessory('Simulation', uuid.generate('homesim.scene.all'))
  info(sceneAcc, 'scene switches', 'scene')
  for (const c of scene) {
    const sw = sceneAcc.addService(Service.Switch, c.name, c.id)
    sw.addOptionalCharacteristic(Characteristic.ConfiguredName); sw.setCharacteristic(Characteristic.ConfiguredName, c.name)
    let on = false, off = null
    sw.getCharacteristic(Characteristic.On).onGet(() => on).onSet(v => {
      log(`HomeKit: ${c.name} ${c.press ? 'pressed' : v ? 'on' : 'off'}`)
      if (c.press) {
        if (!v) return
        c.press(); on = true; clearTimeout(off)
        off = setTimeout(() => { on = false; sw.updateCharacteristic(Characteristic.On, false) }, 1500)
      } else { on = !!v; (v ? c.on : c.off)() }
    })
  }
  bridge.addBridgedAccessory(sceneAcc)

  const panel = homePanel(log, setHome)
  for (const acc of panel.accessories) bridge.addBridgedAccessory(acc)
  bridge.homeChanged = panel.changed

  sim.onSensor((s, step) => onReport[s.id]?.(step))
  const tell = () => sim.setHomeKit({code: pincode, paired: !!bridge._accessoryInfo?.paired()})
  bridge.on('paired', () => { log('HomeKit: paired'); tell() })
  bridge.on('unpaired', () => { log('HomeKit: unpaired'); tell() })
  bridge.publish({username, pincode, port: HOMEKIT_PORT, category: Categories.BRIDGE}).then(() => {
    log(`HomeKit: "Simulated Home" on port ${HOMEKIT_PORT}, ${home.sensors.length} sensors and ${scene.length} scene switches`)
    tell()
  }, e => log('HomeKit: ' + (e?.message || e)))
  return bridge
}

// ---- The lens's home panel (Assets/Scripts/HomeState.ts). Its state travels as {lights: [{on, b}], color,
// temp, hum, now, nowHum}: brightness 0..1, temperatures in °C, humidity in %.
const LIGHTS = [['Living', 'Living room'], ['Kitchen', 'Kitchen'], ['Hall', 'Hallway'], ['Bedroom', 'Bedroom']]
// The panel's colour presets (LIGHT_COLORS), as HomeKit hue and saturation.
const COLORS = [[1, .8, .52], [1, .98, .94], [.5, .7, 1], [1, .45, .58], [1, .36, .3]].map(([r, g, b]) => {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn
  let h = !d ? 0 : mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4
  return {hue: Math.round((h * 60 + 360) % 360), sat: Math.round(d / mx * 100)}
})
const nearestColor = (hue, sat) => {
  let best = 0, bd = Infinity
  COLORS.forEach((c, i) => {
    const dh = Math.min(Math.abs(c.hue - hue), 360 - Math.abs(c.hue - hue)) / 180, ds = (c.sat - sat) / 100
    const dist = dh * dh * Math.min(1, (sat + c.sat) / 60) + ds * ds
    if (dist < bd) { bd = dist; best = i }
  })
  return best
}

export function homePanel(log, setHome) {
  // Until the lens reports, its defaults.
  let st = {lights: [{on: true, b: .7}, {on: true, b: .8}, {on: false, b: .5}, {on: false, b: .6}], color: 0, temp: 18, hum: 45, now: 18, nowHum: 48, heat: true,
    oven: {on: false, set: 180, now: 20, left: 0, alert: ''},
    fridge: {set: 4, now: 4, door: false, open: 0, quick: false, alert: ''}}
  // The lights, thermostat and humidity always go along; the heating and the oven only when changed here.
  const push = (what, extra = {}) => { log('HomeKit: ' + what); setHome?.({lights: st.lights.map(l => ({...l})), color: st.color, temp: st.temp, hum: st.hum, ...extra}) }
  const C = Characteristic, accessories = [], refresh = []
  const named = (svc, name) => { svc.addOptionalCharacteristic(C.ConfiguredName); svc.setCharacteristic(C.ConfiguredName, name) }

  LIGHTS.forEach(([id, name], i) => {
    const acc = new Accessory(name + ' light', uuid.generate('homesim.panel.light.' + id))
    info(acc, 'light', 'panel.light.' + id); acc.category = Categories.LIGHTBULB
    const bulb = acc.addService(Service.Lightbulb, name); named(bulb, name)
    let hueSet = null, satSet = null, pick = null
    const pickColor = () => { clearTimeout(pick); pick = setTimeout(() => {
      const c = COLORS[st.color], n = nearestColor(hueSet ?? c.hue, satSet ?? c.sat); hueSet = satSet = null
      if (n !== st.color) { st.color = n; push(`light colour ${['Warm', 'White', 'Cool', 'Sunset', 'Christmas'][n]}`) }
      for (const r of refresh) r()
    }, 200) }
    bulb.getCharacteristic(C.On).onGet(() => st.lights[i].on).onSet(v => { st.lights[i].on = !!v; push(`${name} ${v ? 'on' : 'off'}`) })
    bulb.getCharacteristic(C.Brightness).onGet(() => Math.round(st.lights[i].b * 100)).onSet(v => {
      st.lights[i].b = Math.max(0, Math.min(1, v / 100)); if (v > 0) st.lights[i].on = true
      push(`${name} ${v}%`)
    })
    bulb.getCharacteristic(C.Hue).onGet(() => COLORS[st.color].hue).onSet(v => { hueSet = v; pickColor() })
    bulb.getCharacteristic(C.Saturation).onGet(() => COLORS[st.color].sat).onSet(v => { satSet = v; pickColor() })
    refresh.push(() => {
      bulb.updateCharacteristic(C.On, st.lights[i].on); bulb.updateCharacteristic(C.Brightness, Math.round(st.lights[i].b * 100))
      bulb.updateCharacteristic(C.Hue, COLORS[st.color].hue); bulb.updateCharacteristic(C.Saturation, COLORS[st.color].sat)
    })
    accessories.push(acc)
  })

  {
    const acc = new Accessory('Thermostat', uuid.generate('homesim.panel.thermostat'))
    info(acc, 'thermostat', 'panel.thermostat'); acc.category = Categories.THERMOSTAT
    const t = acc.addService(Service.Thermostat, 'Thermostat')
    const heating = () => st.heat && st.temp > st.now + .05 ? C.CurrentHeatingCoolingState.HEAT : C.CurrentHeatingCoolingState.OFF
    const mode = () => st.heat ? C.TargetHeatingCoolingState.HEAT : C.TargetHeatingCoolingState.OFF
    t.getCharacteristic(C.CurrentTemperature).setProps({minValue: -50, maxValue: 60}).onGet(() => st.now)
    t.getCharacteristic(C.TargetTemperature).updateValue(st.temp).setProps({minValue: 15, maxValue: 28, minStep: .5}).onGet(() => st.temp)
      .onSet(v => { st.temp = Math.round(v * 2) / 2; push(`thermostat ${st.temp}°`) })
    t.getCharacteristic(C.CurrentHeatingCoolingState).onGet(heating)
    t.getCharacteristic(C.TargetHeatingCoolingState).updateValue(mode()).setProps({validValues: [C.TargetHeatingCoolingState.OFF, C.TargetHeatingCoolingState.HEAT]}).onGet(mode)
      .onSet(v => { st.heat = v === C.TargetHeatingCoolingState.HEAT; push(`heating ${st.heat ? 'on' : 'off'}`, {heat: st.heat}) })
    t.getCharacteristic(C.TemperatureDisplayUnits).onGet(() => C.TemperatureDisplayUnits.CELSIUS)
    refresh.push(() => {
      t.updateCharacteristic(C.CurrentTemperature, st.now); t.updateCharacteristic(C.TargetTemperature, st.temp)
      t.updateCharacteristic(C.CurrentHeatingCoolingState, heating()); t.updateCharacteristic(C.TargetHeatingCoolingState, mode())
    })
    accessories.push(acc)
  }

  {
    const acc = new Accessory('Oven', uuid.generate('homesim.panel.oven'))
    info(acc, 'oven', 'panel.oven'); acc.category = Categories.OTHER
    const o = () => st.oven
    // Off/Heat and the temperature, as a thermostat that goes up to 250°.
    const t = acc.addService(Service.Thermostat, 'Oven'); named(t, 'Oven'); t.setPrimaryService(true)
    const mode = () => o().on ? C.TargetHeatingCoolingState.HEAT : C.TargetHeatingCoolingState.OFF
    const heating = () => o().on && o().now < o().set - 1 ? C.CurrentHeatingCoolingState.HEAT : C.CurrentHeatingCoolingState.OFF
    t.getCharacteristic(C.CurrentTemperature).setProps({minValue: 0, maxValue: 300}).onGet(() => o().now)
    t.getCharacteristic(C.TargetTemperature).setProps({minValue: 10, maxValue: 250}).updateValue(o().set).setProps({minValue: 50, minStep: 5}).onGet(() => o().set)
      .onSet(v => { o().set = Math.round(v / 5) * 5; push(`oven set to ${o().set}°`, {oven: {set: o().set}}) })
    t.getCharacteristic(C.TargetHeatingCoolingState).updateValue(mode()).setProps({validValues: [C.TargetHeatingCoolingState.OFF, C.TargetHeatingCoolingState.HEAT]}).onGet(mode)
      .onSet(v => { o().on = v === C.TargetHeatingCoolingState.HEAT; if (!o().on) o().left = 0; push(`oven ${o().on ? 'on' : 'off'}`, {oven: {on: o().on}}) })
    t.getCharacteristic(C.CurrentHeatingCoolingState).onGet(heating)
    t.getCharacteristic(C.TemperatureDisplayUnits).onGet(() => C.TemperatureDisplayUnits.CELSIUS)
    // The timer, as a valve: Home sets its duration and turns it on; it runs out in the lens.
    const timer = acc.addService(Service.Valve, 'Oven timer', 'timer'); named(timer, 'Oven timer')
    let duration = 20 * 60
    const running = () => o().left > 0 ? C.Active.ACTIVE : C.Active.INACTIVE
    timer.getCharacteristic(C.ValveType).updateValue(C.ValveType.GENERIC_VALVE)
    timer.getCharacteristic(C.SetDuration).setProps({maxValue: 3 * 3600}).updateValue(duration).onGet(() => duration).onSet(v => { duration = v })
    timer.getCharacteristic(C.RemainingDuration).setProps({maxValue: 3 * 3600}).onGet(() => o().left)
    timer.getCharacteristic(C.Active).onGet(running).onSet(v => {
      const minutes = v ? Math.max(1, Math.round(duration / 60)) : 0
      if (minutes) o().on = true; o().left = minutes * 60
      push(minutes ? `oven timer ${minutes} min` : 'oven timer off', {ovenTimer: minutes})
    })
    timer.getCharacteristic(C.InUse).onGet(() => o().left > 0 ? C.InUse.IN_USE : C.InUse.NOT_IN_USE)
    // Open while the lens shows the oven alert (hot, or the timer ran out).
    const alert = acc.addService(Service.ContactSensor, 'Oven alert', 'alert'); named(alert, 'Oven alert')
    const alerting = () => o().alert ? C.ContactSensorState.CONTACT_NOT_DETECTED : C.ContactSensorState.CONTACT_DETECTED
    alert.getCharacteristic(C.ContactSensorState).onGet(alerting)
    refresh.push(() => {
      t.updateCharacteristic(C.CurrentTemperature, o().now); t.updateCharacteristic(C.TargetTemperature, o().set)
      t.updateCharacteristic(C.TargetHeatingCoolingState, mode()); t.updateCharacteristic(C.CurrentHeatingCoolingState, heating())
      timer.updateCharacteristic(C.Active, running()); timer.updateCharacteristic(C.InUse, o().left > 0 ? C.InUse.IN_USE : C.InUse.NOT_IN_USE)
      timer.updateCharacteristic(C.RemainingDuration, Math.min(3 * 3600, o().left))
      alert.updateCharacteristic(C.ContactSensorState, alerting())
    })
    accessories.push(acc)
  }

  {
    // The fridge (the white cube by the oven): its temperature as a cooling thermostat, Quick cool, its door
    // (opened and closed by hand from here: the door sensor), and an alert sensor for left open or too warm.
    const acc = new Accessory('Fridge', uuid.generate('homesim.panel.fridge'))
    info(acc, 'fridge', 'panel.fridge'); acc.category = Categories.OTHER
    const f = () => st.fridge
    const t = acc.addService(Service.Thermostat, 'Fridge'); named(t, 'Fridge'); t.setPrimaryService(true)
    t.getCharacteristic(C.CurrentTemperature).setProps({minValue: -10, maxValue: 40}).onGet(() => f().now)
    t.getCharacteristic(C.TargetTemperature).setProps({minValue: 1, maxValue: 38}).updateValue(f().set).setProps({maxValue: 8, minStep: 1}).onGet(() => f().set)
      .onSet(v => { f().set = Math.max(1, Math.min(8, Math.round(v))); push(`fridge set to ${f().set}°`, {fridge: {set: f().set}}) })
    t.getCharacteristic(C.TargetHeatingCoolingState).updateValue(C.TargetHeatingCoolingState.COOL).setProps({validValues: [C.TargetHeatingCoolingState.COOL]})
      .onGet(() => C.TargetHeatingCoolingState.COOL).onSet(() => {})
    const cooling = () => f().now > f().set + .3 || f().quick ? C.CurrentHeatingCoolingState.COOL : C.CurrentHeatingCoolingState.OFF
    t.getCharacteristic(C.CurrentHeatingCoolingState).onGet(cooling)
    t.getCharacteristic(C.TemperatureDisplayUnits).onGet(() => C.TemperatureDisplayUnits.CELSIUS)
    const quick = acc.addService(Service.Switch, 'Quick cool', 'quick'); named(quick, 'Quick cool')
    quick.getCharacteristic(C.On).onGet(() => f().quick).onSet(v => { f().quick = !!v; push(`fridge quick cool ${v ? 'on' : 'off'}`, {fridge: {quick: f().quick}}) })
    const door = acc.addService(Service.Switch, 'Fridge door', 'door'); named(door, 'Fridge door')
    door.getCharacteristic(C.On).onGet(() => f().door).onSet(v => { f().door = !!v; push(`fridge door ${v ? 'opened' : 'closed'}`, {fridge: {door: f().door}}) })
    const alert = acc.addService(Service.ContactSensor, 'Fridge alert', 'alert'); named(alert, 'Fridge alert')
    const alerting = () => f().alert ? C.ContactSensorState.CONTACT_NOT_DETECTED : C.ContactSensorState.CONTACT_DETECTED
    alert.getCharacteristic(C.ContactSensorState).onGet(alerting)
    refresh.push(() => {
      t.updateCharacteristic(C.CurrentTemperature, f().now); t.updateCharacteristic(C.TargetTemperature, f().set)
      t.updateCharacteristic(C.CurrentHeatingCoolingState, cooling())
      quick.updateCharacteristic(C.On, f().quick); door.updateCharacteristic(C.On, f().door)
      alert.updateCharacteristic(C.ContactSensorState, alerting())
    })
    accessories.push(acc)
  }

  {
    const acc = new Accessory('Humidity', uuid.generate('homesim.panel.humidity'))
    info(acc, 'humidifier', 'panel.humidity'); acc.category = Categories.AIR_HUMIDIFIER
    const h = acc.addService(Service.HumidifierDehumidifier, 'Humidity')
    const busy = () => st.nowHum < st.hum - .5 ? C.CurrentHumidifierDehumidifierState.HUMIDIFYING : C.CurrentHumidifierDehumidifierState.IDLE
    h.getCharacteristic(C.Active).onGet(() => C.Active.ACTIVE).onSet(() => {})
    h.getCharacteristic(C.CurrentRelativeHumidity).onGet(() => st.nowHum)
    h.getCharacteristic(C.CurrentHumidifierDehumidifierState).onGet(busy)
    h.getCharacteristic(C.TargetHumidifierDehumidifierState).updateValue(C.TargetHumidifierDehumidifierState.HUMIDIFIER).setProps({validValues: [C.TargetHumidifierDehumidifierState.HUMIDIFIER]})
      .onGet(() => C.TargetHumidifierDehumidifierState.HUMIDIFIER).onSet(() => {})
    h.getCharacteristic(C.RelativeHumidityHumidifierThreshold).updateValue(st.hum).setProps({minValue: 30, maxValue: 60, minStep: 1}).onGet(() => st.hum)
      .onSet(v => { st.hum = Math.round(v); push(`humidity set to ${st.hum}%`) })
    refresh.push(() => {
      h.updateCharacteristic(C.CurrentRelativeHumidity, st.nowHum); h.updateCharacteristic(C.RelativeHumidityHumidifierThreshold, st.hum)
      h.updateCharacteristic(C.CurrentHumidifierDehumidifierState, busy())
    })
    accessories.push(acc)
  }

  /** The lens's panel changed (or reported its readings): show it in Home. */
  const changed = j => {
    if (!j || !Array.isArray(j.lights)) return
    j.lights.slice(0, LIGHTS.length).forEach((l, i) => { st.lights[i] = {on: !!l.on, b: typeof l.b === 'number' ? l.b : st.lights[i].b} })
    for (const k of ['color', 'temp', 'hum', 'now', 'nowHum']) if (typeof j[k] === 'number' && isFinite(j[k])) st[k] = Math.round(j[k] * 10) / 10
    if (typeof j.heat === 'boolean') st.heat = j.heat
    const o = j.oven
    if (o && typeof o === 'object') {
      if (typeof o.on === 'boolean') st.oven.on = o.on
      for (const k of ['set', 'now', 'left']) if (typeof o[k] === 'number' && isFinite(o[k])) st.oven[k] = Math.max(0, Math.round(o[k]))
      st.oven.alert = typeof o.alert === 'string' ? o.alert.slice(0, 12) : ''
    }
    const fr = j.fridge
    if (fr && typeof fr === 'object') {
      if (typeof fr.set === 'number' && isFinite(fr.set)) st.fridge.set = Math.max(1, Math.min(8, Math.round(fr.set)))
      if (typeof fr.now === 'number' && isFinite(fr.now)) st.fridge.now = Math.round(fr.now * 10) / 10
      if (typeof fr.open === 'number' && isFinite(fr.open)) st.fridge.open = fr.open
      for (const k of ['door', 'quick']) if (typeof fr[k] === 'boolean') st.fridge[k] = fr[k]
      st.fridge.alert = typeof fr.alert === 'string' ? fr.alert.slice(0, 12) : ''
    }
    for (const r of refresh) r()
  }
  return {accessories, changed}
}

function info(acc, model, id) {
  acc.getService(Service.AccessoryInformation)
    .setCharacteristic(Characteristic.Manufacturer, 'Home Sound Alerts')
    .setCharacteristic(Characteristic.Model, 'Simulated ' + model)
    .setCharacteristic(Characteristic.SerialNumber, uuid.generate('homesim.serial.' + id).slice(0, 12))
    .setCharacteristic(Characteristic.FirmwareRevision, '1.0.0')
}

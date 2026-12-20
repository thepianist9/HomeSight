// The home's agent: control in plain language ("dim the kitchen to 30%", "preheat the oven to 200"), and
// routines ("every day at 7 turn the hallway light on", "when the doorbell rings turn the hall light on").
//
// Direct requests act at once; the lens leaves a quiet note at each device it changed, with Undo.
// Routines are only proposed: they run on their own later, so the user says yes first (in the lens, at the
// device, or on the Home page). Saved routines live in HomeSim/routines.json.
//
// Who reads the request, first that is available: Claude (ANTHROPIC_API_KEY set; paid), a model on this Mac
// through Ollama (free; HOME_LLM picks it, default gemma4, "off" skips it), else a small phrase parser.
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const ROUTINES_FILE = path.join(here, 'routines.json')
const MODEL = 'claude-opus-5-5'
const OLLAMA = process.env.OLLAMA_URL || 'http://127.0.0.1:11434'
const LOCAL_MODEL = process.env.HOME_LLM || 'gemma4'

export const LIGHTS = ['Living room', 'Kitchen', 'Hallway', 'Study']
/** Light targets by index; also the room ids in home.json "rooms". */
const ROOMS = ['living', 'kitchen', 'hallway', 'bedroom']
const ROOM_INDEX = {living: 0, kitchen: 1, hallway: 2, bedroom: 3}
/** The room the user is standing in (the lens tracks it), or null. */
let whereNow = null
export const COLORS = ['Warm', 'White', 'Cool', 'Sunset', 'Christmas']
const TRIGGERS = {doorbell: 'When the doorbell rings', ovenDone: 'When the oven timer ends', ovenHot: 'When the oven is hot', cold: 'When it gets cold outside', fridgeOpen: 'When the fridge door is left open'}

// ---- Tools (the same ones for Claude and for the parser) ------------------------------------------

const lightTarget = {type: 'string', enum: ['living', 'kitchen', 'hallway', 'bedroom', 'all'], description: 'Which light: a room, or all of them. With no room named, the room the user is in.'}
const actionSchema = {
  type: 'object',
  description: 'One change: exactly one of lights, heating, oven, fridge.',
  properties: {
    lights: {type: 'object', properties: {target: lightTarget, on: {type: 'boolean'}, brightness: {type: 'integer', minimum: 10, maximum: 100}, color: {type: 'string', enum: COLORS}}, required: ['target']},
    heating: {type: 'object', properties: {on: {type: 'boolean'}, target: {type: 'number', minimum: 15, maximum: 28}}},
    oven: {type: 'object', properties: {on: {type: 'boolean'}, target: {type: 'integer', minimum: 50, maximum: 250}, timer_minutes: {type: 'integer', minimum: 0, maximum: 240}}},
    fridge: {type: 'object', properties: {target: {type: 'integer', minimum: 1, maximum: 8, description: 'What the fridge keeps the inside at, °C (4 is normal).'}, quick_cool: {type: 'boolean', description: 'Chill it down fast for a while (new shopping, drinks).'}}},
  },
}
export const TOOLS = [
  {name: 'set_lights', description: 'Turn lights on or off, set brightness (percent) or colour. Colour applies to every light.', input_schema: actionSchema.properties.lights},
  {name: 'set_heating', description: 'Turn the heating on or off, or set the temperature it heats the room to (°C).', input_schema: actionSchema.properties.heating},
  {name: 'set_fridge', description: 'Set the fridge\'s temperature (°C, 1 to 8) or turn Quick cool on or off. The door is opened and closed by hand only.', input_schema: actionSchema.properties.fridge},
  {name: 'set_oven', description: 'Turn the oven on or off, set its temperature (°C), or start its timer (minutes; it switches the oven off when it ends).', input_schema: actionSchema.properties.oven},
  {
    name: 'propose_routine',
    description: 'Propose a routine that runs on its own later. The user must confirm it before it is saved, so only call this when they ask for something to happen at a time or when something happens; never for a change they want now.',
    input_schema: {
      type: 'object',
      properties: {
        name: {type: 'string', description: 'Short name, e.g. "Morning" or "Doorbell light".'},
        trigger: {type: 'object', properties: {time: {type: 'string', description: 'HH:MM, 24-hour, every day.'}, event: {type: 'string', enum: Object.keys(TRIGGERS)}}},
        actions: {type: 'array', items: actionSchema, minItems: 1},
      },
      required: ['name', 'trigger', 'actions'],
    },
  },
  {name: 'list_routines', description: 'List the saved routines.', input_schema: {type: 'object', properties: {}}},
  {name: 'delete_routine', description: 'Delete a saved routine by its name.', input_schema: {type: 'object', properties: {name: {type: 'string'}}, required: ['name']}},
]

// ---- The agent ----------------------------------------------------------------------------------

export function createAgent({getHome, apply, toLenses, toPages, log = () => {}}) {
  let routines = []
  try { routines = JSON.parse(fs.readFileSync(ROUTINES_FILE, 'utf8')) } catch {}
  const proposals = new Map()
  const undos = new Map()
  /** What the latest request changed, so "undo that" puts all of it back. */
  let asking = null, lastAsked = []
  let seq = 0
  let lastOvenAlert = ''
  let lastFridgeAlert = ''
  let cold = false
  let claude = null
  let claudeTried = false
  /** The device whose card is open in the lens, if any. */
  let focus = null, focusBy = null

  const say = (text, to = 'all') => {
    log('[Agent] ' + text)
    if (to !== 'pages') toLenses({type: 'agentSay', text})
    if (to !== 'lens') toPages({type: 'agentSay', text})
  }
  const saveRoutines = () => fs.writeFileSync(ROUTINES_FILE, JSON.stringify(routines, null, 1))
  const tellRoutines = () => toPages({type: 'routines', routines: routines.map(r => ({name: r.name, when: whenText(r.trigger), what: r.actions.map(describe).join('; ')}))})

  // ---- Turning actions into a change of the lens's home ----

  /** A patch for HomeState.fromJson, the devices it touches, and the patch that puts them back. */
  function patchFor(actions) {
    const h = getHome() || {}
    const lights = (h.lights || [{on: true, b: .7}, {on: true, b: .8}, {on: false, b: .5}]).map(l => ({...l}))
    const before = {lights: lights.map(l => ({...l})), color: h.color ?? 0, heat: h.heat ?? true, temp: h.temp ?? 21, oven: {on: h.oven?.on ?? false, set: h.oven?.set ?? 180}, fridge: {set: h.fridge?.set ?? 4, quick: h.fridge?.quick ?? false}}
    const patch = {}
    const undo = {}
    const devices = new Set()
    let timer = null
    for (const a of actions) {
      if (a.lights) {
        const L = a.lights
        const which = L.target === 'all' ? LIGHTS.map((_, i) => i) : [ROOM_INDEX[L.target]].filter(i => i !== undefined)
        for (const i of which) {
          if (typeof L.on === 'boolean') lights[i].on = L.on
          if (typeof L.brightness === 'number') { lights[i].b = Math.max(.1, Math.min(1, L.brightness / 100)); if (L.on === undefined) lights[i].on = true }
          if (L.color && L.on === undefined) lights[i].on = true
          patch.lights = patch.lights || [null, null, null]; patch.lights[i] = lights[i]
          undo.lights = undo.lights || [null, null, null]; undo.lights[i] = before.lights[i]
          devices.add('light:' + i)
        }
        if (L.color && COLORS.includes(L.color)) { patch.color = COLORS.indexOf(L.color); undo.color = before.color; which.forEach(i => devices.add('light:' + i)) }
      }
      if (a.heating) {
        if (typeof a.heating.on === 'boolean') patch.heat = a.heating.on
        if (typeof a.heating.target === 'number') { patch.temp = Math.round(a.heating.target * 2) / 2; if (a.heating.on === undefined) patch.heat = true }
        undo.heat = before.heat; undo.temp = before.temp
        devices.add('heater')
      }
      if (a.oven) {
        patch.oven = patch.oven || {}
        if (typeof a.oven.on === 'boolean') patch.oven.on = a.oven.on
        if (typeof a.oven.target === 'number') { patch.oven.set = a.oven.target; if (a.oven.on === undefined) patch.oven.on = true }
        if (typeof a.oven.timer_minutes === 'number') timer = a.oven.timer_minutes
        undo.oven = before.oven
        devices.add('oven')
      }
      if (a.fridge) {
        patch.fridge = patch.fridge || {}
        if (typeof a.fridge.target === 'number') patch.fridge.set = Math.max(1, Math.min(8, Math.round(a.fridge.target)))
        if (typeof a.fridge.quick_cool === 'boolean') patch.fridge.quick = a.fridge.quick_cool
        undo.fridge = before.fridge
        devices.add('fridge')
      }
    }
    return {patch, undo, devices: [...devices], timer}
  }

  /** Everything off, a step at a time: devices, then each room's light, the room you are in last. */
  function allOff() {
    const h = getHome() || {}
    const lights = (h.lights || []).map(l => ({...l}))
    const before = {lights: lights.map(l => ({...l})), heat: h.heat, oven: h.oven, stove: h.stove, music: h.music, ac: h.ac, pc: h.pc}
    // Room after room: the kitchen, the living room, the hallway, then the study.
    const off = new Set()
    const lightsOff = (i) => { off.add(i); return lights.map((l, k) => (off.has(k) ? {...l, on: false} : l)) }
    const steps = [
      {stove: {...(h.stove || {}), on: false}, oven: {...(h.oven || {}), on: false}, lights: lightsOff(1)},
      {music: {...(h.music || {}), on: false}, ac: {...(h.ac || {}), on: false}, heat: false, lights: lightsOff(0)},
      {lights: lightsOff(2)},
      {pc: {...(h.pc || {}), on: false}, lights: lightsOff(3)},
    ]
    steps.forEach((p, k) => setTimeout(() => apply(p), 400 + k * 1300))
    const id = 'u' + (++seq)
    undos.set(id, before)
    const devices = ['music', 'stove', 'oven', 'ac', 'heater', 'computer', ...lights.map((_, i) => 'light:' + i)]
    if (asking) asking.push({id, detail: 'Everything off'})
    toLenses({type: 'agentNote', devices: ['light:0'], by: 'You asked', detail: 'Everything off', undo: id})
    log(`[Agent] You asked: everything off (${devices.length} devices)`)
    say('Done: everything off. Good night.')
  }

  /** Applies the actions now and leaves a note at each device in the lens. */
  function act(actions, by) {
    const {patch, undo, devices, timer} = patchFor(actions)
    if (!devices.length) return ''
    apply(patch)
    // The timer goes on its own: fromJson stops at a timer.
    if (timer !== null) setTimeout(() => apply({ovenTimer: timer}), 150)
    const id = 'u' + (++seq)
    undos.set(id, undo)
    const detail = actions.map(describe).join('; ')
    if (asking) asking.push({id, detail})
    toLenses({type: 'agentNote', devices, by, detail, undo: id})
    toPages({type: 'agentNote', devices, by, detail, undo: id})
    log(`[Agent] ${by}: ${detail}`)
    return detail
  }

  function propose(r) {
    const id = 'p' + (++seq)
    const trigger = r.trigger?.time ? {time: normTime(r.trigger.time)} : {event: r.trigger?.event}
    if (!trigger.time && !TRIGGERS[trigger.event]) return 'That routine needs a time or one of: ' + Object.keys(TRIGGERS).join(', ')
    const p = {name: String(r.name || 'Routine').slice(0, 30), trigger, actions: r.actions || []}
    proposals.set(id, p)
    const {devices} = patchFor(p.actions)
    const m = {type: 'proposal', id, device: devices[0] || 'light:0', title: p.name, detail: `${whenText(trigger)}: ${p.actions.map(describe).join('; ')}`}
    toLenses(m)
    toPages(m)
    log('[Agent] proposed ' + m.title + ' — ' + m.detail)
    return `proposed "${p.name}" (${m.detail}); waiting for the user to save it`
  }

  function runTool(name, input, by) {
    if (name === 'set_lights') return act([{lights: input}], by) || 'no light matched'
    if (name === 'set_heating') return act([{heating: input}], by)
    if (name === 'set_oven') return act([{oven: input}], by)
    if (name === 'set_fridge') return act([{fridge: input}], by)
    if (name === 'propose_routine') return propose(input)
    if (name === 'list_routines') return routines.length ? routines.map(r => `${r.name}: ${whenText(r.trigger)}: ${r.actions.map(describe).join('; ')}`).join('\n') : 'No routines yet.'
    if (name === 'delete_routine') {
      const n = routines.length
      routines = routines.filter(r => r.name.toLowerCase() !== String(input.name).toLowerCase())
      saveRoutines(); tellRoutines()
      return n === routines.length ? 'No routine by that name.' : 'Deleted.'
    }
    return 'Unknown tool'
  }

  // ---- Understanding a request ----

  function systemPrompt(focus) {
    const h = getHome() || {}
    return [
      'You control a home from the user\'s smart glasses and phone. Keep replies to one short sentence: they are shown in the glasses.',
      'Almost everything is a change they want now, including getting ready for something they are about to do ("I\'m about to bake a pizza" means preheat the oven now, around 220°C): call set_lights, set_heating, set_oven or set_fridge ("just did the shopping" means Quick cool).',
      'Only call propose_routine when they say it should repeat or wait for something: "every…", "each morning", "at 7", "when/whenever the doorbell rings…". It asks them to confirm.',
      'If the request is unclear, ask one short question instead of guessing.',
      `Lights: ${LIGHTS.map((n, i) => `${n} ${h.lights?.[i]?.on ? Math.round((h.lights[i].b ?? 1) * 100) + '%' : 'off'}`).join(', ')}; colour ${COLORS[h.color ?? 0]}.`,
      `Heating: ${h.heat ? 'on' : 'off'}, set to ${h.temp}°C, room ${h.now}°C. Oven: ${h.oven?.on ? `on, set to ${h.oven.set}°C, now ${h.oven.now}°C` : 'off'}${h.oven?.left ? `, timer ${Math.ceil(h.oven.left / 60)} min left` : ''}.`,
      `Fridge: set to ${h.fridge?.set ?? 4}°C, inside ${h.fridge?.now ?? 4}°C, door ${h.fridge?.door ? `open for ${h.fridge.open}s` : 'closed'}${h.fridge?.quick ? ', Quick cool on' : ''}.`,
      `Time now: ${new Date().toTimeString().slice(0, 5)}.`,
      whereNow ? `They are in the ${LIGHTS[ROOM_INDEX[whereNow]].toLowerCase()}, so "the lights" with no room named means the ${whereNow} light.` : '',
      focus ? `They are looking at the ${focusName(focus)}${focus === 'camera' ? ' (the doorbell camera)' : ''}, so "it", "this", "you", "brighter" or "warmer" mean that device.` : '',
    ].filter(Boolean).join('\n')
  }

  // A model on this Mac (Ollama): free and private. Skipped for a minute after it fails.
  const localTools = TOOLS.map(t => ({type: 'function', function: {name: t.name, description: t.description, parameters: t.input_schema}}))
  let localDownUntil = 0
  const ollama = body => fetch(OLLAMA + '/api/chat', {method: 'POST', signal: AbortSignal.timeout(60000), body: JSON.stringify({model: LOCAL_MODEL, stream: false, think: false, keep_alive: '30m', ...body})}).then(r => r.json())
  if (LOCAL_MODEL !== 'off') ollama({messages: []}).then(r => log(r.error ? `[Agent] local model ${LOCAL_MODEL}: ${r.error}` : `[Agent] local model ${LOCAL_MODEL} ready`), () => log('[Agent] Ollama is not running; using the phrase parser'))

  async function viaLocal(text, focus) {
    if (LOCAL_MODEL === 'off' || Date.now() < localDownUntil) return null
    // One call: the model picks the tools; the reply says what was actually done.
    const messages = [{role: 'system', content: systemPrompt(focus)}, {role: 'user', content: text}]
    let r
    try { r = await ollama({tools: localTools, messages, options: {temperature: 0.2}}) } catch (e) { r = {error: e?.message || String(e)} }
    if (r.error) { localDownUntil = Date.now() + 60000; log(`[Agent] local model failed (${r.error}); using the phrase parser`); return null }
    const calls = r.message?.tool_calls || []
    if (!calls.length) return (r.message?.content || '').trim() || null
    const done = [], said = []
    for (const c of calls) {
      const name = c.function.name, args = c.function.arguments || {}
      let out
      try { out = String(runTool(name, args, 'You asked')) } catch (e) { out = 'That did not work: ' + (e?.message || e) }
      log(`[Agent] ${LOCAL_MODEL}: ${name} ${JSON.stringify(args)} → ${out}`)
      if (name === 'propose_routine') said.push(`New routine "${args.name}": save it in the lens or here.`)
      else if (name.startsWith('set_')) done.push(out)
      else said.push(out)
    }
    return [done.length ? 'Done: ' + done.join(', ') : '', ...said].filter(Boolean).join(' ')
  }

  async function viaClaude(text, focus) {
    if (!process.env.ANTHROPIC_API_KEY) return null
    if (!claudeTried) {
      claudeTried = true
      try {
        const {default: Anthropic} = await import('@anthropic-ai/sdk')
        claude = new Anthropic()
      } catch (e) { log('[Agent] Claude SDK not installed (npm install @anthropic-ai/sdk in HomeSim); using the phrase parser') }
    }
    if (!claude) return null
    const system = systemPrompt(focus)
    const messages = [{role: 'user', content: text}]
    for (let turn = 0; turn < 4; turn++) {
      const r = await claude.messages.create({model: MODEL, max_tokens: 1024, system, tools: TOOLS, messages})
      const uses = r.content.filter(b => b.type === 'tool_use')
      if (r.stop_reason !== 'tool_use' || !uses.length) return r.content.filter(b => b.type === 'text').map(b => b.text).join(' ').trim() || 'Done.'
      messages.push({role: 'assistant', content: r.content})
      messages.push({role: 'user', content: uses.map(u => ({type: 'tool_result', tool_use_id: u.id, content: String(runTool(u.name, u.input, 'You asked'))}))})
    }
    return 'Done.'
  }

  async function ask(text, focus) {
    text = String(text || '').trim().slice(0, 300)
    if (!text) return
    // A light request that names no room means the room the user is standing in (the lens tracks it).
    const lc = text.toLowerCase()
    if (whereNow && !(focus || '').startsWith('light') && /\b(lights?|lamps?|brighter|dimmer|dim)\b/.test(lc) && !/\b(living|lounge|kitchen|hall|hallway|bed ?room|all|every|whole|house|everywhere)\b/.test(lc))
      text += ` (in the ${LIGHTS[ROOM_INDEX[whereNow]].toLowerCase()})`
    // Looking at a device (or its card open) and naming none: the request is about that device ("turn it on").
    else if (focus && !/\b(lights?|lamps?|oven|heating|heater|thermostat|radiator|fridge|freezer|door ?bell|camera|living|kitchen|hall|hallway|bed ?room|all|every|whole|house|everywhere)\b/.test(lc) && !/^(please\s+)?(undo|revert|put |go back|never ?mind|cancel)/.test(lc))
      text += ` (the ${focusName(focus) === 'Heating' ? 'heating' : focus.startsWith('light') ? focusName(focus).toLowerCase() + ' light' : focusName(focus).toLowerCase()})`
    if (/^(please\s+)?(undo( that| it)?|revert( that| it)?|put (it|that|them|everything) back|go back|never ?mind|cancel that)\b/i.test(text)) {
      const back = lastAsked.filter(x => undos.has(x.id))
      lastAsked = []
      if (!back.length) { say('There is nothing to undo.'); return }
      for (const x of back.reverse()) { apply(undos.get(x.id)); undos.delete(x.id) }
      log('[Agent] undone ' + back.map(x => x.id).join(', '))
      say('Undone: ' + back.map(x => x.detail).reverse().join(', '))
      return
    }
    // Each request keeps its own list (two can overlap while the local model thinks).
    const mine = asking = []
    try { await understand(text, focus) } finally { if (mine.length) lastAsked = mine; if (asking === mine) asking = null }
  }

  async function understand(text, focus) {
    // The study's light is the desk lamp; the tools still call that light "bedroom".
    text = text.replace(/\b(my |the )?(desk lamp|desk light|workspace light|work light|study light|study lamp)\b/gi, 'the bedroom light')
    log(`[Agent] heard "${text}"${focus ? ' at ' + focus : ''}`)
    // "Turn off everything": one scene, done in steps so you watch the home go to sleep room by room.
    if (/\b(turn|switch|shut)\b.*\b(everything|all)\b.*\boff\b|\b(everything|all)\b.*\boff\b|\boff\b.*\beverything\b/i.test(text) && !/\blights?\b/i.test(text)) { allOff(); return }
    try {
      const reply = await viaClaude(text, focus)
      if (reply !== null) { say(reply); return }
    } catch (e) { log('[Agent] Claude failed: ' + (e?.message || e)) }
    const local = await viaLocal(text, focus)
    if (local !== null) { say(local); return }
    const p = parse(text, focus, getHome() || {})
    if (!p) { say(`Sorry, I didn't catch that. Try "dim the kitchen to 30%" or "every day at 7 turn the hallway light on".`); return }
    if (p.routine) { propose(p.routine); say(`New routine "${p.routine.name}": save it in the lens or here.`) }
    else if (p.list) say(runTool('list_routines', {}))
    else say('Done: ' + act(p.actions, 'You asked'))
  }

  // ---- Routines running ----

  function runRoutine(r, why) {
    act(r.actions, 'Routine · ' + r.name)
    log(`[Agent] routine ${r.name} ran (${why})`)
  }
  setInterval(() => {
    const now = new Date()
    const hm = now.toTimeString().slice(0, 5)
    const day = now.toDateString()
    for (const r of routines) if (r.trigger.time === hm && r.lastDay !== day) { r.lastDay = day; saveRoutines(); runRoutine(r, hm) }
  }, 10000)
  const onEvent = ev => { for (const r of routines) if (r.trigger.event === ev) runRoutine(r, ev) }

  return {
    handle(m) {
      if (m.type === 'ask') ask(m.text, m.focus || focus)
      else if (m.type === 'where') { whereNow = typeof m.room === 'string' && m.room in ROOM_INDEX ? m.room : null; toPages({type: 'where', room: whereNow, name: whereNow ? LIGHTS[ROOM_INDEX[whereNow]] : null}) }
      else if (m.type === 'focus') { focus = typeof m.device === 'string' ? m.device : null; focusBy = focus && m.by === 'look' ? 'look' : focus ? 'card' : null; toPages({type: 'focus', device: focus, name: focus ? focusName(focus) : null, by: focusBy}) }
      else if (m.type === 'listening') toLenses({type: 'listening', on: !!m.on})
      else if (m.type === 'automate') {
        // "Automate" on a device's card: the routine is what it is set to now, every day at this time.
        const h = getHome() || {}
        const key = String(m.device || '')
        const t = new Date(Date.now() + 60000)
        const time = `${String(t.getHours()).padStart(2, '0')}:${String(Math.ceil(t.getMinutes() / 15) * 15 % 60).padStart(2, '0')}`
        let action = null
        if (key.startsWith('light:')) { const i = +key.slice(6); const l = h.lights?.[i] || {on: true, b: 1}; action = {lights: {target: ROOMS[i], on: !!l.on, ...(l.on ? {brightness: Math.round(l.b * 100), color: COLORS[h.color ?? 0]} : {})}} }
        else if (key === 'heater') action = {heating: h.heat ? {on: true, target: h.temp} : {on: false}}
        else if (key === 'oven') action = {oven: h.oven?.on ? {on: true, target: h.oven.set} : {on: false}}
        else if (key === 'fridge') action = {fridge: {target: h.fridge?.set ?? 4, quick_cool: !!h.fridge?.quick}}
        if (action) propose({name: `${focusName(key)} at ${time}`, trigger: {time}, actions: [action]})
      } else if (m.type === 'proposalAnswer') {
        const p = proposals.get(m.id)
        proposals.delete(m.id)
        toLenses({type: 'proposalDone', id: m.id}); toPages({type: 'proposalDone', id: m.id})
        if (!p) return
        if (m.ok) { routines = routines.filter(r => r.name !== p.name).concat(p); saveRoutines(); tellRoutines(); say(`Saved "${p.name}". It runs ${whenText(p.trigger).toLowerCase()}.`) }
        else say('Not saved.')
      } else if (m.type === 'undo') {
        const u = undos.get(m.id)
        if (u) { undos.delete(m.id); apply(u); log('[Agent] undone ' + m.id) }
      } else if (m.type === 'routineDelete') runTool('delete_routine', {name: m.name})
      else if (m.type === 'routinesList') tellRoutines()
      else if (m.type === 'routineRun') { const r = routines.find(x => x.name === m.name); if (r) runRoutine(r, 'run now') }
    },
    /** The lens's home state, to notice the oven's events. */
    homeChanged(h) {
      const a = h?.oven?.alert || ''
      if (a !== lastOvenAlert) { if (a === 'done') onEvent('ovenDone'); if (a === 'preheated') onEvent('ovenHot') }
      lastOvenAlert = a
      const f = h?.fridge?.alert || ''
      if (f !== lastFridgeAlert && f === 'open') onEvent('fridgeOpen')
      lastFridgeAlert = f
    },
    sensor(s, step) {
      if (s?.id === 'doorbell' && step?.event === 'pressed') onEvent('doorbell')
      if (typeof step?.value === 'number' && s?.alertBelow !== undefined && s.alertBelow !== null) {
        const now = step.value < s.alertBelow
        if (now && !cold) onEvent('cold')
        cold = now
      }
    },
    tellRoutines,
  }
}

// ---- Words ------------------------------------------------------------------------------------

function focusName(key) {
  if (key === 'heater') return 'Heating'
  if (key === 'oven') return 'Oven'
  if (key === 'fridge') return 'Fridge'
  if (key === 'camera') return 'Doorbell'
  return LIGHTS[+String(key).slice(6)] || 'Light'
}
function whenText(t) {
  return t.time ? `Every day at ${t.time}` : TRIGGERS[t.event] || 'Sometime'
}
function normTime(s) {
  const m = String(s).match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i)
  if (!m) return '07:00'
  let h = +m[1] % 24
  if (m[3]?.toLowerCase() === 'pm' && h < 12) h += 12
  if (m[3]?.toLowerCase() === 'am' && h === 12) h = 0
  return `${String(h).padStart(2, '0')}:${String(+(m[2] || 0) % 60).padStart(2, '0')}`
}
export function describe(a) {
  if (a.lights) {
    const L = a.lights
    const who = L.target === 'all' ? 'All lights' : LIGHTS[ROOM_INDEX[L.target]] || 'Light'
    if (L.on === false) return `${who} off`
    return `${who} ${[L.brightness ? L.brightness + '%' : 'on', L.color ? L.color.toLowerCase() : ''].filter(Boolean).join(', ')}`
  }
  if (a.heating) return a.heating.on === false ? 'Heating off' : `Heating to ${a.heating.target ?? 'its setting'}°`
  if (a.fridge) {
    const bits = [a.fridge.target ? a.fridge.target + '°' : '', a.fridge.quick_cool === true ? 'Quick cool on' : a.fridge.quick_cool === false ? 'Quick cool off' : ''].filter(Boolean)
    return 'Fridge ' + bits.join(', ')
  }
  if (a.oven) {
    if (a.oven.on === false) return 'Oven off'
    const bits = [a.oven.target ? a.oven.target + '°' : a.oven.on ? 'on' : '', a.oven.timer_minutes ? `timer ${a.oven.timer_minutes} min` : ''].filter(Boolean)
    return 'Oven ' + bits.join(', ')
  }
  return ''
}

// ---- The phrase parser (no key needed) ---------------------------------------------------------

/** Returns {actions}, {routine}, {list} or null. `focus`: the device whose card is open in the lens. */
export function parse(text, focus, h) {
  const t = ' ' + text.toLowerCase().replace(/[’']/g, '').replace(/[.!?]/g, ' ') + ' '
  if (/\b(list|show|what are)\b.*\broutines?\b/.test(t)) return {list: true}
  // A routine: "every day at 7", "at 6:30 pm", "every morning", "when the doorbell rings ..."
  let trigger = null
  let rest = t
  const at = t.match(/\b(?:every day |each day |daily |every morning |every evening |every night )?at (\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/)
  if (at && /\b(every|each|daily|routine|always)\b/.test(t)) { trigger = {time: normTime(at[1])}; rest = t.replace(at[0], ' ') }
  else if (/\bevery morning\b/.test(t)) { trigger = {time: '07:00'}; rest = t.replace(/every morning/, ' ') }
  else if (/\bevery (evening|night)\b/.test(t)) { trigger = {time: '19:00'}; rest = t.replace(/every (evening|night)/, ' ') }
  else if (/\b(when|whenever|if)\b[^,]*\b(doorbell|door ?bell|someone rings|rings)\b/.test(t)) { trigger = {event: 'doorbell'}; rest = t.replace(/\b(when|whenever|if)\b[^,]*?\b(rings?|doorbell)\b/, ' ') }
  else if (/\b(when|whenever|if)\b[^,]*\boven\b[^,]*\b(done|finishes|ends|timer)\b/.test(t)) { trigger = {event: 'ovenDone'}; rest = t.replace(/\b(when|whenever|if)\b[^,]*?\b(done|finishes|ends|timer)\b/, ' ') }
  else if (/\b(when|whenever|if)\b[^,]*\bfridge\b[^,]*\b(open|left open)\b/.test(t)) { trigger = {event: 'fridgeOpen'}; rest = t.replace(/\b(when|whenever|if)\b[^,]*?\b(open)\b/, ' ') }
  else if (/\b(when|whenever|if)\b[^,]*\boven\b[^,]*\b(hot|preheated|ready)\b/.test(t)) { trigger = {event: 'ovenHot'}; rest = t.replace(/\b(when|whenever|if)\b[^,]*?\b(hot|preheated|ready)\b/, ' ') }
  else if (/\b(when|whenever|if)\b[^,]*\b(cold|freezing|snow)\b/.test(t)) { trigger = {event: 'cold'}; rest = t.replace(/\b(when|whenever|if)\b[^,]*?\b(cold|freezing|snows?)( outside)?\b/, ' ') }
  const actions = parseActions(rest, focus, h)
  if (!actions.length) return null
  if (trigger) {
    const name = trigger.time ? (+trigger.time.slice(0, 2) < 12 ? 'Morning' : +trigger.time.slice(0, 2) < 18 ? 'Afternoon' : 'Evening') + ' ' + trigger.time : TRIGGERS[trigger.event].replace(/^When /, '').replace(/^the /, '').replace(/^./, c => c.toUpperCase())
    return {routine: {name, trigger, actions}}
  }
  return {actions}
}

function parseActions(t, focus, h) {
  const out = []
  // Scenes by name.
  if (/\bmovie|film|cinema\b/.test(t) && !/\b(\d+\s*%|kitchen|hall)/.test(t))
    return [{lights: {target: 'living', brightness: 25, color: 'Warm'}}, {lights: {target: 'kitchen', on: false}}, {lights: {target: 'hallway', on: false}}, {lights: {target: 'bedroom', on: false}}]
  if (/\b(good ?night|bedtime|going to bed)\b/.test(t)) return [{lights: {target: 'all', on: false}}, {heating: {target: 18}}]
  if (/\b(im home|welcome home|arriving)\b/.test(t)) return [{lights: {target: 'hallway', on: true, brightness: 80}}, {heating: {on: true, target: 21}}]
  const rooms = []
  if (/\b(all|every|whole house|everything|house)\b/.test(t) && /\blights?\b/.test(t)) rooms.push('all')
  else {
    if (/\b(living|lounge|sofa)\b/.test(t)) rooms.push('living')
    if (/\bkitchen\b/.test(t)) rooms.push('kitchen')
    if (/\b(hall|hallway|entrance|corridor)\b/.test(t)) rooms.push('hallway')
    if (/\b(bed ?room|bedside|bed light)\b/.test(t)) rooms.push('bedroom')
  }
  const mentionsFridge = /\b(fridge|refrigerator|freezer|quick cool|groceries|shopping|drinks cold)\b/.test(t)
  const mentionsOven = /\b(oven|bake|preheat|roast)\b/.test(t) && !mentionsFridge
  const mentionsHeat = /\b(heating|heater|thermostat|radiator|warm(er)? (it|the room|up)|colder|cooler|im cold|im hot|degrees?)\b/.test(t) && !mentionsOven && !mentionsFridge
  const mentionsLight = rooms.length || /\b(lights?|lamps?|dim|brighter|dimmer|bright)\b/.test(t)
  const num = (re) => { const m = t.match(re); return m ? +m[1] : undefined }
  const on = /\b(turn|switch|put) (it |them |the \w+ |\w+ )?on\b|\bon\b(?! the)|\bstart\b/.test(t) ? true : undefined
  const off = /\b(off|stop|kill)\b/.test(t)
  const power = off ? false : on
  const focusKind = focus?.startsWith('light') ? 'light' : focus

  // Lights
  if (mentionsLight || (!mentionsOven && !mentionsHeat && focusKind === 'light')) {
    const targets = rooms.length ? rooms : focusKind === 'light' ? [ROOMS[+focus.slice(6)]] : whereNow ? [whereNow] : ['all']
    const color = COLORS.find(c => t.includes(' ' + c.toLowerCase())) || (/\bcosy|cozy|relax|movie\b/.test(t) ? 'Warm' : /\bfocus|work|read\b/.test(t) ? 'White' : undefined)
    let pct = num(/(\d{1,3})\s*(?:%|percent)/)
    for (const target of targets) {
      const i = ROOM_INDEX[target] ?? 0
      const cur = Math.round((h.lights?.[i]?.on ? h.lights[i].b : 0) * 100)
      let b = pct
      if (b === undefined && /\b(brighter|more light|up)\b/.test(t)) b = Math.min(100, cur + 20)
      if (b === undefined && /\b(dimmer|dim it|darker|down|less)\b/.test(t)) b = Math.max(10, cur - 20)
      if (b === undefined && /\bdim\b/.test(t)) b = 30
      if (b === undefined && /\bmovie|cosy|cozy\b/.test(t)) b = 25
      const a = {target}
      if (power !== undefined && !(power === true && b !== undefined)) a.on = power
      if (b !== undefined && power !== false) a.brightness = Math.max(10, Math.min(100, b))
      if (color && power !== false) a.color = color
      if (a.on !== undefined || a.brightness !== undefined || a.color) out.push({lights: a})
    }
  }
  // Heating
  if (mentionsHeat || (!mentionsLight && !mentionsOven && focusKind === 'heater')) {
    const a = {}
    const deg = num(/(\d{2}(?:\.5)?)\s*(?:°|degrees?|c\b)?/)
    if (deg !== undefined && deg >= 15 && deg <= 28) a.target = deg
    else if (/\b(warmer|im cold|warm it|warm up|up)\b/.test(t)) a.target = Math.min(28, (h.temp ?? 21) + 1)
    else if (/\b(colder|cooler|im hot|down)\b/.test(t)) a.target = Math.max(15, (h.temp ?? 21) - 1)
    if (power !== undefined) a.on = power
    if (Object.keys(a).length) out.push({heating: a})
  }
  // Oven
  if (mentionsOven || (!mentionsLight && !mentionsHeat && focusKind === 'oven')) {
    const a = {}
    const deg = num(/(\d{2,3})\s*(?:°|degrees?|c\b)/) ?? num(/\bto (\d{2,3})\b/)
    if (deg !== undefined && deg >= 50 && deg <= 250) a.target = deg
    const mins = num(/(\d{1,3})\s*(?:min|minutes?|mins)\b/)
    if (mins !== undefined && /\b(timer|for|in)\b/.test(t)) a.timer_minutes = mins
    else if (/\bhour\b/.test(t) && /\b(timer|for)\b/.test(t)) a.timer_minutes = 60
    if (/\bpreheat\b/.test(t) && a.target === undefined) a.target = 180
    if (power !== undefined) a.on = power
    if (Object.keys(a).length) out.push({oven: a})
  }
  // Fridge
  if (mentionsFridge || (!mentionsLight && !mentionsOven && !mentionsHeat && focusKind === 'fridge')) {
    const a = {}
    const deg = num(/\b([1-8])\s*(?:°|degrees?|c\b)/) ?? num(/\bto ([1-8])\b/)
    if (deg !== undefined) a.target = deg
    else if (/\b(colder|cooler|down)\b/.test(t)) a.target = Math.max(1, (h.fridge?.set ?? 4) - 1)
    else if (/\b(warmer|up)\b/.test(t)) a.target = Math.min(8, (h.fridge?.set ?? 4) + 1)
    if (/\b(quick cool|groceries|shopping|chill)\b/.test(t)) a.quick_cool = !off
    else if (off && /\bquick\b/.test(t)) a.quick_cool = false
    if (Object.keys(a).length) out.push({fridge: a})
  }
  return out
}

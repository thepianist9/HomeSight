import {CameraCallScreen} from "./CameraCallScreen"
import {GazeDwell} from "./GazeDwell"
import {setSender} from "./Outbox"
import {StoryDirector} from "./StoryDirector"
import {HomePanel} from "./HomePanel"
import {PreviewHand} from "./PreviewHand"
import {PreviewProps} from "./PreviewProps"
import {findMainCamera} from "./Squiggle"
import {markLook, setPreviewRoom, setPreviewWalls} from "./PreviewRoom"
import {POINT_KEYS} from "./DeviceCard"
import {DeviceSpots} from "./DeviceSpots"

/**
 * PREVIEW ONLY. Connects out to the local control server (QuestSim/server.mjs) so the web
 * control page can drive this lens in the Lens Studio preview, and shares the home settings
 * both ways. Does nothing on Specs. Remove this object before publishing: it is the only
 * thing in the lens that uses the internet.
 */
@component
export class PreviewLink extends BaseScriptComponent {
  @input
  internet: InternetModule

  @input
  url: string = "ws://127.0.0.1:8787/"

  @input
  @hint("Audio Output asset: the door's microphone, live, during the doorbell call.")
  doorAudio: AudioTrackAsset

  @input
  @hint("Microphone Audio asset: sent to the door while Hold to talk is held.")
  talkMic: AudioTrackAsset

  private socket: WebSocket | null = null
  private open = false
  private warned = false
  private hooked = false
  private applying = false
  private retryAt = 0
  private lastHome = ""
  private lastStatus = ""
  private nextSend = 0
  /** Last time the editor listener answered this preview (the hidden preview never gets one). */
  private editorAt = -100
  private nextPing = 0
  /** Mirror pages open; the editor only captures the preview while there are some. */
  private viewers = 0
  private nextTick = 0
  private hand: PreviewHand | null = null
  private lastCam = ""
  private nextCam = 0
  private wasPinching = false
  /** The start spot of the simulated home is applied once per run, not again when home.json is edited. */
  private placed = false

  onAwake(): void {
    if (!global.deviceInfoSystem.isEditor()) return
    this.createEvent("UpdateEvent").bind(() => this.tick())
    this.createEvent("LateUpdateEvent").bind(() => this.shareCamera())
    this.setupAudio()
    const ev = this.createEvent("MessageEvent") as any
    ev.bind((e: any) => {
      if (e.data && e.data.type === "headAck") this.editorAt = getTime()
    })
    this.createEvent("OnDestroyEvent").bind(() => {
      if (this.socket) this.socket.close()
    })
  }

  // ---- Live talking (16 kHz mono 16-bit PCM, base64, both ways)
  private static RATE = 16000
  private out: AudioOutputProvider | null = null
  private mic: MicrophoneAudioProvider | null = null
  private micOn = false
  private micFrame: Float32Array | null = null
  private talkBuf: number[] = []
  /** Door audio waiting to play; starts once 0.15 s is in, so small gaps in arrival don't break it up. */
  private heard: Float32Array = new Float32Array(16000 * 2)
  private heardRead = 0
  private heardLen = 0
  private heardPlaying = false

  private setupAudio(): void {
    try {
      if (this.doorAudio) {
        this.out = this.doorAudio.control as AudioOutputProvider
        this.out.sampleRate = PreviewLink.RATE
        const ac = this.sceneObject.createComponent("Component.AudioComponent") as AudioComponent
        ac.audioTrack = this.doorAudio
        ac.play(-1)
      }
      if (this.talkMic) {
        this.mic = this.talkMic.control as MicrophoneAudioProvider
        this.mic.sampleRate = PreviewLink.RATE
        this.micFrame = new Float32Array(this.mic.maxFrameSize)
      }
    } catch (e) {
      print(`[PreviewLink] live audio unavailable: ${e}`)
    }
  }

  private hearDoor(b64: string): void {
    const b = Base64.decode(b64)
    const n = b.length >> 1, cap = this.heard.length
    if (this.heardLen + n > cap * 0.25) {
      // Over 0.5 s behind: skip ahead rather than lag.
      this.heardRead = (this.heardRead + this.heardLen) % cap
      this.heardLen = 0
    }
    let w = (this.heardRead + this.heardLen) % cap
    for (let i = 0; i < n; i++) {
      let v = b[2 * i] | (b[2 * i + 1] << 8)
      if (v > 32767) v -= 65536
      this.heard[w] = v / 32768
      w = (w + 1) % cap
    }
    this.heardLen += n
  }

  /** Every frame: feed the door's audio to the speaker, and the microphone to the door while talking. */
  private audioTick(callOpen: boolean, talking: boolean): void {
    if (this.out) {
      const n = this.out.getPreferredFrameSize()
      if (n > 0) {
        const f = new Float32Array(n)
        if (!callOpen) this.heardLen = 0
        if (!this.heardPlaying && this.heardLen > PreviewLink.RATE * 0.15) this.heardPlaying = true
        if (this.heardPlaying) {
          const cap = this.heard.length, k = Math.min(n, this.heardLen)
          for (let i = 0; i < k; i++) f[i] = this.heard[(this.heardRead + i) % cap]
          this.heardRead = (this.heardRead + k) % cap
          this.heardLen -= k
          if (this.heardLen === 0) this.heardPlaying = false
        }
        this.out.enqueueAudioFrame(f, new vec3(n, 1, 1))
      }
    }
    if (!this.mic) return
    const want = callOpen && talking
    if (want !== this.micOn) {
      this.micOn = want
      try {
        if (want) this.mic.start()
        else this.mic.stop()
      } catch (e) {
        print(`[PreviewLink] microphone: ${e}`)
      }
      if (!want) this.flushTalk(true)
    }
    if (!this.micOn || !this.micFrame) return
    const shape = this.mic.getAudioFrame(this.micFrame)
    for (let i = 0; i < shape.x; i++) this.talkBuf.push(this.micFrame[i])
    this.flushTalk(false)
  }

  private flushTalk(all: boolean): void {
    if (this.talkBuf.length < (all ? 1 : PreviewLink.RATE * 0.06)) return
    const n = this.talkBuf.length, b = new Uint8Array(n * 2)
    for (let i = 0; i < n; i++) {
      let v = Math.round(Math.max(-1, Math.min(1, this.talkBuf[i])) * 32767)
      if (v < 0) v += 65536
      b[2 * i] = v & 255
      b[2 * i + 1] = v >> 8
    }
    this.talkBuf = []
    this.send(JSON.stringify({type: "talk", pcm: Base64.encode(b)}))
  }

  private camAskAt = 0
  private homeAt = 0
  private decoding = false
  private decodingAt = 0
  private camSeen = 0
  private camOk = 0
  private camBad = 0

  private tick(): void {
    const now = getTime()
    if (!this.socket && now > this.retryAt) this.connect()
    const d = StoryDirector.instance
    if (d) this.audioTick(this.open && d.callOpen, d.callTalking)
    if (!this.open || !d || !d.homePanelComponent) return
    if (!this.hooked) {
      this.hooked = true
      d.homePanelComponent.state.onSetting.push(() => {
        if (!this.applying) this.sendHome(d.homePanelComponent!)
      })
    }
    // The settings and readings, once a second when they changed (the Home app shows them).
    if (now > this.homeAt) {
      this.homeAt = now + 1
      this.sendHome(d.homePanelComponent)
    }
    // While the doorbell call shows (picture and sound), or the home panel's camera tile (picture only),
    // keep asking the simulated home for its live camera.
    const tile = d.homePanelComponent.cameraShowing
    if ((d.callOpen || tile) && now > this.camAskAt) {
      this.camAskAt = now + 2
      this.send(d.callOpen ? '{"type":"liveCam"}' : '{"type":"liveCam","audio":false}')
    }
    const pinching = !!this.hand && this.hand.pinching
    if (now < this.nextSend && pinching === this.wasPinching) return
    this.wasPinching = pinching
    this.nextSend = now + 0.25
    const s = {type: "status", t: Math.round(d.elapsed), phase: d.currentDoorPhase, oven: d.isOvenActive, panel: d.homePanelComponent.isOpen, temp: d.homePanelComponent.state.targetTemperature, color: d.homePanelComponent.state.colorIndex, hand: this.hand ? [this.hand.done, this.hand.ok, pinching] : [0, true, false], living: Math.round(d.homePanelComponent.state.lights[0].brightness * 100), lights: d.homePanelComponent.state.lights.map((l) => (l.on ? Math.round(l.brightness * 100) : 0)), snow: d.isSnowActive, spots: {...d.homePanelComponent.controlSpots(), ...d.alertSpots()}, rects: d.panelRects()}
    const txt = JSON.stringify(s)
    if (txt !== this.lastStatus) this.send((this.lastStatus = txt))
  }

  /** Tells the mirror page where this preview's camera is, while the editor listener runs. */
  private shareCamera(): void {
    const now = getTime()
    if (!this.open) return
    if (now > this.nextPing) {
      this.nextPing = now + 1
      //@ts-ignore Editor exists only inside Lens Studio
      Editor.context.postMessage({type: "headPing"})
    }
    if (this.viewers > 0 && now > this.nextTick) {
      // Paces the mirror's captures evenly.
      this.nextTick = now + 0.035
      //@ts-ignore Editor exists only inside Lens Studio
      Editor.context.postMessage({type: "mirrorTick"})
    }
    const camObj = findMainCamera()
    if (!camObj || now < this.nextCam || now - this.editorAt > 3) return
    const t = camObj.getTransform()
    const p = t.getWorldPosition()
    const q = t.getWorldRotation()
    const r = (v: number) => Math.round(v * 1e4) / 1e4
    const txt = JSON.stringify({type: "cam", p: [r(p.x), r(p.y), r(p.z)], q: [r(q.x), r(q.y), r(q.z), r(q.w)]})
    // Every frame while moving; once a second when still, so the page knows it is alive.
    if (txt === this.lastCam && now < this.nextCam + 1) return
    this.lastCam = txt
    this.nextCam = now
    this.send(txt)
  }

  private connect(): void {
    this.retryAt = getTime() + 3
    try {
      const ws = this.internet.createWebSocket(this.url)
      this.socket = ws
      ws.onopen = () => {
        this.open = true
        this.lastStatus = ""
        this.lastHome = ""
        this.send(JSON.stringify({type: "hello", role: "lens"}))
        setSender((t) => this.send(t))
        print("[PreviewLink] connected")
        // The home forgets which card is open when it restarts: say it again.
        const d = StoryDirector.instance
        if (d && d.deviceSpots) d.deviceSpots.resendFocus()
      }
      ws.onmessage = (e: WebSocketMessageEvent) => {
        if (typeof e.data === "string") this.receive(e.data)
      }
      ws.onerror = () => this.lost(ws, "error")
      ws.onclose = () => this.lost(ws, "closed")
    } catch (e) {
      print(`[PreviewLink] cannot connect: ${e}`)
      this.socket = null
      this.retryAt = getTime() + 15
    }
  }

  private lost(ws: WebSocket, why: string): void {
    if (this.socket !== ws) return
    if (this.open || !this.warned) print(`[PreviewLink] ${this.open ? why : "cannot reach " + this.url + " (" + why + ")"}`)
    this.warned = true
    this.socket = null
    this.open = false
    setSender(null)
    this.viewers = 0
    this.retryAt = getTime() + 3
  }

  private send(txt: string): void {
    if (this.socket && this.open) this.socket.send(txt)
  }

  private sendHome(home: HomePanel): void {
    const txt = JSON.stringify({type: "home", home: home.state.toJson()})
    if (txt !== this.lastHome) this.send((this.lastHome = txt))
  }

  /** The simulated home (HomeSim/home.json): where the devices are, the walls, and where you start. */
  private applyLayout(d: StoryDirector, h: any): void {
    const ok = (a: any, n: number) => Array.isArray(a) && a.length === n && a.every((x: any) => typeof x === "number" && isFinite(x))
    const v3 = (a: any) => (ok(a, 3) ? new vec3(a[0], a[1], a[2]) : undefined)
    const v2 = (a: any) => (ok(a, 2) ? new vec2(a[0], a[1]) : undefined)
    let placed = 0
    for (const dev of Array.isArray(h.devices) ? h.devices : []) {
      if (POINT_KEYS.indexOf(String(dev.id) as any) >= 0) continue // placed by DeviceSpots from the same list
      const src = d.sourceFor(String(dev.id))
      const at = v3(dev.at)
      if (!src || !at) {
        print(`[Home] no stand-in in the lens for device "${dev.id}"`)
        continue
      }
      src.hideMarker()
      src.relayout({
        at,
        label: typeof dev.label === "string" ? dev.label : undefined,
        shape: typeof dev.shape === "string" ? dev.shape : undefined,
        shapeSize: v2(dev.shapeSize),
        shapeOffset: v3(dev.shapeOffset),
        shapeYaw: typeof dev.shapeYaw === "number" ? dev.shapeYaw : undefined,
      })
      placed++
    }
    if (Array.isArray(h.walls)) setPreviewWalls(h.walls)
    setPreviewRoom(typeof h.room === "string" ? h.room : typeof h.name === "string" ? h.name : "")
    DeviceSpots.layout = [h.rooms, h.lightFixtures, h.devices]
    d.deviceSpots?.setLayout(h.rooms, h.lightFixtures, h.devices)
    const at = v3(h.start && h.start.at)
    const look = v3(h.start && h.start.lookAt)
    if (at && look && !this.placed && look.sub(at).length > 1) {
      this.placed = true
      // The camera looks down its -Z: turn +Z away from the spot it should face.
      const q = quat.lookAt(at.sub(look).normalize(), vec3.up())
      //@ts-ignore Editor exists only inside Lens Studio
      Editor.context.postMessage({type: "headPose", abs: true, p: [at.x, at.y, at.z], q: [q.x, q.y, q.z, q.w]})
    }
    d.useSensors()
    const sensors = Array.isArray(h.sensors) ? h.sensors.join(", ") : "none"
    print(`[Home] ${h.name}: ${placed} devices placed, ${Array.isArray(h.walls) ? h.walls.length : 0} walls; sensors: ${sensors}`)
  }

  private receive(txt: string): void {
    const d = StoryDirector.instance
    if (!d) return
    let m: any
    try {
      m = JSON.parse(txt)
    } catch (e) {
      return
    }
    if (m.type === "home" && d.homePanelComponent) {
      this.applying = true
      d.homePanelComponent.state.fromJson(m.home)
      this.applying = false
      this.lastHome = ""
    } else if (m.type === "layout" && m.home) {
      this.applyLayout(d, m.home)
    } else if (m.type === "camFrame" && typeof m.jpg === "string") {
      // One frame decoding at a time; frames that arrive meanwhile are dropped.
      const home = d.homePanelComponent
      // A decode that never answers must not stop the feed for good: after a second, try the next frame.
      this.camSeen = (this.camSeen || 0) + 1
      if (this.camSeen % 40 === 1) print(`[PreviewLink] live frame ${this.camSeen}: decoding=${this.decoding} call=${d.callOpen} tile=${!!home && home.cameraShowing} open=${!!home && home.isOpen}`)
      if (this.decoding && getTime() - this.decodingAt < 1) return
      if (!(d.callOpen || (home && home.cameraShowing))) return
      this.decoding = true
      this.decodingAt = getTime()
      Base64.decodeTextureAsync(
        m.jpg,
        (tex) => {
          this.decoding = false
          this.camOk = (this.camOk || 0) + 1
          if (this.camOk % 40 === 1) print(`[PreviewLink] decoded ${this.camOk}: ${tex ? tex.getWidth() + "x" + tex.getHeight() : "null"} tile=${!!d.homePanelComponent && d.homePanelComponent.cameraShowing}`)
          // To whatever shows the door now: the call, the home panel's camera tile, or both.
          if (d.callOpen) d.liveFrame(tex)
          if (d.homePanelComponent && d.homePanelComponent.cameraShowing) d.homePanelComponent.liveFeed(tex)
        },
        () => {
          this.decoding = false
          this.camBad = (this.camBad || 0) + 1
          if (this.camBad % 20 === 1) print(`[PreviewLink] decode failed ${this.camBad}`)
        },
      )
    } else if (m.type === "doorAudio" && typeof m.pcm === "string") {
      if (d.callOpen) this.hearDoor(m.pcm)
    } else if (m.type === "sensor") {
      d.sensor(m)
    } else if (m.type === "pose") {
      // Camera movement from the mirror page: hand it to the editor (PreviewTools/mirror.ts), which
      // moves this preview's camera. The lens itself can't move the preview camera.
      //@ts-ignore Editor exists only inside Lens Studio
      Editor.context.postMessage({type: "headPose", p: m.p, q: m.q, start: m.start, abs: m.abs, end: m.end})
    } else if (m.type === "touch") {
      //@ts-ignore Editor exists only inside Lens Studio
      Editor.context.postMessage({type: "mirrorTouch", s: m.s, x: m.x, y: m.y})
    } else if (m.type === "agentNote" && d.deviceSpots) {
      // The agent or a routine changed something: a quiet note at each device it touched.
      d.deviceSpots.note(m.devices || [], String(m.by || ""), String(m.detail || ""), m.undo ? String(m.undo) : null)
    } else if (m.type === "proposal" && d.deviceSpots) {
      d.deviceSpots.propose({id: String(m.id), device: m.device, title: String(m.title), detail: String(m.detail || "")})
    } else if (m.type === "listening" && d.deviceSpots) {
      d.deviceSpots.setListening(!!m.on)
    } else if (m.type === "proposalDone" && d.deviceSpots) {
      d.deviceSpots.proposalDone(String(m.id))
    } else if (m.type === "agentSay") {
      print(`[Agent] ${m.text}`)
    } else if (m.type === "peers") {
      this.viewers = m.roles.filter((r: string) => r === "view").length
    } else if (m.type === "cmd") {
      const name = String(m.name)
      print(`[PreviewLink] ${m.name}`)
      if (name.startsWith("hand:")) {
        if (!this.hand) this.hand = this.sceneObject.createComponent(PreviewHand.getTypeName()) as PreviewHand
        this.hand.run(name.slice(5))
      } else if (name.startsWith("prop:")) PreviewProps.do(name.slice(5))
      else if (name.startsWith("spot:") && d.deviceSpots) {
        const k = name.slice(5)
        if (k === "close") d.deviceSpots.collapse()
        else d.deviceSpots.expand(k as any, true)
      } else if (name.startsWith("fridge:door=")) {
        // The fridge's door sensor, opened and closed by hand from the Home page.
        d.homePanelComponent?.state.setFridgeDoor(name.endsWith("=1"))
      } else if (name.startsWith("world:")) {
        const [key, v] = name.slice(6).split("=")
        PreviewProps.setWorld(key, v === "1")
        // The stove top and the audio are devices with panels too: the switch and the panel agree.
        const st = d.homePanelComponent?.state
        if (st && key === "stove") st.setStove(v === "1")
        else if (st && key === "music") st.setMusic(v === "1")
      } else if (name.startsWith("place:") && d.deviceSpots) {
        // Puts a device's circle where the user is looking, a little out from the surface, and logs it.
        const key = name.slice(6)
        const spots = d.deviceSpots
        markLook((hit, normal) => {
          const at = hit.add(normal.uniformScale(4))
          spots.setIconAt(key, at)
          print(`[Mark] ${key} circle at [${Math.round(at.x)}, ${Math.round(at.y)}, ${Math.round(at.z)}]`)
        })
      } else if (name.startsWith("rec:")) {
        // Recording a take (PreviewTools/record.ts in the editor): "rec:<folder>" starts, "rec:stop" stops.
        const arg = name.slice(4)
        //@ts-ignore Editor exists only inside Lens Studio
        Editor.context.postMessage(arg === "stop" ? {type: "rec", stop: true} : {type: "rec", dir: arg})
      } else if (name.startsWith("spotsAll:") && d.deviceSpots) {
        // The spatial overview: every device's circle at once, wherever it is.
        d.deviceSpots.showAll = name.endsWith("1")
        d.deviceSpots.showRooms = null
        GazeDwell.off = name.endsWith("1")
        // Circles drawn over the room (the demo's on-top drawing), whatever discover says.
        if (StoryDirector.instance && name.endsWith("1")) StoryDirector.instance.demo = true
        // ...seen through the walls: the room's occluder steps aside meanwhile.
        const find = (o: SceneObject): SceneObject | null => {
          if (o.name === "RoomOccluder") return o
          for (let i = 0; i < o.getChildrenCount(); i++) {
            const f = find(o.getChild(i))
            if (f) return f
          }
          return null
        }
        for (let i = 0; i < global.scene.getRootObjectsCount(); i++) {
          const occ = find(global.scene.getRootObject(i))
          if (occ) occ.enabled = !name.endsWith("1")
        }
      } else if (name.startsWith("spotsRooms:") && d.deviceSpots) {
        // The overview, room by room: "spotsRooms:kitchen,living" shows those rooms' circles.
        const rooms = name.slice(11).split(",").filter((r) => r.length > 0)
        d.deviceSpots.showRooms = rooms
      } else if (name.startsWith("homeButton:")) {
        // The demo's ending: the Home button comes back for the main control panel.
        const home = StoryDirector.instance?.homePanelComponent
        if (home) {
          home.hideButton = !name.endsWith("1")
          home.setAvailable(name.endsWith("1"))
        }
      } else if (name.startsWith("canned:")) {
        // The demo's visitor: the recorded driver voices and reply instead of the live microphone.
        CameraCallScreen.cannedVoices = name.endsWith("1")
        // With the real doorbell phone (canned:0) only its live picture shows, never the built-in clip.
        CameraCallScreen.liveOnly = !name.endsWith("1")
        HomePanel.liveOnly = !name.endsWith("1")
      } else if (name.startsWith("discover:") && d.deviceSpots) {
        // The demo's clean slate: circles only once looked toward, and no Home button.
        // discover:2 = the opening (nothing shows yet), discover:1 = reveal as looked toward, discover:0 = normal.
        const on = !name.endsWith("0")
        d.deviceSpots.discover = on
        d.deviceSpots.hideAll = name.endsWith("2")
        GazeDwell.circlesOnly = on
        if (StoryDirector.instance) StoryDirector.instance.demo = on
        const home = StoryDirector.instance?.homePanelComponent
        if (home) {
          home.hideButton = on
          home.setAvailable(!on)
        }
      } else if (name === "mark") {
        // Finding where a thing is: what the user looks at, on the room's 3D surfaces (written to the log).
        markLook()
        print(`[Mark] gaze button: ${GazeDwell.looking || "none"}`)
      }
      else d.command(name)
    }
  }
}

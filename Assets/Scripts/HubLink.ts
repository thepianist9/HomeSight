import {StoryDirector} from "./StoryDirector"
import {HubDevice, DEVICE_KINDS, SmartDevices} from "./SmartDevices"

/**
 * Connects the lens to the home bridge (HomeBridge/server.mjs), which talks to the real smart home and
 * keeps its password. Nothing secret is in the lens. The bridge runs on this Mac for now, so an address
 * starting with ws:// is only used in the Lens Studio preview; real glasses need a wss:// address.
 */
@component
export class HubLink extends BaseScriptComponent {
  @input @allowUndefined
  internet: InternetModule

  @input
  @hint("Address of the home bridge. Empty: no hub, only simulated devices.")
  url: string = "ws://127.0.0.1:8788/"

  static instance: HubLink | null = null

  private paused = false
  private socket: WebSocket | null = null
  private open = false
  private retryAt = 0
  private said = ""
  private hooked: SmartDevices | null = null

  /** For tests: hang up, or dial again. */
  pause(on: boolean): void {
    this.paused = on
    const ws = this.socket
    this.socket = null
    this.open = false
    this.retryAt = 0
    if (ws) ws.close()
  }

  onAwake(): void {
    HubLink.instance = this
    if (!this.url || !this.internet) return
    if (!global.deviceInfoSystem.isEditor() && !this.url.startsWith("wss://")) return
    this.createEvent("UpdateEvent").bind(() => this.tick())
    this.createEvent("OnDestroyEvent").bind(() => {
      const ws = this.socket
      this.socket = null
      if (ws) ws.close()
    })
  }

  private get devices(): SmartDevices | null {
    const d = StoryDirector.instance
    return d && d.homePanelComponent ? d.homePanelComponent.devices : null
  }

  private tick(): void {
    const s = this.devices
    if (!s) return
    if (this.hooked !== s) {
      this.hooked = s
      s.sendToHub = (id, change) => this.send({type: "set", id, ...change})
    }
    if (!this.paused && !this.socket && getTime() > this.retryAt) this.connect(s)
  }

  private connect(s: SmartDevices): void {
    this.retryAt = getTime() + 5
    if (s.hubStatus !== "connecting") s.setHub("connecting")
    try {
      const ws = this.internet.createWebSocket(this.url)
      this.socket = ws
      ws.onopen = () => {
        if (this.socket !== ws) return
        this.open = true
        this.send({type: "hello", version: 1})
        this.say("bridge reached")
      }
      ws.onmessage = (e: WebSocketMessageEvent) => {
        if (this.socket === ws && typeof e.data === "string") this.receive(e.data, s)
      }
      ws.onerror = () => this.lost(ws, s)
      ws.onclose = () => this.lost(ws, s)
    } catch (e) {
      this.socket = null
      this.say(`cannot connect: ${e}`)
    }
  }

  private lost(ws: WebSocket, s: SmartDevices): void {
    if (this.socket !== ws) return
    this.socket = null
    this.open = false
    this.retryAt = getTime() + 5
    this.say("bridge not reached")
    s.setHub("off")
  }

  private receive(txt: string, s: SmartDevices): void {
    let m: any
    try {
      m = JSON.parse(txt)
    } catch (e) {
      return
    }
    if (m.type === "hub") {
      this.say(`hub ${m.status}`)
      s.setHub(m.status === "connected" ? "connected" : m.status === "connecting" ? "connecting" : "problem", String(m.name || ""))
    } else if (m.type === "devices" && Array.isArray(m.devices)) s.setOffered(m.devices.map(clean).filter((d: HubDevice | null) => !!d))
    else if (m.type === "device") {
      const d = clean(m.device)
      if (d) s.hubSays(d)
    } else if (m.type === "refused") s.hubRefused(String(m.id))
  }

  private send(m: any): void {
    if (this.socket && this.open) this.socket.send(JSON.stringify(m))
  }

  private say(txt: string): void {
    if (txt !== this.said) print(`[HubLink] ${txt}`)
    this.said = txt
  }
}

function clean(d: any): HubDevice | null {
  if (!d || typeof d.id !== "string" || !DEVICE_KINDS.some((k) => k.kind === d.kind)) return null
  const level = typeof d.level === "number" && isFinite(d.level) ? Math.max(0, Math.min(1, d.level)) : 0
  return {id: d.id, kind: d.kind, name: String(d.name || d.id).slice(0, 40), on: !!d.on, level, hasLevel: !!d.hasLevel, available: !!d.available}
}

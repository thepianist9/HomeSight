// The doorbell phone: any phone or tablet on the home network opens the doorbell page (HomeSim/door.html)
// in its browser and becomes the front door: its camera and microphone are the doorbell camera (for the
// lens and the Home app), what is said to the door plays on it, and its Ring button rings the doorbell.
//
// Browsers only allow the camera on HTTPS, so this serves HTTPS with a self-signed certificate (made once,
// in .door/; the phone shows a one-time "not private" warning). It listens on the home network, port 8788,
// and serves only the doorbell page and its connection, and only with the key in the link (.door/key).
// Keep .door/ out of git.
//
// Phone -> here: binary messages, first byte 1 = a JPEG frame, 2 = 16 kHz mono 16-bit PCM; text {type:'ring'}.
// Here -> phone: text {type:'stream', video, audio} (what to send), binary = PCM to play.
import https from 'node:https'; import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'
import {execFileSync} from 'node:child_process'; import {fileURLToPath} from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const STORE = path.join(here, '.door')
export const DOOR_PORT = 8788

export function lanAddress() {
  for (const [name, list] of Object.entries(os.networkInterfaces()))
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal && /^(en|eth|wl)/.test(name)) return a.address
  return null
}

/** The key and certificate, made once and kept (a new certificate only when this Mac's address changed). */
function credentials(ip) {
  fs.mkdirSync(STORE, {recursive: true, mode: 0o700})
  const keyFile = path.join(STORE, 'key'), cert = path.join(STORE, 'cert.pem'), tls = path.join(STORE, 'tls-key.pem'), ipFile = path.join(STORE, 'ip')
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(4).toString('hex'), {mode: 0o600})
  let old = ''; try { old = fs.readFileSync(ipFile, 'utf8') } catch {}
  if (!fs.existsSync(cert) || !fs.existsSync(tls) || old !== ip) {
    execFileSync('/usr/bin/openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '800', '-keyout', tls, '-out', cert,
      '-subj', '/CN=Simulated Home doorbell', '-addext', `subjectAltName=IP:${ip},IP:127.0.0.1`], {stdio: 'ignore'})
    fs.chmodSync(tls, 0o600); fs.writeFileSync(ipFile, ip)
  }
  return {key: fs.readFileSync(keyFile, 'utf8').trim(), cert: fs.readFileSync(cert), tlsKey: fs.readFileSync(tls)}
}

/** The link as an SVG QR code (Python's qrcode module), or '' without it. */
function qrSvg(text) {
  try {
    return execFileSync('python3', ['-c', 'import sys,io,qrcode,qrcode.image.svg as s\nb=io.BytesIO();qrcode.make(sys.argv[1],image_factory=s.SvgPathImage,box_size=8,border=2).save(b);sys.stdout.write(b.getvalue().decode())', text], {encoding: 'utf8'})
  } catch { return '' }
}

export class DoorPhone {
  /** WebSocketServer: the `ws` package's class. onRing(): the visitor pressed Ring. */
  constructor({WebSocketServer, log = () => {}, onRing = () => {}, onChange = () => {}}) {
    this.log = log; this.onRing = onRing; this.onChange = onChange
    this.ws = null; this.want = {video: false, audio: false}
    this.cam = null; this.mic = null
    const ip = lanAddress()
    if (!ip) { log('doorbell phone: no home network address found'); return }
    const {key, cert, tlsKey} = credentials(ip)
    this.url = `https://${ip}:${DOOR_PORT}/door?k=${key}`
    this.qr = qrSvg(this.url)
    const page = path.join(here, 'door.html')
    const server = https.createServer({cert, key: tlsKey}, (req, res) => {
      const u = new URL(req.url, 'https://x')
      if (u.pathname === '/door' && u.searchParams.get('k') === key) {
        res.writeHead(200, {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'}); res.end(fs.readFileSync(page))
      } else { res.writeHead(404); res.end() }
    })
    const wss = new WebSocketServer({noServer: true, maxPayload: 1 << 20})
    server.on('upgrade', (req, sock, head) => {
      const u = new URL(req.url, 'https://x')
      if (u.pathname !== '/door' || u.searchParams.get('k') !== key) { sock.destroy(); return }
      wss.handleUpgrade(req, sock, head, w => this.attach(w))
    })
    server.on('error', e => log('doorbell phone: ' + e.message))
    server.listen(DOOR_PORT, '0.0.0.0', () => { log(`doorbell phone page: ${this.url}`); this.changed() })
  }

  get connected() { return !!this.ws && this.ws.readyState === 1 }
  /** For the control page: the link, its QR code, and whether a phone has it open. */
  changed() { this.onChange({url: this.url, qr: this.qr, connected: this.connected}) }

  /** cam: LiveCam, mic: DoorMic, speaker: DoorSpeaker — they use the phone while it is connected. */
  use(cam, mic, speaker) { this.cam = cam; this.mic = mic; for (const x of [cam, mic, speaker]) x?.usePhone(this) }

  attach(w) {
    if (this.ws) try { this.ws.close() } catch {}
    this.ws = w; this.log('doorbell phone connected'); this.changed()
    this.want = {video: null, audio: null}
    this.cam?.check(); this.mic?.check()
    w.on('message', (d, binary) => {
      if (binary) {
        const b = Buffer.from(d)
        if (b[0] === 1) this.cam?.receive(b.subarray(1))
        else if (b[0] === 2) this.mic?.receive(b.subarray(1, 1 + ((b.length - 1) & ~1)))
        return
      }
      let m; try { m = JSON.parse(d) } catch { return }
      if (m.type === 'ring') { this.log('doorbell phone: Ring'); this.onRing() }
    })
    w.on('close', () => { if (this.ws === w) { this.ws = null; this.log('doorbell phone left; the Mac camera stands in'); this.cam?.check(); this.mic?.check(); this.changed() } })
  }

  video(on) { this.tell('video', on) }
  audio(on) { this.tell('audio', on) }
  tell(k, on) {
    if (this.want[k] === on) return
    this.want[k] = on
    if (this.connected) this.ws.send(JSON.stringify({type: 'stream', video: !!this.want.video, audio: !!this.want.audio}))
  }
  play(pcm) { if (this.connected && this.ws.bufferedAmount < 2e5) this.ws.send(pcm, {binary: true}) }
}

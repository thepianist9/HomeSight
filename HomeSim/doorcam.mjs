// The simulated doorbell camera for HomeKit. With a live camera (livecam.mjs) Home sees that: the live view
// and the snapshots (the tile in Home and the ring notification) are you, at the Mac's camera. Without one it
// plays a looping clip: the "ringing" clip (someone at the door) while the doorbell rang recently, else "idle".
// H.264 over SRTP, encoded by ffmpeg — one ffmpeg per viewer, stopped when Home stops watching. With the door's
// microphone (liveaudio.mjs) Home also hears the door (Opus), and its talk button plays on this Mac's speakers.
import {spawn} from 'node:child_process'; import dgram from 'node:dgram'; import fs from 'node:fs'
import hap from 'hap-nodejs'
const {CameraController, DoorbellController} = hap

const FFMPEG = ['/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg'].find(p => fs.existsSync(p)) || 'ffmpeg'
const RINGING_FOR = 90 // seconds after a ring that the camera shows the visitor

export function cameraOptions(withAudio = false) {
  return {
    cameraStreamCount: 2,
    streamingOptions: {
      supportedCryptoSuites: [0 /* AES_CM_128_HMAC_SHA1_80 */],
      ...(withAudio ? {audio: {twoWayAudio: true, codecs: [{type: 'OPUS', samplerate: [16, 24]}]}} : {}),
      video: {
        codec: {profiles: [0, 1, 2] /* baseline, main, high */, levels: [0, 1, 2] /* 3.1, 3.2, 4.0 */},
        resolutions: [[1280, 720, 30], [1024, 768, 30], [640, 480, 30], [640, 360, 30], [480, 360, 30], [480, 270, 30], [320, 240, 15], [320, 180, 15]],
      },
    },
  }
}

export class DoorCam {
  /** clips: {idle, ringing} absolute .mp4 paths. */
  constructor(clips, log = () => {}, live = null, audio = null) {
    this.clips = clips; this.log = log; this.live = live; this.audio = audio?.mic?.available ? audio : null
    this.rangAt = 0
    this.pending = new Map() // session id -> prepared target
    this.streams = new Map() // session id -> {ff, socket, timer}
  }

  rang() { this.rangAt = Date.now() }
  get clip() { return Date.now() - this.rangAt < RINGING_FOR * 1000 ? this.clips.ringing : this.clips.idle }

  /** A DoorbellController that uses this camera; ring it with controller.ringDoorbell(). */
  doorbell(name) { return new DoorbellController({...cameraOptions(!!this.audio), delegate: this, name}) }
  camera() { return new CameraController({...cameraOptions(!!this.audio), delegate: this}) }

  async handleSnapshotRequest(req, done) {
    const fit = fitFilter(req.width, req.height)
    let jpg = null
    if (this.live?.available) { this.live.want('snapshot', 20); jpg = await this.live.latest() }
    const input = jpg ? ['-f', 'mjpeg', '-i', 'pipe:0'] : ['-ss', '2.5', '-i', this.clip]
    const ff = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', ...input, '-frames:v', '1', '-vf', fit, '-f', 'image2', '-vcodec', 'mjpeg', 'pipe:1'])
    ff.stdin.on('error', () => {})
    if (jpg) ff.stdin.end(jpg); else ff.stdin.end()
    const out = []
    ff.stdout.on('data', d => out.push(d))
    ff.on('error', e => done(e))
    ff.on('close', code => code === 0 && out.length ? done(undefined, Buffer.concat(out)) : done(new Error('snapshot failed (ffmpeg ' + code + ')')))
  }

  prepareStream(req, done) {
    const socket = dgram.createSocket(req.addressVersion === 'ipv6' ? 'udp6' : 'udp4')
    socket.on('error', e => this.log('doorcam: ' + e.message))
    const asock = this.audio && req.audio ? dgram.createSocket(req.addressVersion === 'ipv6' ? 'udp6' : 'udp4') : null
    asock?.on('error', e => this.log('doorcam audio: ' + e.message))
    socket.bind(0, () => {
      const ssrc = (Math.random() * 0x7fffffff) | 0, assrc = (Math.random() * 0x7fffffff) | 0
      const t = {address: req.targetAddress, v6: req.addressVersion === 'ipv6', port: req.video.port, key: req.video.srtp_key, salt: req.video.srtp_salt, ssrc, socket}
      const res = {video: {port: socket.address().port, ssrc, srtp_key: req.video.srtp_key, srtp_salt: req.video.srtp_salt}}
      if (!asock) { this.pending.set(req.sessionID, t); return done(undefined, res) }
      asock.bind(0, () => {
        t.audio = {port: req.audio.port, key: req.audio.srtp_key, salt: req.audio.srtp_salt, ssrc: assrc, socket: asock}
        res.audio = {port: asock.address().port, ssrc: assrc, srtp_key: req.audio.srtp_key, srtp_salt: req.audio.srtp_salt}
        this.pending.set(req.sessionID, t); done(undefined, res)
      })
    })
  }

  handleStreamRequest(req, done) {
    if (req.type === 'start') {
      const t = this.pending.get(req.sessionID)
      if (!t) return done(new Error('no prepared session'))
      this.pending.delete(req.sessionID)
      const v = req.video
      const host = t.v6 ? `[${t.address}]` : t.address
      const live = !!this.live?.available
      const input = live ? ['-use_wallclock_as_timestamps', '1', '-f', 'mjpeg', '-i', 'pipe:0'] : ['-re', '-stream_loop', '-1', '-i', this.clip]
      const args = ['-hide_banner', '-loglevel', 'error', ...input,
        '-an', '-sn', '-dn', '-vcodec', 'libx264', '-pix_fmt', 'yuv420p', '-profile:v', ['baseline', 'main', 'high'][v.profile] || 'main',
        '-level:v', ['3.1', '3.2', '4.0'][v.level] || '3.1', '-preset', 'ultrafast', '-tune', 'zerolatency', '-bf', '0',
        '-r', String(v.fps), '-g', String(v.fps * 2), '-vf', fitFilter(v.width, v.height), '-b:v', v.max_bit_rate + 'k', '-bufsize', 2 * v.max_bit_rate + 'k', '-maxrate', v.max_bit_rate + 'k',
        '-payload_type', String(v.pt), '-ssrc', String(t.ssrc), '-f', 'rtp',
        '-srtp_out_suite', 'AES_CM_128_HMAC_SHA1_80', '-srtp_out_params', Buffer.concat([t.key, t.salt]).toString('base64'),
        `srtp://${host}:${t.port}?rtcpport=${t.port}&pkt_size=${v.mtu}`]
      const ff = spawn(FFMPEG, args, {stdio: [live ? 'pipe' : 'ignore', 'ignore', 'pipe']})
      let err = ''
      ff.stderr.on('data', d => { err = (err + d).slice(-400) })
      ff.on('error', e => this.log('doorcam ffmpeg: ' + e.message))
      ff.on('close', code => { if (code && this.streams.has(req.sessionID)) this.log(`doorcam: ffmpeg stopped (${code}) ${err.trim()}`); this.end(req.sessionID) })
      // Home sends RTCP reports while it watches; if they stop (the app closed without saying so), stop too.
      const s = {ff, socket: t.socket, last: Date.now()}
      if (live) {
        ff.stdin.on('error', () => {})
        this.live.hold('home:' + req.sessionID)
        s.unlisten = this.live.onFrame(jpg => { if (ff.stdin.writable && ff.stdin.writableLength < 2e6) ff.stdin.write(jpg) })
      }
      t.socket.on('message', () => { s.last = Date.now() })
      s.timer = setInterval(() => { if (Date.now() - s.last > 30000) this.end(req.sessionID) }, 5000)
      if (t.audio && req.audio) this.startAudio(req.sessionID, s, t, req.audio, host)
      this.streams.set(req.sessionID, s)
      this.log(`doorcam: streaming ${live ? 'the live camera' : this.clip.split('/').pop()} at ${v.width}x${v.height}`)
      done()
    } else if (req.type === 'stop') {
      this.end(req.sessionID); done()
    } else done() // reconfigure: keep going as is
  }

  /** The door's microphone to Home (Opus over SRTP), and Home's talk button to this Mac's speakers. */
  startAudio(id, s, t, a, host) {
    const {mic, speaker} = this.audio, srtp = k => Buffer.concat([k.key, k.salt]).toString('base64')
    const out = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', '16000', '-ac', '1', '-i', 'pipe:0',
      '-vn', '-c:a', 'libopus', '-application', 'lowdelay', '-frame_duration', String(a.packet_time || 20), '-b:a', (a.max_bit_rate || 24) + 'k',
      '-ar', String((a.sample_rate || 24) * 1000), '-ac', '1', '-payload_type', String(a.pt), '-ssrc', String(t.audio.ssrc), '-f', 'rtp',
      '-srtp_out_suite', 'AES_CM_128_HMAC_SHA1_80', '-srtp_out_params', srtp(t.audio),
      `srtp://${host}:${t.audio.port}?rtcpport=${t.audio.port}&pkt_size=188`], {stdio: ['pipe', 'ignore', 'pipe']})
    out.stdin.on('error', () => {}); out.on('error', e => this.log('doorcam audio ffmpeg: ' + e.message))
    let err = ''; out.stderr.on('data', d => { err = (err + d).slice(-300) })
    out.on('close', code => { if (code && this.streams.has(id)) this.log(`doorcam: audio stopped (${code}) ${err.trim()}`) })
    mic.hold('home:' + id)
    const unlisten = mic.onAudio(pcm => { if (out.stdin.writable && out.stdin.writableLength < 64000) out.stdin.write(pcm) })
    s.audioOut = out; s.audioSocket = t.audio.socket
    s.audioEnd = () => { unlisten(); mic.release('home:' + id); out.kill('SIGKILL'); s.talk?.kill('SIGKILL'); try { s.audioSocket.close() } catch {} }
    // Home's talk button: SRTP Opus arrives on our audio port, RTP and RTCP on the same port. ffmpeg decrypts
    // and decodes it from a local copy (RTP to P, RTCP to P+1), started when the first packet arrives.
    const P = 40000 + 2 * ((Math.random() * 5000) | 0)
    const sdp = ['v=0', 'o=- 0 0 IN IP4 127.0.0.1', 's=Talk', 'c=IN IP4 127.0.0.1', 't=0 0', `m=audio ${P} RTP/AVP ${a.pt}`,
      `a=rtpmap:${a.pt} opus/48000/2`, `a=crypto:1 AES_CM_128_HMAC_SHA1_80 inline:${srtp(t.audio)}`, ''].join('\n')
    t.audio.socket.on('message', msg => {
      s.last = Date.now()
      if (msg.length < 12) return
      const rtcp = msg[1] >= 200 && msg[1] <= 204
      if (!rtcp && !s.talk) {
        const ff = s.talk = spawn(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe,udp,rtp,crypto,srtp', '-fflags', 'nobuffer',
          '-use_wallclock_as_timestamps', '1', '-f', 'sdp', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', 'pipe:1'], {stdio: ['pipe', 'pipe', 'pipe']})
        ff.stdin.end(sdp)
        let terr = ''; ff.stderr.on('data', d => { terr = (terr + d).slice(-300) })
        ff.stdout.on('data', pcm => speaker.play(pcm))
        ff.on('close', code => { if (s.talk === ff) s.talk = null; if (code && this.streams.has(id)) this.log(`doorcam: Home talk stopped (${code}) ${terr.trim()}`) })
        this.log('doorcam: Home is talking to the door')
      }
      if (s.talk) t.audio.socket.send(msg, rtcp ? P + 1 : P, '127.0.0.1')
    })
  }

  end(id) {
    const s = this.streams.get(id); if (s) { this.streams.delete(id); clearInterval(s.timer); s.unlisten?.(); s.audioEnd?.(); this.live?.release('home:' + id); s.ff.kill('SIGKILL'); try { s.socket.close() } catch {} }
    const p = this.pending.get(id); if (p) { this.pending.delete(id); try { p.socket.close() } catch {} try { p.audio?.socket.close() } catch {} }
  }
}

const fitFilter = (w, h) => `scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1`

/**
 * Speech to text on Spectacles (the ASR module), for hands-free control: what is said while a device's
 * card is open goes to the home's agent. Spectacles only; in the Lens Studio preview it is unavailable
 * and the Home web page's "Ask the home" box stands in for it.
 */
export class Voice {
  private asr: AsrModule | null = null
  private active = false

  constructor() {
    if (global.deviceInfoSystem.isEditor()) return
    try {
      this.asr = require("LensStudio:AsrModule") as AsrModule
    } catch (e) {
      print(`[Voice] speech recognition unavailable: ${e}`)
    }
  }

  get available(): boolean {
    return !!this.asr
  }

  /** onFinal: a finished sentence. onListening: whether it is listening now. */
  start(onFinal: (text: string) => void, onListening: (on: boolean) => void): void {
    if (!this.asr) return
    try {
      const o = AsrModule.AsrTranscriptionOptions.create()
      o.silenceUntilTerminationMs = 1200
      o.mode = AsrModule.AsrMode.HighAccuracy
      o.onTranscriptionUpdateEvent.add((e) => {
        if (e.isFinal && e.text.trim().length > 1) onFinal(e.text.trim())
      })
      o.onTranscriptionErrorEvent.add((code) => {
        print(`[Voice] error ${code}`)
        this.active = false
        onListening(false)
      })
      this.asr.startTranscribing(o)
      this.active = true
      onListening(true)
    } catch (e) {
      print(`[Voice] could not start: ${e}`)
    }
  }

  stop(): void {
    if (!this.asr || !this.active) return
    this.active = false
    this.asr.stopTranscribing().catch(() => {})
  }
}

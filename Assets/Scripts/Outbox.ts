/**
 * Messages from the lens to the home (the relay's agent and routines). Whatever link is connected
 * registers itself here; with none, messages are dropped.
 */
let sender: ((txt: string) => void) | null = null

export function setSender(f: ((txt: string) => void) | null): void {
  sender = f
}

export function sendOut(m: any): boolean {
  if (!sender) return false
  sender(JSON.stringify(m))
  return true
}

export function canSend(): boolean {
  return !!sender
}

import { FitAddon } from "@xterm/addon-fit"
import { Terminal } from "@xterm/xterm"
import type { OpenCodeClient } from "@opencode/client"

export type TerminalTarget = { directory: string; title: string; sessionID?: string }

type Connection = { api: OpenCodeClient; authorization: string; password: string }

export function openTerminal(
  container: HTMLElement,
  connection: Connection,
  target: TerminalTarget,
  status: (state: "connecting" | "connected" | "closed", message?: string) => void,
) {
  const terminal = new Terminal({
    fontFamily: '"DejaVu Sans Mono", "Cascadia Mono", monospace',
    fontSize: 13,
    cursorBlink: true,
    theme: { background: "#10151d", foreground: "#e4e9ef", cursor: "#f9c981", selectionBackground: "#355266" },
    scrollback: 3000,
  })
  const fit = new FitAddon()
  terminal.loadAddon(fit)
  terminal.open(container)
  fit.fit()

  const location = { directory: target.directory }
  let ptyID: string | undefined
  let socket: WebSocket | undefined
  let closed = false
  let resize: number | undefined

  const observer = new ResizeObserver(() => fit.fit())
  observer.observe(container)
  terminal.onData((data) => {
    if (socket?.readyState === WebSocket.OPEN) socket.send(data)
  })
  terminal.onResize(() => {
    window.clearTimeout(resize)
    resize = window.setTimeout(syncSize, 100)
  })

  function syncSize() {
    if (!ptyID || closed) return
    void connection.api.pty
      .update({ ptyID, location, size: { rows: terminal.rows, cols: terminal.cols } })
      .catch(() => undefined)
  }

  function remove(keepalive: boolean) {
    if (!ptyID) return
    const id = ptyID
    ptyID = undefined
    if (!keepalive) {
      void connection.api.pty.remove({ ptyID: id, location }).catch(() => undefined)
      return
    }
    const url = new URL(`/api/pty/${encodeURIComponent(id)}`, window.location.origin)
    url.searchParams.set("location[directory]", location.directory)
    void fetch(url, { method: "DELETE", headers: { authorization: connection.authorization }, keepalive }).catch(
      () => undefined,
    )
  }

  status("connecting", "Opening Nullcode on the host…")
  void (async () => {
    try {
      const pty = await connection.api.pty.create({
        location,
        cwd: target.directory,
        command: "nullcode",
        args: [
          target.directory,
          "--server",
          window.location.origin,
          ...(target.sessionID ? ["--session", target.sessionID] : []),
        ],
        title: "Nullcode Web",
        env: { OPENCODE_PASSWORD: connection.password, OPENCODE_TUI_CHANNEL: "web" },
      })
      ptyID = pty.data.id
      if (closed) return remove(false)
      syncSize()
      const token = await connection.api.pty.connect.token({ ptyID, location, "x-opencode-ticket": "1" })
      if (closed) return
      const url = new URL(`/api/pty/${encodeURIComponent(ptyID)}/connect`, window.location.origin)
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:"
      url.searchParams.set("location[directory]", location.directory)
      url.searchParams.set("ticket", token.data.ticket)
      socket = new WebSocket(url)
      socket.binaryType = "arraybuffer"
      socket.onopen = () => {
        status("connected")
        syncSize()
        terminal.focus()
      }
      socket.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
        if (typeof event.data === "string") terminal.write(event.data)
        // Binary frames starting with zero carry a replay cursor for reconnecting terminals.
        else if (new Uint8Array(event.data)[0] !== 0) terminal.write(new Uint8Array(event.data))
      }
      socket.onclose = () => {
        if (closed) return
        remove(false)
        status("closed", "Terminal disconnected.")
      }
    } catch (error) {
      remove(false)
      if (!closed) status("closed", error instanceof Error ? error.message : "Could not open the terminal.")
    }
  })()

  return (keepalive = false) => {
    closed = true
    observer.disconnect()
    window.clearTimeout(resize)
    if (socket) {
      socket.onopen = null
      socket.onmessage = null
      socket.close()
    }
    remove(keepalive)
    terminal.dispose()
  }
}

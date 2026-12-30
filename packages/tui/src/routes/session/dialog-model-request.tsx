import type { ScrollBoxRenderable } from "@opentui/core"
import { Option, Schema } from "effect"
import { createMemo, createResource, onCleanup, Show } from "solid-js"
import stripAnsi from "strip-ansi"
import { useConfig } from "../../config"
import { useClient } from "../../context/client"
import { Keymap } from "../../context/keymap"
import { useTheme } from "../../context/theme"
import { DialogHeader, DialogLayout } from "../../ui/dialog"
import { errorMessage } from "../../util/error"
import { getScrollAcceleration } from "../../util/scroll"
import { useTerminalDimensions } from "../../util/terminal-dimensions"

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json))

export function DialogModelRequest(props: { sessionID: string; formID: string }) {
  const client = useClient()
  const theme = useTheme().surface("dialog")
  const config = useConfig().data
  const dimensions = useTerminalDimensions()
  const height = () => Math.max(3, Math.floor(dimensions().height * 0.65) - 4)
  let scroll: ScrollBoxRenderable | undefined
  const controller = new AbortController()
  onCleanup(() => controller.abort())

  const [preview] = createResource(() =>
    client.api.experimental.session
      .modelRequest({ sessionID: props.sessionID, formID: props.formID }, { signal: controller.signal })
      .then(
        (data) => ({ data, error: undefined }),
        (error: unknown) => ({ data: undefined, error: errorMessage(error) }),
      ),
  )

  const body = createMemo(() => {
    const raw = preview()?.data?.body
    if (raw === undefined) return "The transport does not provide a readable body."
    if (raw === "") return "Empty request body"
    const json = decodeJson(raw)
    return stripAnsi(Option.isSome(json) ? JSON.stringify(json.value, null, 2) : raw)
  })

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "up", title: "Scroll up", group: "Dialog", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: "Scroll down", group: "Dialog", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Previous page", group: "Dialog", run: () => scroll?.scrollBy(-height()) },
      { bind: "pagedown", title: "Next page", group: "Dialog", run: () => scroll?.scrollBy(height()) },
    ],
  }))

  return (
    <DialogLayout header={<DialogHeader title="Outgoing model request" closeLabel="esc back" />}>
      <Show
        when={preview()?.data}
        fallback={
          <text fg={preview()?.error ? theme.text.feedback.error.base : theme.text.muted} wrapMode="word">
            {preview.loading ? "Loading request…" : `Could not load request: ${preview()?.error ?? "Review has ended"}`}
          </text>
        }
      >
        {(data) => (
          <>
            <text fg={theme.text.muted} wrapMode="word">
              {stripAnsi(`${data().model.providerID}/${data().model.id}`)} ·{" "}
              {data().transport === "http" ? "HTTP" : "WebSocket"} · awaiting approval
            </text>
            <scrollbox
              ref={(element: ScrollBoxRenderable) => (scroll = element)}
              marginTop={1}
              maxHeight={height()}
              contentOptions={{ minHeight: 0 }}
              scrollbarOptions={{ visible: false }}
              scrollAcceleration={getScrollAcceleration(config)}
            >
              <text fg={theme.text.base} wrapMode="char">
                {body()}
              </text>
            </scrollbox>
          </>
        )}
      </Show>
    </DialogLayout>
  )
}

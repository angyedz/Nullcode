import type { SessionContextUsageRawPart } from "@opencode/client"
import type { ScrollBoxRenderable } from "@opentui/core"
import { Option, Schema } from "effect"
import { createMemo, createResource, createSignal, For, onCleanup, Show } from "solid-js"
import stripAnsi from "strip-ansi"
import { useConfig } from "../../config"
import { useClient } from "../../context/client"
import { Keymap } from "../../context/keymap"
import { useTheme } from "../../context/theme"
import { DIALOG_LIST_INSET, DialogHeader, DialogLayout } from "../../ui/dialog"
import { DialogSelect, type DialogSelectOption } from "../../ui/dialog-select"
import { errorMessage } from "../../util/error"
import { getScrollAcceleration } from "../../util/scroll"
import { useTerminalDimensions } from "../../util/terminal-dimensions"

const sections = { system: "Instructions", tools: "Tools", messages: "Messages" }
const decodeTools = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        name: Schema.String,
        description: Schema.optional(Schema.String),
        inputSchema: Schema.optional(Schema.Json),
      }),
    ),
  ),
)

type Entry = { part: SessionContextUsageRawPart; text?: string }

export function DialogContextInspector(props: { sessionID: string }) {
  const client = useClient()
  const theme = useTheme().surface("dialog")
  const [entry, setEntry] = createSignal<Entry>()
  const [focused, setFocused] = createSignal<number>()
  const controller = new AbortController()
  onCleanup(() => controller.abort())

  const [snapshot] = createResource(() =>
    client.api.experimental.session
      .contextRaw({ sessionID: props.sessionID, includePrompt: true }, { signal: controller.signal })
      .then(
        (data) => ({ data, error: undefined }),
        (error: unknown) => ({ data: undefined, error: errorMessage(error) }),
      ),
  )

  const options = createMemo<DialogSelectOption<number>[]>(() =>
    (snapshot()?.data?.parts ?? []).map((part) => {
      const tools = part.slot === "tools" ? Option.getOrUndefined(decodeTools(part.text)) : undefined
      const sources = [part.ref?.source, part.ref?.name, part.ref?.messageID, part.ref?.toolName]
        .filter((source) => source && source !== part.title)
        .join(" · ")
      const description = tools?.map((tool) => tool.name).join(", ") || sources || part.wire
      return {
        value: part.index,
        title: stripAnsi(part.title),
        description: stripAnsi(description),
        category: sections[part.slot],
        searchText: stripAnsi(`${description} ${part.wire} ${part.role} ${part.category}`),
        onSelect: () => {
          setFocused(part.index)
          setEntry({ part, text: tools ? JSON.stringify(tools, null, 2) : part.text })
        },
      }
    }),
  )

  const summary = createMemo(() => {
    const data = snapshot()?.data
    if (!data) return
    return [
      data.source === "live" ? "Reconstructed from live context" : "Estimated context",
      data.source === "estimated" && "Tool definitions may be unavailable",
      data.model && `${data.model.providerID}/${data.model.id}`,
      data.measuredPrompt > 0 && `${data.measuredPrompt} input tokens at last model step`,
    ]
      .filter(Boolean)
      .join(" · ")
  })

  return (
    <Show
      when={entry()}
      fallback={
        <DialogSelect
          title="Context inspector"
          placeholder="Search context"
          options={options()}
          focusTarget={focused()}
          renderFilter={options().length > 0}
          footer={
            <Show when={summary()}>
              {(text) => (
                <text fg={theme.text.muted} wrapMode="word">
                  {stripAnsi(text())}
                </text>
              )}
            </Show>
          }
          emptyView={
            <box paddingLeft={DIALOG_LIST_INSET} paddingRight={DIALOG_LIST_INSET}>
              <text fg={snapshot()?.error ? theme.text.feedback.error.base : theme.text.muted} wrapMode="word">
                {snapshot.loading
                  ? "Loading context…"
                  : snapshot()?.error
                    ? `Could not load context: ${snapshot()?.error}`
                    : "No context entries"}
              </text>
            </box>
          }
        />
      }
    >
      {(selected) => <ContextEntry entry={selected()} onBack={() => setEntry(undefined)} />}
    </Show>
  )
}

function ContextEntry(props: { entry: Entry; onBack: () => void }) {
  const theme = useTheme().surface("dialog")
  const dimensions = useTerminalDimensions()
  const config = useConfig().data
  const height = () => Math.max(3, Math.floor(dimensions().height * 0.65) - 3)
  let scroll: ScrollBoxRenderable | undefined

  const details = createMemo(() => {
    const part = props.entry.part
    return [
      [`${part.role} · ${part.category}`, part.wire, `~${part.tokens} tokens`].join(" · "),
      part.ref?.source && `Source: ${part.ref.source}`,
      part.ref?.name && part.ref.name !== part.title && `Name: ${part.ref.name}`,
      part.ref?.messageID && `Message: ${part.ref.messageID}`,
      part.ref?.partID && `Part: ${part.ref.partID}`,
      part.ref?.index !== undefined && `Reference index: ${part.ref.index}`,
      part.ref?.toolName && `Tool: ${part.ref.toolName}`,
      part.meta,
    ].filter((line): line is string => Boolean(line))
  })

  Keymap.createLayer(() => ({
    mode: "modal",
    commands: [
      { bind: "escape", title: "Back", group: "Dialog", run: props.onBack },
      { bind: "up", title: "Scroll up", group: "Dialog", run: () => scroll?.scrollBy(-1) },
      { bind: "down", title: "Scroll down", group: "Dialog", run: () => scroll?.scrollBy(1) },
      { bind: "pageup", title: "Previous page", group: "Dialog", run: () => scroll?.scrollBy(-height()) },
      { bind: "pagedown", title: "Next page", group: "Dialog", run: () => scroll?.scrollBy(height()) },
    ],
  }))

  return (
    <DialogLayout header={<DialogHeader title="Context entry" closeLabel="esc back" onClose={props.onBack} />}>
      <scrollbox
        ref={(element: ScrollBoxRenderable) => (scroll = element)}
        maxHeight={height()}
        contentOptions={{ minHeight: 0 }}
        scrollbarOptions={{ visible: false }}
        scrollAcceleration={getScrollAcceleration(config)}
      >
        <text fg={theme.text.base} wrapMode="word">
          {stripAnsi(props.entry.part.title)}
        </text>
        <For each={details()}>
          {(line) => (
            <text fg={theme.text.muted} wrapMode="word">
              {stripAnsi(line)}
            </text>
          )}
        </For>
        <Show when={props.entry.text}>
          {(text) => (
            <box marginTop={1}>
              <text fg={theme.text.base} wrapMode="char">
                {stripAnsi(text())}
              </text>
            </box>
          )}
        </Show>
      </scrollbox>
    </DialogLayout>
  )
}

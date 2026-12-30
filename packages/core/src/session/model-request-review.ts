export * as ModelRequestReview from "./model-request-review.js"

import { formKind, type Preview } from "@opencode/schema/model-request-review"
import type { Session } from "@opencode/schema/session"
import { Context, Effect, Layer } from "effect"
import type { HttpClientRequest } from "effect/http"
import { makeLocationNode } from "@opencode/util/effect/app-node"
import { Form } from "../form.js"

export const OnDecline = Context.Reference<Effect.Effect<void>>("@opencode/ModelRequestReview/OnDecline", {
  defaultValue: () => Effect.void,
})

export interface Interface {
  readonly pending: (sessionID: Session.ID, formID: Form.ID) => Effect.Effect<Preview | undefined>
  readonly approve: (sessionID: Session.ID, kind: string, preview: Preview) => Effect.Effect<boolean>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ModelRequestReview") {}

export const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const forms = yield* Form.Service
    // Keep prompt data out of form events and the settled form cache.
    const pending = new Map<Form.ID, { sessionID: Session.ID; preview: Preview }>()
    return Service.of({
      pending: (sessionID, formID) =>
        Effect.sync(() => {
          const entry = pending.get(formID)
          return entry?.sessionID === sessionID ? entry.preview : undefined
        }),
      approve: (sessionID, kind, preview) => {
        const id = Form.ID.create()
        return Effect.acquireUseRelease(
          Effect.sync(() => pending.set(id, { sessionID, preview })),
          () =>
            forms.ask({
              id,
              sessionID,
              title: `Review model request (${kind})`,
              metadata: { kind: formKind },
              fields: [{ key: "send", type: "boolean", title: "Send request?", required: true, default: false }],
            }),
          () => Effect.sync(() => pending.delete(id)),
        ).pipe(
          Effect.orDie,
          Effect.map((state) => state.status === "answered" && state.answer.send === true),
        )
      },
    })
  }),
)

export const node = makeLocationNode({ service: Service, layer, deps: [Form.node] })

export const httpBody = Effect.fnUntraced(function* (request: HttpClientRequest.HttpClientRequest) {
  const body = request.body
  if (body._tag === "Empty") return ""
  // Reading a stream body here would consume the body before the transport could send it.
  if (body._tag !== "Uint8Array") return
  const encoding = request.headers["content-encoding"]
  const decoder = new TextDecoder()
  if (encoding === undefined || encoding === "identity") return decoder.decode(body.body)
  const zlib = globalThis.process?.getBuiltinModule?.("node:zlib")
  const decompress = encoding === "gzip" ? zlib?.gunzip : encoding === "zstd" ? zlib?.zstdDecompress : undefined
  if (!decompress) return
  return yield* Effect.callback<string | undefined>((resume) => {
    decompress(body.body, (error, bytes) => resume(Effect.succeed(error ? undefined : decoder.decode(bytes))))
  })
})

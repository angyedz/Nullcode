export * as ModelRequestReview from "./model-request-review.js"

import { Schema } from "effect"
import { Model } from "./model.js"
import { optional } from "./schema.js"

export const formKind = "model-request-review"

export const Preview = Schema.Struct({
  model: Model.Ref,
  transport: Schema.Literals(["http", "websocket"]),
  body: Schema.String.pipe(optional),
}).annotate({ identifier: "ModelRequestReview.Preview" })
export interface Preview extends Schema.Schema.Type<typeof Preview> {}

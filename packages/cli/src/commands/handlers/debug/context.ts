import { OpenCode } from "@opencode/client"
import { Service } from "@opencode/client/effect/service"
import { Effect } from "effect"
import { EOL } from "node:os"
import { Commands } from "../../commands"
import { Runtime } from "../../../framework/runtime"
import { ServerConnection } from "../../../services/server-connection"
import { errorMessage } from "../../../util/error"

export default Runtime.handler(
  Commands.commands.debug.commands.context,
  Effect.fn("cli.debug.context")((input) =>
    Effect.gen(function* () {
      const { endpoint } = yield* ServerConnection.resolve()
      const client = OpenCode.make({ baseUrl: endpoint.url, headers: Service.headers(endpoint) })
      const context = yield* Effect.tryPromise({
        try: (signal) =>
          client.experimental.session.contextRaw({ sessionID: input.sessionID, includePrompt: true }, { signal }),
        catch: (cause) => cause,
      })
      process.stdout.write(JSON.stringify(context, null, 2) + EOL)
    }).pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          process.stderr.write(errorMessage(error) + EOL)
          process.exitCode = 1
        }),
      ),
    ),
  ),
)

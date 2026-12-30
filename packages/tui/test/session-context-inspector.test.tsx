import { expect, test } from "bun:test"
import type { FormInfo, SessionContextUsageRawInfo } from "@opencode/client"
import { formKind } from "@opencode/schema/model-request-review"
import { InputRenderable } from "@opentui/core"
import { createAppFixture } from "./fixture/app"
import { session } from "./fixture/local"
import { json } from "./fixture/tui-client"

test("/context opens the session's ordered context and shows each entry's source", async () => {
  const current = session("ses_context_inspector")
  const route = `/api/session/${current.id}`
  const contextRoute = `/api/experimental/session/${current.id}/context/raw`
  const snapshot = {
    sessionID: current.id,
    throughSeq: 4,
    source: "live",
    model: { providerID: "demo", id: "fixture-model" },
    measuredPrompt: 29,
    parts: [
      {
        index: 0,
        slot: "system",
        role: "system",
        wire: "system[0]",
        category: "agents_local",
        title: "/project/AGENTS.md",
        chars: 17,
        tokens: 4,
        offsetTokens: 0,
        ref: { kind: "instruction", source: "core/instructions", name: "/project/AGENTS.md" },
        text: "Follow the guide.",
      },
      {
        index: 1,
        slot: "tools",
        role: "tools",
        wire: "tools.definitions[]",
        category: "cm_catalog",
        title: "Tool definitions (1)",
        chars: 68,
        tokens: 21,
        offsetTokens: 4,
        ref: { kind: "tools" },
        text: JSON.stringify([{ name: "fixture_read", description: "Read a project file" }]),
      },
      {
        index: 2,
        slot: "messages",
        role: "user",
        wire: "messages[0]",
        category: "chat",
        title: "Review the parser",
        chars: 17,
        tokens: 4,
        offsetTokens: 25,
        ref: { kind: "message", messageID: "msg_fixture_context" },
      },
    ],
  } satisfies SessionContextUsageRawInfo
  const response = Promise.withResolvers<Response>()
  const requests: URL[] = []
  await using setup = await createAppFixture({
    width: 100,
    height: 34,
    args: { sessionID: current.id },
    config: { animations: false, tabs: { mode: "off" } },
    fetch: (url) => {
      if (url.pathname === route) return json({ data: current })
      if (url.pathname === `${route}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `${route}/inbox`) return json({ data: [] })
      if (url.pathname !== contextRoute) return
      requests.push(url)
      if (requests.length === 1) return response.promise
      return json({ message: "Context is unavailable" }, { status: 500 })
    },
  })

  try {
    await setup.ready
    await setup.waitForFrame((frame) => frame.includes("commands"))
    await setup.mockInput.typeText("/context")
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Loading context"))
    expect(requests[0]?.searchParams.get("includePrompt")).toBe("true")

    response.resolve(json({ data: snapshot }))
    const list = await setup.waitForFrame(
      (frame) =>
        frame.includes("Review the parser") && setup.renderer.currentFocusedRenderable instanceof InputRenderable,
    )
    expect(list).toMatch(/Instructions[\s\S]*Tools[\s\S]*Messages/)
    expect(list).toContain("fixture_read")
    expect(list).toContain("Reconstructed from live context")

    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Follow the guide.") && frame.includes("core/instructions"))
    setup.mockInput.pressEscape()
    await setup.waitForFrame(
      (frame) =>
        frame.includes("Context inspector") && setup.renderer.currentFocusedRenderable instanceof InputRenderable,
    )

    await setup.mockInput.typeText("fixture_read")
    await setup.waitForFrame((frame) => frame.includes("Tool definitions") && !frame.includes("/project/AGENTS.md"))
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("fixture_read") && frame.includes("Read a project file"))
    setup.mockInput.pressEscape()
    await setup.waitForFrame(
      (frame) =>
        frame.includes("Context inspector") && setup.renderer.currentFocusedRenderable instanceof InputRenderable,
    )

    setup.resize(48, 34)
    await setup.mockInput.typeText("msg_fixture_context")
    await setup.waitForFrame((frame) => frame.includes("Review the parser") && !frame.includes("Tool definitions"))
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("messages[0]") && frame.includes("Message: msg_fixture_context"))
    expect(requests).toHaveLength(1)

    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => frame.includes("Context inspector"))
    setup.mockInput.pressEscape()
    await setup.waitForFrame((frame) => !frame.includes("Context inspector") && frame.includes("commands"))
    await setup.mockInput.typeText("/context")
    setup.mockInput.pressEnter()
    await setup.waitForFrame((frame) => frame.includes("Could not load context"))
  } finally {
    response.resolve(json({ data: snapshot }))
  }
})

test("the pending request form opens the outgoing body without answering the form", async () => {
  const current = session("ses_model_review")
  const route = `/api/session/${current.id}`
  const form = {
    id: "frm_model_review",
    sessionID: current.id,
    title: "Review model request",
    metadata: { kind: formKind },
    fields: [{ key: "send", type: "boolean", title: "Send request?", required: true, default: false }],
  } satisfies FormInfo
  const requests: string[] = []
  await using setup = await createAppFixture({
    width: 84,
    height: 32,
    args: { sessionID: current.id },
    config: { animations: false, tabs: { mode: "off" } },
    fetch: (url, request) => {
      if (url.pathname === route) return json({ data: current })
      if (url.pathname === `${route}/message`) return json({ data: [], cursor: {} })
      if (url.pathname === `${route}/inbox`) return json({ data: [] })
      if (url.pathname === `${route}/form`) return json({ data: [form] })
      if (url.pathname === `${route}/form/${form.id}/reply`) {
        requests.push(request.method)
        return new Response(null, { status: 204 })
      }
      if (url.pathname !== `/api/experimental/session/${current.id}/model-request/${form.id}`) return
      return json({
        data: {
          model: { providerID: "demo", id: "fixture-model" },
          transport: "http",
          body: JSON.stringify({ messages: [{ role: "system", content: "Final system instructions" }], tools: [] }),
        },
      })
    },
  })

  await setup.ready
  await setup.waitForFrame((frame) => frame.includes("view request"))
  setup.mockInput.pressKey("v")
  await setup.waitForFrame(
    (frame) => frame.includes("Outgoing model request") && frame.includes("Final system instructions"),
  )
  setup.mockInput.pressEscape()
  await setup.waitForFrame((frame) => frame.includes("view request") && !frame.includes("Outgoing model request"))
  expect(requests).toEqual([])
})

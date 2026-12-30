import { OpenCode, type LocationPublicInfo, type Project, type SessionInfo } from "@opencode/client"
import { openTerminal, type TerminalTarget } from "./terminal"

function element<T extends HTMLElement>(id: string) {
  const node = document.getElementById(id)
  if (!node) throw new Error(`Missing #${id}`)
  return node as T
}

const host = element("host")
const login = element("login")
const loginForm = element<HTMLFormElement>("login-form")
const passwordInput = element<HTMLInputElement>("password")
const loginError = element("login-error")
const signIn = element<HTMLButtonElement>("sign-in")
const signOut = element<HTMLButtonElement>("sign-out")
const workspace = element("workspace")
const sidebar = element("sidebar")
const sidebarToggle = element<HTMLButtonElement>("sidebar-toggle")
const projectsList = element("projects")
const sessionsList = element("sessions")
const openFolder = element<HTMLFormElement>("open-folder")
const directoryInput = element<HTMLInputElement>("directory")
const newSession = element<HTMLButtonElement>("new-session")
const moreSessions = element<HTMLButtonElement>("more-sessions")
const refresh = element<HTMLButtonElement>("refresh")
const sidebarError = element("sidebar-error")
const consoleTitle = element("console-title")
const consoleDirectory = element("console-directory")
const terminal = element("terminal")
const terminalStatus = element("terminal-status")
const reopen = element<HTMLButtonElement>("reopen")

host.textContent = window.location.host

function notice(node: HTMLElement, message?: string) {
  node.textContent = message ?? ""
  node.hidden = !message
}

function explain(error: unknown) {
  return error instanceof Error ? error.message : "Request failed."
}

function folderName(directory: string) {
  return directory.split(/[\\/]/).filter(Boolean).at(-1) ?? directory
}

function setSidebar(open: boolean) {
  sidebar.classList.toggle("open", open)
  sidebarToggle.setAttribute("aria-expanded", String(open))
}

function entry(key: string, name: string, detail: string, current: boolean, select: () => void) {
  const li = document.createElement("li")
  const button = document.createElement("button")
  button.type = "button"
  button.dataset.key = key
  button.title = `${name}\n${detail}`
  if (current) button.setAttribute("aria-current", "true")
  const title = document.createElement("span")
  title.className = "entry-name"
  title.textContent = name
  const description = document.createElement("span")
  description.className = "entry-detail"
  description.textContent = detail
  button.append(title, description)
  button.onclick = select
  li.append(button)
  return li
}

function empty(list: HTMLElement, message: string) {
  const item = document.createElement("li")
  item.className = "empty"
  item.textContent = message
  list.replaceChildren(item)
}

function replaceEntries(list: HTMLElement, entries: HTMLLIElement[]) {
  const focused =
    document.activeElement instanceof HTMLButtonElement && list.contains(document.activeElement)
      ? document.activeElement.dataset.key
      : undefined
  list.replaceChildren(...entries)
  if (focused)
    Array.from(list.querySelectorAll("button"))
      .find((button) => button.dataset.key === focused)
      ?.focus()
}

type BrowserSession = { close: (keepalive?: boolean) => void; restore: () => void }
let browserSession: BrowserSession | undefined

async function signInWith(password: string) {
  const authorization = `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`opencode:${password}`)))}`
  const api = OpenCode.make({ baseUrl: window.location.origin, headers: { authorization } })
  const signal = AbortSignal.timeout(10_000)
  const [info, location, projects] = await Promise.all([
    api.server.info({ signal }),
    api.location.get(undefined, { signal }),
    api.project.list(undefined, { signal }),
  ])
  host.textContent = info.hostname || window.location.host
  workspace.hidden = false
  signOut.hidden = false
  login.hidden = true
  browserSession = showWorkspace(api, authorization, password, location, projects)
}

function showWorkspace(
  api: ReturnType<typeof OpenCode.make>,
  authorization: string,
  password: string,
  home: LocationPublicInfo,
  initialProjects: Project[],
): BrowserSession {
  const controller = new AbortController()
  const request = { signal: controller.signal }
  let projects = initialProjects
  let location = home
  let target: TerminalTarget | undefined
  let closeTerminal: ReturnType<typeof openTerminal> | undefined
  let loadLocation = 0
  let sessionLimit = 40
  let loadSessions = 0
  let eventRefresh: number | undefined

  const report = (error: unknown) => {
    if (!controller.signal.aborted) notice(sidebarError, explain(error))
  }

  function drawProjects() {
    const folders = new Map<string, string>([[home.directory, folderName(home.directory)]])
    for (const project of projects) {
      if (project.id === "global") continue
      folders.set(project.canonical, project.name || folderName(project.canonical))
      for (const directory of project.sandboxes) folders.set(directory, folderName(directory))
    }
    if (!folders.has(location.directory)) folders.set(location.directory, folderName(location.directory))
    replaceEntries(
      projectsList,
      Array.from(folders, ([directory, name]) =>
        entry(
          directory,
          name,
          directory,
          directory === location.directory,
          () => void selectFolder(directory).catch(report),
        ),
      ),
    )
  }

  async function drawSessions() {
    const revision = ++loadSessions
    const result = await api.session.list(
      {
        directory: location.directory,
        parentID: null,
        order: "desc",
        limit: sessionLimit + 1,
      },
      request,
    )
    if (revision !== loadSessions || controller.signal.aborted) return
    moreSessions.hidden = result.data.length <= sessionLimit
    if (!result.data.length) return empty(sessionsList, "No sessions in this folder.")
    replaceEntries(
      sessionsList,
      result.data.slice(0, sessionLimit).map((session) =>
        entry(
          session.id,
          session.title || "Untitled session",
          new Date(session.time.updated).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }),
          target?.sessionID === session.id,
          () => openSession(session),
        ),
      ),
    )
  }

  async function reload() {
    projects = await api.project.list(undefined, request)
    if (controller.signal.aborted) return
    drawProjects()
    await drawSessions()
  }

  function launch(next: TerminalTarget) {
    target = next
    closeTerminal?.()
    setSidebar(false)
    consoleTitle.textContent = next.title
    consoleDirectory.textContent = next.directory
    consoleDirectory.title = next.directory
    closeTerminal = openTerminal(terminal, { api, authorization, password }, next, (state, message) => {
      reopen.hidden = state !== "closed"
      notice(terminalStatus, message)
    })
  }

  function openSession(session: SessionInfo) {
    launch({ directory: session.location.directory, title: session.title || "Untitled session", sessionID: session.id })
    void drawSessions().catch(report)
  }

  async function selectFolder(directory: string) {
    const revision = ++loadLocation
    notice(sidebarError)
    const resolved = await api.location.get({ location: { directory } }, request)
    if (revision !== loadLocation || controller.signal.aborted) return
    location = resolved
    sessionLimit = 40
    empty(sessionsList, "Loading sessions…")
    moreSessions.hidden = true
    drawProjects()
    if (target?.directory !== resolved.directory || target.sessionID) {
      launch({ directory: resolved.directory, title: folderName(resolved.directory) })
    }
    await drawSessions()
  }

  openFolder.onsubmit = (event) => {
    event.preventDefault()
    const directory = directoryInput.value.trim()
    if (directory) void selectFolder(directory).catch(report)
  }
  refresh.onclick = () => {
    notice(sidebarError)
    void reload().catch(report)
  }
  moreSessions.onclick = () => {
    sessionLimit += 40
    void drawSessions().catch(report)
  }
  newSession.onclick = () => {
    const directory = location.directory
    newSession.disabled = true
    notice(sidebarError)
    void api.session
      .create({ location: { directory } }, request)
      .then((session) => {
        if (!controller.signal.aborted && directory === location.directory) openSession(session)
      })
      .catch(report)
      .finally(() => {
        newSession.disabled = false
      })
  }
  reopen.onclick = () => {
    if (target) launch(target)
  }
  sidebarToggle.onclick = () => setSidebar(!sidebar.classList.contains("open"))
  sidebar.onkeydown = (event) => {
    if (event.key !== "Escape" || !sidebar.classList.contains("open")) return
    setSidebar(false)
    sidebarToggle.focus()
  }

  drawProjects()
  void drawSessions().catch(report)
  void (async () => {
    for await (const event of api.event.subscribe({
      signal: controller.signal,
      types: [
        "project.updated",
        "session.created",
        "session.renamed",
        "session.archived",
        "session.unarchived",
        "session.deleted",
      ],
    })) {
      window.clearTimeout(eventRefresh)
      eventRefresh = window.setTimeout(() => {
        void (event.type === "project.updated" || event.type === "server.connected" ? reload() : drawSessions()).catch(
          report,
        )
      }, 180)
    }
  })().catch(() => undefined)

  setSidebar(true)
  notice(terminalStatus, "Choose a project or session to open Nullcode.")
  return {
    close(keepalive) {
      if (!keepalive) {
        controller.abort()
        window.clearTimeout(eventRefresh)
      }
      closeTerminal?.(keepalive)
      closeTerminal = undefined
    },
    restore() {
      if (target) launch(target)
    },
  }
}

async function connect(password: string | Promise<string>) {
  signIn.disabled = true
  notice(loginError)
  try {
    await signInWith(await password)
  } catch (error) {
    notice(loginError, explain(error))
    passwordInput.focus()
  } finally {
    signIn.disabled = false
    passwordInput.value = ""
  }
}

loginForm.onsubmit = (event) => {
  event.preventDefault()
  void connect(passwordInput.value)
}

signOut.onclick = () => {
  browserSession?.close()
  browserSession = undefined
  projectsList.replaceChildren()
  sessionsList.replaceChildren()
  directoryInput.value = ""
  consoleTitle.textContent = "Terminal"
  consoleDirectory.textContent = ""
  notice(sidebarError)
  reopen.hidden = true
  workspace.hidden = true
  signOut.hidden = true
  login.hidden = false
  host.textContent = window.location.host
  passwordInput.focus()
}

window.addEventListener("pagehide", () => browserSession?.close(true))
window.addEventListener("pageshow", (event) => {
  if (event.persisted) browserSession?.restore()
})

const pair = new URLSearchParams(window.location.hash.slice(1)).get("pair")
if (pair) {
  history.replaceState(null, "", window.location.pathname + window.location.search)
  void connect(
    OpenCode.make({ baseUrl: window.location.origin })
      .server.connect({ code: pair })
      .then((result) => result.token),
  )
}

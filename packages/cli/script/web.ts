import path from "node:path"

export async function buildWebAssets() {
  const root = path.resolve(import.meta.dirname, "../web")
  const result = await Bun.build({
    entrypoints: [path.join(root, "app.ts"), path.join(root, "style.css")],
    target: "browser",
    format: "esm",
    minify: true,
    naming: "[name].[ext]",
  })
  const licenses = await Promise.all(
    [import.meta.resolve("@xterm/xterm"), import.meta.resolve("@xterm/addon-fit")].map((entry) =>
      Bun.file(new URL("../LICENSE", entry)).text(),
    ),
  )
  return [
    ["index.html", new Uint8Array(await Bun.file(path.join(root, "index.html")).arrayBuffer())] as const,
    ["assets/terminal-licenses.txt", new TextEncoder().encode(licenses.join("\n\n"))] as const,
    ...(await Promise.all(
      result.outputs.map(
        async (asset) => [`assets/${path.basename(asset.path)}`, new Uint8Array(await asset.arrayBuffer())] as const,
      ),
    )),
  ]
}

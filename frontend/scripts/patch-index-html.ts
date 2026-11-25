const file = 'dist/index.html'
const source = await Bun.file(file).text()
const patched = source
  .replaceAll('="/__ASSETS_PREFIX__', '="__ASSETS_PREFIX__')
  .replaceAll("='/__ASSETS_PREFIX__", "='__ASSETS_PREFIX__")
await Bun.write(file, patched)

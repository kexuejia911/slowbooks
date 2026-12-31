// Node 24.24.0 fixes a crash during SQLite reload. Node 26 needs the JSON.parse
// security fix in 26.15.1 (CVE-2026-143945). Only accept stable LTS lines.
export const minimumNode = '24.24.0'
const minimums = [minimumNode, '26.15.1']
export const nodeRange = minimums.map((version) => '^' + version).join(' || ')

export function supportsNode(version: string) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) return false
  const [major, minor, patch] = version.split('.').map(Number)
  return minimums.some((minimum) => {
    const [line, minMinor, minPatch] = minimum.split('.').map(Number)
    return major === line && (minor > minMinor || (minor === minMinor && patch >= minPatch))
  })
}

if (!supportsNode(process.versions.node))
  throw Error(`SlowBooks requires Node.js ${nodeRange}. Running ${process.version}.`)

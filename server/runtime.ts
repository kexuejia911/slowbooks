// Older Node builds can crash while SQLite reloads the last committed ledger after a failed write.
export const minimumNode = '24.24.0'

export function supportsNode(version: string) {
  const [release, prerelease] = version.split('-')
  const actual = release.split('.').map(Number)
  const minimum = minimumNode.split('.').map(Number)
  for (const [i, required] of minimum.entries()) {
    if (actual[i] !== required) return actual[i] > required
  }
  return !prerelease
}

if (!supportsNode(process.versions.node))
  throw Error(`SlowBooks requires Node.js >=${minimumNode}. Running ${process.version}.`)

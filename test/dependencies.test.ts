import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'

// Exercise the actual shell branches with a private PATH and a fake system tree.
// Neither sudo nor any host package manager is reachable in these tests.
function machine(t: TestContext, distro = 'ubuntu') {
  const home = mkdtempSync(join(tmpdir(), 'slowbooks-host-'))
  t.after(() => rmSync(home, { recursive: true, force: true }))
  const path = (name: string) => join(home, name)
  const read = (name: string) => readFileSync(path(name), 'utf8')
  for (const name of [
    'bin',
    'etc/apt/sources.list.d',
    'etc/yum.repos.d',
    'run/systemd/system',
    'var/run',
    'available',
  ]) {
    mkdirSync(path(name), { recursive: true })
  }
  for (const tool of [
    'cp',
    'mkdir',
    'mktemp',
    'grep',
    'rm',
    'touch',
    'ln',
    'mv',
    'dirname',
    'cmp',
    'tar',
  ]) {
    const full = existsSync('/bin/' + tool) ? '/bin/' + tool : '/usr/bin/' + tool
    symlinkSync(full, path('bin/' + tool))
  }
  writeFileSync(path('etc/os-release'), 'ID=' + distro + '\nVERSION_CODENAME=noble\n')
  writeFileSync(path('calls'), '')
  function stub(name: string, body: string, installed = true) {
    writeFileSync(
      path((installed ? 'bin/' : 'available/') + name),
      '#!/bin/sh\necho "' + name + ' $*" >> "$HOME/calls"\n' + body + '\n',
      { mode: 0o700 },
    )
  }
  function enable(name: string) {
    symlinkSync(path('available/' + name), path('bin/' + name))
  }
  stub('uname', 'if [ "$1" = "-s" ]; then echo "$KERNEL"; else echo test; fi')
  stub(
    'sudo',
    `
    if [ "$1" = "-v" ]; then exit 0; fi
    if [ "$1" = "--preserve-env=SLOWBOOKS_DOMAIN,SLOWBOOKS_PORT,SLOWBOOKS_ENV_FILE" ]; then
      shift 4; export PERMITTED=1; exec docker "$@"
    fi
    exec "$@"`,
  )
  stub('dpkg', 'echo amd64')
  stub('dpkg-query', 'echo "$PACKAGE_STATE"')
  stub(
    'systemctl',
    `
    case "$1" in
      start|enable) touch running ;;
      is-active) test -e running ;;
    esac`,
  )
  stub(
    'install',
    `
    case "$1" in
      -d) mkdir -p "$4" ;;
      -m) cp "$3" "$4" ;;
    esac`,
  )
  stub('curl', 'for arg do :; done; echo fixture > "$arg"', false)
  stub('unzip', 'exit 0', false)
  stub('sha256sum', 'exit 0', false)
  stub('sleep', 'exit 0')
  stub('colima', 'touch running', false)
  stub(
    'docker',
    `
    if [ "$1" = "--context" ]; then target=$2; shift 2; fi
    case "$*" in
      'context ls '*) echo "$CONTEXTS" ;;
      'desktop version') test -e desktop ;;
      'desktop start --detach') touch running ;;
      'compose ps --all --quiet slowbooks') echo 123456abcdef ;;
      'cp 123456abcdef:/app/data/slowbooks.sqlite -') tar -cf - ledger.sqlite ;;
      'context show') echo "\${CONTEXT:-default}" ;;
      'info --format {{.ID}}') echo "\${ENGINE:-fixture-engine}" ;;
      'info') test -e running && { test -z "$TARGET" || test "$target" = "$TARGET"; } && { test -z "$DENY" || test "$PERMITTED" = 1; } ;;
      'compose version') test -e compose || test -x .docker/cli-plugins/docker-compose ;;
      'buildx version') test -e buildx || test -x .docker/cli-plugins/docker-buildx ;;
      *) exit 1 ;;
    esac`,
    false,
  )
  const packages = `
    if [ "$1" = "--prefix" ]; then echo "$HOME"; exit; fi
    if [ -n "$BROKEN" ]; then exit 7; fi
    for pkg do
      case "$pkg" in
        docker-ce-cli|docker) cp available/docker bin/docker ;;
        coreutils) cp available/sha256sum bin/sha256sum ;;
        curl|unzip|colima) cp "available/$pkg" "bin/$pkg" ;;
        docker-compose-plugin|docker-compose-v2) touch compose ;;
        docker-buildx-plugin) touch buildx ;;
        docker-compose|docker-buildx) cp available/docker "bin/$pkg" ;;
      esac
    done`
  stub('apt-get', packages)
  stub('dnf', packages)
  stub('brew', packages)
  const script = readFileSync('dependencies.sh', 'utf8')
    .replaceAll('/etc/', home + '/etc/')
    .replaceAll('/run/systemd/', home + '/run/systemd/')
    .replaceAll('/mnt/wsl/', home + '/mnt/wsl/')
    .replace('dirs=(/Applications)', 'dirs=("' + home + '/Applications")')
    .replaceAll('"/Applications/', '"' + home + '/Applications/')
    .replaceAll('/opt/docker-desktop', home + '/opt/docker-desktop')
    .replaceAll('/mnt/c/', home + '/mnt/c/')
    .replaceAll('-S /var/run/docker.sock', '-e ' + home + '/var/run/docker.sock')
    .replaceAll('EUID', '1000')
  function run(input: string, env: Record<string, string> = {}, task = 'ensure_docker') {
    const result = spawnSync(
      '/bin/bash',
      [
        '-c',
        `
      set -euo pipefail
      umask 077
      prompt(){ printf '%s' "$2"; }
      say(){ echo "$2"; }
      fail(){ echo "$2" >&2; exit 1; }
      ${script}
      ${task}
      echo READY
      `,
      ],
      {
        cwd: home,
        env: { PATH: path('bin'), HOME: home, TMPDIR: home, KERNEL: 'Linux', ...env },
        input,
        encoding: 'utf8',
        timeout: 5000,
      },
    )
    if (result.error) throw result.error
    return { status: result.status, log: result.stdout + result.stderr, calls: read('calls') }
  }
  return { path, run, enable, read, stub }
}

for (const distro of ['ubuntu', 'debian', 'fedora', 'rhel', 'centos']) {
  test(
    distro + ' provisions open-source engine and plugins, then reuses a ready installation',
    (t) => {
      const { run, read } = machine(t, distro)
      const first = run('y\ny\n', {}, 'ensure_tools archive; ensure_docker')
      assert.equal(first.status, 0, first.log + first.calls)
      assert.match(first.log, /READY/)
      assert.match(first.calls, /install .*curl unzip coreutils ca-certificates/)
      assert.match(
        first.calls,
        /docker-ce docker-ce-cli containerd.io docker-compose-plugin docker-buildx-plugin/,
      )
      assert.match(first.calls, /systemctl enable --now docker/)
      assert.ok(first.calls.includes('https://download.docker.com/linux/' + distro + '/'))
      assert.doesNotMatch(
        first.calls,
        /chmod|usermod|docker-desktop|--allow-unauthenticated|--allowerasing/,
      )
      if (distro === 'ubuntu' || distro === 'debian') {
        assert.match(
          read('etc/apt/sources.list.d/docker.sources'),
          /Suites: noble\nComponents: stable\nArchitectures: amd64\nSigned-By: .*docker.asc/,
        )
      } else assert.equal(read('etc/yum.repos.d/docker-ce.repo'), 'fixture\n')
      const again = run('\n')
      assert.equal(again.status, 0, again.log)
      assert.doesNotMatch(
        again.calls.slice(first.calls.length),
        /sudo |apt-get |dnf |brew |systemctl /,
      )
    },
  )
}

test('no consent, no changes, and a failed package installation stops setup', (t) => {
  const { run, enable } = machine(t)
  enable('curl')
  const canceled = run('\n')
  assert.equal(canceled.status, 0)
  assert.doesNotMatch(canceled.log, /READY/)
  assert.doesNotMatch(canceled.calls, /sudo |curl |apt-get |dnf |systemctl /)
  const failure = run('y\n', { BROKEN: 'yes' })
  assert.equal(failure.status, 7)
  assert.doesNotMatch(failure.log, /READY/)
  assert.doesNotMatch(failure.calls, /systemctl enable/)
})

test('macOS uses Homebrew formulae, links only missing plugins and starts Colima', (t) => {
  const { run } = machine(t)
  const result = run('y\n', { KERNEL: 'Darwin' })
  assert.equal(result.status, 0, result.log + result.calls)
  assert.match(result.log, /READY/)
  assert.match(result.calls, /brew install --formula docker docker-compose docker-buildx colima/)
  assert.match(result.calls, /colima start --activate=false/)
  assert.doesNotMatch(result.calls, /sudo |--cask|docker-desktop|apt-get |dnf /)
})

test('Ubuntu docker.io keeps its engine and adds only a missing distribution plugin', (t) => {
  const { run, enable, path } = machine(t)
  enable('docker')
  for (const name of ['running', 'buildx']) writeFileSync(path(name), '')
  const result = run('\ny\n', { PACKAGE_STATE: 'installed' })
  assert.equal(result.status, 0, result.log)
  assert.match(result.calls, /apt-get install .*docker-compose-v2/)
  assert.doesNotMatch(result.calls, /docker-ce|download.docker.com|systemctl enable/)
})

test('WSL integration and custom Docker contexts do not trigger local engine changes', (t) => {
  const { run, enable, path } = machine(t)
  mkdirSync(path('mnt/wsl/docker-desktop'), { recursive: true })
  const wsl = run('q\n', { WSL_DISTRO_NAME: 'Ubuntu' })
  assert.match(wsl.log, /WSL/)
  enable('docker')
  const remote = run('q\n', { CONTEXT: 'production' })
  assert.doesNotMatch(remote.calls, /sudo |apt-get |systemctl |brew /)
})

test('start an existing daemon and request session-only sudo when the local socket is inaccessible', (t) => {
  const { run, enable, path } = machine(t)
  enable('docker')
  for (const name of ['compose', 'buildx', 'var/run/docker.sock']) writeFileSync(path(name), '')
  writeFileSync(path('ledger.sqlite'), 'fixture')
  const result = run(
    '\ny\ny\n',
    { DENY: 'yes' },
    'ensure_docker; copy_stopped_ledger copy.sqlite "${docker_cli[@]}" compose',
  )
  assert.equal(readFileSync(path('copy.sqlite'), 'utf8'), 'fixture')
  assert.equal(result.status, 0, result.log + result.calls)
  assert.match(result.log, /READY/)
  assert.match(result.calls, /systemctl start docker/)
  assert.match(result.calls, /sudo .*docker --host unix:\/\/\/var\/run\/docker.sock info/)
  assert.doesNotMatch(result.calls, /apt-get |chmod |usermod /)
})

test('the user chooses a local context before any daemon probe and it stays pinned', (t) => {
  const { run, enable, path } = machine(t)
  enable('docker')
  for (const name of ['compose', 'buildx', 'running']) writeFileSync(path(name), '')
  const env = {
    KERNEL: 'Darwin',
    CONTEXT: 'colima',
    CONTEXTS: 'colima unix:///a\nremote ssh://example.org\nother unix:///b',
    TARGET: 'other',
  }
  const canceled = run('q\n', env)
  assert.equal(canceled.status, 0)
  assert.match(canceled.log, /Current Docker  colima[\s\S]+2  other/)
  assert.doesNotMatch(canceled.log, /remote|example.org/)
  assert.doesNotMatch(canceled.calls, / info|compose version|brew |open /)
  const selected = run('3\n2\n', env, 'ensure_docker; "${docker_cli[@]}" info')
  assert.equal(selected.status, 0, selected.log)
  assert.equal(selected.calls.match(/docker --context other info$/gm)?.length, 2)
  assert.doesNotMatch(selected.calls, /context use|--context colima|brew |open /)
})

test('macOS can launch the selected app with a bundled CLI and leaves other apps alone', (t) => {
  const { run, path, stub } = machine(t)
  const dir = 'Applications/Docker.app/Contents/Resources/bin'
  mkdirSync(path(dir), { recursive: true })
  mkdirSync(path('Applications/OrbStack.app'))
  symlinkSync(path('available/docker'), path(dir + '/docker'))
  for (const name of ['compose', 'buildx']) writeFileSync(path(name), '')
  stub('open', 'touch running')
  const result = run('\nd\n', { KERNEL: 'Darwin', CONTEXT: 'desktop-linux' })
  assert.equal(result.status, 0, result.log + result.calls)
  assert.match(
    result.log,
    /Found Docker CLI[\s\S]+Start Docker Desktop[\s\S]+Start OrbStack[\s\S]+READY/,
  )
  assert.match(result.calls, /open -g .*Docker.app/)
  assert.doesNotMatch(result.calls, /open .*OrbStack|brew |colima |context use/)
})

test('an unavailable Desktop never triggers Colima on cancel, failure or timeout', (t) => {
  const { run, path, stub } = machine(t)
  mkdirSync(path('Applications/Docker.app'), { recursive: true })
  stub('open', 'exit "${FAILURE:-0}"')
  const env = { KERNEL: 'Darwin' }
  const canceled = run('q\n', env)
  assert.doesNotMatch(canceled.calls, /open |brew |colima /)
  const failed = run('d\nq\n', { ...env, FAILURE: '1' })
  assert.match(failed.log, /Could not launch/)
  const timeout = run('d\nq\n', env)
  assert.equal(timeout.status, 0, timeout.log)
  assert.match(timeout.log, /Check the app window/)
  assert.doesNotMatch(timeout.calls, /brew |colima /)
})

test('recognizes alternate and rootless engines even before the Docker CLI is available', (t) => {
  const { run, stub } = machine(t)
  for (const name of ['orbctl', 'rdctl', 'podman', 'limactl', 'dockerd']) stub(name, 'exit 1')
  for (const KERNEL of ['Linux', 'Darwin']) {
    const result = run('q\n', { KERNEL })
    assert.equal(result.status, 0)
    assert.match(result.log, /OrbStack Rancher Desktop Podman Lima Docker Engine/)
    assert.doesNotMatch(result.calls, /sudo |apt-get |brew |colima |systemctl /)
  }
})

test('an explicit environment or inactive context blocks new engines and hides host secrets', (t) => {
  const { run, enable } = machine(t)
  enable('docker')
  const configs: Record<string, string>[] = [
    { DOCKER_HOST: 'ssh://private@example.org' },
    { DOCKER_CONTEXT: 'other' },
    { CONTEXTS: 'alt unix:///example.sock' },
    { CONTEXT: 'production' },
  ]
  for (const config of configs) {
    const result = run('\nq\n', { KERNEL: 'Darwin', ...config })
    assert.equal(result.status, 0, result.log)
    assert.doesNotMatch(result.log, /private|example.org|Set up Docker now/)
    assert.doesNotMatch(result.calls, /brew |open |colima |context use/)
  }
})

test('Docker Desktop CLI launch and existing Colima both require a user choice', (t) => {
  const { run, enable, path } = machine(t)
  enable('docker')
  enable('colima')
  for (const name of ['compose', 'buildx', 'desktop']) writeFileSync(path(name), '')
  const result = run('\nd\n', { KERNEL: 'Darwin' })
  assert.equal(result.status, 0, result.log)
  assert.match(result.log, /Start Docker Desktop[\s\S]+start Colima[\s\S]+READY/)
  assert.match(result.calls, /docker desktop start --detach/)
  assert.doesNotMatch(result.calls, /brew |colima start/)
})

test('a working engine reuses a bundled plugin only with consent', (t) => {
  const { run, path, enable } = machine(t)
  const dir = 'Applications/Docker.app/Contents/Resources/cli-plugins'
  mkdirSync(path(dir), { recursive: true })
  symlinkSync(path('available/docker'), path(dir + '/docker-compose'))
  enable('docker')
  for (const name of ['running', 'buildx']) writeFileSync(path(name), '')
  const env = { KERNEL: 'Darwin' }
  const cancel = run('\nn\n', env)
  assert.match(cancel.log, /Link existing plugin/)
  assert.ok(!existsSync(path('.docker/cli-plugins/docker-compose')))
  const result = run('\ny\n', env)
  assert.equal(result.status, 0, result.log + result.calls)
  assert.match(result.log, /READY/)
  assert.ok(existsSync(path('.docker/cli-plugins/docker-compose')))
  assert.ok(!existsSync(path('.docker/cli-plugins/docker-buildx')))
  assert.doesNotMatch(result.calls, /brew install|open |colima /)
})

test('an unconnected CLI offers manual retry before considering a fresh Colima installation', (t) => {
  const { run, enable } = machine(t)
  enable('docker')
  const result = run('\n\nq\n', { KERNEL: 'Darwin' })
  assert.match(result.log, /existing environment manually/)
  assert.doesNotMatch(result.calls, /brew |colima /)
})

test('launch options are available before probing a working default target', (t) => {
  const { run, path, enable, stub } = machine(t)
  enable('docker')
  for (const name of ['running', 'compose', 'buildx']) writeFileSync(path(name), '')
  mkdirSync(path('Applications/OrbStack.app'), { recursive: true })
  stub('open', 'exit 0')
  const result = run('s\no\n2\n', { KERNEL: 'Darwin', CONTEXTS: 'orbstack unix:///example.sock' })
  assert.equal(result.status, 0, result.log + result.calls)
  assert.match(result.calls, /open -g .*OrbStack.app[\s\S]+docker --context orbstack info/)
  assert.doesNotMatch(result.calls, /default info|brew |context use/)
})

test('missing remembered targets and environment overrides never silently fall back on Enter', (t) => {
  const { path, enable, run } = machine(t)
  enable('docker')
  writeFileSync(path('.slowbooks-docker'), 'colima fixture-engine\n')
  const overrides: Record<string, string>[] = [
    {},
    { DOCKER_CONTEXT: 'other' },
    { DOCKER_HOST: 'ssh://private@example.org' },
  ]
  for (const override of overrides) {
    const result = run('\nq\n', override)
    assert.equal(result.status, 0, result.log)
    assert.match(result.log, /previous environment is unavailable/)
    assert.doesNotMatch(result.log, /private|example.org|READY/)
    assert.doesNotMatch(result.calls, / info|brew |sudo |context use/)
  }
})

test('matching DOCKER_CONTEXT is remembered by name and DOCKER_HOST values stay private', (t) => {
  const { path, enable, run, read } = machine(t)
  enable('docker')
  for (const name of ['compose', 'buildx', 'running']) writeFileSync(path(name), '')
  const task = 'ensure_docker; save_docker_target'
  const initial = run('\n', { DOCKER_CONTEXT: 'test-context' }, task)
  assert.equal(initial.status, 0, initial.log)
  assert.equal(read('.slowbooks-docker'), 'test-context fixture-engine\n')
  const host = run('1\n', { DOCKER_HOST: 'ssh://private@example.org' }, task)
  assert.equal(host.status, 0, host.log)
  assert.equal(read('.slowbooks-docker'), '@host fixture-engine\n')
  assert.doesNotMatch(host.log + host.calls, /private|example.org/)
  const changed = run(
    '\nn\n',
    { DOCKER_HOST: 'ssh://other@example.org', ENGINE: 'other-engine' },
    task,
  )
  assert.equal(changed.status, 0, changed.log)
  assert.match(changed.log, /does not match the last deployment/)
  assert.doesNotMatch(changed.log, /READY/)
  assert.equal(read('.slowbooks-docker'), '@host fixture-engine\n')
})

test('a symlink or malformed Docker preference stops setup before running Docker', (t) => {
  const { path, enable, run } = machine(t)
  enable('docker')
  writeFileSync(path('.slowbooks-docker'), '$(touch unsafe)\n')
  assert.equal(run('\n').status, 1)
  assert.ok(!existsSync(path('unsafe')))
  rmSync(path('.slowbooks-docker'))
  symlinkSync(path('calls'), path('.slowbooks-docker'))
  const result = run('\n')
  assert.equal(result.status, 1)
  assert.match(result.log, /Cannot safely read/)
  assert.doesNotMatch(result.calls, /docker /)
})

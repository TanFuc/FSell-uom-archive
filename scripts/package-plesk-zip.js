'use strict'

const { spawnSync } = require('node:child_process')
const {
  copyFileSync,
  cpSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} = require('node:fs')
const { createRequire } = require('node:module')
const { tmpdir } = require('node:os')
const path = require('node:path')

const workspace = path.resolve(__dirname, '..')
const releaseDir = path.join(workspace, 'release')
const engine = 'libquery_engine-debian-openssl-3.0.x.so.node'

function run(command, args, cwd, capture = false) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(' ')} failed (${result.status ?? result.signal})`)
  return result.stdout
}

function copy(source, destination) {
  mkdirSync(path.dirname(destination), { recursive: true })
  cpSync(source, destination, { recursive: true })
}

function copyBuildInputs(build) {
  const files = run(
    'git',
    [
      'ls-files',
      '-z',
      '--cached',
      '--others',
      '--exclude-standard',
      '--',
      'backend',
      'frontend',
      'deploy-plesk.js',
    ],
    workspace,
    true,
  )
  for (const file of new Set(files.split('\0').filter(Boolean))) {
    if (path.basename(file).startsWith('.env')) continue
    const source = path.join(workspace, file)
    if (existsSync(source)) {
      const destination = path.join(build, file)
      mkdirSync(path.dirname(destination), { recursive: true })
      copyFileSync(source, destination)
    }
  }
}

function stagePassengerApp(source, destination, app) {
  copy(path.join(source, `passenger-${app}.js`), path.join(destination, `passenger-${app}.js`))
  copy(path.join(source, 'public', '.htaccess'), path.join(destination, 'public', '.htaccess'))
  mkdirSync(path.join(destination, 'tmp'))
  writeFileSync(path.join(destination, 'tmp', 'restart.txt'), `${new Date().toISOString()}\n`)
  writeFileSync(path.join(destination, '.node-version'), '24\n')
}

function stageBackend(buildBackend, backend) {
  for (const file of [
    'package.json',
    'package-lock.json',
    'prisma/schema.prisma',
    'prisma/migrations',
  ]) {
    copy(path.join(buildBackend, file), path.join(backend, file))
  }
  run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], backend)

  // @prisma/client's optional peer can keep the Prisma CLI in a production install.
  for (const name of ['prisma', '@prisma/engines', '@prisma/fetch-engine']) {
    rmSync(path.join(backend, 'node_modules', name), { recursive: true, force: true })
  }
  const client = path.join(backend, 'node_modules', '.prisma', 'client')
  copy(path.join(buildBackend, 'node_modules', '.prisma', 'client'), client)
  for (const file of readdirSync(client)) {
    if (/^(libquery_engine-|query-engine-|query_engine-)/.test(file) && file !== engine) {
      rmSync(path.join(client, file))
    }
  }
  require(path.join(client, engine))
  const load = createRequire(path.join(backend, 'package.json'))
  load('@prisma/client')
  load('sharp')

  const dist = path.join(buildBackend, 'dist')
  const nested = existsSync(path.join(dist, 'src', 'main.js'))
  const runtime = nested ? path.join(dist, 'src') : dist
  if (!existsSync(path.join(runtime, 'main.js'))) throw new Error('Missing NestJS entry point')
  cpSync(runtime, path.join(backend, 'dist', ...(nested ? ['src'] : [])), {
    recursive: true,
    filter: (file) => !/\.(?:map|d\.ts|tsbuildinfo)$/.test(file),
  })
  stagePassengerApp(buildBackend, backend, 'backend')
}

function stageFrontend(buildFrontend, frontend) {
  const source = path.join(buildFrontend, '.next', 'standalone')
  const destination = path.join(frontend, '.next', 'standalone')
  for (const file of ['server.js', '.next/BUILD_ID', '.next/static', 'node_modules/@next/env']) {
    if (!existsSync(path.join(source, file))) throw new Error(`Missing standalone output: ${file}`)
  }
  cpSync(source, destination, {
    recursive: true,
    verbatimSymlinks: true,
    filter(file) {
      const relative = path.relative(source, file)
      return (
        relative !== path.join('public', '_next') &&
        relative !== path.join('public', '.htaccess') &&
        !relative.split(path.sep).some((segment) => segment.startsWith('.env')) &&
        !relative.endsWith('.nft.json')
      )
    },
  })
  createRequire(path.join(destination, 'server.js'))('sharp')
  stagePassengerApp(buildFrontend, frontend, 'frontend')
}

function zip(archiver, entries, target) {
  return new Promise((resolve, reject) => {
    const archive = archiver('zip', { zlib: { level: 6 } })
    const output = createWriteStream(target)
    output.once('close', resolve)
    output.once('error', reject)
    archive.once('error', reject)
    archive.once('warning', reject)
    archive.pipe(output)
    for (const [source, prefix] of entries) {
      archive.directory(source, prefix, (entry) => {
        const segments = entry.name.split('/')
        if (segments.some((segment) => segment === '.bin' || segment.startsWith('.env')))
          return false
        if (/@img\/sharp-(?:libvips-)?linuxmusl-/.test(entry.name)) return false
        if (entry.name === 'node_modules/.package-lock.json') return false
        if (entry.name.startsWith('node_modules/') && /\.(?:d\.[cm]?ts|map)$/.test(entry.name))
          return false
        return entry
      })
    }
    archive.finalize().catch(reject)
  })
}

async function main() {
  const { glibcVersionRuntime } = process.report.getReport().header
  if (
    process.platform !== 'linux' ||
    process.arch !== 'x64' ||
    !glibcVersionRuntime ||
    !process.versions.openssl.startsWith('3.') ||
    !process.version.startsWith('v24.')
  ) {
    throw new Error(
      'Run the Plesk build on Linux x64 (glibc, OpenSSL 3) with Node.js 24. On Windows, use WSL.',
    )
  }

  const work = mkdtempSync(path.join(tmpdir(), 'uom-plesk-'))
  let output
  try {
    const build = path.join(work, 'build')
    const buildBackend = path.join(build, 'backend')
    const buildFrontend = path.join(build, 'frontend')
    copyBuildInputs(build)
    for (const app of [buildBackend, buildFrontend]) {
      run('npm', ['ci', '--include=dev', '--ignore-scripts', '--no-audit', '--no-fund'], app)
    }
    run(process.execPath, ['node_modules/prisma/build/index.js', 'generate'], buildBackend)
    run(process.execPath, ['deploy-plesk.js'], build)

    const backend = path.join(work, 'api.uomarchive.com')
    const frontend = path.join(work, 'uomarchive.com')
    stageBackend(buildBackend, backend)
    stageFrontend(buildFrontend, frontend)

    const archiver = createRequire(path.join(buildBackend, 'package.json'))('archiver')
    const packages = [
      ['api.uomarchive.com.zip', [[backend, false]]],
      ['uomarchive.com.zip', [[frontend, false]]],
      [
        'uomarchive-plesk-all.zip',
        [
          [backend, path.basename(backend)],
          [frontend, path.basename(frontend)],
        ],
      ],
    ]
    mkdirSync(releaseDir, { recursive: true })
    output = mkdtempSync(path.join(releaseDir, '.build-'))
    for (const [name, entries] of packages) await zip(archiver, entries, path.join(output, name))
    for (const [name] of packages) {
      const artifact = path.join(releaseDir, name)
      renameSync(path.join(output, name), artifact)
      console.log(`Created ${artifact}`)
    }
  } finally {
    if (output) rmSync(output, { recursive: true, force: true })
    rmSync(work, { recursive: true, force: true })
  }
}

main().catch((error) => {
  console.error('Plesk packaging failed:', error)
  process.exitCode = 1
})

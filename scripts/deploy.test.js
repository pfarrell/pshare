// Runs `make deploy` and the deploy scripts in a throwaway copy of the repo.
// Nothing here can reach a server: ssh, rsync, npm and nvm are stubs, HOME is
// a temp directory, and DEPLOY_HOST is always deploy.invalid.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const copied = ['Makefile', '.nvmrc', 'scripts/full-deploy.sh', 'scripts/deploy.sh', 'server/scripts/deploy.sh'];

let tmp, checkout, log;

function file(relative, content) {
  const target = path.join(tmp, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
}

function stub(relative, body) {
  chmodSync(file(relative, `#!/bin/bash\n${body}\n`), 0o755);
}

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'pshare-deploy-'));
  checkout = path.join(tmp, 'checkout');
  log = file('log', '');

  for (const name of copied) {
    const target = path.join(checkout, name);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(repo, name), target);
    chmodSync(target, 0o755);
  }

  stub('stubs/ssh', `echo "ssh $*" >>"$LOG"
if [[ -n "$NO_SERVER_ENV" && "$*" == *"test -f"*"/shared/.env"* ]]; then exit 1; fi`);
  stub('stubs/rsync', `echo "rsync $*" >>"$LOG"
if [[ -n "$FAIL_RSYNC" && "$*" == *"$FAIL_RSYNC"* ]]; then exit 1; fi`);

  // The node and npm that nvm selects. Any other npm on PATH fails.
  stub('nvm-bin/node', `if [[ "$1" == -v ]]; then echo v22.0.0-stub; else exec "${process.execPath}" "$@"; fi`);
  stub('nvm-bin/npm', `echo "npm $* [$(basename "$PWD")]" >>"$LOG"
if [[ "$* [$(basename "$PWD")]" == "run build [checkout]" ]]; then echo "frontend build NODE_ENV=$NODE_ENV" >>"$LOG"; fi
if [[ -n "$FAIL_NPM" && "$* [$(basename "$PWD")]" == "$FAIL_NPM" ]]; then exit 1; fi
if [[ "$*" == "run full-deploy" ]]; then exec ./scripts/full-deploy.sh; fi`);
  stub('wrong-bin/npm', 'echo "wrong npm $*" >>"$LOG"; exit 1');
  stub('wrong-bin/node', 'echo v0.0.0-wrong');

  file('nvm/nvm.sh', `nvm() {
  echo "nvm $* [$(cat .nvmrc)]" >>"$LOG"
  export NVM_BIN="${tmp}/nvm-bin"
}
`);
  file('home/.claude/skills/check-deploy/stamp-version.cjs', '');
  stub('checkout/server/node_modules/.bin/tsc', 'exit 0');
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function run(command, args, { env = {}, extraPath = [] } = {}) {
  const result = spawnSync(command, args, {
    cwd: checkout,
    input: '',
    encoding: 'utf8',
    timeout: 20000,
    env: {
      PATH: [...extraPath, path.join(tmp, 'wrong-bin'), path.join(tmp, 'stubs'), '/usr/bin', '/bin'].join(':'),
      HOME: path.join(tmp, 'home'),
      NVM_DIR: path.join(tmp, 'nvm'),
      LOG: log,
      DEPLOY_HOST: 'deploy.invalid',
      ...env,
    },
  });
  const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean);
  return { status: result.status, output: result.stdout + result.stderr, calls };
}

const makeDeploy = (env) => run('make', ['deploy'], { env });

// What `npm run full-deploy` runs by hand: both deploy scripts, without make.
const handDeploy = () => run('./scripts/full-deploy.sh', [], { extraPath: [path.join(tmp, 'nvm-bin')] });

const remote = (calls) => calls.filter((c) => c.startsWith('ssh ') || c.startsWith('rsync '));
const position = (calls, text) => {
  const i = calls.findIndex((c) => c.includes(text));
  expect(i, `no call containing "${text}"`).toBeGreaterThanOrEqual(0);
  return i;
};

describe('make deploy', () => {
  it('installs both layers, then deploys backend before frontend', () => {
    const { status, output, calls } = makeDeploy();

    expect(status, output).toBe(0);
    const order = [
      'nvm install [22]',
      'npm ci --include=dev [checkout]',
      'npm ci --include=dev [server]',
      'npm run full-deploy',
      'npm run build [checkout]',
      'test -f /var/www/bemused-node/shared/.env',
      'mkdir -p /var/www/bemused-node/releases/',
      'dist src package.json',
      'node scripts/run-migrations.js',
      'sudo systemctl restart bemused-api',
      'sudo systemctl restart bemused-queue-worker',
      ':/var/www/bemused/shared/public/frontend/',
    ].map((text) => position(calls, text));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('uses the node nvm selects, not the one already on PATH', () => {
    const { output, calls } = makeDeploy();

    expect(output).toContain('v22.0.0-stub');
    expect(calls.join('\n')).not.toContain('wrong npm');
  });

  it('sends every remote call to DEPLOY_HOST', () => {
    const calls = remote(makeDeploy().calls);

    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call).toContain('pfarrell@deploy.invalid');
      expect(call).not.toContain('patf.com');
    }
  });

  it('runs every ssh, and rsync\'s ssh, in batch mode so that none can prompt', () => {
    const calls = remote(makeDeploy().calls);

    expect(calls.filter((c) => c.startsWith('rsync '))).toHaveLength(2);
    for (const call of calls) {
      expect(call).toMatch(/^(ssh|rsync .* -e ssh) -o BatchMode=yes -p 10022 /);
    }
  });

  it('leaves ssh free to prompt when the deploy scripts are run by hand', () => {
    const { status, output, calls } = handDeploy();

    expect(status, output).toBe(0);
    expect(remote(calls).filter((c) => c.startsWith('rsync '))).toHaveLength(2);
    expect(calls.join('\n')).not.toContain('BatchMode');
  });

  it('reports just the host name, with no https link, for a host other than patf.com', () => {
    const { output } = makeDeploy();

    expect(output).toContain('API should be available at: deploy.invalid\n');
    expect(output).toContain('Frontend should be available at: deploy.invalid\n');
    expect(output).not.toContain('https://deploy.invalid');
  });

  it('fails before touching the server when it has no shared/.env', () => {
    const { status, output, calls } = makeDeploy({ NO_SERVER_ENV: '1' });

    expect(status).not.toBe(0);
    expect(output).toContain('ERROR: /var/www/bemused-node/shared/.env');
    expect(remote(calls)).toHaveLength(1);
    expect(remote(calls)[0]).toContain('test -f');
  });

  it('checks the frontend with the same production build it ships', () => {
    const { calls } = makeDeploy({ NODE_ENV: 'development' });

    expect(calls.filter((c) => c.startsWith('frontend build'))).toEqual([
      'frontend build NODE_ENV=production',
      'frontend build NODE_ENV=production',
    ]);
  });

  it('changes nothing remote when the frontend does not build', () => {
    const { status, calls } = makeDeploy({ FAIL_NPM: 'run build [checkout]' });

    expect(status).not.toBe(0);
    expect(remote(calls)).toEqual([]);
  });

  it.each(['ci --include=dev [checkout]', 'ci --include=dev [server]', 'run build [server]'])(
    'stops when npm %s fails',
    (FAIL_NPM) => {
      const { status, calls } = makeDeploy({ FAIL_NPM });

      expect(status).not.toBe(0);
      expect(remote(calls)).toEqual([]);
    },
  );

  it('stops before migrating when the upload fails', () => {
    const { status, calls } = makeDeploy({ FAIL_RSYNC: 'dist src' });

    expect(status).not.toBe(0);
    expect(calls.join('\n')).not.toMatch(/run-migrations|systemctl|shared\/public\/frontend/);
  });

  it('fails when only the frontend upload fails', () => {
    const { status } = makeDeploy({ FAIL_RSYNC: 'shared/public/frontend' });

    expect(status).not.toBe(0);
  });
});

describe('deploy settings', () => {
  const read = (name) => readFileSync(path.join(repo, name), 'utf8');

  it('defaults both layers to patf.com', () => {
    for (const name of ['scripts/deploy.sh', 'server/scripts/deploy.sh']) {
      expect(read(name)).toContain('REMOTE_HOST="${DEPLOY_HOST:-patf.com}"');
    }
  });

  // The scripts are never run against patf.com, not even with stubs, so only
  // the lines that choose and print the address are run here.
  it.each([
    ['scripts/deploy.sh', 'https://patf.com/pshare/app'],
    ['server/scripts/deploy.sh', 'https://patf.com/pshare/api'],
  ])('%s reports an https link for patf.com', (name, link) => {
    const lines = read(name).split('\n').filter((l) => /ADDRESS/.test(l));
    const { stdout } = spawnSync('bash', ['-c', ['REMOTE_HOST=patf.com', ...lines].join('\n')], { encoding: 'utf8' });

    expect(stdout).toContain(`available at: ${link}\n`);
  });

  it('takes the node version for CI from .nvmrc', () => {
    expect(read('.nvmrc').trim()).toBe('22');
    expect(read('.github/workflows/ci.yml')).toContain("node-version-file: '.nvmrc'");
  });
});

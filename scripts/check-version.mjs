#!/usr/bin/env node
/**
 * Release version guard. Fails (exit 1) when the app version is inconsistent.
 *
 *   node scripts/check-version.mjs                 # check the working tree
 *   node scripts/check-version.mjs --tag v1.2.1    # also require the tag to match
 *   node scripts/check-version.mjs --ref <commit>  # check files as committed at <commit>
 *
 * Runs automatically from .githooks/pre-push (enable once per clone with
 * `git config core.hooksPath .githooks`) and from build-releases.sh.
 *
 * Background: v1.1.0 and v1.2.0 shipped JS bundles that reported the previous version,
 * because app.json was bumped without the bundle being rebuilt. The app now reads its
 * version from the installed APK (CURRENT_APP_VERSION in src/utils/updateChecker.ts);
 * this script keeps every declared version in step and blocks regressions.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const tag = argValue('--tag');
const ref = argValue('--ref');

const errors = [];
const fail = (msg) => errors.push(msg);

function git(...gitArgs) {
  return execFileSync('git', gitArgs, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
}

/** Reads a repo file from disk, or as committed at --ref. Returns null when missing. */
function readRepoFile(path) {
  try {
    return ref ? git('show', `${ref}:${path}`) : readFileSync(join(ROOT, path), 'utf8');
  } catch {
    return null;
  }
}

function readJson(path) {
  const text = readRepoFile(path);
  if (text == null) return null;
  try {
    return JSON.parse(text);
  } catch (e) {
    fail(`${path} is not valid JSON: ${e.message}`);
    return null;
  }
}

const SEMVER = /^\d+\.\d+\.\d+$/;
function compareSemver(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

// 1. app.json is the single source of truth.
const app = readJson('app.json');
const version = app?.expo?.version;
const versionCode = app?.expo?.android?.versionCode;
if (typeof version !== 'string' || !SEMVER.test(version)) {
  fail(`app.json expo.version must be X.Y.Z, got ${JSON.stringify(version)}`);
}
if (!Number.isInteger(versionCode) || versionCode < 1) {
  fail(`app.json expo.android.versionCode must be a positive integer, got ${JSON.stringify(versionCode)}`);
}

// 2. Every other declared version must match it.
const pkg = readJson('package.json');
if (pkg && pkg.version !== version) {
  fail(`package.json version ${pkg.version} != app.json ${version}`);
}
const lock = readJson('package-lock.json');
if (lock) {
  if (lock.version !== version) fail(`package-lock.json version ${lock.version} != app.json ${version}`);
  const rootPkg = lock.packages?.[''];
  if (rootPkg && rootPkg.version !== version) {
    fail(`package-lock.json packages[""].version ${rootPkg.version} != app.json ${version}`);
  }
}

// 3. A release tag must name exactly this version.
if (tag !== undefined) {
  if (tag !== `v${version}`) fail(`tag ${tag} does not match app.json version v${version}`);
}

// 4. Version and versionCode must move forward relative to the previous release tag.
if (typeof version === 'string' && SEMVER.test(version) && Number.isInteger(versionCode)) {
  let tags = [];
  try {
    tags = git('tag', '--list', 'v*').split('\n').map((t) => t.trim()).filter(Boolean);
  } catch {
    // not a git checkout (e.g. source archive): skip history checks
  }
  const previous = tags
    .map((t) => ({ t, v: t.replace(/^v/, '').split('-')[0] }))
    .filter(({ v }) => SEMVER.test(v) && compareSemver(v, version) < 0)
    .sort((a, b) => compareSemver(b.v, a.v))[0];
  if (previous) {
    let prevCode = null;
    try {
      prevCode = JSON.parse(git('show', `${previous.t}:app.json`))?.expo?.android?.versionCode ?? null;
    } catch {
      // older tags predate expo.android.versionCode
    }
    if (Number.isInteger(prevCode) && versionCode <= prevCode) {
      fail(`versionCode ${versionCode} must be greater than ${prevCode} (from ${previous.t})`);
    }
  }
  const sameVersionTag = tags.find((t) => t === `v${version}`);
  if (sameVersionTag && !ref && tag === undefined) {
    // Working-tree check after the tag exists: make sure we are not about to change a released version.
    try {
      const tagged = JSON.parse(git('show', `${sameVersionTag}:app.json`));
      if (tagged?.expo?.android?.versionCode !== undefined && tagged.expo.android.versionCode !== versionCode) {
        fail(`v${version} is already tagged with versionCode ${tagged.expo.android.versionCode}; bump the version instead of changing it`);
      }
    } catch {
      // ignore
    }
  }
}

// 5. Code must show and compare the installed APK's version, never app.json's directly.
const ALLOWED = new Set(['src/utils/updateChecker.ts']);
const FORBIDDEN = [
  { re: /\bexpo\.version\b/, why: 'reads app.json version (baked into the JS bundle at build time)' },
  { re: /\bnativeApplicationVersion\b/, why: 'reads the native version directly' },
];
function listSourceFiles() {
  if (ref) {
    return git('ls-tree', '-r', '--name-only', ref, '--', 'src')
      .split('\n')
      .filter((f) => /\.(ts|tsx|js|jsx)$/.test(f));
  }
  const out = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.(ts|tsx|js|jsx)$/.test(name)) out.push(relative(ROOT, full).split('\\').join('/'));
    }
  };
  if (existsSync(join(ROOT, 'src'))) walk(join(ROOT, 'src'));
  return out;
}
for (const file of listSourceFiles()) {
  if (ALLOWED.has(file) || file.includes('__tests__')) continue;
  const text = readRepoFile(file) ?? '';
  for (const { re, why } of FORBIDDEN) {
    if (re.test(text)) fail(`${file} ${why}; use CURRENT_APP_VERSION from src/utils/updateChecker.ts`);
  }
}
const checker = readRepoFile('src/utils/updateChecker.ts') ?? '';
if (!/CURRENT_APP_VERSION[^=]*=\s*\n?\s*Application\.nativeApplicationVersion/.test(checker)) {
  fail('src/utils/updateChecker.ts must derive CURRENT_APP_VERSION from Application.nativeApplicationVersion');
}

// 6. The committed native project must take its version from app.json and rebuild the JS bundle
//    when app.json changes (see android/app/build.gradle).
const gradle = readRepoFile('android/app/build.gradle');
if (gradle != null) {
  const NATIVE_RULES = [
    [/versionCode\s+appVersionCode\b/, 'must set versionCode from app.json (versionCode appVersionCode)'],
    [/versionName\s+appVersionName\b/, 'must set versionName from app.json (versionName appVersionName)'],
    [/inputs\.file\(appJsonFile\)/, 'must register app.json as an input of the JS bundle task'],
    [/allowDebugSignedRelease/, 'must refuse debug-signed release builds'],
  ];
  for (const [re, why] of NATIVE_RULES) {
    if (!re.test(gradle)) fail(`android/app/build.gradle ${why}`);
  }
  if (/versionCode\s+\d+/.test(gradle) || /versionName\s+"/.test(gradle)) {
    fail('android/app/build.gradle hard-codes versionCode/versionName; bump app.json instead');
  }
}
const gradleProps = readRepoFile('android/gradle.properties');
if (gradleProps != null && !/^reactNativeArchitectures=arm64-v8a\s*$/m.test(gradleProps)) {
  fail('android/gradle.properties must keep reactNativeArchitectures=arm64-v8a');
}

// 7. The update manifest (public repo only) must never advertise a version this repo has not reached,
//    and its links must point at the advertised version.
const manifest = readJson('version.json');
if (manifest && typeof version === 'string') {
  for (const [channel, info] of Object.entries(manifest)) {
    const latest = info?.latestVersion;
    if (typeof latest !== 'string' || !SEMVER.test(latest)) {
      fail(`version.json ${channel}.latestVersion must be X.Y.Z`);
      continue;
    }
    for (const key of ['apkUrl', 'releaseUrl']) {
      const url = info[key];
      if (typeof url === 'string' && !url.includes(`v${latest}`)) {
        fail(`version.json ${channel}.${key} does not point at v${latest}: ${url}`);
      }
    }
    if (channel === 'public' && compareSemver(latest, version) > 0) {
      fail(`version.json public.latestVersion ${latest} is ahead of app.json ${version}`);
    }
  }
}

if (errors.length) {
  console.error(`✗ Version check failed (${ref ? `at ${ref.slice(0, 12)}` : 'working tree'}):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`✓ Version ${version} (versionCode ${versionCode}) is consistent${tag ? ` with tag ${tag}` : ''}.`);

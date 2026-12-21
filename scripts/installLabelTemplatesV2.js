'use strict';
// Explicitly run from the backend project (not at server startup).
// Preserve all existing routes and security middleware; only install/move
// the exact public, read-only Phase 87 router immediately after apiPolicy.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const MOUNT = "app.use('/api/label-templates-v2', require('./routes/labelTemplatesV2'));";
const POLICY = /^[\t ]*app\.use\([\t ]*adminSecurity\.apiPolicy[\t ]*\)[\t ]*;?[\t ]*(?=\r?$)/gm;
const EXACT_MOUNT = /^[\t ]*app\.use\([\t ]*(['"])\/api\/label-templates-v2\1[\t ]*,[\t ]*require\([\t ]*(['"])\.\/routes\/labelTemplatesV2(?:\.js)?\2[\t ]*\)[\t ]*\)[\t ]*;?[\t ]*(?:\r?\n|$)/gm;

function installMount(source) {
  // Do not guess where a changed authentication setup should mount routes.
  if ([...source.matchAll(POLICY)].length !== 1) {
    throw new Error('Expected exactly one app.use(adminSecurity.apiPolicy) mount. No file changed. Share your current server.js for a safely targeted patch.');
  }
  const exact = [...source.matchAll(EXACT_MOUNT)];
  // Reject ambiguous custom mounts or references instead of duplicating them.
  const without = source.replace(EXACT_MOUNT, '');
  if (without.includes('/api/label-templates-v2') || exact.length > 1) {
    throw new Error('Found a different or duplicate template route registration. No file changed. Review your current server.js.');
  }
  const policy = [...without.matchAll(POLICY)][0];
  if (!policy) throw new Error('Cannot safely locate security middleware.');
  const end = policy.index + policy[0].length;
  const newline = without.includes('\r\n') ? '\r\n' : '\n';
  const suffix = without.slice(end);
  // Insert after security policy, before subsequent general /api routes.
  const updated = without.slice(0, end) + newline + MOUNT + (suffix.startsWith(newline) ? '' : newline) + suffix;
  return updated;
}

function checkSyntax(input) {
  const result = spawnSync(process.execPath, ['--check', '-'], { input, encoding: 'utf8' });
  if (result.error || result.status !== 0) throw new Error('JavaScript syntax check failed. No server.js change.\n' + (result.stderr || result.error || ''));
}

function install(root) {
  // Confirm the complete Phase 87 catalogue is present before touching server.js.
  const routePath = path.join(root, 'routes', 'labelTemplatesV2.js');
  const dataPath = path.join(root, 'routes', 'labelTemplatesV2Data.js');
  const jsonPath = path.join(root, 'routes', 'labelTemplatesV2.catalogue.json');
  checkSyntax(fs.readFileSync(routePath, 'utf8'));
  checkSyntax(fs.readFileSync(dataPath, 'utf8'));
  const rows = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  if (!Array.isArray(rows) || rows.length !== 1320 || new Set(rows.map(row => row.id)).size !== 1320) throw new Error('Expected 1320 unique premium template recipes. No file changed. Extract all supplied route files.');
  const file = path.join(root, 'server.js');
  const previous = fs.readFileSync(file, 'utf8');
  const updated = installMount(previous);
  checkSyntax(updated);
  if (previous === updated) return false;
  const temporary = file + '.label-templates-' + randomBytes(6).toString('hex') + '.tmp';
  try {
    fs.writeFileSync(temporary, updated, { flag:'wx', mode: fs.statSync(file).mode & 0o777 });
    if (fs.readFileSync(file, 'utf8') !== previous) throw new Error('server.js changed while preparing the update. Please review and retry.');
    fs.renameSync(temporary, file);
  } finally {
    if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
  }
  return true;
}

if (require.main === module) {
  try {
    const changed = install(path.resolve(__dirname, '..'));
    console.log(changed ? 'PASS: Premium template route registered after admin security middleware.' : 'PASS: Premium template route already registered at the correct location.');
    console.log('1320 unique recipes verified. Review git diff -- server.js, commit and deploy.');
  } catch (error) {
    console.error('INSTALL STOPPED:', error.message);
    process.exitCode = 1;
  }
}
module.exports = {installMount, install, MOUNT};

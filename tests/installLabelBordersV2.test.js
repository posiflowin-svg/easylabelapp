'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { installMount, install, MOUNT } = require('../scripts/installLabelBordersV2');
const fixture = [
  "const app = require('express')();",
  "app.use(adminSecurity.apiPolicy);",
  "app.use('/api', AuthRoute);",
  "app.use('/api/borders', BorderRoute);",
  "app.use('/api/pos-backup-v2', require('./routes/posBackupV2'));",
  "app.use((req, res) => res.sendStatus(404));",
  ''
].join('\n');
test('insert after security policy and before broad API mount; preserve other bytes', () => {
  const result = installMount(fixture);
  assert.equal(result, fixture.replace('app.use(adminSecurity.apiPolicy);', 'app.use(adminSecurity.apiPolicy);\n'+MOUNT));
  assert.equal(installMount(result), result);
});
test('move a late exact mount; preserve CRLF', () => {
  const original = (fixture + MOUNT + '\n').replaceAll('\n','\r\n');
  const expected = installMount(fixture).replaceAll('\n','\r\n');
  assert.equal(installMount(original), expected);
});
test('missing policy and duplicate/custom registrations stop without guessing', () => {
  assert.throws(()=>installMount("app.use('/api/borders', BorderRoute);"), /Expected exactly one/);
  assert.throws(()=>installMount(fixture+MOUNT+'\n'+MOUNT+'\n'), /duplicate/);
  assert.throws(()=>installMount(fixture+"app.use('/api/label-borders-v2', CustomRouter);"), /different/);
});
test('complete install changes only the route, repeat is a no-op', (t) => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'border-install-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  fs.cpSync(path.resolve(__dirname,'../routes'),path.join(root,'routes'),{recursive:true});
  const server=path.join(root,'server.js');
  fs.writeFileSync(server,fixture);
  assert.equal(install(root),true);
  assert.equal(fs.readFileSync(server,'utf8'),installMount(fixture));
  assert.equal(install(root),false);
  fs.unlinkSync(path.join(root,'routes','labelBordersV2.catalogue.json'));
  const saved=fs.readFileSync(server,'utf8');
  assert.throws(()=>install(root));
  assert.equal(fs.readFileSync(server,'utf8'),saved);
});

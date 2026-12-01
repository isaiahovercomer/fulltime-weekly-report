const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('Code.gs', 'utf8');
const ctx = vm.createContext({Date});
vm.runInContext(source, ctx);
test('sheet text escapes formula prefixes', () => {
  for (const s of ['=1+1', '+1', '-1', '@x']) assert.equal(ctx.sheetText(s), "'" + s);
  assert.equal(ctx.sheetText('hello'), 'hello');
});
test('duplicate project IDs are rejected', () => {
  ctx.sheet = () => ({getDataRange: () => ({getValues: () => [['id'], ['P1'], ['P1']]})});
  assert.throws(() => ctx.findProjectRow('P1'), /重複/);
});
test('week reports require project membership or management', () => {
  ctx.getProject = () => ({open:true}); ctx.canManage = () => false; ctx.memberIds = () => [];
  assert.throws(() => ctx.requireWeekAccess({userId:'U1'}, 'P1'), /權限/);
});
test('photo references only accept the application Drive URL format', () => {
  assert.equal(ctx.photoId('https://lh3.googleusercontent.com/d/abc_123-DEF'), 'abc_123-DEF');
  assert.equal(ctx.photoId('https://evil.example/d/abc'), '');
  assert.equal(ctx.photoId('https://lh3.googleusercontent.com/d/abc?x=1'), '');
});
test('report version changes when a report is edited', () => {
  const row = Array(10).fill(''); row[1] = new Date(1000);
  assert.equal(ctx.reportVersion(row), '1000');
  row[9] = new Date(2000); assert.equal(ctx.reportVersion(row), '2000');
});
test('week access permits members of open projects and managers of stopped projects', () => {
  ctx.getProject = () => ({open:true}); ctx.memberIds = () => ['U1']; ctx.canManage = () => false;
  assert.doesNotThrow(() => ctx.requireWeekAccess({userId:'U1'}, 'P1'));
  ctx.getProject = () => ({open:false});
  assert.throws(() => ctx.requireWeekAccess({userId:'U1'}, 'P1'), /權限/);
  ctx.canManage = () => true;
  assert.doesNotThrow(() => ctx.requireWeekAccess({userId:'U1'}, 'P1'));
});
test('cleanup retains photos referenced by another report', () => {
  let trashed = 0;
  ctx.rows = () => [['R2', '', '', '', '', 'U1', '', JSON.stringify({photo:['https://lh3.googleusercontent.com/d/file1']})]];
  ctx.ownedPhoto = () => ({setTrashed: () => { trashed++; }});
  const removed = ['R1', '', '', '', '', 'U1', '', JSON.stringify({photo:['https://lh3.googleusercontent.com/d/file1']})];
  ctx.cleanupReportPhotos([removed]);
  assert.equal(trashed, 0);
  ctx.rows = () => [];
  ctx.cleanupReportPhotos([removed]);
  assert.equal(trashed, 1);
});

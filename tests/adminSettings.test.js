const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const jwt = require('jsonwebtoken');
const app = require('../src/app');
const AppSetting = require('../src/models/AppSetting');
const service = require('../src/services/settings.service');
const { isIco } = require('../src/controllers/brandingUpload.controller');

test('branding rejects spoofed ICO and accepts the repository favicon', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ico = fs.readFileSync(path.join(__dirname,'../../frontend/public/favicon.ico'));
  assert.equal(isIco(ico),true);
  assert.equal(isIco(Buffer.from('<svg onload="alert(1)">')),false);
  assert.equal(isIco(ico.subarray(0,32)),false);
});

test('configuration rejects unsafe URL, invalid dates, and private keys', () => {
  for (const [key,value] of [
    ['app_logo','javascript:alert(1)'],['maintenance_start','2026-02-30T10:00'],
    ['support_closes','25:01'],['__proto__',true],['announcement_items',[{id:'bad'}]],
  ]) assert.throws(() => service.validate(key,value), {status:400});
});

test('maintenance reads share one query and invalidation fetches fresh settings', async t => {
  service.invalidateMaintenanceSettings();
  t.after(service.invalidateMaintenanceSettings);
  let enabled = false;
  const read = t.mock.method(AppSetting, 'findAll', async () => [
    {key:'maintenance_mode',value:enabled},
  ]);
  await Promise.all(Array.from({length:8}, () => service.getMaintenanceSettings()));
  assert.equal(read.mock.callCount(),1);
  enabled = true;
  service.invalidateMaintenanceSettings();
  assert.equal((await service.getMaintenanceSettings()).maintenance_mode,true);
  assert.equal(read.mock.callCount(),2);
});

test('settings runtime filters schedule and role without exposing private settings', async t => {
  const values = {
    maintenance_mode:true, maintenance_schedule:'Terjadwal', maintenance_audience:'Siswa',
    maintenance_start:'2000-01-01T00:00', maintenance_end:'2100-01-01T00:00',
    announcement_items:[
      {id:'expired',enabled:true,audience:'Tutor',start:'1999-01-01T00:00',end:'2001-01-01T00:00',priority:100},
      {id:'low',enabled:true,audience:'Tutor',title:'B',priority:1},
      {id:'high',enabled:true,audience:'Tutor',title:'A',priority:2},
    ],
  };
  t.mock.method(AppSetting,'findAll',async () => Object.entries(values).map(([key,value]) => ({key,value})));
  t.mock.method(AppSetting,'findOne',async ({where}) => Object.hasOwn(values,where.key) ? {
    value:values[where.key], toJSON:() => ({value:values[where.key]}),
  } : null);
  process.env.JWT_SECRET ||= 'settings-local-fixture';
  const server = app.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => server.close());
  const headers = role => ({Authorization:'Bearer '+jwt.sign({user_id:role,role},process.env.JWT_SECRET)});
  const request = (path,role,method='GET',body) => fetch('http://127.0.0.1:'+server.address().port+'/api'+path,{method,body,headers:role ? headers(role) : {}});
  const blocked = await request('/user/practice',2);
  assert.equal(blocked.status,503);
  assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  assert.equal((await request('/admin/settings',1)).status,200);
  assert.equal((await request('/admin/settings',3)).status,403);
  assert.equal((await request('/admin/settings')).status,503);
  const tutor = (await (await request('/settings/public',3)).json()).data;
  assert.equal(tutor.system.maintenance_mode,false);
  assert.deepEqual(tutor.announcements.map(item => item.id),['high','low']);
  assert.equal(tutor.system.announcement_items,undefined);
  assert.equal(tutor.security,undefined);
  const student = (await (await request('/settings/public',2)).json()).data;
  assert.equal(student.system.maintenance_mode,true);
  assert.equal(student.announcements,undefined);
  values.maintenance_start = '2099-01-01T00:00';
  const future = (await (await request('/settings/public',2)).json()).data;
  assert.equal(future.system.maintenance_mode,false);
  values.maintenance_mode = false;
  service.invalidateMaintenanceSettings();
  t.after(service.invalidateMaintenanceSettings);
  for (const [path,key] of [
    ['/user/practice','practice_enabled'],
    ['/user/roadmap','roadmap_enabled'],
    ['/user/study-plan','study_plan_enabled'],
    ['/user/tryout-recap','tryout_recap_enabled'],
    ['/user/achievements','achievements_enabled'],
  ]) {
    values[key] = false;
    const result = await request(path,2);
    assert.equal(result.status,403, path);
    assert.equal((await result.json()).code,'FEATURE_DISABLED',path);
  }
  assert.equal((await request('/admin/settings')).status,401);
  values.profile_edit_enabled = false;
  values.registration_enabled = false;
  assert.equal((await request('/profile',2,'PUT')).status,403);
  assert.equal((await request('/auth/register',null,'POST')).status,403);
  assert.equal((await request('/admin/settings/branding/logo',2,'POST')).status,403);
  const oversized = new FormData();
  oversized.append('image',new Blob([Buffer.alloc(2*1024*1024+1)],{type:'image/png'}),'large.png');
  assert.equal((await request('/admin/settings/branding/logo',1,'POST',oversized)).status,400);
});

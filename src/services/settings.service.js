const { sequelize }=require('../config/database');
const AppSetting=require('../models/AppSetting');
const registry=require('../config/settings.registry');
let maintenanceRead;
const maintenanceTtlMs = 2000;

function invalidateMaintenanceSettings() {
  maintenanceRead = undefined;
}

function getMaintenanceSettings() {
  if (maintenanceRead && Date.now() < maintenanceRead.expiresAt) return maintenanceRead.promise;
  const entry = {expiresAt:Infinity};
  entry.promise = getAllSettings({prefix:'maintenance_'}).then(({system}) => {
    entry.expiresAt = Date.now() + maintenanceTtlMs;
    return system;
  }).catch(error => {
    if (maintenanceRead === entry) invalidateMaintenanceSettings();
    throw error;
  });
  maintenanceRead = entry;
  return entry.promise;
}

function validate(key,value) {
  const spec=Object.hasOwn(registry,key) && registry[key];
  if (!spec) throw Object.assign(new Error(`Pengaturan ${key} tidak dikenal.`),{status:400});
  const invalid=()=>{ throw Object.assign(new Error(`Nilai ${key} tidak valid.`),{status:400}); };
  if (spec.type==='boolean' && typeof value!=='boolean') invalid();
  if (spec.type==='announcements') {
    if (!Array.isArray(value) || value.length > 50) invalid();
    const fields = ['enabled','title','message','kind','audience','placement','start','end','cta','url','dismiss','priority'];
    const ids = new Set();
    for (const item of value) {
      if (!item || typeof item !== 'object' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id || '') || ids.has(item.id) ||
        Object.keys(item).length !== fields.length + 1 || fields.some(field => !Object.hasOwn(item,field))) invalid();
      ids.add(item.id);
      for (const field of fields) validate('announcement_' + field, item[field]);
      if (!item.title.trim() || (item.enabled && !item.message.trim()) ||
        (item.start && item.end && item.end <= item.start) || Boolean(item.url) !== Boolean(item.cta.trim())) invalid();
    }
  }
  if (['url','time','datetime'].includes(spec.type) && typeof value !== 'string') invalid();
  if (spec.type === 'url' && value) {
    if (value.length > 2048) invalid();
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password || /\s/.test(value)) invalid();
    } catch { invalid(); }
  }
  if (spec.type === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) invalid();
  if (spec.type === 'datetime' && value) {
    if (!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(value)) invalid();
    validate('snbt_exam_date', value.slice(0,10));
  }
  if (spec.type==='string' && (typeof value!=='string' || value.length>(spec.maxLength||255))) invalid();
  if (key==='support_whatsapp' && value!=='' && (!/^\+?[0-9\s()-]{8,30}$/.test(value) || !/^\d{8,15}$/.test(value.replace(/[^0-9]/g,'')))) invalid();
  if (key==='support_instagram' && value!=='' && !/^[A-Za-z0-9._]{1,30}$/.test(value) && !/^https:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9._]{1,30}\/?$/.test(value)) invalid();
  if (spec.type==='email' && (typeof value!=='string' || value.length>254 || (value!=='' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)))) invalid();
  if (spec.type==='date' && (typeof value!=='string' || (value!=='' && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0,10)!==value)))) invalid();
  if (spec.type==='integer' && (!Number.isSafeInteger(value) || (spec.min!=null && value<spec.min) || (spec.max!=null && value>spec.max))) invalid();
  if (spec.type==='enum' && !spec.values.includes(value)) invalid();
  if (spec.type==='array' && (!Array.isArray(value) || !value.length || value.length>spec.values.length || new Set(value).size!==value.length || value.some(item=>!spec.values.includes(item)))) invalid();
  if (spec.values && spec.type==='integer' && !spec.values.includes(value)) invalid();
  return value;
}
async function seedDefaults() {
  const rows = await AppSetting.findAll({attributes:['key'], raw:true});
  const existing = new Set(rows.map(row => row.key));
  const missing = Object.entries(registry)
    .filter(([key]) => !existing.has(key))
    .map(([key,spec]) => ({key,category:spec.category,value:spec.default,is_public:spec.public,description:null}));
  if (missing.length) await AppSetting.bulkCreate(missing,{ignoreDuplicates:true});
  invalidateMaintenanceSettings();
}
async function getSetting(key) {
  const spec=registry[key]; if (!spec) return null;
  const row=await AppSetting.findOne({where:{key}});
  return row ? row.toJSON() : {key,category:spec.category,value:spec.default,is_public:spec.public};
}
async function getSettingValue(key,fallback=registry[key]?.default) {
  if (!registry[key]) return fallback;
  try { const row=await AppSetting.findOne({where:{key},attributes:['value']}); return row?.value ?? fallback; }
  catch { return fallback; }
}
async function getSettingValues(keys) {
  const known = [...new Set(keys.filter(key => Object.hasOwn(registry,key)))];
  let saved = new Map();
  if (known.length) {
    try {
      const rows = await AppSetting.findAll({where:{key:known},attributes:['key','value'],raw:true});
      saved = new Map(rows.map(row => [row.key,row.value]));
    } catch { /* Match the fallback contract of getSettingValue. */ }
  }
  return keys.map(key => Object.hasOwn(registry,key) ? saved.get(key) ?? registry[key].default : undefined);
}
async function getAllSettings({publicOnly=false, prefix}={}) {
  const specs=Object.entries(registry).filter(([key,spec])=>(!publicOnly || spec.public) && (!prefix || key.startsWith(prefix)));
  const rows=await AppSetting.findAll({where:{key:specs.map(([key])=>key)},attributes:['key','value']});
  const saved=new Map(rows.map(row=>[row.key,row.value]));
  const grouped={general:{},users:{},learning:{},content:{},security:{},system:{}};
  for(const [key,spec] of specs) grouped[spec.category][key]=saved.has(key)?saved.get(key):spec.default;
  return publicOnly ? Object.fromEntries(Object.entries(grouped).filter(([,values])=>Object.keys(values).length)) : grouped;
}
async function getSettingsByCategory(category) { return (await getAllSettings())[category] || {}; }
async function setSettingsBulk(payload,adminId) {
  if (!payload || typeof payload!=='object' || Array.isArray(payload)) throw Object.assign(new Error('Body pengaturan tidak valid.'),{status:400});
  const changes=[];
  for(const [category,values] of Object.entries(payload)) {
    if (!['general','users','learning','content','security','system'].includes(category) || !values || typeof values!=='object' || Array.isArray(values)) throw Object.assign(new Error('Kategori pengaturan tidak valid.'),{status:400});
    for(const [key,value] of Object.entries(values)) {
      if (registry[key]?.category!==category) throw Object.assign(new Error(`Pengaturan ${key} tidak valid untuk kategori ${category}.`),{status:400});
      changes.push([key,validate(key,value)]);
    }
  }
  const current=await getAllSettings();
  for(const [key,value] of changes) current[registry[key].category][key]=value;
  if (current.learning.min_target_score>current.learning.max_target_score || current.learning.default_target_score<current.learning.min_target_score || current.learning.default_target_score>current.learning.max_target_score) throw Object.assign(new Error('Rentang target skor tidak konsisten.'),{status:400});
  const changed = new Set(changes.map(([key]) => key));
  const bad = message => { throw Object.assign(new Error(message), { status:400 }); };
  const ordered = values => values.filter(Boolean).every((value,index,list) => !index || list[index-1] <= value);
  const academic = ['snbt_registration_start','snbt_registration_end','snbt_exam_date','snbt_end','snbt_result'];
  if (academic.some(key => changed.has(key)) && !ordered(academic.map(key => current.general[key]))) bad('Urutan tanggal UTBK tidak valid.');
  const system = current.system;
  for (const prefix of ['maintenance','announcement']) {
    if ([...changed].some(key => key.startsWith(prefix + '_')) &&
      !ordered([system[prefix + '_start'],system[prefix + '_end']])) bad('Waktu selesai harus setelah waktu mulai.');
  }
  if ([...changed].some(key => key.startsWith('maintenance_')) && system.maintenance_mode &&
    system.maintenance_schedule === 'Terjadwal' && !system.maintenance_start) bad('Isi waktu mulai maintenance terjadwal.');
  await sequelize.transaction(async transaction=>{
    for(const [key,value] of changes) await AppSetting.upsert({key,category:registry[key].category,value,is_public:registry[key].public,updated_by:adminId},{transaction});
  });
  if ([...changed].some(key => key.startsWith('maintenance_'))) invalidateMaintenanceSettings();
  if (changes.length) console.info('SETTINGS_UPDATE', JSON.stringify({ adminId, keys:[...changed], at:new Date().toISOString() }));
  return getAllSettings();
}
async function setSetting(key,value,adminId) { const spec=registry[key]; if(!spec) return validate(key,value); return setSettingsBulk({[spec.category]:{[key]:value}},adminId); }
module.exports={registry,validate,seedDefaults,getSetting,getSettingValue,getSettingValues,getSettingsByCategory,getAllSettings,setSetting,setSettingsBulk,getMaintenanceSettings,invalidateMaintenanceSettings};

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const schemaHelper = require('../utils/scriptConfigSchema');
const webConfig = require('../utils/webConfig');

test('PNBV1: round-trip serialize dan parse mempertahankan nilai', () => {
  const raw = schemaHelper.serializeConfigForm(
    'PNBV1',
    {
      Posisi_x: '42',
      Posisi_y: '111',
      BreakMode: 'MNECK',
      Arah_player: 'kiri',
      modecvs: 'true',
      worldvend: 'MY WORLD!@#',
      Sendme: 'https://discord.com/api/webhooks/123/abc',
    },
    'PNBCFG1;WebCfgUrl=https%3A%2F%2Fexample.com;WebCfgKey=secretkey'
  );

  assert.ok(raw.startsWith('PNBCFG1;'));
  const parsed = schemaHelper.parseConfigValues('PNBV1', raw);
  assert.equal(parsed.Posisi_x, 42);
  assert.equal(parsed.Posisi_y, 111);
  assert.equal(parsed.BreakMode, 'MNECK');
  assert.equal(parsed.Arah_player, 'kiri');
  assert.equal(parsed.modecvs, true);
  assert.equal(parsed.Antilag, false);
  assert.equal(parsed.worldvend, 'MY WORLD!@#');
  assert.equal(parsed.Sendme, 'https://discord.com/api/webhooks/123/abc');
  assert.ok(raw.includes('WebCfgUrl=https%3A%2F%2Fexample.com'));
  assert.ok(raw.includes('WebCfgKey=secretkey'));
});

test('PTHT-v1: round-trip serialize dan parse mempertahankan nilai', () => {
  const raw = schemaHelper.serializeConfigForm('PTHT-v1', {
    Size_World_X: '100',
    Size_World_Y: '54',
    Plant_Mode: 'horizontal',
    ReverseAlur: 'true',
    Tree_ID: '4585',
    accountRole: 'acc1',
  });

  assert.ok(raw.startsWith('PTHTCFG1;'));
  const parsed = schemaHelper.parseConfigValues('PTHT-v1', raw);
  assert.equal(parsed.Size_World_X, 100);
  assert.equal(parsed.Size_World_Y, '54');
  assert.equal(parsed.Plant_Mode, 'horizontal');
  assert.equal(parsed.ReverseAlur, true);
  assert.equal(parsed.Tree_ID, 4585);
  assert.equal(parsed.accountRole, 'acc1');
});

test('PTHT: round-trip serialize dan injectWebConfig ke PTHT.lua', () => {
  const raw = schemaHelper.serializeConfigForm('PTHT', {
    SeedID: '9999',
    VerticalPlant: 'true',
    Android: 'true',
    WebhookPTHT: 'true',
    WebhookUrl: 'https://discord.com/api/webhooks/1/2',
  });

  assert.ok(raw.startsWith('PTHTRAW1;'));
  const parsed = schemaHelper.parseConfigValues('PTHT', raw);
  assert.equal(parsed.SeedID, 9999);
  assert.equal(parsed.VerticalPlant, true);
  assert.equal(parsed.Android, true);
  assert.equal(parsed.Windows, false);
  assert.equal(parsed.WebhookPTHT, true);
  assert.equal(parsed.WebhookUrl, 'https://discord.com/api/webhooks/1/2');

  const pthtPath = fs.existsSync(path.join(__dirname, '..', 'data', 'scripts', 'PTHT-CGT.lua'))
    ? path.join(__dirname, '..', 'data', 'scripts', 'PTHT-CGT.lua')
    : path.join(__dirname, '..', 'data', 'scripts', 'PTHT.lua');
  const pthtSrc = fs.readFileSync(pthtPath, 'utf8');
  const injected = webConfig.injectWebConfig(pthtSrc, {
    value: raw,
    key: 'a'.repeat(64),
    baseUrl: 'https://example.com',
    uid: '12345',
    script: 'PTHT',
  });
  assert.ok(injected.includes('local PTHT_SAVED_CONFIG = '));
  assert.ok(injected.includes('PTHTRAW1;'));
  assert.ok(injected.includes('SeedID=9999'));
});

test('SB-CGT: round-trip serialize dan injectWebConfig ke SB-CGT.lua', () => {
  const raw = schemaHelper.serializeConfigForm('SB-CGT', {
    start: '2',
    stop: '40',
    txt: '/sb Buy Vend',
    ads: '`c#AIOCommunity',
    sign: 'true',
    lag: 'true',
    mods: 'false',
    scale: '1.25',
    hook: 'true',
    wh: 'https://discord.com/api/webhooks/1/2',
  });

  assert.ok(raw.startsWith('SBAIOCFG1;'));
  const parsed = schemaHelper.parseConfigValues('SB-CGT', raw);
  assert.equal(parsed.start, 2);
  assert.equal(parsed.stop, 40);
  assert.equal(parsed.txt, '/sb Buy Vend');
  assert.equal(parsed.sign, true);
  assert.equal(parsed.lag, true);
  assert.equal(parsed.mods, false);
  assert.equal(parsed.scale, 1.25);

  const sbSrc = fs.readFileSync(path.join(__dirname, '..', 'data', 'scripts', 'SB-CGT.lua'), 'utf8');
  const injected = webConfig.injectWebConfig(sbSrc, {
    value: raw,
    key: 'b'.repeat(64),
    baseUrl: 'https://example.com',
    uid: '12345',
    script: 'SB-CGT',
  });
  assert.ok(injected.includes('local SBAIO_SAVED_CONFIG = '));
  assert.ok(injected.includes('SBAIOCFG1;'));
  assert.ok(injected.includes('sign=1'));
  assert.ok(injected.includes('mods=0'));
});

test('validasi angka menolak nilai di luar batas atau bukan angka', () => {
  assert.throws(
    () => schemaHelper.serializeConfigForm('PNBV1', { Posisi_x: 'abc' }),
    /harus berupa angka/
  );
  assert.throws(
    () => schemaHelper.serializeConfigForm('PNBV1', { Posisi_x: '1000' }),
    /maksimal 999/
  );
});

test('auto-detect @WEB_CONFIG dan cfgField dari script baru tanpa edit web', () => {
  const taggedLua = `
--[[ @WEB_CONFIG
{
  "label": "AutoFarm V2",
  "prefix": "FARMV2;",
  "groups": [
    {
      "title": "Utama",
      "fields": [
        { "key": "Delay", "label": "Delay (ms)", "kind": "number", "default": 100, "min": 10, "max": 5000 },
        { "key": "AutoEat", "label": "Auto Eat", "kind": "bool", "default": true }
      ]
    }
  ]
}
]]
local FARM_SAVED_CONFIG = ""
`;
  const schema = schemaHelper.getSchema('AutoFarmV2', taggedLua);
  assert.equal(schema.label, 'AutoFarm V2');
  assert.equal(schema.prefix, 'FARMV2;');
  const raw = schemaHelper.serializeConfigForm('AutoFarmV2', { Delay: '250', AutoEat: 'true' }, '', taggedLua);
  assert.equal(raw, 'FARMV2;Delay=250;AutoEat=true');
  const parsed = schemaHelper.parseConfigValues('AutoFarmV2', raw, taggedLua);
  assert.equal(parsed.Delay, 250);
  assert.equal(parsed.AutoEat, true);

  const cfgFieldLua = `
local MY_CONFIG_PREFIX = "MYCFG1;"
local fields = {
  cfgField("Speed", "number", nil, nil, {min = 1, max = 50}),
  cfgField("Mode", "string", nil, nil, {enum = {"fast", "safe"}}),
}
`;
  const autoSchema = schemaHelper.getSchema('ScriptBaru', cfgFieldLua);
  assert.equal(autoSchema.prefix, 'MYCFG1;');
  assert.equal(autoSchema.groups[0].fields.length, 2);
});

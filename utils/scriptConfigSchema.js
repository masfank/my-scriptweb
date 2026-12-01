'use strict';

/**
 * utils/scriptConfigSchema.js — Skema field config untuk halaman buyer (/buyer).
 *
 * Label, hint, dan pengelompokan mengikuti tampilan UI di dalam script
 * (PNBV1.lua & PTHT-v1.lua) agar buyer tidak bingung saat mengatur lewat web.
 */

function encodeCfgText(value) {
  const buf = Buffer.from(String(value ?? ''), 'utf8');
  let out = '';
  for (const b of buf) {
    const ch = String.fromCharCode(b);
    if (/^[A-Za-z0-9._-]$/.test(ch)) {
      out += ch;
    } else {
      out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
    }
  }
  return out;
}

function decodeCfgText(raw) {
  try {
    return decodeURIComponent(String(raw ?? ''));
  } catch {
    return String(raw ?? '').replace(/%([0-9A-Fa-f]{2})/g, (_, hex) =>
      String.fromCharCode(parseInt(hex, 16))
    );
  }
}

const SCHEMAS = {
  PNBV1: {
    label: 'PNB V1',
    prefix: 'PNBCFG1;',
    hiddenKeys: ['WebCfgUrl', 'WebCfgKey'],
    groups: [
      {
        title: 'Break Position, Mneck Mode & Gems Conversion',
        fields: [
          { key: 'Posisi_x', label: 'Break Tile X', kind: 'number', default: 98, min: 0, max: 999 },
          { key: 'Posisi_y', label: 'Break Tile Y', kind: 'number', default: 193, min: 0, max: 999 },
          {
            key: 'BreakMode',
            label: 'Break Orientation Mode',
            kind: 'enum',
            default: 'HORIZONTAL',
            options: ['HORIZONTAL', 'MNECK'],
            optionLabels: { HORIZONTAL: 'Horizontal', MNECK: 'Mneck (Atas)' },
          },
          {
            key: 'Arah_player',
            label: 'Arah Hadap Player',
            kind: 'enum',
            default: 'kanan',
            options: ['kanan', 'kiri'],
            optionLabels: { kanan: 'Face Right (Kanan)', kiri: 'Face Left (Kiri)' },
          },
          {
            key: 'Auto_depo',
            label: 'Auto Depo BGL',
            hint: 'Simpan ke BGL Bank',
            kind: 'enum',
            default: 'no',
            options: ['yes', 'no'],
            optionLabels: { yes: 'ON (Yes)', no: 'OFF (No)' },
          },
          {
            key: 'Gems_mode',
            label: 'Gems Handling Mode',
            kind: 'enum',
            default: 'cv',
            options: ['cv', 'take', 'drop'],
            optionLabels: { cv: 'CV (Convert)', take: 'Take Gems', drop: 'Drop Gems' },
          },
          {
            key: 'modecvs',
            label: 'CV via Telephone',
            hint: 'Matikan untuk CV via Store',
            kind: 'bool',
            default: true,
          },
          {
            key: 'Bgems_take',
            label: 'Suck Black Gems',
            hint: 'Auto collect bgems',
            kind: 'enum',
            default: 'no',
            options: ['yes', 'no'],
            optionLabels: { yes: 'ON (Yes)', no: 'OFF (No)' },
          },
        ],
      },
      {
        title: 'Performance, Anti-Lag & Consumables',
        fields: [
          {
            key: 'Ignore_drop',
            label: 'Ignore Dropped',
            hint: 'Abaikan objek jatuh',
            kind: 'enum',
            default: 'on',
            options: ['on', 'off'],
            optionLabels: { on: 'ON', off: 'OFF' },
          },
          {
            key: 'Disable_player',
            label: 'Hide Players',
            hint: 'Sembunyikan avatar lain',
            kind: 'enum',
            default: 'on',
            options: ['on', 'off'],
            optionLabels: { on: 'ON', off: 'OFF' },
          },
          {
            key: 'Ignore_completely',
            label: 'Ignore Completely',
            hint: 'Biarkan OFF agar tidak memicu auto-rejoin berulang',
            kind: 'enum',
            default: 'off',
            options: ['on', 'off'],
            optionLabels: { on: 'ON', off: 'OFF' },
          },
          {
            key: 'consumable',
            label: 'Manual Inventory Eat',
            hint: 'Matikan untuk Auto Buff via CPS Cheat',
            kind: 'bool',
            default: false,
          },
          { key: 'EatArroz', label: 'Eat Arroz (4604)', hint: 'Gem drop buff', kind: 'bool', default: true },
          { key: 'EatClover', label: 'Eat Clover (528)', hint: 'Mutual dgn Songpyeon', kind: 'bool', default: false },
          { key: 'EatSongpyeon', label: 'Eat Songpyeon (1056)', hint: 'Auto consume Songpyeon', kind: 'bool', default: false },
        ],
      },
      {
        title: 'Vending Consumable Auto-Take',
        fields: [
          {
            key: 'autobuyvend',
            label: 'Enable Auto Buy Consumables',
            hint: 'Auto-scan vend via tile.extra saat habis',
            kind: 'enum',
            default: 'off',
            options: ['on', 'off'],
            optionLabels: { on: 'ON', off: 'OFF' },
          },
          { key: 'cvpergems', label: 'CV Threshold (Gems)', kind: 'number', default: 300000, min: 1, max: 1000000000 },
          { key: 'maximumBuyItem', label: 'Max Buy / Pull Amount', kind: 'number', default: 250, min: 1, max: 10000 },
          { key: 'worldvend', label: 'Vending World Name', kind: 'string', default: 'FREERENT', maxLen: 64 },
          {
            key: 'vendSelItem',
            label: 'Selected Vend Item',
            kind: 'enum',
            default: 'arroz',
            options: ['arroz', 'clover', 'song'],
            optionLabels: { arroz: 'Arroz', clover: 'Clover', song: 'Songpyeon' },
          },
          { key: 'vendArrozX', label: 'Fallback Tile Arroz X (-1 = Auto)', kind: 'number', default: -1, min: -1, max: 999 },
          { key: 'vendArrozY', label: 'Fallback Tile Arroz Y (-1 = Auto)', kind: 'number', default: -1, min: -1, max: 999 },
          { key: 'vendCloverX', label: 'Fallback Tile Clover X (-1 = Auto)', kind: 'number', default: -1, min: -1, max: 999 },
          { key: 'vendCloverY', label: 'Fallback Tile Clover Y (-1 = Auto)', kind: 'number', default: -1, min: -1, max: 999 },
          { key: 'vendSongX', label: 'Fallback Tile Song X (-1 = Auto)', kind: 'number', default: -1, min: -1, max: 999 },
          { key: 'vendSongY', label: 'Fallback Tile Song Y (-1 = Auto)', kind: 'number', default: -1, min: -1, max: 999 },
        ],
      },
      {
        title: 'Discord Webhook Live Reporting',
        fields: [
          {
            key: 'SendWebhook',
            label: 'Send Periodic Discord Reports',
            hint: 'Kirim embed status PNB, stok Magplant & Gems',
            kind: 'bool',
            default: true,
          },
          { key: 'Sendme', label: 'Discord Webhook URL', kind: 'string', default: '', maxLen: 512, placeholder: 'https://discord.com/api/webhooks/...' },
          { key: 'DiscorduserID', label: 'Mention User ID', kind: 'string', default: '@Default', maxLen: 128 },
          { key: 'intervalsend', label: 'Interval (Menit)', kind: 'number', default: 30, min: 1, max: 1440 },
        ],
      },
      {
        title: 'Tile IDs, Pathfinding & Client Tweaks',
        fields: [
          { key: 'BackgroundID', label: 'Mag BG ID', kind: 'number', default: 12840, min: 1, max: 999999 },
          { key: 'mpID', label: 'Magplant ID', kind: 'number', default: 5638, min: 1, max: 999999 },
          { key: 'teleID', label: 'Telephone ID', kind: 'number', default: 3898, min: 1, max: 999999 },
          { key: 'DelayTP', label: 'Teleport Delay (ms)', kind: 'number', default: 150, min: 0, max: 10000 },
          { key: 'DelayTPpl', label: 'Delay TP Place (ms)', kind: 'number', default: 120, min: 0, max: 10000 },
          { key: 'LangkahTP', label: 'Teleport Step Tiles', kind: 'number', default: 1, min: 1, max: 100 },
          { key: 'visibles', label: 'Visible Teleport', hint: 'Render posisi tiap step', kind: 'bool', default: false },
          { key: 'buyctngeleg', label: 'Auto Rebuy Cheat', hint: 'Ke world BUY saat habis', kind: 'bool', default: false },
          { key: 'bockt6', label: 'Block PNB Anim', hint: 'Filter packet type 6', kind: 'bool', default: false },
          { key: 'ratakiri', label: 'Potato Throttle', hint: 'Hemat CPU loop', kind: 'bool', default: false },
          { key: 'Antilag', label: 'Antilag', kind: 'bool', default: false },
          { key: 'AutoDonate', label: 'Auto Donate BGL', hint: 'Auto detect Donate Box (7x7)', kind: 'bool', default: false },
          { key: 'donateMinBgl', label: 'Min BGL Donate', kind: 'number', default: 1, min: 1, max: 9999 },
          {
            key: 'CanGhost',
            label: 'Ghost Fly',
            kind: 'enum',
            default: 'yes',
            options: ['yes', 'no'],
            optionLabels: { yes: 'ON (Yes)', no: 'OFF (No)' },
          },
          { key: 'komputpc', label: 'Platform Windows PC', hint: 'Matikan jika di Android', kind: 'bool', default: false },
          { key: 'dobleaccount', label: 'Double Account', kind: 'bool', default: false },
          { key: 'newversi', label: 'New Version Mode', kind: 'bool', default: false },
          { key: 'UIScale', label: 'UI Scale (0.60 - 2.50)', kind: 'string', default: '1.00', maxLen: 8 },
        ],
      },
      {
        title: 'Renting Station Automation (FG 17416)',
        fields: [
          {
            key: 'autobuyrentvend',
            label: 'Enable Auto Rent Clothing',
            hint: 'Otomatis sewa ulang item saat durasi habis',
            kind: 'enum',
            default: 'off',
            options: ['on', 'off'],
            optionLabels: { on: 'ON', off: 'OFF' },
          },
          {
            key: 'autobuypaywall',
            label: 'Auto Rent Paywall',
            hint: 'Auto perpanjang Pay Wall (3x3 area) saat Ghost Fly OFF',
            kind: 'bool',
            default: false,
          },
          { key: 'worldrentvend', label: 'Rent World Name', kind: 'string', default: 'FREERENT', maxLen: 64 },
          { key: 'maximumRentItem', label: 'Max Pieces to Rent', kind: 'number', default: 1, min: 1, max: 10000 },
          { key: 'rentitemID', label: 'Target Item ID (Mray/Mneck)', kind: 'number', default: 16976, min: 1, max: 999999 },
          { key: 'rentvendID', label: 'Renting Station FG ID', kind: 'number', default: 17416, min: 1, max: 999999 },
          { key: 'rentPosX', label: 'Posisi Mesin X (-1 = Auto Scan)', kind: 'number', default: -1, min: -1, max: 999 },
          { key: 'rentPosY', label: 'Posisi Mesin Y (-1 = Auto Scan)', kind: 'number', default: -1, min: -1, max: 999 },
        ],
      },
    ],
  },

  'PTHT-v1': {
    label: 'PTHT V1',
    prefix: 'PTHTCFG1;',
    hiddenKeys: ['WebCfgUrl', 'WebCfgKey'],
    groups: [
      {
        title: 'World & Plant Mode',
        fields: [
          { key: 'Size_World_X', label: 'Size World X', kind: 'number', default: 199, min: 1, max: 999 },
          { key: 'Size_World_Y', label: 'Size World Y (auto)', kind: 'string', default: 'auto', maxLen: 16 },
          {
            key: 'Plant_Mode',
            label: 'Plant Mode',
            kind: 'enum',
            default: 'verti',
            options: ['verti', 'horizontal'],
            optionLabels: { verti: 'Verti', horizontal: 'Horizontal' },
          },
          {
            key: 'Kondisi_Awal',
            label: 'Kondisi Awal',
            kind: 'enum',
            default: 'auto',
            options: ['auto', 'plant', 'harvest'],
            optionLabels: { auto: 'Auto', plant: 'Plant', harvest: 'Harvest' },
          },
          { key: 'ReverseAlur', label: 'Reverse Direction', hint: 'Balik arah alur tanam', kind: 'bool', default: false },
          { key: 'AntimissPT', label: 'Anti Miss Planting', hint: 'Kurangi seed gagal tanam', kind: 'bool', default: false },
          { key: 'norepla', label: 'No Replanting', hint: 'Jangan tanam ulang', kind: 'bool', default: false },
          { key: 'ratakiri', label: 'Potato Mode', hint: 'Hemat CPU/RAM', kind: 'bool', default: false },
        ],
      },
      {
        title: 'Delay, Cycle & Auto Buy UWS',
        fields: [
          { key: 'PT_Delay', label: 'PT Delay (ms)', kind: 'number', default: 60, min: 0, max: 100000 },
          { key: 'HT_Delay', label: 'HT Delay (ms)', kind: 'number', default: 250, min: 0, max: 100000 },
          { key: 'UWS_Delay', label: 'UWS Delay (ms)', kind: 'number', default: 9000, min: 0, max: 100000 },
          { key: 'PTHT_Cycle_Max', label: 'PTHT Cycle Max', kind: 'number', default: 2, min: 1, max: 9999 },
          { key: 'PTHT_Start_Cycle', label: 'Start Cycle', kind: 'number', default: 1, min: 1, max: 9999 },
          { key: 'DelayTP', label: 'Delay Teleport (ms)', kind: 'number', default: 85, min: 0, max: 10000 },
          { key: 'DelayTPpl', label: 'Delay TP Place (ms)', kind: 'number', default: 85, min: 0, max: 10000 },
          { key: 'LangkahTP', label: 'Teleport Steps', kind: 'number', default: 11, min: 1, max: 100 },
          {
            key: 'autobuyuwsvend',
            label: 'Auto Buy UWS (12600)',
            hint: 'Auto-scan vend termurah via tile.extra',
            kind: 'enum',
            default: 'off',
            options: ['on', 'off'],
            optionLabels: { on: 'ON', off: 'OFF' },
          },
          { key: 'worlduwsvend', label: 'UWS Vend World', kind: 'string', default: 'BUYUWS', maxLen: 64 },
          { key: 'maximumBuyItemuws', label: 'Max Buy UWS', kind: 'number', default: 50, min: 1, max: 10000 },
        ],
      },
      {
        title: 'Antilag, Animasi & Platform',
        fields: [
          { key: 'Antilag', label: 'Antilag', hint: 'Kurangi beban render', kind: 'bool', default: true },
          { key: 'Antilag2acc', label: 'Antilag 2 Acc', hint: 'Sinkron dua akun (eksperimental)', kind: 'bool', default: false },
          { key: 'buyctngeleg', label: 'Anti Freeze Cheat', hint: 'Rebuy saat cheat expired', kind: 'bool', default: false },
          { key: 'bockt6', label: 'No Anim Setup', hint: 'Blok paket animasi tipe 6', kind: 'bool', default: false },
          { key: 'visibles', label: 'Visible Mode', hint: 'Tampilkan posisi teleport', kind: 'bool', default: false },
          { key: 'moredelay', label: 'Potato Scan', hint: 'Perlambat scan world', kind: 'bool', default: false },
          {
            key: 'accountRole',
            label: 'Account Role (2 Acc)',
            kind: 'enum',
            default: 'single',
            options: ['single', 'acc1', 'acc2'],
            optionLabels: { single: 'Single Account', acc1: 'Account 1 (Bawah)', acc2: 'Account 2 (Atas / Reverse)' },
          },
          {
            key: 'CanGhost',
            label: 'Ghost Fly',
            kind: 'enum',
            default: 'yes',
            options: ['yes', 'no'],
            optionLabels: { yes: 'ON (Yes)', no: 'OFF (No)' },
          },
          { key: 'komputpc', label: 'Platform Windows PC', hint: 'Matikan jika di Android', kind: 'bool', default: false },
          { key: 'consumable', label: 'Manual Inventory Eat', kind: 'bool', default: false },
          { key: 'EatArroz', label: 'Eat Arroz', kind: 'bool', default: true },
          { key: 'EatClover', label: 'Eat Clover', kind: 'bool', default: false },
          { key: 'EatSongpyeon', label: 'Eat Songpyeon', kind: 'bool', default: true },
          { key: 'newversi', label: 'New Version Mode', kind: 'bool', default: false },
          { key: 'roleSavedAntilag2', label: 'Role Saved Antilag 2', kind: 'bool', default: false },
          { key: 'roleSavedReverse', label: 'Role Saved Reverse', kind: 'bool', default: false },
          { key: 'UIScale', label: 'UI Scale (0.60 - 2.50)', kind: 'string', default: '1.00', maxLen: 8 },
        ],
      },
      {
        title: 'Item IDs & Discord Webhook',
        fields: [
          { key: 'Tree_ID', label: 'Tree ID', kind: 'number', default: 16707, min: 1, max: 999999 },
          { key: 'BackgroundpthtID', label: 'Background ID', kind: 'number', default: 3734, min: 1, max: 999999 },
          { key: 'Plant_ID', label: 'Plant ID', hint: '5640 = Magplant Remote', kind: 'number', default: 5640, min: 1, max: 999999 },
          { key: 'mpPTHTID', label: 'Magplant ID', kind: 'number', default: 5638, min: 1, max: 999999 },
          { key: 'mpID', label: 'Magplant Alt ID', kind: 'number', default: 5638, min: 1, max: 999999 },
          { key: 'Size_World_Y_Bg', label: 'World Y BG ID', kind: 'number', default: 3734, min: 1, max: 999999 },
          { key: 'SendWebhook', label: 'Send Discord Webhook', hint: 'Laporan berkala PTHT ke Discord', kind: 'bool', default: true },
          { key: 'Sendme', label: 'Webhook URL', kind: 'string', default: '', maxLen: 512, placeholder: 'https://discord.com/api/webhooks/...' },
          { key: 'DiscorduserID', label: 'Mention User ID', kind: 'string', default: '@Default', maxLen: 128 },
          { key: 'intervalsend', label: 'Interval (menit)', kind: 'number', default: 30, min: 1, max: 1440 },
        ],
      },
    ],
  },

  PTHT: {
    label: 'PTHT Classic',
    prefix: 'PTHTRAW1;',
    hiddenKeys: [],
    groups: [
      {
        title: 'Target & World',
        fields: [
          { key: 'SeedID', label: 'Seed ID', kind: 'number', default: 16707, min: 1, max: 999999 },
          { key: 'BackgroundID', label: 'Background ID', kind: 'number', default: 3734, min: 0, max: 999999 },
          { key: 'VerticalPlant', label: 'Vertical Plant', kind: 'bool', default: true },
          { key: 'StartCount', label: 'Start Count', kind: 'number', default: 0, min: 0, max: 9999 },
          { key: 'TotalPTHT', label: 'Total PTHT', kind: 'number', default: 3, min: 1, max: 9999 },
          { key: 'PlantY', label: 'Plant Y (0 = Auto)', kind: 'number', default: 0, min: 0, max: 999 },
          { key: 'AutoPlantYByBg', label: 'Auto PlantY dari Bg', kind: 'bool', default: false },
          { key: 'YLimitBgID', label: 'Y Limit Bg ID', kind: 'number', default: 0, min: 0, max: 999999 },
          { key: 'MissTree', label: 'Max Miss Tree', kind: 'number', default: 100, min: 0, max: 9999 },
          { key: 'MirrorPlant', label: 'Mirror Plant', kind: 'bool', default: false },
        ],
      },
      {
        title: 'Delay & Teleport',
        fields: [
          { key: 'DelayTP', label: 'Delay TP (ms)', kind: 'number', default: 70, min: 0, max: 10000 },
          { key: 'DelayTPpl', label: 'Delay TP Place (ms)', kind: 'number', default: 70, min: 0, max: 10000 },
          { key: 'LangkahTP', label: 'Langkah TP', kind: 'number', default: 1, min: 1, max: 100 },
          { key: 'DelayPlant', label: 'Delay Plant (ms)', kind: 'number', default: 80, min: 0, max: 100000 },
          { key: 'DelayHarvest', label: 'Delay Harvest (ms)', kind: 'number', default: 200, min: 0, max: 100000 },
          { key: 'VisibleMode', label: 'Visible Mode', kind: 'bool', default: true },
        ],
      },
      {
        title: 'MRAY, UWS & Vending',
        fields: [
          { key: 'UseMRAY', label: 'Use MRAY', kind: 'bool', default: true },
          { key: 'UseUWS', label: 'Use UWS', kind: 'bool', default: false },
          { key: 'DelayUWS', label: 'Delay UWS (ms)', kind: 'number', default: 10500, min: 0, max: 100000 },
          { key: 'TakeUWS', label: 'Take UWS', kind: 'bool', default: false },
          { key: 'UseVending', label: 'Use Vending', kind: 'bool', default: false },
          { key: 'VendingX', label: 'Vending X', kind: 'number', default: 0, min: 0, max: 999 },
          { key: 'VendingY', label: 'Vending Y', kind: 'number', default: 0, min: 0, max: 999 },
          { key: 'DelayTake', label: 'Delay Take (ms)', kind: 'number', default: 1000, min: 0, max: 100000 },
        ],
      },
      {
        title: 'Device, Respawn & Lainnya',
        fields: [
          { key: 'Android', label: 'Mode Android', kind: 'bool', default: false },
          { key: 'Windows', label: 'Mode Windows', kind: 'bool', default: false },
          { key: 'ConsumeLucky', label: 'Consume Lucky', kind: 'bool', default: false },
          { key: 'AutoBuyCheats', label: 'Auto Buy Cheats', kind: 'bool', default: true },
          { key: 'AutoRemote', label: 'Auto Remote', kind: 'bool', default: false },
          { key: 'AntiLag', label: 'AntiLag', kind: 'bool', default: false },
          { key: 'AutoRespawn', label: 'Auto Respawn', kind: 'bool', default: false },
          { key: 'PointX', label: 'Respawn Point X', kind: 'number', default: 0, min: 0, max: 999 },
          { key: 'PointY', label: 'Respawn Point Y', kind: 'number', default: 0, min: 0, max: 999 },
          { key: 'Radio', label: 'Radio', kind: 'bool', default: false },
          { key: 'Lonely', label: 'Lonely', kind: 'bool', default: false },
        ],
      },
      {
        title: 'Webhook Discord',
        fields: [
          { key: 'WebhookPTHT', label: 'Kirim Webhook', kind: 'bool', default: false },
          { key: 'WebhookUrl', label: 'Webhook URL', kind: 'string', default: '', maxLen: 512, placeholder: 'https://discord.com/api/webhooks/...' },
          { key: 'WebhookInterval', label: 'Interval Webhook (menit)', kind: 'number', default: 5, min: 1, max: 1440 },
          { key: 'DiscordID', label: 'Discord User ID', kind: 'number', default: 0, min: 0, max: 999999999999999 },
        ],
      },
    ],
  },
  'SB-CGT': {
    label: 'SB AIO (SuperBroadcast)',
    prefix: 'SBAIOCFG1;',
    groups: [
      {
        title: 'Target & Teks SuperBroadcast',
        fields: [
          { key: 'start', label: 'Start SB (Counter Awal)', kind: 'number', default: 0, min: 0, max: 99999 },
          { key: 'stop', label: 'Stop SB (Total Target)', kind: 'number', default: 20, min: 1, max: 99999 },
          { key: 'txt', label: 'Text SB', hint: 'Maks 116 karakter (awalan /sb opsional)', kind: 'string', default: '', maxLen: 116, placeholder: '/sb Buy Vend at WORLD' },
          { key: 'ads', label: 'Custom Tag / Ads', hint: 'Ditambahkan di belakang Text SB jika muat', kind: 'string', default: '', maxLen: 80, placeholder: '`c#AIOCommunity' },
          { key: 'sign', label: 'Wrench Sign Mode', hint: 'Scan teks otomatis dari sign yang di-wrench', kind: 'bool', default: true, trueVal: '1', falseVal: '0' },
        ],
      },
      {
        title: 'Fitur & Tampilan',
        fields: [
          { key: 'lag', label: 'Antilag (Lonely + Ignore)', kind: 'bool', default: false, trueVal: '1', falseVal: '0' },
          { key: 'mods', label: 'MODS Nick Style', hint: 'Format /nick berwarna saat /ads', kind: 'bool', default: false, trueVal: '1', falseVal: '0' },
          { key: 'scale', label: 'UI Scale', kind: 'number', integer: false, default: 1.0, min: 0.75, max: 1.5 },
        ],
      },
      {
        title: 'Webhook Discord',
        fields: [
          { key: 'hook', label: 'Kirim Webhook SB', kind: 'bool', default: true, trueVal: '1', falseVal: '0' },
          { key: 'wh', label: 'Webhook URL', kind: 'string', default: '', maxLen: 512, placeholder: 'https://discord.com/api/webhooks/...' },
        ],
      },
    ],
  },
};

function parseLuaWebConfigTag(source) {
  if (typeof source !== 'string') return null;
  const match = source.match(/--\[\[\s*@WEB_CONFIG\s*([\s\S]*?)\]\]/);
  if (!match) return null;
  try {
    const parsed = JSON.parse(match[1].trim());
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.groups)) return null;
    return {
      label: String(parsed.label || 'Script'),
      prefix: typeof parsed.prefix === 'string' && /^[A-Z][A-Z0-9_]{2,15};$/.test(parsed.prefix)
        ? parsed.prefix
        : 'CFG1;',
      hiddenKeys: Array.isArray(parsed.hiddenKeys) ? parsed.hiddenKeys : [],
      groups: parsed.groups,
    };
  } catch {
    return null;
  }
}

function autoDetectSchemaFromLua(scriptName, source) {
  if (typeof source !== 'string' || !source) return null;

  // 1. Cek tag eksplisit --[[ @WEB_CONFIG { ... } ]]
  const tagged = parseLuaWebConfigTag(source);
  if (tagged) return tagged;

  // 2. Auto-detect pola cfgField("key", "kind", ..., opts)
  const prefixMatch = source.match(/CONFIG_(?:EXPORT_)?PREFIX\s*=\s*"([A-Z][A-Z0-9_]{2,15};)"/);
  const prefix = prefixMatch ? prefixMatch[1] : 'CFG1;';
  const cfgFields = [];
  const cfgRe = /cfgField\(\s*"([A-Za-z0-9_]+)"\s*,\s*"(bool|number|string)"([^\n]*)/g;
  let m;
  while ((m = cfgRe.exec(source)) !== null) {
    const key = m[1];
    const kind = m[2];
    const rest = m[3] || '';
    if (key === 'WebCfgUrl' || key === 'WebCfgKey') continue;
    const enumMatch = rest.match(/enum\s*=\s*\{([^}]+)\}/);
    if (enumMatch) {
      const options = Array.from(enumMatch[1].matchAll(/"([^"]+)"/g)).map((x) => x[1]);
      if (options.length > 0) {
        cfgFields.push({ key, label: key, kind: 'enum', default: options[0], options });
        continue;
      }
    }
    const minM = rest.match(/min\s*=\s*(-?\d+)/);
    const maxM = rest.match(/max\s*=\s*(-?\d+)/);
    cfgFields.push({
      key,
      label: key,
      kind,
      default: kind === 'bool' ? false : kind === 'number' ? 0 : '',
      ...(minM ? { min: Number(minM[1]) } : {}),
      ...(maxM ? { max: Number(maxM[1]) } : {}),
    });
  }
  if (cfgFields.length > 0) {
    return {
      label: scriptName,
      prefix,
      hiddenKeys: ['WebCfgUrl', 'WebCfgKey'],
      groups: [{ title: 'Pengaturan (Auto-Detect)', fields: cfgFields }],
    };
  }

  // 3. Auto-detect variabel global fallback di bagian atas (Key = Key or default)
  const head = source.split('\n').slice(0, 120).join('\n');
  const globalFields = [];
  const seen = new Set();
  for (const line of head.split('\n')) {
    const bMatch = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\1\s*==\s*nil\s+and\s+(true|false)\s+or\s+\1/);
    if (bMatch && !seen.has(bMatch[1])) {
      seen.add(bMatch[1]);
      globalFields.push({ key: bMatch[1], label: bMatch[1], kind: 'bool', default: bMatch[2] === 'true' });
      continue;
    }
    const nMatch = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\1\s+or\s+(-?\d+)\s*$/);
    if (nMatch && !seen.has(nMatch[1])) {
      seen.add(nMatch[1]);
      globalFields.push({ key: nMatch[1], label: nMatch[1], kind: 'number', default: Number(nMatch[2]) });
      continue;
    }
    const sMatch = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\1\s+or\s+"([^"]*)"\s*$/);
    if (sMatch && !seen.has(sMatch[1])) {
      seen.add(sMatch[1]);
      globalFields.push({ key: sMatch[1], label: sMatch[1], kind: 'string', default: sMatch[2] });
    }
  }
  if (globalFields.length > 0) {
    return {
      label: scriptName,
      prefix: 'RAWCFG1;',
      hiddenKeys: [],
      groups: [{ title: 'Pengaturan (Auto-Detect)', fields: globalFields }],
    };
  }

  return null;
}

const SCHEMA_ALIASES = {
  'PTHT-v1-BETA-CGT': 'PTHT-v1',
  'SB-Bothax': 'SB-CGT',
  'SBAIO-CGT': 'SB-CGT',
  SBAIO: 'SB-CGT',
};

function getSchema(scriptName, luaSource) {
  if (SCHEMAS[scriptName]) return SCHEMAS[scriptName];
  const aliased = SCHEMA_ALIASES[scriptName] || String(scriptName || '').replace(/-(?:CGT|Bothax)$/i, '');
  if (SCHEMAS[aliased]) return SCHEMAS[aliased];
  return autoDetectSchemaFromLua(scriptName, luaSource);
}

function listSupportedScripts() {
  return Object.keys(SCHEMAS);
}

function parseRawPairs(schema, rawString) {
  const map = {};
  if (typeof rawString !== 'string' || !rawString.startsWith(schema.prefix)) {
    return map;
  }
  const body = rawString.slice(schema.prefix.length);
  for (const part of body.split(';')) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx);
    const val = decodeCfgText(part.slice(eqIdx + 1));
    map[key] = val;
  }
  return map;
}

function parseConfigValues(scriptName, rawString, luaSource) {
  const schema = getSchema(scriptName, luaSource);
  if (!schema) return null;
  const rawMap = parseRawPairs(schema, rawString);
  const values = {};

  for (const group of schema.groups) {
    for (const field of group.fields) {
      if (Object.prototype.hasOwnProperty.call(rawMap, field.key)) {
        const raw = rawMap[field.key];
        if (field.kind === 'bool') {
          const tv = field.trueVal !== undefined ? field.trueVal : 'true';
          values[field.key] = raw === tv || raw === 'true' || raw === '1';
        } else if (field.kind === 'number') {
          const n = Number(raw);
          values[field.key] = Number.isFinite(n) ? n : field.default;
        } else {
          values[field.key] = raw;
        }
      } else {
        values[field.key] = field.default;
      }
    }
  }
  return values;
}

function normalizeFieldValue(field, rawInput) {
  if (field.kind === 'bool') {
    return rawInput === 'on' || rawInput === 'true' || rawInput === '1' || rawInput === true;
  }

  if (field.kind === 'number') {
    const rawStr = String(rawInput ?? '').trim();
    if (rawStr === '') return field.default;
    const n = Number(rawStr);
    if (!Number.isFinite(n)) {
      throw new Error(`${field.label} harus berupa angka`);
    }
    const val = field.integer === false ? n : Math.trunc(n);
    if (field.min !== undefined && val < field.min) {
      throw new Error(`${field.label} minimal ${field.min}`);
    }
    if (field.max !== undefined && val > field.max) {
      throw new Error(`${field.label} maksimal ${field.max}`);
    }
    return val;
  }

  const str = String(rawInput ?? '').replace(/[\r\n\t\u0000]/g, '').trim();
  if (field.kind === 'enum') {
    if (field.options.includes(str)) return str;
    return field.default;
  }

  const maxLen = field.maxLen || 256;
  if (str.length > maxLen) {
    throw new Error(`${field.label} maksimal ${maxLen} karakter`);
  }
  return str;
}

function serializeConfigForm(scriptName, formBody, existingRaw, luaSource) {
  const schema = getSchema(scriptName, luaSource);
  if (!schema) {
    throw new Error('Script ini belum mendukung editor form');
  }

  const existingMap = parseRawPairs(schema, existingRaw);
  const parts = [];

  for (const group of schema.groups) {
    for (const field of group.fields) {
      let val = normalizeFieldValue(field, formBody ? formBody[field.key] : undefined);
      if (field.kind === 'bool' && (field.trueVal !== undefined || field.falseVal !== undefined)) {
        val = val ? (field.trueVal ?? 'true') : (field.falseVal ?? 'false');
      }
      parts.push(`${field.key}=${encodeCfgText(val)}`);
    }
  }

  for (const hk of schema.hiddenKeys || []) {
    const val = Object.prototype.hasOwnProperty.call(existingMap, hk) ? existingMap[hk] : '';
    parts.push(`${hk}=${encodeCfgText(val)}`);
  }

  return schema.prefix + parts.join(';');
}

module.exports = {
  getSchema,
  listSupportedScripts,
  parseConfigValues,
  serializeConfigForm,
  encodeCfgText,
  decodeCfgText,
};

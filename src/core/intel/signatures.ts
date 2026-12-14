import type { SourceId, Threat } from './common';

export interface SignatureType {
  id: string;
  name: string;
  /** How the type looks in the probe scanner. */
  scanner: string;
  contents: string;
  equipment: string;
  hazards: string;
  alpha: string;
  threat: Threat;
  link: string;
  linkText: string;
  source: SourceId;
}

export const SIGNATURES: SignatureType[] = [
  {
    id: 'wormhole', name: 'Wormhole', scanner: 'Wormhole, назва Unstable Wormhole', contents: 'Тимчасовий прохід в іншу систему. Код на кшталт B274 видно після прильоту.',
    equipment: 'Core probes, щоб знайти зворотний шлях', hazards: 'Може зникнути за вами, з того боку можливі гравці, Local у W-space мовчить.', alpha: 'Так', threat: 'care',
    link: 'exploration/wormholes', linkText: 'Визначити червоточину', source: 'wormholes',
  },
  {
    id: 'relic', name: 'Relic Site', scanner: 'Relic Site', contents: 'Контейнери зі salvage та матеріалами T2-ригів.', equipment: 'Relic Analyzer, навичка Archaeology',
    hazards: 'Піратські сайти без NPC. Forgotten, бойові руїни та W-space сайти Sleepers небезпечні.', alpha: 'Так, Archaeology до III', threat: 'calm', link: 'exploration/sites', linkText: 'Перевірити назву', source: 'sites',
  },
  {
    id: 'data', name: 'Data Site', scanner: 'Data Site', contents: 'Контейнери з datacores, decryptors, кресленнями та деталями.', equipment: 'Data Analyzer, навичка Hacking',
    hazards: 'Від спокійних до смертельних: сюди ж належать Ghost Site, Sleeper Cache, Unsecured та AEGIS.', alpha: 'Так, Hacking до III', threat: 'care', link: 'exploration/sites', linkText: 'Перевірити назву', source: 'sites',
  },
  {
    id: 'gas', name: 'Gas Site', scanner: 'Gas Site', contents: 'Газові хмари: Mykoserocin, Cytoserocin або Fullerite.', equipment: 'Gas Cloud Scoop чи Harvester, навичка Gas Cloud Harvesting',
    hazards: 'Залежать від конкретного сайту: шкода від хмари, NPC, відкладені Sleepers у W-space.', alpha: 'Так, навичка до III', threat: 'care', link: 'gas/sites', linkText: 'Газові сайти', source: 'gas',
  },
  {
    id: 'ore', name: 'Ore Site', scanner: 'Ore Site', contents: 'Приховані поклади руди. Частина рудних сайтів видна без зондів як аномалії.', equipment: 'Mining laser або strip miner',
    hazards: 'Гравці та місцеві NPC. Довге перебування на одному місці.', alpha: 'Так, без барж і Mercoxit', threat: 'care', link: 'ore', linkText: 'Руда й вартість', source: 'signatures',
  },
  {
    id: 'combat', name: 'Combat Site', scanner: 'Combat Site', contents: 'Комплекс із acceleration gate, хвилями NPC та шансом на фракційні модулі.', equipment: 'Бойовий корабель',
    hazards: 'NPC одразу. Кораблю розвідки тут нічого робити.', alpha: 'Так, з відповідним кораблем', threat: 'danger', link: '', linkText: '', source: 'signatures',
  },
];

export const SCAN_STEPS: [at: string, text: string][] = [
  ['25%', 'Стає відомий тип сигнатури'],
  ['75%', 'Стає відома назва: вже можна вирішувати, чи летіти'],
  ['100%', 'Можна варпати'],
];

export const SCAN_LEVELS: [level: string, strength: string][] = [['I–III', '42, базові зонди з Astrometrics I'], ['IV', 'від 72'], ['V', 'від 104']];

export const SCAN_TIPS: string[] = [
  'Core probes бачать лише сигнатури, зате точніші на 0,25 AU. Combat probes бачать ще й кораблі, дрони та структури.',
  'Сигнатури з\'являються в межах 4 AU від небесних тіл. Порожній космос далі сканувати немає сенсу.',
  'Одна крапка означає, що результат бачать щонайменше чотири зонди. Дві крапки або коло: змістіть зонди й повторіть.',
  'Беріть удвічі більше зондів, ніж запускаєте: launcher сам заряджає наступний комплект. Увімкнене маскування перериває перезарядку.',
  'Сигнатури типу Gas, Relic, Data, Wormhole потребують зондів. Аномалії видно в сканері одразу, без навичок.',
];

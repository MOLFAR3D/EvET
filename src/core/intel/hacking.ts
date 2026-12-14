/** Analyzer numbers come from the SDE, behaviour of subsystems from the EVE University article. */
export const ANALYZERS = [
  { name: 'Data Analyzer I / Relic Analyzer I', coherence: 40, strength: 20, slots: 3, skill: 'Hacking I / Archaeology I', alpha: true },
  { name: 'Data Analyzer II / Relic Analyzer II', coherence: 60, strength: 30, slots: 3, skill: 'Hacking V / Archaeology V', alpha: false },
  { name: "'Ligature' Integrated Analyzer", coherence: 20, strength: 20, slots: 1, skill: 'обидві навички I', alpha: true },
  { name: "'Zeugma' Integrated Analyzer", coherence: 30, strength: 30, slots: 1, skill: 'обидві навички V', alpha: false },
  { name: 'Purloined Sansha Data Analyzer', coherence: 80, strength: 40, slots: 3, skill: 'Hacking I, лише data', alpha: true },
] as const;

export const HACK_SHIPS = [
  { name: 'Magnate, Heron, Imicus, Probe', bonus: 5, note: 'T1, доступні Alpha. Плюс 7,5% сили зондів за рівень навички фрегата.' },
  { name: 'Covert Ops, Astero, Stratios, Metamorphosis', bonus: 10, note: 'Можуть нести Covert Ops Cloaking Device II. Cloaking недоступна Alpha.' },
] as const;

export interface Subsystem {
  name: string;
  kind: 'core' | 'defense' | 'utility' | 'cache';
  effect: string;
  advice: string;
}
export const SUBSYSTEMS: Subsystem[] = [
  { name: 'System Core', kind: 'core', effect: 'Мета злому. Колір показує складність: що червоніше, то сильніший захист навколо.', advice: 'Знайшли рано, все одно спершу приберіть Suppressor, якщо він видимий.' },
  { name: 'Firewall', kind: 'defense', effect: 'Багато coherence, мала strength.', advice: 'Б\'є слабо, зате довго. Зручна ціль для Kernel Rot.' },
  { name: 'Anti-Virus', kind: 'defense', effect: 'Мало coherence, велика strength.', advice: 'Обійдіть або зніміть під Polymorphic Shield чи Secondary Vector.' },
  { name: 'Restoration Node', kind: 'defense', effect: 'Щоходу дає +20 coherence випадковій захисній підсистемі, але не System Core.', advice: 'Знищуйте першою.' },
  { name: 'Virus Suppressor', kind: 'defense', effect: 'Знижує силу вашого вірусу на 15, мінімум лишається 10.', advice: 'Знищуйте першою, найкраще Secondary Vector.' },
  { name: 'Self Repair', kind: 'utility', effect: 'Три ходи поспіль додає 5–10 coherence. Верхньої межі немає.', advice: 'Вмикайте одразу, чекати немає сенсу.' },
  { name: 'Kernel Rot', kind: 'utility', effect: 'Зменшує coherence цілі на 50%.', advice: 'Бережіть для System Core або Firewall з повним запасом.' },
  { name: 'Polymorphic Shield', kind: 'utility', effect: 'Поглинає дві наступні атаки на вірус.', advice: 'Вмикайте перед Anti-Virus.' },
  { name: 'Secondary Vector', kind: 'utility', effect: 'Три ходи знімає з цілі по 20 coherence без удару у відповідь.', advice: 'Найкраще проти Virus Suppressor та Anti-Virus.' },
  { name: 'Data Cache', kind: 'cache', effect: 'Порівну шансів на захист або корисну підсистему.', advice: 'Відкривайте останнім, коли сусідні вузли вже розвідані.' },
];
export const SUBSYSTEM_LABELS: Record<Subsystem['kind'], string> = { core: 'Ядро', defense: 'Захист', utility: 'Допомога', cache: 'Невідоме' };

export const HACK_RULES: string[] = [
  'Число 1–5 на порожньому вузлі це відстань до найближчого ядра, корисної підсистеми або Data Cache. 5 означає п\'ять і більше. Про захист число нічого не каже.',
  'Ідіть туди, де числа меншають. П\'ятірка біля краю означає, що в тому кутку немає нічого корисного.',
  'Правило шести: вузол із шістьма сусідами або не має захисту, або стоїть поруч із ядром. Відкривайте такі першими.',
  'Правило восьми: ядро зазвичай не ближче ніж за 8 вузлів від старту.',
  'Атака покрокова: спершу б\'єте ви, ціль відповідає, лише якщо вціліла.',
  'Корисну підсистему забирайте одразу, бо сусідній захист може перекрити до неї шлях.',
  'Закрите вікно, вихід за дальність модуля або початок варпу рахуються як невдача.',
  'У звичайних піратських сайтах контейнер знищує друга невдача. У Ghost Site і Sleeper Cache небезпечна вже перша.',
];

/** Coherence and strength of a fitted ship. Rig: Memetic Algorithm Bank I for data, Emission Scope Sharpener I for relic. */
export const virusOf = (moduleCoherence: number, moduleStrength: number, skill: number, shipBonus: number, rigs: number) => ({
  coherence: moduleCoherence + skill * 10 + rigs * 10,
  strength: moduleStrength + shipBonus,
});

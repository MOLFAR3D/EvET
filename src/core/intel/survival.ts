import type { Threat } from './common';

export interface Check { title: string; text: string; level: Threat }
export const SURVIVAL: { title: string; items: Check[] }[] = [
  {
    title: 'Перед вильотом', items: [
      { title: 'Втрата вже врахована', text: 'Летіть лише тим кораблем і клоном, які готові втратити. Ціну вантажу рахуйте після кожного сайту.', level: 'care' },
      { title: 'Зонди й запас', text: 'Core probes удвічі більше, ніж запускаєте: launcher сам зарядить другий комплект.', level: 'calm' },
      { title: 'Порожній трюм', text: 'Здобич вивозьте частинами. Вантаж видно cargo scanner.', level: 'care' },
    ],
  },
  {
    title: 'Одразу в новій системі', items: [
      { title: 'Закладка на вхід', text: 'Червоточина або брама повернення зберігається раніше за все інше.', level: 'danger' },
      { title: 'D-Scan', text: 'Кнопка Directional Scanner, 14,3 AU. Шукайте combat probes, кораблі гравців, wrecks і мобільні бульбашки.', level: 'danger' },
      { title: 'Safe spot', text: 'Зробіть закладку в польоті між об\'єктами, не на прямій між популярними точками. Скануйте звідти, а не від брами.', level: 'care' },
      { title: 'Local не все покаже', text: 'У K-space нове ім\'я в чаті це сигнал. У W-space чат мовчить, доки ніхто не пише.', level: 'danger' },
    ],
  },
  {
    title: 'На сайті', items: [
      { title: 'Звірте назву', text: 'Unsecured, Forgotten, Covert Research Facility, Sleeper Cache, AEGIS і SCC не для беззбройного фрегата.', level: 'danger' },
      { title: 'Приціл на вихід', text: 'Виберіть планету або safe spot і тримайте корабель вирівняним, коли не зламуєте.', level: 'care' },
      { title: 'Ритм D-Scan', text: 'Натискайте щокілька секунд, також під час злому. Combat probes ближче ніж за кілька AU означають, що вас шукають.', level: 'danger' },
      { title: 'Дистанція', text: 'Тримайтеся рухомо біля контейнера в межах дальності аналізатора, не стійте впритул до точки прильоту.', level: 'care' },
    ],
  },
  {
    title: 'Коли з\'явився чужий', items: [
      { title: 'Спершу варп, потім думка', text: 'Незавершений контейнер дешевший за корабель. Ідіть на safe spot, а не на станцію чи сонце.', level: 'danger' },
      { title: 'Капсула', text: 'Якщо корабель знищено, одразу варпайте капсулою на будь-яку планету.', level: 'danger' },
      { title: 'Другий safe spot', text: 'Міняйте місце, якщо бачите combat probes: одну точку вирахують за хвилину.', level: 'care' },
    ],
  },
  {
    title: 'Дорога назад', items: [
      { title: 'Перевірте червоточину', text: 'Show Info: час життя і запас маси могли змінитися, поки ви працювали.', level: 'care' },
      { title: 'Поляризація', text: 'Не повертайтеся перевірити той бік, якщо за 5 хвилин доведеться пройти знову.', level: 'care' },
      { title: 'Останній стрибок', text: 'Найнебезпечніша брама та, що веде з lowsec у highsec. Гляньте zKillboard або карту втрат до стрибка.', level: 'danger' },
    ],
  },
];

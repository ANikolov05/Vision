/** Текстовете на избора на място. Зрителят се заговаря на „ти“. */
import type { FloorLayout, Mode } from '../schema';
import type { ViewFacts } from '../seatmap';
import type { Dict } from './index';

/** 5, 6, 7 → „5–7“; 5, 7 → „5, 7“. */
export function numberRanges(seats: readonly number[]): string {
  const out: string[] = [];
  for (let i = 0; i < seats.length; ) {
    let j = i;
    while (j + 1 < seats.length && seats[j + 1] === seats[j]! + 1) j++;
    out.push(j > i ? `${seats[i]}–${seats[j]}` : `${seats[i]}`);
    i = j + 1;
  }
  return out.join(', ');
}

const bg = {
  panel: 'Избор на място',
  home: 'Към началото',
  demoBadge: 'Демо с примерни данни',
  demoNote: 'Цените и заетите места са измислени. Тук нищо не се продава.',
  unofficial: 'Неофициално демо',
  unofficialNote: 'Залата не участва в това демо и не го е одобрявала.',
  approximate: 'Приблизителни размери',
  approximateSource: 'Размерите на залата не са потвърдени.',
  approximateNote: 'Истинската гледка може да се различава.',
  heights: 'Височините на сградите са приблизителни',
  licence: 'Текст на лиценза',
  fictional: 'Измислена зала',
  fictionalNote: 'Такава зала не съществува. Направена е само за демото.',
  noScript: 'За 3D залата и избора на място включи JavaScript.',
  plan: 'Схема на залата отгоре',

  modes: { concert: 'Концерт', basketball: 'Баскетбол', volleyball: 'Волейбол', ring: 'Бокс и ММА' } satisfies Record<Mode, string>,
  modeGroup: 'Вид събитие',
  eventSelect: 'Събитие',
  layouts: {
    seated: 'Със седящи места',
    standing: 'С правостоящи',
    court: 'Игрище',
    ring: 'Ринг с места около него',
  } satisfies Record<FloorLayout, string>,

  pricesByStand: 'Цени по трибуни',
  standHead: 'Трибуна',
  priceHead: 'Категории и цени за едно място',

  mapToggle: 'Схема',
  listToggle: 'Списък',
  viewTools: 'Изглед',
  zoomIn: 'Приближи',
  zoomOut: 'Отдалечи',
  turnLeft: 'Завърти наляво',
  turnRight: 'Завърти надясно',
  canvas: '3D модел на залата. Със стрелките го завърташ, с плюс и минус приближаваш. Всички сектори и места ги има и в „Списък“.',

  loading3d: 'Подреждам 3D залата…',
  loadingEvent: 'Сменям събитието…',
  loadFailed: 'Данните за залата не се заредиха. Провери връзката и опитай пак.',
  eventFailed: 'Събитието не се зареди. Провери връзката и опитай пак.',
  retry: 'Опитай пак',
  no3d: 'Браузърът ти не показва 3D. Избери сектор от схемата.',
  failed3d: '3D изгледът не се зареди. Избираш същите места от схемата.',
  lost3d: '3D изгледът спря. Изборът ти е запазен и продължаваш от схемата.',

  overviewTitle: 'Избери сектор',
  overview3d: 'Докосни сектор в залата. Завърти с плъзгане.',
  overviewHero: 'Докосни сектор в залата или го избери от списъка.',
  overviewMap: 'Докосни сектор в схемата.',
  overviewList: 'Секторите са подредени по трибуни.',
  sectorSelect: 'Сектор от списък',
  categories: 'Филтър по цена',
  filtered: (n: number, price: string) => `${n === 1 ? '1 сектор' : `${n} сектора`} по ${price}`,
  filterOff: 'Показани са всички сектори',
  closedSectors: (ids: string) => `Затворени за това събитие: ${ids}`,
  noFiltered: 'Няма сектори в тази категория.',

  sector: (id: string) => `Сектор ${id}`,
  zone: (id: string) => `Зона ${id}`,
  free: (n: string, one: boolean) => (one ? '1 свободно място' : `${n} свободни места`),
  freeTickets: (n: string, one: boolean) => (one ? '1 свободен билет' : `${n} свободни билета`),
  freeShort: (n: string, one: boolean) => (one ? '1 свободно' : `${n} свободни`),
  closed: 'затворен',
  perSeat: (price: string) => `${price} за място`,
  perTicket: (price: string) => `${price} за билет`,
  sectorHint: 'Докосни място за гледката.',
  sectorHintList: 'Избери ред и място.',
  zoneHint: 'Правостоящи, без номера. Докосни точка в зоната за гледката.',
  seatFree: 'Свободно',
  seatTaken: 'Заето',
  seatMine: 'Избрано',
  back: 'Назад',
  suggest: 'Предложи',
  zoneView: 'Виж от зоната',
  fewer: 'По-малко билети',
  more: 'Повече билети',
  tickets: (n: number) => (n === 1 ? '1 билет' : `${n} билета`),
  quantity: 'Брой билети',
  noAdjacentHere: (n: number) => (n === 1 ? 'Това място е заето' : `Тук няма ${n} съседни свободни места`),
  noAdjacentSector: (n: number) => (n === 1 ? 'Няма свободни места в този сектор' : `Няма ${n} съседни места в този сектор`),
  taken: 'Това място е заето',
  towardsStage: 'Към сцената',
  towardsCourt: 'Към игрището',
  towardsRing: 'Към ринга',
  stage: 'Сцена',
  court: 'Игрище',
  ring: 'Ринг',

  row: (row: number) => `Ред ${row}`,
  seatLine: (row: number, seats: readonly number[]) =>
    `Ред ${row}, ${seats.length > 1 ? 'места' : 'място'} ${numberRanges(seats)}`,
  seatLabel: (row: number, seat: number, state: 'free' | 'taken' | 'held') =>
    `Ред ${row}, място ${seat}, ${{ free: 'свободно', taken: 'заето', held: 'задържано' }[state]}`,
  fromZone: 'Гледка от зоната',
  lookAround: 'Плъзни, за да се огледаш.',
  planSight: 'Схемата показва накъде гледаш.',
  otherSeat: 'Друго място',
  otherSpot: 'Друга точка',
  confirm: (n: number): string => (n === 1 ? 'Избери мястото' : 'Избери местата'),
  confirmZone: (n: number): string => (n === 1 ? 'Избери билета' : 'Избери билетите'),
  facts: 'Какво се вижда оттук',
  about: 'около',
  metres: (n: string) => `${n} м`,
  toStage: 'до сцената',
  toCourt: 'до средата на игрището',
  toRing: 'до средата на ринга',
  eyes: 'очи над терена',
  place: (place: ViewFacts['place'], mode: Mode): string =>
    ({
      front: 'срещу сцената',
      slight: 'леко встрани',
      side: 'отстрани',
      midcourt: 'откъм средата',
      corner: 'към ъгъла',
      baseline: mode === 'basketball' ? 'зад коша' : 'зад крайната линия',
      ringside: 'край ринга',
    })[place],
  seatsTaken: (seats: readonly number[], count: number) =>
    count === seats.length
      ? `${count === 1 ? 'Мястото е заето' : 'Местата са заети'} за това събитие. Избери ${count === 1 ? 'друго' : 'други'}.`
      : `${seats.length === 1 ? 'Място' : 'Места'} ${numberRanges(seats)} ${seats.length === 1 ? 'е заето' : 'са заети'} за това събитие. Избери други.`,
  suggestOthers: (n: number): string => (n === 1 ? 'Предложи друго' : 'Предложи други'),
  sectorClosed: (id: string, zone: boolean) =>
    zone ? `Зона ${id} е затворена за това събитие. Избери друга.` : `Сектор ${id} е затворен за това събитие. Избери друг.`,
  sectorMissing: (id: string, zone: boolean) =>
    zone ? `Зона ${id} я няма при това събитие. Избери сектор.` : `Сектор ${id} го няма при това събитие. Избери друг.`,

  chosenTitle: 'Твоят избор',
  chosenNote: 'Това е демо: нищо не е купено или запазено.',
  chosenNoteLive: 'Още нищо не е купено или запазено.',
  toView: 'Към гледката',
  startOver: 'Избери отначало',
  total: (price: string) => `Общо ${price}`,
};

export type PickerText = typeof bg;

const en: PickerText = {
  panel: 'Seat selection',
  home: 'Home',
  demoBadge: 'Demo with sample data',
  demoNote: 'Prices and taken seats are made up. Nothing is sold here.',
  unofficial: 'Unofficial demo',
  unofficialNote: 'The venue is not involved in this demo and has not approved it.',
  approximate: 'Approximate sizes',
  approximateSource: 'The venue’s dimensions are unconfirmed.',
  approximateNote: 'The real view may differ.',
  heights: 'Building heights are approximate',
  licence: 'Licence text',
  fictional: 'Invented venue',
  fictionalNote: 'This venue does not exist. It was made for the demo.',
  noScript: 'Turn on JavaScript to see the 3D hall and pick a seat.',
  plan: 'Plan of the venue from above',

  modes: { concert: 'Concert', basketball: 'Basketball', volleyball: 'Volleyball', ring: 'Boxing and MMA' },
  modeGroup: 'Type of event',
  eventSelect: 'Event',
  layouts: { seated: 'Seated', standing: 'With standing', court: 'Court', ring: 'Ring with floor seats' },

  pricesByStand: 'Prices by stand',
  standHead: 'Stand',
  priceHead: 'Categories and price per seat',

  mapToggle: 'Plan',
  listToggle: 'List',
  viewTools: 'View',
  zoomIn: 'Zoom in',
  zoomOut: 'Zoom out',
  turnLeft: 'Turn left',
  turnRight: 'Turn right',
  canvas: '3D model of the venue. Arrow keys turn it, plus and minus zoom. Every sector and seat is also under “List”.',

  loading3d: 'Setting up the 3D hall…',
  loadingEvent: 'Changing the event…',
  loadFailed: 'The venue data did not load. Check your connection and try again.',
  eventFailed: 'The event did not load. Check your connection and try again.',
  retry: 'Try again',
  no3d: 'Your browser cannot show 3D. Pick a sector on the plan.',
  failed3d: 'The 3D view did not load. You can pick the same seats on the plan.',
  lost3d: 'The 3D view stopped. Your choice is kept and you can go on with the plan.',

  overviewTitle: 'Pick a sector',
  overview3d: 'Tap a sector in the hall. Drag to turn it.',
  overviewHero: 'Tap a sector in the hall or pick one from the list.',
  overviewMap: 'Tap a sector on the plan.',
  overviewList: 'Sectors are grouped by stand.',
  sectorSelect: 'Sector from a list',
  categories: 'Filter by price',
  filtered: (n, price) => `${n === 1 ? '1 sector' : `${n} sectors`} at ${price}`,
  filterOff: 'Showing all sectors',
  closedSectors: (ids) => `Closed for this event: ${ids}`,
  noFiltered: 'No sectors in this category.',

  sector: (id) => `Sector ${id}`,
  zone: (id) => `Zone ${id}`,
  free: (n, one) => (one ? '1 free seat' : `${n} free seats`),
  freeTickets: (n, one) => (one ? '1 ticket left' : `${n} tickets left`),
  freeShort: (n) => `${n} free`,
  closed: 'closed',
  perSeat: (price) => `${price} per seat`,
  perTicket: (price) => `${price} per ticket`,
  sectorHint: 'Tap a seat to see the view.',
  sectorHintList: 'Pick a row and a seat.',
  zoneHint: 'Standing, no numbers. Tap a spot in the zone to see the view.',
  seatFree: 'Free',
  seatTaken: 'Taken',
  seatMine: 'Selected',
  back: 'Back',
  suggest: 'Suggest',
  zoneView: 'See the view',
  fewer: 'Fewer tickets',
  more: 'More tickets',
  tickets: (n) => (n === 1 ? '1 ticket' : `${n} tickets`),
  quantity: 'Number of tickets',
  noAdjacentHere: (n) => (n === 1 ? 'This seat is taken' : `There are no ${n} free seats together here`),
  noAdjacentSector: (n) => (n === 1 ? 'No free seats in this sector' : `No ${n} seats together in this sector`),
  taken: 'This seat is taken',
  towardsStage: 'Towards the stage',
  towardsCourt: 'Towards the court',
  towardsRing: 'Towards the ring',
  stage: 'Stage',
  court: 'Court',
  ring: 'Ring',

  row: (row) => `Row ${row}`,
  seatLine: (row, seats) => `Row ${row}, ${seats.length > 1 ? 'seats' : 'seat'} ${numberRanges(seats)}`,
  seatLabel: (row, seat, state) => `Row ${row}, seat ${seat}, ${state}`,
  fromZone: 'View from the zone',
  lookAround: 'Drag to look around.',
  planSight: 'The plan shows which way you face.',
  otherSeat: 'Other seat',
  otherSpot: 'Other spot',
  confirm: (n) => (n === 1 ? 'Choose this seat' : 'Choose these seats'),
  confirmZone: (n) => (n === 1 ? 'Choose this ticket' : 'Choose these tickets'),
  facts: 'What the view is like',
  about: 'about',
  metres: (n) => `${n} m`,
  toStage: 'to the stage',
  toCourt: 'to centre court',
  toRing: 'to the centre of the ring',
  eyes: 'eyes above the floor',
  place: (place, mode) =>
    ({
      front: 'facing the stage',
      slight: 'slightly to the side',
      side: 'from the side',
      midcourt: 'near the centre line',
      corner: 'towards the corner',
      baseline: mode === 'basketball' ? 'behind the basket' : 'behind the end line',
      ringside: 'at the ring',
    })[place],
  seatsTaken: (seats, count) =>
    count === seats.length
      ? `${count === 1 ? 'This seat is' : 'These seats are'} taken for this event. Pick ${count === 1 ? 'another one' : 'others'}.`
      : `${seats.length === 1 ? 'Seat' : 'Seats'} ${numberRanges(seats)} ${seats.length === 1 ? 'is' : 'are'} taken for this event. Pick others.`,
  suggestOthers: (n) => (n === 1 ? 'Suggest another' : 'Suggest others'),
  sectorClosed: (id, zone) => `${zone ? 'Zone' : 'Sector'} ${id} is closed for this event. Pick another one.`,
  sectorMissing: (id, zone) => `${zone ? 'Zone' : 'Sector'} ${id} does not exist for this event. Pick another one.`,

  chosenTitle: 'Your choice',
  chosenNote: 'This is a demo: nothing has been bought or reserved.',
  chosenNoteLive: 'Nothing has been bought or reserved yet.',
  toView: 'Back to the view',
  startOver: 'Start over',
  total: (price) => `Total ${price}`,
};

export const pickerText: Dict<PickerText> = { bg, en };

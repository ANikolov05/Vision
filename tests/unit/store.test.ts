import { describe, expect, it } from 'vitest';
import { EventConfig, Venue, type EventInput, type VenueInput } from '../../src/schema';
import { pickerText } from '../../src/i18n/picker';
import { buildSeatMap, findSeat, type SeatMap } from '../../src/seatmap';
import { looksLikeId, parseShare, shareSearch } from '../../src/ui/share';
import { stepSeat } from '../../src/ui/seatNav';
import { nearestFree, PickerStore, selectionDetail, viewKey, type EventData } from '../../src/ui/store';

/** Малка зала: две трибуни по 4 реда с 10 места, редове на терена при седящи и зона при правостоящи. */
const ring = (k: number): [number, number][] => [[-20 * k, -20 * k], [20 * k, -20 * k], [20 * k, 20 * k], [-20 * k, 20 * k]];
const seats = (id: string, z: number, extra: object = {}): VenueInput['sectors'][number] => ({
  id,
  stand: 'S',
  tier: 'lower',
  priceGroup: 'side',
  baseHeight: 1,
  rise: 0.4,
  shape: { kind: 'seats', points: [[-3, z], [3, z], [3, z + 4], [-3, z + 4]], rows: 4, seatPitch: 0.55, rowInset: 0.2 },
  ...extra,
});
const venue = Venue.parse({
  id: 'test',
  name: { bg: 'Тест', en: 'Test' },
  units: 'm',
  floor: { center: [0, 0], width: 30, depth: 20 },
  shell: { front: ring(1), back: ring(1.2), outer: ring(1.3), frontWall: 2, concourse: 5, roof: 15, rim: [10, 10, 10, 10] },
  stage: { center: [-10, 0], facing: '+x', width: 10, depth: 6, height: 1.5 },
  stands: [{ id: 'S', name: { bg: 'Трибуна', en: 'Stand' } }],
  sectors: [
    seats('F1', -2, { tier: 'floor', priceGroup: 'floor', layouts: ['seated'] }),
    { id: 'Z', stand: 'S', tier: 'floor', priceGroup: 'floor', layouts: ['standing'], shape: { kind: 'standing', points: [[-5, -5], [5, -5], [5, 5], [-5, 5]] } },
    seats('A1', 10),
    seats('A2', 15),
  ],
  theme: { primary: '#d9122e' },
} satisfies VenueInput);

const event = (patch: Partial<EventInput>) =>
  EventConfig.parse({
    id: 'e1',
    venueId: 'test',
    name: { bg: 'Събитие', en: 'Event' },
    mode: 'concert',
    layout: 'seated',
    openSectors: 'all',
    currency: 'EUR',
    categories: [
      { id: 'near', label: { bg: 'Близо', en: 'Near' }, amountCents: 5000, color: '#ff0000' },
      { id: 'far', label: { bg: 'Далеч', en: 'Far' }, amountCents: 2050, color: '#00ff00' },
    ],
    pricing: { floor: 'near', side: 'far' },
    occupancy: { provider: 'sample' },
    ...patch,
  });

function data(patch: Partial<EventInput> = {}, taken: [string, number, number][] = []): EventData {
  const e = event(patch);
  const map = buildSeatMap(venue, e.layout);
  const status = new Uint8Array(map.count);
  for (const [s, r, n] of taken) status[findSeat(map, s, r, n)] = 1;
  return { event: e, map, status };
}
const index = (map: SeatMap, id: string) => map.sectorIndex.get(id)!;

describe('PickerStore', () => {
  it('минава през четирите стъпки и връща избора с цената', () => {
    const store = new PickerStore(data());
    const steps: string[] = [];
    store.subscribe((s) => steps.push(s.step));
    store.openSector(index(store.state.map, 'A1'));
    expect(selectionDetail(store.state)).toBeNull();
    store.pickSeat(findSeat(store.state.map, 'A1', 2, 5));
    expect(store.confirm()).toBe(true);
    expect(steps).toEqual(['sector', 'seat', 'chosen']);
    expect(selectionDetail(store.state)).toEqual({
      venueId: 'test',
      eventId: 'e1',
      sector: 'A1',
      row: 2,
      seats: [4, 5],
      quantity: 2,
      price: { perSeatCents: 2050, totalCents: 4100, currency: 'EUR', categoryId: 'far' },
    });
  });

  it('връща се стъпка по стъпка и пази местата до нов избор', () => {
    const store = new PickerStore(data());
    store.openSector(index(store.state.map, 'A1'));
    store.suggest();
    store.confirm();
    const picked = store.state.selection;
    store.back();
    expect(store.state.step).toBe('seat');
    store.back();
    expect(store.state).toMatchObject({ step: 'sector', selection: picked });
    store.back();
    expect(store.state).toMatchObject({ step: 'overview', sector: null, selection: [] });
  });

  it('не отваря затворен сектор и казва защо', () => {
    const store = new PickerStore(data({ openSectors: ['A2'] }));
    expect(store.openSector(index(store.state.map, 'A1'))).toBe(false);
    expect(store.state).toMatchObject({ step: 'overview', warning: { kind: 'sector-closed', sector: 'A1' } });
    expect(store.show('A1', 1, [1])).toBe(false);
  });

  it('не избира, когато няма достатъчно съседни места', () => {
    const store = new PickerStore(data({}, [['A1', 1, 4], ['A1', 1, 6]]));
    store.openSector(index(store.state.map, 'A1'));
    expect(store.pickSeat(findSeat(store.state.map, 'A1', 1, 5))).toBe(false);
    expect(store.state).toMatchObject({ step: 'sector', warning: { kind: 'no-adjacent', where: 'here', quantity: 2 } });
    store.setQuantity(1);
    expect(store.state.warning).toBeNull();
    expect(store.pickSeat(findSeat(store.state.map, 'A1', 1, 5))).toBe(true);
  });

  it('държи броя между 1 и 6 и при нов брой маха стария избор', () => {
    const store = new PickerStore(data());
    store.setQuantity(99);
    expect(store.state.quantity).toBe(6);
    store.setQuantity(-3);
    expect(store.state.quantity).toBe(1);
    store.openSector(index(store.state.map, 'A1'));
    store.suggest();
    store.setQuantity(3);
    expect(store.state).toMatchObject({ step: 'sector', selection: [] });
  });

  it('същото място остава при смяна на събитието, дори когато индексите се разместят', () => {
    const store = new PickerStore(data());
    store.show('A2', 3, [6, 7]);
    const before = store.state.selection[0]!;
    store.setEvent(data({ id: 'e2', mode: 'basketball', layout: 'court', pricing: { side: 'near' } }));
    expect(store.state.selection[0]).not.toBe(before);
    expect(selectionDetail(store.state)).toMatchObject({ eventId: 'e2', sector: 'A2', row: 3, seats: [6, 7], price: { totalCents: 10000 } });
    expect(store.state).toMatchObject({ step: 'seat', conflicts: [], warning: null });
  });

  it('казва кои места са заети в новото събитие и не позволява потвърждение', () => {
    const store = new PickerStore(data());
    store.show('A1', 2, [4, 5]);
    store.confirm();
    store.setEvent(data({ id: 'e2' }, [['A1', 2, 5]]));
    expect(store.state).toMatchObject({ step: 'seat', warning: { kind: 'seats-taken', seats: [5], count: 2 } });
    expect(store.confirm()).toBe(false);
    store.suggest();
    expect(store.state.conflicts).toEqual([]);
    expect(store.confirm()).toBe(true);
  });

  it('връща се към залата, когато секторът е затворен или го няма', () => {
    const closed = new PickerStore(data());
    closed.show('A1', 1, [1]);
    closed.setEvent(data({ id: 'e2', openSectors: ['A2'] }));
    expect(closed.state).toMatchObject({ step: 'overview', sector: null, selection: [], warning: { kind: 'sector-closed', sector: 'A1' } });

    const gone = new PickerStore(data());
    gone.show('F1', 1, [1]);
    gone.setEvent(data({ id: 'e2', layout: 'standing' }));
    expect(gone.state).toMatchObject({ step: 'overview', warning: { kind: 'sector-missing', sector: 'F1' } });
  });

  it('при правостоящи избира точка, без ред и места', () => {
    const store = new PickerStore(data({ layout: 'standing' }), 4);
    store.openSector(index(store.state.map, 'Z'));
    store.suggest();
    expect(store.state.selection).toHaveLength(1);
    expect(selectionDetail(store.state)).toMatchObject({ sector: 'Z', row: null, seats: [], quantity: 4, price: { totalCents: 20000 } });
    // Нов брой билети не мести точката.
    const spot = store.state.selection;
    store.setQuantity(2);
    expect(store.state).toMatchObject({ step: 'seat', selection: spot });
  });

  it('показва споделени места, дори да са заети, но отказва несъществуващи', () => {
    const store = new PickerStore(data({}, [['A1', 1, 2]]));
    expect(store.show('A1', 1, [2, 3])).toBe(true);
    expect(store.state.conflicts).toHaveLength(1);
    expect(store.show('A1', 1, [99])).toBe(false);
    expect(store.show('A1', null, [])).toBe(false);
    expect(store.show('X', 1, [1])).toBe(false);
  });

  it('връща от „избрано“, когато място бъде заето междувременно', () => {
    const store = new PickerStore(data());
    store.show('A1', 1, [2, 3]);
    store.confirm();
    store.applyDeltas([{ sectorId: 'A1', row: 1, seat: 3, status: 1 }]);
    expect(store.state).toMatchObject({ step: 'seat', warning: { kind: 'seats-taken', seats: [3] } });
  });

  it('филтърът се включва и изключва със същата категория', () => {
    const store = new PickerStore(data());
    store.setFilter('far');
    expect(store.state.filter).toBe('far');
    store.setFilter('far');
    expect(store.state.filter).toBeNull();
  });
});

describe('споделен адрес', () => {
  it('чете диапазони и списъци и пренебрегва боклук', () => {
    expect(parseShare('?event=e1&sector=B.2.3&row=6&seats=5-7')).toEqual({ event: 'e1', sector: 'B.2.3', row: 6, seats: [5, 6, 7], zone: false });
    expect(parseShare('?seats=2,4&row=x').seats).toEqual([2, 4]);
    expect(parseShare('?seats=1-99999&row=-1')).toMatchObject({ row: null, seats: [1] });
  });

  it('пази чуждите параметри и се чете обратно', () => {
    const store = new PickerStore(data());
    store.show('A1', 2, [4, 5]);
    const search = shareSearch('?utm=x&row=9', { event: 'e1', sector: 'A1', selection: selectionDetail(store.state) });
    expect(search).toBe('?utm=x&event=e1&sector=A1&row=2&seats=4-5');
    expect(parseShare(search)).toMatchObject({ sector: 'A1', row: 2, seats: [4, 5] });
  });
});

describe('stepSeat', () => {
  const { map } = data();
  const at = (row: number, seat: number) => findSeat(map, 'A1', row, seat);
  it('движи се в реда и спира в края', () => {
    expect(stepSeat(map, at(1, 4), 'ArrowRight')).toBe(at(1, 5));
    expect(stepSeat(map, at(1, 1), 'ArrowLeft')).toBe(at(1, 1));
    expect(stepSeat(map, at(1, 4), 'ArrowRight', -1)).toBe(at(1, 3));
    expect(stepSeat(map, at(1, 4), 'Home')).toBe(at(1, 1));
  });
  it('движи се между редовете и не излиза от сектора', () => {
    expect(stepSeat(map, at(1, 4), 'ArrowDown')).toBe(at(2, 4));
    expect(stepSeat(map, at(1, 4), 'ArrowUp')).toBe(at(1, 4));
    expect(stepSeat(map, at(4, 4), 'ArrowDown')).toBe(at(4, 4));
    expect(stepSeat(map, at(1, 4), 'a')).toBeNull();
  });
});

describe('Предложение вместо заети места', () => {
  it('взима най-близките съседни свободни места в същия сектор', () => {
    const store = new PickerStore(data());
    store.show('A1', 2, [4, 5]);
    store.setEvent(data({ id: 'e2' }, [['A1', 2, 5], ['A1', 1, 4]]));
    expect(store.suggestOthers()).toBe(true);
    expect(store.state).toMatchObject({ step: 'seat', conflicts: [], warning: null, quantity: 2 });
    expect(selectionDetail(store.state)).toMatchObject({ sector: 'A1', row: 2, seats: [3, 4] });
  });

  it('не предлага, когато в сектора няма толкова съседни места', () => {
    const taken: [string, number, number][] = [];
    for (let row = 1; row <= 4; row++) for (let seat = 2; seat <= 10; seat += 2) taken.push(['A1', row, seat]);
    const store = new PickerStore(data({}, taken));
    store.show('A1', 2, [4, 5]);
    const before = store.state;
    expect(nearestFree(before)).toBeNull();
    expect(store.suggestOthers()).toBe(false);
    expect(store.state).toBe(before);
  });
});

describe('viewKey', () => {
  it('остава същият при смяна на подредбата и се мени с изгледа', () => {
    const store = new PickerStore(data());
    expect(viewKey(store.state)).toBe('overview');
    store.show('A2', 3, [6, 7]);
    const seat = viewKey(store.state);
    store.setEvent(data({ id: 'e2', mode: 'basketball', layout: 'court', pricing: { side: 'near' } }));
    expect(viewKey(store.state)).toBe(seat);
    store.back();
    expect(viewKey(store.state)).toBe('sector A2');
  });
});

describe('Споделен адрес с непознат сектор', () => {
  it('казва, че секторът го няма, и остава на залата', () => {
    const store = new PickerStore(data());
    expect(store.openSectorId('Z', true)).toBe(false);
    expect(store.state).toMatchObject({ step: 'overview', warning: { kind: 'sector-missing', sector: 'Z', zone: true } });
    expect(store.openSectorId('A1', false)).toBe(true);
  });
  it('дълго id от залата минава, а произволен текст не стига до съобщението', () => {
    expect(parseShare('?sector=Balkon-Centar-1').sector).toBe('Balkon-Centar-1');
    expect(looksLikeId('A.1.3')).toBe(true);
    expect(looksLikeId('Обади се на 08')).toBe(false);
    expect(looksLikeId('www.example.com')).toBe(false);
  });
});

describe('Текст за заети места', () => {
  it('говори в единствено число за едно място', () => {
    expect(pickerText.bg.seatsTaken([4], 1)).toBe('Мястото е заето за това събитие. Избери друго.');
    expect(pickerText.en.seatsTaken([4], 1)).toBe('This seat is taken for this event. Pick another one.');
    expect(pickerText.bg.seatsTaken([4, 5], 2)).toBe('Местата са заети за това събитие. Избери други.');
  });
});

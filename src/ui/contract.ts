/**
 * Договорът на `<SeatPicker>`: как страниците около него (начална, вграждане, /za) говорят с него.
 * Съобщенията са DOM събития върху основния елемент `[data-seat-picker]`.
 */
export interface SelectionDetail {
  venueId: string;
  eventId: string;
  sector: string;
  /** null при правостоящи. */
  row: number | null;
  /** Номерата на местата; празно при правостоящи. */
  seats: number[];
  quantity: number;
  price: { perSeatCents: number; totalCents: number; currency: 'EUR'; categoryId: string };
}

export interface PickerEventMap {
  /** Готов е за работа (3D или резервният изглед). */
  'picker:ready': { eventId: string; renderer: '3d' | '2d' };
  /** Потребителят потвърди избора си с бутона. */
  'picker:select': SelectionDetail;
  /** Изборът е отменен или вече не е валиден. */
  'picker:clear': { eventId: string };
  'picker:event': { eventId: string; mode: string };
  /** Данните или кодът не се заредиха; зрителят вижда бутон за нов опит. */
  'picker:failed': { eventId: string };
}

/** Достъпен като `element.picker` след `picker:ready`. */
export interface PickerHandle {
  setEvent(eventId: string): Promise<boolean>;
  clear(): void;
  /** Показва гледката от дадени места. false, ако ги няма или секторът е затворен. */
  select(sector: string, row: number | null, seats: number[]): boolean;
  /** null и когато някое от показаните места е заето. */
  getSelection(): SelectionDetail | null;
}

export interface PickerElement extends HTMLElement {
  picker?: PickerHandle;
}

/**
 * demo: цял екран с избор на събитие; hero: първи екран на началната страница;
 * embed: във вграждане, с един бутон за потвърждение; venue: лична страница /za.
 */
export type PickerVariant = 'demo' | 'hero' | 'embed' | 'venue';

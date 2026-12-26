import { describe, expect, it } from 'vitest';
import { siteText } from '../../src/i18n/site';

describe('Редът за залата на началната страница', () => {
  const { bg, en } = { bg: siteText.bg.halls, en: siteText.en.halls };

  it('изброява другите събития само когато има такива', () => {
    expect(bg.facts('Концерт', 2, '515', false, [])).toBe('Концерт: 2 сектора и 515 номерирани места.');
    expect(bg.facts('Концерт', 2, '515', false, ['Боксова вечер'])).toMatch(/места\. Други събития: боксова вечер\.$/);
    expect(en.facts('Concert', 2, '515', false, [])).toBe('Concert: 2 sectors and 515 numbered seats.');
  });

  it('говори вярно за клуб с една правостояща зона', () => {
    expect(bg.facts('Концерт', 1, '0', false, [])).toBe('Концерт: 1 сектор.');
    expect(en.facts('Concert', 1, '0', false, [])).toBe('Concert: 1 sector.');
  });
});

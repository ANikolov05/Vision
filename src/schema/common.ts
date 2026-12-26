import { z } from 'zod';

/** Точка в план: [x, z] в метри. Началото е центърът на залата. */
export const Pt = z.tuple([z.number(), z.number()]);
export type Pt = z.infer<typeof Pt>;

export const Hex = z.string().regex(/^#[0-9a-f]{6}$/i, 'Очаквам цвят като #d9122e');

export const Localized = z.strictObject({ bg: z.string().min(1), en: z.string().min(1) });
export type Localized = z.infer<typeof Localized>;

export const Slug = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Само малки латински букви, цифри и тире');

export const Mode = z.enum(['concert', 'basketball', 'volleyball', 'ring']);
export type Mode = z.infer<typeof Mode>;

/**
 * Какво стои на терена.
 * seated: столове пред сцената; standing: правостоящи пред сцената;
 * court: чисто игрище; ring: ринг, с места около него, ако залата ги описва.
 */
export const FloorLayout = z.enum(['seated', 'standing', 'court', 'ring']);
export type FloorLayout = z.infer<typeof FloorLayout>;

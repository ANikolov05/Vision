import { Viewer } from './core/Viewer';
import type { CreateViewer } from './types';

/**
 * Пуска 3D изгледа върху даден canvas, който заема целия си родител.
 * След `dispose()` контекстът е освободен и за нов изглед трябва нов `<canvas>`.
 */
export const createViewer: CreateViewer = (options) => new Viewer(options);

export * from './types';

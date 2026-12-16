import type { Pull } from '../../src/studio/pulls.mts';

/** A pull request's number as its host writes it. */
export const mark = (p: Pick<Pull, 'host' | 'number'>) => `${p.host === 'github' ? '#' : '!'}${p.number}`;

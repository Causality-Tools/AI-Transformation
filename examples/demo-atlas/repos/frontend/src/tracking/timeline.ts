// The repair's steps, in order, said in words as well as shown. Part of the made-up Project Atlas demo.

export const STEPS = ['Booked', 'Received', 'In repair', 'Ready'] as const;
export type Step = (typeof STEPS)[number];

export function describe(current: Step): string {
  const at = STEPS.indexOf(current) + 1;
  return `Step ${at} of ${STEPS.length}: ${current}`;
}

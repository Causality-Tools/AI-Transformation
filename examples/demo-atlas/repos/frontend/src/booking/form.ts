// Booking form: choose a workshop and a time. Part of the made-up Project Atlas demo.

export interface Slot {
  workshopId: string;
  startsAt: string; // UTC
}

export function canSubmit(workshopId: string | undefined, slot: Slot | undefined): boolean {
  return Boolean(workshopId && slot && slot.workshopId === workshopId);
}

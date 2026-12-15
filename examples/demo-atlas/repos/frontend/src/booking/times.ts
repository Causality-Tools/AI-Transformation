// Booking times are stored in UTC and shown in the workshop's own time zone (see the wiki's Decisions page).

export function showTime(utc: string, workshopTimeZone: string): string {
  return new Date(utc).toLocaleString('en-GB', { timeZone: workshopTimeZone, dateStyle: 'medium', timeStyle: 'short' });
}

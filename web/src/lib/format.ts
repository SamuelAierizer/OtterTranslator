const numbers = new Intl.NumberFormat('en-US');
export const count = (value: number): string => numbers.format(value);

export const plural = (value: number, one: string, many = `${one}s`): string => `${count(value)} ${value === 1 ? one : many}`;

export function bytes(value: number): string {
  if (value < 1000) return `${value} B`;
  if (value < 1000 * 1024) return `${Math.round(value / 1024)} KB`;
  const megabytes = value / 2 ** 20;
  if (megabytes >= 1000) return `${Math.round(megabytes / 102.4) / 10} GB`;
  return `${megabytes < 10 && megabytes % 1 ? megabytes.toFixed(1) : Math.round(megabytes)} MB`;
}

export function duration(seconds: number): string {
  const total = Math.round(seconds);
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  if (minutes < 60) return total % 60 ? `${minutes} min ${total % 60} s` : `${minutes} min`;
  return minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${Math.floor(minutes / 60)} h`;
}

const dates = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
export const date = (iso: string): string => dates.format(new Date(iso));

export function relativeTime(iso: string, now: Date = new Date()): string {
  const seconds = (now.getTime() - new Date(iso).getTime()) / 1000;
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  if (seconds < 2 * 86_400) return 'yesterday';
  return date(iso);
}

/** How long something is kept, from now on. */
export function timeLeft(iso: string, now: Date = new Date()): string {
  const hours = (new Date(iso).getTime() - now.getTime()) / 3_600_000;
  if (hours <= 1) return 'less than 1 h left';
  return hours < 36 ? `${Math.floor(hours)} h left` : `${Math.ceil(hours / 24)} days left`;
}

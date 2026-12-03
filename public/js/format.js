// Formatting helpers. Times are shown in Kathmandu time, where the server lives.
export const TIME_ZONE = 'Asia/Kathmandu';

const clockFmt = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, hour: 'numeric', minute: '2-digit' });
const dateTimeFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const dateFmt = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, month: 'short', day: 'numeric', year: 'numeric' });

export const formatClock = (ts) => clockFmt.format(ts);
export const formatDateTime = (ts) => dateTimeFmt.format(ts);

export function formatDate(value) {
  const ts = Date.parse(value);
  return Number.isNaN(ts) ? '' : dateFmt.format(ts);
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

export function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < MIN) return 'under a minute';
  if (ms < HOUR) return `${Math.floor(ms / MIN)} min`;
  if (ms < DAY) {
    const h = Math.floor(ms / HOUR);
    const m = Math.floor((ms % HOUR) / MIN);
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const d = Math.floor(ms / DAY);
  const h = Math.floor((ms % DAY) / HOUR);
  return `${d} day${d === 1 ? '' : 's'}${h ? ` ${h} h` : ''}`;
}

export function formatAgo(ts, now) {
  if (!ts) return 'never';
  const diff = Math.max(0, now - ts);
  if (diff < 5_000) return 'just now';
  if (diff < MIN) return `${Math.floor(diff / 1000)} s ago`;
  return `${formatDuration(diff)} ago`;
}

export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

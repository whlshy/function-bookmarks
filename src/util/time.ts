export function formatLocalDateTime(iso: string | undefined): string | undefined {
  if (!iso) {
    return undefined;
  }
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) {
    return undefined;
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const yyyy = String(d.getFullYear()).padStart(4, '0');
  const mm = pad(d.getMonth() + 1);
  const dd = pad(d.getDate());
  const hh = pad(d.getHours());
  const min = pad(d.getMinutes());
  return `${yyyy}-${mm}-${dd} ${hh}:${min}`;
}

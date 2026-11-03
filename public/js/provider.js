// Which provider the browse views talk to: YouTube when connected, else the first connected
// one (e.g. the fixture provider in dev), else YouTube so the "connect" banner shows.
export async function pickProvider(api) {
  let list = [];
  try { list = await api.providers(); } catch { /* fall through */ }
  const yt = list.find((p) => p.id === 'youtube');
  if (yt?.connected) return 'youtube';
  return list.find((p) => p.connected)?.id ?? 'youtube';
}

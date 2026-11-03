import { detectEngine } from '/js/player/detect.js';

const rows = []; // [section | null, name, value, ok]
const report = {};

function add(name, value, ok) {
  rows.push([null, name, value, ok]);
  report[name] = value;
}
const section = (title) => rows.push([title]);
const yn = (b) => (b ? '✓ yes' : '✗ no');

async function configSupported(codec, w, h) {
  if (typeof VideoDecoder !== 'function') return false;
  try { return (await VideoDecoder.isConfigSupported({ codec, codedWidth: w, codedHeight: h })).supported === true; } catch { return false; }
}

function webgl(kind) {
  try { return !!document.createElement('canvas').getContext(kind); } catch { return false; }
}

async function run() {
  section('Environment');
  add('User agent', navigator.userAgent, true);
  add('Screen', `${screen.width}×${screen.height} @${window.devicePixelRatio}x`, true);
  add('Viewport', `${innerWidth}×${innerHeight}`, true);

  section('APIs');
  for (const api of ['VideoDecoder', 'AudioDecoder', 'VideoFrame', 'MediaSource', 'WebSocket', 'OffscreenCanvas']) {
    const ok = typeof globalThis[api] === 'function' || typeof globalThis[api] === 'object' && globalThis[api] !== null;
    add(api, yn(ok), ok);
  }
  add('WebGL', yn(webgl('webgl')), webgl('webgl'));
  add('WebGL2', yn(webgl('webgl2')), webgl('webgl2'));

  section('H.264 decode support');
  for (const codec of ['avc1.42E01E', 'avc1.4D401F', 'avc1.640028']) {
    for (const [w, h] of [[1280, 720], [1920, 1080]]) {
      const ok = await configSupported(codec, w, h);
      add(`${codec} @ ${h}p`, yn(ok), ok);
    }
  }

  section('Audio');
  const aac = 'audio/mp4; codecs="mp4a.40.2"';
  const msOk = typeof MediaSource === 'function' && MediaSource.isTypeSupported(aac);
  add('MediaSource.isTypeSupported(AAC)', yn(msOk), msOk);
  const can = document.createElement('audio').canPlayType(aac);
  add('<audio>.canPlayType(AAC)', can || '(empty)', !!can);

  const engine = await detectEngine('auto', { videoCodec: 'avc1.4d401f', width: 1280, height: 720 });
  report.engine = engine;
  document.getElementById('verdict').innerHTML = '';
  const v = document.getElementById('verdict');
  v.append('Auto engine would pick: ');
  const b = document.createElement('b');
  b.textContent = engine === 'webcodecs' ? 'WebCodecs' : 'MPEG1';
  v.append(b);
}

function paint() {
  const table = document.getElementById('report');
  for (const [title, name, value, ok] of rows) {
    const tr = document.createElement('tr');
    if (title && name === undefined) {
      const th = document.createElement('th');
      th.colSpan = 2;
      th.textContent = title;
      tr.append(th);
    } else {
      const a = document.createElement('td');
      a.textContent = name;
      const c = document.createElement('td');
      c.textContent = value;
      if (typeof value === 'string' && (value.startsWith('✓') || value.startsWith('✗'))) c.className = ok ? 'yes' : 'no';
      tr.append(a, c);
    }
    table.append(tr);
  }
}

document.getElementById('copy').addEventListener('click', async () => {
  const text = JSON.stringify(report, null, 2);
  try {
    await navigator.clipboard.writeText(text);
    document.getElementById('copy').textContent = 'Copied ✓';
  } catch {
    const ta = document.getElementById('fallback');
    ta.value = text;
    ta.hidden = false;
    ta.select();
  }
});

run().then(paint).catch((e) => {
  document.getElementById('verdict').textContent = `Probe failed: ${e.message}`;
  paint();
});

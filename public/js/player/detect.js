export function chooseEngine({ setting, webcodecsSupported, engineHint }) {
  if (setting === 'webcodecs' || setting === 'mpeg1') return setting;
  if (engineHint === 'mpeg1') return 'mpeg1'; // container/codec the browser cannot demux or decode
  return webcodecsSupported ? 'webcodecs' : 'mpeg1';
}

export async function webcodecsSupported(codec = 'avc1.4d401f', width = 1280, height = 720) {
  if (typeof globalThis.VideoDecoder !== 'function') return false;
  try {
    return (await globalThis.VideoDecoder.isConfigSupported({ codec, codedWidth: width, codedHeight: height })).supported === true;
  } catch {
    return false;
  }
}

export async function detectEngine(setting, info) {
  // Forced engines never need the (async) capability check.
  if (setting === 'webcodecs' || setting === 'mpeg1') return setting;
  const engineHint = info?.engineHint;
  if (engineHint === 'mpeg1') return chooseEngine({ setting, webcodecsSupported: false, engineHint });
  return chooseEngine({ setting, webcodecsSupported: await webcodecsSupported(info?.videoCodec, info?.width, info?.height), engineHint });
}

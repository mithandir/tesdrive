export function chooseEngine({ setting, webcodecsSupported }) {
  if (setting === 'webcodecs' || setting === 'mpeg1') return setting;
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
  return chooseEngine({ setting, webcodecsSupported: await webcodecsSupported(info?.videoCodec, info?.width, info?.height) });
}

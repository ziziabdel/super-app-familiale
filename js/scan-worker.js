// Calculs lourds du scanner, hors du fil principal pour que l'écran reste fluide.
import { warpPerspective, enhance, outputSize, MAX_SIDE } from './scan.js';

self.onmessage = (e) => {
  const { id, cmd, img, corners, mode } = e.data;
  try {
    let out;
    if (cmd === 'warp') {
      const { width, height } = outputSize(corners, MAX_SIDE);
      out = warpPerspective(img, corners, width, height);
    } else if (cmd === 'enhance') {
      out = enhance(img, mode);
    } else {
      throw new Error(`Commande inconnue : ${cmd}`);
    }
    self.postMessage({ id, img: out }, [out.data.buffer]);
  } catch (err) {
    self.postMessage({ id, error: String(err?.message || err) });
  }
};

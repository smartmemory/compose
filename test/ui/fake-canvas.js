/** jsdom draws nothing: a canvas that takes every call, so that the real map can run in a screen test. */
import { vi } from 'vitest';

export function fakeCanvas() {
  const context = new Proxy({}, {
    get: (own, key) => {
      if (key in own) return own[key];
      if (key === 'measureText') return (text) => ({ width: String(text).length * 6 });
      if (key === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (/^create.*Gradient$/.test(String(key))) return () => ({ addColorStop() {} });
      return () => {};
    },
    set: (own, key, value) => { own[key] = value; return true; },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
}

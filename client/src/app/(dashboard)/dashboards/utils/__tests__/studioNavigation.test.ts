import { afterEach, describe, expect, it, vi } from 'vitest';
import { enterDocumentFullscreen } from '../studioNavigation';

describe('enterDocumentFullscreen', () => {
  afterEach(() => {
    Reflect.deleteProperty(document.documentElement, 'requestFullscreen');
  });

  it('puts the whole page in full screen, so menus drawn on the body stay visible', () => {
    const request = vi.fn().mockResolvedValue(undefined);
    document.documentElement.requestFullscreen = request;
    enterDocumentFullscreen();
    expect(request.mock.contexts[0]).toBe(document.documentElement);
  });
});

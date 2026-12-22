import { afterEach, describe, expect, it, vi } from 'vitest';

import { sendClarityEvent } from '@/shared/analytics';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('sendClarityEvent', () => {
  it('Clarity에 이벤트 이름을 보낸다', () => {
    const clarity = vi.fn<(command: string, name: string) => void>();
    vi.stubGlobal('clarity', clarity);

    sendClarityEvent('map_pin_new_tile');

    expect(clarity).toHaveBeenCalledExactlyOnceWith('event', 'map_pin_new_tile');
  });

  it('Clarity가 초기화되지 않았으면 아무 일도 하지 않는다', () => {
    expect(() => sendClarityEvent('map_pin_new_tile')).not.toThrow();
  });
});

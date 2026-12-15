type ClarityWindow = Window & {
  clarity?: (command: 'event', name: string) => void;
};

export type ClarityEventName = 'map_pin_new_tile';

/**
 * 해당 레코딩을 Clarity에서 찾을 수 있도록 이벤트를 남긴다.
 * Clarity가 아직 초기화되지 않았으면 남기지 않는다.
 */
export function sendClarityEvent(name: ClarityEventName): void {
  if (typeof window === 'undefined') {
    return;
  }

  (window as ClarityWindow).clarity?.('event', name);
}

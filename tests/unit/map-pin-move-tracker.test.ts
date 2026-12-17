import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createMapPinMoveTracker } from '@/_pages/home/model/map-pin-move-tracker';
import {
  getMapPinChildTiles,
  getMapPinTileBounds,
  getMapPinTileBoundsIntersection,
  mapPinsQueries,
  type MapPinsResponse,
  type MapPinTile,
} from '@/entities/map-pin';
import type { MapViewport } from '@/shared/ui/map';

const mocks = vi.hoisted(() => ({
  sendAnalyticsEvent: vi.fn<(name: string, params?: Record<string, unknown>) => void>(),
  sendClarityEvent: vi.fn<(name: string) => void>(),
}));

vi.mock('@/shared/analytics', () => mocks);

const LEVEL = 5;
const START: MapPinTile = { z: 15, x: 6986, y: 3174 };

function tileAt(dx: number, dy = 0): MapPinTile {
  return { ...START, x: START.x + dx, y: START.y + dy };
}

/** 타일 한가운데의 좁은 범위. 화면에 타일 1개만 걸친다. */
function viewportIn(tile: MapPinTile, level = LEVEL): MapViewport {
  const bounds = getMapPinTileBounds(tile);
  const lat = (bounds.sw_lat + bounds.ne_lat) / 2;
  const lng = (bounds.sw_lng + bounds.ne_lng) / 2;
  const [north, south, east, west] = [lat + 0.0005, lat - 0.0005, lng + 0.0005, lng - 0.0005];

  return {
    level,
    northEast: { lat: north, lng: east },
    northWest: { lat: north, lng: west },
    southEast: { lat: south, lng: east },
    southWest: { lat: south, lng: west },
  };
}

function response(limitExceeded = false): MapPinsResponse {
  return {
    message: '조회에 성공했습니다',
    data: { items: [], limit: 500, limit_exceeded: limitExceeded },
  };
}

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tracker = createMapPinMoveTracker(queryClient);
  const receive = (tile: MapPinTile, data = response()) => {
    queryClient.setQueryData(mapPinsQueries.tile(tile).queryKey, data);
    // 쿼리 캐시 알림은 다음 태스크에 전달된다.
    vi.advanceTimersByTime(0);
  };
  /** 첫 화면으로 START 타일을 받아 둔 상태 */
  const start = () => {
    tracker.onChange(viewportIn(START), 'initial');
    receive(START);
  };

  return { queryClient, receive, start, tracker };
}

function lastEvent() {
  return mocks.sendAnalyticsEvent.mock.lastCall;
}

describe('createMapPinMoveTracker', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('첫 화면은 이동으로 기록하지 않는다', () => {
    const { start } = setup();

    start();

    expect(mocks.sendAnalyticsEvent).not.toHaveBeenCalled();
    expect(mocks.sendClarityEvent).not.toHaveBeenCalled();
  });

  it('이미 받은 타일 안에서 움직이면 기다림 없이 cached로 기록한다', () => {
    const { start, tracker } = setup();
    start();

    tracker.onChange(viewportIn(START), 'drag');

    expect(lastEvent()).toEqual([
      'map_pin_move',
      expect.objectContaining({ source: 'drag', new_tiles: 0, result: 'cached', wait_ms: 0 }),
    ]);
    expect(mocks.sendClarityEvent).not.toHaveBeenCalled();
  });

  it('처음 보는 타일은 이동이 끝난 시점부터 응답까지의 시간을 기록하고 좌표는 보내지 않는다', () => {
    const { receive, start, tracker } = setup();
    start();

    tracker.onSettle(viewportIn(tileAt(1)));
    vi.advanceTimersByTime(300);
    tracker.onChange(viewportIn(tileAt(1)), 'drag');
    expect(mocks.sendAnalyticsEvent).not.toHaveBeenCalled();
    expect(mocks.sendClarityEvent).toHaveBeenCalledExactlyOnceWith('map_pin_new_tile');
    vi.advanceTimersByTime(600);
    receive(tileAt(1));

    expect(mocks.sendAnalyticsEvent).toHaveBeenCalledExactlyOnceWith('map_pin_move', {
      source: 'drag',
      level: LEVEL,
      tiles: 1,
      new_tiles: 1,
      prefetch_hit_tiles: 0,
      prefetch_extra_requests: 3,
      limit_exceeded: false,
      result: 'resolved',
      wait_ms: 900,
    });
  });

  it('같은 방향으로 계속 가면 미리 받았을 타일을 맞힌 것으로 기록한다', () => {
    const { receive, start, tracker } = setup();
    start();
    tracker.onChange(viewportIn(tileAt(1)), 'drag');
    receive(tileAt(1));

    tracker.onChange(viewportIn(tileAt(2)), 'drag');
    receive(tileAt(2));

    expect(lastEvent()?.[1]).toMatchObject({ new_tiles: 1, prefetch_hit_tiles: 1 });
  });

  it('방향을 바꾸면 맞히지 못한 것으로 기록한다', () => {
    const { receive, start, tracker } = setup();
    start();
    tracker.onChange(viewportIn(tileAt(1)), 'drag');
    receive(tileAt(1));

    tracker.onChange(viewportIn(tileAt(1, 1)), 'drag');
    receive(tileAt(1, 1));
    tracker.onChange(viewportIn(tileAt(0, 1)), 'drag');
    receive(tileAt(0, 1));

    expect(lastEvent()?.[1]).toMatchObject({ new_tiles: 1, prefetch_hit_tiles: 0 });
  });

  it('줌으로 레벨이 바뀌면 미리 받을 타일을 계산하지 않는다', () => {
    const { start, tracker } = setup();
    start();

    tracker.onChange(viewportIn(START, LEVEL + 1), 'zoom');
    tracker.stop();

    expect(lastEvent()?.[1]).toMatchObject({
      source: 'zoom',
      new_tiles: 1,
      prefetch_extra_requests: 0,
    });
  });

  it('응답 전에 다시 움직이거나 화면을 떠나면 abandoned로 한 번만 기록한다', () => {
    const { receive, start, tracker } = setup();
    start();
    tracker.onChange(viewportIn(tileAt(1)), 'drag');

    tracker.onChange(viewportIn(tileAt(2)), 'drag');
    expect(mocks.sendAnalyticsEvent).toHaveBeenCalledOnce();
    expect(lastEvent()?.[1]).toMatchObject({ result: 'abandoned' });
    tracker.stop();
    receive(tileAt(1));
    receive(tileAt(2));

    expect(mocks.sendAnalyticsEvent).toHaveBeenCalledTimes(2);
    expect(lastEvent()?.[1]).toMatchObject({ result: 'abandoned' });
  });

  it('500개를 넘는 타일은 화면에 걸친 하위 타일 응답까지 기다린다', () => {
    const { receive, start, tracker } = setup();
    start();
    const tile = tileAt(1);
    tracker.onChange(viewportIn(tile), 'drag');

    receive(tile, response(true));
    expect(mocks.sendAnalyticsEvent).not.toHaveBeenCalled();
    getMapPinChildTiles(tile).forEach((child) => receive(child));

    expect(mocks.sendAnalyticsEvent).toHaveBeenCalledOnce();
    expect(lastEvent()?.[1]).toMatchObject({ limit_exceeded: true, result: 'resolved' });
  });

  it('이웃 타일이 500개를 넘어 요청을 건너뛴 타일은 하위 타일 응답까지 기다린다', () => {
    const { receive, start, tracker } = setup();
    start();
    const tile = tileAt(1);
    receive(tileAt(2), response(true));
    tracker.onChange(viewportIn(tile), 'drag');

    expect(mocks.sendAnalyticsEvent).not.toHaveBeenCalled();
    getMapPinChildTiles(tile).forEach((child) => receive(child));

    expect(mocks.sendAnalyticsEvent).toHaveBeenCalledOnce();
    expect(lastEvent()?.[1]).toMatchObject({ limit_exceeded: true, result: 'resolved' });
  });

  it('하위 타일도 500개를 넘으면 화면 범위로 잘라 낸 응답까지 기다린다', () => {
    const { queryClient, receive, start, tracker } = setup();
    start();
    const tile = tileAt(1);
    const viewport = viewportIn(tile);
    const bounds = {
      sw_lat: viewport.southWest.lat,
      sw_lng: viewport.southWest.lng,
      ne_lat: viewport.northEast.lat,
      ne_lng: viewport.northEast.lng,
    };
    const children = getMapPinChildTiles(tile, bounds);
    tracker.onChange(viewport, 'drag');

    receive(tile, response(true));
    children.forEach((child) => receive(child, response(true)));
    expect(mocks.sendAnalyticsEvent).not.toHaveBeenCalled();
    children.forEach((child) => {
      const clipped = getMapPinTileBoundsIntersection(getMapPinTileBounds(child), bounds)!;
      queryClient.setQueryData(mapPinsQueries.tileInBounds(child, clipped).queryKey, response());
    });
    vi.advanceTimersByTime(0);

    expect(mocks.sendAnalyticsEvent).toHaveBeenCalledOnce();
    expect(lastEvent()?.[1]).toMatchObject({ limit_exceeded: true, result: 'resolved' });
  });

  it('요청이 실패하면 failed로 기록한다', async () => {
    const { queryClient, start, tracker } = setup();
    start();
    tracker.onChange(viewportIn(tileAt(1)), 'drag');

    await queryClient
      .fetchQuery({
        queryKey: mapPinsQueries.tile(tileAt(1)).queryKey,
        queryFn: () => Promise.reject(new Error('실패')),
      })
      .catch(() => {});
    vi.advanceTimersByTime(0);

    expect(mocks.sendAnalyticsEvent).toHaveBeenCalledOnce();
    expect(lastEvent()?.[1]).toMatchObject({ result: 'failed' });
  });
});

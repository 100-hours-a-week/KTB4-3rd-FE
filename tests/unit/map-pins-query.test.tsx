import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { useMapPinsQuery } from '@/_pages/home/api/map-pins';
import {
  getMapPinChildTiles,
  getMapPinTileBounds,
  getMapPinTileKey,
  getMapPinTilesForBounds,
  mapPinsQueries,
  type MapPinItem,
  type MapPinTile,
} from '@/entities/map-pin';
import { server } from '@/shared/api/mocks/server';
import type { MapViewport } from '@/shared/ui/map';

const LEVEL = 5;
/** 레벨 5(Mercator 줌 15)에서 강남역이 들어 있는 타일과 그 이웃 */
const TILE_A: MapPinTile = { z: 15, x: 6986, y: 3174 };
const TILE_B: MapPinTile = { z: 15, x: 6987, y: 3174 };
const TILE_C: MapPinTile = { z: 15, x: 6986, y: 3175 };
const TILE_D: MapPinTile = { z: 15, x: 6987, y: 3175 };

/** 화면 범위로 잘라 낸 보완 요청을 나타내는 키 */
const CLIPPED = 'clipped';

type TileHandler = (tileKey: string) => Response | Promise<Response>;

function center(tile: MapPinTile) {
  const bounds = getMapPinTileBounds(tile);
  return { lat: (bounds.sw_lat + bounds.ne_lat) / 2, lng: (bounds.sw_lng + bounds.ne_lng) / 2 };
}

function viewportAround(
  point: { lat: number; lng: number },
  level = LEVEL,
  span = 0.001,
): MapViewport {
  const north = point.lat + span / 2;
  const south = point.lat - span / 2;
  const east = point.lng + span / 2;
  const west = point.lng - span / 2;

  return {
    level,
    northEast: { lat: north, lng: east },
    northWest: { lat: north, lng: west },
    southEast: { lat: south, lng: east },
    southWest: { lat: south, lng: west },
  };
}

/** 타일 4개가 만나는 지점(TILE_A의 남동쪽 모서리) */
function toBounds(viewport: MapViewport) {
  return {
    sw_lat: viewport.southWest.lat,
    sw_lng: viewport.southWest.lng,
    ne_lat: viewport.northEast.lat,
    ne_lng: viewport.northEast.lng,
  };
}

function cornerOfFourTiles() {
  const bounds = getMapPinTileBounds(TILE_A);
  return { lat: bounds.sw_lat, lng: bounds.ne_lng };
}

function pinIn(tile: MapPinTile, id: number, type: MapPinItem['type'] = 'COMMUNITY'): MapPinItem {
  return { type, id, ...center(tile) };
}

function pinsResponse(items: MapPinItem[]) {
  return HttpResponse.json({
    message: '조회에 성공했습니다',
    data: { items, limit: 500, limit_exceeded: false },
  });
}

function limitExceededResponse() {
  return HttpResponse.json({
    message: '조회에 성공했습니다',
    data: { items: [], limit: 500, limit_exceeded: true },
  });
}

/** 요청 범위를 타일 키로 바꿔 타일별 응답을 정한다. 요청한 타일 키를 순서대로 기록한다. */
function mockTileResponses(handler: TileHandler) {
  const requested: string[] = [];

  server.use(
    http.get('*/map-pins', ({ request }) => {
      const params = new URL(request.url).searchParams;
      const bounds = {
        sw_lat: Number(params.get('sw_lat')),
        sw_lng: Number(params.get('sw_lng')),
        ne_lat: Number(params.get('ne_lat')),
        ne_lng: Number(params.get('ne_lng')),
      };
      // 1024px 타일의 경도 폭은 1440 / 2^z도이므로 요청 범위에서 줌을 구한다.
      const zoom = Math.round(Math.log2(1440 / (bounds.ne_lng - bounds.sw_lng)));
      const [tile] = getMapPinTilesForBounds(bounds, 20 - zoom);
      const tileBounds = getMapPinTileBounds(tile);
      const isTile = (['sw_lat', 'sw_lng', 'ne_lat', 'ne_lng'] as const).every(
        (key) => Math.abs(tileBounds[key] - bounds[key]) < 1e-9,
      );
      // 타일 경계가 아닌 범위는 화면 범위로 잘라 낸 보완 요청이다.
      const tileKey = isTile ? getMapPinTileKey(tile) : CLIPPED;
      requested.push(tileKey);

      return handler(tileKey);
    }),
  );

  return requested;
}

function createGate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, wait };
}

function renderMapPinsHook(initialViewport: MapViewport | null) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  type HookProps = { viewport: MapViewport | null; fetchViewport?: MapViewport | null };
  const initialProps: HookProps = { viewport: initialViewport };
  const rendered = renderHook(
    ({ viewport, fetchViewport }: HookProps) => useMapPinsQuery(viewport, fetchViewport),
    { initialProps, wrapper },
  );

  return { ...rendered, queryClient };
}

function pinKeys(pins: MapPinItem[] | undefined) {
  return (pins ?? []).map((pin) => `${pin.type}-${pin.id}`).sort();
}

describe('useMapPinsQuery (타일 캐시)', () => {
  it('화면에 걸친 타일마다 타일 범위로 조회하고 결과를 합친다', async () => {
    const tiles = [TILE_A, TILE_B, TILE_C, TILE_D];
    const requested = mockTileResponses((tileKey) => {
      const index = tiles.findIndex((tile) => getMapPinTileKey(tile) === tileKey);
      return pinsResponse([pinIn(tiles[index], index + 1)]);
    });
    const { result } = renderMapPinsHook(viewportAround(cornerOfFourTiles()));

    await waitFor(() =>
      expect(pinKeys(result.current.pins)).toEqual([
        'COMMUNITY-1',
        'COMMUNITY-2',
        'COMMUNITY-3',
        'COMMUNITY-4',
      ]),
    );
    expect([...requested].sort()).toEqual(tiles.map(getMapPinTileKey).sort());
  });

  it('같은 타일 안에서 지도를 움직이면 다시 요청하지 않는다', async () => {
    const requested = mockTileResponses(() => pinsResponse([pinIn(TILE_A, 1)]));
    const start = center(TILE_A);
    const { result, rerender } = renderMapPinsHook(viewportAround(start));

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    rerender({ viewport: viewportAround({ lat: start.lat + 0.001, lng: start.lng - 0.001 }) });

    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    expect(result.current.isFetching).toBe(false);
    expect(requested).toEqual([getMapPinTileKey(TILE_A)]);
  });

  it('이미 조회한 타일로 돌아오면 요청 없이 캐시로 바로 표시한다', async () => {
    const requested = mockTileResponses((tileKey) =>
      pinsResponse(tileKey === getMapPinTileKey(TILE_A) ? [pinIn(TILE_A, 1)] : [pinIn(TILE_B, 2)]),
    );
    const { result, rerender } = renderMapPinsHook(viewportAround(center(TILE_A)));

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    rerender({ viewport: viewportAround(center(TILE_B)) });
    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-2']));
    rerender({ viewport: viewportAround(center(TILE_A)) });

    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    expect(result.current.isShowingPreviousRange).toBe(false);
    expect(requested).toEqual([getMapPinTileKey(TILE_A), getMapPinTileKey(TILE_B)]);
  });

  it('타일 경계 위의 핀은 type과 id로 중복을 제거하고, type이 다르면 둘 다 유지한다', async () => {
    const boundary = getMapPinTileBounds(TILE_A);
    const sharedPin: MapPinItem = {
      type: 'COMMUNITY',
      id: 7,
      lat: center(TILE_A).lat,
      lng: boundary.ne_lng,
    };
    const sameIdOtherType: MapPinItem = { ...pinIn(TILE_B, 7), type: 'COMPANION' };
    mockTileResponses((tileKey) =>
      pinsResponse(
        tileKey === getMapPinTileKey(TILE_A) ? [sharedPin] : [sharedPin, sameIdOtherType],
      ),
    );
    const { result } = renderMapPinsHook(
      viewportAround({ lat: center(TILE_A).lat, lng: boundary.ne_lng }),
    );

    await waitFor(() =>
      expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-7', 'COMPANION-7']),
    );
  });

  it('첫 조회 중에는 표시할 이전 핀이 없다', async () => {
    const gate = createGate();
    mockTileResponses(async () => {
      await gate.wait;
      return pinsResponse([pinIn(TILE_A, 1)]);
    });
    const { result } = renderMapPinsHook(viewportAround(center(TILE_A)));

    expect(result.current.pins).toBeUndefined();
    expect(result.current.isShowingPreviousRange).toBe(false);
    await waitFor(() => expect(result.current.isFetching).toBe(true));

    gate.open();
    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
  });

  it('새 타일을 기다리는 동안 직전 핀 중 그 타일 범위의 핀만 유지하고, 응답이 오면 교체한다', async () => {
    // 타일 A와 서쪽 타일 W를 보다가 줌아웃하면, 레벨 6 타일 P에는 A만 들어가고 W는 들어가지 않는다.
    // P의 하위 타일 4개가 모두 캐시에 있지는 않으므로 P를 새로 요청한다.
    const westTile: MapPinTile = { ...TILE_A, x: TILE_A.x - 1 };
    const parent = getMapPinTilesForBounds(getMapPinTileBounds(TILE_A), 6)[0];
    const westEdgeOfA = { lat: center(TILE_A).lat, lng: getMapPinTileBounds(TILE_A).sw_lng };
    const gate = createGate();
    mockTileResponses((tileKey) =>
      pinsResponse(
        tileKey === getMapPinTileKey(TILE_A) ? [pinIn(TILE_A, 1)] : [pinIn(westTile, 2)],
      ),
    );
    const { result, rerender } = renderMapPinsHook(viewportAround(westEdgeOfA));

    await waitFor(() =>
      expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1', 'COMMUNITY-2']),
    );
    const requested = mockTileResponses(async () => {
      await gate.wait;
      return pinsResponse([pinIn(TILE_A, 1), pinIn(TILE_D, 3)]);
    });
    rerender({ viewport: viewportAround(center(TILE_A), 6, 0.0001) });

    await waitFor(() => expect(result.current.isFetching).toBe(true));
    expect(requested).toEqual([getMapPinTileKey(parent)]);
    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    expect(result.current.isShowingPreviousRange).toBe(true);

    gate.open();
    await waitFor(() =>
      expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1', 'COMMUNITY-3']),
    );
    expect(result.current.isShowingPreviousRange).toBe(false);
  });

  it('타일 요청이 실패하면 그 타일 범위의 직전 핀을 유지하고 오류를 알린다', async () => {
    mockTileResponses((tileKey) =>
      tileKey === getMapPinTileKey(TILE_B)
        ? HttpResponse.json({ message: '서버 오류' }, { status: 500 })
        : pinsResponse([pinIn(TILE_A, 1)]),
    );
    const { result, rerender } = renderMapPinsHook(viewportAround(center(TILE_A)));

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    // 타일 A와 B에 걸친 화면으로 이동. B는 실패하지만 A의 핀은 그대로 보인다.
    rerender({
      viewport: viewportAround({ ...center(TILE_A), lng: getMapPinTileBounds(TILE_A).ne_lng }),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    expect(result.current.isShowingPreviousRange).toBe(true);
  });

  it('limit_exceeded 타일은 화면에 걸친 하위 타일로 나눠 다시 조회해 핀을 표시한다', async () => {
    const parent = getMapPinTilesForBounds(getMapPinTileBounds(TILE_A), 6)[0];
    const [visibleChild] = getMapPinChildTiles(parent, toBounds(viewportAround(center(TILE_A))));
    const requested = mockTileResponses((tileKey) =>
      tileKey === getMapPinTileKey(parent)
        ? limitExceededResponse()
        : pinsResponse([pinIn(TILE_A, 1)]),
    );
    const { result } = renderMapPinsHook(viewportAround(center(TILE_A), 6));

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    expect(visibleChild).toEqual(TILE_A);
    expect(requested).toEqual([getMapPinTileKey(parent), getMapPinTileKey(TILE_A)]);
    expect(result.current.isLimitExceeded).toBe(false);
    expect(result.current.isShowingPreviousRange).toBe(false);
  });

  it('화면 범위로 잘라도 limit_exceeded면 그 영역만 직전 핀을 유지하고 확대 안내 대상으로 알린다', async () => {
    const parent = getMapPinTilesForBounds(getMapPinTileBounds(TILE_A), 6)[0];
    let split = false;
    mockTileResponses((tileKey) => {
      if (!split) {
        return pinsResponse([pinIn(TILE_A, 1), pinIn(TILE_B, 2)]);
      }
      if ([getMapPinTileKey(parent), getMapPinTileKey(TILE_A), CLIPPED].includes(tileKey)) {
        return limitExceededResponse();
      }
      return pinsResponse([pinIn(TILE_B, 3)]);
    });
    const { result, rerender, queryClient } = renderMapPinsHook(
      viewportAround(cornerOfFourTiles(), 6),
    );

    await waitFor(() =>
      expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1', 'COMMUNITY-2']),
    );
    split = true;
    queryClient.clear();
    rerender({ viewport: viewportAround(cornerOfFourTiles(), 6, 0.0011) });

    await waitFor(() => expect(result.current.isLimitExceeded).toBe(true));
    await waitFor(() =>
      expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1', 'COMMUNITY-3']),
    );
    expect(result.current.limitExceededKey).toBe(getMapPinTileKey(TILE_A));
    expect(result.current.isShowingPreviousRange).toBe(true);
  });

  it('하위 타일에서도 limit_exceeded면 그 타일 중 화면에 걸친 부분만 잘라 다시 조회해 핀을 표시한다', async () => {
    const parent = getMapPinTilesForBounds(getMapPinTileBounds(TILE_A), 6)[0];
    const viewport = viewportAround(center(TILE_A), 6);
    const exceeded = [getMapPinTileKey(parent), getMapPinTileKey(TILE_A)];
    const clippedBounds: string[] = [];
    const requested = mockTileResponses((tileKey) =>
      exceeded.includes(tileKey) ? limitExceededResponse() : pinsResponse([pinIn(TILE_A, 1)]),
    );
    server.use(
      http.get('*/map-pins', ({ request }) => {
        clippedBounds.push(new URL(request.url).search);
        return undefined;
      }),
    );
    const { result } = renderMapPinsHook(viewport);

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    expect(requested).toEqual([...exceeded, CLIPPED]);
    const lastQuery = new URLSearchParams(clippedBounds.at(-1));
    const expected = toBounds(viewport);
    (['sw_lat', 'sw_lng', 'ne_lat', 'ne_lng'] as const).forEach((key) =>
      expect(Number(lastQuery.get(key))).toBeCloseTo(expected[key], 9),
    );
    expect(result.current.isLimitExceeded).toBe(false);
    expect(result.current.isShowingPreviousRange).toBe(false);
  });

  it('이웃 타일이 30초 안에 limit_exceeded였으면 큰 타일을 요청하지 않고 바로 하위 타일을 요청한다', async () => {
    const requested = mockTileResponses((tileKey) =>
      [TILE_A, TILE_B].map(getMapPinTileKey).includes(tileKey)
        ? limitExceededResponse()
        : pinsResponse([pinIn(TILE_B, 2)]),
    );
    const { result, rerender } = renderMapPinsHook(viewportAround(center(TILE_A)));

    await waitFor(() => expect(requested).toContain(getMapPinTileKey(TILE_A)));
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    rerender({ viewport: viewportAround(center(getMapPinChildTiles(TILE_B)[0])) });

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-2']));
    expect(requested).not.toContain(getMapPinTileKey(TILE_B));
    expect(requested).toContain(getMapPinTileKey(getMapPinChildTiles(TILE_B)[0]));
  });

  it('이웃 타일의 limit_exceeded가 30초를 넘었으면 큰 타일을 다시 요청한다', async () => {
    const requested = mockTileResponses((tileKey) =>
      tileKey === getMapPinTileKey(TILE_A) ? limitExceededResponse() : pinsResponse([]),
    );
    const { result, rerender } = renderMapPinsHook(viewportAround(center(TILE_A)));

    await waitFor(() => expect(requested).toContain(getMapPinTileKey(TILE_A)));
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    const now = Date.now();
    const dateNow = vi.spyOn(Date, 'now').mockReturnValue(now + 31_000);
    rerender({ viewport: viewportAround(center(TILE_B)) });

    await waitFor(() => expect(requested).toContain(getMapPinTileKey(TILE_B)));
    dateNow.mockRestore();
  });

  it('하위 타일이 limit_exceeded면 줌아웃한 상위 타일은 요청하지 않는다', async () => {
    const parent = getMapPinTilesForBounds(getMapPinTileBounds(TILE_A), 6)[0];
    const requested = mockTileResponses((tileKey) =>
      tileKey === getMapPinTileKey(TILE_A) ? limitExceededResponse() : pinsResponse([]),
    );
    const { result, rerender } = renderMapPinsHook(viewportAround(center(TILE_A)));

    await waitFor(() => expect(requested).toContain(getMapPinTileKey(TILE_A)));
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    rerender({ viewport: viewportAround(center(TILE_A), 6) });

    await waitFor(() => expect(requested).toContain(CLIPPED));
    expect(requested).not.toContain(getMapPinTileKey(parent));
  });

  it('요청 범위가 그리는 범위와 같아지기 전에는 화면 범위로 잘라 낸 요청을 보내지 않는다', async () => {
    const parent = getMapPinTilesForBounds(getMapPinTileBounds(TILE_A), 6)[0];
    // 레벨 5에서 TILE_A와 그 하위 타일이 모두 넘쳐, 레벨 5 화면 범위로 잘라 낸 요청까지 보낸 상태에서 시작한다.
    const exceeded = [TILE_A, ...getMapPinChildTiles(TILE_A)].map(getMapPinTileKey);
    const requested = mockTileResponses((tileKey) =>
      exceeded.includes(tileKey) ? limitExceededResponse() : pinsResponse([]),
    );
    const level5 = viewportAround(center(TILE_A));
    const level6 = viewportAround(center(TILE_A), 6);
    const { result, rerender } = renderMapPinsHook(level5);

    await waitFor(() => expect(requested).toContain(CLIPPED));
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    const requestCount = requested.length;
    rerender({ viewport: level6, fetchViewport: level5 });

    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(requested).toHaveLength(requestCount);
    expect(requested).not.toContain(getMapPinTileKey(parent));
    rerender({ viewport: level6, fetchViewport: level6 });

    await waitFor(() => expect(requested).toHaveLength(requestCount + 1));
    expect(requested.at(-1)).toBe(CLIPPED);
  });

  it('분할한 영역으로 다시 돌아오면 상위·하위 타일 모두 요청 없이 캐시를 쓴다', async () => {
    const parent = getMapPinTilesForBounds(getMapPinTileBounds(TILE_A), 6)[0];
    const elsewhere = { ...center(TILE_A), lat: center(TILE_A).lat + 1 };
    const requested = mockTileResponses((tileKey) =>
      tileKey === getMapPinTileKey(parent)
        ? limitExceededResponse()
        : pinsResponse([pinIn(TILE_A, 1)]),
    );
    const { result, rerender } = renderMapPinsHook(viewportAround(center(TILE_A), 6));

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    rerender({ viewport: viewportAround(elsewhere, 6) });
    await waitFor(() => expect(result.current.isFetching).toBe(false));
    const requestCount = requested.length;
    rerender({ viewport: viewportAround(center(TILE_A), 6) });

    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    expect(result.current.isFetching).toBe(false);
    expect(requested).toHaveLength(requestCount);
  });

  it('줌인하면 위 레벨 타일의 캐시를 이 타일 범위로 걸러 요청 없이 표시한다', async () => {
    const requested = mockTileResponses(() => pinsResponse([pinIn(TILE_A, 1), pinIn(TILE_B, 2)]));
    const { result, rerender } = renderMapPinsHook(viewportAround(center(TILE_A), 7));

    await waitFor(() =>
      expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1', 'COMMUNITY-2']),
    );
    const requestCount = requested.length;
    rerender({ viewport: viewportAround(center(TILE_A), LEVEL) });

    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    expect(result.current.isFetching).toBe(false);
    expect(requested).toHaveLength(requestCount);
  });

  it('줌아웃하면 하위 타일 4개의 캐시를 합쳐 요청 없이 표시한다', async () => {
    const tiles = [TILE_A, TILE_B, TILE_C, TILE_D];
    const requested = mockTileResponses((tileKey) =>
      pinsResponse([
        pinIn(
          tiles.find((tile) => getMapPinTileKey(tile) === tileKey)!,
          1 + tiles.findIndex((tile) => getMapPinTileKey(tile) === tileKey),
        ),
      ]),
    );
    const { result, rerender } = renderMapPinsHook(viewportAround(cornerOfFourTiles()));

    await waitFor(() => expect(pinKeys(result.current.pins)).toHaveLength(4));
    expect(requested).toHaveLength(4);
    rerender({ viewport: viewportAround(cornerOfFourTiles(), 6) });

    expect(pinKeys(result.current.pins)).toEqual([
      'COMMUNITY-1',
      'COMMUNITY-2',
      'COMMUNITY-3',
      'COMMUNITY-4',
    ]);
    expect(result.current.isFetching).toBe(false);
    expect(requested).toHaveLength(4);
  });

  it('무효화된 캐시는 다른 레벨에서 재사용하지 않고 다시 요청한다', async () => {
    const requested = mockTileResponses(() => pinsResponse([pinIn(TILE_A, 1)]));
    const { result, rerender, queryClient } = renderMapPinsHook(viewportAround(center(TILE_A), 7));

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    rerender({ viewport: null });
    await queryClient.invalidateQueries({ queryKey: mapPinsQueries.all() });
    const requestCount = requested.length;
    rerender({ viewport: viewportAround(center(TILE_A), LEVEL) });

    await waitFor(() => expect(requested).toHaveLength(requestCount + 1));
    expect(requested.at(-1)).toBe(getMapPinTileKey(TILE_A));
  });

  it('캐시가 무효화되면 캐시된 핀을 보여 준 채 다시 요청해 교체한다', async () => {
    let version = 1;
    const requested = mockTileResponses(() => pinsResponse([pinIn(TILE_A, version)]));
    const { result, queryClient } = renderMapPinsHook(viewportAround(center(TILE_A)));

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    version = 2;
    void queryClient.invalidateQueries({ queryKey: mapPinsQueries.all() });

    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-2']));
    expect(requested).toHaveLength(2);
  });

  it('카카오 레벨 11 이상에서는 요청하지 않고 직전 핀을 유지한다', async () => {
    const requested = mockTileResponses(() => pinsResponse([pinIn(TILE_A, 1)]));
    const { result, rerender } = renderMapPinsHook(viewportAround(center(TILE_A)));

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    rerender({ viewport: viewportAround(center(TILE_A), 11, 0.5) });

    expect(result.current.isZoomedOutTooFar).toBe(true);
    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    expect(result.current.isShowingPreviousRange).toBe(true);
    expect(requested).toHaveLength(1);
  });

  it('현재 위치 갱신으로 범위가 비어 있는 동안에도 직전 핀을 유지한다', async () => {
    mockTileResponses(() => pinsResponse([pinIn(TILE_A, 1)]));
    const { result, rerender } = renderMapPinsHook(viewportAround(center(TILE_A)));

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    rerender({ viewport: null });

    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    expect(result.current.isShowingPreviousRange).toBe(true);
    expect(result.current.isZoomedOutTooFar).toBe(false);
    expect(result.current.isFetching).toBe(false);
  });

  it('조회 범위가 바뀌기 전에는 캐시된 타일을 바로 그리고 요청하지 않는다', async () => {
    const requested = mockTileResponses((tileKey) =>
      pinsResponse(tileKey === getMapPinTileKey(TILE_A) ? [pinIn(TILE_A, 1)] : [pinIn(TILE_B, 2)]),
    );
    const viewA = viewportAround(center(TILE_A));
    const viewB = viewportAround(center(TILE_B));
    const { result, rerender, queryClient } = renderMapPinsHook(viewA);

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    rerender({ viewport: viewB });
    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-2']));
    await queryClient.invalidateQueries({ queryKey: mapPinsQueries.all(), refetchType: 'none' });
    rerender({ viewport: viewA, fetchViewport: viewB });

    // 오래된 캐시도 먼저 그리고, 다시 요청하는 것은 조회 범위가 바뀐 뒤다.
    expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']);
    expect(result.current.isFetching).toBe(false);
    expect(requested).toHaveLength(2);

    rerender({ viewport: viewA, fetchViewport: viewA });
    await waitFor(() => expect(requested).toHaveLength(3));
    expect(requested.at(-1)).toBe(getMapPinTileKey(TILE_A));
  });

  it('캐시가 없는 타일은 조회 범위가 바뀐 뒤에 요청한다', async () => {
    const requested = mockTileResponses((tileKey) =>
      pinsResponse(tileKey === getMapPinTileKey(TILE_A) ? [pinIn(TILE_A, 1)] : [pinIn(TILE_B, 2)]),
    );
    const viewA = viewportAround(center(TILE_A));
    const viewB = viewportAround(center(TILE_B));
    const { result, rerender } = renderMapPinsHook(viewA);

    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-1']));
    rerender({ viewport: viewB, fetchViewport: viewA });
    expect(result.current.isFetching).toBe(false);
    expect(result.current.isShowingPreviousRange).toBe(true);

    rerender({ viewport: viewB, fetchViewport: viewB });
    await waitFor(() => expect(pinKeys(result.current.pins)).toEqual(['COMMUNITY-2']));
    expect(requested).toEqual([getMapPinTileKey(TILE_A), getMapPinTileKey(TILE_B)]);
  });

  it('조회 범위가 바뀌기 전에는 캐시가 없는 하위 타일도 요청하지 않는다', async () => {
    const requested = mockTileResponses((tileKey) =>
      tileKey === getMapPinTileKey(TILE_A) ? limitExceededResponse() : pinsResponse([]),
    );
    const [northWest, northEast] = getMapPinChildTiles(TILE_A);
    const viewNorthWest = viewportAround(center(northWest));
    const viewNorthEast = viewportAround(center(northEast));
    const { rerender } = renderMapPinsHook(viewNorthWest);
    const initialTiles = [TILE_A, northWest].map(getMapPinTileKey);

    await waitFor(() => expect(requested).toEqual(initialTiles));
    rerender({ viewport: viewNorthEast, fetchViewport: viewNorthWest });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requested).toEqual(initialTiles);

    rerender({ viewport: viewNorthEast, fetchViewport: viewNorthEast });
    await waitFor(() => expect(requested).toEqual([...initialTiles, getMapPinTileKey(northEast)]));
  });
});

import { queryOptions, type QueryClient } from '@tanstack/react-query';

import {
  getMapPinChildTiles,
  getMapPinTileBounds,
  type MapPinTile,
  type MapPinTileBounds,
} from '@/entities/map-pin/model/map-pin-tile';
import {
  getMapPinTileCacheSeed,
  type CachedMapPinTile,
} from '@/entities/map-pin/model/map-pin-tile-reuse';

import { getMapPins } from './get-map-pins';
import type { MapPinsResponse } from './map-pins.types';

/** 게시글 핀은 생성·마감이 잦아 짧게 둔다 (설계문서 5.3). */
export const MAP_PIN_TILE_STALE_TIME_MS = 30_000;

function getMapPinTileQueryKey(tile: MapPinTile) {
  return [...mapPinsQueries.tiles(), tile.z, tile.x, tile.y] as const;
}

/** 무효화된 캐시는 오래된 데이터라 다른 레벨의 재사용에 쓰지 않는다. */
function lookupCachedTile(queryClient: QueryClient, tile: MapPinTile) {
  const state = queryClient.getQueryState<MapPinsResponse>(getMapPinTileQueryKey(tile));

  if (!state?.data || state.isInvalidated) {
    return undefined;
  }

  return { data: state.data, updatedAt: state.dataUpdatedAt };
}

/** 요청 없이 이 타일을 그릴 수 있는 응답. 다른 줌 레벨의 캐시로 만든 응답도 포함한다. */
export function getCachedMapPinTileResponse(queryClient: QueryClient, tile: MapPinTile) {
  return (
    queryClient.getQueryData<MapPinsResponse>(getMapPinTileQueryKey(tile)) ??
    getMapPinTileCacheSeed(tile, (cachedTile) => lookupCachedTile(queryClient, cachedTile))?.data
  );
}

/** 이 타일이 staleTime 안에 limit_exceeded로 응답했는지. 무효화된 캐시는 세지 않는다. */
function isRecentlyLimitExceeded(queryClient: QueryClient, tile: MapPinTile) {
  const state = queryClient.getQueryState<MapPinsResponse>(getMapPinTileQueryKey(tile));

  return (
    state?.data?.data.limit_exceeded === true &&
    !state.isInvalidated &&
    Date.now() - state.dataUpdatedAt < MAP_PIN_TILE_STALE_TIME_MS
  );
}

function getNeighborTiles({ z, x, y }: MapPinTile): MapPinTile[] {
  return [-1, 0, 1].flatMap((dy) =>
    [-1, 0, 1].flatMap((dx) => (dx === 0 && dy === 0 ? [] : [{ z, x: x + dx, y: y + dy }])),
  );
}

/**
 * 이 타일을 요청하지 않고 바로 하위 타일로 나눠 요청할지 (설계문서 5.4 보완).
 *
 * 500개를 넘는 타일은 빈 응답만 받으므로, 넘칠 것이 거의 확실한 타일은 요청을 건너뛴다.
 * - 하위 타일 중 하나가 최근 limit_exceeded면 이 타일도 반드시 500개를 넘는다.
 * - 같은 줌의 이웃 타일이 최근 limit_exceeded면 밀집 지역일 가능성이 높다고 본다.
 * 이 타일의 캐시가 staleTime 안이면 건너뛰지 않고 캐시를 그대로 쓴다.
 * 판단은 staleTime(30초) 안의 응답만 근거로 한다.
 */
export function shouldSkipMapPinTileRequest(queryClient: QueryClient, tile: MapPinTile) {
  const state = queryClient.getQueryState<MapPinsResponse>(getMapPinTileQueryKey(tile));

  if (
    state?.data &&
    !state.isInvalidated &&
    Date.now() - state.dataUpdatedAt < MAP_PIN_TILE_STALE_TIME_MS
  ) {
    return false;
  }

  return [...getMapPinChildTiles(tile), ...getNeighborTiles(tile)].some((other) =>
    isRecentlyLimitExceeded(queryClient, other),
  );
}

export const mapPinsQueries = {
  all: () => ['map-pins'] as const,
  tiles: () => [...mapPinsQueries.all(), 'tile'] as const,
  /**
   * 타일 좌표가 query key이므로, 같은 타일 안에서 지도를 움직이면 캐시를 그대로 쓴다.
   *
   * queryClient를 주면 이 타일의 캐시가 없을 때 다른 줌 레벨의 캐시로 초기 데이터를 만든다 (설계문서 5.6).
   * 초기 데이터의 시각은 원본 캐시의 시각이라, 원본이 staleTime 이내면 요청하지 않고
   * 지났으면 캐시를 바로 보여주면서 백그라운드에서 다시 요청한다.
   */
  tile: (tile: MapPinTile, queryClient?: QueryClient) => {
    let seed: CachedMapPinTile | null | undefined;
    // initialData와 initialDataUpdatedAt은 캐시 항목을 처음 만들 때 함께 호출되므로 한 번만 계산한다.
    const getSeed = () => {
      if (seed === undefined) {
        seed = queryClient
          ? (getMapPinTileCacheSeed(tile, (cachedTile) =>
              lookupCachedTile(queryClient, cachedTile),
            ) ?? null)
          : null;
      }

      return seed;
    };

    return queryOptions({
      queryKey: getMapPinTileQueryKey(tile),
      // limit_exceeded 응답도 "이 타일은 500개를 넘는다"는 결과로 캐시한다.
      // 다시 방문했을 때 상위 타일을 또 요청하지 않고 바로 하위 타일 캐시를 쓰기 위해서다.
      staleTime: MAP_PIN_TILE_STALE_TIME_MS,
      refetchOnWindowFocus: true,
      queryFn: () => getMapPins(getMapPinTileBounds(tile)),
      initialData: () => getSeed()?.data,
      initialDataUpdatedAt: () => getSeed()?.updatedAt,
    });
  },
  /**
   * 하위 타일로 나눠도 500개를 넘을 때, 그 타일 중 화면에 걸친 부분만 조회한다 (설계문서 5.4 보완).
   *
   * 화면 밖의 밀집 지점 때문에 화면 안의 핀까지 받지 못하는 경우를 막기 위한 보완 요청이다.
   * 범위가 화면에 따라 달라 다른 화면에서 재사용되지는 않는다.
   * 타일 키 아래에 두어, 좌표로 타일 캐시를 무효화할 때 함께 무효화된다.
   */
  tileInBounds: (tile: MapPinTile, bounds: MapPinTileBounds) =>
    queryOptions({
      queryKey: [
        ...getMapPinTileQueryKey(tile),
        'bounds',
        bounds.sw_lat,
        bounds.sw_lng,
        bounds.ne_lat,
        bounds.ne_lng,
      ] as const,
      staleTime: MAP_PIN_TILE_STALE_TIME_MS,
      refetchOnWindowFocus: true,
      queryFn: () => getMapPins(bounds),
    }),
};

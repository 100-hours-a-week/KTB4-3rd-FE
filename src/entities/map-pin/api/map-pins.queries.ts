import { queryOptions } from '@tanstack/react-query';

import { getMapPinTileBounds, type MapPinTile } from '@/entities/map-pin/model/map-pin-tile';

import { getMapPins } from './get-map-pins';

/** 게시글 핀은 생성·마감이 잦아 짧게 둔다 (설계문서 5.3). */
export const MAP_PIN_TILE_STALE_TIME_MS = 30_000;

export const mapPinsQueries = {
  all: () => ['map-pins'] as const,
  tiles: () => [...mapPinsQueries.all(), 'tile'] as const,
  /** 타일 좌표가 query key이므로, 같은 타일 안에서 지도를 움직이면 캐시를 그대로 쓴다. */
  tile: (tile: MapPinTile) =>
    queryOptions({
      queryKey: [...mapPinsQueries.tiles(), tile.z, tile.x, tile.y] as const,
      // limit_exceeded 응답은 핀 목록이 아니므로 캐시로 재사용하지 않는다.
      staleTime: (query) =>
        query.state.data?.data.limit_exceeded ? 0 : MAP_PIN_TILE_STALE_TIME_MS,
      refetchOnWindowFocus: true,
      queryFn: () => getMapPins(getMapPinTileBounds(tile)),
    }),
};

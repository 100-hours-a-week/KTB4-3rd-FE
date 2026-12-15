import type { QueryClient } from '@tanstack/react-query';

import { mapPinsQueries } from '@/entities/map-pin/api/map-pins.queries';
import { getMapPinTileBounds, isInMapPinTileBounds } from '@/entities/map-pin/model/map-pin-tile';

/**
 * 좌표를 포함하는 지도 핀 타일의 캐시를 무효화한다 (설계문서 5.8).
 *
 * 다른 줌 레벨의 캐시도 재사용되므로(5.6), 좌표를 포함하는 타일을 모든 줌 레벨에서 찾아 무효화한다.
 * 화면에 있는 타일만 바로 다시 요청되고, 나머지는 다음에 쓸 때 다시 요청된다.
 */
export function invalidateMapPinTilesAt(
  queryClient: QueryClient,
  position: { lat: number; lng: number },
) {
  return queryClient.invalidateQueries({
    queryKey: mapPinsQueries.tiles(),
    predicate: ({ queryKey }) => {
      const [z, x, y] = queryKey.slice(mapPinsQueries.tiles().length) as [number, number, number];

      return isInMapPinTileBounds(position, getMapPinTileBounds({ z, x, y }));
    },
  });
}

import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';

import {
  getMapPinTileBounds,
  invalidateMapPinTilesAt,
  mapPinsQueries,
  type MapPinTile,
} from '@/entities/map-pin';

const PARENT: MapPinTile = { z: 14, x: 3493, y: 1587 };
const TILE: MapPinTile = { z: 15, x: 6986, y: 3174 };
const CHILD: MapPinTile = { z: 16, x: 13972, y: 6348 };
const EAST_TILE: MapPinTile = { z: 15, x: 6987, y: 3174 };

function setup() {
  const queryClient = new QueryClient();
  [PARENT, TILE, CHILD, EAST_TILE].forEach((tile) => {
    queryClient.setQueryData(mapPinsQueries.tile(tile).queryKey, {
      message: 'ok',
      data: { items: [], limit: 500, limit_exceeded: false },
    });
  });

  return {
    queryClient,
    isInvalidated: (tile: MapPinTile) =>
      queryClient.getQueryState(mapPinsQueries.tile(tile).queryKey)?.isInvalidated,
  };
}

describe('좌표를 포함하는 지도 핀 타일 무효화', () => {
  it('좌표를 포함하는 타일을 모든 줌 레벨에서 무효화하고 다른 타일은 그대로 둔다', async () => {
    const { queryClient, isInvalidated } = setup();
    const bounds = getMapPinTileBounds(CHILD);

    await invalidateMapPinTilesAt(queryClient, {
      lat: (bounds.sw_lat + bounds.ne_lat) / 2,
      lng: (bounds.sw_lng + bounds.ne_lng) / 2,
    });

    expect(isInvalidated(PARENT)).toBe(true);
    expect(isInvalidated(TILE)).toBe(true);
    expect(isInvalidated(CHILD)).toBe(true);
    expect(isInvalidated(EAST_TILE)).toBe(false);
  });

  it('타일 경계 위의 핀은 양쪽 타일 응답에 모두 있으므로 두 타일을 무효화한다', async () => {
    const { queryClient, isInvalidated } = setup();
    const bounds = getMapPinTileBounds(TILE);

    await invalidateMapPinTilesAt(queryClient, {
      lat: (bounds.sw_lat + bounds.ne_lat) / 2,
      lng: bounds.ne_lng,
    });

    expect(isInvalidated(TILE)).toBe(true);
    expect(isInvalidated(EAST_TILE)).toBe(true);
  });
});

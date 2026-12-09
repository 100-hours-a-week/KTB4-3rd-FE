import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { useAuthStore } from '@/entities/auth';
import { mapPinsQueries } from '@/entities/map-pin';
import { usePostCreateMutation } from '@/features/post-create';
import { MOCK_ACCESS_TOKEN } from '@/shared/api/mocks/mock-utils';

const TILE = { z: 15, x: 6986, y: 3174 };
const payload = {
  title: '판교역 근처 카페 추천',
  content: '추천해주세요',
  lat: 37.39,
  lng: 127.11,
};

function renderMutation() {
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  queryClient.setQueryData(mapPinsQueries.tile(TILE).queryKey, {
    message: '조회에 성공했습니다',
    data: { items: [], limit: 500, limit_exceeded: false },
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  return { ...renderHook(() => usePostCreateMutation(), { wrapper }), queryClient };
}

afterEach(() => {
  useAuthStore.getState().clearTokens();
});

describe('usePostCreateMutation', () => {
  it('게시글을 등록하면 지도 핀 타일 캐시를 무효화한다', async () => {
    useAuthStore.getState().setAccessToken(MOCK_ACCESS_TOKEN);
    const { result, queryClient } = renderMutation();

    result.current.mutate({ type: 'COMMUNITY', payload });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(queryClient.getQueryState(mapPinsQueries.tile(TILE).queryKey)?.isInvalidated).toBe(true);
  });

  it('등록에 실패하면 지도 핀 타일 캐시를 그대로 둔다', async () => {
    useAuthStore.getState().setAccessToken(MOCK_ACCESS_TOKEN);
    const { result, queryClient } = renderMutation();

    result.current.mutate({
      type: 'COMMUNITY',
      payload: { ...payload, title: '등록 실패 게시글' },
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(queryClient.getQueryState(mapPinsQueries.tile(TILE).queryKey)?.isInvalidated).toBe(
      false,
    );
  });
});

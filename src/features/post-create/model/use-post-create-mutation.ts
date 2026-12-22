'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';

import { refreshAccessToken, useAuthStore } from '@/entities/auth';
import { mapPinsQueries } from '@/entities/map-pin';
import {
  createCompanionPost,
  createCommunityPost,
  type PostCreateResponse,
} from '@/features/post-create/api';
import type { CompanionPostCreatePayload, CommunityPostCreatePayload } from './post-create.types';

export type PostCreateMutationVariables =
  | { type: 'COMPANION'; payload: CompanionPostCreatePayload }
  | { type: 'COMMUNITY'; payload: CommunityPostCreatePayload };

async function getAccessToken() {
  const accessToken = useAuthStore.getState().accessToken;

  if (accessToken) {
    return accessToken;
  }

  const { data } = await refreshAccessToken();
  useAuthStore.getState().setAccessToken(data.access_token);

  return data.access_token;
}

export function usePostCreateMutation() {
  const queryClient = useQueryClient();

  return useMutation<PostCreateResponse, Error, PostCreateMutationVariables>({
    mutationFn: async ({ payload, type }) => {
      const accessToken = await getAccessToken();

      if (type === 'COMPANION') {
        return createCompanionPost(accessToken, payload);
      }

      return createCommunityPost(accessToken, payload);
    },
    onSuccess: () => {
      // 새 핀이 어느 타일에 들어갈지 따지지 않고 지도 핀 타일 캐시 전체를 무효화한다 (설계문서 5.3).
      // 화면에 있는 타일만 바로 다시 요청되고, 나머지는 다음에 쓸 때 다시 요청된다.
      void queryClient.invalidateQueries({ queryKey: mapPinsQueries.all() });
    },
  });
}

import { ApiError } from '@/shared/api/client';

/** 삭제됐거나 없는 글은 404, 취소된 동행 글은 410으로 온다 (설계문서 5.8). */
export function isPostNotFoundError(error: unknown) {
  return error instanceof ApiError && (error.status === 404 || error.status === 410);
}

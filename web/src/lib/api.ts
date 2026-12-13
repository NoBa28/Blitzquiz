import type { AdminUser, InviteInfo, PublicUser, Quiz, QuizSummary } from '../../../shared/types.ts';
import { auth } from './auth.svelte.ts';
import { navigate } from './router.svelte.ts';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type QuizWithProblems = Quiz & { problems: string[] };
export type AdminQuiz = QuizSummary & { lastUsedAt: string };
export type PublicSummary = QuizSummary & { mine: boolean };

async function request<T>(method: string, url: string, body?: unknown, contentType = 'application/json'): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? {} : { 'Content-Type': contentType },
      body: body === undefined ? undefined : contentType === 'application/json' ? JSON.stringify(body) : (body as Blob),
      credentials: 'same-origin',
    });
  } catch {
    throw new ApiError(0, 'Keine Verbindung zum Server.');
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    // Session expired → go to login (except for login requests themselves)
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      auth.set(null);
      navigate(`/login?next=${encodeURIComponent(location.pathname)}`, { replace: true });
    }
    throw new ApiError(res.status, data.error ?? `Fehler ${res.status}`);
  }
  return data as T;
}

type UserResponse = { user: PublicUser };

export const api = {
  // Account
  login: (username: string, password: string) => request<UserResponse>('POST', '/api/auth/login', { username, password }),
  register: (username: string, password: string, invite: string) =>
    request<UserResponse>('POST', '/api/auth/register', { username, password, invite }),
  checkInvite: (code: string) => request<{ valid: boolean }>('POST', '/api/auth/invite-check', { code }),
  logout: () => request<{ ok: true }>('POST', '/api/auth/logout', {}),
  logoutAll: () => request<{ ok: true }>('POST', '/api/auth/logout-all', {}),
  changePassword: (current: string, next: string) => request<{ ok: true }>('POST', '/api/auth/password', { current, next }),
  deleteAccount: (password: string) => request<{ ok: true }>('DELETE', '/api/auth/account', { password }),
  resetPassword: (token: string, password: string) =>
    request<UserResponse>('POST', '/api/auth/reset', { token, password }),
  setup: (token: string, username: string, password: string) =>
    request<UserResponse>('POST', '/api/setup', { token, username, password }),

  // Games & quizzes
  game: (pin: string) =>
    request<{ pin: string; title: string; locked: boolean; started: boolean }>('GET', `/api/games/${pin}`),
  quizzes: () => request<QuizSummary[]>('GET', '/api/quizzes'),
  summary: (id: string) => request<PublicSummary>('GET', `/api/quizzes/${id}/public`),
  quiz: (id: string) => request<QuizWithProblems>('GET', `/api/quizzes/${id}`),
  createQuiz: (data: Record<string, unknown> = {}) => request<Quiz>('POST', '/api/quizzes', data),
  copyQuiz: (id: string) => request<Quiz>('POST', `/api/quizzes/${id}/copy`, {}),
  importQuiz: (data: unknown) => request<Quiz>('POST', '/api/quizzes/import', data),
  saveQuiz: (id: string, data: Pick<Quiz, 'title' | 'description' | 'visibility' | 'questions'>) =>
    request<QuizWithProblems>('PUT', `/api/quizzes/${id}`, data),
  deleteQuiz: (id: string) => request<{ ok: true }>('DELETE', `/api/quizzes/${id}`),
  exportQuiz: (id: string) => request<unknown>('GET', `/api/quizzes/${id}/export`),
  uploadImage: (file: Blob) => request<{ name: string }>('POST', '/api/media', file, file.type),

  // Admin
  adminOverview: () =>
    request<{
      users: number;
      quizzes: number;
      mediaBytes: number;
      games: number;
      registration: string;
      limits: { maxUsers: number; maxQuizzes: number; maxMediaBytes: number };
    }>('GET', '/api/admin/overview'),
  adminUsers: () => request<AdminUser[]>('GET', '/api/admin/users'),
  adminUpdateUser: (id: string, patch: { disabled?: boolean; role?: 'user' | 'admin' }) =>
    request<{ ok: true }>('PATCH', `/api/admin/users/${id}`, patch),
  adminDeleteUser: (id: string) => request<{ ok: true }>('DELETE', `/api/admin/users/${id}`),
  adminResetLink: (id: string) => request<{ url: string }>('POST', `/api/admin/users/${id}/reset`, {}),
  adminInvites: () => request<InviteInfo[]>('GET', '/api/admin/invites'),
  adminCreateInvite: (opts: { uses: number; days: number; note: string }) =>
    request<{ url: string }>('POST', '/api/admin/invites', opts),
  adminDeleteInvite: (id: string) => request<{ ok: true }>('DELETE', `/api/admin/invites/${id}`),
  adminQuizzes: () => request<AdminQuiz[]>('GET', '/api/admin/quizzes'),
};

/** Downloads the export of a quiz as a JSON file. */
export async function downloadExport(id: string, title: string) {
  const data = await api.exportQuiz(id);
  const { download } = await import('./device.ts');
  const name = title.replace(/[^\p{L}\p{N}_-]+/gu, '_').slice(0, 60) || 'quiz';
  download(`${name}.blitzquiz.json`, JSON.stringify(data));
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export const shareUrl = (id: string) => `${auth.appUrl}/q/${id}`;

// Login state for the whole app.
import type { MeResponse, PublicUser, RegistrationMode } from '../../../shared/types.ts';
import { navigate } from './router.svelte.ts';

class AuthState {
  user = $state<PublicUser | null>(null);
  registration = $state<RegistrationMode>('invite');
  setupNeeded = $state(false);
  /** Address for links/QR codes, so that they also work on other devices */
  appUrl = $state(location.origin);
  ready = $state(false);
  private loading: Promise<void> | null = null;

  load(force = false): Promise<void> {
    if (this.loading && !force) return this.loading;
    this.loading = fetch('/api/auth/me', { credentials: 'same-origin' })
      .then((r) => r.json() as Promise<MeResponse>)
      .then((me) => {
        this.user = me.user;
        this.registration = me.registration;
        this.setupNeeded = me.setupNeeded;
        if (me.appUrl) this.appUrl = me.appUrl;
      })
      .catch(() => {})
      .finally(() => (this.ready = true));
    return this.loading;
  }

  /** For protected pages: redirects to the login when nobody is signed in. */
  async require(role?: 'admin'): Promise<boolean> {
    await this.load();
    if (!this.user) {
      navigate(`/login?next=${encodeURIComponent(location.pathname + location.search)}`, { replace: true });
      return false;
    }
    if (role === 'admin' && this.user.role !== 'admin') {
      navigate('/quizzes', { replace: true });
      return false;
    }
    return true;
  }

  set(user: PublicUser | null) {
    this.user = user;
  }
}

export const auth = new AuthState();

/** Only allow internal paths as redirect targets (no open redirect). */
export function safeNext(value: string | null, fallback = '/quizzes'): string {
  return value && value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\') ? value : fallback;
}

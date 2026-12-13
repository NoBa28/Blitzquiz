// Minimal History API router (no dependency needed).

export interface Route {
  name: string;
  params: Record<string, string>;
}

const patterns: [string, RegExp][] = [
  ['home', /^\/$/],
  ['play', /^\/play$/],
  ['quizzes', /^\/quizzes$/],
  ['editor', /^\/edit\/(?<id>[A-Za-z0-9_-]+)$/],
  ['share', /^\/q\/(?<id>[A-Za-z0-9_-]+)$/],
  ['login', /^\/login$/],
  ['register', /^\/register$/],
  ['reset', /^\/reset$/],
  ['setup', /^\/setup$/],
  ['account', /^\/account$/],
  ['admin', /^\/admin$/],
  ['host-new', /^\/host\/new\/(?<quizId>[A-Za-z0-9_-]+)$/],
  ['host', /^\/host\/(?<pin>\d{6})$/],
];

function match(pathname: string): Route {
  const path = pathname.replace(/\/+$/, '') || '/';
  for (const [name, re] of patterns) {
    const m = re.exec(path);
    if (m) return { name, params: { ...m.groups } };
  }
  return { name: 'notfound', params: {} };
}

class Router {
  route = $state<Route>(match(location.pathname));
  search = $state(new URLSearchParams(location.search));

  constructor() {
    addEventListener('popstate', () => this.sync());
    // Internal links without a page reload
    document.addEventListener('click', (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a');
      if (!a || a.target || a.hasAttribute('download') || a.origin !== location.origin) return;
      if (a.pathname.startsWith('/api/') || a.pathname.startsWith('/media/')) return;
      e.preventDefault();
      this.navigate(a.pathname + a.search);
    });
  }

  navigate(url: string, { replace = false } = {}) {
    if (url === location.pathname + location.search) return;
    history[replace ? 'replaceState' : 'pushState'](null, '', url);
    this.sync();
    if (!replace) scrollTo(0, 0);
  }

  private sync() {
    this.route = match(location.pathname);
    this.search = new URLSearchParams(location.search);
  }
}

export const router = new Router();
export const navigate = (url: string, opts?: { replace?: boolean }) => router.navigate(url, opts);

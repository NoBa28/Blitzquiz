<script lang="ts">
  import { router } from './lib/router.svelte.ts';
  import Home from './routes/Home.svelte';
  import Play from './routes/Play.svelte';
  import Login from './routes/Login.svelte';
  import Quizzes from './routes/Quizzes.svelte';
  import Share from './routes/Share.svelte';
  import Admin from './routes/Admin.svelte';
  import Editor from './routes/Editor.svelte';
  import Host from './routes/Host.svelte';
  import NotFound from './routes/NotFound.svelte';
  import Register from './routes/Register.svelte';
  import Reset from './routes/Reset.svelte';
  import Setup from './routes/Setup.svelte';
  import Account from './routes/Account.svelte';
  import { auth } from './lib/auth.svelte.ts';

  void auth.load();

  const titles: Record<string, string> = {
    home: 'Blitzquiz',
    play: 'Blitzquiz – Spiel',
    login: 'Anmelden – Blitzquiz',
    admin: 'Verwaltung – Blitzquiz',
    register: 'Registrieren – Blitzquiz',
    reset: 'Passwort zurücksetzen – Blitzquiz',
    setup: 'Einrichtung – Blitzquiz',
    account: 'Konto – Blitzquiz',
    quizzes: 'Meine Quizze – Blitzquiz',
    share: 'Quiz – Blitzquiz',
    editor: 'Quiz bearbeiten – Blitzquiz',
    host: 'Spiel leiten – Blitzquiz',
    'host-new': 'Spiel leiten – Blitzquiz',
  };

  $effect(() => {
    document.title = titles[router.route.name] ?? 'Blitzquiz';
  });
</script>

{#if router.route.name === 'home'}
  <Home />
{:else if router.route.name === 'play'}
  <Play />
{:else if router.route.name === 'login'}
  <Login />
{:else if router.route.name === 'quizzes'}
  <Quizzes />
{:else if router.route.name === 'share'}
  {#key router.route.params.id}
    <Share id={router.route.params.id!} />
  {/key}
{:else if router.route.name === 'admin'}
  <Admin />
{:else if router.route.name === 'register'}
  <Register />
{:else if router.route.name === 'reset'}
  <Reset />
{:else if router.route.name === 'setup'}
  <Setup />
{:else if router.route.name === 'account'}
  <Account />
{:else if router.route.name === 'editor'}
  {#key router.route.params.id}
    <Editor id={router.route.params.id!} />
  {/key}
{:else if router.route.name === 'host' || router.route.name === 'host-new'}
  <Host pin={router.route.params.pin ?? null} quizId={router.route.params.quizId ?? null} />
{:else}
  <NotFound />
{/if}

import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { HostState, PlayerState, Quiz, ServerMessage } from '../shared/types.ts';
import { ANSWER_GRACE_MS, Game, INTRO_MS, isCorrect, scoreFor, type Client } from './game.ts';
import { cleanNickname, sanitizeQuiz } from './validate.ts';
import { questionProblems } from '../shared/types.ts';

class FakeClient implements Client {
  messages: ServerMessage[] = [];
  closed = false;
  send(msg: ServerMessage) {
    this.messages.push(msg);
  }
  close() {
    this.closed = true;
  }
  last<T extends ServerMessage['t']>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    return this.messages.findLast((m) => m.t === t) as Extract<ServerMessage, { t: T }> | undefined;
  }
  get player(): PlayerState {
    return this.last('player:state')!.state;
  }
  get host(): HostState {
    return this.last('host:state')!.state;
  }
}

const quiz: Quiz = {
  id: 'quiz123',
  title: 'Test',
  description: '',
  visibility: 'private',
  createdAt: '',
  updatedAt: '',
  questions: [
    {
      id: 'q1aaaa',
      type: 'single',
      text: 'Capital of Switzerland?',
      image: null,
      timeLimit: 10,
      points: 1,
      answers: [
        { text: 'Zurich', correct: false },
        { text: 'Bern', correct: true },
        { text: 'Geneva', correct: false },
      ],
    },
    {
      id: 'q2aaaa',
      type: 'multi',
      text: 'Which are prime numbers?',
      image: null,
      timeLimit: 20,
      points: 2,
      answers: [
        { text: '2', correct: true },
        { text: '4', correct: false },
        { text: '5', correct: true },
      ],
    },
  ],
};

describe('scoring', () => {
  it('gives full points for instant answers and half at the deadline', () => {
    assert.equal(scoreFor(0, 20, 1), 1000);
    assert.equal(scoreFor(10_000, 20, 1), 750);
    assert.equal(scoreFor(20_000, 20, 1), 500);
    assert.equal(scoreFor(99_000, 20, 1), 500);
    assert.equal(scoreFor(0, 20, 2), 2000);
    assert.equal(scoreFor(0, 20, 0), 0);
  });

  it('checks multi-select answers exactly', () => {
    const q = quiz.questions[1]!;
    assert.equal(isCorrect(q, [0, 2]), true);
    assert.equal(isCorrect(q, [2, 0]), true);
    assert.equal(isCorrect(q, [0]), false);
    assert.equal(isCorrect(q, [0, 1, 2]), false);
  });
});

describe('game flow', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 }));
  afterEach(() => mock.timers.reset());

  it('runs a full game with scoring, ranks and podium', () => {
    let ended = false;
    const game = new Game('123456', quiz, 'http://x/?pin=123456', () => (ended = true));
    const host = new FakeClient();
    game.addHost(host);
    const anna = new FakeClient();
    const ben = new FakeClient();
    assert.ok(game.join(anna, 'Anna').ok);
    assert.ok(game.join(ben, '  Ben  ').ok);
    assert.equal(game.join(new FakeClient(), 'anna').ok, false, 'names are unique case-insensitively');

    assert.ok(game.start().ok);
    assert.equal(anna.player.phase, 'intro');
    mock.timers.tick(INTRO_MS);
    assert.equal(anna.player.phase, 'question');
    assert.equal(anna.player.question?.text, 'Capital of Switzerland?');
    assert.equal((anna.player.question as unknown as Record<string, unknown>).correct, undefined);

    mock.timers.tick(2000);
    assert.ok(game.answer(game.hostState().players[0]!.id, 0, [1]).ok); // Anna correct after 2 s
    assert.equal(game.answer(game.hostState().players[0]!.id, 0, [1]).ok, false, 'no double answers');
    mock.timers.tick(1000);
    assert.ok(game.answer(game.hostState().players[1]!.id, 0, [0]).ok); // Ben wrong → everyone has answered

    assert.equal(anna.player.phase, 'reveal');
    assert.deepEqual(anna.player.result, {
      correct: true,
      answered: true,
      points: 900,
      streak: 1,
      correctChoices: [1],
    });
    assert.equal(ben.player.result?.correct, false);
    assert.equal(anna.player.rank, 1);
    assert.equal(ben.player.ahead?.name, 'Anna');
    mock.timers.tick(200);
    assert.deepEqual(host.host.counts, [1, 1, 0]);

    game.next();
    assert.equal(host.host.phase, 'leaderboard');
    game.next();
    mock.timers.tick(INTRO_MS);
    assert.equal(ben.player.phase, 'question');

    // nobody answers → time runs out
    mock.timers.tick(20_000 + ANSWER_GRACE_MS);
    assert.equal(ben.player.phase, 'reveal');
    assert.equal(ben.player.result?.answered, false);

    game.next(); // last question → podium
    assert.equal(host.host.phase, 'podium');
    assert.equal(host.host.leaderboard.length, 2);
    assert.equal(host.host.leaderboard[0]!.name, 'Anna');

    game.end();
    assert.ok(ended);
    assert.equal(anna.last('ended')?.t, 'ended');
  });

  it('applies streak bonus and double points', () => {
    const game = new Game('123456', quiz, '');
    const p = new FakeClient();
    const r = game.join(p, 'Solo');
    assert.ok(r.ok);
    const id = r.value.playerId;
    game.start();
    mock.timers.tick(INTRO_MS);
    game.answer(id, 0, [1]);
    assert.equal(p.player.result?.points, 1000);
    game.next();
    game.next();
    mock.timers.tick(INTRO_MS);
    assert.equal(game.answer(id, 1, [0]).ok, true);
    assert.equal(p.player.result?.correct, false, 'multi needs all correct answers');
    assert.equal(p.player.score, 1000);
  });

  it('lets players resume with their token and rejects invalid answers', () => {
    const game = new Game('123456', quiz, '');
    const first = new FakeClient();
    const r = game.join(first, 'Mia');
    assert.ok(r.ok);
    const token = first.last('player:joined')!.token;
    game.detach(first);
    assert.equal(game.hostState().players[0]!.connected, false);

    const second = new FakeClient();
    assert.ok(game.resume(second, token).ok);
    assert.equal(second.player.name, 'Mia');
    assert.equal(game.resume(new FakeClient(), 'wrong').ok, false);

    game.start();
    mock.timers.tick(INTRO_MS);
    assert.equal(game.answer(r.value.playerId, 0, [7]).ok, false);
    assert.equal(game.answer(r.value.playerId, 0, [0, 1]).ok, false);
    assert.equal(game.answer(r.value.playerId, 1, [0]).ok, false);
    assert.equal(game.answer(r.value.playerId, 0, 'x').ok, false);
  });

  it('limits players per IP', () => {
    const game = new Game('123456', quiz, '');
    game.playersPerIp = 2;
    assert.ok(game.join(new FakeClient(), 'A', '1.2.3.4').ok);
    assert.ok(game.join(new FakeClient(), 'B', '1.2.3.4').ok);
    assert.equal(game.join(new FakeClient(), 'C', '1.2.3.4').ok, false);
    assert.ok(game.join(new FakeClient(), 'D', '5.6.7.8').ok);
  });

  it('respects locking and kicking', () => {
    const game = new Game('123456', quiz, '');
    const p = new FakeClient();
    const r = game.join(p, 'Tom');
    assert.ok(r.ok);
    game.setLocked(true);
    assert.equal(game.join(new FakeClient(), 'Lea').ok, false);
    game.kick(r.value.playerId);
    assert.ok(p.closed);
    assert.equal(p.last('kicked')?.t, 'kicked');
    assert.equal(game.playerCount, 0);
  });
});

describe('optional answers', () => {
  const base = { id: 'q1aaaa', type: 'single' as const, text: 'Question?', image: null, timeLimit: 10, points: 1 as const };

  it('allows empty optional answers but needs two filled and a filled correct one', () => {
    const ok = { ...base, answers: [{ text: 'A', correct: true }, { text: 'B', correct: false }, { text: '', correct: false }, { text: '', correct: false }] };
    assert.deepEqual(questionProblems(ok), []);
    const one = { ...base, answers: [{ text: 'A', correct: true }, { text: '', correct: false }] };
    assert.deepEqual(questionProblems(one), ['Mindestens zwei Antworten ausfüllen.']);
    const emptyCorrect = { ...base, answers: [{ text: 'A', correct: false }, { text: 'B', correct: false }, { text: '', correct: true }] };
    assert.deepEqual(questionProblems(emptyCorrect), ['Eine als richtig markierte Antwort ist leer.']);
    const allEmpty = { ...base, answers: [{ text: '', correct: true }, { text: '', correct: false }] };
    assert.equal(questionProblems(allEmpty).length, 2);
  });

  it('drops empty answers when a game is created', () => {
    const game = new Game('123456', {
      ...quiz,
      questions: [{ ...base, answers: [{ text: 'A', correct: false }, { text: '', correct: false }, { text: 'B', correct: true }, { text: ' ', correct: false }] }],
    }, '');
    assert.deepEqual(game.quiz.questions[0]!.answers, [{ text: 'A', correct: false }, { text: 'B', correct: true }]);
  });
});

describe('validation', () => {
  it('cleans nicknames', () => {
    assert.equal(cleanNickname('  Max\u0000  Muster  '), 'Max Muster');
    assert.equal(cleanNickname('   '), null);
    assert.equal(cleanNickname('!!!'), null);
    assert.equal(cleanNickname('a'.repeat(50))?.length, 20);
    assert.equal(cleanNickname(42), null);
  });

  it('sanitizes quizzes', () => {
    const q = sanitizeQuiz({
      title: '  Title ',
      questions: [
        { type: 'truefalse', text: 'Yes?', answers: [{ correct: false }], timeLimit: 999, points: 5, image: '../../etc/passwd' },
        { type: 'single', text: 'x', answers: [{ text: 'a', correct: true }, { text: 'b' }], extra: 'ignored' },
      ],
    });
    assert.equal(q.title, 'Title');
    assert.deepEqual(q.questions[0]!.answers, [
      { text: 'Wahr', correct: false },
      { text: 'Falsch', correct: true },
    ]);
    assert.equal(q.questions[0]!.timeLimit, 20);
    assert.equal(q.questions[0]!.points, 1);
    assert.equal(q.questions[0]!.image, null);
    assert.equal('extra' in q.questions[1]!, false);
    assert.throws(() => sanitizeQuiz({ questions: [{ type: 'single', answers: [{}] }] }));
  });
});

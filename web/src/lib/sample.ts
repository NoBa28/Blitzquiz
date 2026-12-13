import type { Question } from '../../../shared/types.ts';

type Draft = Omit<Question, 'id'>;

const q = (
  text: string,
  answers: [string, boolean][],
  extra: Partial<Draft> = {},
): Draft => ({
  type: 'single',
  text,
  image: null,
  timeLimit: 20,
  points: 1,
  answers: answers.map(([t, correct]) => ({ text: t, correct })),
  ...extra,
});

/** Sample quiz for the first start. */
export const sampleQuiz = {
  title: 'Schweiz-Quiz',
  description: 'Ein kurzes Beispielquiz zum Ausprobieren.',
  questions: [
    q('Was ist die Bundesstadt der Schweiz?', [
      ['Zürich', false],
      ['Bern', true],
      ['Genf', false],
      ['Basel', false],
    ]),
    q('Wie viele Kantone hat die Schweiz?', [
      ['20', false],
      ['23', false],
      ['26', true],
      ['28', false],
    ]),
    q(
      'Das Matterhorn ist der höchste Berg der Schweiz.',
      [
        ['Wahr', false],
        ['Falsch', true],
      ],
      { type: 'truefalse', timeLimit: 10 },
    ),
    q(
      'Welche sind Landessprachen der Schweiz?',
      [
        ['Rätoromanisch', true],
        ['Italienisch', true],
        ['Englisch', false],
        ['Französisch', true],
      ],
      { type: 'multi', timeLimit: 30 },
    ),
    q(
      'Welcher See ist der grösste, der vollständig in der Schweiz liegt?',
      [
        ['Neuenburgersee', true],
        ['Vierwaldstättersee', false],
        ['Zürichsee', false],
        ['Genfersee', false],
      ],
      { points: 2 },
    ),
  ],
};

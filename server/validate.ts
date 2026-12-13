import crypto from 'node:crypto';
import {
  LIMITS,
  POINT_MULTIPLIERS,
  TIME_LIMITS,
  type Answer,
  type PointMultiplier,
  type Question,
  type QuestionType,
  type Visibility,
} from '../shared/types.ts';

export class ValidationError extends Error {}

export const ID_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;
export const MEDIA_PATTERN = /^[a-f0-9]{64}\.(png|jpg|webp|gif)$/;

export function newId(bytes = 9): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

/** Removes control characters, normalizes Unicode and truncates to the maximum length. */
export function cleanText(value: unknown, max: number, { multiline = false } = {}): string {
  if (typeof value !== 'string') return '';
  let text = value.normalize('NFC');
  text = multiline
    ? text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F]/g, '')
    : text.replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ');
  text = text.replace(/[​-‏‪-‮⁦-⁩]/g, '');
  return [...text].slice(0, max).join('');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const TYPES: readonly QuestionType[] = ['single', 'multi', 'truefalse'];

export function sanitizeQuestion(input: unknown): Question {
  if (!isRecord(input)) throw new ValidationError('Frage ist ungültig.');
  const type = TYPES.includes(input.type as QuestionType) ? (input.type as QuestionType) : 'single';

  let answers: Answer[];
  if (type === 'truefalse') {
    const raw = Array.isArray(input.answers) ? input.answers : [];
    const firstCorrect = isRecord(raw[0]) ? raw[0].correct === true : true;
    answers = [
      { text: 'Wahr', correct: firstCorrect },
      { text: 'Falsch', correct: !firstCorrect },
    ];
  } else {
    if (!Array.isArray(input.answers)) throw new ValidationError('Antworten fehlen.');
    if (input.answers.length < LIMITS.answersMin || input.answers.length > LIMITS.answersMax)
      throw new ValidationError(`Eine Frage braucht ${LIMITS.answersMin} bis ${LIMITS.answersMax} Antworten.`);
    answers = input.answers.map((a) => ({
      text: cleanText(isRecord(a) ? a.text : '', LIMITS.answerText),
      correct: isRecord(a) && a.correct === true,
    }));
  }

  const timeLimit = TIME_LIMITS.includes(input.timeLimit as (typeof TIME_LIMITS)[number])
    ? (input.timeLimit as number)
    : 20;
  const points = POINT_MULTIPLIERS.includes(input.points as PointMultiplier)
    ? (input.points as PointMultiplier)
    : 1;
  const image = typeof input.image === 'string' && MEDIA_PATTERN.test(input.image) ? input.image : null;
  const id = typeof input.id === 'string' && ID_PATTERN.test(input.id) ? input.id : newId(6);

  return {
    id,
    type,
    text: cleanText(input.text, LIMITS.questionText, { multiline: true }),
    image,
    answers,
    timeLimit,
    points,
  };
}

export interface QuizInput {
  title: string;
  description: string;
  visibility: Visibility;
  questions: Question[];
}

export function sanitizeQuiz(input: unknown): QuizInput {
  if (!isRecord(input)) throw new ValidationError('Quiz ist ungültig.');
  const rawQuestions = input.questions ?? [];
  if (!Array.isArray(rawQuestions)) throw new ValidationError('Fragen sind ungültig.');
  if (rawQuestions.length > LIMITS.questionsPerQuiz)
    throw new ValidationError(`Maximal ${LIMITS.questionsPerQuiz} Fragen pro Quiz.`);
  const questions = rawQuestions.map(sanitizeQuestion);
  // Re-assign duplicate question IDs (e.g. from copying)
  const seen = new Set<string>();
  for (const q of questions) {
    while (seen.has(q.id)) q.id = newId(6);
    seen.add(q.id);
  }
  return {
    title: cleanText(input.title, LIMITS.quizTitle).trim(),
    description: cleanText(input.description, LIMITS.quizDescription, { multiline: true }),
    visibility: input.visibility === 'link' ? 'link' : 'private',
    questions,
  };
}

/** Normalizes a player name; returns null if it is unusable. */
export function cleanNickname(value: unknown): string | null {
  const name = cleanText(value, LIMITS.nickname).replace(/\s+/g, ' ').trim();
  if (!name || !/[\p{L}\p{N}]/u.test(name)) return null;
  return name;
}

// Helpers so that long texts fit on every screen: a step depending on the text length (0 = short).
export function lengthStep(length: number, steps: number[]): number {
  return steps.filter((s) => length > s).length;
}

export const longestAnswer = (answers: string[]) => Math.max(0, ...answers.map((a) => a.length));

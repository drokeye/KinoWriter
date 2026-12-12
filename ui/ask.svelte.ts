// confirm() and prompt() do nothing in macOS webviews, so the app has its own.
export interface Question { title: string; text?: string; input?: string; ok?: string; never?: boolean }

export const asking = $state({ question: null as null | (Question & { done(answer: string | null): void }) });

/** resolves to the typed text, '' for a plain yes, 'never' if "never show again" was ticked, or null if cancelled */
export function ask(question: Question): Promise<string | null> {
  return new Promise((resolve) => {
    asking.question = {
      ...question,
      done: (answer) => {
        asking.question = null;
        resolve(answer);
      },
    };
  });
}

/** true for yes */
export const confirmed = async (question: Question) => (await ask(question)) !== null;

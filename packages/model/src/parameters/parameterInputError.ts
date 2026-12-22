import type { FailureText } from '../failureText.js';

/** A refused input. The screen shows `text`; Error.message only carries the key's name. */
export class ParameterInputError extends Error {
  readonly text: FailureText;

  constructor(message: string, key: FailureText['key']) {
    super(message);
    this.text = { key, parameters: {} };
  }
}

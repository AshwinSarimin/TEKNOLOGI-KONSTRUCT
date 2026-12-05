/**
 * Small checks for form modules. Each returns a message, or undefined when
 * the value passes.
 */

/** Trims a form value to a string; anything that is not a string becomes ''. */
export function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function required(value: unknown, label: string): string | undefined {
  return text(value) === '' ? `${label} is required` : undefined;
}

export interface NameRules {
  pattern: RegExp;
  /** Shown when the value does not match the pattern. */
  patternMessage: string;
  maxLength?: number;
}

/** A required name that must match a pattern and may have a maximum length. */
export function name(value: unknown, label: string, rules: NameRules): string | undefined {
  const s = text(value);
  if (s === '') {
    return `${label} is required`;
  }
  if (rules.maxLength !== undefined && s.length > rules.maxLength) {
    return `${label} must be at most ${rules.maxLength} characters`;
  }
  if (!rules.pattern.test(s)) {
    return rules.patternMessage;
  }
  return undefined;
}

export function oneOf(
  value: unknown,
  label: string,
  allowed: readonly string[]
): string | undefined {
  return allowed.includes(text(value))
    ? undefined
    : `${label} must be one of ${allowed.join(', ')}`;
}

/** Builds an errors object from field checks, leaving out the fields that passed. */
export function collectErrors(checks: Record<string, string | undefined>): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [field, message] of Object.entries(checks)) {
    if (message) {
      errors[field] = message;
    }
  }
  return errors;
}

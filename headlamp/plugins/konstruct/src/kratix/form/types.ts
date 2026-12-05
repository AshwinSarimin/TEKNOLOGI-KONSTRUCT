import type React from 'react';

/** The values of a form, by field name. */
export type FormValues = Record<string, unknown>;

/** Validation messages, by field name. An empty object means the values are valid. */
export type FormErrors = Record<string, string>;

export interface FormProps {
  values: FormValues;
  /** Messages to show next to the fields. Empty until the user first tries to submit. */
  errors: FormErrors;
  onChange: (name: string, value: unknown) => void;
}

/** What the request page knows when it turns the values into a request. */
export interface RequestContext {
  /** The business unit the request is made for, chosen on the request page. */
  businessUnit: string;
}

/**
 * The form for the requests of one Promise. The request page renders the form,
 * validates it, and creates a request named `requestName(values)` with the
 * spec `toSpec(values, context)`.
 */
export interface FormModule {
  /** The request kind this form creates, as in the Promise's API (`spec.names.kind`). */
  kind: string;
  /** Shown in the Promise picker. */
  title: string;
  /** Optional one-line description for the Promise picker. */
  description?: string;
  /** The values the form starts with. */
  initialValues: FormValues;
  Form: React.FC<FormProps>;
  validate: (values: FormValues) => FormErrors;
  /** The request's `metadata.name`. Only called with values that passed `validate`. */
  requestName: (values: FormValues) => string;
  /** The request's `spec`. Only called with values that passed `validate`. */
  toSpec: (values: FormValues, context: RequestContext) => Record<string, unknown>;
}

/** Form modules by request kind. */
export type FormModules = Record<string, FormModule>;

/**
 * Error types for the translation engine.
 */

export class TranslationBlockedError extends Error {
  code = 'TRANSLATION_BLOCKED';

  constructor(message: string) {
    super(message);
    this.name = 'TranslationBlockedError';
  }
}

export class DocumentTooLargeError extends Error {
  code = 'DOCUMENT_TOO_LARGE';

  constructor(message: string) {
    super(message);
    this.name = 'DocumentTooLargeError';
  }
}

export class MalformedFileError extends Error {
  code = 'MALFORMED_FILE';

  constructor(message: string) {
    super(message);
    this.name = 'MalformedFileError';
  }
}

export class BackendTimeoutError extends Error {
  code = 'BACKEND_TIMEOUT';

  constructor(message: string) {
    super(message);
    this.name = 'BackendTimeoutError';
  }
}

export class QuotaExhaustedError extends Error {
  code = 'QUOTA_EXHAUSTED';

  constructor(message: string) {
    super(message);
    this.name = 'QuotaExhaustedError';
  }
}

/** The provider does not accept the key, or the key cannot be read any more. */
export class KeyRejectedError extends Error {
  code = 'KEY_REJECTED';

  constructor(message: string) {
    super(message);
    this.name = 'KeyRejectedError';
  }
}

/** The provider kept failing in a way that may pass: trying the job again later can work. */
export class ProviderUnavailableError extends Error {
  code = 'PROVIDER_UNAVAILABLE';

  constructor(message: string) {
    super(message);
    this.name = 'ProviderUnavailableError';
  }
}

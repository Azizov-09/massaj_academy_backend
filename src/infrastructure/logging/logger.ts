import pino from 'pino';
export const createLogger = () =>
  pino({
    redact: {
      paths: [
        'password',
        'passwordHash',
        'token',
        'accessToken',
        'refreshToken',
        'headers.authorization',
        'headers.cookie',
      ],
      censor: '[REDACTED]',
    },
  });

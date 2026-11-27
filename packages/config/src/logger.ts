export interface LoggerContext {
  [key: string]: unknown;
}

const REDACTED_KEY_PATTERN = /(?:pass(?:word)?|secret|token|cookie|authorization|api[-_]?key|set-cookie)/i;

function safeStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(value, (key, current) => {
    if (key && REDACTED_KEY_PATTERN.test(key)) return '[REDACTED]';
    if (typeof current === 'bigint') return current.toString();
    if (typeof current === 'object' && current !== null) {
      if (seen.has(current)) return '[Circular]';
      seen.add(current);
    }
    return current;
  });
}

function formatMessage(level: string, message: string, error?: unknown, context?: LoggerContext) {
  const payload: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    message,
    ...(context ? { context } : {}),
  };

  if (error) {
    if (error instanceof Error) {
      payload.error = {
        name: error.name,
        message: error.message,
        ...(process.env.NODE_ENV !== 'production' ? { stack: error.stack } : {}),
      };
    } else {
      payload.error = error;
    }
  }

  // Se estivermos em desenvolvimento, imprime um log mais legível.
  // Em produção, usa JSON puro para indexação do stdout.
  if (process.env.NODE_ENV === 'development') {
    const errorMsg = error instanceof Error ? `\n${error.stack}` : error ? `\n${safeStringify(error)}` : '';
    return `[${payload.timestamp}] [${level}] ${message} ${context ? safeStringify(context) : ''}${errorMsg}`;
  }

  return safeStringify(payload);
}

export const logger = {
  info(message: string, context?: LoggerContext) {
    console.log(formatMessage('INFO', message, undefined, context));
  },
  warn(message: string, error?: unknown, context?: LoggerContext) {
    console.warn(formatMessage('WARN', message, error, context));
  },
  error(message: string, error?: unknown, context?: LoggerContext) {
    console.error(formatMessage('ERROR', message, error, context));
  },
  debug(message: string, context?: LoggerContext) {
    if (process.env.NODE_ENV !== 'production') {
      console.debug(formatMessage('DEBUG', message, undefined, context));
    }
  }
};

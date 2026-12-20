export interface Logger {
  info(details: object, message: string): void;
  warn(details: object, message: string): void;
  error(details: object, message: string): void;
}

/** One JSON object per line on stdout/stderr. Never log amounts, merchants or descriptions. */
export const jsonLogger: Logger = {
  info: (details, message) => console.log(JSON.stringify({ level: 'info', time: new Date().toISOString(), message, ...details })),
  warn: (details, message) => console.warn(JSON.stringify({ level: 'warn', time: new Date().toISOString(), message, ...details })),
  error: (details, message) => console.error(JSON.stringify({ level: 'error', time: new Date().toISOString(), message, ...details })),
};

export const silentLogger: Logger = { info: () => {}, warn: () => {}, error: () => {} };

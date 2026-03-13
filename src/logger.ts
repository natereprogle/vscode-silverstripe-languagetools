import * as vscode from 'vscode';

const OUTPUT_CHANNEL_NAME = 'SilverStripe Language Tools';

let outputChannel: vscode.LogOutputChannel | null = null;

function getOutputChannel(): vscode.LogOutputChannel {
  if (outputChannel === null) {
    outputChannel = vscode.window.createOutputChannel(OUTPUT_CHANNEL_NAME, { log: true });
  }
  return outputChannel;
}

function stringifyContext(context?: Record<string, unknown>): string {
  if (!context || Object.keys(context).length === 0) {
    return '';
  }

  try {
    return ` | context=${JSON.stringify(context)}`;
  } catch {
    return ' | context=[unserialisable]';
  }
}

function stringifyError(error: unknown): string {
  if (error instanceof Error) {
    return error.stack ?? `${error.name}: ${error.message}`;
  }

  if (typeof error === 'string') {
    return error;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

export function initialiseLogger(context: vscode.ExtensionContext): void {
  const channel = getOutputChannel();
  context.subscriptions.push(channel);

  channel.info('Logger initialised.');
}

export function registerUnhandledErrorLogging(context: vscode.ExtensionContext): void {
  const onUnhandledRejection = (reason: unknown): void => {
    logError('Unhandled promise rejection in extension host.', reason);
  };

  const onUncaughtException = (error: Error): void => {
    logError('Uncaught exception in extension host.', error);
  };

  process.on('unhandledRejection', onUnhandledRejection);
  process.on('uncaughtException', onUncaughtException);

  context.subscriptions.push(
    new vscode.Disposable(() => {
      process.off('unhandledRejection', onUnhandledRejection);
      process.off('uncaughtException', onUncaughtException);
    })
  );
}

export function logDebug(message: string, context?: Record<string, unknown>): void {
  getOutputChannel().debug(`${message}${stringifyContext(context)}`);
}

export function logInfo(message: string, context?: Record<string, unknown>): void {
  getOutputChannel().info(`${message}${stringifyContext(context)}`);
}

export function logWarn(message: string, context?: Record<string, unknown>): void {
  getOutputChannel().warn(`${message}${stringifyContext(context)}`);
}

export function logError(
  message: string,
  error?: unknown,
  context?: Record<string, unknown>
): void {
  const contextSuffix = stringifyContext(context);
  if (error === undefined) {
    getOutputChannel().error(`${message}${contextSuffix}`);
    return;
  }

  getOutputChannel().error(`${message}${contextSuffix}\n${stringifyError(error)}`);
}

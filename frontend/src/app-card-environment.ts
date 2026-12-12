export class AppCardEnvironment {
  private constructor() {}

  private static get nodeEnv(): string | undefined {
    return process.env.NODE_ENV;
  }

  static isProduction(): boolean {
    return AppCardEnvironment.nodeEnv === 'production';
  }

  static isDemo(): boolean {
    return process.env.SCANNER_DEMO === '1';
  }

  static get quotePort(): string | undefined {
    return process.env.QUOTE_PORT;
  }
}

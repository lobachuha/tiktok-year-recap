class TelegramWidgetApi {
  constructor() {
    this.name = 'telegramWidgetApi';
    this.displayName = 'Telegram Widget API';
    this.properties = [{
      displayName: 'Bot Token',
      name: 'accessToken',
      type: 'string',
      typeOptions: { password: true },
      required: true,
      default: '',
    }];
  }

  async authenticate(credentials, options) {
    const target = new URL(options.url || options.uri);
    if (target.href !== 'https://api.telegram.org/sendWidget' || options.method !== 'POST') {
      throw new Error('Telegram Widget credential is restricted to sendWidget.');
    }
    if (!/^\d+:[A-Za-z0-9_-]+$/.test(credentials.accessToken)) {
      throw new Error('Invalid Telegram bot token format.');
    }
    const url = `https://api.telegram.org/bot${credentials.accessToken}/sendWidget`;
    if (options.url) options.url = url;
    if (options.uri) options.uri = url;
    options.followRedirect = false;
    options.followAllRedirects = false;
    return options;
  }
}

module.exports = { TelegramWidgetApi };

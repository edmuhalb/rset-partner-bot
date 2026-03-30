const { Telegraf, Markup } = require('telegraf');
const api = require('./api');

const BOT_TOKEN = process.env.BOT_TOKEN;
if (!BOT_TOKEN) {
  console.error('BOT_TOKEN is required');
  process.exit(1);
}

const bot = new Telegraf(BOT_TOKEN);

const STATUS_LABELS = {
  not_ready: '⚪ Не готов',
  waiting: '🟡 Ожидает',
  assigned: '🔵 Назначен',
  accepted: '🟢 Принят',
  dispatched: '🚑 Выехали',
  arrived: '📍 Прибыли',
  treating: '💊 Лечение',
  completed: '✅ Завершён',
  rejected: '❌ Отклонён',
  repeat: '🔄 Повтор',
};

const HOSPITAL_LABELS = {
  assigned: '🔵 Назначен',
  inpatient: '🏥 Стационар',
  completed: '✅ Выписан',
  cancelled: '❌ Отменён',
};

// Conversation states for multi-step commands
const conversations = new Map();

// /start
bot.start((ctx) => {
  ctx.reply(
    '👋 Добро пожаловать в бот для партнёров!\n\n' +
      'Для начала работы авторизуйтесь:\n' +
      '/login — войти по номеру телефона\n\n' +
      'Доступные команды:\n' +
      '/calls — список вызовов\n' +
      '/newcall — создать вызов\n' +
      '/hospitals — список госпитализаций\n' +
      '/stats — статистика\n' +
      '/logout — выйти'
  );
});

// /login — step 1: ask phone
bot.command('login', (ctx) => {
  conversations.set(ctx.chat.id, { step: 'login_phone' });
  ctx.reply('Введите номер телефона (11 цифр, например 79998312232):');
});

// /logout
bot.command('logout', (ctx) => {
  api.clearSession(ctx.chat.id);
  conversations.delete(ctx.chat.id);
  ctx.reply('Вы вышли из системы. Используйте /login для повторного входа.');
});

// /calls
bot.command('calls', async (ctx) => {
  const session = api.getSession(ctx.chat.id);
  if (!session) return ctx.reply('Сначала авторизуйтесь: /login');

  try {
    const data = await api.apiGet(ctx.chat.id, '/calls', { per_page: 10 });
    const items = data.data || data.items || data;

    if (!Array.isArray(items) || items.length === 0) {
      return ctx.reply('Вызовов пока нет.');
    }

    const lines = items.map((c) => {
      const status = STATUS_LABELS[c.status] || c.status;
      const fio = c.fio || c.name || '—';
      const phone = c.phone || '';
      const date = c.createdAt
        ? new Date(c.createdAt).toLocaleDateString('ru-RU')
        : '';
      return `${status}\n👤 ${fio}  📞 ${phone}\n📅 ${date}\n`;
    });

    ctx.reply(`📋 Последние вызовы:\n\n${lines.join('\n')}`, {
      parse_mode: 'HTML',
    });
  } catch (e) {
    handleApiError(ctx, e);
  }
});

// /hospitals
bot.command('hospitals', async (ctx) => {
  const session = api.getSession(ctx.chat.id);
  if (!session) return ctx.reply('Сначала авторизуйтесь: /login');

  try {
    const data = await api.apiGet(ctx.chat.id, '/hospitals', { per_page: 10 });
    const items = data.data || data.items || data;

    if (!Array.isArray(items) || items.length === 0) {
      return ctx.reply('Госпитализаций пока нет.');
    }

    const lines = items.map((h) => {
      const status = HOSPITAL_LABELS[h.status] || h.status;
      const fio = h.fio || '—';
      const phone = h.phone || '';
      const date = h.hospitalizedAt
        ? new Date(h.hospitalizedAt).toLocaleDateString('ru-RU')
        : '';
      return `${status}\n👤 ${fio}  📞 ${phone}\n📅 ${date}\n`;
    });

    ctx.reply(`🏥 Госпитализации:\n\n${lines.join('\n')}`);
  } catch (e) {
    handleApiError(ctx, e);
  }
});

// /newcall — step 1: ask phone
bot.command('newcall', (ctx) => {
  const session = api.getSession(ctx.chat.id);
  if (!session) return ctx.reply('Сначала авторизуйтесь: /login');

  conversations.set(ctx.chat.id, { step: 'newcall_phone' });
  ctx.reply('Введите телефон пациента (11 цифр):');
});

// /stats
bot.command('stats', async (ctx) => {
  const session = api.getSession(ctx.chat.id);
  if (!session) return ctx.reply('Сначала авторизуйтесь: /login');

  try {
    const [callCount, hospitalCount] = await Promise.all([
      api.apiGet(ctx.chat.id, '/report/call/count-for-the-year').catch(() => []),
      api
        .apiGet(ctx.chat.id, '/report/hospital/count-for-the-year')
        .catch(() => []),
    ]);

    const totalCalls = Array.isArray(callCount)
      ? callCount.reduce((s, m) => s + (m.amount || 0), 0)
      : 0;
    const totalHospitals = Array.isArray(hospitalCount)
      ? hospitalCount.reduce((s, m) => s + (m.amount || 0), 0)
      : 0;

    ctx.reply(
      `📊 Статистика за год:\n\n` +
        `🚑 Вызовов: ${totalCalls}\n` +
        `🏥 Госпитализаций: ${totalHospitals}`
    );
  } catch (e) {
    handleApiError(ctx, e);
  }
});

// Handle text messages for multi-step conversations
bot.on('text', async (ctx) => {
  const conv = conversations.get(ctx.chat.id);
  if (!conv) return;

  const text = ctx.message.text.trim();

  // Login flow
  if (conv.step === 'login_phone') {
    const phone = text.replace(/\D/g, '');
    if (phone.length !== 11) {
      return ctx.reply('Неверный формат. Введите 11 цифр (например 79998312232):');
    }
    conv.phone = phone;
    conv.step = 'login_password';
    return ctx.reply('Введите пароль:');
  }

  if (conv.step === 'login_password') {
    try {
      const token = await api.login(conv.phone, text);
      api.setSession(ctx.chat.id, token, conv.phone);
      conversations.delete(ctx.chat.id);
      ctx.reply(
        '✅ Авторизация успешна!\n\nДоступные команды:\n' +
          '/calls — вызовы\n' +
          '/newcall — создать вызов\n' +
          '/hospitals — госпитализации\n' +
          '/stats — статистика'
      );
    } catch (e) {
      conversations.delete(ctx.chat.id);
      ctx.reply('❌ Неверный телефон или пароль. Попробуйте /login');
    }
    return;
  }

  // New call flow
  if (conv.step === 'newcall_phone') {
    const phone = text.replace(/\D/g, '');
    if (phone.length !== 11) {
      return ctx.reply('Неверный формат. Введите 11 цифр:');
    }
    conv.callPhone = phone;
    conv.step = 'newcall_description';
    return ctx.reply('Опишите вызов (ФИО, симптомы, адрес):');
  }

  if (conv.step === 'newcall_description') {
    conv.description = text;
    conv.step = 'newcall_type';
    return ctx.reply(
      'Выберите тип вызова:',
      Markup.keyboard([['ВНД', 'Стац', 'Амб']]).oneTime().resize()
    );
  }

  if (conv.step === 'newcall_type') {
    const typeMap = { ВНД: 'vnd', Стац: 'stat', Амб: 'amb' };
    const type = typeMap[text] || text;

    try {
      await api.apiPost(ctx.chat.id, '/calls', {
        phone: conv.callPhone,
        description: conv.description,
        type: type,
      });
      conversations.delete(ctx.chat.id);
      ctx.reply('✅ Вызов создан!', Markup.removeKeyboard());
    } catch (e) {
      conversations.delete(ctx.chat.id);
      handleApiError(ctx, e);
    }
    return;
  }
});

function handleApiError(ctx, error) {
  if (error.message === 'not_authenticated') {
    return ctx.reply('Сессия истекла. Авторизуйтесь: /login');
  }
  if (error.response?.status === 401) {
    api.clearSession(ctx.chat.id);
    return ctx.reply('Сессия истекла. Авторизуйтесь: /login');
  }
  ctx.reply('Произошла ошибка. Попробуйте позже.');
}

// Webhook mode for Render (free Web Service), polling for local dev
const WEBHOOK_URL = process.env.WEBHOOK_URL; // e.g. https://partner-bot-xxx.onrender.com
const PORT = process.env.PORT || 3000;

if (WEBHOOK_URL) {
  const path = `/webhook/${BOT_TOKEN}`;
  bot.launch({
    webhook: {
      domain: WEBHOOK_URL,
      path,
      port: PORT,
    },
  });
  console.log(`Partner bot started (webhook on port ${PORT})`);
} else {
  // Local dev — polling mode
  bot.launch();
  console.log('Partner bot started (polling)');
}

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));

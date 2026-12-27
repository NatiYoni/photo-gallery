import nodemailer from 'nodemailer';
import { connectDb, consumerRedis, env, onShutdown, port } from '@gallery/server';
import { buildNotifications } from './app';
import { consumeEvents, type NotificationDeps } from './events';
import { liveUpdates } from './live';

const db = connectDb('notifications');
const app = buildNotifications({ db }, { logger: true });
const live = liveUpdates(app.server, { db });
const mailer = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null;

const deps: NotificationDeps = {
  db,
  push: live.push,
  sendMail: async (to, subject, text) => {
    await mailer?.sendMail({ from: process.env.MAIL_FROM, to, subject, text });
  },
};
const consumer = consumeEvents(deps, consumerRedis(env('REDIS_URL')));

await app.listen(port(3003));
onShutdown(async () => {
  live.disconnectAll();
  await Promise.all([app.close(), consumer.close()]);
});

import type { Server as HttpServer } from 'node:http';
import { Server } from 'socket.io';
import type { Notification } from '@gallery/shared';
import { userFromToken, type Deps } from '@gallery/server';

/** Socket.IO connection to the browser, with one room per user. */
export function liveUpdates(server: HttpServer, { db }: Deps) {
  const io = new Server(server);
  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token as unknown;
    const user = typeof token === 'string' ? await userFromToken(db, token).catch(() => null) : null;
    if (!user) return next(new Error('Sign in required'));
    socket.data.userId = user.id;
    next();
  });
  io.on('connection', (socket) => void socket.join(`user:${socket.data.userId as string}`));
  return {
    push: (userId: string, notification: Notification) => void io.to(`user:${userId}`).emit('notification', notification),
    disconnectAll: () => void io.disconnectSockets(true),
  };
}

import { MessageEvent } from '@nestjs/common';
import { of } from 'rxjs';
import { NotificationService } from './notification.service';
import { NotificationController } from './notification.controller';

const createController = (notificationService: Partial<NotificationService>) =>
  new NotificationController(
    notificationService as unknown as NotificationService,
  );

describe('NotificationController', () => {
  describe('sse', () => {
    it('streams the notifications of the requesting user', () => {
      const events = of({ type: 'ping', data: 'heartbeat' } as MessageEvent);
      const getNotificationStream = jest.fn().mockReturnValue(events);
      const controller = createController({ getNotificationStream });

      const stream = controller.sse('user-1');

      expect(getNotificationStream).toHaveBeenCalledWith('user-1');
      expect(stream).toBe(events);
    });
  });
});

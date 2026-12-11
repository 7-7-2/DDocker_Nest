import { CallHandler, ConflictException } from '@nestjs/common';
import { lastValueFrom, Observable, of, throwError } from 'rxjs';
import { IdempotencyService } from '../../services/idempotency.service';
import { Mock } from '../../../test-utils/types';
import { IdempotencyContext } from './context/idempotency.context';
import { IdempotencyStateResolver } from './idempotency-state.resolver';

const context: IdempotencyContext = { userId: 'user-1', key: 'key-1' };

const createResolver = (
  overrides: Partial<Mock<IdempotencyService>> = {},
): {
  resolver: IdempotencyStateResolver;
  service: Mock<IdempotencyService>;
} => {
  const service: Mock<IdempotencyService> = {
    saveResponse: jest.fn(),
    rollback: jest.fn(),
    ...overrides,
  };

  return {
    resolver: new IdempotencyStateResolver(
      service as unknown as IdempotencyService,
    ),
    service,
  };
};

const createHandler = <T>(result$: Observable<T>): CallHandler<T> => ({
  handle: jest.fn(() => result$),
});

describe('IdempotencyStateResolver', () => {
  it('rejects with Conflict while another request holds the lock', () => {
    const { resolver } = createResolver();
    const handler = createHandler(of({ success: true }));

    expect(() =>
      resolver.resolve({ state: 'PENDING' }, context, handler),
    ).toThrow(ConflictException);
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('replays the stored response without running the handler', async () => {
    const { resolver } = createResolver();
    const handler = createHandler(of({ success: true }));
    const cachedResponse = { success: true, intakeId: 88 };

    const result$ = resolver.resolve(
      { state: 'COMPLETED', response: cachedResponse },
      context,
      handler,
    );

    await expect(lastValueFrom(result$)).resolves.toEqual(cachedResponse);
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('runs the handler and stores its response when the lock is acquired', async () => {
    const { resolver, service } = createResolver();
    const handlerResult = { success: true, intakeId: 10 };
    const handler = createHandler(of(handlerResult));

    const result$ = resolver.resolve({ state: 'ACQUIRED' }, context, handler);

    await expect(lastValueFrom(result$)).resolves.toEqual(handlerResult);
    expect(service.saveResponse).toHaveBeenCalledWith(
      'user-1',
      'key-1',
      handlerResult,
    );
    expect(service.rollback).not.toHaveBeenCalled();
  });

  it('rolls the lock back and rethrows when the handler fails', async () => {
    const { resolver, service } = createResolver();
    service.rollback!.mockResolvedValue(undefined);
    const handler = createHandler(throwError(() => new Error('DB Error')));

    const result$ = resolver.resolve({ state: 'ACQUIRED' }, context, handler);

    await expect(lastValueFrom(result$)).rejects.toThrow('DB Error');
    expect(service.rollback).toHaveBeenCalledWith('user-1', 'key-1');
    expect(service.saveResponse).not.toHaveBeenCalled();
  });
});

import {
  BadRequestException,
  CallHandler,
  ConflictException,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { lastValueFrom, Observable, of, throwError } from 'rxjs';
import { IdempotencyService } from '../services/idempotency.service';
import { Mock } from '../../test-utils/types';
import { IdempotencyInterceptor } from './idempotency.interceptor';
import { IdempotencyStateResolver } from './idempotency/idempotency-state.resolver';
import { IdempotencyValidator } from './idempotency/idempotency.validator';

const userId = 'user-uuid-1';
const key = 'idempotency-key-abc';

const createIdempotencyInterceptor = (
  overrides: Partial<Mock<IdempotencyService>> = {},
): {
  interceptor: IdempotencyInterceptor;
  idempotencyService: Mock<IdempotencyService>;
} => {
  const idempotencyService: Mock<IdempotencyService> = {
    lockOrGet: jest.fn(),
    saveResponse: jest.fn(),
    rollback: jest.fn(),
    ...overrides,
  };
  const serviceAsDependency =
    idempotencyService as unknown as IdempotencyService;

  const interceptor = new IdempotencyInterceptor(
    new IdempotencyValidator(),
    serviceAsDependency,
    new IdempotencyStateResolver(serviceAsDependency),
  );

  return { interceptor, idempotencyService };
};

const createContext = (
  headers: Record<string, string | undefined>,
  user: { public_id: string } | null = { public_id: userId },
): ExecutionContext => {
  const request = { headers, user };

  return {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => ({}),
    }),
  } as unknown as ExecutionContext;
};

const createHandler = (result$: Observable<unknown>): CallHandler => ({
  handle: jest.fn(() => result$),
});

describe('IdempotencyInterceptor', () => {
  it('rejects a request without the Idempotency-Key header before locking', async () => {
    const { interceptor, idempotencyService } = createIdempotencyInterceptor();
    const handler = createHandler(of({ success: true }));

    await expect(
      interceptor.intercept(createContext({}), handler),
    ).rejects.toThrow(BadRequestException);

    expect(idempotencyService.lockOrGet).not.toHaveBeenCalled();
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('rejects an unauthenticated request before locking', async () => {
    const { interceptor, idempotencyService } = createIdempotencyInterceptor();
    const handler = createHandler(of({ success: true }));

    await expect(
      interceptor.intercept(
        createContext({ 'idempotency-key': key }, null),
        handler,
      ),
    ).rejects.toThrow(UnauthorizedException);

    expect(idempotencyService.lockOrGet).not.toHaveBeenCalled();
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('runs the handler, stores its response and emits it when the lock is acquired', async () => {
    const { interceptor, idempotencyService } = createIdempotencyInterceptor({
      lockOrGet: jest.fn().mockResolvedValue({ state: 'ACQUIRED' }),
    });
    const handlerResult = { success: true, intakeId: 101 };
    const handler = createHandler(of(handlerResult));

    const result$ = await interceptor.intercept(
      createContext({ 'idempotency-key': key }),
      handler,
    );

    await expect(lastValueFrom(result$)).resolves.toEqual(handlerResult);
    expect(idempotencyService.lockOrGet).toHaveBeenCalledWith(userId, key);
    expect(idempotencyService.saveResponse).toHaveBeenCalledWith(
      userId,
      key,
      handlerResult,
    );
  });

  it('rejects a concurrent request while the key is being processed', async () => {
    const { interceptor, idempotencyService } = createIdempotencyInterceptor({
      lockOrGet: jest.fn().mockResolvedValue({ state: 'PENDING' }),
    });
    const handler = createHandler(of({ success: true }));

    await expect(
      interceptor.intercept(createContext({ 'idempotency-key': key }), handler),
    ).rejects.toThrow(ConflictException);

    expect(handler.handle).not.toHaveBeenCalled();
    expect(idempotencyService.saveResponse).not.toHaveBeenCalled();
  });

  it('replays the stored response for a repeated request', async () => {
    const cachedResponse = { success: true, cached: true, intakeId: 42 };
    const { interceptor, idempotencyService } = createIdempotencyInterceptor({
      lockOrGet: jest
        .fn()
        .mockResolvedValue({ state: 'COMPLETED', response: cachedResponse }),
    });
    const handler = createHandler(of({ success: true }));

    const result$ = await interceptor.intercept(
      createContext({ 'idempotency-key': key }),
      handler,
    );

    await expect(lastValueFrom(result$)).resolves.toEqual(cachedResponse);
    expect(handler.handle).not.toHaveBeenCalled();
    expect(idempotencyService.saveResponse).not.toHaveBeenCalled();
  });

  it('releases the lock and rethrows when the handler fails', async () => {
    const { interceptor, idempotencyService } = createIdempotencyInterceptor({
      lockOrGet: jest.fn().mockResolvedValue({ state: 'ACQUIRED' }),
      rollback: jest.fn().mockResolvedValue(undefined),
    });
    const handler = createHandler(
      throwError(() => new Error('Database transaction failed')),
    );

    const result$ = await interceptor.intercept(
      createContext({ 'idempotency-key': key }),
      handler,
    );

    await expect(lastValueFrom(result$)).rejects.toThrow(
      'Database transaction failed',
    );
    expect(idempotencyService.rollback).toHaveBeenCalledWith(userId, key);
    expect(idempotencyService.saveResponse).not.toHaveBeenCalled();
  });
});

import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { IdempotencyValidator } from './idempotency.validator';

const validate = (request: {
  headers: Record<string, string | undefined>;
  user?: { public_id?: string };
}) => new IdempotencyValidator().validate(request as never);

describe('IdempotencyValidator', () => {
  it('rejects a request without the Idempotency-Key header', () => {
    expect(() => validate({ headers: {} })).toThrow(BadRequestException);
  });

  it('rejects a blank Idempotency-Key header', () => {
    expect(() =>
      validate({
        headers: { 'idempotency-key': '   ' },
        user: { public_id: 'user-1' },
      }),
    ).toThrow(BadRequestException);
  });

  it('rejects a request that carries no user', () => {
    expect(() =>
      validate({ headers: { 'idempotency-key': 'valid-key' } }),
    ).toThrow(UnauthorizedException);
  });

  it('rejects a request whose user id is blank', () => {
    expect(() =>
      validate({
        headers: { 'idempotency-key': 'valid-key' },
        user: { public_id: '   ' },
      }),
    ).toThrow(UnauthorizedException);
  });

  it('returns the trimmed user id and key for a valid request', () => {
    const result = validate({
      headers: { 'idempotency-key': '  test-key-123  ' },
      user: { public_id: '  user-xyz-999  ' },
    });

    expect(result).toEqual({ userId: 'user-xyz-999', key: 'test-key-123' });
  });
});

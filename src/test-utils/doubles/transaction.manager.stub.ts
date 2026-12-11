import {
  ConflictException,
  HttpException,
  InternalServerErrorException,
} from '@nestjs/common';
import { QueryRunner } from 'typeorm';
import {
  TransactionManager,
  TransactionOptions,
} from '../../common/database/transaction.manager';
import { Mock } from '../types';

export const createTransactionManagerStub = (
  queryRunner: jest.Mocked<QueryRunner>,
): Mock<TransactionManager> => ({
  run: jest.fn(
    async (
      work: (qr: QueryRunner) => Promise<unknown>,
      options?: TransactionOptions,
    ) => {
      await queryRunner.startTransaction();

      try {
        const result = await work(queryRunner);
        await queryRunner.commitTransaction();
        return result;
      } catch (error) {
        await queryRunner.rollbackTransaction();

        if (error instanceof HttpException) {
          throw error;
        }

        if ((error as { errno?: number }).errno === 1062) {
          throw new ConflictException('Already exists');
        }

        throw new InternalServerErrorException(options?.message);
      } finally {
        await queryRunner.release();
      }
    },
  ),
});

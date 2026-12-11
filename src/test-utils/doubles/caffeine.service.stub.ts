import { CaffeineService } from '../../modules/caffeine/caffeine.service';
import { Mock } from '../types';

export const createCaffeineServiceStub = (): Mock<CaffeineService> => ({
  logIntake: jest.fn(),
  deleteIntake: jest.fn(),
  getPostByIntakeId: jest.fn(),
  getTodayConsumption: jest.fn(),
  getIntakeTrend: jest.fn(),
  getMonthlyView: jest.fn(),
  invalidateIntakeCaches: jest.fn(),
  updateBrandRanking: jest.fn(),
});
